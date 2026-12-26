import { Quaternion, Vector3, type Bone } from 'three/webgpu';
import { lerpPose, samplePose, type MotionClip, type Pose } from '../motion/clip';
import { smooth, wrapAngle, type TravelLeg } from '../shot/travel';
import type { MannequinActor } from './mannequin';

/**
 * 位移時的步伐。走路動作由「走了多遠」決定播到哪裡，著地的腳固定在世界座標的落腳點，
 * 再以雙骨 IK 讓腿接上。所有結果只取決於輸入，任何一格都可以單獨求值。
 */
export type Side = 'l' | 'r';
export const SIDES: Side[] = ['l', 'r'];
const UP = new Vector3(0, 1, 0);
/** 一個循環的取樣數。 */
const N = 160;
/** 離最低點這個高度內視為可能著地（公尺）。 */
const CONTACT_HEIGHT = 0.03;
/** 腿搆不到落腳點時，骨盆最多下降多少（公尺）。 */
const MAX_DROP = 0.15;
const mod1 = (x: number) => ((x % 1) + 1) % 1;

export interface Foot {
  /** 腳掌前端在地面上的位置；y 為離地高度。 */
  position: Vector3;
  yaw: number;
}
export type Feet = Record<Side, Foot>;

export interface Gait {
  clip: MotionClip;
  /** 找不到明確的著地與離地時，只配合速度，不鎖腳。 */
  lockable: boolean;
  /** 一個循環的秒數。 */
  period: number;
  /** 由著地腳推算的平均前進速度（公尺／秒，骨架原始比例）；無法推算時為 null。 */
  speed: number | null;
  /** 各相位累積走過的比例 0–1，長度 N+1。 */
  distance: Float64Array;
  /** 著地區間的中點與半寬（距離比例），以及中點時腳掌相對身體的位置（骨架原始比例）。 */
  stance: Record<Side, { mid: number; half: number; ball: Vector3 }>;
  /** 各相位腳掌相對身體的位置（骨架原始比例），長度 N。 */
  ball: Record<Side, Vector3[]>;
}

/** 走路素材的最後一格多半還沒回到第一格，須再補一格才能無縫循環。 */
const closedCache = new WeakMap<MotionClip, boolean>();
function isClosed(clip: MotionClip) {
  let closed = closedCache.get(clip);
  if (closed === undefined) {
    const n = clip.joints.length * 4;
    const last = (clip.frames - 1) * n;
    closed = true;
    for (let i = 0; i < n; i += 4) {
      let dot = 0;
      for (let c = 0; c < 4; c++) dot += clip.rotations[i + c] * clip.rotations[last + i + c];
      if (Math.abs(dot) < 0.9999) closed = false;
    }
    closedCache.set(clip, closed);
  }
  return closed;
}

function cyclePose(clip: MotionClip, phase: number): Pose {
  const last = clip.frames - 1;
  const f = mod1(phase) * (isClosed(clip) ? last : clip.frames);
  if (f <= last) return samplePose(clip, f / clip.fps, 'hold');
  return lerpPose(samplePose(clip, last / clip.fps, 'hold'), samplePose(clip, 0, 'hold'), f - last);
}

const at = (actor: MannequinActor, bone: string) => new Vector3().setFromMatrixPosition(actor.bones.get(bone)!.matrixWorld);

/** 腳掌相對於假人根部的位置與方向；呼叫前須已套用姿勢。 */
export function readFeet(actor: MannequinActor): Feet {
  actor.object.updateMatrixWorld(true);
  const yaw = actor.object.rotation.y;
  return { l: { position: at(actor, 'ball_l'), yaw }, r: { position: at(actor, 'ball_r'), yaw } };
}

