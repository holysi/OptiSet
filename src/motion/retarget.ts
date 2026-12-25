import { AnimationMixer, Matrix4, Quaternion, Vector3, type AnimationClip, type Object3D } from 'three';
import type { MotionClip } from './clip.ts';

export class RetargetError extends Error {}

const FINGERS = ['thumb', 'index', 'middle', 'ring', 'pinky'] as const;

/** 內建骨架的關節 → 外部骨架可能使用的名稱（已轉小寫並去除符號與常見前綴）。 */
const ALIASES: Record<string, RegExp> = {
  pelvis: /^(hips?|pelvis)$/,
  neck_01: /^neck(1|01)?$/,
  head: /^head$/,
};
for (const [side, s] of [['l', '(l|left)'], ['r', '(r|right)']] as const) {
  const either = (body: string) => new RegExp(`^(${s}${body}|${body}${s})$`);
  ALIASES[`clavicle_${side}`] = either('(clavicle|shoulder|collar)');
  ALIASES[`upperarm_${side}`] = either('(upperarm|arm|uparm)');
  ALIASES[`lowerarm_${side}`] = either('(lowerarm|forearm|loarm)');
  ALIASES[`hand_${side}`] = either('(hand|wrist)');
  ALIASES[`thigh_${side}`] = either('(thigh|upleg|upperleg|upleg)');
  ALIASES[`calf_${side}`] = either('(calf|leg|lowerleg|shin)');
  ALIASES[`foot_${side}`] = either('(foot|ankle)');
  ALIASES[`ball_${side}`] = either('(ball|toebase|toe0?|toes)');
  FINGERS.forEach((finger, f) => {
    for (const n of [1, 2, 3]) {
      // 3ds Max Biped 以 Finger0 / Finger01 / Finger02 編號。
      const biped = n === 1 ? `finger${f}` : `finger${f}${n - 1}`;
      ALIASES[`${finger}_0${n}_${side}`] = either(`(hand)?(${finger}0?${n}|${biped})`);
    }
  });
}

const REQUIRED: Record<string, string> = {
  pelvis: '骨盆',
  head: '頭',
  upperarm_l: '左上臂',
  lowerarm_l: '左前臂',
  hand_l: '左手',
  upperarm_r: '右上臂',
  lowerarm_r: '右前臂',
  hand_r: '右手',
  thigh_l: '左大腿',
  calf_l: '左小腿',
  foot_l: '左腳',
  thigh_r: '右大腿',
  calf_r: '右小腿',
  foot_r: '右腳',
};

const clean = (name: string) =>
  name
    .replace(/^.*[:|]/, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .replace(/^(mixamorig\d*|bip0?1?|valvebipedbip01|def|cc_base|ccbase)(?=[a-z])/, '');

function mapJoints(root: Object3D) {
  const nodes: Object3D[] = [];
  root.traverse((o) => {
    if (!(o as { isMesh?: boolean }).isMesh) nodes.push(o);
  });
  const map = new Map<string, Object3D>();
  for (const [joint, pattern] of Object.entries(ALIASES)) {
    const hit = nodes.find((o) => pattern.test(clean(o.name)));
    if (hit) map.set(joint, hit);
  }
  const spines = nodes.filter((o) => /^(spine|chest|upperchest|abdomen|torso)\d*$/.test(clean(o.name)));
  if (spines.length > 0) map.set('spine_01', spines[0]);
  if (spines.length > 1) map.set('spine_03', spines[spines.length - 1]);
  if (spines.length > 2) map.set('spine_02', spines[Math.floor((spines.length - 1) / 2)]);

  const missing = Object.keys(REQUIRED).filter((j) => !map.has(j));
  if (missing.length > 0) {
    throw new RetargetError(`無法對應到人形骨架，缺少這些關節：${missing.map((j) => REQUIRED[j]).join('、')}。`);
  }
  return map;
}

/**
 * 對齊靜止姿勢時，每個關節用來判斷方向的下一個關節。
 * 鎖骨、脊椎與頸部不在此列：它們的方向差異來自骨架構造，不是姿勢，對齊反而會使肩膀垮掉。
 */
const NEXT: Record<string, string> = {};
for (const side of ['l', 'r']) {
  Object.assign(NEXT, {
    [`upperarm_${side}`]: `lowerarm_${side}`,
    [`lowerarm_${side}`]: `hand_${side}`,
    [`hand_${side}`]: `middle_01_${side}`,
    [`thigh_${side}`]: `calf_${side}`,
    [`calf_${side}`]: `foot_${side}`,
    [`foot_${side}`]: `ball_${side}`,
  });
  for (const finger of FINGERS) {
    NEXT[`${finger}_01_${side}`] = `${finger}_02_${side}`;
    NEXT[`${finger}_02_${side}`] = `${finger}_03_${side}`;
  }
}

const worldPos = (o: Object3D) => new Vector3().setFromMatrixPosition(o.matrixWorld);
const worldRot = (o: Object3D) => new Quaternion().setFromRotationMatrix(
  new Matrix4().extractRotation(o.matrixWorld),
);

/** 由左右大腿與骨盆到頭的方向，求出「朝 +Z、Y 向上」的旋轉。 */
function facingRotation(map: Map<string, Object3D>) {
  const rough = worldPos(map.get('head')!).sub(worldPos(map.get('pelvis')!));
  const axis = (['x', 'y', 'z'] as const).reduce((a, b) => (Math.abs(rough[b]) > Math.abs(rough[a]) ? b : a));
  const up = new Vector3();
  up[axis] = Math.sign(rough[axis]);
  const left = worldPos(map.get('thigh_l')!).sub(worldPos(map.get('thigh_r')!));
  left.addScaledVector(up, -left.dot(up)).normalize();
  const forward = new Vector3().crossVectors(left, up);
  return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(left, up, forward)).invert();
}

