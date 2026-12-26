// 原型（拋棄式）：假人沿路徑移動時的步伐計算。所有結果都是（設定, 格）的純函數。
import { CatmullRomCurve3, Quaternion, Vector3, type Bone } from 'three/webgpu';
import type { MotionClip, Pose } from '../motion/clip';
import { samplePose } from '../motion/clip';
import type { MannequinActor } from '../studio/mannequin';

export const FPS = 24;
export type Feet = 'raw' | 'rate' | 'lock';
export type Facing = 'follow' | 'back' | 'fixed';
type Side = 'l' | 'r';
const SIDES: Side[] = ['l', 'r'];
const UP = new Vector3(0, 1, 0);
const smooth = (x: number) => { const t = Math.min(1, Math.max(0, x)); return t * t * (3 - 2 * t); };
const mod1 = (x: number) => ((x % 1) + 1) % 1;
export const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

function mixPose(a: Pose, b: Pose, t: number): Pose {
  if (t <= 0) return a;
  if (t >= 1) return b;
  const rotations = new Float32Array(a.rotations.length);
  for (let i = 0; i < rotations.length; i += 4) {
    let dot = 0, len = 0;
    for (let c = 0; c < 4; c++) dot += a.rotations[i + c] * b.rotations[i + c];
    for (let c = 0; c < 4; c++) {
      const v = a.rotations[i + c] * (1 - t) + b.rotations[i + c] * t * (dot < 0 ? -1 : 1);
      rotations[i + c] = v;
      len += v * v;
    }
    len = Math.sqrt(len) || 1;
    for (let c = 0; c < 4; c++) rotations[i + c] /= len;
  }
  const m = (c: number) => a.hips[c] * (1 - t) + b.hips[c] * t;
  return { rotations, hips: [m(0), m(1), m(2)] };
}

// ── 路徑與時間 ────────────────────────────────────────────────

/** 一次連續移動：一條曲線，加上「時間 → 走了多遠」。 */
export interface Move {
  t0: number; // 格
  t1: number;
  length: number;
  at(s: number): { p: Vector3; yaw: number };
  sAt(frame: number): number;
  minRadius: number;
}

export function makeCurve(points: Vector3[]) {
  const seg = 100;
  const curve = new CatmullRomCurve3(points, false, 'centripetal');
  curve.arcLengthDivisions = seg * (points.length - 1);
  const lengths = curve.getLengths();
  const length = lengths[lengths.length - 1];
  const at = (s: number) => {
    const u = Math.min(1, Math.max(0, s / length));
    const tan = curve.getTangentAt(u);
    return { p: curve.getPointAt(u), yaw: Math.atan2(tan.x, tan.z) };
  };
  let minRadius = Infinity;
  const ds = 0.2;
  for (let s = ds; s < length; s += ds) {
    const turn = Math.abs(wrap(at(s).yaw - at(s - ds).yaw));
    if (turn > 1e-3) minRadius = Math.min(minRadius, ds / turn);
  }
  return { length, at, minRadius, pointS: points.map((_, i) => lengths[i * seg]) };
}

const EASE = 0.35;
/** 等速行走，起步與停步各用一小段時間加減速。 */
export function steadyMove(points: Vector3[], t0: number, speed: number, end: number | null): Move {
  const c = makeCurve(points);
  const natural = c.length / speed + EASE;
  const seconds = end === null ? natural : Math.max(0.2, (end - t0) / FPS);
  const e = Math.min(EASE, seconds / 3);
  const v = c.length / (seconds - e);
  const sAt = (f: number) => {
    const t = Math.min(seconds, Math.max(0, (f - t0) / FPS));
    if (t < e) return (v * t * t) / (2 * e);
    if (t > seconds - e) return c.length - (v * (seconds - t) ** 2) / (2 * e);
    return v * (t - e / 2);
  };
  return { t0, t1: t0 + seconds * FPS, length: c.length, at: c.at, sAt, minRadius: c.minRadius };
}

