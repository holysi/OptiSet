import { TIMELINE_FPS, type Project } from '../project/types';
import { takesOf } from '../shot/camera';
import type { OutputTake } from '../studio/studio';

export interface OutputPreset {
  id: 'h3' | 'wan' | 'custom';
  label: string;
  fps: number;
  /** 合法格數為 step × k + offset。 */
  step: number;
  offset: number;
  maxFrames: number;
  /** 在切換點分檔後，單獨生成時至少要有的格數。 */
  minFrames: number;
  /** 同一段連續畫面分檔時，相鄰兩檔重疊的格數。 */
  overlap: number;
  /** 橫式的寬與高；直式對調。 */
  size: [number, number];
}

export const PRESETS: Record<OutputPreset['id'], OutputPreset> = {
  h3: { id: 'h3', label: 'MiniMax H3', fps: 24, step: 17, offset: 5, maxFrames: 243, minFrames: 124, overlap: 22, size: [1344, 768] },
  wan: { id: 'wan', label: 'Wan 2.2 Fun Control', fps: 16, step: 4, offset: 1, maxFrames: 81, minFrames: 81, overlap: 5, size: [832, 480] },
  custom: { id: 'custom', label: '自訂', fps: 24, step: 1, offset: 0, maxFrames: Infinity, minFrames: 1, overlap: 0, size: [1920, 1080] },
};

export interface OutputSettings {
  preset: OutputPreset['id'];
  /** cut：依切換剪成一支；each：每個機位各拍完整個範圍。 */
  content: 'cut' | 'each';
  splitAtCuts: boolean;
  /** 輸出時間軸的這個範圍，兩端都包含；結束為 null 代表到鏡頭段結尾。 */
  startFrame: number;
  endFrame: number | null;
  /** 每檔最多幾格；null 代表用該工具的上限。 */
  maxFrames: number | null;
  /** 自訂時使用。 */
  custom: { fps: number; size: [number, number] };
}

export interface OutputPart {
  /** 接在鏡頭段名稱後面的檔名；只有一檔時為空字串。 */
  name: string;
  /** 每個輸出格在時間軸的位置（格，可為小數），以及屬於 takes 的第幾段。 */
  frames: { time: number; take: number }[];
  /** 開頭與前一檔相同的格數。 */
  overlap: number;
  /** 結尾為了湊足格數而多拍、剪接時應裁掉的格數。 */
  extra: number;
}

export interface OutputPlan {
  fps: number;
  width: number;
  height: number;
  /** 每一段連續畫面的機位與格。 */
  takes: OutputTake[];
  parts: OutputPart[];
  notes: string[];
}

const LONG_EDGE = 1920;
const SHORT_EDGE = 1080;

/** H.264 需要偶數邊長；最高 1080p。 */
export function clampSize([w, h]: [number, number]): [number, number] {
  const scale = Math.min(1, LONG_EDGE / Math.max(w, h), SHORT_EDGE / Math.min(w, h));
  const fit = (v: number) => Math.max(64, Math.round((v * scale) / 2) * 2);
  return [fit(w), fit(h)];
}

/** 不小於 n 的合法格數。 */
const legalUp = ({ step, offset }: OutputPreset, n: number) => Math.max(offset, Math.ceil((n - offset) / step) * step + offset, 1);
const legalDown = ({ step, offset }: OutputPreset, n: number) => Math.max(offset, Math.floor((n - offset) / step) * step + offset, 1);

