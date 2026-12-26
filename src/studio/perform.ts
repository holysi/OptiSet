import { Euler, Quaternion, Vector3 } from 'three/webgpu';
import { clipDrift, inPlace, lerpPose, samplePose, type MotionClip, type Pose } from '../motion/clip';
import { DEFAULT_IDLE, DEFAULT_WALK } from '../motion/library';
import { TIMELINE_FPS, type Hold, type Mannequin, type Project, type Prop, type Vec3 } from '../project/types';
import {
  PROP_SPEED,
  isPresent,
  makeLegs,
  mannequinLegs,
  motionKind,
  placeAt,
  segmentAt,
  smooth,
  wrapAngle,
  type TravelLeg,
} from '../shot/travel';
import { analyseGait, footAt, lockFeet, planSteps, readFeet, type Feet, type Gait, type StepPlan } from './gait';
import type { MannequinActor } from './mannequin';

const RAD = Math.PI / 180;
/** 站立與走路互相過渡的時間（秒）。 */
const WALK_BLEND = 0.3;
export interface PropState {
  position: Vector3;
  rotation: Quaternion;
  /** 路線造成的轉向（弧度）。 */
  heading: number;
  hold: Hold | null;
  /** 最近一次已開始的位移。 */
  leg: TravelLeg | null;
  visible: boolean;
}

interface Motion {
  pose: Pose;
  feet: Feet | null;
}

/** 依專案內容擺出任一格的假人與道具。除了動作素材的快取，不保留任何狀態。 */
export class Performer {
  private readonly gaits = new WeakMap<MotionClip, Partial<Record<string, Gait>>>();
  private plans = new WeakMap<TravelLeg, Map<Gait, StepPlan>>();
  private releases = new WeakMap<Prop, { mannequins: Mannequin[]; imported: Project['importedMotions']; phases: PropPhase[] }>();

  constructor(private readonly clipOf: (project: Project, motionId: string) => MotionClip | undefined) {}

  /** 動作素材有增減時呼叫。 */
  reset() {
    this.plans = new WeakMap();
    this.releases = new WeakMap();
  }

  gait(actor: MannequinActor, source: MotionClip): Gait {
    const clip = inPlace(source);
    const known = this.gaits.get(clip) ?? {};
    this.gaits.set(clip, known);
    return (known[actor.body] ??= analyseGait(actor, clip));
  }

  /** 某一段動作自己的姿勢，不含位移造成的走路。 */
  private rest(project: Project, m: Mannequin, index: number, frame: number): Pose | null {
    const segment = m.motions[index];
    const travels = m.moves.length > 0;
    if (travels && motionKind(project, segment.motionId).kind === 'walk') {
      const idle = this.clipOf(project, DEFAULT_IDLE);
      return idle ? samplePose(idle, frame / TIMELINE_FPS, 'loop') : null;
    }
    const clip = this.clipOf(project, segment.motionId);
    if (!clip) return null;
    const secondsAt = (f: number) => (Math.max(0, f - segment.start) + segment.offset) / TIMELINE_FPS;
    const drift = clipDrift(clip);
    if (travels || !drift) return samplePose(travels ? inPlace(clip) : clip, secondsAt(frame), segment.ending);
    // 自帶位移的動作：做完後停在走到的地方，下一段從那裡接續
    const next = m.motions[index + 1];
    return samplePose(clip, secondsAt(next ? Math.min(frame, next.start) : frame), segment.ending);
  }

  /** 前面各段自帶的位移，累積到第 index 段。單位為骨盆座標。 */
  private carried(project: Project, m: Mannequin, index: number): [number, number] {
    const sum: [number, number] = [0, 0];
    if (m.moves.length > 0) return sum;
    for (let j = 0; j <= index; j++) {
      const segment = m.motions[j];
      const clip = this.clipOf(project, segment.motionId);
      if (!clip || !clipDrift(clip)) continue;
      const hipsAt = (frame: number) => samplePose(clip, (Math.max(0, frame - segment.start) + segment.offset) / TIMELINE_FPS, segment.ending).hips;
      const origin = [clip.hips[0], clip.hips[1]];
      // 從動作中段開始播時，第二段以後仍要接在前一段的位置上
      if (j > 0) {
        const begin = hipsAt(segment.start);
        for (const c of [0, 1]) sum[c] -= begin[c] - origin[c];
      }
      if (j < index) {
        const end = hipsAt(m.motions[j + 1].start);
        for (const c of [0, 1]) sum[c] += end[c] - origin[c];
      }
    }
    return sum;
  }

