import { create } from 'zustand';
import { makeCamera, makeHold, makeMotionSegment, makeMove, makeProject, newId, nextName } from './defaults';
import { cameraAt, onAirAt, shotPoseAt, takesOf, trackOffset } from '../shot/camera';
import { segmentAt } from '../shot/travel';
import type { ViewfinderSample } from '../shot/viewfinder';
import { MAX_SPANS } from './types';
import type { Camera, CameraKey, CameraPose, Cut, Hold, Light, Mannequin, MotionSegment, Move, Presence, Project, Prop, Selection, Vec3 } from './types';

const HISTORY_LIMIT = 100;
/** 同一個來源在這段時間內的連續變更，合併成一個復原步驟。 */
const MERGE_MS = 600;

interface State {
  project: Project;
  past: Project[];
  future: Project[];
  savedProject: Project;
  /** 開啟過幾個專案；讓只屬於前一個專案的介面設定知道何時重設。 */
  loads: number;
  selection: Selection | null;
  /** 播放頭（格），播放中可為小數。 */
  frame: number;
  playing: boolean;
}

const initial = makeProject();

export const useStore = create<State>()(() => ({
  project: initial,
  past: [],
  future: [],
  savedProject: initial,
  loads: 0,
  selection: { kind: 'mannequin', id: initial.mannequins[0].id },
  frame: 0,
  playing: false,
}));

const { getState: get, setState: set } = useStore;

/** 同一次播放中的現場切換，不論間隔多久都合併。 */
const LIVE = 'live:';

let lastKey: string | null = null;
let lastAt = 0;
/** 拖曳進行中：'open' 表示尚無變更，'used' 表示已建立這次拖曳的復原步驟。 */
let drag: 'open' | 'used' | null = null;

/** 內容完全相同的變更不留下復原步驟，也不清掉重做。只比較有換過參照的部分。 */
function unchanged(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b || Array.isArray(a) !== Array.isArray(b)) return false;
  const [x, y] = [a as Record<string, unknown>, b as Record<string, unknown>];
  const keys = Object.keys(x);
  return keys.length === Object.keys(y).length && keys.every((k) => k in y && unchanged(x[k], y[k]));
}

/** 所有專案變更的唯一入口。帶 mergeKey 的連續變更（拖曳、滑桿）只算一個復原步驟。 */
export function edit(change: (p: Project) => Project, mergeKey: string | null = null) {
  const { project, past } = get();
  const next = change(project);
  if (next === project || unchanged(project, next)) return;
  const now = performance.now();
  const recent = now - lastAt < MERGE_MS || mergeKey?.startsWith(LIVE);
  const merge = drag === 'used' || (drag === null && mergeKey !== null && mergeKey === lastKey && recent);
  if (drag) drag = 'used';
  lastKey = mergeKey;
  lastAt = now;
  set({ project: next, future: [], past: merge ? past : [...past, project].slice(-HISTORY_LIMIT) });
}

/** 一次拖曳不論多久都只算一個復原步驟。 */
export function beginDrag() {
  drag = 'open';
}
export function endDrag() {
  drag = null;
  lastKey = null;
}

const keepValid = (p: Project, s: Selection | null): Selection | null => {
  if (!s) return s;
  const list = { mannequin: p.mannequins, prop: p.props, light: p.lights, camera: p.cameras }[s.kind];
  return list.some((o) => o.id === s.id) ? s : null;
};

export function undo() {
  const { past, project, future, selection } = get();
  const prev = past.at(-1);
  if (!prev) return;
  lastKey = null;
  set({ project: prev, past: past.slice(0, -1), future: [project, ...future], selection: keepValid(prev, selection) });
}

export function redo() {
  const { past, project, future, selection } = get();
  const [next, ...rest] = future;
  if (!next) return;
  lastKey = null;
  set({ project: next, past: [...past, project], future: rest, selection: keepValid(next, selection) });
}

