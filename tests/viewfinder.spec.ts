import fs from 'node:fs';
import type { Move } from '../src/project/types';
import { camera, expect, makeFixture, mannequin, test, type Picture, type Rgb } from './studio';

const RED = '#e02020';
const near = (hex: string, tolerance = 40) => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return (p: Rgb) => p.every((v, i) => Math.abs(v - c[i]) < tolerance);
};
const area = (image: Picture, hex: string) => image.bounds(near(hex)).n;
const move = (patch: Partial<Move>): Move => ({ id: 'v0', start: 0, end: null, to: [0, 0, 0], via: [], facing: 'follow', ...patch });

test('桌機可進入與離開取景模式，隱藏編輯器面板並覆蓋快捷鍵', async ({ studio, page }) => {
  await studio.open(makeFixture({ frames: 48 }));
  await studio.item('甲').click();
  await expect(page.getByRole('navigation', { name: '棚內物件' })).toBeVisible();
  await expect(studio.right).toBeVisible();
  await expect(page.getByRole('region', { name: '時間軸' })).toBeVisible();

  await studio.button('取景模式').click();
  await expect(page.getByTestId('viewfinder-hud')).toBeVisible();
  await expect(page.getByRole('navigation', { name: '棚內物件' })).toBeHidden();
  await expect(studio.right).toBeHidden();
  await expect(page.getByRole('region', { name: '時間軸' })).toBeHidden();
  await expect(page.getByText('鍵鼠')).toBeVisible();

  // 構圖框預設為 16:9，且可切換三分線
  const box = (await page.getByTestId('viewfinder-frame').boundingBox())!;
  expect(Math.abs(box.width / box.height - 16 / 9)).toBeLessThan(0.02);
  await expect(page.getByTestId('rule-of-thirds')).toBeHidden();
  await studio.button('三分線').click();
  await expect(page.getByTestId('rule-of-thirds')).toBeVisible();

  // 取景模式內覆蓋編輯器快捷鍵（Delete 不得刪除假人，1/2 不得新增切換）
  await page.keyboard.press('Delete');
  await page.keyboard.press('w');
  await page.keyboard.press('Escape');

  await expect(page.getByTestId('viewfinder-hud')).toBeHidden();
  await expect(page.getByRole('navigation', { name: '棚內物件' })).toBeVisible();
  await expect(studio.right).toBeVisible();
  await expect(page.getByRole('region', { name: '時間軸' })).toBeVisible();
  const saved = await studio.save();
  expect(saved.mannequins).toHaveLength(1);
  expect(saved.cameras[0].keys).toHaveLength(0);
});

test('多機位含切換點時預設鎖定當下檢視機位，播放不跳台且可手動切換', async ({ studio, page }) => {
  await studio.open(
    makeFixture({
      frames: 48,
      cameras: [
        camera('cam-a', { name: '機位 A', position: [-2, 1.2, 4], target: [-2, 0.9, 0] }),
        camera('cam-b', { name: '機位 B', position: [2, 1.2, 4], target: [2, 0.9, 0] }),
      ],
      cuts: [{ id: 'c10', frame: 10, cameraId: 'cam-b' }],
    }),
  );

  // 未釘選時從第 0 格進入，預設鎖定機位 A
  await studio.button('取景模式').click();
  const camGroup = page.getByRole('group', { name: '取景機位' });
  const btnA = camGroup.getByRole('button', { name: /機位 A/ });
  const btnB = camGroup.getByRole('button', { name: /機位 B/ });
  await expect(btnA).toHaveAttribute('aria-pressed', 'true');
  await expect(btnA).toContainText('上鏡');

  // Space 播放跨過第 10 格切換點：上鏡標示移到機位 B，但取景目標維持鎖定機位 A 不跳台
  await page.keyboard.press(' ');
  await expect(btnB).toContainText('上鏡');
  await page.keyboard.press(' ');
  await expect(btnA).toHaveAttribute('aria-pressed', 'true');

  // 按數字鍵 2 手動切換取景機位到機位 B，且不會寫入 Cut
  await page.keyboard.press('2');
  await expect(btnB).toHaveAttribute('aria-pressed', 'true');
  await studio.button('離開').click();

  // 在編輯器回到第 0 格並釘選機位 B 後進入取景模式，預設應鎖定機位 B
  await studio.goTo(0);
  await page.getByLabel('目前格').press('Enter');
  await studio.button('查看機位 B').click();
  await studio.button('取景模式').click();
  await expect(page.getByRole('group', { name: '取景機位' }).getByRole('button', { name: /機位 B/ })).toHaveAttribute('aria-pressed', 'true');
  await studio.button('離開').click();
  expect((await studio.save()).shot.cuts).toEqual([{ id: 'c10', frame: 10, cameraId: 'cam-b' }]);
});

