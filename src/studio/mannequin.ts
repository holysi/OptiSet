import {
  Box3,
  Group,
  Matrix4,
  Mesh,
  MeshStandardNodeMaterial,
  Quaternion,
  SkinnedMesh,
  Vector3,
  type Bone,
  type Object3D,
} from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import type { Pose } from '../motion/clip';
import type { BodyKind, BuildKind, Mannequin } from '../project/types';

const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
const templates = new Map<BodyKind, Promise<Object3D>>();

export function loadBody(body: BodyKind) {
  let t = templates.get(body);
  if (!t) {
    t = loader.loadAsync(`${import.meta.env.BASE_URL}assets/mannequins/${body}.glb`).then((g) => g.scene);
    t.catch(() => templates.delete(body));
    templates.set(body, t);
  }
  return t;
}

const BUILD_WIDTH: Record<BuildKind, number> = { slim: 0.92, regular: 1, broad: 1.1 };

/** 頭部特徵點在靜止姿勢下的世界座標；由假人網格量得，兩種假人的頭部相同。 */
const FACE: Record<string, [number, number, number]> = {
  nose: [0, 1.645, 0.125],
  eye_l: [0.032, 1.685, 0.095],
  eye_r: [-0.032, 1.685, 0.095],
  ear_l: [0.075, 1.665, 0.005],
  ear_r: [-0.075, 1.665, 0.005],
};

export class MannequinActor {
  readonly object = new Group();
  readonly material = new MeshStandardNodeMaterial({ roughness: 0.55 });
  readonly bones = new Map<string, Bone>();
  readonly meshes: Mesh[] = [];
  private readonly face = new Map<string, Vector3>();
  /** 骨架原始比例的身高（公尺）。 */
  readonly restHeight: number;

  constructor(readonly body: BodyKind, template: Object3D) {
    const rig = clone(template);
    this.object.add(rig);
    rig.updateMatrixWorld(true);
    this.restHeight = new Box3().setFromObject(rig, true).max.y;
    rig.traverse((o) => {
      if ((o as Bone).isBone) this.bones.set(o.name, o as Bone);
      if (o instanceof SkinnedMesh) {
        o.material = this.material;
        o.castShadow = o.receiveShadow = true;
        o.frustumCulled = false;
        this.meshes.push(o);
      }
    });
    const toHead = new Matrix4().copy(this.bones.get('head')!.matrixWorld).invert();
    for (const [name, p] of Object.entries(FACE)) this.face.set(name, new Vector3(...p).applyMatrix4(toHead));
  }

  update(data: Mannequin) {
    const s = data.height / this.restHeight;
    const w = s * BUILD_WIDTH[data.build];
    this.object.position.set(...data.position);
    this.object.rotation.set(0, (data.heading * Math.PI) / 180, 0);
    this.object.scale.set(w, s, w);
    this.material.color.set(data.roleColor);
  }

  applyPose(joints: string[], pose: Pose) {
    const q = new Quaternion();
    joints.forEach((name, i) => this.bones.get(name)?.quaternion.copy(q.fromArray(pose.rotations, i * 4)));
    this.bones.get('pelvis')?.position.set(...pose.hips);
  }

  /** 關節或頭部特徵點的世界座標；呼叫前須已更新世界矩陣。 */
  point(name: string, out = new Vector3()) {
    const face = this.face.get(name);
    if (face) return out.copy(face).applyMatrix4(this.bones.get('head')!.matrixWorld);
    return out.setFromMatrixPosition(this.bones.get(name)!.matrixWorld);
  }

  /** 手掌的位置與方向；道具以此為附著點。呼叫前須已更新世界矩陣。 */
  grip(hand: 'left' | 'right') {
    const s = hand === 'left' ? 'l' : 'r';
    const position = this.point(`hand_${s}`).add(this.point(`middle_01_${s}`)).multiplyScalar(0.5);
    // 假人的寬與高縮放不同，方向改由旋轉逐層相乘
    const rotation = new Quaternion();
    for (let o: Object3D | null = this.bones.get(`hand_${s}`)!; o; o = o.parent) rotation.premultiply(o.quaternion);
    return { position, rotation };
  }

  dispose() {
    this.object.removeFromParent();
    this.material.dispose();
    for (const m of this.meshes) (m as SkinnedMesh).skeleton.dispose();
  }
}