/** 依序在指定時間通過各站位；中途不停，速度平順變化。 */
export function keyedMove(points: Vector3[], frames: number[]): Move {
  const c = makeCurve(points);
  const n = frames.length;
  const d = Array.from({ length: n - 1 }, (_, i) => (c.pointS[i + 1] - c.pointS[i]) / (frames[i + 1] - frames[i]));
  const m = frames.map((_, i) => (i === 0 || i === n - 1 ? 0 : (2 * d[i - 1] * d[i]) / (d[i - 1] + d[i])));
  const sAt = (f: number) => {
    if (f <= frames[0]) return 0;
    if (f >= frames[n - 1]) return c.length;
    const i = frames.findIndex((k, j) => f >= k && f < frames[j + 1]);
    const h = frames[i + 1] - frames[i];
    const t = (f - frames[i]) / h;
    return (2 * t ** 3 - 3 * t ** 2 + 1) * c.pointS[i] + (t ** 3 - 2 * t ** 2 + t) * h * m[i]
      + (-2 * t ** 3 + 3 * t ** 2) * c.pointS[i + 1] + (t ** 3 - t ** 2) * h * m[i + 1];
  };
  return { t0: frames[0], t1: frames[n - 1], length: c.length, at: c.at, sAt, minRadius: c.minRadius };
}

// ── 動作分析 ──────────────────────────────────────────────────

const N = 160;
export interface Gait {
  clip: MotionClip;
  /** 找不到明確的著地與離地時，無法鎖腳。 */
  lockable: boolean;
  period: number;
  /** 一個循環自然前進的距離（公尺）。 */
  stride: number;
  /** 各相位累積走過的比例 0–1，長度 N+1。 */
  dist: Float64Array;
  /** 著地區間中點與半寬，以距離比例表示。 */
  stance: Record<Side, { mid: number; half: number; ball: Vector3 }>;
}

/** 走路素材的最後一格還沒回到第一格，補上這一格才能無縫循環。 */
function cyclePose(clip: MotionClip, phase: number, closed: boolean): Pose {
  const f = mod1(phase) * (closed ? clip.frames - 1 : clip.frames);
  const last = clip.frames - 1;
  if (f <= last) return samplePose(clip, f / clip.fps, 'hold');
  return mixPose(samplePose(clip, last / clip.fps, 'hold'), samplePose(clip, 0, 'hold'), f - last);
}
const closedCache = new WeakMap<MotionClip, boolean>();
const isClosed = (clip: MotionClip) => {
  const hit = closedCache.get(clip);
  if (hit !== undefined) return hit;
  const n = clip.joints.length * 4, at = (clip.frames - 1) * n;
  let worst = 1;
  for (let i = 0; i < n; i += 4) {
    let dot = 0;
    for (let c = 0; c < 4; c++) dot += clip.rotations[i + c] * clip.rotations[at + i + c];
    worst = Math.min(worst, Math.abs(dot));
  }
  closedCache.set(clip, worst > 0.9999);
  return worst > 0.9999;
};

const bonePos = (a: MannequinActor, name: string) => new Vector3().setFromMatrixPosition(a.bones.get(name)!.matrixWorld);

