import {
  BoxGeometry,
  BufferGeometry,
  CameraHelper,
  Color,
  CylinderGeometry,
  EdgesGeometry,
  Float32BufferAttribute,
  GridHelper,
  Group,
  Line,
  LineBasicNodeMaterial,
  LineSegments,
  Mesh,
  MeshBasicNodeMaterial,
  PerspectiveCamera,
  RingGeometry,
  SphereGeometry,
  Vector3,
  type Object3D,
} from 'three/webgpu';
import type { Light, Selection, Vec3 } from '../project/types';

/** 編輯輔助物件所在的圖層；相機視角與輸出都看不到。 */
export const HELPER_LAYER = 1;

const ACCENT = '#e8a33d';
const IDLE = '#7f8794';

export function toHelperLayer(object: Object3D) {
  object.traverse((o) => o.layers.set(HELPER_LAYER));
  return object;
}

const segments = (points: number[]) =>
  new BufferGeometry().setAttribute('position', new Float32BufferAttribute(points, 3));

function rectPoints(w: number, h: number) {
  const [x, y] = [w / 2, h / 2];
  return [-x, -y, 0, x, -y, 0, x, -y, 0, x, y, 0, x, y, 0, -x, y, 0, -x, y, 0, -x, -y, 0, -x, -y, 0, x, y, 0];
}
function conePoints(angle: number) {
  const r = Math.tan(Math.min(angle, 170) * (Math.PI / 360)) * 0.45;
  const out: number[] = [];
  for (let i = 0; i < 24; i++) {
    const [a, b] = [(i / 24) * Math.PI * 2, ((i + 1) / 24) * Math.PI * 2];
    out.push(Math.cos(a) * r, Math.sin(a) * r, -0.45, Math.cos(b) * r, Math.sin(b) * r, -0.45);
    if (i % 6 === 0) out.push(0, 0, 0, Math.cos(a) * r, Math.sin(a) * r, -0.45);
  }
  return out;
}

/** 燈具圖示：外形、照射方向線，以及可點選的實心球。 */
export class LightIcon {
  readonly object = new Group();
  readonly handle: Mesh;
  private readonly body = new Group();
  private readonly shape: LineSegments;
  private readonly beam: Line;
  private readonly line = new LineBasicNodeMaterial();
  private readonly fill = new MeshBasicNodeMaterial();
  private key = '';

  constructor(id: string) {
    this.shape = new LineSegments(new BufferGeometry(), this.line);
    this.beam = new Line(segments([0, 0, 0, 0, 0, -1]), this.line);
    this.handle = new Mesh(new SphereGeometry(0.09, 16, 12), this.fill);
    this.handle.userData.pick = { kind: 'light', id } satisfies Selection;
    this.body.add(this.shape, this.beam);
    this.object.add(this.body, this.handle);
    toHelperLayer(this.object);
  }

  update(light: Light, target: Vector3, selected: boolean, lit: boolean) {
    const key = `${light.kind}:${light.width}:${light.height}:${light.beamAngle}`;
    if (key !== this.key) {
      this.key = key;
      this.shape.geometry.dispose();
      this.shape.geometry = segments(light.kind === 'softbox' ? rectPoints(light.width, light.height) : conePoints(light.beamAngle));
    }
    this.object.position.set(...light.position);
    this.object.visible = light.kind !== 'ambient';
    this.body.lookAt(target);
    this.body.rotateY(Math.PI);
    this.beam.scale.z = Math.max(0.01, target.distanceTo(this.object.position));
    this.beam.visible = selected;
    this.line.color.set(selected ? ACCENT : IDLE);
    this.fill.color.set(light.enabled && lit ? (selected ? ACCENT : '#f5e6c8') : '#4a4f59');
  }

  dispose() {
    this.object.removeFromParent();
    this.shape.geometry.dispose();
    this.beam.geometry.dispose();
    this.handle.geometry.dispose();
    this.line.dispose();
    this.fill.dispose();
  }
}

/** 機位在編輯視角的外框與可點選的機身。 */
export class CameraRig {
  readonly object = new Group();
  readonly handle: Mesh;
  readonly camera = new PerspectiveCamera(30, 16 / 9, 0.05, 80);
  focal = 40;
  private readonly frustum: CameraHelper;
  private readonly fill = new MeshBasicNodeMaterial({ color: '#9ec1ff' });