test('鍵鼠操控、共用邊界 (y >= 0.05, pitch ±85°)、滾輪與還原構圖', async ({ studio, page }) => {
  await studio.open(
    makeFixture({
      frames: 36,
      camera: { orientation: 'portrait', position: [0, 0.4, 5], target: [0, 0.4, 0], focal: 40 },
    }),
  );
  await studio.goTo(12);
  await page.getByLabel('目前格').press('Enter');
  await studio.button('取景模式').click();

  // 直式鏡頭段應顯示 9:16 構圖框
  const box = (await page.getByTestId('viewfinder-frame').boundingBox())!;
  expect(Math.abs(box.width / box.height - 9 / 16)).toBeLessThan(0.02);

  // 單格步進（, / .）
  await expect(page.getByTestId('viewfinder-frame-readout')).toContainText('12 / 35 格');
  await page.keyboard.press('.');
  await expect(page.getByTestId('viewfinder-frame-readout')).toContainText('13 / 35 格');
  await page.keyboard.press(',');
  await expect(page.getByTestId('viewfinder-frame-readout')).toContainText('12 / 35 格');

  // 滾輪調焦距後，點「還原構圖」應重置回 40 mm
  const focalSlider = page.getByRole('slider', { name: '焦距' });
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, -300);
  await expect(focalSlider).not.toHaveValue('40');
  await studio.button('還原構圖').click();
  await expect(focalSlider).toHaveValue('40');

  // 長按 Q 下降測試地板保護 y >= 0.05 m，長按 ArrowUp 測試俯仰上限 +85°
  await page.keyboard.down('KeyQ');
  await page.waitForTimeout(500);
  await page.keyboard.up('KeyQ');
  await page.keyboard.down('ArrowUp');
  await page.waitForTimeout(1800);
  await page.keyboard.up('ArrowUp');
  await page.keyboard.press('g');
  await studio.button('離開').click();

  const saved = await studio.save();
  const keys = saved.cameras[0].keys;
  expect(keys.map((k) => k.frame)).toEqual([0, 12]);
  // 靜態機位第 0 格補寫原姿態
  expect(keys[0].position).toEqual([0, 0.4, 5]);
  // 第 12 格高度不低於 0.05 m、俯仰角不超過 85°
  const k12 = keys[1];
  expect(k12.position[1]).toBeGreaterThanOrEqual(0.05);
  expect(k12.position[1]).toBeLessThan(0.1);
  const dx = k12.target[0] - k12.position[0];
  const dy = k12.target[1] - k12.position[1];
  const dz = k12.target[2] - k12.position[2];
  const pitchDeg = (Math.atan2(dy, Math.hypot(dx, dz)) * 180) / Math.PI;
  expect(pitchDeg).toBeGreaterThan(84);
  expect(pitchDeg).toBeLessThanOrEqual(85.01);
});

test('G 鍵單格打點、Ctrl+Z / Ctrl+Shift+Z 與輸出 PNG 畫面相符', async ({ studio, page }) => {
  await studio.open(
    makeFixture({
      frames: 24,
      mannequins: [mannequin('甲', { roleColor: RED })],
      camera: { position: [0, 1.2, 5.6], target: [0, 0.9, 0], focal: 35 },
    }),
  );
  await studio.goTo(0);
  const baseline = await studio.picture('角色色塊');

  await studio.goTo(12);
  await page.getByLabel('目前格').press('Enter');
  await studio.button('取景模式').click();

  // WASD 推近並切換 85mm 焦距後按 G 打點
  await page.keyboard.down('ShiftLeft');
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(250);
  await page.keyboard.up('KeyW');
  await page.keyboard.up('ShiftLeft');
  await studio.button('85mm').click();
  await page.keyboard.press('g');

  // Ctrl+Z 復原、Ctrl+Shift+Z 重做
  const focalSlider = page.getByRole('slider', { name: '焦距' });
  await page.keyboard.press('Control+z');
  await expect(focalSlider).toHaveValue('35');
  await page.keyboard.press('Control+Shift+z');
  await expect(focalSlider).toHaveValue('85');
  await studio.button('離開').click();

  const saved = await studio.save();
  expect(saved.cameras[0].keys.map((k) => k.frame)).toEqual([0, 12]);
  expect(saved.cameras[0].keys[1].focal).toBe(85);
  expect(saved.cameras[0].keys[1].position[2]).toBeLessThan(5.6);

  // 輸出第 12 格 PNG，假人在畫面中的面積應顯著大於第 0 格基準
  const keyed = await studio.picture('角色色塊');
  expect(area(keyed, RED)).toBeGreaterThan(area(baseline, RED) * 2.5);
});