export function loadProject(project: Project) {
  lastKey = null;
  set({ loads: get().loads + 1, project, past: [], future: [], savedProject: project, selection: null, frame: 0, playing: false });
}

export const markSaved = (project: Project) => set({ savedProject: project });
export const isDirty = () => get().project !== get().savedProject;
export const select = (selection: Selection | null) => set({ selection });
export const setFrame = (frame: number) => set({ frame });
let playId = 0;
export const setPlaying = (playing: boolean) => {
  if (playing) playId++;
  set({ playing });
};

type Lists = { mannequin: Mannequin; prop: Prop; light: Light };
const FIELD = { mannequin: 'mannequins', prop: 'props', light: 'lights' } as const;

export function patchObject<K extends keyof Lists>(kind: K, id: string, patch: Partial<Lists[K]>) {
  const field = FIELD[kind];
  edit(
    (p) => ({ ...p, [field]: (p[field] as Lists[K][]).map((o) => (o.id === id ? { ...o, ...patch } : o)) }),
    `${kind}:${id}:${Object.keys(patch).join()}`,
  );
}

export function addObject<K extends keyof Lists>(kind: K, object: Lists[K]) {
  const field = FIELD[kind];
  edit((p) => ({ ...p, [field]: [...(p[field] as Lists[K][]), object] }));
  select({ kind, id: object.id });
}

export function removeObject(kind: keyof Lists, id: string) {
  const field = FIELD[kind];
  edit((p) => ({
    ...p,
    [field]: (p[field] as { id: string }[]).filter((o) => o.id !== id),
    ...(kind === 'mannequin'
      ? {
          lights: p.lights.map((l) => (l.aimAt === id ? { ...l, aimAt: null } : l)),
          cameras: p.cameras.map((c) => (c.track?.mannequinId === id ? { ...c, track: null } : c)),
          props: p.props.map((o) => (o.holds.some((h) => h.mannequinId === id) ? { ...o, holds: o.holds.filter((h) => h.mannequinId !== id) } : o)),
        }
      : {}),
  }));
  select(null);
}

export function duplicateObject<K extends keyof Lists>(kind: K, id: string, patch: Partial<Lists[K]> = {}) {
  const list = get().project[FIELD[kind]] as Lists[K][];
  const source = list.find((o) => o.id === id);
  if (!source) return;
  const [x, y, z] = source.position;
  const names = list.map((o) => o.name);
  const base = source.name.replace(/ \d+$/, '');
  addObject(kind, {
    ...source,
    id: newId(),
    // 沒有編號的名稱視為 1 號，複本從 2 號開始
    name: nextName(base, names.includes(base) ? [...names, `${base} 1`] : names),
    position: [x + 0.6, y, z],
    // 位移的目的地跟著平移，複本才不會走到同一個位置
    ...('moves' in source
      ? {
          moves: source.moves.map((v) => ({
            ...v,
            id: newId(),
            to: [v.to[0] + 0.6, v.to[1], v.to[2]],
            via: v.via.map((p) => [p[0] + 0.6, p[1], p[2]]),
          })),
        }
      : {}),
    ...('motions' in source ? { motions: source.motions.map((s) => ({ ...s, id: newId() })) } : {}),
    ...('holds' in source ? { holds: source.holds.map((h) => ({ ...h, id: newId() })) } : {}),
    ...patch,
  });
}

export const patchShot = (patch: Partial<Project['shot']>) =>
  edit((p) => ({ ...p, shot: { ...p.shot, ...patch } }), `shot:${Object.keys(patch).join()}`);

// ---- 機位與切換 ----

export const patchCamera = (id: string, patch: Partial<Camera>) =>
  edit((p) => ({ ...p, cameras: p.cameras.map((c) => (c.id === id ? { ...c, ...patch } : c)) }), `camera:${id}:${Object.keys(patch).join()}`);

