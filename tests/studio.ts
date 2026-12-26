import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { expect, test as base, type Dialog, type Page } from '@playwright/test';
import { unzipSync } from 'fflate';
import type { Camera, CameraKey, Light, Mannequin, MotionSegment, Project, Prop, Shot } from '../src/project/types';

/** 所有測試的唯一接縫：真正的瀏覽器，操作介面，檢查下載的檔案。 */
export const test = base.extend<{ studio: Studio }>({
  studio: async ({ page }, use, info) => {
    const studio = new Studio(page, info.outputPath());
    await studio.visit();
    await use(studio);
    expect(studio.errors, 'Console 不應出現錯誤').toEqual([]);
  },
});
export { expect };

export type Rgb = [number, number, number];

export class Picture {
  constructor(readonly width: number, readonly height: number, readonly data: Uint8Array) {}

  at(x: number, y: number): Rgb {
    const i = (Math.round(y) * this.width + Math.round(x)) * 3;
    return [this.data[i], this.data[i + 1], this.data[i + 2]];
  }
  /** 區域平均亮度（0–255）；座標為畫面比例。 */
  luma(x0 = 0, y0 = 0, x1 = 1, y1 = 1) {
    let [sum, n] = [0, 0];
    for (let y = Math.floor(y0 * this.height); y < Math.floor(y1 * this.height); y++) {
      for (let x = Math.floor(x0 * this.width); x < Math.floor(x1 * this.width); x++) {
        const [r, g, b] = this.at(x, y);
        sum += 0.2126 * r + 0.7152 * g + 0.0722 * b;
        n++;
      }
    }
    return sum / n;
  }
  /** 每種顏色的像素數。 */
  colors() {
    const count = new Map<string, number>();
    for (let i = 0; i < this.data.length; i += 3) {
      const key = `#${[0, 1, 2].map((c) => this.data[i + c].toString(16).padStart(2, '0')).join('')}`;
      count.set(key, (count.get(key) ?? 0) + 1);
    }
    return count;
  }
  /** 符合條件的像素範圍。 */
  bounds(match: (rgb: Rgb) => boolean) {
    let [x0, y0, x1, y1, n] = [Infinity, Infinity, -1, -1, 0];
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) {
        if (!match(this.at(x, y))) continue;
        [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
        n++;
      }
    }
    return { x0, y0, x1, y1, n, width: x1 - x0 + 1, height: y1 - y0 + 1, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 };
  }
  /** 與另一張圖的平均差異（0–255）。 */
  difference(other: Picture) {
    let sum = 0;
    for (let i = 0; i < this.data.length; i++) sum += Math.abs(this.data[i] - other.data[i]);
    return sum / this.data.length;
  }
}

const probe = (file: string, args: string[]) =>
  JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-of', 'json', ...args, file], { encoding: 'utf8' }));

export function decode(file: string): Picture[] {
  const { width, height } = probe(file, ['-select_streams', 'v:0', '-show_entries', 'stream=width,height']).streams[0];
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-fps_mode', 'passthrough', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], {
    maxBuffer: 4e9,
  });
  const size = width * height * 3;
  return Array.from({ length: raw.length / size }, (_, i) => new Picture(width, height, raw.subarray(i * size, (i + 1) * size)));
}

export function videoInfo(file: string) {
  const { streams, frames } = probe(file, [
    '-count_frames', '-show_entries',
    'stream=codec_name,width,height,r_frame_rate,nb_read_frames,pix_fmt:frame=pts_time',
  ]);
  const [n, d] = streams[0].r_frame_rate.split('/').map(Number);
  return {
    codec: streams[0].codec_name as string,
    width: streams[0].width as number,
    height: streams[0].height as number,
    fps: n / d,
    frames: Number(streams[0].nb_read_frames),
    times: frames.map((f: { pts_time: string }) => Number(f.pts_time)) as number[],
  };
}

export interface OutputOptions {
  passes: ('打光' | '角色色塊' | '深度' | '骨架')[];
  kind?: '整個鏡頭段' | '單張圖片';
  preset?: 'MiniMax H3' | 'Wan 2.2 Fun Control' | '自訂';
  format?: string;
  size?: [number, number];
  fps?: number;
  /** 輸出的格數；換算成結束格。 */
  frames?: number;
  startFrame?: number;
  endFrame?: number;
  content?: '依切換剪接' | '每個機位各一份';
  splitAtCuts?: boolean;
  maxFrames?: number;
}

