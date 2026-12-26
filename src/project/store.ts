import { create } from 'zustand';
import { makeProject, newId, nextName } from './defaults';
import { cameraAt } from '../shot/camera';
import type { CameraPose, Light, Mannequin, Project, Prop, Selection } from './types';

const HISTORY_LIMIT = 100;
/** 同一個來源在這段時間內的連續變更，合併成一個復原步驟。 */
const MERGE_MS = 600;

interface State {
  project: Project;
  past: Project[];
  future: Project[];
  savedProject: Project;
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
  selection: { kind: 'mannequin', id: initial.mannequins[0].id },
  frame: 0,
  playing: false,
}));

const { getState: get, setState: set } = useStore;

let lastKey: string | null = null;
let lastAt = 0;
/** 拖曳進行中：'open' 表示尚無變更，'used' 表示已建立這次拖曳的復原步驟。 */
let drag: 'open' | 'used' | null = null;

/** 所有專案變更的唯一入口。帶 mergeKey 的連續變更（拖曳、滑桿）只算一個復原步驟。 */
export function edit(change: (p: Project) => Project, mergeKey: string | null = null) {
  const { project, past } = get();
  const next = change(project);
  if (next === project) return;
  const now = performance.now();
  const merge = drag === 'used' || (drag === null && mergeKey !== null && mergeKey === lastKey && now - lastAt < MERGE_MS);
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
  if (!s || s.kind === 'camera') return s;
  const list = { mannequin: p.mannequins, prop: p.props, light: p.lights }[s.kind];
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
  set({ project, past: [], future: [], savedProject: project, selection: null, frame: 0, playing: false });
}

export const markSaved = (project: Project) => set({ savedProject: project });
export const isDirty = () => get().project !== get().savedProject;
export const select = (selection: Selection | null) => set({ selection });
export const setFrame = (frame: number) => set({ frame });
export const setPlaying = (playing: boolean) => set({ playing });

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
      ? { lights: p.lights.map((l) => (l.aimAt === id ? { ...l, aimAt: null } : l)) }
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
    ...patch,
  });
}

export const patchCamera = (patch: Partial<Project['camera']>) =>
  edit((p) => ({ ...p, camera: { ...p.camera, ...patch } }), `camera:${Object.keys(patch).join()}`);
export const patchShot = (patch: Partial<Project['shot']>) =>
  edit((p) => ({ ...p, shot: { ...p.shot, ...patch } }), `shot:${Object.keys(patch).join()}`);

/** 沒有關鍵影格時改變固定鏡位；有關鍵影格時，寫入播放頭所在的關鍵影格。 */
export function patchCameraPose(patch: Partial<CameraPose>) {
  const frame = Math.round(get().frame);
  edit((p) => {
    const { camera } = p;
    if (camera.keys.length === 0) return { ...p, camera: { ...camera, ...patch } };
    const { position, target, focal } = cameraAt(camera, frame);
    const existing = camera.keys.find((k) => k.frame === frame);
    const key = { id: existing?.id ?? newId(), frame, position, target, focal, ...patch };
    const keys = [...camera.keys.filter((k) => k !== existing), key].sort((a, b) => a.frame - b.frame);
    return { ...p, camera: { ...camera, keys } };
  }, `pose:${frame}:${Object.keys(patch).join()}`);
}