/** 沒有關鍵影格時改變固定鏡位；有關鍵影格時，寫入播放頭所在的關鍵影格。 */
export function patchCameraPose(id: string, patch: Partial<CameraPose>) {
  const frame = Math.round(get().frame);
  const change = (camera: Camera): Camera => {
    if (camera.keys.length === 0) return { ...camera, ...patch };
    const { position, target, focal } = cameraAt(camera, frame);
    const existing = camera.keys.find((k) => k.frame === frame);
    const key = { id: existing?.id ?? newId(), frame, position, target, focal, ...patch };
    return { ...camera, keys: [...camera.keys.filter((k) => k !== existing), key].sort((a, b) => a.frame - b.frame) };
  };
  edit(
    (p) => ({ ...p, cameras: p.cameras.map((c) => (c.id === id ? change(c) : c)) }),
    `pose:${id}:${frame}:${Object.keys(patch).join()}`,
  );
}

function subtractOffset(pose: CameraPose, offset: Vec3): CameraPose {
  return {
    position: [pose.position[0] - offset[0], pose.position[1] - offset[1], pose.position[2] - offset[2]],
    target: [pose.target[0] - offset[0], pose.target[1] - offset[1], pose.target[2] - offset[2]],
    focal: pose.focal,
  };
}

/** 取景模式單格打點（G）：於指定整數格新增／覆寫關鍵影格，自動解除 aim、扣除 follow 偏移，靜態機位 >0 格時補齊第 0 格。 */
export function keyViewfinderPose(id: string, rawFrame: number, worldPose: CameraPose) {
  const targetFrame = Math.min(Math.max(0, Math.round(rawFrame)), Math.max(0, get().project.shot.frames - 1));
  edit((p) => {
    const camera = p.cameras.find((c) => c.id === id);
    if (!camera) return p;
    const stored = subtractOffset(worldPose, trackOffset(p, camera, targetFrame));
    const keys = [...camera.keys];
    if (keys.length === 0 && targetFrame > 0) {
      const seedTarget = camera.track?.mode === 'aim' ? shotPoseAt(p, camera, 0).target : camera.target;
      keys.push({
        id: newId(),
        frame: 0,
        position: camera.position,
        target: seedTarget,
        focal: camera.focal,
      });
    }
    const existing = keys.findIndex((k) => k.frame === targetFrame);
    const key: CameraKey = {
      id: existing >= 0 ? keys[existing].id : newId(),
      frame: targetFrame,
      ...stored,
    };
    if (existing >= 0) keys[existing] = key;
    else keys.push(key);
    keys.sort((a, b) => a.frame - b.frame);
    const track = camera.track?.mode === 'aim' ? null : camera.track;
    return {
      ...p,
      cameras: p.cameras.map((c) => (c.id === id ? { ...c, keys, track } : c)),
    };
  });
}

/**
 * 取景模式即時錄製提交：在單一 edit() 交易內覆寫 [startFrame, stopFrame] 區間關鍵影格並保留區間外運鏡；
 * 若原為靜態機位且 startFrame > 0，於 startFrame - 1 補寫原靜態姿態；
 * 同時解除 aim、扣除 follow 偏移，確保整次錄製對應單一步驟復原。
 */
