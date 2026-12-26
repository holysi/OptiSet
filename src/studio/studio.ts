import {
  BoxGeometry,
  Color,
  CylinderGeometry,
  Mesh,
  MeshBasicNodeMaterial,
  MeshStandardNodeMaterial,
  NeutralToneMapping,
  Object3D,
  PerspectiveCamera,
  Raycaster,
  RenderTarget,
  Scene,
  SphereGeometry,
  Vector2,
  Vector3,
  WebGPURenderer,
  type BufferGeometry,
  type Material,
} from 'three/webgpu';
import { positionView, uniform, vec3 } from 'three/tsl';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { decodeMotion, samplePose, type MotionClip } from '../motion/clip';
import { loadLibraryMotion } from '../motion/library';
import type { Pass } from '../output/passes';
import { TIMELINE_FPS, type Light, type Project, type PropKind, type Selection, type Vec3 } from '../project/types';
import { cameraAt, verticalFov } from '../shot/camera';
import { HELPER_LAYER, LightIcon, makeHelpers, toHelperLayer } from './helpers';
import { StudioLight } from './lights';
import { MannequinActor, loadBody } from './mannequin';
import { makeSet } from './set';
import { drawSkeletons } from './skeletonPass';
import { shadowSamples } from './softShadow';

export type ViewMode = 'split' | 'editor' | 'camera';
export type GizmoMode = 'move' | 'rotate' | 'scale' | 'aim';
export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface GizmoChange {
  selection: Selection;
  mode: GizmoMode;
  position: Vec3;
  rotation: Vec3;
  scale: Vec3;
}
export interface StudioEvents {
  onPick(selection: Selection | null): void;
  onGizmo(change: GizmoChange): void;
  onGizmoStart(): void;
  onGizmoEnd(): void;
  onDeviceLost(message: string): void;
  onStats(stats: { fps: number; backend: string }): void;
  onProblem(message: string): void;
}

const PREVIEW_SAMPLES = { blocker: 12, filter: 20 };
const OUTPUT_SAMPLES = { blocker: 32, filter: 64 };
/** 打光畫面以兩倍邊長算圖再縮小，消除陰影交界的取樣雜點與鋸齒。 */
const LIT_SUPERSAMPLE = 2;
const DEG = 180 / Math.PI;

const PROP_GEOMETRY: Record<PropKind, () => BufferGeometry> = {
  box: () => new BoxGeometry(1, 1, 1),
  cylinder: () => new CylinderGeometry(0.5, 0.5, 1, 48),
  sphere: () => new SphereGeometry(0.5, 48, 32),
};

interface PropActor {
  mesh: Mesh;
  material: MeshStandardNodeMaterial;
  kind: PropKind;
}

/** 直接寫入 sRGB 位元組值的材質，用於不可有任何色彩轉換的畫面類型。 */
function flatMaterial(hex: string) {
  const material = new MeshBasicNodeMaterial({ toneMapped: false });
  const value = Number.parseInt(hex.slice(1), 16);
  material.color.setRGB(((value >> 16) & 255) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255);
  return material;
}

const vec = (v: Vector3): Vec3 => [v.x, v.y, v.z];

export class Studio {
  private readonly renderer: WebGPURenderer;
  private readonly scene = new Scene();
  private readonly editorCamera = new PerspectiveCamera(45, 1, 0.05, 80);
  private readonly shotCamera = new PerspectiveCamera(30, 16 / 9, 0.05, 80);
  private readonly set = makeSet();
  private readonly helpers = makeHelpers(this.shotCamera);
  private readonly actors = new Map<string, MannequinActor>();
  private readonly props = new Map<string, PropActor>();
  private readonly lights = new Map<string, { light: StudioLight; icon: LightIcon }>();
  private readonly clips = new Map<string, MotionClip>();
  private readonly failedClips = new Set<string>();
  private readonly depthNear = uniform(1);
  private readonly depthFar = uniform(10);
  private readonly depthMaterial = new MeshBasicNodeMaterial({ toneMapped: false });
  private readonly blackMaterial = flatMaterial('#000000');
  private readonly roleMaterials = new Map<string, MeshBasicNodeMaterial>();
  private dataTarget: RenderTarget | null = null;
  private readonly proxy = new Object3D();
  private orbit!: OrbitControls;
  private gizmo!: TransformControls;
  private project: Project | null = null;
  private selection: Selection | null = null;
  private mode: GizmoMode = 'move';
  private frame = 0;
  private views: { editor: Rect | null; camera: Rect | null } = { editor: null, camera: null };
  private dirty = true;
  private busy = false;
  private disposed = false;
  private stats = { frames: 0, since: performance.now() };
  private syncing: Promise<void> = Promise.resolve();