export function analyse(actor: MannequinActor, clip: MotionClip, forcedSpeed: number | null): Gait {
  const o = actor.object;
  o.position.set(0, 0, 0);
  o.rotation.set(0, 0, 0);
  const closed = isClosed(clip);
  const period = (closed ? clip.frames - 1 : clip.frames) / clip.fps;
  const ball: Record<Side, Vector3[]> = { l: [], r: [] };
  for (let i = 0; i < N; i++) {
    actor.applyPose(clip.joints, cyclePose(clip, i / N, closed));
    o.updateMatrixWorld(true);
    for (const s of SIDES) ball[s].push(bonePos(actor, `ball_${s}`));
  }
  const dt = period / N;
  const back = (s: Side, i: number) => (ball[s][(i + N - 1) % N].z - ball[s][(i + 1) % N].z) / (2 * dt);
  const contact = {} as Record<Side, boolean[]>;
  const runs = {} as Record<Side, [number, number]>;
  for (const s of SIDES) {
    const low = Math.min(...ball[s].map((p) => p.y));
    contact[s] = ball[s].map((p, i) => p.y < low + 0.03 && (forcedSpeed !== null || back(s, i) > 0.1));
    let best: [number, number] = [0, 0];
    for (let i = 0; i < N; i++) {
      if (!contact[s][i] || contact[s][(i + N - 1) % N]) continue;
      let k = 0;
      while (k < N && contact[s][(i + k) % N]) k++;
      if (k > best[1]) best = [i, k];
    }
    runs[s] = best;
    contact[s] = contact[s].map((_, i) => (i - best[0] + N) % N < best[1]);
  }
  // 著地腳向後的速度就是身體應有的前進速度
  const v = Array.from({ length: N }, (_, i) => {
    const on = SIDES.filter((s) => contact[s][i]);
    return on.length ? on.reduce((a, s) => a + back(s, i), 0) / on.length : NaN;
  });
  const known = v.filter((x) => !Number.isNaN(x));
  const mean = known.reduce((a, b) => a + b, 0) / known.length;
  const dist = new Float64Array(N + 1);
  for (let i = 0; i < N; i++) {
    const x = forcedSpeed !== null ? forcedSpeed : Number.isNaN(v[i]) ? mean : Math.max(v[i], mean * 0.3);
    dist[i + 1] = dist[i] + x * dt;
  }
  const stride = dist[N];
  for (let i = 0; i <= N; i++) dist[i] /= stride;
  const gait = { clip, lockable: SIDES.every((s) => runs[s][1] > 0), period, stride, dist, stance: {} } as Gait;
  for (const s of SIDES) {
    const [from, count] = runs[s];
    const a = dist[from];
    const e = from + count;
    const b = e >= N ? 1 + dist[e - N] : dist[e];
    const mid = (a + b) / 2;
    const i = Math.round(phaseAt(gait, mid) * N) % N;
    gait.stance[s] = { mid: mod1(mid), half: (b - a) / 2, ball: ball[s][i].clone() };
  }
  return gait;
}

/** 距離比例 → 動作相位。 */
function phaseAt(g: Gait, x: number) {
  const d = mod1(x);
  let lo = 0, hi = N;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (g.dist[m] <= d) lo = m; else hi = m;
  }
  return (lo + (d - g.dist[lo]) / (g.dist[hi] - g.dist[lo] || 1)) / N;
}

// ── 每格求值 ──────────────────────────────────────────────────

export interface Walker {
  actor: MannequinActor;
  idle: MotionClip;
  /** null 代表舞蹈等依時間播放的動作。 */
  gait: Gait | null;
  clip: MotionClip;
  moves: Move[];
  station: Vector3;
  heading: number;
  facing: Facing;
  feet: Feet;
}

interface Footfall { on: number; off: number; p: Vector3; yaw: number }
interface Plan { falls: Record<Side, Footfall[]>; sigma(s: number): number; strideScale: number }

const TURN_IN = 0.7;
function yawAt(w: Walker, k: number, s: number): number {
  const start = k === 0 ? w.heading : yawAt(w, k - 1, w.moves[k - 1].length);
  if (w.facing === 'fixed') return start;
  const want = w.moves[k].at(s).yaw + (w.facing === 'back' ? Math.PI : 0);
  const span = Math.min(TURN_IN, w.moves[k].length / 2);
  return want + wrap(start - want) * (1 - smooth(s / span));
}

const place = (p: Vector3, yaw: number, local: Vector3) => local.clone().applyAxisAngle(UP, yaw).add(p).setY(0);

let idleBall: { actor: MannequinActor; clip: MotionClip; l: Vector3; r: Vector3 } | null = null;
function idleFeet(w: Walker) {
  if (idleBall?.actor === w.actor && idleBall.clip === w.idle) return idleBall;
  const o = w.actor.object;
  o.position.set(0, 0, 0);
  o.rotation.set(0, 0, 0);
  w.actor.applyPose(w.idle.joints, samplePose(w.idle, 0, 'loop'));
  o.updateMatrixWorld(true);
  return (idleBall = { actor: w.actor, clip: w.idle, l: bonePos(w.actor, 'ball_l'), r: bonePos(w.actor, 'ball_r') });
}

