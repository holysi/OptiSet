import { makeCamera, makeHold, makeLight, makeMannequin, makeMotionSegment, makeMove, makeProject, makeProp } from './defaults';
import {
  MAX_CAMERAS,
  MAX_EVENTS,
  MAX_FRAMES,
  MAX_LIGHTS,
  MAX_MANNEQUINS,
  MAX_SPANS,
  PROJECT_VERSION,
  type Mannequin,
  type Move,
  type Presence,
  type Project,
  type Vec3,
} from './types';

export class ProjectFileError extends Error {}

type Dict = Record<string, unknown>;
const isDict = (v: unknown): v is Dict => typeof v === 'object' && v !== null && !Array.isArray(v);

/** 逐欄檢查 value 的形狀是否與 sample 相同；缺少的欄位視為損壞。 */
function check(value: unknown, sample: unknown, path: string): void {
  const bad = () => new ProjectFileError(`專案檔損壞：「${path}」的內容不正確。`);
  if (sample === null) {
    if (value !== null && typeof value !== 'string') throw bad();
  } else if (Array.isArray(sample)) {
    if (!Array.isArray(value)) throw bad();
    if (sample.length === 3 && typeof sample[0] === 'number') {
      if (value.length !== 3 || !value.every(Number.isFinite)) throw bad();
    }
  } else if (isDict(sample)) {
    if (!isDict(value)) throw bad();
    for (const key of Object.keys(sample)) check(value[key], sample[key], `${path}.${key}`);
  } else if (typeof sample === 'number') {
    if (typeof value !== 'number' || !Number.isFinite(value)) throw bad();
  } else if (typeof value !== typeof sample) throw bad();
}

function oneOf(value: string, allowed: string[], path: string) {
  if (!allowed.includes(value)) throw new ProjectFileError(`專案檔損壞：「${path}」的值「${value}」不正確。`);
}

