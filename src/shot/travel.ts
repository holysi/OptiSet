import { CatmullRomCurve3, Vector3 } from 'three/webgpu';
import { DEFAULT_WALK, MOTION_LIBRARY, WALK_SPEED } from '../motion/library';
import { MAX_FRAMES, TIMELINE_FPS, type Mannequin, type MotionSegment, type Move, type Presence, type Project, type Vec3 } from '../project/types';

/** 起步與停步各用這麼多秒加減速。 */
const EASE = 0.35;
/** 起步後用這段距離（公尺）從原本的面向轉到行進方向。 */
const TURN_IN = 0.7;
/** 不是走路類的動作與道具，自動計算抵達時間時的速度（公尺／秒）。 */
const GLIDE_SPEED = 0.6;
export const PROP_SPEED = 1;
const MIN_DISTANCE = 0.02;

export const smooth = (x: number) => {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
};
export const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

export const isPresent = (presence: Presence, frame: number) =>
  presence === null || presence.some((s) => frame >= s.start && frame < s.end);

/**
 * 輸出補格會超出鏡頭段。在最後一格的狀態延續下去：在場的留著、拿著的不放開，
 * 之後才開始的動作段、位移與手持都不生效。
 */
export function continued(project: Project): Project {
  const { frames } = project.shot;
  const late = (end: number) => (end >= frames ? 4 * MAX_FRAMES : end);
  const within = <T extends { start: number }>(list: T[]) => list.filter((o) => o.start < frames);
  const spans = (presence: Presence) => presence && within(presence).map((s) => ({ ...s, end: late(s.end) }));
  return {
    ...project,
    mannequins: project.mannequins.map((m) => ({
      ...m,
      motions: m.motions.filter((s, i) => i === 0 || s.start < frames),
      moves: within(m.moves),
      presence: spans(m.presence),
    })),
    props: project.props.map((o) => ({
      ...o,
      moves: within(o.moves),
      holds: within(o.holds).map((h) => ({ ...h, end: late(h.end) })),
      presence: spans(o.presence),
    })),
    lights: project.lights.map((l) => ({ ...l, presence: spans(l.presence) })),
  };
}

const BUILD_WIDTH = { slim: 0.92, regular: 1, broad: 1.1 };
export const strideScale = (m: Mannequin) => (m.height / 1.68) * BUILD_WIDTH[m.build];

export type MotionKind = 'stand' | 'walk' | 'other';
/** 動作的類別；walk 類附自然速度（身高 1.68 公尺）。 */
export function motionKind(project: Pick<Project, 'importedMotions'>, motionId: string): { kind: MotionKind; speed: number } {
  const imported = project.importedMotions.find((m) => m.id === motionId);
  if (imported) return imported.walkSpeed ? { kind: 'walk', speed: imported.walkSpeed } : { kind: 'other', speed: GLIDE_SPEED };
  if (WALK_SPEED[motionId]) return { kind: 'walk', speed: WALK_SPEED[motionId] };
  if (MOTION_LIBRARY.find((m) => m.id === motionId)?.group === '站立') return { kind: 'stand', speed: WALK_SPEED[DEFAULT_WALK] };
  return { kind: 'other', speed: GLIDE_SPEED };
}

/** 某一格正在做的動作段；第一段開始前算第一段。 */
export function segmentAt(motions: MotionSegment[], frame: number): number {
  let k = 0;
  motions.forEach((m, i) => {
    if (m.start <= frame) k = i;
  });
  return k;
}

/** 已算出曲線與時間的一次位移。結果只取決於專案內容。 */
export interface TravelLeg {
  move: Move;
  /** 實際開始與抵達的格；可為小數。 */
  t0: number;
  t1: number;
  length: number;
  /** 自然速度（公尺／秒）；依時間播放的動作則為預設速度。 */
  natural: number;
  /** 途中的平均速度（公尺／秒），不含加減速。 */
  speed: number;
  minRadius: number;
  from: Vec3;
  startHeading: number;
  distanceAt(frame: number): number;
  /** 路線上的位置與行進方向（弧度，0 為 +Z）。 */
  pathAt(distance: number): { position: Vec3; direction: number };
  /** 物件的面向（弧度）。 */
  headingAt(distance: number): number;
}

