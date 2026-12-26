import { PerspectiveCamera, Vector3 } from 'three';
import { Studio, camera, decode, expect, key, light, makeFixture, mannequin, motion, prop, test, type Rgb } from './studio';

const isRed = ([r, g, b]: Rgb) => r > 60 && r > g * 2.2 && r > b * 2.2;

test('載入後顯示白棚、一個假人與三盞燈，並輸出乾淨的 PNG', async ({ studio, page }, info) => {
  await expect(page.getByTestId('stats')).toHaveText('WebGPU');
  const backend = await page.getByTestId('stats').textContent();
  info.annotations.push({ type: '算圖後端', description: backend ?? '' });
  console.log(`算圖後端：${backend}`);

  const p = await studio.save();
  expect([p.set, p.mannequins.length, p.lights.length]).toEqual(['white', 1, 3]);

  const image = await studio.picture('打光', [960, 540]);
  expect([image.width, image.height]).toEqual([960, 540]);
  const body = image.bounds(isRed);
  expect(Math.abs(body.cx - 480)).toBeLessThan(40);
  expect(body.height).toBeGreaterThan(300);
  // 選取環、把手與燈具圖示都是飽和的橘、綠、藍色
  expect(image.bounds(([r, g, b]) => (g > r * 1.5 && g > 60) || (b > r * 1.5 && b > 60)).n).toBe(0);
  // 假人有受光面與背光面
  const reds = [...image.colors()].filter(([c]) => isRed([1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)) as Rgb));
  const values = reds.map(([c]) => parseInt(c.slice(1, 3), 16));
  expect(Math.max(...values) - Math.min(...values)).toBeGreaterThan(100);
});

test('WebGL 2 備援後端輸出與 WebGPU 相近的畫面', async ({ studio, page }) => {
  const fixture = makeFixture({ mannequins: [mannequin('甲', { position: [0.6, 0, 0] })], props: [prop('箱', { position: [-0.8, 0.5, 0] })] });
  const shots = async () => [await studio.picture('打光'), await studio.picture('角色色塊'), await studio.picture('深度')];
  await studio.open(fixture);
  const gpu = await shots();
  await studio.visit('?backend=webgl');
  await expect(page.getByTestId('stats')).toHaveText('WebGL 2');
  await studio.open(fixture);
  const gl = await shots();
  gpu.forEach((g, i) => expect(g.difference(gl[i])).toBeLessThan(2));
});

test('瀏覽器不支援時顯示說明', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'gpu', { value: undefined });
    HTMLCanvasElement.prototype.getContext = () => null;
  });
  await page.goto('/');
  await expect(page.getByRole('alert')).toContainText('最新版的桌面版 Chrome 或 Edge');
});

/** 編輯視角的初始相機，用來換算棚內座標在畫布上的位置。 */
async function onCanvas(studio: Studio, at: [number, number, number]) {
  const box = (await studio.page.getByTestId('editor-view').boundingBox())!;
  const camera = new PerspectiveCamera(45, box.width / box.height);
  camera.position.set(4.6, 3.4, 6.4);
  camera.lookAt(0, 1, 0);
  camera.updateMatrixWorld();
  const v = new Vector3(...at).project(camera);
  return { x: box.x + ((v.x + 1) / 2) * box.width, y: box.y + ((1 - v.y) / 2) * box.height };
}