  /** 依動作段的過渡時間，混合前後兩段。 */
  private compose(m: Mannequin, frame: number, evaluate: (index: number) => Motion | null): (Motion & { lock: number }) | null {
    const i = segmentAt(m.motions, frame);
    const segment = m.motions[i];
    const b = evaluate(i);
    const single = b && { ...b, lock: b.feet ? 1 : 0 };
    if (i === 0) return single;
    const room = (m.motions[i + 1]?.start ?? Infinity) - segment.start;
    const span = Math.min(segment.blend * TIMELINE_FPS, room);
    const since = frame - segment.start;
    if (since >= span) return single;
    const a = evaluate(i - 1);
    if (!a || !b) return single;
    const w = smooth(since / span);
    let feet = a.feet ?? b.feet;
    if (a.feet && b.feet) {
      const mix = (s: 'l' | 'r') => ({
        position: a.feet![s].position.clone().lerp(b.feet![s].position, w),
        yaw: a.feet![s].yaw + wrapAngle(b.feet![s].yaw - a.feet![s].yaw) * w,
      });
      feet = { l: mix('l'), r: mix('r') };
    }
    return { pose: lerpPose(a.pose, b.pose, w), feet, lock: (a.feet ? 1 - w : 0) + (b.feet ? w : 0) };
  }

  private restMotion(project: Project, m: Mannequin, frame: number) {
    return this.compose(m, frame, (i) => {
      const pose = this.rest(project, m, i, frame);
      if (!pose) return null;
      const [x, y] = this.carried(project, m, i);
      return { pose: x || y ? { ...pose, hips: [pose.hips[0] + x, pose.hips[1] + y, pose.hips[2]] } : pose, feet: null };
    });
  }

  private stand(actor: MannequinActor, m: Mannequin, position: Vec3, heading: number) {
    actor.update(m);
    actor.object.position.set(...position);
    actor.object.rotation.set(0, heading, 0);
  }

  private plan(project: Project, m: Mannequin, actor: MannequinActor, leg: TravelLeg, gait: Gait): StepPlan | null {
    let plans = this.plans.get(leg);
    if (!plans) this.plans.set(leg, (plans = new Map()));
    const known = plans.get(gait);
    if (known) return known;
    const feetAt = (frame: number, position: Vec3, heading: number) => {
      const motion = this.restMotion(project, m, frame);
      if (!motion) return null;
      this.stand(actor, m, position, heading);
      actor.applyPose(this.joints(project), motion.pose);
      return readFeet(actor);
    };
    const from = feetAt(leg.t0, leg.from, leg.startHeading);
    const to = feetAt(leg.t1, leg.move.to, leg.headingAt(leg.length));
    if (!from || !to) return null;
    const plan = planSteps(leg, gait, actor.object.scale, from, to);
    plans.set(gait, plan);
    return plan;
  }

  /** 所有動作都已對應到同一套骨架，關節順序相同。 */
  private joints(project: Project) {
    for (const id of [DEFAULT_IDLE, ...project.mannequins.flatMap((m) => m.motions.map((s) => s.motionId))]) {
      const clip = this.clipOf(project, id);
      if (clip) return clip.joints;
    }
    return [];
  }

  /** 擺好假人在某一格的位置與姿勢，並更新世界矩陣。 */
  pose(project: Project, m: Mannequin, actor: MannequinActor, frame: number) {
    const legs = mannequinLegs(project, m);
    const start = { position: m.position, heading: (m.heading * Math.PI) / 180 };
    const place = placeAt(start, legs, frame);
    let motion: ReturnType<Performer['compose']>;
    if (!place.moving) {
      motion = this.restMotion(project, m, frame);
    } else {
      const leg = legs[place.leg];
      const span = Math.min(WALK_BLEND * TIMELINE_FPS, (leg.t1 - leg.t0) * 0.4);
      const walking = smooth((frame - leg.t0) / span) * smooth((leg.t1 - frame) / span);
      motion = this.compose(m, frame, (i) => {
        const rest = this.rest(project, m, i, frame);
        if (!rest) return null;
        const id = m.motions[i].motionId;
        const { kind } = motionKind(project, id);
        const clip = kind === 'other' ? undefined : this.clipOf(project, kind === 'stand' ? DEFAULT_WALK : id);
        const gait = clip && this.gait(actor, clip);
        const plan = gait && this.plan(project, m, actor, leg, gait);
        if (!plan) return { pose: rest, feet: null };
        return {
          pose: lerpPose(rest, plan.poseAt(place.distance), walking),
          feet: gait.lockable ? { l: footAt(plan, 'l', place.distance), r: footAt(plan, 'r', place.distance) } : null,
        };
      });
    }
    this.stand(actor, m, place.position, place.heading);
    if (motion) actor.applyPose(this.joints(project), motion.pose);
    actor.object.updateMatrixWorld(true);
    if (motion?.feet) lockFeet(actor, motion.feet, motion.lock);
  }