function makeLeg(move: Move, from: Vec3, heading: number, t0: number, natural: number): TravelLeg | null {
  const points = [from, ...move.via, move.to]
    .filter((p, i, all) => i === 0 || Math.hypot(p[0] - all[i - 1][0], p[2] - all[i - 1][2]) > MIN_DISTANCE)
    .map((p) => new Vector3(...p));
  if (points.length < 2) return null;
  const curve = new CatmullRomCurve3(points, false, 'centripetal');
  curve.arcLengthDivisions = 60 * (points.length - 1);
  const length = curve.getLength();
  const pathAt = (distance: number) => {
    const u = Math.min(1, Math.max(0, distance / length));
    const p = curve.getPointAt(u);
    const t = curve.getTangentAt(u);
    return { position: [p.x, p.y, p.z] as Vec3, direction: Math.atan2(t.x, t.z) };
  };
  const seconds = move.end === null ? length / natural + EASE : Math.max(0.25, (move.end - t0) / TIMELINE_FPS);
  const ease = Math.min(EASE, seconds / 3);
  const speed = length / (seconds - ease);
  const distanceAt = (frame: number) => {
    const t = Math.min(seconds, Math.max(0, (frame - t0) / TIMELINE_FPS));
    if (t < ease) return (speed * t * t) / (2 * ease);
    if (t > seconds - ease) return length - (speed * (seconds - t) ** 2) / (2 * ease);
    return speed * (t - ease / 2);
  };
  const headingAt = (distance: number) => {
    if (move.facing === 'fixed') return heading;
    const want = pathAt(distance).direction + (move.facing === 'back' ? Math.PI : 0);
    return want + wrapAngle(heading - want) * (1 - smooth(distance / Math.min(TURN_IN, length / 2)));
  };
  let minRadius = Infinity;
  // 路線異常地長時放大取樣間隔，計算量才有上限
  const step = Math.max(0.2, length / 5000);
  for (let s = step; s < length; s += step) {
    const turn = Math.abs(wrapAngle(pathAt(s).direction - pathAt(s - step).direction));
    if (turn > 1e-3) minRadius = Math.min(minRadius, step / turn);
  }
  return { move, t0, t1: t0 + seconds * TIMELINE_FPS, length, natural, speed, minRadius, from, startHeading: heading, distanceAt, pathAt, headingAt };
}

/** 依序接起每次位移；前一次還沒抵達時，下一次順延。 */
export function makeLegs(
  start: { position: Vec3; heading: number },
  moves: Move[],
  naturalAt: (frame: number) => number,
  notBefore = 0,
): TravelLeg[] {
  const legs: TravelLeg[] = [];
  let { position, heading } = start;
  let free = notBefore;
  for (const move of [...moves].sort((a, b) => a.start - b.start)) {
    const t0 = Math.max(move.start, free);
    const leg = makeLeg(move, position, heading, t0, naturalAt(t0));
    if (!leg) continue;
    legs.push(leg);
    position = move.to;
    heading = leg.headingAt(leg.length);
    free = leg.t1;
  }
  return legs;
}

export interface Placement {
  position: Vec3;
  /** 弧度。 */
  heading: number;
  /** 最近一次已開始的位移；尚未開始為 -1。 */
  leg: number;
  moving: boolean;
  distance: number;
}

export function placeAt(start: { position: Vec3; heading: number }, legs: TravelLeg[], frame: number): Placement {
  let k = -1;
  legs.forEach((l, i) => {
    if (frame >= l.t0) k = i;
  });
  if (k < 0) return { ...start, leg: -1, moving: false, distance: 0 };
  const leg = legs[k];
  const moving = frame < leg.t1;
  const distance = moving ? leg.distanceAt(frame) : leg.length;
  return { position: moving ? leg.pathAt(distance).position : leg.move.to, heading: leg.headingAt(distance), leg: k, moving, distance };
}

const legCache = new WeakMap<Mannequin, { imported: Project['importedMotions']; legs: TravelLeg[] }>();

export function mannequinLegs(project: Pick<Project, 'importedMotions'>, m: Mannequin): TravelLeg[] {
  const hit = legCache.get(m);
  if (hit?.imported === project.importedMotions) return hit.legs;
  const natural = (frame: number) => motionKind(project, m.motions[segmentAt(m.motions, frame)].motionId).speed * strideScale(m);
  const legs = makeLegs({ position: m.position, heading: (m.heading * Math.PI) / 180 }, m.moves, natural);
  legCache.set(m, { imported: project.importedMotions, legs });
  return legs;
}

/** 假人在某一格的站位與面向，不含身體起伏。 */
export const mannequinAt = (project: Pick<Project, 'importedMotions'>, m: Mannequin, frame: number) =>
  placeAt({ position: m.position, heading: (m.heading * Math.PI) / 180 }, mannequinLegs(project, m), frame);

/** 燈具與機位對準假人時瞄準的胸口位置。 */
export function chestAt(project: Pick<Project, 'importedMotions'>, m: Mannequin, frame: number): Vec3 {
  const [x, y, z] = mannequinAt(project, m, frame).position;
  return [x, y + m.height * 0.75, z];
}