/**
 * 把外部人形動作轉到內建骨架。
 * source 必須處於靜止姿勢（剛載入、尚未播放）；target 為內建假人的靜止骨架，朝 +Z。
 */
export function retarget(source: Object3D, clip: AnimationClip, target: Object3D, fps = 30): MotionClip {
  source.updateWorldMatrix(true, true);
  target.updateWorldMatrix(true, true);
  const map = mapJoints(source);
  const toCanonical = facingRotation(map);

  const joints: Object3D[] = [];
  target.traverse((o) => {
    if ((o as { isBone?: boolean }).isBone && o.name !== 'root') joints.push(o);
  });
  const names = joints.map((j) => j.name);
  const targetNode = new Map(joints.map((j) => [j.name, j]));

  const restTarget = new Map(names.map((n) => [n, worldRot(targetNode.get(n)!)]));
  const restLocal = new Map(joints.map((j) => [j.name, j.quaternion.clone()]));
  // 每個關節：目標世界旋轉 = 來源世界旋轉 × bind
  const bind = new Map<string, Quaternion>();
  for (const [name, node] of map) {
    const tgt = targetNode.get(name);
    if (!tgt) continue;
    const restSource = toCanonical.clone().multiply(worldRot(node));
    const align = new Quaternion();
    const next = NEXT[name];
    const [srcNext, tgtNext] = [map.get(next), targetNode.get(next)];
    if (srcNext && tgtNext) {
      const want = worldPos(srcNext).sub(worldPos(node)).applyQuaternion(toCanonical).normalize();
      const have = worldPos(tgtNext).sub(worldPos(tgt)).normalize();
      if (want.lengthSq() > 0.5 && have.lengthSq() > 0.5) align.setFromUnitVectors(have, want);
    }
    bind.set(name, restSource.invert().multiply(align).multiply(restTarget.get(name)!));
  }

  const legLength = (get: (n: string) => Object3D) =>
    worldPos(get('thigh_l')).distanceTo(worldPos(get('calf_l'))) + worldPos(get('calf_l')).distanceTo(worldPos(get('foot_l')));
  const scale = legLength((n) => targetNode.get(n)!) / legLength((n) => map.get(n)!);
  if (!Number.isFinite(scale) || scale <= 0) throw new RetargetError('骨架的腿部長度為零，無法換算比例。');

  const pelvis = targetNode.get('pelvis')!;
  const pelvisParent = pelvis.parent!;
  const parentRot = worldRot(pelvisParent);
  const parentInverse = pelvisParent.matrixWorld.clone().invert();
  const restPelvis = worldPos(pelvis);
  const feet = ['foot_l', 'foot_r', 'ball_l', 'ball_r'].map((n) => targetNode.get(n)!);
  const restFloor = Math.min(...feet.map((f) => worldPos(f).y));

  const mixer = new AnimationMixer(source);
  mixer.clipAction(clip).play();
  const frames = Math.max(1, Math.round(clip.duration * fps) + 1);
  const rotations = new Float32Array(frames * joints.length * 4);
  const pelvisWorld: Vector3[] = [];
  let floor = Infinity;
  let start: Vector3 | null = null;

  for (let f = 0; f < frames; f++) {
    mixer.setTime(Math.min(f / fps, clip.duration - 1e-5));
    source.updateWorldMatrix(true, true);
    const hips = worldPos(map.get('pelvis')!).applyQuaternion(toCanonical).multiplyScalar(scale);
    start ??= hips.clone();
    const at = new Vector3(hips.x - start.x + restPelvis.x, hips.y, hips.z - start.z + restPelvis.z);
    pelvisWorld.push(at);

    const world = new Map<string, Quaternion>();
    const position = new Map<string, Vector3>();
    joints.forEach((joint, j) => {
      const parentName = joint.parent!.name;
      const pw = world.get(parentName) ?? parentRot;
      const src = map.get(joint.name);
      const b = bind.get(joint.name);
      const w = src && b
        ? toCanonical.clone().multiply(worldRot(src)).multiply(b)
        : pw.clone().multiply(restLocal.get(joint.name)!);
      world.set(joint.name, w);
      const pp = position.get(parentName);
      position.set(joint.name, pp ? joint.position.clone().applyQuaternion(pw).add(pp) : at.clone());
      pw.clone().invert().multiply(w).normalize().toArray(rotations, (f * joints.length + j) * 4);
    });
    for (const foot of feet) floor = Math.min(floor, position.get(foot.name)!.y);
  }
  mixer.stopAllAction();
  mixer.uncacheRoot(source);

  const hips = new Float32Array(frames * 3);
  pelvisWorld.forEach((p, f) => {
    p.y += restFloor - floor; // 最低的腳貼地
    p.applyMatrix4(parentInverse).toArray(hips, f * 3);
  });
  return { fps, frames, joints: names, rotations, hips };
}
