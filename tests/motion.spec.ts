import path from 'node:path';
import { mixamoGlb } from './mixamoGlb';
import { decode, expect, makeFixture, mannequin, test, type Rgb } from './studio';

const near = (hex: string) => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return (p: Rgb) => p.every((v, i) => v === c[i]);
};

test('播放、暫停、逐格移動與鏡頭段長度', async ({ studio, page }) => {
  await studio.open(makeFixture({ frames: 72, mannequins: [mannequin('甲', { motion: { motionId: 'dance-charleston', startFrame: 0, ending: 'loop' } })] }));
  const frame = page.getByLabel('目前格');
  await studio.button('播放').click();
  await expect.poll(async () => Number(await frame.inputValue())).toBeGreaterThan(8);
  await studio.button('暫停').click();
  const stopped = await frame.inputValue();
  await page.waitForTimeout(300);
  await expect(frame).toHaveValue(stopped);
  await studio.button('下一格').click();
  await expect(frame).toHaveValue(String(Number(stopped) + 1));
  await studio.button('上一格').click();
  await expect(frame).toHaveValue(stopped);

  const track = (await page.getByRole('slider', { name: '播放頭' }).boundingBox())!;
  await page.mouse.click(track.x + track.width / 2, track.y + 5);
  expect(Math.abs(Number(await frame.inputValue()) - 36)).toBeLessThan(2);

  await page.getByLabel('鏡頭段長度').fill('999');
  expect((await studio.save()).shot.frames).toBe(243);

  await studio.goTo(10);
  const a = await studio.picture('角色色塊');
  const b = await studio.picture('角色色塊');
  await studio.goTo(24);
  const c = await studio.picture('角色色塊');
  expect(a.difference(b)).toBe(0);
  expect(a.difference(c)).toBeGreaterThan(0.5);
});

test('四個假人：上限、角色色、體型、套用同一動作與時間差', async ({ studio, page }) => {
  for (let i = 0; i < 3; i++) await studio.button('新增假人').click();
  await expect(page.getByText('最多 4 個假人')).toBeVisible();
  await expect(studio.button('新增假人')).toBeDisabled();
  await studio.field('動作').selectOption({ label: '揮臂舞' });
  await studio.button('套用到所有假人').click();
  await studio.field('性別').selectOption({ label: '男性' });
  await studio.field('體型').selectOption({ label: '壯碩' });
  await studio.field('名稱').fill('領舞');
  const p = await studio.save();
  expect(new Set(p.mannequins.map((m) => m.roleColor)).size).toBe(4);
  expect(new Set(p.mannequins.map((m) => m.motion.motionId))).toEqual(new Set(['dance-arm-pump']));
  expect(p.mannequins[3]).toMatchObject({ name: '領舞', body: 'male', build: 'broad' });

  // 同一動作但開始時間不同：同一格的姿勢不同；時間補回來後相同
  const pose = async (startFrame: number, frame: number, ending: 'loop' | 'hold' = 'loop') => {
    await studio.open(makeFixture({ frames: 200, mannequins: [mannequin('甲', { motion: { motionId: 'dance-body-roll', startFrame, ending } })] }));
    await studio.goTo(frame);
    return studio.picture('角色色塊');
  };
  const base = await pose(0, 30);
  expect((await pose(20, 30)).difference(base)).toBeGreaterThan(0.5);
  expect((await pose(20, 50)).difference(base)).toBe(0);
  const end = await pose(0, 160, 'hold');
  expect((await pose(0, 190, 'hold')).difference(end)).toBe(0);
  expect((await pose(0, 190, 'loop')).difference(end)).toBeGreaterThan(0.5);
});