  private constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly events: StudioEvents,
    forceWebGL: boolean,
  ) {
    this.renderer = new WebGPURenderer({ canvas, antialias: true, forceWebGL, powerPreference: 'high-performance' });
    this.renderer.shadowMap.enabled = true;
    this.renderer.toneMapping = NeutralToneMapping;
    this.renderer.onDeviceLost = (info) => {
      if (!this.disposed) events.onDeviceLost(info.message ?? '');
    };
    this.scene.background = new Color('#2a2d33');
    this.scene.add(this.set.mesh, this.helpers.group, this.proxy);
    this.editorCamera.position.set(4.6, 3.4, 6.4);
    this.editorCamera.layers.enable(HELPER_LAYER);

    // 反比深度：近處層次較多，與常見的單目深度模型輸出一致
    const z = positionView.z.negate();
    const near = this.depthNear.reciprocal();
    const far = this.depthFar.reciprocal();
    const value = z.max(0.001).reciprocal().sub(far).div(near.sub(far)).clamp(0, 1);
    this.depthMaterial.colorNode = vec3(value);
  }

  static async create(canvas: HTMLCanvasElement, pointerArea: HTMLElement, events: StudioEvents, forceWebGL: boolean) {
    const studio = new Studio(canvas, events, forceWebGL);
    await studio.renderer.init();
    studio.setupControls(pointerArea);
    studio.renderer.setAnimationLoop(() => studio.tick());
    return studio;
  }

  get backend() {
    return (this.renderer.backend as unknown as { isWebGPUBackend?: boolean }).isWebGPUBackend ? 'WebGPU' : 'WebGL 2';
  }

  private setupControls(area: HTMLElement) {
    this.orbit = new OrbitControls(this.editorCamera, area);
    this.orbit.target.set(0, 1, 0);
    this.orbit.maxDistance = 25;
    this.orbit.update();
    this.orbit.addEventListener('change', () => (this.dirty = true));

    this.gizmo = new TransformControls(this.editorCamera, area);
    this.gizmo.setSize(0.8);
    this.gizmo.getRaycaster().layers.enableAll();
    this.scene.add(toHelperLayer(this.gizmo.getHelper()));
    this.gizmo.addEventListener('change', () => (this.dirty = true));
    this.gizmo.addEventListener('dragging-changed', (e) => {
      this.orbit.enabled = !e.value;
      if (e.value) this.events.onGizmoStart();
      else this.events.onGizmoEnd();
    });
    this.gizmo.addEventListener('objectChange', () => {
      if (!this.selection) return;
      const { position, rotation, scale } = this.proxy;
      this.events.onGizmo({
        selection: this.selection,
        mode: this.mode,
        position: vec(position),
        rotation: [rotation.x * DEG, rotation.y * DEG, rotation.z * DEG],
        scale: vec(scale),
      });
    });

    let down: { x: number; y: number } | null = null;
    area.addEventListener('pointerdown', (e) => {
      down = e.button === 0 && !this.gizmo.dragging && this.gizmo.axis === null ? { x: e.clientX, y: e.clientY } : null;
    });
    area.addEventListener('pointerup', (e) => {
      if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4) return;
      const r = area.getBoundingClientRect();
      const ndc = new Vector2(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2);
      this.events.onPick(this.pick(ndc));
    });
  }

  private pick(ndc: Vector2): Selection | null {
    const ray = new Raycaster();
    ray.layers.enableAll();
    ray.setFromCamera(ndc, this.editorCamera);
    // 燈具與相機的圖示優先，避免被大型物件擋住
    const icons = [this.helpers.cameraHandle, ...[...this.lights.values()].filter((l) => l.icon.object.visible).map((l) => l.icon.handle)];
    const targets = [...[...this.actors.values()].flatMap((a) => a.meshes), ...[...this.props.values()].map((p) => p.mesh)];
    const hit = ray.intersectObjects(icons, false)[0] ?? ray.intersectObjects(targets, false)[0];
    return (hit?.object.userData.pick as Selection | undefined) ?? null;
  }

  // ---- 與專案同步 ----

  /** 讓棚內物件與專案一致。素材載入完成後才算完成。 */
  sync(project: Project): Promise<void> {
    this.project = project;
    this.set.setKind(project.set);
    this.syncProps(project);
    this.syncLights(project);
    this.applyFrame();
    this.syncing = this.syncMannequins(project).then(() => {
      if (this.project === project) this.applyFrame();
    });
    return this.syncing;
  }

  private async syncMannequins(project: Project) {
    for (const [id, actor] of this.actors) {
      const data = project.mannequins.find((m) => m.id === id);
      if (!data || data.body !== actor.body) {
        actor.dispose();
        this.actors.delete(id);
      }
    }
    for (const id of this.clips.keys()) {
      if (id.startsWith('import:') && !project.importedMotions.some((m) => `import:${m.id}` === id)) this.clips.delete(id);
    }
    const jobs = project.mannequins.map(async (data) => {
      if (!this.actors.has(data.id)) {
        const template = await loadBody(data.body);
        const current = this.project?.mannequins.find((m) => m.id === data.id);
        if (this.disposed || this.actors.has(data.id) || current?.body !== data.body) return;
        const actor = new MannequinActor(data.body, template);
        for (const mesh of actor.meshes) mesh.userData.pick = { kind: 'mannequin', id: data.id } satisfies Selection;
        this.actors.set(data.id, actor);
        this.scene.add(actor.object);
      }
      await this.loadClip(project, data.motion.motionId);
    });
    await Promise.all(jobs);
  }

  private clipKey(project: Project, motionId: string) {
    return project.importedMotions.some((m) => m.id === motionId) ? `import:${motionId}` : motionId;
  }

  private async loadClip(project: Project, motionId: string) {
    const key = this.clipKey(project, motionId);
    if (this.clips.has(key)) return;
    const imported = project.importedMotions.find((m) => m.id === motionId);
    try {
      this.clips.set(key, imported ? decodeMotion(imported.data) : await loadLibraryMotion(motionId));
      this.failedClips.delete(key);
    } catch (e) {
      if (!this.failedClips.has(key)) {
        this.failedClips.add(key);
        this.events.onProblem(`動作「${imported?.name ?? motionId}」無法載入：${(e as Error).message}`);
      }
    }
  }

  private syncProps(project: Project) {
    for (const [id, actor] of this.props) {
      if (!project.props.some((p) => p.id === id && p.kind === actor.kind)) {
        actor.mesh.removeFromParent();
        actor.mesh.geometry.dispose();
        actor.material.dispose();
        this.props.delete(id);
      }
    }
    for (const data of project.props) {
      let actor = this.props.get(data.id);
      if (!actor) {
        const material = new MeshStandardNodeMaterial({ roughness: 0.7 });
        const mesh = new Mesh(PROP_GEOMETRY[data.kind](), material);
        mesh.castShadow = mesh.receiveShadow = true;
        mesh.userData.pick = { kind: 'prop', id: data.id } satisfies Selection;
        actor = { mesh, material, kind: data.kind };
        this.props.set(data.id, actor);
        this.scene.add(mesh);
      }
      actor.material.color.set(data.color);
      actor.mesh.position.set(...data.position);
      actor.mesh.rotation.set(data.rotation[0] / DEG, data.rotation[1] / DEG, data.rotation[2] / DEG);
      actor.mesh.scale.set(...data.size);
    }
  }

  private syncLights(project: Project) {
    for (const [id, entry] of this.lights) {
      if (!project.lights.some((l) => l.id === id && l.kind === entry.light.kind)) {
        entry.light.dispose();
        entry.icon.dispose();
        this.lights.delete(id);
      }
    }
    for (const data of project.lights) {
      if (this.lights.has(data.id)) continue;
      const entry = { light: new StudioLight(data.kind), icon: new LightIcon(data.id) };
      this.lights.set(data.id, entry);
      this.scene.add(entry.light.object, entry.icon.object);
    }
  }

  private lightTarget(project: Project, light: Light): Vec3 {
    const m = light.aimAt && project.mannequins.find((o) => o.id === light.aimAt);
    return m ? [m.position[0], m.position[1] + m.height * 0.75, m.position[2]] : light.target;
  }

  setFrame(frame: number) {
    this.frame = frame;
    this.applyFrame();
  }

  setSelection(selection: Selection | null, mode: GizmoMode) {
    this.selection = selection;
    this.mode = mode;
    this.applyFrame();
  }

  setViews(views: { editor: Rect | null; camera: Rect | null }) {
    this.views = views;
    this.dirty = true;
  }

  /** 把目前格的姿勢、相機、燈光與編輯輔助物件套用到場景。 */
  private applyFrame() {
    const { project } = this;
    if (!project) return;
    this.poseAt(project, this.frame);

    for (const data of project.lights) {
      const entry = this.lights.get(data.id);
      if (!entry) continue;
      const target = this.lightTarget(project, data);
      entry.light.update(data, target);
      entry.icon.update(data, new Vector3(...target), this.selection?.kind === 'light' && this.selection.id === data.id);
    }
    this.updateHelpers(project);
    this.dirty = true;
  }

  private poseAt(project: Project, frame: number) {
    for (const data of project.mannequins) {
      const actor = this.actors.get(data.id);
      if (!actor) continue;
      actor.update(data);
      const clip = this.clips.get(this.clipKey(project, data.motion.motionId));
      if (clip) {
        const seconds = (frame - data.motion.startFrame) / TIMELINE_FPS;
        // 開始時間未到前，停在動作的第一個姿勢
        actor.applyPose(clip.joints, samplePose(clip, Math.max(0, seconds), data.motion.ending));
      }
    }
    const pose = cameraAt(project.camera, frame);
    this.shotCamera.position.set(...pose.position);
    this.shotCamera.lookAt(...pose.target);
    this.shotCamera.userData.focal = pose.focal;
    this.shotCamera.fov = verticalFov(pose.focal, this.shotCamera.aspect);
    this.shotCamera.updateProjectionMatrix();
  }

  private updateHelpers(project: Project) {
    const { ring, box, camera, cameraHandle } = this.helpers;
    const s = this.selection;
    const mannequin = s?.kind === 'mannequin' ? project.mannequins.find((m) => m.id === s.id) : undefined;
    const prop = s?.kind === 'prop' ? project.props.find((p) => p.id === s.id) : undefined;
    const light = s?.kind === 'light' ? project.lights.find((l) => l.id === s.id) : undefined;
    ring.visible = !!mannequin;
    if (mannequin) ring.position.set(mannequin.position[0], mannequin.position[1] + 0.006, mannequin.position[2]);
    box.visible = !!prop;
    if (prop) {
      const mesh = this.props.get(prop.id)!.mesh;
      box.position.copy(mesh.position);
      box.rotation.copy(mesh.rotation);
      box.scale.copy(mesh.scale);
    }
    this.shotCamera.updateMatrixWorld();
    cameraHandle.position.copy(this.shotCamera.position);
    cameraHandle.quaternion.copy(this.shotCamera.quaternion);
    camera.visible = s?.kind === 'camera';

    // 操作把手
    const { gizmo, proxy, mode } = this;
    const movable = mannequin ?? prop ?? (light && light.kind !== 'ambient' ? light : undefined);
    if (!movable && s?.kind !== 'camera') {
      gizmo.detach();
      return;
    }
    if (!gizmo.dragging) {
      // 假人只繞 Y 軸轉；用 YXZ 順序才能得到完整的 ±180 度
      proxy.rotation.order = mannequin ? 'YXZ' : 'XYZ';
      proxy.rotation.set(0, 0, 0);
      proxy.scale.set(1, 1, 1);
      if (s?.kind === 'camera') {
        const pose = cameraAt(project.camera, this.frame);
        proxy.position.set(...(mode === 'aim' ? pose.target : pose.position));
      } else if (light) {
        proxy.position.set(...(mode === 'aim' ? this.lightTarget(project, light) : light.position));
      } else if (mannequin) {
        proxy.position.set(...mannequin.position);
        proxy.rotation.y = mannequin.heading / DEG;
      } else if (prop) {
        proxy.position.set(...prop.position);
        proxy.rotation.set(prop.rotation[0] / DEG, prop.rotation[1] / DEG, prop.rotation[2] / DEG);
        proxy.scale.set(...prop.size);
      }
    }
    const canRotate = !!(mannequin || prop);
    const gizmoMode = mode === 'rotate' && canRotate ? 'rotate' : mode === 'scale' && prop ? 'scale' : 'translate';
    gizmo.setMode(gizmoMode);
    const yOnly = gizmoMode === 'rotate' && !!mannequin;
    gizmo.showX = gizmo.showZ = !yOnly;
    gizmo.showE = gizmo.showXYZE = !yOnly;
    if (gizmo.object !== proxy) gizmo.attach(proxy);
  }

  // ---- 預覽 ----

  private tick() {
    const now = performance.now();
    if (now - this.stats.since > 1000) {
      this.events.onStats({
        fps: Math.round((this.stats.frames * 1000) / (now - this.stats.since)),
        backend: this.backend,
      });
      this.stats = { frames: 0, since: now };
    }
    if (this.busy || !this.dirty || this.disposed) return;
    this.dirty = false;
    this.stats.frames++;
    this.renderPreview();
  }

  private renderPreview() {
    const { renderer } = this;
    const ratio = Math.min(window.devicePixelRatio, 2);
    const [w, h] = [this.canvas.clientWidth, this.canvas.clientHeight];
    if (!w || !h) return;
    const size = renderer.getSize(new Vector2());
    if (size.x !== w || size.y !== h || renderer.getPixelRatio() !== ratio) {
      renderer.setPixelRatio(ratio);
      renderer.setSize(w, h, false);
    }
    renderer.setScissorTest(true);
    renderer.autoClear = true;
    for (const [camera, rect] of [
      [this.editorCamera, this.views.editor],
      [this.shotCamera, this.views.camera],
    ] as const) {
      if (!rect || rect.width < 2 || rect.height < 2) continue;
      camera.aspect = rect.width / rect.height;
      if (camera === this.shotCamera) camera.fov = verticalFov(camera.userData.focal as number, camera.aspect);
      camera.updateProjectionMatrix();
      if (camera === this.shotCamera) this.helpers.camera.update();
      renderer.setViewport(rect.x, rect.y, rect.width, rect.height);
      renderer.setScissor(rect.x, rect.y, rect.width, rect.height);
      renderer.render(this.scene, camera);
      renderer.autoClear = false;
    }
    renderer.autoClear = true;
  }

  /** 把編輯視角目前的位置與方向轉成相機狀態。 */
  editorPose() {
    return { position: vec(this.editorCamera.position), target: vec(this.orbit.target) };
  }

  // ---- 輸出 ----

  /** 等待素材就緒，並在輸出期間暫停預覽。 */
  async beginOutput(project: Project, frames: number[], aspect: number) {
    this.busy = true;
    await this.sync(project);
    this.shotCamera.aspect = aspect;
    shadowSamples.blocker.value = OUTPUT_SAMPLES.blocker;
    shadowSamples.filter.value = OUTPUT_SAMPLES.filter;
    this.measureDepth(project, frames);
  }

  endOutput() {
    shadowSamples.blocker.value = PREVIEW_SAMPLES.blocker;
    shadowSamples.filter.value = PREVIEW_SAMPLES.filter;
    this.busy = false;
    this.applyFrame();
  }

  /** 整個鏡頭段共用同一組遠近範圍，亮度才不會逐格跳動。 */
  private measureDepth(project: Project, frames: number[]) {
    let [near, far, floor] = [Infinity, 0, Infinity];
    const p = new Vector3();
    const include = (point: Vector3, margin: number) => {
      const z = -point.applyMatrix4(this.shotCamera.matrixWorldInverse).z;
      if (z + margin <= 0) return;
      near = Math.min(near, z - margin);
      far = Math.max(far, z + margin);
    };
    for (const frame of frames) {
      this.poseAt(project, frame);
      this.scene.updateMatrixWorld(true);
      this.shotCamera.updateMatrixWorld(true);
      for (const actor of this.actors.values()) {
        for (const joint of ['head', 'hand_l', 'hand_r', 'foot_l', 'foot_r', 'pelvis', 'lowerarm_l', 'lowerarm_r', 'calf_l', 'calf_r']) {
          include(actor.point(joint, p), 0.18);
        }
      }
      for (const { mesh } of this.props.values()) include(mesh.getWorldPosition(p), mesh.scale.length() / 2);
      // 畫面下緣看到的地面
      const eye = this.shotCamera.position;
      for (const x of [-1, 1]) {
        const ray = p.set(x, -1, 0.5).unproject(this.shotCamera).sub(eye);
        if (ray.y >= 0) continue;
        const hit = ray.multiplyScalar(-eye.y / ray.y).add(eye).applyMatrix4(this.shotCamera.matrixWorldInverse);
        if (hit.z < 0) floor = Math.min(floor, -hit.z);
      }
    }
    if (far === 0) [near, far] = [1, 10];
    // 近處地面也留在範圍內才不會全白；設下限是為了保住主體的層次
    near = Math.max(Math.min(near, Math.max(floor, near * 0.65)), 0.1);
    this.depthNear.value = near;
    // 主體之後多留一段，讓地面與背景有層次並逐漸變黑
    this.depthFar.value = far + (far - near) + 1;
  }

  /**
   * three.js 的蒙皮與燈光只在「螢幕刷新格號」改變時更新。輸出比刷新快時，
   * 不主動推進就會重複畫出舊的姿勢。three.js 沒有公開的方法，版本已固定。
   */
  private advanceFrame() {
    (this.renderer as unknown as { _nodes: { nodeFrame: { update(): void } } })._nodes.nodeFrame.update();
  }

  /** 把某一格畫成指定的畫面類型，結果寫入 ctx 的畫布。 */
  async renderPass(project: Project, pass: Pass, frame: number, ctx: OffscreenCanvasRenderingContext2D) {
    const { width, height } = ctx.canvas;
    this.shotCamera.aspect = width / height;
    this.poseAt(project, frame);
    this.advanceFrame();
    this.scene.updateMatrixWorld(true);
    this.shotCamera.updateMatrixWorld(true);

    if (pass === 'skeleton') {
      const actors = project.mannequins.flatMap((m) => this.actors.get(m.id) ?? []);
      drawSkeletons(ctx, actors, this.shotCamera, width, height);
      return;
    }
    if (pass === 'lit') {
      const { renderer } = this;
      renderer.setPixelRatio(1);
      const [w, h] = [width * LIT_SUPERSAMPLE, height * LIT_SUPERSAMPLE];
      renderer.setSize(w, h, false);
      renderer.setScissorTest(false);
      renderer.setViewport(0, 0, w, h);
      renderer.render(this.scene, this.shotCamera);
      ctx.drawImage(renderer.domElement, 0, 0, width, height);
      return;
    }
    await this.renderData(project, pass, ctx);
  }

  private roleMaterial(hex: string) {
    let material = this.roleMaterials.get(hex);
    if (!material) this.roleMaterials.set(hex, (material = flatMaterial(hex)));
    return material;
  }

  private async renderData(project: Project, pass: 'roles' | 'depth', ctx: OffscreenCanvasRenderingContext2D) {
    const { renderer, scene } = this;
    const { width, height } = ctx.canvas;
    this.dataTarget ??= new RenderTarget(width, height, { samples: 0 });
    const target = this.dataTarget;
    target.setSize(width, height);
    const restore: (() => void)[] = [];
    const swap = (mesh: Mesh, material: Material) => {
      const original = mesh.material;
      mesh.material = material;
      restore.push(() => (mesh.material = original));
    };
    for (const data of project.mannequins) {
      const material = pass === 'roles' ? this.roleMaterial(data.roleColor) : this.depthMaterial;
      for (const mesh of this.actors.get(data.id)?.meshes ?? []) swap(mesh, material);
    }
    for (const { mesh } of this.props.values()) swap(mesh, pass === 'roles' ? this.blackMaterial : this.depthMaterial);
    if (pass === 'depth') swap(this.set.mesh, this.depthMaterial);
    const { background } = scene;
    scene.background = new Color(0, 0, 0);
    this.set.mesh.visible = pass === 'depth';
    let pixels: Uint8Array;
    try {
      renderer.setRenderTarget(target);
      renderer.render(scene, this.shotCamera);
      renderer.setRenderTarget(null);
      pixels = (await renderer.readRenderTargetPixelsAsync(target, 0, 0, width, height)) as Uint8Array;
    } finally {
      renderer.setRenderTarget(null);
      restore.forEach((f) => f());
      scene.background = background;
      this.set.mesh.visible = true;
    }
    const image = ctx.createImageData(width, height);
    const flip = this.backend === 'WebGL 2';
    const row = width * 4;
    for (let y = 0; y < height; y++) {
      image.data.set(pixels.subarray(y * row, (y + 1) * row), (flip ? height - 1 - y : y) * row);
    }
    for (let i = 3; i < image.data.length; i += 4) image.data[i] = 255;
    ctx.putImageData(image, 0, 0);
  }

  dispose() {
    this.disposed = true;
    this.renderer.setAnimationLoop(null);
    this.orbit?.dispose();
    this.gizmo?.dispose();
    this.renderer.dispose();
  }
}
