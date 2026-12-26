import { makeLight, makeMannequin, makeProject, makeProp } from './defaults';
import { MAX_FRAMES, MAX_LIGHTS, MAX_MANNEQUINS, PROJECT_VERSION, type Project } from './types';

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
  check(raw, makeProject(), '專案');
  const p = raw as unknown as Project;
  oneOf(p.set, ['white', 'gray', 'black', 'green'], '棚景');
  oneOf(p.camera.orientation, ['landscape', 'portrait'], '畫面方向');
  p.mannequins.forEach((m, i) => {
    check(m, makeMannequin([]), `假人[${i}]`);
    oneOf(m.body, ['male', 'female'], `假人[${i}].body`);
    oneOf(m.build, ['slim', 'regular', 'broad'], `假人[${i}].build`);
    oneOf(m.motion.ending, ['loop', 'hold'], `假人[${i}].motion.ending`);
    color(m.roleColor, `假人[${i}].roleColor`);
    positive(m.height, `假人[${i}].height`);
  });
  p.props.forEach((o, i) => {
    check(o, makeProp('box', []), `道具[${i}]`);
    oneOf(o.kind, ['box', 'cylinder', 'sphere'], `道具[${i}].kind`);
    color(o.color, `道具[${i}].color`);
    o.size.forEach((v) => positive(v, `道具[${i}].size`));
  });
  p.lights.forEach((l, i) => {
    check(l, makeLight('spot', []), `燈具[${i}]`);
    oneOf(l.kind, ['spot', 'softbox', 'ambient'], `燈具[${i}].kind`);
    oneOf(l.colorMode, ['kelvin', 'rgb'], `燈具[${i}].colorMode`);
    color(l.rgb, `燈具[${i}].rgb`);
    positive(l.width, `燈具[${i}].width`);
    positive(l.height, `燈具[${i}].height`);
  });
  p.camera.keys.forEach((k, i) =>
    check(k, { id: '', frame: 0, position: [0, 0, 0], target: [0, 0, 0], focal: 0 }, `關鍵影格[${i}]`),
  );
  p.importedMotions.forEach((m, i) =>
    check(
      m,
      { id: '', name: '', fileName: '', data: { fps: 0, frames: 0, joints: ['', '', '', ''], rotations: '', hips: '' } },
      `匯入動作[${i}]`,
    ),
  );
  if (p.mannequins.length > MAX_MANNEQUINS || p.lights.length > MAX_LIGHTS) {
    throw new ProjectFileError(`專案檔超過上限：最多 ${MAX_MANNEQUINS} 個假人與 ${MAX_LIGHTS} 盞燈。`);
  }
  if (!Number.isInteger(p.shot.frames) || p.shot.frames < 1 || p.shot.frames > MAX_FRAMES) {
    throw new ProjectFileError(`專案檔損壞：鏡頭段長度必須是 1 到 ${MAX_FRAMES} 格。`);
  }
  return p;
}

export const serializeProject = (project: Project) => JSON.stringify(project, null, 2);