export class Studio {
  readonly errors: string[] = [];
  readonly right;
  private opened = 0;
  constructor(readonly page: Page, private readonly dir: string) {
    this.right = page.getByRole('complementary', { name: '參數' });
    page.on('console', (m) => m.type() === 'error' && this.errors.push(m.text()));
    page.on('pageerror', (e) => this.errors.push(e.message));
  }

  async visit(query = '') {
    await this.page.goto(`/${query}`);
    await expect(this.page.getByText('正在準備攝影棚…')).toBeHidden({ timeout: 45_000 });
  }

  button(name: string, exact = true) {
    return this.page.getByRole('button', { name, exact });
  }
  field(label: string) {
    return this.right.getByLabel(label, { exact: true });
  }
  item(name: string) {
    return this.page.getByRole('navigation', { name: '棚內物件' }).getByRole('button', { name, exact: true });
  }

  async download(action: () => Promise<unknown>, timeout = 80_000) {
    const [d] = await Promise.all([this.page.waitForEvent('download', { timeout }), action()]);
    const file = path.join(this.dir, d.suggestedFilename());
    await d.saveAs(file);
    return file;
  }

  async save(): Promise<Project> {
    return JSON.parse(fs.readFileSync(await this.saveFile(), 'utf8'));
  }
  saveFile() {
    return this.download(() => this.button('存檔').click());
  }

  async openFile(file: string) {
    await this.page.getByLabel('開啟專案檔').setInputFiles(file);
  }
  async openText(name: string, text: string) {
    await this.page.getByLabel('開啟專案檔').setInputFiles({ name, mimeType: 'application/json', buffer: Buffer.from(text) });
  }
  async open(project: Project) {
    // 每次開啟用不同名稱，才能確認新的專案已經載入
    const name = this.opened++ ? `${project.shot.name} ${this.opened}` : project.shot.name;
    const discard = (d: Dialog) => void d.accept();
    this.page.on('dialog', discard);
    await this.openText('test.optiset.json', JSON.stringify({ ...project, shot: { ...project.shot, name } }));
    await expect(this.page.getByLabel('鏡頭段名稱')).toHaveValue(name);
    this.page.off('dialog', discard);
  }

  async setOutput(o: OutputOptions) {
    const dialog = this.page.getByRole('dialog', { name: '輸出控制素材' });
    if (!(await dialog.isVisible())) await this.button('輸出').click();
    await dialog.getByRole('tab', { name: o.kind ?? '整個鏡頭段' }).click();
    for (const p of o.passes) await dialog.getByLabel(p, { exact: true }).check();
    if ((o.kind ?? '整個鏡頭段') === '整個鏡頭段') {
      for (const p of ['打光', '角色色塊', '深度', '骨架'] as const) {
        if (!o.passes.includes(p)) await dialog.getByLabel(p, { exact: true }).uncheck();
      }
    }
    await dialog.getByLabel('用於').selectOption(o.preset ?? '自訂');
    if (o.size) {
      await dialog.getByLabel(/^寬度/).fill(String(o.size[0]));
      await dialog.getByLabel(/^高度/).fill(String(o.size[1]));
    }
    if (o.fps) await dialog.getByLabel(/^幀率/).fill(String(o.fps));
    // 找不到欄位時直接失敗，不可略過
    const need = async (label: string) => {
      const field = dialog.getByLabel(label, { exact: true });
      await expect(field, `輸出視窗沒有「${label}」`).toBeVisible();
      return field;
    };
    if (o.content) await (await need('內容')).selectOption({ label: o.content });
    if (o.splitAtCuts !== undefined) await (await need('切換點分檔')).setChecked(o.splitAtCuts);
    if (o.maxFrames !== undefined) await (await need('每檔上限')).selectOption(String(o.maxFrames));
    // 視窗會記住上次的範圍，沒指定時還原成整個鏡頭段
    const ranged = await dialog.getByLabel('結束格', { exact: true }).isVisible();
    if (ranged || o.startFrame !== undefined) await (await need('起始格')).fill(String(o.startFrame ?? 0));
    if (ranged || o.frames !== undefined || o.endFrame !== undefined) {
      const field = await need('結束格');
      const max = Number(await field.getAttribute('max'));
      let end = o.endFrame ?? max;
      if (o.frames !== undefined) {
        const fps = o.fps ?? 24;
        const count = Math.round((o.frames * 24) / fps);
        expect(Math.round((count / 24) * fps), `${fps} fps 湊不出 ${o.frames} 格`).toBe(o.frames);
        end = (o.startFrame ?? 0) + count - 1;
      }
      expect(end, '結束格超出鏡頭段').toBeLessThanOrEqual(max);
      await field.fill(String(end));
    }
    if (o.format) await dialog.getByLabel('格式').selectOption(o.format);
    return dialog;
  }