  constructor(id: string) {
    this.frustum = new CameraHelper(this.camera);
    this.handle = new Mesh(new BoxGeometry(0.18, 0.13, 0.24), this.fill);
    this.handle.userData.pick = { kind: 'camera', id } satisfies Selection;
    this.object.add(this.frustum, this.handle);
    toHelperLayer(this.object);
  }

  update(selected: boolean, onAir: boolean) {
    this.camera.updateMatrixWorld();
    this.handle.position.copy(this.camera.position);
    this.handle.quaternion.copy(this.camera.quaternion);
    this.fill.color.set(selected ? ACCENT : onAir ? '#ff6b5e' : '#9ec1ff');
    this.frustum.visible = selected;
  }

  refreshFrustum() {
    this.frustum.update();
  }

  dispose() {
    this.object.removeFromParent();
    this.frustum.dispose();
    this.handle.geometry.dispose();
    this.fill.dispose();
  }
}

/** 一次位移在編輯視角的路線。 */
export interface RoutePath {
  moveId: string;
  /** 沿路線等距取樣的點。 */
  points: Vec3[];
  via: Vec3[];
  to: Vec3;
}

/** 選取物件的位移路線：線、轉彎點與目的地。 */
export class RouteView {
  readonly object = new Group();
  handles: Mesh[] = [];
  private readonly line = new LineBasicNodeMaterial({ color: ACCENT });
  private readonly idle = new MeshBasicNodeMaterial({ color: ACCENT });
  private readonly active = new MeshBasicNodeMaterial({ color: '#ffffff' });
  private readonly dot = new SphereGeometry(0.055, 16, 12);
  private readonly flag = new CylinderGeometry(0.11, 0.11, 0.03, 24);

  constructor() {
    toHelperLayer(this.object);
  }

  update(routes: RoutePath[], selected: { moveId: string; via: number | null } | null) {
    for (const o of this.object.children) if (o instanceof Line) o.geometry.dispose();
    this.object.clear();
    this.handles = [];
    for (const route of routes) {
      this.object.add(new Line(segments(route.points.flatMap(([x, y, z]) => [x, y + 0.015, z])), this.line));
      const add = (geometry: BufferGeometry, p: Vec3, via: number | null) => {
        const mesh = new Mesh(geometry, selected?.moveId === route.moveId && selected.via === via ? this.active : this.idle);
        mesh.position.set(p[0], p[1] + 0.02, p[2]);
        mesh.userData.route = { moveId: route.moveId, via };
        this.object.add(mesh);
        this.handles.push(mesh);
      };
      route.via.forEach((p, i) => add(this.dot, p, i));
      add(this.flag, route.to, null);
    }
    toHelperLayer(this.object);
  }
}

export function makeHelpers() {
  const group = new Group();
  const grid = new GridHelper(12, 24, new Color('#6b7280'), new Color('#9aa1ad'));
  grid.position.y = 0.002;
  const gridMaterial = grid.material;
  gridMaterial.transparent = true;
  gridMaterial.opacity = 0.35;

  // 1.8 公尺標尺，每 0.5 公尺一格
  const marks: number[] = [-2.75, 0, -1, -2.75, 1.8, -1];
  for (const y of [0, 0.5, 1, 1.5, 1.8]) marks.push(-2.83, y, -1, -2.67, y, -1);
  const ruler = new LineSegments(segments(marks), new LineBasicNodeMaterial({ color: '#c26a3a' }));

  const ring = new Mesh(
    new RingGeometry(0.36, 0.4, 48).rotateX(-Math.PI / 2),
    new MeshBasicNodeMaterial({ color: ACCENT }),
  );
  ring.position.y = 0.006;
  const box = new LineSegments(new EdgesGeometry(new BoxGeometry(1.02, 1.02, 1.02)), new LineBasicNodeMaterial({ color: ACCENT }));

  const routes = new RouteView();
  group.add(grid, ruler, ring, box, routes.object);
  toHelperLayer(group);
  return { group, ring, box, routes };
}
