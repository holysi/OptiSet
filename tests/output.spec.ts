import path from 'node:path';
import { decode, expect, key, light, makeFixture, mannequin, motion, prop, test, unzip, videoInfo, type Picture, type Rgb } from './studio';

const dance = motion('dance-charleston');
const four = () => [
  mannequin('甲', { position: [-1.8, 0, 0], roleColor: '#e02020', motions: dance }),
  mannequin('乙', { position: [-0.6, 0, 0.3], roleColor: '#2050e0', body: 'male', motions: motion('dance-charleston', { offset: 10 }) }),
  mannequin('丙', { position: [0.6, 0, -0.3], roleColor: '#f0c020', motions: motion('dance-reach-hip') }),
  mannequin('丁', { position: [1.8, 0, 0], roleColor: '#20c0c0', body: 'male', motions: motion('idle-a') }),
];
const wide = { position: [0, 1.4, 7.5] as [number, number, number], target: [0, 0.9, 0] as [number, number, number], focal: 40 };

test('MP4 的格數、幀率、尺寸與檔名符合設定，且不含編輯輔助物件', async ({ studio }) => {
  await studio.open(makeFixture({ frames: 48 }));
  await studio.item('甲').click();
  const file = await studio.output({ passes: ['打光'], size: [640, 360], fps: 30, frames: 45, format: 'MP4（H.264）' });
  expect(path.basename(file)).toBe('測試鏡頭_打光.mp4');
  const info = videoInfo(file);
  expect(info).toMatchObject({ codec: 'h264', width: 640, height: 360, fps: 30, frames: 45 });
  info.times.forEach((t, i) => expect(t).toBeCloseTo(i / 30, 3));
  const orange = decode(file)[20].bounds(([r, g, b]) => r > 180 && g > 120 && b < 90);
  expect(orange.n).toBe(0);
});