test('每段內建動作都能載入，且假人站在地面上', async ({ studio, page }) => {
  test.setTimeout(180_000);
  await studio.open(makeFixture({ frames: 60 }));
  await studio.item('甲').click();
  const ids = await studio.field('動作').locator('option').evaluateAll((all) => all.map((o) => (o as HTMLOptionElement).value));
  expect(ids.length).toBe(28);
  await studio.goTo(12);
  for (const id of ids) {
    await studio.field('動作').selectOption(id);
    const box = (await studio.picture('角色色塊', [320, 180])).bounds(near('#e02020'));
    // 假人站立點投影在畫面 81% 高度；跑步時雙腳可能離地
    expect(box.y1 / 180, id).toBeGreaterThan(0.77);
    expect(box.y1 / 180, id).toBeLessThan(0.9);
    expect(box.height / 180, id).toBeGreaterThan(0.45);
  }
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('授權頁列出素材來源與 MIT 授權全文', async ({ studio, page }) => {
  await studio.button('素材與授權').click();
  const dialog = page.getByRole('dialog', { name: '素材與授權' });
  await expect(dialog).toContainText('Mesh2Motion');
  await expect(dialog).toContainText('CC0 1.0');
  await expect(dialog).toContainText('Copyright (c) Microsoft Corporation');
  await expect(dialog).toContainText('Permission is hereby granted, free of charge');
});

test('匯入 Mixamo 命名的 GLB：動作正確、內嵌於專案檔、存檔有授權提醒', async ({ studio, page }) => {
  await studio.open(makeFixture({ frames: 48, mannequins: [mannequin('甲')] }));
  await studio.item('甲').click();
  await studio.right.locator('input[type=file]').setInputFiles({ name: 'raise-arm.glb', mimeType: 'model/gltf-binary', buffer: mixamoGlb() });
  await expect(studio.field('動作').locator('option:checked')).toHaveText('raise-arm');
  await studio.field('結束後').selectOption({ label: '停在最後姿勢' });

  const start = (await studio.picture('角色色塊')).bounds(near('#e02020'));
  await studio.goTo(30);
  const image = await studio.picture('角色色塊');
  const raised = image.bounds(near('#e02020'));
  // 開始是 T 字站姿；結束時左手（畫面右側）筆直舉起，右手仍水平
  expect(start.width).toBeGreaterThan(start.height * 0.8);
  expect(raised.height).toBeGreaterThan(start.height * 1.15);
  expect(320 - raised.x0).toBeGreaterThan((raised.x1 - 320) * 2);
  expect(Math.abs(raised.y1 - start.y1)).toBeLessThan(3);

  await studio.button('存檔').click();
  const notice = page.getByRole('dialog', { name: '專案內含匯入的動作' });
  await expect(notice).toContainText('raise-arm.glb');
  await expect(notice).toContainText('授權');
  const file = await studio.download(() => notice.getByRole('button', { name: '了解，存檔' }).click());
  await studio.visit();
  await studio.openFile(file);
  await expect(studio.item('甲')).toBeVisible();
  await studio.goTo(30);
  expect((await studio.picture('角色色塊')).difference(image)).toBe(0);
});

test('匯入的動作檔不會觸發外部連線', async ({ studio, page }) => {
  const outside: string[] = [];
  page.on('request', (r) => /example\.com/.test(r.url()) && outside.push(r.url()));
  await studio.item('假人 1').click();
  const buffer = mixamoGlb([], {
    images: [{ uri: 'https://example.com/track.png' }],
    textures: [{ source: 0 }],
    materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }],
    meshes: [{ primitives: [{ attributes: {}, material: 0 }] }],
  });
  await studio.right.locator('input[type=file]').setInputFiles({ name: 'track.glb', mimeType: 'model/gltf-binary', buffer });
  await expect(studio.field('動作').locator('option:checked')).toHaveText('track');
  await page.waitForTimeout(500);
  expect(outside).toEqual([]);
});

test('匯入 FBX', async ({ studio }) => {
  await studio.open(makeFixture({ frames: 48 }));
  await studio.item('甲').click();
  await studio.right.locator('input[type=file]').setInputFiles(path.join(import.meta.dirname, 'fixtures/rocketbox-turn-to-walk.fbx'));
  await expect(studio.field('動作').locator('option:checked')).toHaveText('rocketbox-turn-to-walk');
  const a = await studio.picture('角色色塊');
  await studio.goTo(20);
  const b = await studio.picture('角色色塊');
  expect(a.difference(b)).toBeGreaterThan(0.5);
  for (const image of [a, b]) expect(image.bounds(near('#e02020')).height).toBeGreaterThan(200);
});

test('無法匯入時說明原因，且不影響目前專案', async ({ studio, page }) => {
  await studio.open(makeFixture());
  await studio.item('甲').click();
  const alert = page.getByRole('alert');
  const cases: [string, Buffer, RegExp][] = [
    ['legless.glb', mixamoGlb(['LeftUpLeg']), /左大腿.*左小腿.*左腳/],
    ['broken.fbx', Buffer.from('garbage'), /無法讀取/],
    ['notes.txt', Buffer.from('x'), /只支援 GLB 與 FBX/],
  ];
  for (const [name, buffer, message] of cases) {
    await studio.right.locator('input[type=file]').setInputFiles({ name, mimeType: 'application/octet-stream', buffer });
    await expect(alert).toContainText(message);
    await alert.getByRole('button', { name: '關閉' }).click();
  }
  const p = await studio.save();
  expect(p.importedMotions).toEqual([]);
  expect(p.mannequins[0].motion.motionId).toBe('idle-a');
});

test('輸出影片的每一格都是該格的姿勢', async ({ studio }) => {
  // 防止算圖快於螢幕刷新時，重複輸出舊的姿勢
  await studio.open(makeFixture({ frames: 24, mannequins: [mannequin('甲', { motion: { motionId: 'dance-charleston', startFrame: 0, ending: 'loop' } })] }));
  const video = decode(await studio.output({ passes: ['打光'], size: [320, 180], format: 'MP4（H.264）' }));
  expect(video).toHaveLength(24);
  for (const f of [5, 13, 22]) {
    await studio.goTo(f);
    const still = await studio.picture('打光', [320, 180]);
    const scores = video.map((v) => v.difference(still));
    expect(scores.indexOf(Math.min(...scores))).toBe(f);
  }
});