test('清單、畫布與參數面板的選取一致；拖曳與數值輸入都會改變輸出，並可復原', async ({ studio, page }) => {
  await studio.open(makeFixture({ mannequins: [mannequin('甲'), mannequin('乙', { position: [1.4, 0, 0], roleColor: '#2050e0' })] }));
  const chest = await onCanvas(studio, [1.4, 1.2, 0]);
  // 假人模型載入完成後才點得到
  await expect(async () => {
    await page.mouse.click(chest.x, chest.y);
    await expect(studio.item('乙')).toHaveAttribute('aria-pressed', 'true', { timeout: 300 });
  }).toPass();
  await expect(studio.field('名稱')).toHaveValue('乙');

  const empty = await onCanvas(studio, [-2.5, 2.5, -3]);
  await page.mouse.click(empty.x, empty.y);
  await expect(studio.right).toContainText('選取物件');

  await studio.item('甲').click();
  await expect(studio.field('名稱')).toHaveValue('甲');
  const before = (await studio.picture('角色色塊')).bounds(isRed);

  // 拖曳把手中心：移動過程包含許多步，但只算一個復原步驟
  const from = await onCanvas(studio, [0, 0, 0]);
  await page.mouse.move(from.x, from.y);
  await page.waitForTimeout(150);
  await page.mouse.down();
  for (let i = 1; i <= 20; i++) {
    await page.mouse.move(from.x - i * 5, from.y);
    await page.waitForTimeout(80);
  }
  await page.mouse.up();
  const x = Number(await studio.field('位置 X').inputValue());
  expect(x).toBeLessThan(-0.3);
  const dragged = (await studio.picture('角色色塊')).bounds(isRed);
  expect(dragged.cx).toBeLessThan(before.cx - 20);

  await studio.button('復原').click();
  await expect(studio.field('位置 X')).toHaveValue('0');
  await expect(studio.button('復原')).toBeDisabled();
  await studio.button('重做').click();
  await expect(studio.field('位置 X')).toHaveValue(String(x));
  await studio.button('復原').click();

  // 旋轉可以超過 90 度：沿著把手的 Y 軸圓環拖曳
  await page.keyboard.press('e');
  const headings: number[] = [];
  const grab = await onCanvas(studio, [0.42, 0, 0.42]);
  await page.mouse.move(grab.x, grab.y);
  await page.waitForTimeout(150);
  await page.mouse.down();
  for (let i = 1; i <= 30; i++) {
    await page.mouse.move(grab.x + i * 14, grab.y - i * 3);
    headings.push(Number(await studio.field('面向°').inputValue()));
  }
  await page.mouse.up();
  expect(Math.max(...headings.map(Math.abs))).toBeGreaterThan(120);
  await studio.button('復原').click();
  await expect(studio.field('面向°')).toHaveValue('0');
  await page.keyboard.press('w');

  await studio.field('位置 X').fill('-1');
  const typed = await studio.picture('角色色塊');
  expect(typed.bounds(isRed).cx).toBeLessThan(before.cx - 60);
  const p = await studio.save();
  expect(p.mannequins[0].position).toEqual([-1, 0, 0]);
});

test('存檔後重新開啟，輸出相同', async ({ studio, page }) => {
  await studio.button('新增假人').click();
  await studio.item('假人 2').click();
  await studio.field('動作').selectOption({ label: '走路' });
  await studio.goTo(17);
  const before = await studio.picture('打光');
  const file = await studio.saveFile();
  await studio.visit();
  await studio.openFile(file);
  await expect(studio.item('假人 2')).toBeVisible();
  await studio.goTo(17);
  expect((await studio.picture('打光')).difference(before)).toBe(0);
  await expect(page.getByText('未存檔')).toBeHidden();
});

test('拒絕較新、損壞或無效的專案檔，且不影響目前專案', async ({ studio, page }) => {
  await studio.open(makeFixture());
  const good = makeFixture();
  const alert = page.getByRole('alert');
  const cases: [string, RegExp][] = [
    [JSON.stringify({ ...good, version: 99 }), /較新的 OptiSet/],
    ['not json', /不是有效的/],
    [JSON.stringify({ ...good, lights: [{ id: 'x' }] }), /損壞/],
    [JSON.stringify({ ...good, mannequins: [mannequin('丙', { roleColor: 'url(https://example.com/x.png)' })] }), /不是有效的顏色/],
    [JSON.stringify({ ...good, mannequins: [mannequin('丙', { motions: motion('不存在') })] }), /找不到/],
    [JSON.stringify({ ...good, mannequins: Array.from({ length: 5 }, (_, i) => mannequin(`${i}`)) }), /超過上限/],
    [
      JSON.stringify({ ...good, mannequins: [mannequin('丙', { motions: [...motion('idle-a', { start: 12 }), ...motion('idle-a', { id: 's1', start: 12 })] })] }),
      /必須在前一段之後開始/,
    ],
    [
      JSON.stringify({ ...good, mannequins: [mannequin('丙', { motions: [...motion('idle-a', { start: 12 }), ...motion('idle-a', { id: 's1' })] })] }),
      /必須在前一段之後開始/,
    ],
    [JSON.stringify({ ...good, mannequins: [mannequin('丙', { motions: [] })] }), /至少要有一段動作/],
    [JSON.stringify({ ...good, mannequins: [mannequin('丙', { presence: [{ start: 10, end: 10 }] })] }), /結束必須在開始之後/],
    [JSON.stringify(makeFixture({ cuts: [{ id: 'c1', frame: 12, cameraId: 'cam-x' }] })), /切換\[0\]\.cameraId/],
    [JSON.stringify(makeFixture({ cameras: ['a', 'b', 'c', 'd'].map((id) => camera(id)) })), /機位數量必須是 1 到 3/],
  ];
  for (const [text, message] of cases) {
    await studio.openText('bad.json', text);
    await expect(alert).toContainText(message);
    await alert.getByRole('button', { name: '關閉' }).click();
    await expect(studio.item('甲')).toBeVisible();
  }
});