/** 分析一段走路或跑步動作。會改動 actor 的姿勢，呼叫後須重新擺姿勢。 */
export function analyseGait(actor: MannequinActor, clip: MotionClip): Gait {
  const o = actor.object;
  o.position.set(0, 0, 0);
  o.rotation.set(0, 0, 0);
  o.scale.set(1, 1, 1);
  const period = Math.max((isClosed(clip) ? clip.frames - 1 : clip.frames) / clip.fps, 0.1);
  const ball: Record<Side, Vector3[]> = { l: [], r: [] };
  for (let i = 0; i < N; i++) {
    actor.applyPose(clip.joints, cyclePose(clip, i / N));
    const feet = readFeet(actor);
    for (const s of SIDES) ball[s].push(feet[s].position);
  }
  const dt = period / N;
  const backward = (s: Side, i: number) => (ball[s][(i + N - 1) % N].z - ball[s][(i + 1) % N].z) / (2 * dt);
  /** 每隻腳最長的一段著地：起點與長度。 */
  const run = {} as Record<Side, [number, number]>;
  for (const s of SIDES) {
    const low = Math.min(...ball[s].map((p) => p.y));
    const contact = ball[s].map((p, i) => p.y < low + CONTACT_HEIGHT && backward(s, i) > 0.1);
    run[s] = [0, 0];
    for (let i = 0; i < N; i++) {
      if (!contact[i] || contact[(i + N - 1) % N]) continue;
      let k = 0;
      while (k < N && contact[(i + k) % N]) k++;
      if (k > run[s][1]) run[s] = [i, k];
    }
  }
  const lockable = SIDES.every((s) => run[s][1] >= 4 && run[s][1] < N * 0.9);
  // 著地腳向後的速度，就是身體應有的前進速度
  const v = Array.from({ length: N }, (_, i) => {
    const on = SIDES.filter((s) => (i - run[s][0] + N) % N < run[s][1]);
    return on.length ? on.reduce((sum, s) => sum + backward(s, i), 0) / on.length : NaN;
  });
  const known = v.filter((x) => !Number.isNaN(x));
  const mean = lockable ? known.reduce((a, b) => a + b, 0) / known.length : 1;
  const distance = new Float64Array(N + 1);
  for (let i = 0; i < N; i++) {
    const speed = !lockable || Number.isNaN(v[i]) ? mean : Math.max(v[i], mean * 0.3);
    distance[i + 1] = distance[i] + speed * dt;
  }
  const speed = lockable ? distance[N] / period : null;
  const total = distance[N];
  for (let i = 0; i <= N; i++) distance[i] /= total;
  const gait: Gait = { clip, lockable, period, speed, distance, stance: {} as Gait['stance'], ball };
  for (const s of SIDES) {
    const [from, count] = run[s];
    const end = from + count;
    const a = distance[from];
    const b = end >= N ? 1 + distance[end - N] : distance[end];
    const i = Math.round(phaseAt(gait, (a + b) / 2) * N) % N;
    gait.stance[s] = { mid: mod1((a + b) / 2), half: (b - a) / 2, ball: ball[s][i] };
  }
  return gait;
}

/** 距離比例換算成動作相位。 */
function phaseAt(g: Gait, x: number) {
  const d = mod1(x);
  let [lo, hi] = [0, N];
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (g.distance[mid] <= d) lo = mid;
    else hi = mid;
  }
  return (lo + (d - g.distance[lo]) / (g.distance[hi] - g.distance[lo] || 1)) / N;
}

interface Footfall extends Foot {
  /** 著地與離地時走了多遠（公尺）。 */
  on: number;
  off: number;
}

export interface StepPlan {
  falls: Record<Side, Footfall[]>;
  /** 走路動作本身的腳掌位置（世界座標），未修正到落腳點。 */
  ballAt(side: Side, distance: number): Vector3;
  /** 走了 distance 公尺時的姿勢。 */
  poseAt(distance: number): Pose;
}

/**
 * 排出一次位移的每個落腳點。步數取整並微調步幅，讓起點與終點都落在單腳支撐的中點。
 * from 與 to 是位移前後站立姿勢的腳，讓起步與停步接得上。
 */