export const safePart = (name: string) => name.replace(/[\\/:*?"<>|]/g, '_');

/** 每檔可設定的格數上限範圍；自訂時沒有上限。 */
export function fileLimit(preset: OutputPreset, wanted: number | null) {
  if (wanted === null) return preset.maxFrames;
  // 至少要比重疊的格數多，否則永遠接不完
  return Math.min(preset.maxFrames, Math.max(legalDown(preset, wanted), legalUp(preset, preset.overlap * 2 + 1)));
}

export function planOutput(project: Project, settings: OutputSettings): OutputPlan {
  const preset = PRESETS[settings.preset];
  const custom = settings.preset === 'custom';
  const fps = custom ? settings.custom.fps : preset.fps;
  const portrait = project.shot.orientation === 'portrait';
  const wanted = clampSize(custom ? settings.custom.size : preset.size);
  const [width, height] = portrait ? [Math.min(...wanted), Math.max(...wanted)] : wanted;
  const notes: string[] = [];

  const last = project.shot.frames - 1;
  const start = Math.min(Math.max(0, settings.startFrame), last);
  const end = Math.min(Math.max(start, settings.endFrame ?? last), last) + 1;
  const count = Math.max(1, Math.round(((end - start) / TIMELINE_FPS) * fps));
  const timeAt = (i: number) => start + (i * TIMELINE_FPS) / fps;

  // 分成連續畫面：每一條內部不跨檔剪接，必要時才依上限再切
  const shots = settings.content === 'each'
    ? project.cameras.map((c) => ({ start: 0, end: Infinity, cameraId: c.id }))
    : takesOf(project.shot);
  const takes: OutputTake[] = [];
  let lanes: { take: number; indices: number[] }[][] = [];
  for (const shot of shots) {
    const indices = Array.from({ length: count }, (_, i) => i).filter((i) => timeAt(i) >= shot.start && timeAt(i) < shot.end);
    if (indices.length === 0) continue;
    takes.push({ cameraId: shot.cameraId, frames: [] });
    lanes.push([{ take: takes.length - 1, indices }]);
  }
  const separate = settings.content === 'each' || settings.splitAtCuts;
  if (!separate) lanes = [lanes.flat()];

  const max = fileLimit(preset, settings.maxFrames);
  // 沒有剪開的單一畫面沿用原本的長度；剪開的短片段延長到能穩定生成的長度
  const min = settings.content === 'cut' && lanes.length > 1 ? Math.min(preset.minFrames, max) : 1;
  // 機位可以同名或沒有名稱，檔名仍不可重複，否則會互相覆蓋
  const labels = project.cameras.map((c) => safePart(c.name).trim());
  const nameOf = (id: string) => {
    const i = project.cameras.findIndex((c) => c.id === id);
    const twin = labels.some((o, k) => k !== i && o.toLowerCase() === labels[i].toLowerCase());
    return !labels[i] || twin ? `${labels[i] || '機位'}（${i + 1}）` : labels[i];
  };
  const parts: OutputPart[] = [];
  let [padded, continued] = [0, 0];
  lanes.forEach((lane, k) => {
    const list = lane.flatMap(({ take, indices }) => indices.map((i) => ({ time: timeAt(i), take })));
    const needed = list.length;
    const total = needed > max ? needed : Math.min(legalUp(preset, Math.max(needed, min)), max);
    const from = lane[0].indices[0];
    for (let i = needed; i < total; i++) list.push({ time: timeAt(from + i), take: list[needed - 1].take });
    for (const { time, take } of list) takes[take].frames.push(time);
    if (total > needed) padded++;

    const camera = nameOf(takes[lane[0].take].cameraId);
    const base = settings.content === 'each' && project.cameras.length > 1
      ? camera
      : lanes.length > 1 ? `段${String(k + 1).padStart(2, '0')}_${camera}` : '';
    const files = total <= max ? 1 : Math.ceil((total - preset.overlap) / (max - preset.overlap));
    if (files > 1) continued += files;
    let covered = 0;
    for (let f = 0; f < files; f++) {
      // 最後一檔把起點往前拉，補滿格數而不停格
      const at = f === files - 1 ? Math.max(0, total - max) : f * (max - preset.overlap);
      const frames = list.slice(at, at + max);
      const number = files > 1 ? String(f + 1).padStart(2, '0') : '';
      parts.push({ name: [base, number].filter(Boolean).join('_'), frames, overlap: covered - at, extra: Math.max(0, at + frames.length - needed) });
      covered = at + frames.length;
    }
  });

  const label = custom ? '自訂' : preset.label;
  if (parts.length === 1 && padded) notes.push(`${label} 只接受特定格數，已從 ${count} 格調整為 ${parts[0].frames.length} 格。`);
  if (parts.length > 1) notes.push(`共 ${parts.length} 個檔案，連同接合清單打包成 ZIP。`);
  if (continued && preset.overlap) {
    notes.push(`連續畫面超過每檔 ${max} 格，已分檔並重疊 ${preset.overlap} 格以上。請依檔號順序生成，並用前一檔的結尾接續下一檔。`);
  }
  if (parts.length > 1 && padded) notes.push(`有 ${padded} 段不足可生成的格數，已由同一機位多拍一些；要裁掉的格數寫在接合清單。`);
  return { fps, width, height, takes, parts, notes };
}
