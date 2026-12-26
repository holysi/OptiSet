import { TIMELINE_FPS, type Project } from '../project/types';

export interface OutputPreset {
  id: 'h3' | 'wan' | 'custom';
  label: string;
  fps: number;
  /** 合法格數為 step × k + offset。 */
  step: number;
  offset: number;
  maxFrames: number;
  /** 橫式的寬與高；直式對調。 */
  size: [number, number];
}

export const PRESETS: Record<OutputPreset['id'], OutputPreset> = {
  h3: { id: 'h3', label: 'MiniMax H3', fps: 24, step: 17, offset: 5, maxFrames: 243, size: [1344, 768] },
  wan: { id: 'wan', label: 'Wan 2.2 Fun Control', fps: 16, step: 4, offset: 1, maxFrames: 81, size: [832, 480] },
  custom: { id: 'custom', label: '自訂', fps: 24, step: 1, offset: 0, maxFrames: 10 * 60, size: [1920, 1080] },
};

export interface OutputSettings {
  preset: OutputPreset['id'];
  /** 從鏡頭段的第幾格開始輸出。 */
  startFrame: number;
  /** 自訂時使用；null 代表輸出到鏡頭段結尾。 */
  custom: { fps: number; frames: number | null; size: [number, number] };
}

export interface OutputPlan {
  fps: number;
  width: number;
  height: number;
  /** 每個輸出格對應的時間軸格數（可為小數）。 */
  frames: number[];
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

export function planOutput(project: Project, settings: OutputSettings): OutputPlan {
  const preset = PRESETS[settings.preset];
  const custom = settings.preset === 'custom';
  const fps = custom ? settings.custom.fps : preset.fps;
  const portrait = project.camera.orientation === 'portrait';
  const wanted = clampSize(custom ? settings.custom.size : preset.size);
  const [width, height] = portrait ? [Math.min(...wanted), Math.max(...wanted)] : wanted;
  const notes: string[] = [];

  const start = Math.min(Math.max(0, settings.startFrame), project.shot.frames - 1);
  const available = Math.max(1, Math.round(((project.shot.frames - start) / TIMELINE_FPS) * fps));
  let count: number;
  if (custom) {
    count = Math.min(settings.custom.frames ?? available, preset.maxFrames);
    if (count > available) notes.push(`超出鏡頭段的 ${count - available} 格，會延續動作並停在最後的鏡位。`);
  } else {
    const { step, offset, maxFrames } = preset;
    count = Math.min(Math.ceil((Math.min(available, maxFrames) - offset) / step) * step + offset, maxFrames);
    count = Math.max(count, offset);
    if (available > maxFrames) {
      const end = Math.min(project.shot.frames - 1, Math.floor(start + ((count - 1) * TIMELINE_FPS) / fps));
      notes.push(`鏡頭段超過 ${preset.label} 的上限（${maxFrames} 格），只輸出時間軸第 ${start} 到 ${end} 格。可調整起始格選擇範圍。`);
    } else if (count !== available) {
      notes.push(`${preset.label} 只接受特定格數，已從 ${available} 格調整為 ${count} 格。`);
    }
  }
  const frames = Array.from({ length: count }, (_, i) => start + (i * TIMELINE_FPS) / fps);
  return { fps, width, height, frames, notes };
}