test('有未存檔變更時，離開前會提醒', async ({ studio, page }) => {
  await studio.button('新增假人').click();
  await expect(page.getByText('未存檔')).toBeVisible();
  const asked = page.waitForEvent('dialog');
  const reload = page.reload().catch(() => {});
  const dialog = await asked;
  expect(dialog.type()).toBe('beforeunload');
  await dialog.accept();
  await reload;
});

test('四種棚景會改變輸出背景', async ({ studio, page }) => {
  await studio.open(makeFixture());
  const corner = async (name: string) => {
    await page.getByRole('radio', { name }).click();
    return (await studio.picture('打光')).at(60, 330);
  };
  const [white, gray, black, green] = [await corner('白棚'), await corner('灰棚'), await corner('黑棚'), await corner('綠幕')];
  expect(white[1]).toBeGreaterThan(gray[1] + 20);
  expect(gray[1]).toBeGreaterThan(black[1] + 20);
  expect(green[1]).toBeGreaterThan(green[0] * 1.8);
});

test('道具可加入、調整、複製、刪除與復原，並投射陰影', async ({ studio, page }) => {
  await studio.open(makeFixture({ mannequins: [], lights: [light('主燈', { position: [-2.5, 3, 1] })] }));
  for (const kind of ['方塊', '圓柱', '球體']) {
    await studio.button(`新增${kind}`).click();
    await expect(studio.item(`${kind} 1`)).toBeVisible();
  }
  await studio.field('位置 X').fill('0');
  await studio.field('尺寸 高').fill('1.2');
  await studio.field('旋轉 Y').fill('30');
  await studio.right.getByRole('button', { name: '複製' }).click();
  await expect(studio.item('球體 2')).toBeVisible();
  await studio.right.getByRole('button', { name: '刪除' }).click();
  await expect(studio.item('球體 2')).toBeHidden();
  await studio.button('復原').click();
  await expect(studio.item('球體 2')).toBeVisible();
  const p = await studio.save();
  expect(p.props.find((o) => o.name === '球體 1')).toMatchObject({ rotation: [0, 30, 0], size: [0.5, 1.2, 0.5] });
  expect(p.props).toHaveLength(4);

  // 光從左上方來，方塊右側的地面變暗
  const scene = (props: ReturnType<typeof prop>[]) =>
    makeFixture({ mannequins: [], props, lights: [light('主燈', { position: [-2.5, 3, 1] })] });
  await studio.open(scene([]));
  const clear = await studio.picture('打光');
  await studio.open(scene([prop('箱', { size: [0.6, 1, 0.6] })]));
  const shaded = await studio.picture('打光');
  expect(page.isClosed()).toBe(false);
  expect(shaded.luma(0.58, 0.78, 0.66, 0.84)).toBeLessThan(clear.luma(0.58, 0.78, 0.66, 0.84) * 0.6);
});

test('燈光：上限、開關、對準、亮度、色溫與位置', async ({ studio, page }) => {
  await studio.open(makeFixture({ lights: [light('主燈'), light('補光', { kind: 'ambient', lumens: 300 })] }));
  const base = await studio.picture('打光');
  await studio.item('主燈').click();
  await studio.field('亮度lm').fill('12000');
  const bright = await studio.picture('打光');
  expect(bright.luma()).toBeGreaterThan(base.luma() * 1.2);

  const tint = async (kelvin: string) => {
    await studio.field('色溫K').fill(kelvin);
    const [r, , b] = (await studio.picture('打光')).at(320, 345);
    return r / b;
  };
  const warm = await tint('2800');
  const neutral = await tint('5600');
  expect(warm).toBeGreaterThan(neutral * 1.3);
  expect(await tint('10000')).toBeLessThan(neutral * 0.95);
  expect(neutral).toBeGreaterThan(0.93);
  expect(neutral).toBeLessThan(1.07);

  await studio.field('光束角°').fill('15');
  const narrow = await studio.picture('打光');
  expect(narrow.luma()).toBeLessThan(bright.luma() * 0.8);
  await studio.field('光束角°').fill('70');
  await studio.field('光色').selectOption({ label: '顏色' });
  await studio.right.locator('input[type=color]').fill('#0040ff');
  const blue = (await studio.picture('打光')).at(320, 345);
  expect(blue[2]).toBeGreaterThan(blue[0] * 1.5);

  await page.getByRole('switch', { name: '主燈開關' }).click();
  const off = await studio.picture('打光');
  expect(off.luma()).toBeLessThan(base.luma() * 0.7);
  await page.getByRole('switch', { name: '主燈開關' }).click();

  await studio.right.getByRole('button', { name: '複製' }).click();
  await expect(studio.item('主燈 2')).toBeVisible();
  for (const kind of ['聚光燈', '柔光箱', '環境補光']) await studio.button(`新增${kind}`).click();
  await expect(page.getByText('最多 6 盞燈')).toBeVisible();
  await expect(studio.button('新增聚光燈')).toBeDisabled();
  expect((await studio.save()).lights).toHaveLength(6);
});