/** 步數取整並微調步幅，讓起點與終點都落在單腳支撐的中點。 */
export function planSteps(w: Walker, k: number): Plan {
  const g = w.gait!;
  const move = w.moves[k];
  const S = move.length;
  const half = Math.max(1, Math.round((2 * S) / g.stride));
  const L = (2 * S) / half;
  const travel = Math.cos(wrap(move.at(S / 2).yaw - yawAt(w, k, S / 2)));
  const dir = travel < -0.3 ? -1 : 1;
  const start = g.stance.l.mid;
  const idle = idleFeet(w);
  const falls = {} as Plan['falls'];
  for (const side of SIDES) {
    const st = g.stance[side];
    const h = Math.min(st.half, 0.45) * L;
    const centres: number[] = [];
    for (let n = -2; n <= half + 2; n++) {
      const c = dir * (n * dir + st.mid - start) * L;
      if (c > -0.15 * L && c < S + 0.15 * L) centres.push(c);
    }
    centres.sort((a, b) => a - b);
    const first = centres[0] !== undefined && centres[0] < 0.15 * L ? centres.shift()! : null;
    const lastC = centres[centres.length - 1];
    const last = lastC !== undefined && lastC > S - 0.15 * L ? centres.pop()! : null;
    const list: Footfall[] = [];
    const y0 = yawAt(w, k, 0), y1 = yawAt(w, k, S);
    list.push({ on: -Infinity, off: first === null ? 0 : first + h, p: place(move.at(0).p, y0, idle[side]), yaw: y0 });
    for (const c of centres) {
      const yaw = yawAt(w, k, c);
      list.push({ on: c - h, off: c + h, p: place(move.at(c).p, yaw, st.ball), yaw });
    }
    list.push({ on: last === null ? S : last - h, off: Infinity, p: place(move.at(S).p, y1, idle[side]), yaw: y1 });
    // 極短的路徑可能讓前後兩步重疊
    for (let i = 1; i < list.length; i++) {
      if (list[i].on <= list[i - 1].off) {
        const m = (list[i].on + list[i - 1].off) / 2;
        list[i - 1].off = m - 0.02;
        list[i].on = m + 0.02;
      }
    }
    falls[side] = list;
  }
  return { falls, sigma: (s) => start + (dir * s) / L, strideScale: L / g.stride };
}

function footTarget(list: Footfall[], s: number) {
  for (let i = 0; i < list.length; i++) {
    const a = list[i];
    if (s <= a.off) return { p: a.p.clone(), yaw: a.yaw, planted: true };
    const b = list[i + 1];
    if (s < b.on) {
      const u = smooth((s - a.off) / (b.on - a.off));
      return { p: a.p.clone().lerp(b.p, u), yaw: a.yaw + wrap(b.yaw - a.yaw) * u, planted: false };
    }
  }
  throw new Error('no footfall');
}

const worldQ = (b: { getWorldQuaternion(q: Quaternion): Quaternion }) => b.getWorldQuaternion(new Quaternion());
function setWorldQ(bone: Bone, q: Quaternion) {
  bone.quaternion.copy(worldQ(bone.parent!).invert().multiply(q));
  bone.updateMatrixWorld(true);
}