test('aim 自動解除與單筆可復原；follow 跟拍偏移正確扣除並維持畫面置中', async ({ studio, page }) => {
  // 1) aim 自動解除與可復原
  await studio.open(
    makeFixture({
      frames: 24,
      mannequins: [mannequin('甲', { position: [1.2, 0, 0], roleColor: RED })],
      camera: { position: [0, 1.2, 5.6], target: [0, 0.9, 0], track: { mannequinId: '甲', mode: 'aim' } },
    }),
  );
  await studio.goTo(12);
  await page.getByLabel('目前格').press('Enter');
  await studio.button('取景模式').click();
  await expect(page.getByText('注視中')).toBeVisible();

  // 按 G 直接打點：同一筆 edit() 解除 aim 並寫入關鍵影格，Ctrl+Z 一次即可恢復 aim
  await page.keyboard.press('g');
  await expect(page.getByText('注視中')).toBeHidden();
  await page.keyboard.press('Control+z');
  await expect(page.getByText('注視中')).toBeVisible();

  // 開始操作方向鍵轉向時亦立即解除 aim
  await page.keyboard.press('ArrowRight');
  await expect(page.getByText('注視中')).toBeHidden();
  await page.keyboard.press('g');
  await studio.button('離開').click();
  expect((await studio.save()).cameras[0].track).toBeNull();

  // 2) follow 跟拍：假人向右移動 2 公尺，於第 12 格打點應扣除 trackOffset 並維持置中
  await studio.open(
    makeFixture({
      frames: 24,
      mannequins: [mannequin('甲', { roleColor: RED, moves: [move({ start: 0, end: 24, to: [2, 0, 0] })] })],
      camera: { position: [0, 1.2, 5.6], target: [0, 0.9, 0], focal: 40, track: { mannequinId: '甲', mode: 'follow' } },
    }),
  );
  await studio.goTo(12);
  await page.getByLabel('目前格').press('Enter');
  await studio.button('取景模式').click();
  await expect(page.getByText('跟拍中')).toBeVisible();
  await studio.button('85mm').click();
  await page.keyboard.press('g');
  await studio.button('離開').click();

  const saved = await studio.save();
  expect(saved.cameras[0].track).toEqual({ mannequinId: '甲', mode: 'follow' });
  expect(saved.cameras[0].keys.map((k) => k.frame)).toEqual([0, 12]);
  // 寫入時已扣除假人約 +1m 的跟拍平移，因此存入的 X 座標維持接近原本的 0
  expect(Math.abs(saved.cameras[0].keys[1].position[0])).toBeLessThan(0.05);
  expect(saved.cameras[0].keys[1].focal).toBe(85);

  const shot12 = await studio.picture('角色色塊');
  expect(Math.abs(shot12.bounds(near(RED)).cx - 320)).toBeLessThan(25);
});

test('預演播放不寫入；3秒倒數可取消、0秒即時錄製與末格自動停止不循環', async ({ studio, page }) => {
  await studio.open(
    makeFixture({
      frames: 24,
      mannequins: [mannequin('甲', { roleColor: RED })],
      camera: { position: [0, 1.2, 5.6], target: [0, 0.9, 0], focal: 40 },
    }),
  );

  await studio.button('取景模式').click();

  // Space 預演播放不寫入專案
  await page.keyboard.press(' ');
  await page.waitForTimeout(350);
  await page.keyboard.press(' ');
  await studio.button('離開').click();
  expect((await studio.save()).cameras[0].keys).toEqual([]);

  // 3 秒倒數可取消且不寫入
  await studio.goTo(0);
  await page.getByLabel('目前格').press('Enter');
  await studio.button('取景模式').click();
  await expect(page.getByRole('group', { name: '錄製倒數' }).getByRole('button', { name: '3秒' })).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('r');
  await expect(page.getByTestId('viewfinder-countdown')).toBeVisible();
  await expect(page.getByTestId('viewfinder-frame-readout')).toContainText('0 / 23 格');
  await page.keyboard.press('r');
  await expect(page.getByTestId('viewfinder-countdown')).toBeHidden();
  await expect(page.getByTestId('viewfinder-rec-indicator')).toBeHidden();
  await expect(studio.button('復原')).toBeDisabled();

  // 在最後一格按下錄製（0 秒倒數）：自動歸回第 0 格起錄，運鏡推近並於第 23 格自動停止不循環
  await studio.button('離開').click();
  await studio.goTo(23);
  await page.getByLabel('目前格').press('Enter');
  await studio.button('取景模式').click();
  await studio.button('0秒').click();
  await expect(page.getByTestId('viewfinder-frame-readout')).toContainText('23 / 23 格');

  await page.keyboard.press('r');
  await expect(page.getByTestId('viewfinder-rec-indicator')).toBeVisible();
  await page.keyboard.down('ShiftLeft');
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(350);
  await page.keyboard.up('KeyW');
  await page.keyboard.up('ShiftLeft');

  // 等待自然推進至最後一格並自動停止
  await expect(page.getByTestId('viewfinder-rec-indicator')).toBeHidden({ timeout: 5000 });
  await expect(page.getByTestId('viewfinder-frame-readout')).toContainText('23 / 23 格');
  await expect(page.getByTestId('viewfinder-post-take')).toContainText('已錄製第 0–23 格');

  await studio.button('離開').click();
  const saved = await studio.save();
  const keys = saved.cameras[0].keys;
  expect(keys.length).toBeGreaterThanOrEqual(2);
  expect(keys.length).toBeLessThan(24);
  expect(keys[0].frame).toBe(0);
  expect(keys.at(-1)!.frame).toBe(23);
  expect(keys.at(-1)!.position[2]).toBeLessThan(keys[0].position[2]);
});