  // ---- 道具 ----

  /** 把道具的時間分成手持與自由兩種段落。會擺動假人來取得放開時的位置，因此須在擺好該格的假人之前呼叫。 */
  prepareProp(project: Project, prop: Prop, actorOf: (id: string) => MannequinActor | undefined): PropPhase[] {
    const known = this.releases.get(prop);
    if (known?.mannequins === project.mannequins && known.imported === project.importedMotions) return known.phases;
    const base = new Quaternion().setFromEuler(new Euler(prop.rotation[0] * RAD, prop.rotation[1] * RAD, prop.rotation[2] * RAD));
    const phases: PropPhase[] = [];
    /** grabbed：前一次拿起的時間；在手上時開始的位移，順延到放開後。 */
    let state = { position: prop.position, rotation: base, since: -Infinity, grabbed: -Infinity };
    const free = (until: number) => {
      const moves = prop.moves.filter((v) => v.start >= state.grabbed && v.start < until && (v.end === null || v.end > state.since));
      const legs = makeLegs({ position: state.position, heading: 0 }, moves, () => PROP_SPEED, Math.max(state.since, 0));
      phases.push({ start: state.since, end: until, hold: null, position: state.position, rotation: state.rotation, legs });
    };
    for (const hold of [...prop.holds].sort((a, b) => a.start - b.start)) {
      const m = project.mannequins.find((o) => o.id === hold.mannequinId);
      const actor = actorOf(hold.mannequinId);
      const start = Math.max(hold.start, state.since);
      if (!m || !actor || hold.end <= start) continue;
      if (start > state.since) free(start);
      this.pose(project, m, actor, hold.end);
      const released = held(actor, hold);
      phases.push({ start, end: hold.end, hold, position: state.position, rotation: state.rotation, legs: [] });
      state = { position: released.position.toArray() as Vec3, rotation: released.rotation, since: hold.end, grabbed: start };
    }
    free(Infinity);
    this.releases.set(prop, { mannequins: project.mannequins, imported: project.importedMotions, phases });
    return phases;
  }

  propAt(project: Project, prop: Prop, phases: PropPhase[], frame: number, actorOf: (id: string) => MannequinActor | undefined): PropState {
    const phase = phases.find((p) => frame >= p.start && frame < p.end) ?? phases[phases.length - 1];
    const visible = isPresent(prop.presence, frame);
    if (phase.hold) {
      const { hold } = phase;
      const m = project.mannequins.find((o) => o.id === hold.mannequinId)!;
      return { ...held(actorOf(hold.mannequinId)!, hold), heading: 0, hold, leg: null, visible: visible && isPresent(m.presence, frame) };
    }
    const place = placeAt({ position: phase.position, heading: 0 }, phase.legs, frame);
    const rotation = phase.rotation.clone().premultiply(new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), place.heading));
    return { position: new Vector3(...place.position), rotation, heading: place.heading, hold: null, leg: phase.legs[place.leg] ?? null, visible };
  }
}

/** 道具的一段時間：在手上，或自己擺放與移動。 */
export interface PropPhase {
  start: number;
  end: number;
  hold: Hold | null;
  position: Vec3;
  rotation: Quaternion;
  legs: TravelLeg[];
}

function held(actor: MannequinActor, hold: Hold) {
  const grip = actor.grip(hold.hand);
  const own = new Quaternion().setFromEuler(new Euler(hold.rotation[0] * RAD, hold.rotation[1] * RAD, hold.rotation[2] * RAD));
  return {
    position: new Vector3(...hold.offset).applyQuaternion(grip.rotation).add(grip.position),
    rotation: grip.rotation.multiply(own),
  };
}