/** 顏色會直接放進頁面樣式，只接受 #rrggbb，避免專案檔夾帶外部網址。 */
function color(value: string, path: string) {
  if (!/^#[0-9a-f]{6}$/i.test(value)) throw new ProjectFileError(`專案檔損壞：「${path}」不是有效的顏色。`);
}

function positive(value: number, path: string) {
  if (!(value > 0)) throw new ProjectFileError(`專案檔損壞：「${path}」必須大於 0。`);
}

function frame(value: unknown, path: string) {
  if (!Number.isInteger(value) || Math.abs(value as number) > 1e6) throw new ProjectFileError(`專案檔損壞：「${path}」必須是整數格。`);
}

/** 極端的座標會讓路線計算停不下來；收進攝影棚用得到的範圍，不因此拒絕開啟。 */
function near(p: Vec3) {
  p.forEach((v, i) => (p[i] = Math.min(1000, Math.max(-1000, v))));
}

function atMost(list: unknown[], max: number, path: string) {
  if (list.length > max) throw new ProjectFileError(`專案檔超過上限：「${path}」最多 ${max} 個。`);
}

function unique(ids: string[], path: string) {
  if (new Set(ids).size !== ids.length) throw new ProjectFileError(`專案檔損壞：「${path}」有重複的項目。`);
}

function checkPresence(presence: Presence, path: string) {
  if (presence === null) return;
  if (!Array.isArray(presence)) throw new ProjectFileError(`專案檔損壞：「${path}」的內容不正確。`);
  atMost(presence, MAX_SPANS, path);
  presence.forEach((s, i) => {
    check(s, { start: 0, end: 0 }, `${path}[${i}]`);
    frame(s.start, `${path}[${i}].start`);
    frame(s.end, `${path}[${i}].end`);
    if (s.end <= s.start) throw new ProjectFileError(`專案檔損壞：「${path}[${i}]」的結束必須在開始之後。`);
  });
}

function checkMoves(moves: Move[], path: string) {
  atMost(moves, MAX_EVENTS, path);
  unique(moves.map((v) => v?.id), path);
  moves.forEach((v, i) => {
    const at = `${path}[${i}]`;
    const { end: _, ...shape } = makeMove();
    check(v, shape, at);
    frame(v.start, `${at}.start`);
    if (v.end !== null) frame(v.end, `${at}.end`);
    oneOf(v.facing, ['follow', 'back', 'fixed'], `${at}.facing`);
    atMost(v.via, MAX_SPANS, `${at}.via`);
    v.via.forEach((p, n) => check(p, [0, 0, 0], `${at}.via[${n}]`));
    [v.to, ...v.via].forEach(near);
  });
}

/** 第一版只有一個相機、每個假人一段動作。轉換後的輸出與原本相同。 */
function upgrade(raw: Dict): Dict {
  const vec = [0, 0, 0];
  check(
    raw,
    { mannequins: [], props: [], lights: [], importedMotions: [], camera: { orientation: '', position: vec, target: vec, focal: 0, keys: [] }, shot: { name: '', frames: 0 } },
    '專案',
  );
  const old = raw as unknown as Record<'mannequins' | 'props' | 'lights' | 'importedMotions', Dict[]> & { camera: Dict; shot: Dict };
  const { orientation, ...pose } = old.camera;
  const camera = { ...makeCamera([]), ...pose };
  return {
    ...raw,
    version: 2,
    mannequins: old.mannequins.map((m, i) => {
      check(m, { motion: { motionId: '', startFrame: 0, ending: '' } }, `假人[${i}]`);
      const { motion, ...rest } = m as unknown as { motion: { motionId: string; startFrame: number; ending: 'loop' | 'hold' } };
      const start = Math.round(motion.startFrame);
      // 負的開始格代表開場時已在動作中，改以動作的起點表示
      const segment = makeMotionSegment({ motionId: motion.motionId, ending: motion.ending, start: Math.max(0, start), offset: Math.max(0, -start) });
      return { ...rest, motions: [segment], moves: [], presence: null };
    }),
    props: old.props.map((o) => ({ ...o, moves: [], holds: [], presence: null })),
    lights: old.lights.map((l) => ({ ...l, presence: null })),
    importedMotions: old.importedMotions.map((m) => ({ ...m, walkSpeed: null })),
    cameras: [camera],
    camera: undefined,
    shot: { ...old.shot, orientation, opening: camera.id, cuts: [] },
  };
}

export function parseProject(text: string): Project {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new ProjectFileError('這不是有效的 OptiSet 專案檔。');
  }
  if (!isDict(raw) || raw.format !== 'optiset' || typeof raw.version !== 'number') {
    throw new ProjectFileError('這不是有效的 OptiSet 專案檔。');
  }
  if (raw.version > PROJECT_VERSION) {
    throw new ProjectFileError(
      `這個專案檔由較新的 OptiSet 建立（格式版本 ${raw.version}），目前只支援到版本 ${PROJECT_VERSION}。請更新後再開啟。`,
    );
  }
  if (raw.version < 2) raw = upgrade(raw);
  check(raw, makeProject(), '專案');
  const p = raw as Project;
  oneOf(p.set, ['white', 'gray', 'black', 'green'], '棚景');
  oneOf(p.shot.orientation, ['landscape', 'portrait'], '畫面方向');
  p.mannequins.forEach((m, i) => {
    const { motions: _, ...shape } = makeMannequin([]);
    delete (shape as Partial<Mannequin>).presence;
    check(m, { ...shape, motions: [] }, `假人[${i}]`);
    oneOf(m.body, ['male', 'female'], `假人[${i}].body`);
    oneOf(m.build, ['slim', 'regular', 'broad'], `假人[${i}].build`);
    if (m.motions.length === 0) throw new ProjectFileError(`專案檔損壞：「假人[${i}]」至少要有一段動作。`);
    atMost(m.motions, MAX_EVENTS, `假人[${i}].motions`);
    m.motions.forEach((s, n) => {
      const at = `假人[${i}].motions[${n}]`;
      check(s, makeMotionSegment(), at);
      frame(s.start, `${at}.start`);
      frame(s.offset, `${at}.offset`);
      oneOf(s.ending, ['loop', 'hold'], `${at}.ending`);
      if (s.offset < 0 || s.blend < 0) throw new ProjectFileError(`專案檔損壞：「${at}」不可為負值。`);
      if (n > 0 && s.start <= m.motions[n - 1].start) throw new ProjectFileError(`專案檔損壞：「${at}」必須在前一段之後開始。`);
    });
    unique(m.motions.map((s) => s.id), `假人[${i}].motions`);
    checkMoves(m.moves, `假人[${i}].moves`);
    checkPresence(m.presence, `假人[${i}].presence`);
    color(m.roleColor, `假人[${i}].roleColor`);
    positive(m.height, `假人[${i}].height`);
    m.height = Math.min(2.3, Math.max(0.8, m.height));
    near(m.position);
  });
  p.props.forEach((o, i) => {
    const { presence: _, ...shape } = makeProp('box', []);
    check(o, shape, `道具[${i}]`);
    checkMoves(o.moves, `道具[${i}].moves`);
    near(o.position);
    checkPresence(o.presence, `道具[${i}].presence`);
    atMost(o.holds, MAX_EVENTS, `道具[${i}].holds`);
    unique(o.holds.map((h) => h?.id), `道具[${i}].holds`);
    o.holds.forEach((h, n) => {
      const at = `道具[${i}].holds[${n}]`;
      check(h, makeHold(), at);
      near(h.offset);
      oneOf(h.hand, ['left', 'right'], `${at}.hand`);
      checkPresence([{ start: h.start, end: h.end }], at);
    });
    oneOf(o.kind, ['box', 'cylinder', 'sphere'], `道具[${i}].kind`);
    color(o.color, `道具[${i}].color`);
    o.size.forEach((v) => positive(v, `道具[${i}].size`));
  });
  p.lights.forEach((l, i) => {
    const { presence: _, ...shape } = makeLight('spot', []);
    check(l, shape, `燈具[${i}]`);
    checkPresence(l.presence, `燈具[${i}].presence`);
    oneOf(l.kind, ['spot', 'softbox', 'ambient'], `燈具[${i}].kind`);
    oneOf(l.colorMode, ['kelvin', 'rgb'], `燈具[${i}].colorMode`);
    color(l.rgb, `燈具[${i}].rgb`);
    positive(l.width, `燈具[${i}].width`);
    positive(l.height, `燈具[${i}].height`);
  });
  if (p.cameras.length < 1 || p.cameras.length > MAX_CAMERAS) throw new ProjectFileError(`專案檔損壞：機位數量必須是 1 到 ${MAX_CAMERAS} 個。`);
  p.cameras.forEach((c, i) => {
    const { track: _, ...shape } = makeCamera([]);
    check(c, shape, `機位[${i}]`);
    atMost(c.keys, MAX_FRAMES, `機位[${i}].keys`);
    unique(c.keys.map((k) => k?.id), `機位[${i}].keys`);
    c.keys.forEach((k, n) => check(k, { id: '', frame: 0, position: [0, 0, 0], target: [0, 0, 0], focal: 0 }, `機位[${i}].keys[${n}]`));
    if (c.track !== null) {
      check(c.track, { mannequinId: '', mode: '' }, `機位[${i}].track`);
      oneOf(c.track.mode, ['aim', 'follow'], `機位[${i}].track.mode`);
    }
  });
  unique([...p.mannequins, ...p.props, ...p.lights, ...p.cameras].map((o) => o.id), '物件');
  const cameraIds = p.cameras.map((c) => c.id);
  oneOf(p.shot.opening, cameraIds, '開場機位');
  atMost(p.shot.cuts, MAX_FRAMES, '切換');
  unique(p.shot.cuts.map((c) => c?.id), '切換');
  p.shot.cuts.forEach((c, i) => {
    check(c, { id: '', frame: 0, cameraId: '' }, `切換[${i}]`);
    frame(c.frame, `切換[${i}].frame`);
    oneOf(c.cameraId, cameraIds, `切換[${i}].cameraId`);
  });
  p.shot.cuts.sort((a, b) => a.frame - b.frame);
  p.importedMotions.forEach((m, i) => {
    if (m?.walkSpeed !== null && !(Number.isFinite(m?.walkSpeed) && m.walkSpeed > 0)) {
      throw new ProjectFileError(`專案檔損壞：「匯入動作[${i}].walkSpeed」的內容不正確。`);
    }
    if (m.walkSpeed !== null) m.walkSpeed = Math.min(8, Math.max(0.2, m.walkSpeed));
    check(
      m,
      { id: '', name: '', fileName: '', data: { fps: 0, frames: 0, joints: ['', '', '', ''], rotations: '', hips: '' } },
      `匯入動作[${i}]`,
    );
  });
  if (p.mannequins.length > MAX_MANNEQUINS || p.lights.length > MAX_LIGHTS) {
    throw new ProjectFileError(`專案檔超過上限：最多 ${MAX_MANNEQUINS} 個假人與 ${MAX_LIGHTS} 盞燈。`);
  }
  if (!Number.isInteger(p.shot.frames) || p.shot.frames < 1 || p.shot.frames > MAX_FRAMES) {
    throw new ProjectFileError(`專案檔損壞：鏡頭段長度必須是 1 到 ${MAX_FRAMES} 格。`);
  }
  return p;
}

export const serializeProject = (project: Project) => JSON.stringify(project, null, 2);