export function commitViewfinderTake(
  id: string,
  samples: readonly ViewfinderSample[],
  startFrame: number,
  stopFrame: number,
) {
  if (samples.length === 0) return;
  edit((p) => {
    const camera = p.cameras.find((c) => c.id === id);
    if (!camera) return p;
    const maxFrame = Math.max(0, p.shot.frames - 1);
    const start = Math.min(Math.max(0, Math.round(startFrame)), maxFrame);
    const stop = Math.min(Math.max(start, Math.round(stopFrame)), maxFrame);

    const normalized = new Map<number, CameraPose>();
    for (const s of samples) {
      const f = Math.round(s.frame);
      if (f < start || f > stop) continue;
      normalized.set(f, s.pose);
    }
    if (normalized.size === 0) return p;

    const kept = camera.keys.filter((k) => k.frame < start || k.frame > stop);
    const boundary: CameraKey[] = [];
    if (camera.keys.length === 0 && start > 0) {
      const boundaryFrame = start - 1;
      const boundaryTarget = camera.track?.mode === 'aim' ? shotPoseAt(p, camera, boundaryFrame).target : camera.target;
      boundary.push({
        id: newId(),
        frame: boundaryFrame,
        position: camera.position,
        target: boundaryTarget,
        focal: camera.focal,
      });
    }

    const recorded: CameraKey[] = [...normalized.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([f, worldPose]) => ({
        id: newId(),
        frame: f,
        ...subtractOffset(worldPose, trackOffset(p, camera, f)),
      }));

    const keys = [...kept, ...boundary, ...recorded].sort((a, b) => a.frame - b.frame);
    const track = camera.track?.mode === 'aim' ? null : camera.track;
    return {
      ...p,
      cameras: p.cameras.map((c) => (c.id === id ? { ...c, keys, track } : c)),
    };
  });
}

/** 新機位沿用目前的編輯視角。 */
export function addCamera(pose: Partial<CameraPose>) {
  const camera = makeCamera(get().project.cameras, pose);
  edit((p) => ({ ...p, cameras: [...p.cameras, camera] }));
  select({ kind: 'camera', id: camera.id });
}

/** 刪除機位；它的機位段由前一個機位接手，開場機位則由下一個接手。 */
export function removeCamera(id: string) {
  edit((p) => {
    if (p.cameras.length < 2) return p;
    const cameras = p.cameras.filter((c) => c.id !== id);
    const { shot } = p;
    const cuts = shot.cuts.filter((c) => c.cameraId !== id);
    const opening = shot.opening === id ? (cuts[0]?.cameraId ?? cameras[0].id) : shot.opening;
    return { ...p, cameras, shot: { ...shot, opening, cuts: tidyCuts(opening, cuts) } };
  });
  select(null);
}

/** 依時間排序，並去掉切到同一個機位的多餘切換。 */
function tidyCuts(opening: string, cuts: Cut[]) {
  const out: Cut[] = [];
  for (const cut of [...cuts].sort((a, b) => a.frame - b.frame)) {
    if (cut.cameraId !== (out.at(-1)?.cameraId ?? opening)) out.push(cut);
  }
  return out;
}

/** 從 frame 起改由 cameraId 上鏡，直到下一個切換。第 0 格代表更換開場機位。 */
export function cutTo(cameraId: string, frame = Math.round(get().frame)) {
  const live = get().playing ? `${LIVE}${playId}` : null;
  edit((p) => {
    const { shot } = p;
    if (frame >= shot.frames || onAirAt(shot, frame) === cameraId) return p;
    const others = shot.cuts.filter((c) => c.frame !== frame);
    const opening = frame <= 0 ? cameraId : shot.opening;
    const cuts = frame <= 0 ? others : [...others, { id: newId(), frame, cameraId }];
    return { ...p, shot: { ...shot, opening, cuts: tidyCuts(opening, cuts) } };
  }, live);
}

export const patchCut = (id: string, cameraId: string) =>
  edit((p) => ({ ...p, shot: { ...p.shot, cuts: tidyCuts(p.shot.opening, p.shot.cuts.map((c) => (c.id === id ? { ...c, cameraId } : c))) } }));

/** 移動切換點；不會越過相鄰的切換點。 */
export const moveCut = (id: string, to: number) =>
  edit((p) => {
    const { cuts, frames } = p.shot;
    const i = cuts.findIndex((c) => c.id === id);
    if (i < 0) return p;
    const min = (cuts[i - 1]?.frame ?? 0) + 1;
    const max = Math.min(cuts[i + 1]?.frame ?? Infinity, frames) - 1;
    const frame = Math.max(min, Math.min(max, Math.round(to)));
    if (frame === cuts[i].frame || max < min) return p;
    return { ...p, shot: { ...p.shot, cuts: cuts.map((c) => (c.id === id ? { ...c, frame } : c)) } };
  }, `cut:${id}`);