test('錄製中 HUD 防誤觸停用、錄製中調焦距有效，停錄後可重播與單步復原', async ({ studio, page }) => {
  await studio.open(
    makeFixture({
      frames: 48,
      mannequins: [mannequin('甲', { roleColor: RED })],
      cameras: [
        camera('cam-a', { name: '機位 A', position: [0, 1.2, 5.6], target: [0, 0.9, 0], focal: 35 }),
        camera('cam-b', { name: '機位 B', position: [2, 1.2, 4], target: [2, 0.9, 0], focal: 35 }),
      ],
    }),
  );

  await studio.button('取景模式').click();
  await studio.button('0秒').click();
  await studio.button('錄製 (R)').click();
  await expect(page.getByTestId('viewfinder-rec-indicator')).toBeVisible();

  // 錄製中非必要控制項停用防誤觸
  await expect(studio.button('離開')).toBeDisabled();
  await expect(studio.button('復原')).toBeDisabled();
  await expect(studio.button('重做')).toBeDisabled();
  await expect(studio.button('還原構圖')).toBeDisabled();
  await expect(studio.button('播放')).toBeDisabled();
  await expect(studio.button('打點 (G)')).toBeDisabled();
  await expect(page.getByRole('slider', { name: '目前影格' })).toBeDisabled();
  const camGroup = page.getByRole('group', { name: '取景機位' });
  await expect(camGroup.getByRole('button', { name: /機位 A/ })).toBeDisabled();
  await expect(camGroup.getByRole('button', { name: /機位 B/ })).toBeDisabled();

  // 按 2 / G 不應切機位或打點
  await page.keyboard.press('2');
  await page.keyboard.press('g');
  await expect(camGroup.getByRole('button', { name: /機位 A/ })).toHaveAttribute('aria-pressed', 'true');

  // 錄製中允許調焦距
  await studio.button('85mm').click();
  await expect(page.getByRole('slider', { name: '焦距' })).toHaveValue('85');
  await page.waitForTimeout(350);
  await studio.button('停止 (R)').click();

  await expect(page.getByTestId('viewfinder-rec-indicator')).toBeHidden();
  await expect(page.getByTestId('viewfinder-post-take')).toBeVisible();

  // 重播剛錄片段
  await studio.button('重播剛錄片段').click();
  await expect(studio.button('暫停')).toBeVisible();
  await studio.button('暫停').click();

  // 停錄快捷「復原此次錄製」應單步還原至錄前狀態
  await studio.button('復原此次錄製').click();
  await expect(page.getByTestId('viewfinder-post-take')).toBeHidden();
  await expect(page.getByRole('slider', { name: '焦距' })).toHaveValue('35');
  await expect(studio.button('復原')).toBeDisabled();

  // Ctrl+Shift+Z 重做應恢復剛錄製的 85mm 運鏡
  await page.keyboard.press('Control+Shift+z');
  await studio.button('離開').click();
  const saved = await studio.save();
  expect(saved.cameras[0].keys.length).toBeGreaterThanOrEqual(2);
  expect(saved.cameras[0].keys.at(-1)!.focal).toBe(85);
});