test('燈具移到另一側時受光面與陰影換邊；可對準指定的假人；補光沒有陰影', async ({ studio }) => {
  const scene = (lights: ReturnType<typeof light>[], props = [prop('柱', { kind: 'cylinder', position: [0, 0.8, 0], size: [0.6, 1.6, 0.6] })]) =>
    makeFixture({ mannequins: [], props, lights });
  await studio.open(scene([light('主燈', { position: [-3, 2, 1.5] })]));
  const left = await studio.picture('打光');
  await studio.item('主燈').click();
  await studio.field('位置 X').fill('3');
  await studio.page.waitForTimeout(100);
  const right = await studio.picture('打光');
  const [l, r] = [[0.47, 0.4, 0.49, 0.6], [0.51, 0.4, 0.53, 0.6]] as [number, number, number, number][];
  expect(left.luma(...l)).toBeGreaterThan(left.luma(...r) * 1.3);
  expect(right.luma(...r)).toBeGreaterThan(right.luma(...l) * 1.3);

  const ambient = [light('補光', { kind: 'ambient', lumens: 4000 })];
  await studio.open(scene(ambient, []));
  const without = await studio.picture('打光');
  await studio.open(scene(ambient));
  const withProp = await studio.picture('打光');
  expect(Math.abs(withProp.luma(0.6, 0.75, 0.9, 0.95) - without.luma(0.6, 0.75, 0.9, 0.95))).toBeLessThan(0.5);

  await studio.open(makeFixture({ mannequins: [mannequin('甲', { position: [-1.5, 0, 0] }), mannequin('乙', { position: [1.5, 0, 0] })], lights: [light('主燈', { beamAngle: 20, position: [0, 3, 3] })] }));
  await studio.item('主燈').click();
  await studio.field('對準').selectOption({ label: '甲' });
  const atLeft = await studio.picture('打光');
  await studio.field('對準').selectOption({ label: '乙' });
  const atRight = await studio.picture('打光');
  expect(atLeft.luma(0, 0, 0.5, 1)).toBeGreaterThan(atLeft.luma(0.5, 0, 1, 1) * 1.5);
  expect(atRight.luma(0.5, 0, 1, 1)).toBeGreaterThan(atRight.luma(0, 0, 0.5, 1) * 1.5);
});

test('柔光箱越大，陰影邊緣越柔；重複輸出完全相同', async ({ studio }) => {
  const edge = async (size: number) => {
    await studio.open(
      makeFixture({
        mannequins: [],
        props: [prop('板', { position: [0, 1, 0], size: [0.5, 0.1, 6] })],
        lights: [light('柔', { kind: 'softbox', position: [0, 3, 0.01], target: [0, 0, 0], width: size, height: size, lumens: 9000 })],
        camera: { position: [0, 7, 0.5], target: [0, 0, 0], focal: 50 },
      }),
    );
    const image = await studio.picture('打光', [960, 540]);
    // 由板子右緣往外，陰影從暗到亮所跨越的寬度
    const row = Array.from({ length: 300 }, (_, i) => image.at(540 + i, 270)[1]);
    const max = Math.max(...row);
    const min = Math.min(...row.slice(0, 80));
    const first = (k: number) => row.findIndex((v, i) => v > min + (max - min) * k && i > row.indexOf(min));
    return { width: first(0.9) - first(0.1), image };
  };
  const small = await edge(0.2);
  const large = await edge(1.6);
  expect(large.width).toBeGreaterThan(small.width * 2);
  expect((await edge(1.6)).image.difference(large.image)).toBe(0);
});