export const removeCut = (id: string) =>
  edit((p) => ({ ...p, shot: { ...p.shot, cuts: tidyCuts(p.shot.opening, p.shot.cuts.filter((c) => c.id !== id)) } }));

/** 運鏡預設套用的範圍：播放頭所在、由這個機位上鏡的那一段；沒有就用整個鏡頭段。 */
export function moveRange(project: Project, cameraId: string, frame: number) {
  const takes = takesOf(project.shot);
  const take = takes.length > 1 ? takes.find((t) => t.cameraId === cameraId && frame >= t.start && frame < t.end) : undefined;
  return take ?? { start: 0, end: project.shot.frames };
}

// ---- 動作段 ----

const patchMannequin = (id: string, change: (m: Mannequin) => Mannequin, mergeKey: string | null = null) =>
  edit((p) => ({ ...p, mannequins: p.mannequins.map((m) => (m.id === id ? change(m) : m)) }), mergeKey);

/** 在 frame 切出新的動作段，做到原本的下一段開始為止。回傳新動作段的 id。 */
export function addSegment(mannequinId: string, frame: number, patch: Partial<MotionSegment> = {}): string | null {
  const m = get().project.mannequins.find((o) => o.id === mannequinId);
  if (!m || m.motions.some((s) => s.start === frame)) return null;
  const { motionId, ending } = m.motions[segmentAt(m.motions, frame)];
  const segment = makeMotionSegment({ motionId, ending, start: frame, ...patch });
  patchMannequin(mannequinId, (o) => ({ ...o, motions: [...o.motions, segment].sort((a, b) => a.start - b.start) }));
  return segment.id;
}

export const patchSegment = (mannequinId: string, id: string, patch: Partial<Omit<MotionSegment, 'id' | 'start'>>) =>
  patchMannequin(
    mannequinId,
    (m) => ({ ...m, motions: m.motions.map((s) => (s.id === id ? { ...s, ...patch } : s)) }),
    `segment:${id}:${Object.keys(patch).join()}`,
  );

/** 移動動作段的開始；不會越過相鄰的動作段。 */
export const moveSegment = (mannequinId: string, id: string, to: number) =>
  patchMannequin(
    mannequinId,
    (m) => {
      const i = m.motions.findIndex((s) => s.id === id);
      const min = i > 0 ? m.motions[i - 1].start + 1 : 0;
      const max = (m.motions[i + 1]?.start ?? Infinity) - 1;
      if (i < 0 || max < min) return m;
      const start = Math.max(min, Math.min(max, Math.round(to)));
      return { ...m, motions: m.motions.map((s) => (s.id === id ? { ...s, start } : s)) };
    },
    `segment:${id}:start`,
  );

/** 刪除動作段；前一段延長補上，刪除第一段時由下一段往前補。 */
export const removeSegment = (mannequinId: string, id: string) =>
  patchMannequin(mannequinId, (m) => {
    if (m.motions.length < 2) return m;
    const first = m.motions[0];
    const motions = m.motions.filter((s) => s.id !== id);
    if (first.id === id) motions[0] = { ...motions[0], start: first.start };
    return { ...m, motions };
  });

// ---- 位移 ----

type Mover = 'mannequin' | 'prop';
function changeMoves(kind: Mover, id: string, change: (moves: Move[]) => Move[], mergeKey: string | null = null) {
  const field = FIELD[kind];
  edit(
    (p) => ({ ...p, [field]: (p[field] as (Mannequin | Prop)[]).map((o) => (o.id === id ? { ...o, moves: change(o.moves) } : o)) }),
    mergeKey,
  );
}