test('局部區間覆寫保留區間外既有運鏡，靜態機位非第 0 格起錄補寫邊界 key', async ({ studio, page }) => {
  // 1) 已有運鏡機位從第 10 格覆寫到第 22+ 格，保留第 0 格與第 47 格
  await studio.open(
    makeFixture({
      frames: 48,
      camera: {
        keys: [
          { id: 'k0', frame: 0, position: [-2, 1.2, 5.6], target: [-2, 0.9, 0], focal: 35 },
          { id: 'k20', frame: 20, position: [0, 1.2, 5.6], target: [0, 0.9, 0], focal: 40 },
          { id: 'k47', frame: 47, position: [2, 1.2, 5.6], target: [2, 0.9, 0], focal: 50 },
        ],
      },
    }),
  );
  await studio.goTo(10);
  await page.getByLabel('目前格').press('Enter');
  await studio.button('取景模式').click();
  await studio.button('0秒').click();

  await page.keyboard.press('r');
  await page.keyboard.down('ShiftLeft');
  await page.keyboard.down('KeyW');
  await expect(page.getByTestId('viewfinder-frame-readout')).toContainText(/^(2[2-9]|3\d) \//, { timeout: 5000 });
  await page.keyboard.up('KeyW');
  await page.keyboard.up('ShiftLeft');
  await page.keyboard.press('r');
  await studio.button('離開').click();

  const keyedSaved = await studio.save();
  const keysA = keyedSaved.cameras[0].keys;
  expect(keysA[0]).toMatchObject({ frame: 0, position: [-2, 1.2, 5.6], focal: 35 });
  expect(keysA.at(-1)).toMatchObject({ frame: 47, position: [2, 1.2, 5.6], focal: 50 });
  expect(keysA.some((k) => k.id === 'k20')).toBe(false);
  const recordedKeys = keysA.filter((k) => k.frame >= 10 && k.frame < 47);
  expect(recordedKeys.length).toBeGreaterThanOrEqual(2);
  expect(recordedKeys[0].frame).toBe(10);
  expect(recordedKeys.at(-1)!.position[2]).toBeLessThan(5.5);

  // 2) 靜態機位從第 12 格起錄，應於第 11 格補寫原靜態姿態 key
  await studio.open(
    makeFixture({
      frames: 48,
      camera: { position: [0, 1.5, 6], target: [0, 0.9, 0], focal: 35 },
    }),
  );
  await studio.goTo(12);
  await page.getByLabel('目前格').press('Enter');
  await studio.button('取景模式').click();
  await studio.button('0秒').click();

  await page.keyboard.press('r');
  await studio.button('85mm').click();
  await expect(page.getByTestId('viewfinder-frame-readout')).toContainText(/^(1[6-9]|2\d) \//, { timeout: 5000 });
  await page.keyboard.press('r');
  await studio.button('離開').click();

  const staticSaved = await studio.save();
  const keysB = staticSaved.cameras[0].keys;
  expect(keysB[0]).toMatchObject({ frame: 11, position: [0, 1.5, 6], target: [0, 0.9, 0], focal: 35 });
  expect(keysB[1].frame).toBe(12);
  expect(keysB.at(-1)!.focal).toBe(85);
});

test('即時錄製自動解除 aim 並維持單步復原；follow 偏移正確扣除並維持置中', async ({ studio, page }) => {
  // 1) aim：錄製中轉向並停錄後自動解除 aim，單次 Undo 即可完整恢復 aim
  await studio.open(
    makeFixture({
      frames: 36,
      mannequins: [mannequin('甲', { position: [1.2, 0, 0], roleColor: RED })],
      camera: { position: [0, 1.2, 5.6], target: [0, 0.9, 0], track: { mannequinId: '甲', mode: 'aim' } },
    }),
  );
  await studio.button('取景模式').click();
  await studio.button('0秒').click();
  await expect(page.getByText('注視中')).toBeVisible();

  await page.keyboard.press('r');
  await page.keyboard.down('ArrowRight');
  await page.waitForTimeout(250);
  await page.keyboard.up('ArrowRight');
  await page.keyboard.press('r');

  await expect(page.getByText('注視中')).toBeHidden();
  await studio.button('復原此次錄製').click();
  await expect(page.getByText('注視中')).toBeVisible();
  await expect(studio.button('復原')).toBeDisabled();

  await page.keyboard.press('Control+Shift+z');
  await expect(page.getByText('注視中')).toBeHidden();
  await studio.button('離開').click();
  const aimSaved = await studio.save();
  expect(aimSaved.cameras[0].track).toBeNull();
  expect(aimSaved.cameras[0].keys.length).toBeGreaterThanOrEqual(2);

  // 2) follow：假人向右行走 2 公尺期間即時錄製並切至 85mm，寫入時正確扣除每格 trackOffset
  await studio.open(
    makeFixture({
      frames: 36,
      mannequins: [mannequin('甲', { roleColor: RED, moves: [move({ start: 0, end: 36, to: [2, 0, 0] })] })],
      camera: { position: [0, 1.2, 5.6], target: [0, 0.9, 0], focal: 40, track: { mannequinId: '甲', mode: 'follow' } },
    }),
  );
  await studio.button('取景模式').click();
  await studio.button('0秒').click();
  await expect(page.getByText('跟拍中')).toBeVisible();

  await studio.button('85mm').click();
  await page.keyboard.press('r');
  await expect(page.getByTestId('viewfinder-frame-readout')).toContainText(/^(1[8-9]|2\d|3\d) \//, { timeout: 5000 });
  await page.keyboard.press('r');
  await studio.button('離開').click();

  const followSaved = await studio.save();
  expect(followSaved.cameras[0].track).toEqual({ mannequinId: '甲', mode: 'follow' });
  expect(followSaved.cameras[0].keys.length).toBeGreaterThanOrEqual(2);
  for (const k of followSaved.cameras[0].keys) {
    expect(Math.abs(k.position[0])).toBeLessThan(0.05);
    expect(k.focal).toBe(85);
  }

  await studio.goTo(18);
  await page.getByLabel('目前格').press('Enter');
  const shot18 = await studio.picture('角色色塊');
  expect(Math.abs(shot18.bounds(near(RED)).cx - 320)).toBeLessThan(25);
});

test.describe('手機取景模式', () => {
  test.use({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });

  const openInMobile = async (page: import('@playwright/test').Page, project: ReturnType<typeof makeFixture>) => {
    const discard = (d: import('@playwright/test').Dialog) => void d.accept();
    page.on('dialog', discard);
    await page.getByLabel('開啟專案檔').setInputFiles({
      name: 'mobile.optiset.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(project)),
    });
    page.off('dialog', discard);
  };

  test('啟動覆蓋層、HUD 內開檔留駐取景模式、存檔與切回編輯器', async ({ studio, page }) => {
    // 載入後預設顯示全螢幕啟動覆蓋層，不直接暴露桌機三欄編輯器
    await expect(page.getByTestId('mobile-startup-overlay')).toBeVisible();
    await expect(page.getByRole('navigation', { name: '棚內物件' })).toBeHidden();
    await expect(studio.right).toBeHidden();
    await expect(page.getByRole('region', { name: '時間軸' })).toBeHidden();

    // 在啟動覆蓋層開啟專案檔
    await openInMobile(
      page,
      makeFixture({
        frames: 36,
        cameras: [
          camera('cam-a', { name: '機位 A' }),
          camera('cam-b', { name: '機位 B', position: [1, 1.5, 4], target: [1, 1, 0] }),
        ],
        opening: 'cam-a',
      }),
    );
    await expect(page.getByTestId('mobile-shot-name')).toContainText('測試鏡頭');

    // 啟動覆蓋層亦可直接切換至桌機編輯器，並從工具列再次進入手機取景模式
    await studio.button('切換至桌機編輯器').click();
    await expect(page.getByTestId('mobile-startup-overlay')).toBeHidden();
    await expect(page.getByRole('navigation', { name: '棚內物件' })).toBeVisible();
    await studio.button('取景模式').click();
    await expect(page.getByTestId('viewfinder-hud')).toBeVisible();
    await expect(page.getByTestId('viewfinder-mode-badge')).toHaveText('3DoF');

    // 在 HUD 內開啟另一專案（opening 為 cam-2）：應留在取景模式並切換至 cam-2
    await openInMobile(
      page,
      makeFixture({
        frames: 24,
        cameras: [
          camera('cam-1', { name: '一號機' }),
          camera('cam-2', { name: '二號機', position: [2, 1.4, 4], target: [2, 1, 0], focal: 50 }),
        ],
        opening: 'cam-2',
      }),
    );
    await expect(page.getByTestId('viewfinder-hud')).toBeVisible();
    await expect(page.getByRole('group', { name: '取景機位' }).getByRole('button', { name: /二號機/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(page.getByRole('slider', { name: '焦距' })).toHaveValue('50');

    // HUD 選單內可直接存檔
    await studio.button('選單').click();
    const savedFile = await studio.download(() => studio.button('存檔').click());
    expect(savedFile).toMatch(/\.optiset\.json$/);

    // 點擊「切回編輯器」可切回完整編輯器
    await studio.button('選單').click();
    await studio.button('切回編輯器').click();
    await expect(page.getByTestId('viewfinder-hud')).toBeHidden();
    await expect(page.getByRole('navigation', { name: '棚內物件' })).toBeVisible();
    await expect(studio.right).toBeVisible();
  });

  test('橫直式鏡頭段維持正確構圖框比例，握持方向相反時顯示旋轉建議', async ({ studio, page }) => {
    // 1) 直握 (390x844) + 橫式鏡頭段 (16:9) -> 顯示旋轉提示且構圖框仍為 16:9
    await openInMobile(page, makeFixture({ camera: { orientation: 'landscape' } }));
    await studio.button('進入取景模式').click();
    await expect(page.getByTestId('viewfinder-orientation-hint')).toBeVisible();
    const landscapeBox = (await page.getByTestId('viewfinder-frame').boundingBox())!;
    expect(Math.abs(landscapeBox.width / landscapeBox.height - 16 / 9)).toBeLessThan(0.03);

    // 旋轉手機為橫拿 (844x390) -> 提示消失且維持手機取景模式
    await page.setViewportSize({ width: 844, height: 390 });
    await expect(page.getByTestId('viewfinder-orientation-hint')).toBeHidden();
    const rotatedBox = (await page.getByTestId('viewfinder-frame').boundingBox())!;
    expect(Math.abs(rotatedBox.width / rotatedBox.height - 16 / 9)).toBeLessThan(0.03);

    // 2) 橫拿 (844x390) + 直式鏡頭段 (9:16) -> 顯示旋轉提示且構圖框為 9:16
    await openInMobile(page, makeFixture({ camera: { orientation: 'portrait' } }));
    await expect(page.getByTestId('viewfinder-orientation-hint')).toBeVisible();
    const portraitBox = (await page.getByTestId('viewfinder-frame').boundingBox())!;
    expect(Math.abs(portraitBox.width / portraitBox.height - 9 / 16)).toBeLessThan(0.03);
  });

  test('3DoF 陀螺儀轉向、離合器歸零與三段 One Euro Filter 防手震', async ({ studio, page }) => {
    await openInMobile(
      page,
      makeFixture({
        frames: 24,
        camera: { position: [0, 1.2, 5], target: [0, 1.2, 2], focal: 35 },
      }),
    );
    await studio.button('進入取景模式').click();
    await expect(page.getByTestId('viewfinder-mode-badge')).toHaveText('3DoF');

    await studio.button('選單').click();
    const stabGroup = page.getByRole('group', { name: '防手震' });
    await expect(stabGroup.getByRole('button', { name: '標準' })).toHaveAttribute('aria-pressed', 'true');

    // 先切換到「關」確認即時無延遲轉向
    await stabGroup.getByRole('button', { name: '關' }).click();
    await studio.button('選單').click();
    await page.evaluate(() => {
      window.dispatchEvent(new DeviceOrientationEvent('deviceorientation', { alpha: 0, beta: 90, gamma: 0 }));
    });
    await page.evaluate(() => {
      window.dispatchEvent(new DeviceOrientationEvent('deviceorientation', { alpha: 330, beta: 90, gamma: 0 }));
    });
    // 按 G 打點（第 0 格）紀錄第一次轉向右轉 +30° 結果
    await page.keyboard.press('g');

    // 離合器「歸零」：原地重設感測原點，不跳回原本朝向 -Z，再右轉 +20° (alpha=310)
    await studio.button('歸零').click();
    await page.evaluate(() => {
      window.dispatchEvent(new DeviceOrientationEvent('deviceorientation', { alpha: 310, beta: 90, gamma: 0 }));
    });
    await page.keyboard.press('.');
    await page.keyboard.press('g');

    // 切至「電影穩定」並驗證平滑濾波先抑制突變、隨後平滑收斂
    await studio.button('選單').click();
    await stabGroup.getByRole('button', { name: '電影穩定' }).click();
    await expect(stabGroup.getByRole('button', { name: '電影穩定' })).toHaveAttribute('aria-pressed', 'true');
    await studio.button('選單').click();
    await page.evaluate(() => {
      window.dispatchEvent(new DeviceOrientationEvent('deviceorientation', { alpha: 280, beta: 90, gamma: 0 }));
    });
    await page.keyboard.press('.');
    await page.keyboard.press('g');
    await page.waitForTimeout(350);
    await page.keyboard.press('.');
    await page.keyboard.press('g');

    await studio.button('選單').click();
    const saved = JSON.parse(fs.readFileSync(await studio.download(() => studio.button('存檔').click()), 'utf8'));
    const keys = saved.cameras[0].keys;
    expect(keys.map((k: { frame: number }) => k.frame)).toEqual([0, 1, 2, 3]);

    const yawOf = (k: { position: number[]; target: number[] }) =>
      (Math.atan2(k.target[0] - k.position[0], -(k.target[2] - k.position[2])) * 180) / Math.PI;
    // 第 0 格約 +30°，第 1 格經離合器歸零後再 +20° 約 +50°
    expect(Math.abs(yawOf(keys[0]) - 30)).toBeLessThan(2);
    expect(Math.abs(yawOf(keys[1]) - 50)).toBeLessThan(2);
    // 第 2 格於電影穩定濾波初期尚未直接跳至 +80°，第 3 格於 350ms 後收斂逼近 +80°
    expect(yawOf(keys[2])).toBeGreaterThan(50);
    expect(yawOf(keys[2])).toBeLessThan(75);
    expect(yawOf(keys[3])).toBeGreaterThan(yawOf(keys[2]));
    expect(Math.abs(yawOf(keys[3]) - 80)).toBeLessThan(5);
  });

  test('虛擬搖桿、高度滑條、單指拖曳轉向與雙指捏合調焦並錄製存檔', async ({ studio, page }) => {
    await openInMobile(
      page,
      makeFixture({
        frames: 36,
        mannequins: [mannequin('甲', { roleColor: RED })],
        camera: { position: [0, 1.2, 5.6], target: [0, 1.2, 2.6], focal: 35 },
      }),
    );
    await studio.button('進入取景模式').click();

    // 1) 虛擬搖桿向上推（向前移動）
    const joy = page.getByTestId('viewfinder-joystick');
    const joyBox = (await joy.boundingBox())!;
    await page.mouse.move(joyBox.x + joyBox.width / 2, joyBox.y + joyBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(joyBox.x + joyBox.width / 2, joyBox.y + 4, { steps: 4 });
    await page.waitForTimeout(250);
    await page.mouse.up();

    // 2) 高度滑條調高至 2.4m
    const heightSlider = page.getByRole('slider', { name: '機位高度' });
    await heightSlider.fill('2.4');

    // 3) 單指拖曳畫布轉向（右滑）
    const vpBox = (await page.getByTestId('viewfinder-viewport').boundingBox())!;
    const cx = vpBox.x + vpBox.width / 2;
    const cy = vpBox.y + vpBox.height / 2;
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx + 80, cy - 40, { steps: 5 });
    await page.mouse.up();

    // 4) 雙指捏合擴張調焦（使用 CDP 多點觸控模擬雙指捏合放大焦距）
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [
        { x: cx - 35, y: cy, id: 1 },
        { x: cx + 35, y: cy, id: 2 },
      ],
    });
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [
        { x: cx - 80, y: cy, id: 1 },
        { x: cx + 80, y: cy, id: 2 },
      ],
    });
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchEnd',
      touchPoints: [],
    });
    const focalSlider = page.getByRole('slider', { name: '焦距' });
    await expect(focalSlider).not.toHaveValue('35');
    expect(Number(await focalSlider.inputValue())).toBeGreaterThan(50);

    // 0 秒倒數即時錄製並驗證選單／橫向全螢幕於錄製中停用防誤觸
    await studio.button('0秒').click();
    await studio.button('錄製').click();
    await expect(page.getByTestId('viewfinder-rec-indicator')).toBeVisible();
    await expect(studio.button('選單')).toBeDisabled();
    await expect(studio.button('橫向全螢幕')).toBeDisabled();

    // 錄製期間繼續推動搖桿
    await page.mouse.move(joyBox.x + joyBox.width / 2, joyBox.y + joyBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(joyBox.x + joyBox.width / 2, joyBox.y + 4, { steps: 3 });
    await page.waitForTimeout(300);
    await page.mouse.up();

    await studio.button('停止').click();
    await expect(page.getByTestId('viewfinder-post-take')).toBeVisible();

    await studio.button('選單').click();
    const saved = JSON.parse(fs.readFileSync(await studio.download(() => studio.button('存檔').click()), 'utf8'));
    const keys = saved.cameras[0].keys;
    expect(keys.length).toBeGreaterThanOrEqual(2);
    expect(keys[0].position[1]).toBeCloseTo(2.4, 1);
    expect(keys[0].focal).toBeGreaterThan(50);
    expect(keys.at(-1)!.position[2]).toBeLessThan(keys[0].position[2]);
  });

  test('模擬 iOS requestPermission 拒絕時顯示引導提示並自動退回純觸控模式完成取景與存檔', async ({ studio, page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(DeviceOrientationEvent, 'requestPermission', {
        configurable: true,
        value: () => Promise.resolve('denied'),
      });
    });
    await studio.visit();
    await openInMobile(
      page,
      makeFixture({
        frames: 24,
        camera: { position: [0, 1.2, 5.6], target: [0, 1.2, 2.6], focal: 40 },
      }),
    );

    await studio.button('進入取景模式').click();
    await expect(page.getByTestId('viewfinder-mode-badge')).toHaveText('觸控');
    await expect(page.getByTestId('viewfinder-permission-notice')).toContainText('Safari');
    await expect(page.getByTestId('viewfinder-permission-notice')).toContainText('純觸控模式');
    // 純觸控模式不顯示 3DoF 防手震切換
    await expect(page.getByRole('group', { name: '防手震' })).toBeHidden();

    // 使用高度條與單指觸控轉向並錄製存檔
    await page.getByRole('slider', { name: '機位高度' }).fill('1.8');
    const vpBox = (await page.getByTestId('viewfinder-viewport').boundingBox())!;
    await page.mouse.move(vpBox.x + vpBox.width / 2, vpBox.y + vpBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(vpBox.x + vpBox.width / 2 + 70, vpBox.y + vpBox.height / 2, { steps: 4 });
    await page.mouse.up();

    await studio.button('0秒').click();
    await studio.button('錄製').click();
    await page.waitForTimeout(250);
    await studio.button('停止').click();

    await studio.button('選單').click();
    const saved = JSON.parse(fs.readFileSync(await studio.download(() => studio.button('存檔').click()), 'utf8'));
    const keys = saved.cameras[0].keys;
    expect(keys.length).toBeGreaterThanOrEqual(2);
    expect(keys[0].position[1]).toBeCloseTo(1.8, 1);
    expect(keys[0].target[0]).toBeGreaterThan(0.5);
  });

  test('WebXR 不可用、isSessionSupported 為 false 或 requestSession 失敗時無縫降級至 3DoF 並顯示提示', async ({ studio, page }) => {
    // 1) navigator.xr 不存在
    await page.addInitScript(() => {
      Object.defineProperty(Navigator.prototype, 'xr', { configurable: true, get: () => undefined });
    });
    await studio.visit();
    await openInMobile(page, makeFixture({ frames: 24 }));
    await studio.button('進入取景模式').click();
    await expect(page.getByTestId('viewfinder-mode-badge')).toHaveText('3DoF');
    await expect(page.getByTestId('viewfinder-permission-notice')).toContainText('6DoF');
    await expect(page.getByTestId('viewfinder-permission-notice')).toContainText('3DoF');
    await page.getByTestId('viewfinder-permission-notice').getByRole('button', { name: '關閉' }).click();
    await expect(page.getByTestId('viewfinder-permission-notice')).toBeHidden();

    // 2) isSessionSupported('immersive-ar') 回傳 false
    await page.addInitScript(() => {
      Object.defineProperty(Navigator.prototype, 'xr', {
        configurable: true,
        get: () => ({
          isSessionSupported: async () => false,
          requestSession: async () => {
            throw new Error('should not call requestSession when unsupported');
          },
        }),
      });
    });
    await studio.visit();
    await openInMobile(page, makeFixture({ frames: 24 }));
    await studio.button('進入取景模式').click();
    await expect(page.getByTestId('viewfinder-mode-badge')).toHaveText('3DoF');
    await expect(page.getByTestId('viewfinder-permission-notice')).toContainText('3DoF');

    // 3) isSessionSupported('immersive-ar') 為 true 但 requestSession 拒絕，降級後仍可正常 3DoF 操作與錄製存檔
    await page.addInitScript(() => {
      Object.defineProperty(Navigator.prototype, 'xr', {
        configurable: true,
        get: () => ({
          isSessionSupported: async (mode: string) => mode === 'immersive-ar',
          requestSession: async () => Promise.reject(new DOMException('Permission denied', 'NotAllowedError')),
        }),
      });
    });
    await studio.visit();
    await openInMobile(
      page,
      makeFixture({
        frames: 24,
        camera: { position: [0, 1.2, 5.6], target: [0, 1.2, 2.6], focal: 40 },
      }),
    );
    await studio.button('進入取景模式').click();
    await expect(page.getByTestId('viewfinder-mode-badge')).toHaveText('3DoF');
    await expect(page.getByTestId('viewfinder-permission-notice')).toContainText('3DoF');
    await expect(page.getByTestId('viewfinder-joystick')).toBeVisible();
    await expect(page.getByTestId('viewfinder-height-slider')).toBeVisible();
    await studio.button('0秒').click();
    await studio.button('錄製').click();
    await page.waitForTimeout(200);
    await studio.button('停止').click();
    await studio.button('選單').click();
    const saved = JSON.parse(fs.readFileSync(await studio.download(() => studio.button('存檔').click()), 'utf8'));
    expect(saved.cameras[0].keys.length).toBeGreaterThanOrEqual(2);
  });
});