test('可取消輸出並繼續編輯', async ({ studio, page }) => {
  await studio.open(makeFixture({ frames: 243 }));
  const dialog = await studio.setOutput({ passes: ['打光'], size: [1920, 1080], format: 'MP4（H.264）' });
  await dialog.getByRole('button', { name: '輸出影片' }).click();
  await expect(dialog.getByText(/^[1-9]\d*\/243$/)).toBeVisible();
  await dialog.getByRole('button', { name: '取消輸出' }).click();
  await expect(dialog.getByRole('button', { name: '輸出影片' })).toBeEnabled();
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  await dialog.getByRole('button', { name: '關閉' }).click();
  await studio.button('新增假人').click();
  await expect(studio.item('假人 1')).toBeVisible();
  expect((await studio.picture('打光')).luma()).toBeGreaterThan(5);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('不能編碼 H.264 時說明原因，PNG 序列仍可輸出', async ({ page, studio }) => {
  await page.addInitScript(() => Reflect.deleteProperty(window, 'VideoEncoder'));
  await studio.visit();
  await studio.open(makeFixture({ frames: 3 }));
  const dialog = await studio.setOutput({ passes: ['深度'], size: [128, 72], format: 'MP4（H.264）' });
  await expect(dialog).toContainText('無法編碼 H.264');
  await expect(dialog.getByRole('button', { name: '輸出影片' })).toBeDisabled();
  await dialog.getByRole('button', { name: '關閉' }).click();
  expect(await studio.output({ passes: ['深度'], size: [128, 72], format: 'PNG 序列（ZIP，無損）' })).toMatch(/\.zip$/);
});

test('角色色塊只有角色色與背景色；PNG 序列完整、可重現、逐格對齊', async ({ studio }, info) => {
  await studio.open(makeFixture({ frames: 12, mannequins: four(), props: [prop('箱', { position: [0, 0.3, 1.5], size: [0.8, 0.6, 0.3] })], camera: wide }));
  const run = async (name: string) =>
    unzip(await studio.output({ passes: ['打光', '角色色塊', '深度', '骨架'], size: [640, 360], format: 'PNG 序列（ZIP，無損）' }), info.outputPath(name));
  const files = await run('a');
  expect(files).toHaveLength(48);
  const of = (pass: string, list = files) => list.filter((f) => f.name.includes(pass));
  expect(of('角色色塊').map((f) => path.basename(f.name))).toEqual(Array.from({ length: 12 }, (_, i) => `${String(i).padStart(4, '0')}.png`));

  const palette = ['#000000', '#20c0c0', '#2050e0', '#e02020', '#f0c020'];
  const masks = of('角色色塊').map((f) => decode(f.file)[0]);
  for (const m of masks) expect([...m.colors().keys()].sort()).toEqual([...palette].sort());

  const again = await run('b');
  for (const pass of ['打光', '角色色塊', '深度', '骨架']) {
    const [a, b] = [of(pass)[7], of(pass, again)[7]].map((f) => decode(f.file)[0]);
    expect(a.difference(b), pass).toBe(0);
  }

  // 骨架每個身體關節都落在自己的角色色塊附近
  const skeleton = of('骨架').map((f) => decode(f.file)[0]);
  for (const i of [0, 6, 11]) expect(insideShare(skeleton[i], masks[i])).toBeGreaterThan(0.97);
  // 打光、深度的假人輪廓與色塊一致：前景比背景亮
  const depth = decode(of('深度')[6].file)[0];
  const [inside, outside] = contrast(depth, masks[6]);
  expect(inside).toBeGreaterThan(outside * 1.5);
});

const dilated = (mask: Picture, x: number, y: number, r: number) => {
  for (let dy = -r; dy <= r; dy++) {
    for (let dx = -r; dx <= r; dx++) {
      const [px, py] = [x + dx, y + dy];
      if (px < 0 || py < 0 || px >= mask.width || py >= mask.height) continue;
      if (mask.at(px, py).some((v) => v > 0)) return true;
    }
  }
  return false;
};
function insideShare(skeleton: Picture, mask: Picture) {
  let [inside, all] = [0, 0];
  for (let y = 0; y < skeleton.height; y++) {
    for (let x = 0; x < skeleton.width; x++) {
      if (!skeleton.at(x, y).some((v) => v > 90)) continue;
      // 前方的道具會遮住腿部，骨架照畫，因此略過道具範圍
      if (y > skeleton.height * 0.68) continue;
      all++;
      if (dilated(mask, x, y, 4)) inside++;
    }
  }
  return inside / all;
}
function contrast(image: Picture, mask: Picture) {
  const sum = [0, 0];
  const n = [0, 0];
  for (let y = 0; y < image.height * 0.6; y++) {
    for (let x = 0; x < image.width; x++) {
      const k = mask.at(x, y).some((v) => v > 0) ? 0 : 1;
      sum[k] += image.at(x, y)[0];
      n[k]++;
    }
  }
  return [sum[0] / n[0], sum[1] / n[1]];
}

test('深度：灰階、近亮遠暗、範圍在鏡頭段內固定、主體有層次', async ({ studio }, info) => {
  const still = motion('idle-a', { start: 300, ending: 'hold' });
  await studio.open(
    makeFixture({
      frames: 10,
      mannequins: [
        mannequin('近', { position: [-0.8, 0, 1.2], motions: still }),
        mannequin('遠', { position: [0.8, 0, -1.2], motions: still }),
        mannequin('動', { position: [0, 0, -2.5], motions: motion('run-female') }),
      ],
      camera: wide,
    }),
  );
  const files = unzip(await studio.output({ passes: ['深度', '角色色塊'], size: [640, 360], format: 'PNG 序列（ZIP，無損）' }), info.outputPath());
  const depth = files.filter((f) => f.name.includes('深度')).map((f) => decode(f.file)[0]);
  for (const c of depth[0].colors().keys()) expect(c.slice(1, 3) + c.slice(3, 5)).toBe(c.slice(3, 5) + c.slice(5, 7));
  const left = depth.map((d) => d.at(235, 170)[0]);
  const right = depth.map((d) => d.at(383, 170)[0]);
  expect(left[0]).toBeGreaterThan(right[0] + 30);
  expect(new Set(left).size).toBe(1);
  expect(new Set(right).size).toBe(1);
  expect(left[0]).toBeGreaterThan(130);
  // 地面也有深度：越靠近鏡頭越亮，遠處的牆是黑的
  const floor = [350, 320, 300].map((y) => depth[0].at(320, y)[0]);
  expect(floor[0]).toBeGreaterThan(floor[1]);
  expect(floor[1]).toBeGreaterThan(floor[2]);
  expect(floor[2]).toBeGreaterThan(20);
  expect(depth[0].at(320, 5)[0]).toBeLessThan(30);
});

test('骨架：DWPose 配色、左右正確、不輸出臉部輪廓', async ({ studio }) => {
  const tpose = (heading: number) =>
    makeFixture({ mannequins: [mannequin('甲', { heading })] });
  await studio.open(tpose(0));
  const front = await studio.picture('骨架', [1024, 576]);
  expect(front.at(5, 5)).toEqual([0, 0, 0]);
  const find = (image: Picture, c: Rgb) => image.bounds((p) => p.every((v, i) => Math.abs(v - c[i]) < 6));
  const [rightWrist, leftWrist] = [find(front, [255, 255, 0]), find(front, [0, 255, 0])];
  const [rightKnee, leftKnee] = [find(front, [0, 255, 170]), find(front, [0, 85, 255])];
  for (const joint of [rightWrist, leftWrist, rightKnee, leftKnee]) expect(joint.n).toBeGreaterThan(10);
  expect(find(front, [255, 0, 0]).n).toBeGreaterThan(10);
  // 面對鏡頭時，人物的右側在畫面左邊；轉身後相反，臉部點消失
  expect(rightKnee.cx).toBeLessThan(leftKnee.cx);
  await studio.open(tpose(180));
  const back = await studio.picture('骨架', [1024, 576]);
  expect(find(back, [0, 255, 170]).cx).toBeGreaterThan(find(back, [0, 85, 255]).cx);
  expect(find(back, [255, 0, 0]).n).toBeLessThan(find(front, [255, 0, 0]).n / 2);
});

for (const [preset, orientation, frames, expected] of [
  ['MiniMax H3', 'landscape', 124, { fps: 24, width: 1344, height: 768, frames: 124 }],
  ['MiniMax H3', 'portrait', 30, { fps: 24, width: 768, height: 1344, frames: 39 }],
  ['Wan 2.2 Fun Control', 'landscape', 60, { fps: 16, width: 832, height: 480, frames: 41 }],
  ['Wan 2.2 Fun Control', 'portrait', 243, { fps: 16, width: 480, height: 832, frames: 81 }],
] as const) {
  test(`${preset}（${orientation}，${frames} 格）輸出符合規格`, async ({ studio }) => {
    await studio.open(makeFixture({ frames, camera: { orientation, keys: [key(0), key(frames - 1, { position: [0, 1.2, 4] })] } }));
    const dialog = await studio.setOutput({ passes: ['深度'], preset, format: 'MP4（H.264）' });
    const summary = dialog.getByTestId('output-summary');
    // 243 格的整段超過一檔，另外指定剛好一檔的範圍
    const range = frames === 243 ? { startFrame: 100, endFrame: 220 } : {};
    if (frames === 243) {
      await expect(summary).toContainText('個檔案');
      await expect(summary).toContainText('超過');
      await studio.setOutput({ passes: ['深度'], preset, format: 'MP4（H.264）', ...range });
    }
    await expect(summary).toContainText(`${expected.width}×${expected.height}，${expected.frames} 格，${expected.fps} fps`);
    if (frames === 30 || frames === 60) await expect(summary).toContainText('調整為');
    const file = await studio.output({ passes: ['深度'], preset, format: 'MP4（H.264）', ...range });
    expect(videoInfo(file)).toMatchObject({ codec: 'h264', ...expected });
  });
}

test('切換幀率時動作速度不變，起始格決定輸出範圍', async ({ studio }) => {
  await studio.open(makeFixture({ frames: 96, mannequins: [mannequin('甲', { motions: dance })] }));
  const at = async (fps: number, startFrame: number) =>
    decode(await studio.output({ passes: ['角色色塊'], size: [320, 180], fps, startFrame, frames: fps + 1, format: 'MP4（H.264）' }));
  const [slow, fast] = [await at(12, 0), await at(24, 0)];
  expect(slow[12].difference(fast[24])).toBeLessThan(1);
  expect(slow[12].difference(fast[12])).toBeGreaterThan(1);
  const later = await at(24, 24);
  expect(later[0].difference(fast[24])).toBeLessThan(1);
});

test('柔光箱影片：靜止畫面不逐格閃爍', async ({ studio }) => {
  await studio.open(
    makeFixture({
      frames: 6,
      mannequins: [mannequin('甲', { motions: motion('idle-a', { start: 100 }) })],
      lights: [light('柔', { kind: 'softbox', width: 1.5, height: 1.5 })],
    }),
  );
  const [first, ...rest] = decode(await studio.output({ passes: ['打光'], size: [640, 360], format: 'MP4（H.264）' }));
  for (const f of rest) expect(f.difference(first)).toBeLessThan(0.3);
});
