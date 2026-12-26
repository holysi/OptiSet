import { zipSync, type Zippable } from 'fflate';
import {
  BufferTarget,
  CanvasSource,
  Mp4OutputFormat,
  Output,
  QUALITY_VERY_HIGH,
  canEncodeVideo,
} from 'mediabunny';
import { TIMELINE_FPS, type Project } from '../project/types';
import type { Studio } from '../studio/studio';
import { passLabel, type Pass } from './passes';
import { continued } from '../shot/travel';
import { safePart, type OutputPlan } from './plan';

export type VideoFormat = 'mp4' | 'png';

export interface OutputFile {
  name: string;
  blob: Blob;
}

const safe = (name: string) => name.replace(/[\\/:*?"<>|]/g, '_').trim() || '鏡頭段';

export function download({ name, blob }: OutputFile) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export const canExportMp4 = (width: number, height: number) =>
  typeof VideoEncoder === 'undefined'
    ? Promise.resolve(false)
    : canEncodeVideo('avc', { width, height, quality: QUALITY_VERY_HIGH });

const makeCanvas = (width: number, height: number) =>
  new OffscreenCanvas(width, height).getContext('2d', { alpha: false, willReadFrequently: false })!;

export async function exportImage(
  studio: Studio,
  project: Project,
  options: { pass: Pass; cameraId: string; frame: number; size: [number, number]; type: 'png' | 'jpg' },
): Promise<OutputFile> {
  const [width, height] = options.size;
  const ctx = makeCanvas(width, height);
  try {
    await studio.beginOutput(project, [{ cameraId: options.cameraId, frames: [options.frame] }], width / height);
    await studio.renderPass(project, options.pass, 0, options.frame, ctx);
  } finally {
    studio.endOutput();
  }
  const blob = await ctx.canvas.convertToBlob(
    options.type === 'png' ? { type: 'image/png' } : { type: 'image/jpeg', quality: 0.95 },
  );
  const frame = String(Math.round(options.frame)).padStart(4, '0');
  return { name: `${safe(project.shot.name)}_${passLabel(options.pass)}_${frame}.${options.type}`, blob };
}

/** 讓介面有機會更新進度與回應取消。不用 setTimeout，因為分頁在背景時會被瀏覽器限速。 */
function nextTask() {
  return new Promise<void>((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      resolve();
    };
    port2.postMessage(null);
  });
}

interface Writer {
  add(index: number): Promise<void>;
  finish(): Promise<Zippable>;
  cancel(): Promise<void>;
}

/** 逐格編碼；時間戳由格數決定，與算圖快慢無關。 */
async function mp4Writer(canvas: OffscreenCanvas, fps: number, name: string): Promise<Writer> {
  const target = new BufferTarget();
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target });
  const source = new CanvasSource(canvas, { codec: 'avc', quality: QUALITY_VERY_HIGH, keyFrameInterval: 1 });
  output.addVideoTrack(source, { frameRate: fps });
  await output.start();
  return {
    add: (i) => source.add(i / fps, 1 / fps),
    async finish() {
      await output.finalize();
      return { [`${name}.mp4`]: new Uint8Array(target.buffer!) };
    },
    cancel: () => output.cancel(),
  };
}

function pngWriter(canvas: OffscreenCanvas, name: string): Writer {
  const files: Zippable = {};
  return {
    async add(i) {
      const blob = await canvas.convertToBlob({ type: 'image/png' });
      files[`${name}/${String(i).padStart(4, '0')}.png`] = new Uint8Array(await blob.arrayBuffer());
    },
    finish: async () => files,
    cancel: async () => {},
  };
}