  async output(o: OutputOptions) {
    const dialog = await this.setOutput(o);
    const file = await this.download(() => dialog.getByRole('button', { name: /^輸出(影片|圖片)$/ }).click());
    await dialog.getByRole('button', { name: '關閉' }).click();
    return file;
  }

  /** 輸出目前格的 PNG 並解碼。 */
  async picture(pass: OutputOptions['passes'][number], size: [number, number] = [640, 360]) {
    return decode(await this.output({ passes: [pass], kind: '單張圖片', size, format: 'PNG' }))[0];
  }

  async goTo(frame: number) {
    await this.page.getByLabel('目前格').fill(String(frame));
  }
}

export function unzip(file: string, dir: string) {
  const entries = unzipSync(fs.readFileSync(file));
  return Object.keys(entries).sort().map((name) => {
    const out = path.join(dir, 'unzipped', name);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, entries[name]);
    return { name, file: out };
  });
}

// ---- 固定的專案內容 ----

/** 只有一段的動作。 */
export const motion = (motionId: string, patch: Partial<MotionSegment> = {}): MotionSegment[] => [
  { id: 's0', motionId, start: 0, offset: 0, ending: 'loop', blend: 0.3, ...patch },
];
export const mannequin = (id: string, patch: Partial<Mannequin> = {}): Mannequin => ({
  id,
  name: id,
  body: 'female',
  build: 'regular',
  height: 1.7,
  roleColor: '#e02020',
  position: [0, 0, 0],
  heading: 0,
  motions: motion('idle-a'),
  moves: [],
  presence: null,
  ...patch,
});
export const prop = (id: string, patch: Partial<Prop> = {}): Prop => ({
  id, name: id, kind: 'box', position: [0, 0.5, 0], rotation: [0, 0, 0], size: [1, 1, 1], color: '#b8b2a7', moves: [], holds: [], presence: null, ...patch,
});
export const light = (id: string, patch: Partial<Light> = {}): Light => ({
  id, name: id, kind: 'spot', enabled: true, lumens: 6000, colorMode: 'kelvin', kelvin: 5600, rgb: '#ffffff',
  position: [-2, 3, 2.5], target: [0, 0.8, 0], aimAt: null, beamAngle: 70, softness: 0.3, width: 1, height: 1, presence: null, ...patch,
});
export const key = (frame: number, patch: Partial<CameraKey> = {}): CameraKey => ({
  id: `k${frame}`, frame, position: [0, 1.2, 5.6], target: [0, 0.9, 0], focal: 40, ...patch,
});

export const camera = (id: string, patch: Partial<Camera> = {}): Camera => ({
  id, name: id, position: [0, 1.2, 5.6], target: [0, 0.9, 0], focal: 40, keys: [], track: null, ...patch,
});

type FixturePatch = Partial<Omit<Project, 'shot'>> & {
  /** 只有一個機位時的簡寫。 */
  camera?: Partial<Camera> & { orientation?: Shot['orientation'] };
  cuts?: Shot['cuts'];
  opening?: string;
  frames?: number;
};

export function makeFixture(patch: FixturePatch = {}): Project {
  const { camera: single = {}, cameras, cuts = [], opening, frames = 24, ...rest } = patch;
  const { orientation = 'landscape', ...pose } = single;
  const all = cameras ?? [camera('cam-a', { name: '機位 A', ...pose })];
  return {
    format: 'optiset',
    version: 2,
    set: 'gray',
    mannequins: [mannequin('甲')],
    props: [],
    lights: [light('主燈'), light('補光', { kind: 'ambient', lumens: 700 })],
    importedMotions: [],
    ...rest,
    cameras: all,
    shot: { name: '測試鏡頭', frames, orientation, opening: opening ?? all[0].id, cuts },
  };
}
