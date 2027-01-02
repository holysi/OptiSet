import { parseProject } from '../src/project/file';
import type { TemplateIndex } from '../src/project/templates';
import { expect, test } from './studio';

test('桌機可開啟載入樣板對話框、依分類篩選並載入多機位樣板，且支援未存檔確認', async ({ studio, page }) => {
  await studio.button('載入樣板').click();
  const dialog = page.getByRole('dialog', { name: '載入樣板' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('tab', { name: '全部（18）' })).toHaveAttribute('aria-selected', 'true');
  await expect(dialog.locator('article')).toHaveCount(18);

  // 切換分類篩選
  await dialog.getByRole('tab', { name: '對話與衝突張力' }).click();
  await expect(dialog.locator('article')).toHaveCount(3);
  await expect(dialog.getByTestId('template-card-shot-reverse-ots')).toBeVisible();

  // 載入「正反打與過肩鏡頭」
  await dialog.getByRole('button', { name: '載入正反打與過肩鏡頭' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByLabel('鏡頭段名稱')).toHaveValue('正反打與過肩鏡頭');
  await expect(page.locator('header')).not.toContainText('未存檔');

  const saved = await studio.save();
  expect(saved.mannequins.length).toBe(2);
  expect(saved.cameras.length).toBe(3);
  expect(saved.shot.cuts.length).toBe(3);
  expect(saved.shot.frames).toBe(144);

  // 修改鏡頭段名稱使專案變成未存檔；取消確認應保留目前專案
  await page.getByLabel('鏡頭段名稱').fill('我的修改');
  await expect(page.locator('header')).toContainText('未存檔');

  await studio.button('載入樣板').click();
  await expect(dialog).toBeVisible();
  page.once('dialog', (d) => d.dismiss());
  await dialog.getByRole('button', { name: '載入希區考克變焦' }).click();
  await expect(dialog).toBeVisible();
  await expect(page.getByLabel('鏡頭段名稱')).toHaveValue('我的修改');

  // 接受確認後應載入「希區考克變焦」
  page.once('dialog', (d) => d.accept());
  await dialog.getByRole('button', { name: '載入希區考克變焦' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByLabel('鏡頭段名稱')).toHaveValue('希區考克變焦');
  await expect(page.locator('header')).not.toContainText('未存檔');
});

test('全部 18 份樣板檔皆可透過靜態路徑讀取並通過 parseProject 驗證', async ({ page }) => {
  await page.goto('/');
  const indexRes = await page.request.get('/assets/templates/index.json');
  expect(indexRes.ok()).toBe(true);
  const index = (await indexRes.json()) as TemplateIndex;
  expect(index.categories).toHaveLength(6);
  expect(index.templates).toHaveLength(18);

  for (const t of index.templates) {
    const res = await page.request.get(`/assets/templates/${t.file}`);
    expect(res.ok(), `讀取失敗：${t.file}`).toBe(true);
    const parsed = parseProject(await res.text());
    expect(parsed.shot.name).toBe(t.name);
    expect(parsed.mannequins.length).toBe(t.stats.mannequins);
    expect(parsed.cameras.length).toBe(t.stats.cameras);
    expect(parsed.shot.frames).toBe(t.stats.frames);
  }
});

test('行動版啟動覆蓋層可載入樣板並更新鏡頭段資訊', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true });
  const page = await context.newPage();
  await page.addInitScript(() => {
    const orig = window.matchMedia.bind(window);
    window.matchMedia = (q: string) =>
      q.includes('pointer: coarse')
        ? ({ matches: true, media: q, onchange: null, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false } as MediaQueryList)
        : orig(q);
  });
  await page.goto('/');
  const overlay = page.getByTestId('mobile-startup-overlay');
  await expect(overlay).toBeVisible();

  await overlay.getByRole('button', { name: '載入樣板' }).click();
  const dialog = page.getByRole('dialog', { name: '載入樣板' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: '載入車輛行駛跟拍' }).click();
  await expect(dialog).toBeHidden();

  // 仍停留在行動啟動覆蓋層並顯示新樣板的名稱與機位資訊
  await expect(overlay).toBeVisible();
  await expect(page.getByTestId('mobile-shot-name')).toHaveText('車輛行駛跟拍');
  await expect(overlay).toContainText('120 格 · 2 個機位');
  await context.close();
});