/** 每個檔案在時間軸的位置，以及接合時要略過與裁掉的格數。 */
function joinList(plan: OutputPlan, project: Project) {
  const rows = plan.parts.map((part) => {
    const [first, last] = [part.frames[0], part.frames[part.frames.length - 1]];
    const cameras = [...new Set(part.frames.map((f) => plan.takes[f.take].cameraId))]
      .map((id) => project.cameras.find((c) => c.id === id)!.name);
    const seconds = (t: number) => (t / TIMELINE_FPS).toFixed(3);
    return [part.name, cameras.join('＋'), seconds(first.time), seconds(last.time), part.frames.length, part.overlap, part.extra];
  });
  // 名稱可能來自別人的專案檔；避免試算表把它當成公式執行。有些地區以分號分欄，所以分號也要換掉
  const plain = (v: string) => v.replace(/\p{Cc}/gu, ' ').replace(/;/g, '；').replace(/^(?=\s*[=+\-@＝＋－＠])/u, "'");
  const quote = (v: string | number) => `"${(typeof v === 'number' ? String(v) : plain(v)).replace(/"/g, '""')}"`;
  const header = ['檔案', '機位', '開始秒數', '結束秒數', '格數', '開頭與前一檔重疊的格數', '結尾可裁掉的格數'];
  return new TextEncoder().encode(`\uFEFF${[header, ...rows].map((row) => row.map(quote).join(',')).join('\r\n')}\r\n`);
}

export async function exportShot(
  studio: Studio,
  source: Project,
  options: {
    passes: Pass[];
    plan: OutputPlan;
    format: VideoFormat;
    signal: AbortSignal;
    onProgress(done: number, total: number): void;
  },
): Promise<OutputFile> {
  const { passes, plan, format, signal, onProgress } = options;
  const project = continued(source);
  const { width, height, fps, takes, parts } = plan;
  if (format === 'mp4' && !(await canExportMp4(width, height))) {
    throw new Error('這個瀏覽器無法編碼 H.264 影片，請改選 PNG 序列。');
  }
  const base = `${safe(project.shot.name)}`;
  const total = parts.reduce((n, p) => n + p.frames.length, 0);
  let writers: Writer[] = [];
  let done = 0;
  try {
    const files: Zippable = {};
    const canvases = passes.map((pass) => ({ pass, ctx: makeCanvas(width, height) }));
    await studio.beginOutput(project, takes, width / height);
    for (const part of parts) {
      const jobs = [];
      writers = [];
      for (const { pass, ctx } of canvases) {
        const name = [base, safePart(part.name), passLabel(pass)].filter(Boolean).join('_');
        const writer = format === 'mp4' ? await mp4Writer(ctx.canvas, fps, name) : pngWriter(ctx.canvas, name);
        writers.push(writer);
        jobs.push({ pass, ctx, writer });
      }
      for (let i = 0; i < part.frames.length; i++) {
        const { time, take } = part.frames[i];
        for (const { pass, ctx, writer } of jobs) {
          signal.throwIfAborted();
          await studio.renderPass(project, pass, take, time, ctx);
          await writer.add(i);
        }
        onProgress(++done, total);
        await nextTask();
      }
      signal.throwIfAborted();
      Object.assign(files, ...(await Promise.all(writers.map((w) => w.finish()))));
      writers = [];
    }
    if (parts.length > 1) files[`${base}_接合清單.csv`] = joinList(plan, project);
    const names = Object.keys(files);
    if (names.length === 1 && format === 'mp4') {
      return { name: names[0], blob: new Blob([files[names[0]] as Uint8Array<ArrayBuffer>], { type: 'video/mp4' }) };
    }
    const suffix = passes.length === 1 ? passLabel(passes[0]) : '控制素材';
    // 影片與 PNG 都已壓縮過，直接存放即可
    const zip = zipSync(files, { level: 0 });
    return { name: `${base}_${suffix}.zip`, blob: new Blob([zip as Uint8Array<ArrayBuffer>], { type: 'application/zip' }) };
  } catch (e) {
    await Promise.allSettled(writers.map((w) => w.cancel()));
    throw e;
  } finally {
    studio.endOutput();
  }
}
