import {
  BoxGeometry,
  Color,
  CylinderGeometry,
  Euler,
  Mesh,
  MeshBasicNodeMaterial,
  MeshStandardNodeMaterial,
  NeutralToneMapping,
  Object3D,
  PerspectiveCamera,
  Plane,
  Quaternion,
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
import { clipDrift, conform, decodeMotion, motionSeconds, type MotionClip } from '../motion/clip';
import { DEFAULT_IDLE, DEFAULT_WALK, loadLibraryMotion } from '../motion/library';
import type { Pass } from '../output/passes';
import type { CameraPose, Hold, Light, Mannequin, Project, Prop, PropKind, Selection, Vec3 } from '../project/types';
import { onAirAt, shotPoseAt, trackOffset, verticalFov } from '../shot/camera';
import { wrapAngleDeg } from '../shot/viewfinder';
import { chestAt, isPresent, mannequinAt, mannequinLegs, type TravelLeg } from '../shot/travel';
import { CameraRig, HELPER_LAYER, LightIcon, makeHelpers, toHelperLayer, type RoutePath } from './helpers';
import { StudioLight } from './lights';
import { MannequinActor, loadBody } from './mannequin';
import { Performer, type PropState } from './perform';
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
/** 位移路線上的一點：via 為轉彎點的編號，null 為目的地。 */
export interface RoutePoint {
  moveId: string;
  via: number | null;
}
export interface GizmoChange {
  selection: Selection;
  mode: GizmoMode;
  /** 有值時，拖曳的是路線上的這一點，而不是物件的起始位置。 */
  route: RoutePoint | null;
  /** 有值時，道具在手上；拖曳改變的是相對於手的位置與角度。 */
  hold: Pick<Hold, 'id' | 'offset' | 'rotation'> | null;
  position: Vec3;
  rotation: Vec3;
  scale: Vec3;
}
export interface StudioEvents {
  onPick(selection: Selection | null): void;
  onRoutePick(point: RoutePoint): void;
  /** 在路線上點一下：在第 index 個轉彎點之前插入新的轉彎點。 */
  onRouteInsert(moveId: string, index: number, position: Vec3): void;
  /** 選位置時點了地面。 */
  onGround(position: Vec3): void;
  onGizmo(change: GizmoChange): void;
  onGizmoStart(): void;
  onGizmoEnd(): void;
  onDeviceLost(message: string): void;
  onStats(stats: { fps: number; backend: string }): void;
  onProblem(message: string): void;
}

const PREVIEW_SAMPLES = { blocker: 12, filter: 20 };
const MOBILE_PREVIEW_SAMPLES = { blocker: 4, filter: 6 };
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
const degrees = (e: Euler): Vec3 => [e.x * DEG, e.y * DEG, e.z * DEG];
const UP = new Vector3(0, 1, 0);
const GROUND = new Plane(UP, 0);
const dist = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
/** 點擊離路線這麼近（像素）就算點在路線上。 */
const ROUTE_HIT = 9;

export interface Views {
  editor: Rect | null;
  /** 依序繪製的機位畫面。 */
  cameras: { id: string; rect: Rect }[];
}
export interface XRSessionCallbacks {
  onPose(sample: { position: Vec3; yaw: number; pitch: number; timeMs: number }): void;
  onTrackingLost(lost: boolean): void;
  onSessionEnd(): void;
  onFrame?(timeMs: number): void;
}
/** 一段連續畫面：同一個機位的一串格，共用同一組深度範圍。 */
export interface OutputTake {
  cameraId: string;
  frames: number[];
}

export class Studio {
  private readonly renderer: WebGPURenderer;
  private readonly scene = new Scene();
  private readonly editorCamera = new PerspectiveCamera(45, 1, 0.05, 80);
  private readonly rigs = new Map<string, CameraRig>();
  private readonly set = makeSet();
  private readonly helpers = makeHelpers();
  private readonly actors = new Map<string, MannequinActor>();
  private readonly props = new Map<string, PropActor>();
  private readonly lights = new Map<string, { light: StudioLight; icon: LightIcon }>();
  private readonly clips = new Map<string, MotionClip>();
  private readonly failedClips = new Set<string>();
  private readonly performer = new Performer((project, id) => this.clips.get(this.clipKey(project, id)));
  private readonly propStates = new Map<string, PropState>();
  private readonly depthNear = uniform(1);
  private readonly depthFar = uniform(10);
  private readonly depthMaterial = new MeshBasicNodeMaterial({ toneMapped: false });
  private readonly blackMaterial = flatMaterial('#000000');
  /** 不在場的物件：只在編輯視角以半透明顯示。 */
  private readonly ghostMaterial = new MeshBasicNodeMaterial({ color: '#aeb8c8', transparent: true, opacity: 0.22, depthWrite: false });
  private takes: { cameraId: string; near: number; far: number }[] = [];
  private readonly roleMaterials = new Map<string, MeshBasicNodeMaterial>();
  private dataTarget: RenderTarget | null = null;
  private readonly proxy = new Object3D();
  private orbit!: OrbitControls;
  private gizmo!: TransformControls;
  private project: Project | null = null;
  private selection: Selection | null = null;
  private mode: GizmoMode = 'move';
  private point: RoutePoint | null = null;
  private placing = false;
  private routes: RoutePath[] = [];
  private frame = 0;
  private views: Views = { editor: null, cameras: [] };
  private viewfinderOverride: { cameraId: string; pose: CameraPose } | null = null;
  private mobilePreview = false;
  private dirty = true;
  private busy = false;
  private disposed = false;
  private stats = { frames: 0, since: performance.now() };
  private syncing: Promise<void> = Promise.resolve();
  private xrSession: XRSession | null = null;
  private xrCallbacks: XRSessionCallbacks | null = null;
  private xrTrackingLostState: boolean | null = null;
  private lastXrYaw = 0;
  private readonly handleXrSessionEnd = () => {
    const callbacks = this.xrCallbacks;
    this.xrSession = null;
    this.xrCallbacks = null;
    this.xrTrackingLostState = null;
    this.dirty = true;
    callbacks?.onSessionEnd();
  };

  private constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly events: StudioEvents,
    forceWebGL: boolean,
  ) {
    this.renderer = new WebGPURenderer({ canvas, antialias: true, forceWebGL, powerPreference: 'high-performance' });
    this.renderer.shadowMap.enabled = true;
    this.renderer.toneMapping = NeutralToneMapping;
    if (forceWebGL) this.configureXR();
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

  private configureXR() {
    this.renderer.xr.enabled = true;
    this.renderer.xr.setReferenceSpaceType('local-floor');
    // 維持不透明 3D 棚景背景（alpha = 1），避免 Three.js 因 immersive-ar 的 alpha-blend 改寫為透明
    this.renderer.xr.getEnvironmentBlendMode = () => 'opaque';
  }

  static async create(canvas: HTMLCanvasElement, pointerArea: HTMLElement, events: StudioEvents, forceWebGL: boolean) {
    const studio = new Studio(canvas, events, forceWebGL);
    await studio.renderer.init();
    studio.setupControls(pointerArea);
    studio.renderer.setAnimationLoop((time, frame) => studio.tick(time, frame));
    return studio;
  }

  async startXRSession(session: XRSession, callbacks: XRSessionCallbacks) {
    await this.stopXRSession();
    this.configureXR();
    this.xrSession = session;
    this.xrCallbacks = callbacks;
    this.xrTrackingLostState = null;
    this.lastXrYaw = 0;
    try {
      await this.renderer.xr.setSession(session);
      session.addEventListener('end', this.handleXrSessionEnd);
      this.dirty = true;
    } catch (err) {
      this.xrSession = null;
      this.xrCallbacks = null;
      this.xrTrackingLostState = null;
      throw err;
    }
  }

  async stopXRSession() {
    const session = this.xrSession;
    this.xrSession = null;
    this.xrCallbacks = null;
    this.xrTrackingLostState = null;
    if (!session) return;
    session.removeEventListener('end', this.handleXrSessionEnd);
    try {
      await session.end();
    } catch {
      // session 可能已被系統返回鍵結束
    }
    this.dirty = true;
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
      this.events.onGizmo(this.gizmoChange(this.selection));
    });

    let down: { x: number; y: number } | null = null;
    area.addEventListener('pointerdown', (e) => {
      down = e.button === 0 && !this.gizmo.dragging && this.gizmo.axis === null ? { x: e.clientX, y: e.clientY } : null;
    });
    area.addEventListener('pointerup', (e) => {
      if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4) return;
      const r = area.getBoundingClientRect();
      const ndc = new Vector2(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2);
      if (this.placing) {
        const ray = new Raycaster();
        ray.setFromCamera(ndc, this.editorCamera);
        const p = ray.ray.intersectPlane(GROUND, new Vector3());
        if (p && Math.hypot(p.x, p.z) < 20) this.events.onGround([p.x, 0, p.z]);
        return;
      }
      if (!this.pickRoute(ndc, r)) this.events.onPick(this.pick(ndc));
    });
  }

  /** 把手拖曳後的位置，換算成專案裡的數值。 */
  private gizmoChange(selection: Selection): GizmoChange {
    const { proxy, mode } = this;
    const { position, rotation, scale } = proxy;
    const change: GizmoChange = { selection, mode, route: this.point, hold: null, position: vec(position), rotation: degrees(rotation), scale: vec(scale) };
    const project = this.project!;
    if (this.point) return change;
    if (selection.kind === 'camera') {
      const camera = project.cameras.find((o) => o.id === selection.id);
      if (camera) change.position = vec(position.clone().sub(new Vector3(...trackOffset(project, camera, this.frame))));
    } else if (selection.kind === 'mannequin') {
      const m = project.mannequins.find((o) => o.id === selection.id)!;
      const { leg } = mannequinAt(project, m, this.frame);
      if (leg >= 0) change.route = { moveId: mannequinLegs(project, m)[leg].move.id, via: null };
    } else if (selection.kind === 'prop') {
      const state = this.propStates.get(selection.id);
      const holder = state?.hold && this.actors.get(state.hold.mannequinId);
      if (state?.hold && holder) {
        const grip = holder.grip(state.hold.hand);
        const back = grip.rotation.clone().invert();
        const own = back.clone().multiply(proxy.quaternion);
        change.hold = {
          id: state.hold.id,
          offset: vec(position.clone().sub(grip.position).applyQuaternion(back)),
          rotation: degrees(new Euler().setFromQuaternion(own)),
        };
      } else if (state) {
        if (state.leg) change.route = { moveId: state.leg.move.id, via: null };
        if (state.heading) {
          const base = new Quaternion().setFromAxisAngle(UP, -state.heading).multiply(proxy.quaternion);
          change.rotation = degrees(new Euler().setFromQuaternion(base));
        }
      }
    }
    return change;
  }

  /** 點在轉彎點、目的地或路線上時處理並回傳 true。 */
  private pickRoute(ndc: Vector2, area: DOMRect) {
    if (this.routes.length === 0) return false;
    const ray = new Raycaster();
    ray.layers.enableAll();
    ray.setFromCamera(ndc, this.editorCamera);
    const hit = ray.intersectObjects(this.helpers.routes.handles, false)[0];
    if (hit) {
      this.events.onRoutePick(hit.object.userData.route as RoutePoint);
      return true;
    }
    let best = { distance: ROUTE_HIT, moveId: '', index: 0, position: [0, 0, 0] as Vec3 };
    for (const route of this.routes) {
      route.points.forEach((p, i) => {
        const at = new Vector3(...p).project(this.editorCamera);
        const distance = Math.hypot(((at.x - ndc.x) * area.width) / 2, ((at.y - ndc.y) * area.height) / 2);
        if (at.z > 1 || distance >= best.distance) return;
        // 轉彎點依路線順序排列；數出這個位置之前有幾個
        const nearest = (q: Vec3) => route.points.reduce((k, o, n) => (dist(o, q) < dist(route.points[k], q) ? n : k), 0);
        best = { distance, moveId: route.moveId, index: route.via.filter((q) => nearest(q) < i).length, position: p };
      });
    }
    if (!best.moveId) return false;
    this.events.onRouteInsert(best.moveId, best.index, best.position);
    return true;
  }

  private pick(ndc: Vector2): Selection | null {
    const ray = new Raycaster();
    ray.layers.enableAll();
    ray.setFromCamera(ndc, this.editorCamera);
    // 燈具與相機的圖示優先，避免被大型物件擋住
    const icons = [...[...this.rigs.values()].map((c) => c.handle), ...[...this.lights.values()].filter((l) => l.icon.object.visible).map((l) => l.icon.handle)];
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
    this.syncCameras(project);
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
        this.performer.reset();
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
        this.performer.reset();
      }
      const ids = new Set(data.motions.map((s) => s.motionId));
      if (data.moves.length > 0) ids.add(DEFAULT_WALK);
      await Promise.all([...ids].map((id) => this.loadClip(project, id)));
    });
    await Promise.all([this.loadClip(project, DEFAULT_IDLE), ...jobs]);
  }

  private syncCameras(project: Project) {
    for (const [id, rig] of this.rigs) {
      if (project.cameras.some((c) => c.id === id)) continue;
      rig.dispose();
      this.rigs.delete(id);
    }
    for (const { id } of project.cameras) {
      if (this.rigs.has(id)) continue;
      const rig = new CameraRig(id);
      this.rigs.set(id, rig);
      this.scene.add(rig.object);
    }
  }

  private clipKey(project: Project, motionId: string) {
    return project.importedMotions.some((m) => m.id === motionId) ? `import:${motionId}` : motionId;
  }

  private async loadClip(project: Project, motionId: string) {
    const key = this.clipKey(project, motionId);
    if (this.clips.has(key)) return;
    const imported = project.importedMotions.find((m) => m.id === motionId);
    try {
      const clip = imported
        ? conform(decodeMotion(imported.data), (await loadLibraryMotion(DEFAULT_IDLE)).joints)
        : await loadLibraryMotion(motionId);
      this.clips.set(key, clip);
      this.performer.reset();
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

  private lightTarget(project: Project, light: Light, frame: number): Vec3 {
    const m = light.aimAt && project.mannequins.find((o) => o.id === light.aimAt);
    return m ? chestAt(project, m, frame) : light.target;
  }

  setFrame(frame: number) {
    this.frame = frame;
    this.applyFrame();
  }

  setSelection(selection: Selection | null, mode: GizmoMode, point: RoutePoint | null = null) {
    this.selection = selection;
    this.mode = mode;
    this.point = point;
    this.applyFrame();
  }

  /** 進入或離開「點地面選位置」。 */
  setPlacing(placing: boolean) {
    this.placing = placing;
    this.applyFrame();
  }

  setViews(views: Views) {
    this.views = views;
    this.dirty = true;
  }

  /** 取景模式即時機位預覽覆寫；僅影響即時監看預覽，輸出期間會忽略此覆寫以確保確定性。 */
  setViewfinderPose(override: { cameraId: string; pose: CameraPose } | null) {
    this.viewfinderOverride = override;
    if (this.busy) return;
    if (override) {
      const rig = this.rigs.get(override.cameraId);
      if (rig) {
        this.applyRigPose(rig, override.pose);
        this.dirty = true;
      }
      return;
    }
    this.applyFrame();
  }

  /** 手機取景即時預覽降級：限制像素倍率並降低軟陰影取樣，不影響桌機預覽與輸出畫質。 */
  setMobilePreview(enabled: boolean) {
    if (this.mobilePreview === enabled) return;
    this.mobilePreview = enabled;
    if (!this.busy) {
      const samples = enabled ? MOBILE_PREVIEW_SAMPLES : PREVIEW_SAMPLES;
      shadowSamples.blocker.value = samples.blocker;
      shadowSamples.filter.value = samples.filter;
    }
    this.dirty = true;
  }

  private applyRigPose(rig: CameraRig, pose: CameraPose) {
    rig.camera.position.set(...pose.position);
    rig.camera.lookAt(...pose.target);
    rig.focal = pose.focal;
    rig.camera.fov = verticalFov(pose.focal, rig.camera.aspect);
    rig.camera.updateProjectionMatrix();
  }

  /** 把目前格的姿勢、相機、燈光與編輯輔助物件套用到場景。 */
  private applyFrame() {
    const { project } = this;
    if (!project) return;
    this.poseAt(project, this.frame);
    for (const data of project.lights) {
      const lit = isPresent(data.presence, this.frame);
      const target = new Vector3(...this.lightTarget(project, data, this.frame));
      this.lights.get(data.id)?.icon.update(data, target, this.selection?.kind === 'light' && this.selection.id === data.id, lit);
    }
    this.updateHelpers(project);
    this.dirty = true;
  }

  private poseAt(project: Project, frame: number) {
    const actorOf = (id: string) => this.actors.get(id);
    // 放開道具的位置取決於那一格的手，須在擺好目前這格之前算好
    const phases = project.props.map((data) => this.performer.prepareProp(project, data, actorOf));
    for (const data of project.mannequins) {
      const actor = this.actors.get(data.id);
      if (!actor) continue;
      this.performer.pose(project, data, actor, frame);
      this.setPresent(actor.meshes, actor.material, isPresent(data.presence, frame));
    }
    project.props.forEach((data, i) => {
      const { mesh, material } = this.props.get(data.id)!;
      const state = this.performer.propAt(project, data, phases[i], frame, actorOf);
      this.propStates.set(data.id, state);
      mesh.position.copy(state.position);
      mesh.quaternion.copy(state.rotation);
      this.setPresent([mesh], material, state.visible);
    });
    for (const data of project.lights) {
      this.lights.get(data.id)?.light.update(data, this.lightTarget(project, data, frame), isPresent(data.presence, frame));
    }
    for (const data of project.cameras) {
      const rig = this.rigs.get(data.id)!;
      const pose =
        !this.busy && this.viewfinderOverride?.cameraId === data.id
          ? this.viewfinderOverride.pose
          : shotPoseAt(project, data, frame);
      this.applyRigPose(rig, pose);
    }
  }

  /** 不在場的物件移到編輯輔助圖層，機位與輸出就看不到，也不投影。 */
  private setPresent(meshes: Mesh[], material: Material, present: boolean) {
    for (const mesh of meshes) {
      mesh.layers.set(present ? 0 : HELPER_LAYER);
      mesh.castShadow = present;
      mesh.material = present ? material : this.ghostMaterial;
    }
  }

  private presentIn(project: Project, frame: number) {
    return {
      mannequins: project.mannequins.filter((m) => isPresent(m.presence, frame)),
      props: project.props.filter((o) => this.propStates.get(o.id)?.visible),
    };
  }

  private routesOf(project: Project, mannequin: Mannequin | undefined, prop: Prop | undefined): RoutePath[] {
    let legs: TravelLeg[] = [];
    if (mannequin) legs = mannequinLegs(project, mannequin);
    else if (prop?.moves.length) {
      legs = this.performer.prepareProp(project, prop, (id) => this.actors.get(id)).flatMap((p) => p.legs);
      // 取得放開的位置會擺動假人，擺回目前這格
      this.poseAt(project, this.frame);
    }
    return legs.map((leg) => {
      const n = Math.min(5000, Math.max(12, Math.ceil(leg.length * 12)));
      return {
        moveId: leg.move.id,
        points: Array.from({ length: n + 1 }, (_, i) => leg.pathAt((leg.length * i) / n).position),
        via: leg.move.via,
        to: leg.move.to,
      };
    });
  }

  private updateHelpers(project: Project) {
    const { ring, box, routes } = this.helpers;
    const s = this.selection;
    const mannequin = s?.kind === 'mannequin' ? project.mannequins.find((m) => m.id === s.id) : undefined;
    const prop = s?.kind === 'prop' ? project.props.find((p) => p.id === s.id) : undefined;
    const light = s?.kind === 'light' ? project.lights.find((l) => l.id === s.id) : undefined;
    ring.visible = !!mannequin;
    const standing = mannequin && mannequinAt(project, mannequin, this.frame);
    if (standing) ring.position.set(standing.position[0], standing.position[1] + 0.006, standing.position[2]);
    this.routes = this.routesOf(project, mannequin, prop);
    routes.update(this.routes, this.point);
    box.visible = !!prop;
    if (prop) {
      const mesh = this.props.get(prop.id)!.mesh;
      box.position.copy(mesh.position);
      box.rotation.copy(mesh.rotation);
      box.scale.copy(mesh.scale);
    }
    const onAir = onAirAt(project.shot, this.frame);
    for (const [id, rig] of this.rigs) rig.update(s?.kind === 'camera' && s.id === id, project.cameras.length > 1 && id === onAir);

    // 操作把手
    const { gizmo, proxy, mode } = this;
    const movable = mannequin ?? prop ?? (light && light.kind !== 'ambient' ? light : undefined);
    const camera = s?.kind === 'camera' ? project.cameras.find((c) => c.id === s.id) : undefined;
    if (this.placing || this.views.editor === null || (!movable && !camera)) {
      gizmo.detach();
      return;
    }
    if (!gizmo.dragging) {
      // 假人只繞 Y 軸轉；用 YXZ 順序才能得到完整的 ±180 度
      proxy.rotation.order = mannequin ? 'YXZ' : 'XYZ';
      proxy.rotation.set(0, 0, 0);
      proxy.scale.set(1, 1, 1);
      const route = this.point && this.routes.find((o) => o.moveId === this.point!.moveId);
      if (route) {
        proxy.position.set(...(this.point!.via === null ? route.to : (route.via[this.point!.via] ?? route.to)));
      } else if (camera) {
        const pose = shotPoseAt(project, camera, this.frame);
        proxy.position.set(...(mode === 'aim' ? pose.target : pose.position));
      } else if (light) {
        proxy.position.set(...(mode === 'aim' ? this.lightTarget(project, light, this.frame) : light.position));
      } else if (standing) {
        // 走完或正在走時，把手放在這次位移的目的地
        const leg = standing.leg >= 0 ? mannequinLegs(project, mannequin)[standing.leg] : null;
        proxy.position.set(...(leg ? leg.move.to : mannequin.position));
        proxy.rotation.y = mannequin.heading / DEG;
      } else if (prop) {
        const state = this.propStates.get(prop.id)!;
        proxy.position.copy(state.leg ? new Vector3(...state.leg.move.to) : state.position);
        proxy.quaternion.copy(state.rotation);
        proxy.scale.set(...prop.size);
      }
    }
    // 走動中的面向由路線決定，只有起始面向可以旋轉
    const canRotate = !this.point && !!(prop || (standing && standing.leg < 0));
    const gizmoMode = mode === 'rotate' && canRotate ? 'rotate' : mode === 'scale' && prop && !this.point ? 'scale' : 'translate';
    gizmo.setMode(gizmoMode);
    const yOnly = gizmoMode === 'rotate' && !!mannequin;
    gizmo.showX = gizmo.showZ = !yOnly;
    gizmo.showE = gizmo.showXYZE = !yOnly;
    if (gizmo.object !== proxy) gizmo.attach(proxy);
  }

  // ---- 預覽 ----

  private tick(_time?: number, xrFrame?: XRFrame) {
    const now = performance.now();
    if (now - this.stats.since > 1000) {
      this.events.onStats({
        fps: Math.round((this.stats.frames * 1000) / (now - this.stats.since)),
        backend: this.backend,
      });
      this.stats = { frames: 0, since: now };
    }
    if (this.xrSession && xrFrame) {
      const refSpace = this.renderer.xr.getReferenceSpace();
      const pose = refSpace ? xrFrame.getViewerPose(refSpace) : null;
      const lost = !pose || pose.emulatedPosition;
      if (this.xrTrackingLostState !== lost) {
        this.xrTrackingLostState = lost;
        this.xrCallbacks?.onTrackingLost(lost);
      }
      if (!lost && pose) {
        const { position: p, orientation: o } = pose.transform;
        const q = new Quaternion(o.x, o.y, o.z, o.w);
        const forward = new Vector3(0, 0, -1).applyQuaternion(q);
        const horiz = Math.hypot(forward.x, forward.z);
        const yaw = horiz < 1e-4 ? this.lastXrYaw : wrapAngleDeg(Math.atan2(forward.x, -forward.z) * DEG);
        this.lastXrYaw = yaw;
        const pitch = Math.atan2(forward.y, horiz) * DEG;
        this.xrCallbacks?.onPose({
          position: [p.x, p.y, p.z],
          yaw,
          pitch,
          timeMs: now,
        });
      }
      this.xrCallbacks?.onFrame?.(now);
      if (!pose || this.busy || this.disposed) return;
      this.dirty = false;
      this.stats.frames++;
      this.renderPreview();
      return;
    }
    if (this.busy || !this.dirty || this.disposed) return;
    this.dirty = false;
    this.stats.frames++;
    this.renderPreview();
  }

  private renderPreview() {
    const { renderer } = this;
    const xrPresenting = renderer.xr.isPresenting;
    const xrTarget = xrPresenting ? renderer.getOutputRenderTarget() : null;
    if (!xrPresenting) {
      const ratio = Math.min(window.devicePixelRatio, this.mobilePreview ? 1.5 : 2);
      const [w, h] = [this.canvas.clientWidth, this.canvas.clientHeight];
      if (!w || !h) return;
      const size = renderer.getSize(new Vector2());
      if (size.x !== w || size.y !== h || renderer.getPixelRatio() !== ratio) {
        renderer.setPixelRatio(ratio);
        renderer.setSize(w, h, false);
      }
    }
    const prevXrEnabled = renderer.xr.enabled;
    const prevScissorTest = xrTarget ? xrTarget.scissorTest : false;
    const prevViewport = xrTarget ? xrTarget.viewport.clone() : null;
    const prevScissor = xrTarget ? xrTarget.scissor.clone() : null;
    // 以虛擬取景機位（含相對對齊、比例尺、焦距與防手震）算圖，避免 Renderer 覆寫為原始 XR 雙眼相機
    if (xrPresenting) renderer.xr.enabled = false;
    try {
      if (xrTarget) {
        // 先以完全不透明底色清空整個 XR framebuffer，避免任何區域滲出背後 AR 實景相機畫面
        xrTarget.scissorTest = false;
        xrTarget.viewport.set(0, 0, xrTarget.width, xrTarget.height);
        renderer.setClearColor(0x111317, 1);
        renderer.clear(true, true, false);
      }
      renderer.setScissorTest(true);
      renderer.autoClear = true;
      const shots = this.views.cameras.flatMap(({ id, rect }) => ({ rig: this.rigs.get(id), rect }));
      for (const { rig, rect } of [{ rig: null, rect: this.views.editor }, ...shots]) {
        if (rig === undefined || !rect || rect.width < 2 || rect.height < 2) continue;
        const camera = rig?.camera ?? this.editorCamera;
        camera.aspect = rect.width / rect.height;
        if (rig) camera.fov = verticalFov(rig.focal, camera.aspect);
        camera.updateProjectionMatrix();
        rig?.refreshFrustum();
        if (xrTarget) {
          const [cw, ch] = [this.canvas.clientWidth, this.canvas.clientHeight];
          const sx = cw > 0 ? xrTarget.width / cw : 1;
          const sy = ch > 0 ? xrTarget.height / ch : 1;
          const vx = Math.max(0, Math.round(rect.x * sx));
          // WebGL XR framebuffer 原點在左下角，需由 DOM 上緣座標換算
          const vy = Math.max(0, xrTarget.height - Math.round((rect.y + rect.height) * sy));
          const vw = Math.min(xrTarget.width - vx, Math.max(1, Math.round(rect.width * sx)));
          const vh = Math.min(xrTarget.height - vy, Math.max(1, Math.round(rect.height * sy)));
          xrTarget.viewport.set(vx, vy, vw, vh);
          xrTarget.scissor.set(vx, vy, vw, vh);
          xrTarget.scissorTest = true;
        } else {
          renderer.setViewport(rect.x, rect.y, rect.width, rect.height);
          renderer.setScissor(rect.x, rect.y, rect.width, rect.height);
        }
        renderer.render(this.scene, camera);
        renderer.autoClear = false;
      }
      renderer.autoClear = true;
    } finally {
      if (xrTarget && prevViewport && prevScissor) {
        xrTarget.viewport.copy(prevViewport);
        xrTarget.scissor.copy(prevScissor);
        xrTarget.scissorTest = prevScissorTest;
      }
      if (xrPresenting) renderer.xr.enabled = prevXrEnabled;
    }
  }

  /** 走路動作的自然速度（公尺／秒，身高 1.68 公尺）；找不到明確的著地時為 null。 */
  estimateWalkSpeed(motionId: string): number | null {
    const { project } = this;
    const user = project?.mannequins.find((m) => this.actors.has(m.id) && m.motions.some((s) => s.motionId === motionId));
    const clip = project && this.clips.get(this.clipKey(project, motionId));
    if (!user || !clip) return null;
    const actor = this.actors.get(user.id)!;
    const drift = clipDrift(clip);
    const speed = drift ? Math.hypot(...drift) / Math.max(motionSeconds(clip), 0.1) : this.performer.gait(actor, clip).speed;
    this.applyFrame();
    return speed && Math.min(8, Math.max(0.2, speed * (1.68 / actor.restHeight)));
  }

  /** 讓道具在目前格附著到手上時，維持現在的方向。 */
  holdRotation(propId: string, mannequinId: string, hand: Hold['hand']): Vec3 {
    const state = this.propStates.get(propId);
    const actor = this.actors.get(mannequinId);
    if (!state || !actor) return [0, 0, 0];
    return degrees(new Euler().setFromQuaternion(actor.grip(hand).rotation.invert().multiply(state.rotation)));
  }

  /** 把編輯視角目前的位置與方向轉成相機狀態。 */
  editorPose() {
    return { position: vec(this.editorCamera.position), target: vec(this.orbit.target) };
  }

  // ---- 輸出 ----

  /** 等待素材就緒，並在輸出期間暫停預覽。 */
  async beginOutput(project: Project, takes: OutputTake[], aspect: number) {
    this.busy = true;
    await this.sync(project);
    for (const rig of this.rigs.values()) rig.camera.aspect = aspect;
    shadowSamples.blocker.value = OUTPUT_SAMPLES.blocker;
    shadowSamples.filter.value = OUTPUT_SAMPLES.filter;
    this.takes = takes.map(({ cameraId, frames }) => ({ cameraId, ...this.measureDepth(project, cameraId, frames) }));
  }

  endOutput() {
    const samples = this.mobilePreview ? MOBILE_PREVIEW_SAMPLES : PREVIEW_SAMPLES;
    shadowSamples.blocker.value = samples.blocker;
    shadowSamples.filter.value = samples.filter;
    this.busy = false;
    this.applyFrame();
  }

  /** 同一段連續畫面共用一組遠近範圍，亮度才不會逐格跳動。 */
  private measureDepth(project: Project, cameraId: string, frames: number[]) {
    const { camera } = this.rigs.get(cameraId)!;
    let [near, far, floor] = [Infinity, 0, Infinity];
    const p = new Vector3();
    const include = (point: Vector3, margin: number) => {
      const z = -point.applyMatrix4(camera.matrixWorldInverse).z;
      if (z + margin <= 0) return;
      near = Math.min(near, z - margin);
      far = Math.max(far, z + margin);
    };
    for (const frame of frames) {
      this.poseAt(project, frame);
      this.scene.updateMatrixWorld(true);
      camera.updateMatrixWorld(true);
      const present = this.presentIn(project, frame);
      for (const { id } of present.mannequins) {
        const actor = this.actors.get(id);
        if (!actor) continue;
        for (const joint of ['head', 'hand_l', 'hand_r', 'foot_l', 'foot_r', 'pelvis', 'lowerarm_l', 'lowerarm_r', 'calf_l', 'calf_r']) {
          include(actor.point(joint, p), 0.18);
        }
      }
      for (const { id } of present.props) {
        const { mesh } = this.props.get(id)!;
        include(mesh.getWorldPosition(p), mesh.scale.length() / 2);
      }
      // 畫面下緣看到的地面
      const eye = camera.position;
      for (const x of [-1, 1]) {
        const ray = p.set(x, -1, 0.5).unproject(camera).sub(eye);
        if (ray.y >= 0) continue;
        const hit = ray.multiplyScalar(-eye.y / ray.y).add(eye).applyMatrix4(camera.matrixWorldInverse);
        if (hit.z < 0) floor = Math.min(floor, -hit.z);
      }
    }
    if (far === 0) [near, far] = [1, 10];
    // 近處地面也留在範圍內才不會全白；設下限是為了保住主體的層次
    near = Math.max(Math.min(near, Math.max(floor, near * 0.65)), 0.1);
    // 主體之後多留一段，讓地面與背景有層次並逐漸變黑
    return { near, far: far + (far - near) + 1 };
  }

  /**
   * three.js 的蒙皮與燈光只在「螢幕刷新格號」改變時更新。輸出比刷新快時，
   * 不主動推進就會重複畫出舊的姿勢。three.js 沒有公開的方法，版本已固定。
   */
  private advanceFrame() {
    (this.renderer as unknown as { _nodes: { nodeFrame: { update(): void } } })._nodes.nodeFrame.update();
  }

  /** 把第 take 段的某一格畫成指定的畫面類型，結果寫入 ctx 的畫布。 */
  async renderPass(project: Project, pass: Pass, take: number, frame: number, ctx: OffscreenCanvasRenderingContext2D) {
    const { width, height } = ctx.canvas;
    const { cameraId, near, far } = this.takes[take];
    const { camera } = this.rigs.get(cameraId)!;
    this.depthNear.value = near;
    this.depthFar.value = far;
    camera.aspect = width / height;
    this.poseAt(project, frame);
    this.advanceFrame();
    this.scene.updateMatrixWorld(true);
    camera.updateMatrixWorld(true);

    if (pass === 'skeleton') {
      const actors = this.presentIn(project, frame).mannequins.flatMap((m) => this.actors.get(m.id) ?? []);
      drawSkeletons(ctx, actors, camera, width, height);
      return;
    }
    if (pass === 'lit') {
      const { renderer } = this;
      renderer.setPixelRatio(1);
      const [w, h] = [width * LIT_SUPERSAMPLE, height * LIT_SUPERSAMPLE];
      renderer.setSize(w, h, false);
      renderer.setScissorTest(false);
      renderer.setViewport(0, 0, w, h);
      renderer.render(this.scene, camera);
      ctx.drawImage(renderer.domElement, 0, 0, width, height);
      return;
    }
    await this.renderData(project, pass, camera, ctx);
  }

  private roleMaterial(hex: string) {
    let material = this.roleMaterials.get(hex);
    if (!material) this.roleMaterials.set(hex, (material = flatMaterial(hex)));
    return material;
  }

  private async renderData(project: Project, pass: 'roles' | 'depth', camera: PerspectiveCamera, ctx: OffscreenCanvasRenderingContext2D) {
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
      renderer.render(scene, camera);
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
    void this.stopXRSession();
    this.renderer.setAnimationLoop(null);
    this.orbit?.dispose();
    this.gizmo?.dispose();
    this.renderer.dispose();
  }
}