export function planSteps(leg: TravelLeg, gait: Gait, scale: Vector3, from: Feet, to: Feet): StepPlan {
  const S = leg.length;
  const stride = leg.natural * gait.period;
  const half = Math.max(1, Math.round((2 * S) / stride));
  const L = (2 * S) / half;
  // 背對路線時，走路動作倒著播
  const along = Math.cos(wrapAngle(leg.pathAt(S / 2).direction - leg.headingAt(S / 2)));
  const direction = along < -0.3 ? -1 : 1;
  const start = gait.stance.l.mid;
  const phaseOf = (distance: number) => phaseAt(gait, start + (direction * distance) / L);
  const poseAt = (distance: number) => cyclePose(gait.clip, phaseOf(distance));
  const place = (ball: Vector3, distance: number) =>
    ball.clone().multiply(scale).applyAxisAngle(UP, leg.headingAt(distance)).add(new Vector3(...leg.pathAt(distance).position));
  const ballAt = (side: Side, distance: number) => {
    const x = phaseOf(distance) * N;
    const i = Math.floor(x);
    return place(gait.ball[side][i % N].clone().lerp(gait.ball[side][(i + 1) % N], x - i), distance);
  };
  const falls = {} as StepPlan['falls'];
  for (const side of SIDES) {
    const stance = gait.stance[side];
    const reach = Math.min(stance.half, 0.45) * L;
    const centres: number[] = [];
    for (let n = -2; n <= half + 2; n++) {
      const c = (n + direction * (stance.mid - start)) * L;
      if (c > -0.15 * L && c < S + 0.15 * L) centres.push(c);
    }
    centres.sort((a, b) => a - b);
    // 起點與終點附近的落腳點，併入原本站著的腳
    const first = centres.length && centres[0] < 0.15 * L ? centres.shift()! : null;
    const last = centres.length && centres[centres.length - 1] > S - 0.15 * L ? centres.pop()! : null;
    const list: Footfall[] = [{ on: -Infinity, off: first === null ? 0 : first + reach, ...from[side] }];
    for (const c of centres) {
      list.push({ on: c - reach, off: c + reach, position: place(stance.ball, c), yaw: leg.headingAt(c) });
    }
    list.push({ on: last === null ? S : last - reach, off: Infinity, ...to[side] });
    // 很短的位移可能讓前後兩步重疊
    for (let i = 1; i < list.length; i++) {
      if (list[i].on > list[i - 1].off) continue;
      const mid = (list[i].on + list[i - 1].off) / 2;
      list[i - 1].off = mid - 0.02;
      list[i].on = mid + 0.02;
    }
    // 走路動作的腳可能比站立時略低，以站立時的高度為地面
    const floor = Math.min(from[side].position.y, to[side].position.y);
    falls[side] = list.map((f) => ({ ...f, position: f.position.clone().setY(floor) }));
  }
  return { falls, ballAt, poseAt };
}

/** 走了 distance 公尺時，這隻腳應在的位置。著地時不動，擺動時沿用動作本身的軌跡。 */
export function footAt(plan: StepPlan, side: Side, distance: number): Foot {
  const list = plan.falls[side];
  let i = 0;
  while (i < list.length - 1 && distance >= list[i + 1].on) i++;
  const a = list[i];
  if (distance <= a.off || i === list.length - 1) return { position: a.position.clone(), yaw: a.yaw };
  const b = list[i + 1];
  const u = smooth((distance - a.off) / (b.on - a.off));
  // 離地與著地時的修正量，讓軌跡剛好接上兩個落腳點
  const leave = a.position.clone().sub(plan.ballAt(side, a.off));
  const land = b.position.clone().sub(plan.ballAt(side, b.on));
  const position = plan.ballAt(side, distance).add(leave.lerp(land, u)).setY(a.position.y);
  return { position, yaw: a.yaw + wrapAngle(b.yaw - a.yaw) * u };
}

const worldQuaternion = (bone: Bone) => {
  // 假人的寬與高縮放不同，改由旋轉逐層相乘，避免縮放混進方向
  const q = bone.quaternion.clone();
  for (let o = bone.parent; o; o = o.parent) q.premultiply(o.quaternion);
  return q;
};

/**
 * 讓兩腳到達指定位置，膝蓋沿原本的方向彎曲。weight 為 0 時維持原姿勢。
 * 在假人自身的座標內求解，因此不受身高與體型的縮放影響。
 */