function solveLegs(w: Walker, targets: Record<Side, { p: Vector3; yaw: number }>, rootYaw: number) {
  const a = w.actor;
  const goal = {} as Record<Side, { ankle: Vector3; foot: Quaternion }>;
  const floor = idleFeet(w);
  let drop = 0;
  for (const s of SIDES) {
    const ball = bonePos(a, `ball_${s}`), ankle = bonePos(a, `foot_${s}`), hip = bonePos(a, `thigh_${s}`), knee = bonePos(a, `calf_${s}`);
    const turn = new Quaternion().setFromAxisAngle(UP, wrap(targets[s].yaw - rootYaw));
    const at = targets[s].p.clone().setY(Math.max(ball.y, floor[s].y));
    const T = ankle.clone().sub(ball).applyQuaternion(turn).add(at);
    goal[s] = { ankle: T, foot: turn.multiply(worldQ(a.bones.get(`foot_${s}`)!)) };
    const reach = (hip.distanceTo(knee) + knee.distanceTo(ankle)) * 0.995;
    const flat = Math.hypot(T.x - hip.x, T.z - hip.z);
    const tall = Math.sqrt(Math.max(0, reach * reach - flat * flat));
    drop = Math.max(drop, hip.y - T.y - tall);
  }
  const pelvis = a.bones.get('pelvis')!;
  if (drop > 0) {
    const p = bonePos(a, 'pelvis');
    p.y -= Math.min(drop, 0.15);
    pelvis.position.copy(pelvis.parent!.worldToLocal(p));
    pelvis.updateMatrixWorld(true);
  }
  for (const s of SIDES) {
    const thigh = a.bones.get(`thigh_${s}`)!, calf = a.bones.get(`calf_${s}`)!, foot = a.bones.get(`foot_${s}`)!;
    const H = bonePos(a, `thigh_${s}`), K = bonePos(a, `calf_${s}`), A = bonePos(a, `foot_${s}`), T = goal[s].ankle;
    const la = H.distanceTo(K), lb = K.distanceTo(A);
    const dir = T.clone().sub(H);
    const d = Math.min(Math.max(dir.length(), 0.05), (la + lb) * 0.9995);
    dir.normalize();
    const cos = Math.min(1, Math.max(-1, (la * la + d * d - lb * lb) / (2 * la * d)));
    const oldDir = A.clone().sub(H).normalize();
    const pole = K.clone().sub(H).addScaledVector(oldDir, -K.clone().sub(H).dot(oldDir)); // 原本膝蓋彎曲的方向
    if (pole.length() < 0.005) pole.set(Math.sin(rootYaw), 0, Math.cos(rootYaw));
    pole.addScaledVector(dir, -pole.dot(dir)).normalize();
    const Kn = H.clone().addScaledVector(dir, la * cos).addScaledVector(pole, la * Math.sqrt(1 - cos * cos));
    const swing = (from: Vector3, to: Vector3) => new Quaternion().setFromUnitVectors(from.normalize(), to.normalize());
    setWorldQ(thigh, swing(K.clone().sub(H), Kn.clone().sub(H)).multiply(worldQ(thigh)));
    const K2 = bonePos(a, `calf_${s}`), A2 = bonePos(a, `foot_${s}`);
    setWorldQ(calf, swing(A2.sub(K2), T.clone().sub(K2)).multiply(worldQ(calf)));
    setWorldQ(foot, goal[s].foot);
  }
}

export interface Status {
  moving: number; // 第幾次移動；-1 為靜止
  s: number;
  speed: number;
  planted: Record<Side, boolean>;
  strideScale: number;
}