test('相機：切換視角、焦距、直式與輸出格式', async ({ studio, page }) => {
  await studio.open(makeFixture());
  await studio.button('編輯視角').click();
  await expect(page.getByTestId('camera-view')).toBeHidden();
  await studio.button('相機視角').click();
  await expect(page.getByTestId('editor-view')).toBeHidden();
  await studio.button('並排').click();

  const before = await studio.picture('角色色塊');
  // 旋轉編輯視角不影響相機視角
  const box = (await page.getByTestId('editor-view').boundingBox())!;
  await page.mouse.move(box.x + 60, box.y + 60);
  await page.mouse.down();
  await page.mouse.move(box.x + 260, box.y + 160, { steps: 5 });
  await page.mouse.up();
  const after = await studio.picture('角色色塊');
  expect(after.difference(before)).toBe(0);

  await studio.item('機位 A').click();
  await studio.field('焦距mm').fill('80');
  const zoomed = (await studio.picture('角色色塊')).bounds(isRed);
  expect(zoomed.n).toBeGreaterThan(before.bounds(isRed).n * 2);
  await studio.field('焦距mm').fill('40');

  await studio.field('方向').selectOption({ label: '直式' });
  const view = (await page.getByTestId('camera-view').boundingBox())!;
  expect(view.height / view.width).toBeCloseTo(16 / 9, 1);
  const file = await studio.output({ passes: ['打光'], kind: '單張圖片', size: [4000, 1080], format: 'JPG' });
  expect(file).toMatch(/\.jpg$/);
  const image = decode(file)[0];
  expect(image.height).toBeLessThanOrEqual(1920);
  expect(image.width).toBeLessThanOrEqual(1080);
  expect(image.height).toBeGreaterThan(image.width);
});

test('關鍵影格運鏡：首尾構圖正確、可編輯並可復原', async ({ studio, page }) => {
  await studio.open(makeFixture({ frames: 49 }));
  await page.getByLabel('套用運鏡').selectOption({ label: '推近' });
  await expect(page.getByRole('button', { name: /^關鍵影格/ })).toHaveCount(2);
  const at = async (frame: number) => {
    await studio.goTo(frame);
    return (await studio.picture('角色色塊')).bounds(isRed).height;
  };
  const [first, middle, last] = [await at(0), await at(24), await at(48)];
  expect(middle).toBeGreaterThan(first * 1.05);
  expect(last).toBeGreaterThan(middle * 1.05);

  await studio.goTo(24);
  await studio.button('新增關鍵影格').click();
  await expect(page.getByRole('button', { name: /^關鍵影格/ })).toHaveCount(3);
  // 拖曳關鍵影格到新的時間點
  const mark = (await page.getByRole('button', { name: '關鍵影格 24' }).boundingBox())!;
  await page.mouse.move(mark.x + 6, mark.y + 6);
  await page.mouse.down();
  await page.mouse.move(mark.x + 200, mark.y + 6, { steps: 8 });
  await page.mouse.up();
  const frames = (await studio.save()).cameras[0].keys.map((k) => k.frame);
  expect(frames[1]).toBeGreaterThan(26);
  await studio.button('復原').click();
  expect((await studio.save()).cameras[0].keys.map((k) => k.frame)).toEqual([0, 24, 48]);
  await studio.goTo(24);
  await studio.button('刪除關鍵影格').click();
  await expect(page.getByRole('button', { name: /^關鍵影格/ })).toHaveCount(2);
  for (const move of ['環繞', '橫移']) {
    await page.getByLabel('套用運鏡').selectOption({ label: move });
    const [{ keys }] = (await studio.save()).cameras;
    expect(keys.length).toBeGreaterThanOrEqual(2);
    expect(keys[0].position).not.toEqual(keys[keys.length - 1].position);
  }
});

test('有運鏡時，靠近相機的首尾格與固定鏡位的輸出一致', async ({ studio }) => {
  const near = { position: [1, 1.4, 3.5], target: [0, 1, 0], focal: 50 } as const;
  await studio.open(makeFixture({ frames: 30, camera: { keys: [key(0), key(29, { ...near, position: [...near.position], target: [...near.target] })] } }));
  await studio.goTo(29);
  const moved = await studio.picture('角色色塊');
  await studio.open(makeFixture({ frames: 30, camera: { ...near, position: [...near.position], target: [...near.target] } }));
  await studio.goTo(29);
  expect((await studio.picture('角色色塊')).difference(moved)).toBe(0);
});