export function lockFeet(actor: MannequinActor, targets: Feet, weight: number) {
  if (weight <= 0) return;
  const { object } = actor;
  const inverse = object.matrixWorld.clone().invert();
  const local = (bone: string) => at(actor, bone).applyMatrix4(inverse);
  const turnBack = object.quaternion.clone().invert();
  const rootYaw = object.rotation.y;
  const inBody = (bone: Bone) => worldQuaternion(bone).premultiply(turnBack);

  const raise = (by: number) => {
    const pelvis = actor.bones.get('pelvis')!;
    const p = at(actor, 'pelvis').applyMatrix4(inverse);
    p.y += by;
    pelvis.position.copy(pelvis.parent!.worldToLocal(p.applyMatrix4(object.matrixWorld)));
    pelvis.updateMatrixWorld(true);
  };
  const floor = targets.l.position.clone().applyMatrix4(inverse).y;
  // 動作本身踩得比地面低時，整個身體一起抬高；只抬腳會讓膝蓋變彎
  const sunk = Math.max(...SIDES.map((s) => floor - local(`ball_${s}`).y));
  if (sunk > 0) raise(sunk * weight);

  const goal = {} as Record<Side, { ankle: Vector3; foot: Quaternion }>;
  let drop = 0;
  for (const s of SIDES) {
    const [ball, ankle, hip, knee] = [`ball_${s}`, `foot_${s}`, `thigh_${s}`, `calf_${s}`].map(local);
    const wanted = targets[s].position.clone().applyMatrix4(inverse);
    // 腳離地的高度沿用動作本身，但不低於地面；只固定水平位置
    wanted.y = Math.max(ball.y, wanted.y);
    wanted.lerpVectors(ball, wanted, weight);
    const turn = new Quaternion().setFromAxisAngle(UP, wrapAngle(targets[s].yaw - rootYaw) * weight);
    const T = ankle.clone().sub(ball).applyQuaternion(turn).add(wanted);
    goal[s] = { ankle: T, foot: turn.multiply(inBody(actor.bones.get(`foot_${s}`)!)) };
    const reach = (hip.distanceTo(knee) + knee.distanceTo(ankle)) * 0.995;
    const flat = Math.hypot(T.x - hip.x, T.z - hip.z);
    drop = Math.max(drop, hip.y - T.y - Math.sqrt(Math.max(0, reach * reach - flat * flat)));
  }
  if (drop > 0) raise(-Math.min(drop, MAX_DROP));
  const setInBody = (bone: Bone, q: Quaternion) => {
    bone.quaternion.copy(inBody(bone.parent as Bone).invert().multiply(q));
    bone.updateMatrixWorld(true);
  };
  const swing = (from: Vector3, to: Vector3) => new Quaternion().setFromUnitVectors(from.normalize(), to.normalize());
  for (const s of SIDES) {
    const [thigh, calf, foot] = [`thigh_${s}`, `calf_${s}`, `foot_${s}`].map((n) => actor.bones.get(n)!);
    const [H, K, A] = [`thigh_${s}`, `calf_${s}`, `foot_${s}`].map(local);
    const T = goal[s].ankle;
    const [upper, lower] = [H.distanceTo(K), K.distanceTo(A)];
    const dir = T.clone().sub(H);
    const d = Math.min(Math.max(dir.length(), 0.05), (upper + lower) * 0.9995);
    dir.normalize();
    const cos = Math.min(1, Math.max(-1, (upper * upper + d * d - lower * lower) / (2 * upper * d)));
    const before = A.clone().sub(H).normalize();
    const pole = K.clone().sub(H);
    pole.addScaledVector(before, -pole.dot(before));
    if (pole.length() < 0.005) pole.set(0, 0, 1);
    pole.addScaledVector(dir, -pole.dot(dir)).normalize();
    const knee = H.clone().addScaledVector(dir, upper * cos).addScaledVector(pole, upper * Math.sqrt(1 - cos * cos));
    setInBody(thigh, swing(K.clone().sub(H), knee.clone().sub(H)).multiply(inBody(thigh)));
    const [K2, A2] = [local(`calf_${s}`), local(`foot_${s}`)];
    setInBody(calf, swing(A2.sub(K2), T.clone().sub(K2)).multiply(inBody(calf)));
    setInBody(foot, goal[s].foot);
  }
}