/** 新增一次位移；目的地的高度沿用物件原本的高度。回傳新位移的 id。 */
export function addMove(kind: Mover, id: string, start: number, to: Vec3): string | null {
  const object = (get().project[FIELD[kind]] as (Mannequin | Prop)[]).find((o) => o.id === id);
  if (!object) return null;
  const move = makeMove({ start, to: [to[0], object.position[1], to[2]], facing: kind === 'prop' ? 'fixed' : 'follow' });
  changeMoves(kind, id, (moves) => [...moves, move].sort((a, b) => a.start - b.start));
  return move.id;
}

export const patchMove = (kind: Mover, id: string, moveId: string, patch: Partial<Omit<Move, 'id'>>) =>
  changeMoves(
    kind,
    id,
    (moves) => moves.map((v) => (v.id === moveId ? { ...v, ...patch } : v)).sort((a, b) => a.start - b.start),
    `move:${moveId}:${Object.keys(patch).join()}`,
  );

export const removeMove = (kind: Mover, id: string, moveId: string) =>
  changeMoves(kind, id, (moves) => moves.filter((v) => v.id !== moveId));

/** 改變路線上的一點：via 為轉彎點的編號，null 為目的地。 */
export const patchRoutePoint = (kind: Mover, id: string, moveId: string, via: number | null, position: Vec3) =>
  changeMoves(
    kind,
    id,
    (moves) =>
      moves.map((v) =>
        v.id !== moveId ? v : via === null ? { ...v, to: position } : { ...v, via: v.via.map((p, i) => (i === via ? position : p)) },
      ),
    `route:${moveId}:${via}`,
  );

export const insertVia = (kind: Mover, id: string, moveId: string, index: number, position: Vec3) =>
  changeMoves(kind, id, (moves) =>
    moves.map((v) => (v.id === moveId && v.via.length < MAX_SPANS ? { ...v, via: v.via.toSpliced(index, 0, position) } : v)),
  );

export const removeVia = (kind: Mover, id: string, moveId: string, index: number) =>
  changeMoves(kind, id, (moves) => moves.map((v) => (v.id === moveId ? { ...v, via: v.via.toSpliced(index, 1) } : v)));

// ---- 出現時段與手持 ----

/** 時段依時間排序；重疊或相接的合併成一段。空清單視為整段都在。 */
export function tidySpans(presence: Presence): Presence {
  if (!presence?.length) return null;
  const out: { start: number; end: number }[] = [];
  for (const s of [...presence].filter((o) => o.end > o.start).sort((a, b) => a.start - b.start)) {
    const last = out.at(-1);
    if (last && s.start <= last.end) last.end = Math.max(last.end, s.end);
    else out.push({ ...s });
  }
  return out.length ? out : null;
}

export const setPresence = (kind: keyof Lists, id: string, presence: Presence) =>
  patchObject(kind, id, { presence } as Partial<Mannequin & Prop & Light>);

const changeHolds = (propId: string, change: (holds: Hold[]) => Hold[], mergeKey: string | null = null) =>
  edit((p) => ({ ...p, props: p.props.map((o) => (o.id === propId ? { ...o, holds: change(o.holds) } : o)) }), mergeKey);

export function addHold(propId: string, patch: Partial<Hold>): string {
  const hold = makeHold(patch);
  changeHolds(propId, (holds) => [...holds, hold].sort((a, b) => a.start - b.start));
  return hold.id;
}
export const patchHold = (propId: string, id: string, patch: Partial<Omit<Hold, 'id'>>) =>
  changeHolds(
    propId,
    (holds) => holds.map((h) => (h.id === id ? { ...h, ...patch } : h)).sort((a, b) => a.start - b.start),
    `hold:${id}:${Object.keys(patch).join()}`,
  );
export const removeHold = (propId: string, id: string) => changeHolds(propId, (holds) => holds.filter((h) => h.id !== id));