/** 擺好第 frame 格的姿勢。只取決於參數。 */
export function poseWalker(w: Walker, frame: number, plans: (Plan | null)[]): Status {
  const o = w.actor.object;
  let k = -1;
  w.moves.forEach((m, i) => { if (frame >= m.t0) k = i; });
  const move = k >= 0 ? w.moves[k] : null;
  const moving = move !== null && frame < move.t1;
  const s = move ? move.sAt(frame) : 0;
  const p = move ? move.at(s).p : w.station;
  const yaw = move ? yawAt(w, k, s) : w.heading;
  o.position.set(p.x, 0, p.z);
  o.rotation.set(0, yaw, 0);
  const sec = frame / FPS;
  const speed = moving ? ((move.sAt(frame + 0.5) - move.sAt(frame - 0.5)) * FPS) : 0;
  const none = { l: false, r: false };

  if (!w.gait) {
    w.actor.applyPose(w.clip.joints, samplePose(w.clip, sec, 'loop'));
    o.updateMatrixWorld(true);
    return { moving: moving ? k : -1, s, speed, planted: none, strideScale: 1 };
  }
  const g = w.gait;
  const idle = samplePose(w.idle, sec, 'loop');
  if (!moving) {
    w.actor.applyPose(w.idle.joints, idle);
    if (w.feet === 'lock') {
      // 站立時的重心晃動也不能帶動腳
      o.updateMatrixWorld(true);
      const f = idleFeet(w);
      solveLegs(w, { l: { p: place(p, yaw, f.l), yaw }, r: { p: place(p, yaw, f.r), yaw } }, yaw);
    }
    o.updateMatrixWorld(true);
    return { moving: -1, s, speed: 0, planted: { l: true, r: true }, strideScale: 1 };
  }
  const span = Math.min(0.3 * FPS, (move.t1 - move.t0) * 0.4);
  const mix = smooth((frame - move.t0) / span) * smooth((move.t1 - frame) / span);
  const plan = plans[k]!;
  let walk: Pose;
  let sigma: number;
  if (w.feet === 'lock') {
    sigma = plan.sigma(s);
    walk = cyclePose(g.clip, phaseAt(g, sigma), isClosed(g.clip));
  } else {
    const t = w.feet === 'raw' ? (frame - move.t0) / FPS : (s / g.stride) * g.period;
    const phase = mod1(t / g.period);
    const x = phase * N;
    const i = Math.floor(x);
    sigma = g.dist[i] + (g.dist[i + 1] - g.dist[i]) * (x - i);
    walk = w.feet === 'raw' ? samplePose(g.clip, t, 'loop') : cyclePose(g.clip, phase, isClosed(g.clip));
  }
  w.actor.applyPose(g.clip.joints, mixPose(idle, walk, mix));
  o.updateMatrixWorld(true);
  const planted = { l: false, r: false };
  if (w.feet === 'lock') {
    const l = footTarget(plan.falls.l, s), r = footTarget(plan.falls.r, s);
    solveLegs(w, { l, r }, yaw);
    o.updateMatrixWorld(true);
    planted.l = l.planted;
    planted.r = r.planted;
  } else {
    for (const side of SIDES) {
      const st = g.stance[side];
      const off = mod1(sigma - st.mid + 0.5) - 0.5;
      planted[side] = Math.abs(off) < st.half;
    }
  }
  return { moving: k, s, speed, planted, strideScale: plan.strideScale };
}

/** 逐格量測著地腳在地面上的移動：每次著地平均滑多少公分。 */
export function measureSlip(w: Walker, plans: (Plan | null)[]) {
  let total = 0, contacts = 0, worst = 0, kneeJump = 0;
  for (const m of w.moves) {
    const prev: Record<Side, Vector3 | null> = { l: null, r: null };
    const run = { l: 0, r: 0 };
    const close = (s: Side) => { if (prev[s]) { total += run[s]; contacts++; worst = Math.max(worst, run[s]); } prev[s] = null; run[s] = 0; };
    const knees: Vector3[][] = [];
    for (let f = Math.ceil(m.t0); f < m.t1; f++) {
      const st = poseWalker(w, f, plans);
      knees.push(SIDES.map((s) => bonePos(w.actor, `calf_${s}`)));
      if (knees.length > 2) {
        const [a, b, c] = knees.slice(-3);
        a.forEach((_, i) => { kneeJump = Math.max(kneeJump, a[i].clone().add(c[i]).addScaledVector(b[i], -2).length()); });
      }
      for (const s of SIDES) {
        if (!st.planted[s]) { close(s); continue; }
        const p = bonePos(w.actor, `ball_${s}`).setY(0);
        if (prev[s]) run[s] += p.distanceTo(prev[s]!);
        prev[s] = p;
      }
    }
    SIDES.forEach(close);
  }
  return { avg: contacts ? (total / contacts) * 100 : 0, worst: worst * 100, kneeJump: kneeJump * 100 };
}
