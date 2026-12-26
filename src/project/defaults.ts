import {
  PROJECT_VERSION,
  type Light,
  type LightKind,
  type Camera,
  type Hold,
  type Mannequin,
  type MotionSegment,
  type Move,
  type Project,
  type Prop,
  type PropKind,
} from './types';

export const newId = () => crypto.randomUUID().slice(0, 8);

export const ROLE_COLORS = ['#e02020', '#2050e0', '#f0c020', '#c020c0', '#20c0c0', '#ff7f00'];

export const LIGHT_LABEL: Record<LightKind, string> = {
  spot: '聚光燈',
  softbox: '柔光箱',
  ambient: '環境補光',
};
export const PROP_LABEL: Record<PropKind, string> = { box: '方塊', cylinder: '圓柱', sphere: '球體' };

/** 取第一個沒被使用的「前綴 N」名稱。 */
export function nextName(prefix: string, taken: string[]) {
  let n = 1;
  while (taken.includes(`${prefix} ${n}`)) n++;
  return `${prefix} ${n}`;
}

export const makeMotionSegment = (patch: Partial<MotionSegment> = {}): MotionSegment => ({
  id: newId(),
  motionId: 'idle-a',
  start: 0,
  offset: 0,
  ending: 'loop',
  blend: 0.3,
  ...patch,
});

export const makeMove = (patch: Partial<Move> = {}): Move => ({
  id: newId(),
  start: 0,
  end: null,
  to: [0, 0, 0],
  via: [],
  facing: 'follow',
  ...patch,
});

export const makeHold = (patch: Partial<Hold> = {}): Hold => ({
  id: newId(),
  start: 0,
  end: 48,
  mannequinId: '',
  hand: 'right',
  offset: [0, 0, 0],
  rotation: [0, 0, 0],
  ...patch,
});

export function makeCamera(existing: Camera[], patch: Partial<Camera> = {}): Camera {
  const letters = ['A', 'B', 'C', 'D', 'E', 'F'];
  const names = existing.map((c) => c.name);
  return {
    id: newId(),
    name: letters.map((l) => `機位 ${l}`).find((n) => !names.includes(n)) ?? nextName('機位', names),
    position: [0, 1.3, 5.6],
    target: [0, 0.92, 0],
    focal: 40,
    keys: [],
    track: null,
    ...patch,
  };
}

export function makeMannequin(existing: Mannequin[], patch: Partial<Mannequin> = {}): Mannequin {
  const used = new Set(existing.map((m) => m.roleColor));
  const slots = [0, 1.1, -1.1, 2.2, -2.2];
  const x = slots.find((s) => existing.every((m) => Math.abs(m.position[0] - s) > 0.5)) ?? 0;
  return {
    id: newId(),
    name: nextName('假人', existing.map((m) => m.name)),
    body: 'female',
    build: 'regular',
    height: 1.68,
    roleColor: ROLE_COLORS.find((c) => !used.has(c)) ?? ROLE_COLORS[0],
    position: [x, 0, 0],
    heading: 0,
    motions: [makeMotionSegment()],
    moves: [],
    presence: null,
    ...patch,
  };
}

export function makeProp(kind: PropKind, existing: Prop[], patch: Partial<Prop> = {}): Prop {
  return {
    id: newId(),
    name: nextName(PROP_LABEL[kind], existing.map((p) => p.name)),
    kind,
    position: [1.4, 0.25, 0.6],
    rotation: [0, 0, 0],
    size: [0.5, 0.5, 0.5],
    color: '#b8b2a7',
    moves: [],
    holds: [],
    presence: null,
    ...patch,
  };
}

export function makeLight(kind: LightKind, existing: Light[], patch: Partial<Light> = {}): Light {
  return {
    id: newId(),
    name: nextName(LIGHT_LABEL[kind], existing.map((l) => l.name)),
    kind,
    enabled: true,
    lumens: kind === 'ambient' ? 600 : kind === 'softbox' ? 6000 : 4000,
    colorMode: 'kelvin',
    kelvin: 5600,
    rgb: '#ffffff',
    position: [-2, 2.6, 2.4],
    target: [0, 1.2, 0],
    aimAt: null,
    beamAngle: 45,
    softness: 0.4,
    width: 1,
    height: 1,
    presence: null,
    ...patch,
  };
}

export function makeProject(): Project {
  const mannequin = makeMannequin([]);
  const lights: Light[] = [];
  const add = (kind: LightKind, patch: Partial<Light>) => lights.push(makeLight(kind, lights, patch));
  add('softbox', { name: '主光', position: [-2.2, 2.4, 2.4], lumens: 7000, width: 1.2, height: 1.2 });
  add('spot', { name: '輪廓光', position: [2, 2.9, -1.8], lumens: 5000, kelvin: 4300, beamAngle: 50 });
  add('ambient', { name: '環境補光', lumens: 700 });
  const camera = makeCamera([]);
  return {
    format: 'optiset',
    version: PROJECT_VERSION,
    set: 'white',
    mannequins: [mannequin],
    props: [],
    lights,
    cameras: [camera],
    shot: { name: '鏡頭段', frames: 124, orientation: 'landscape', opening: camera.id, cuts: [] },
    importedMotions: [],
  };
}
