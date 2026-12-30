import fs from 'node:fs';
import { camera, decode, expect, light, makeFixture, mannequin, motion, prop, test, unzip, videoInfo, type Picture, type Rgb } from './studio';
import type { Move, Project } from '../src/project/types';

const RED = '#e02020';
const BLUE = '#2050e0';
const near = (hex: string, tolerance = 40) => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return (p: Rgb) => p.every((v, i) => Math.abs(v - c[i]) < tolerance);
};
const area = (image: Picture, hex: string) => image.bounds(near(hex)).n;
const move = (patch: Partial<Move>): Move => ({ id: 'v0', start: 0, end: null, to: [0, 0, 0], via: [], facing: 'follow', ...patch });

/** 左右各站一人；A 拍左邊的紅色，B 拍右邊的藍色。 */
const twoCameras = (patch: Parameters<typeof makeFixture>[0] = {}) =>
  makeFixture({
    frames: 24,
    mannequins: [mannequin('甲', { position: [-3, 0, 0], roleColor: RED }), mannequin('乙', { position: [3, 0, 0], roleColor: BLUE })],
    cameras: [
      camera('cam-a', { name: '機位 A', position: [-3, 1.2, 4], target: [-3, 0.9, 0] }),
      camera('cam-b', { name: '機位 B', position: [3, 1.2, 4], target: [3, 0.9, 0] }),
    ],
    ...patch,
  });
const cutAt = (frame: number, cameraId = 'cam-b') => ({ id: `c${frame}`, frame, cameraId });

test('依切換剪接：切換的那一格起換成另一個機位', async ({ studio }) => {
  await studio.open(twoCameras({ cuts: [cutAt(10)] }));
  const frames = decode(await studio.output({ passes: ['角色色塊'], size: [320, 180], format: 'MP4（H.264）', splitAtCuts: false }));
  expect(frames).toHaveLength(24);
  frames.forEach((f, i) => {
    const [red, blue] = [area(f, RED), area(f, BLUE)];
    if (i < 10) expect(red, `第 ${i} 格`).toBeGreaterThan(blue + 200);
    else expect(blue, `第 ${i} 格`).toBeGreaterThan(red + 200);
  });
});

test('在切換點分檔與每個機位各一份，都附接合清單', async ({ studio }, info) => {
  await studio.open(twoCameras({ cuts: [cutAt(10)] }));
  const split = unzip(await studio.output({ passes: ['角色色塊'], size: [320, 180], format: 'MP4（H.264）', splitAtCuts: true }), info.outputPath('split'));
  expect(split.map((f) => f.name)).toEqual(['測試鏡頭_接合清單.csv', '測試鏡頭_段01_機位 A_角色色塊.mp4', '測試鏡頭_段02_機位 B_角色色塊.mp4']);
  expect(split.slice(1).map((f) => videoInfo(f.file).frames)).toEqual([10, 14]);
  expect(fs.readFileSync(split[0].file, 'utf8').split('\r\n')[2]).toContain('"段02_機位 B","機位 B","0.417","0.958","14","0","0"');
  const each = unzip(await studio.output({ passes: ['角色色塊'], size: [320, 180], format: 'MP4（H.264）', content: '每個機位各一份' }), info.outputPath('each'));
  expect(each.slice(1).map((f) => videoInfo(f.file).frames)).toEqual([24, 24]);
  for (const f of decode(each[2].file)) expect(area(f, BLUE)).toBeGreaterThan(200);
});

test('新增機位、按數字鍵切換、刪除機位並可復原', async ({ studio, page }) => {
  await studio.open(makeFixture({ frames: 48 }));
  await studio.button('新增機位').click();
  await expect(studio.item('機位 B')).toBeVisible();
  await studio.goTo(20);
  await page.getByLabel('目前格').press('Enter');
  await page.keyboard.press('2');
  let saved = await studio.save();
  const [a, b] = saved.cameras.map((c) => c.id);
  expect(saved.shot).toMatchObject({ opening: a, cuts: [{ frame: 20, cameraId: b }] });
  await studio.goTo(30);
  await page.getByLabel('目前格').press('Enter');
  await page.keyboard.press('1');
  await studio.goTo(20);
  await page.getByLabel('目前格').press('Enter');
  // 改回同一個機位的切換是多餘的，會一併移除
  await page.keyboard.press('1');
  expect((await studio.save()).shot.cuts).toEqual([]);
  await studio.button('復原').click();
  expect((await studio.save()).shot.cuts.map((c) => c.frame)).toEqual([20, 30]);
  await studio.item('機位 A').click();
  await studio.right.getByRole('button', { name: '刪除機位' }).click();
  saved = await studio.save();
  expect(saved.cameras.map((c) => c.name)).toEqual(['機位 B']);
  expect(saved.shot).toMatchObject({ opening: b, cuts: [] });
});

test('播放中現場切換算一個復原步驟', async ({ studio, page }) => {
  await studio.open(twoCameras({ frames: 240 }));
  await studio.button('播放').click();
  for (const k of ['2', '1', '2']) {
    await page.waitForTimeout(700);
    await page.locator('body').press(k);
  }
  await studio.button('暫停').click();
  expect((await studio.save()).shot.cuts).toHaveLength(3);
  await studio.button('復原').click();
  expect((await studio.save()).shot.cuts).toHaveLength(0);
});

test('假人與道具只在設定的時段出現；燈具依時段開關', async ({ studio }) => {
  const project = makeFixture({
    frames: 24,
    mannequins: [mannequin('甲', { roleColor: RED, presence: [{ start: 6, end: 12 }, { start: 18, end: 24 }] })],
    props: [prop('箱', { position: [1.4, 0.5, 0], presence: [{ start: 12, end: 24 }] })],
    lights: [light('主燈', { presence: [{ start: 12, end: 24 }] }), light('補光', { kind: 'ambient', lumens: 700 })],
  });
  await studio.open(project);
  const video = async (pass: '角色色塊' | '骨架' | '打光') => decode(await studio.output({ passes: [pass], size: [640, 360], format: 'MP4（H.264）' }));
  const present = (i: number) => (i >= 6 && i < 12) || i >= 18;
  const [roles, skeleton] = [await video('角色色塊'), await video('骨架')];
  roles.forEach((f, i) => expect(area(f, RED) > 200, `色塊第 ${i} 格`).toBe(present(i)));
  skeleton.forEach((f, i) => expect(f.luma() > 0.2, `骨架第 ${i} 格`).toBe(present(i)));
  const lit = await video('打光');
  expect(lit[12].luma()).toBeGreaterThan(lit[11].luma() + 10);

  // 深度：道具出現前後，道具所在的區域才有差別
  await studio.goTo(11);
  const before = await studio.picture('深度');
  await studio.goTo(12);
  const after = await studio.picture('深度');
  expect(after.luma(0.66, 0.5, 0.78, 0.75)).toBeGreaterThan(before.luma(0.66, 0.5, 0.78, 0.75) + 10);
});

test('不在場的假人沒有陰影，與從未存在的畫面相同', async ({ studio }) => {
  const other = mannequin('乙', { position: [1.2, 0, 0], roleColor: BLUE });
  await studio.open(makeFixture({ mannequins: [mannequin('甲', { presence: [{ start: 10, end: 20 }] }), other] }));
  const absent = await studio.picture('打光');
  await studio.open(makeFixture({ mannequins: [other] }));
  expect(absent.difference(await studio.picture('打光'))).toBeLessThan(0.05);
});

test('走到這裡：點地面就新增一次位移', async ({ studio, page }) => {
  await studio.open(makeFixture({ frames: 120, mannequins: [mannequin('甲', { position: [-1, 0, 0] })] }));
  await studio.item('甲').click();
  await studio.goTo(6);
  await studio.right.getByRole('button', { name: '走到這裡' }).click();
  const view = (await page.getByTestId('editor-view').boundingBox())!;
  await page.mouse.click(view.x + view.width * 0.62, view.y + view.height * 0.72);
  const [placed] = (await studio.save()).mannequins[0].moves;
  expect(placed).toMatchObject({ start: 6, end: null, via: [], facing: 'follow' });
  expect(Math.hypot(placed.to[0] + 1, placed.to[2])).toBeGreaterThan(0.5);
});

/** 貼近地面的高度內，每塊顏色的右緣；著地的腳尖一定在其中。 */
const toes = (f: Picture) => {
  const match = near(RED);
  const floor = f.bounds(match).y1;
  const edges = new Set<number>();
  // 兩腳遠近不同，在畫面上的高度差約 8 像素
  for (let y = floor - 10; y <= floor; y++) {
    for (let x = 0; x < f.width - 1; x++) if (match(f.at(x, y)) && !match(f.at(x + 1, y))) edges.add(x);
  }
  return [...edges];
};

test('位移期間隨時有一隻腳固定在地上，並準時抵達目的地', async ({ studio }) => {
  /** 沒有任何腳尖停在原地的格；身體每格約移動 8 像素。 */
  const slides = async (motionId: string) => {
    await studio.open(
      makeFixture({
        frames: 96,
        // 從側面貼近地面拍，腳的前後移動就是畫面的左右移動
        camera: { position: [0, 0.4, 7], target: [0, 0.4, 0], focal: 40 },
        mannequins: [
          mannequin('甲', { position: [-1.4, 0, 0], heading: 90, roleColor: RED, motions: motion(motionId), moves: [move({ start: 12, end: 84, to: [1.4, 0, 0] })] }),
        ],
      }),
    );
    const frames = decode(await studio.output({ passes: ['角色色塊'], size: [1280, 720], format: 'MP4（H.264）' }));
    const contacts = frames.map(toes);
    const stays = (x: number, i: number) => contacts[i].some((v) => Math.abs(v - x) <= 1);
    const sliding = [];
    for (let i = 13; i < 83; i++) if (!contacts[i].some((x) => stays(x, i - 1) && stays(x, i + 1))) sliding.push(i);
    return { frames, sliding };
  };
  const { frames, sliding } = await slides('walk');
  // 起步時兩腳在側面重疊約 4 格，看不到著地的腳尖
  expect(sliding.length).toBeLessThanOrEqual(5);
  const centre = (i: number) => frames[i].bounds(near(RED)).cx;
  expect(centre(48) - centre(0)).toBeGreaterThan(200);
  expect(centre(90) - centre(48)).toBeGreaterThan(200);
  expect(frames[90].difference(frames[86])).toBeLessThan(1);
  // 舞蹈不固定雙腳，用來確認上面的檢查抓得到滑動
  expect((await slides('dance-simple')).sliding.length).toBeGreaterThan(20);
});

test('動作段：切換前後各做各的動作，中間平順過渡', async ({ studio }) => {
  const idle = motion('idle-a')[0];
  const dance = motion('dance-charleston')[0];
  const chain = (blend: number) => [idle, { ...dance, id: 's1', start: 12, blend }];
  const at = async (motions: Project['mannequins'][number]['motions'], frame: number) => {
    await studio.open(makeFixture({ frames: 36, mannequins: [mannequin('甲', { motions })] }));
    await studio.goTo(frame);
    return studio.picture('角色色塊');
  };
  expect((await at(chain(0.3), 11)).difference(await at([idle], 11))).toBe(0);
  const alone = await at([{ ...dance, start: 12 }], 30);
  expect((await at(chain(0.3), 30)).difference(alone)).toBe(0);
  const cut = await at(chain(0), 12);
  const blended = await at(chain(0.3), 12);
  expect(blended.difference(await at([idle], 12))).toBeLessThan(cut.difference(await at([idle], 12)));
});

test('道具拿在手上時跟著手移動，放開後停在原地', async ({ studio }) => {
  const project = makeFixture({
    frames: 96,
    set: 'black',
    camera: { position: [0, 1, 7], target: [0, 1, 0], focal: 40 },
    mannequins: [mannequin('甲', { position: [-1.4, 0, 0], moves: [move({ start: 0, end: 72, to: [1.4, 0, 0] })] })],
    props: [
      prop('球', {
        kind: 'sphere', color: '#00ff00', size: [0.25, 0.25, 0.25], position: [-1.4, 1, 0.6],
        holds: [{ id: 'h0', start: 12, end: 48, mannequinId: '甲', hand: 'right', offset: [0, 0, 0], rotation: [0, 0, 0] }],
      }),
    ],
  });
  await studio.open(project);
  const frames = decode(await studio.output({ passes: ['打光'], size: [640, 360], format: 'MP4（H.264）' }));
  const x = frames.map((f) => f.bounds(([r, g, b]) => g > 60 && g > r * 1.6 && g > b * 1.6)).map((b) => (b.n > 20 ? b.cx : NaN));
  expect(Math.abs(x[11] - x[0])).toBeLessThan(2);
  expect(x[47]).toBeGreaterThan(x[13] + 60);
  expect(Math.abs(x[90] - x[50])).toBeLessThan(2);
});

test('機位跟拍與注視：假人走動時留在畫面中央', async ({ studio }) => {
  const shot = (track: 'aim' | 'follow' | null) =>
    makeFixture({
      frames: 72,
      camera: { track: track && { mannequinId: '甲', mode: track } },
      mannequins: [mannequin('甲', { roleColor: RED, moves: [move({ start: 0, end: 60, to: [1.8, 0, 0] })] })],
    });
  const centre = async (track: 'aim' | 'follow' | null) => {
    await studio.open(shot(track));
    await studio.goTo(66);
    return (await studio.picture('角色色塊')).bounds(near(RED)).cx;
  };
  expect(await centre(null)).toBeGreaterThan(420);
  expect(Math.abs((await centre('follow')) - 320)).toBeLessThan(25);
  expect(Math.abs((await centre('aim')) - 320)).toBeLessThan(25);
});

test('連續畫面超過每檔上限時自動分檔並重疊，重疊處畫面相同', async ({ studio }, info) => {
  await studio.open(makeFixture({ frames: 150, mannequins: [mannequin('甲', { motions: motion('dance-charleston') })] }));
  const files = unzip(await studio.output({ passes: ['深度'], preset: 'Wan 2.2 Fun Control', format: 'MP4（H.264）', maxFrames: 57 }), info.outputPath());
  const videos = files.filter((f) => f.name.endsWith('.mp4'));
  expect(videos.map((f) => f.name)).toEqual(['測試鏡頭_01_深度.mp4', '測試鏡頭_02_深度.mp4']);
  const [first, second] = videos.map((f) => decode(f.file));
  // 150 格（24 fps）換算成 16 fps 是 100 格；最後一檔把起點往前拉到第 43 格
  expect([first.length, second.length]).toEqual([57, 57]);
  expect(first[43].difference(second[0])).toBeLessThan(1.5);
  expect(first[56].difference(second[13])).toBeLessThan(1.5);
  expect(first[43].difference(second[8])).toBeGreaterThan(first[43].difference(second[0]) * 2);
});

test('H3 與 Wan 預設在同一檔內切換，不分檔', async ({ studio }) => {
  await studio.open(twoCameras({ frames: 96, cuts: [cutAt(48)] }));
  const wan = await studio.setOutput({ passes: ['角色色塊'], preset: 'Wan 2.2 Fun Control' });
  await expect(wan.getByLabel('切換點分檔')).not.toBeChecked();
  const file = await studio.output({ passes: ['角色色塊'], preset: 'MiniMax H3', format: 'MP4（H.264）' });
  expect(file).toMatch(/\.mp4$/);
  const frames = decode(file);
  expect(area(frames[47], RED)).toBeGreaterThan(area(frames[47], BLUE) + 2000);
  expect(area(frames[48], BLUE)).toBeGreaterThan(area(frames[48], RED) + 2000);
});

test('切換點之間太短時，由同一機位多拍到可生成的格數', async ({ studio }, info) => {
  await studio.open(twoCameras({ frames: 96, cuts: [cutAt(48)] }));
  const files = unzip(await studio.output({ passes: ['角色色塊'], preset: 'MiniMax H3', format: 'MP4（H.264）', splitAtCuts: true }), info.outputPath());
  const [list, a, b] = files;
  expect(fs.readFileSync(list.file, 'utf8')).toContain('"124","0","76"');
  const frames = decode(a.file);
  expect(frames).toHaveLength(124);
  // 多拍的部分仍是機位 A，不會跨過切換
  expect(area(frames[100], RED)).toBeGreaterThan(area(frames[100], BLUE) + 2000);
  expect(videoInfo(b.file).frames).toBe(124);
});

test('補格時整段都在的物件不會消失，之後才開始的內容不生效', async ({ studio }) => {
  const project = makeFixture({
    frames: 30,
    mannequins: [mannequin('甲', { roleColor: RED, presence: [{ start: 0, end: 30 }], moves: [move({ start: 31, to: [9, 0, 0] })] })],
  });
  await studio.open(project);
  // 自訂沒有格數規定；H3 會把 30 格補到 39 格
  const frames = decode(await studio.output({ passes: ['角色色塊'], preset: 'MiniMax H3', format: 'MP4（H.264）' }));
  expect(frames.length).toBeGreaterThan(30);
  const first = frames[0].bounds(near(RED));
  const last = frames.at(-1)!.bounds(near(RED));
  expect(last.n).toBeGreaterThan(first.n * 0.9);
  expect(Math.abs(last.cx - first.cx)).toBeLessThan(10);
});

test('同名的機位各自輸出成不同的檔案', async ({ studio }, info) => {
  const project = twoCameras();
  for (const c of project.cameras) c.name = ' =1+1;=2';
  await studio.open(project);
  const files = unzip(await studio.output({ passes: ['角色色塊'], size: [320, 180], format: 'MP4（H.264）', content: '每個機位各一份' }), info.outputPath());
  expect(files.filter((f) => f.name.endsWith('.mp4'))).toHaveLength(2);
  // 名稱不可被試算表當成公式
  const list = fs.readFileSync(files.find((f) => f.name.endsWith('.csv'))!.file, 'utf8');
  expect(list).toContain(`"' =1+1；=2"`);
  expect(list).not.toMatch(/"\s*=/);
});

test('在路線上加入轉彎點有上限，存檔後仍可開啟；復原後不留下失效的選取', async ({ studio, page }) => {
  const via = Array.from({ length: 8 }, (_, i): [number, number, number] => [i * 0.3 - 1, 0, i % 2 ? 1 : 0.4]);
  await studio.open(makeFixture({ frames: 96, mannequins: [mannequin('甲', { moves: [move({ to: [2, 0, 1], via })] })] }));
  await studio.item('甲').click();
  await studio.right.getByRole('button', { name: /^第 0 到/ }).click();
  await studio.right.getByRole('button', { name: '刪除位移' }).click();
  expect((await studio.save()).mannequins[0].moves).toHaveLength(0);
  await studio.button('復原').click();
  expect((await studio.save()).mannequins[0].moves[0].via).toHaveLength(8);
  await studio.button('重做').click();
  // 沒有選取細項時，Delete 刪除的是假人
  await page.keyboard.press('Delete');
  expect((await studio.save()).mannequins).toHaveLength(0);
});

test('極端數值的專案檔可以開啟，不會讓程式停住', async ({ studio }) => {
  const project = makeFixture({ frames: 48, mannequins: [mannequin('甲', { height: 1e-9, moves: [move({ to: [1e12, 0, 0] })] })] });
  await studio.open(project);
  await studio.goTo(20);
  const saved = await studio.save();
  expect(saved.mannequins[0].height).toBeGreaterThan(0.5);
  expect(saved.mannequins[0].moves[0].to[0]).toBeLessThan(1e5);
});

test('時間軸：拖曳動作段與出現時段，並可復原', async ({ studio, page }) => {
  const dance = motion('dance-charleston')[0];
  await studio.open(makeFixture({ frames: 96, mannequins: [mannequin('甲', { motions: [motion('idle-a')[0], { ...dance, id: 's1', start: 40 }], presence: [{ start: 10, end: 80 }] })] }));
  await studio.item('甲').click();
  const drag = async (name: string, frames: number, edge: 'start' | 'middle') => {
    const track = (await page.getByLabel('播放頭', { exact: true }).boundingBox())!;
    const box = (await page.getByRole('button', { name, exact: true }).boundingBox())!;
    const [x, y] = [edge === 'start' ? box.x + 2 : box.x + box.width / 2, box.y + box.height / 2];
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + (track.width * frames) / 95, y, { steps: 6 });
    await page.mouse.up();
  };
  await drag('動作段 40', 15, 'start');
  await drag('出現 10', 7, 'middle');
  const { motions, presence } = (await studio.save()).mannequins[0];
  expect(Math.abs(motions[1].start - 55)).toBeLessThanOrEqual(1);
  expect(Math.abs(presence![0].start - 17)).toBeLessThanOrEqual(1);
  expect(presence![0].end - presence![0].start).toBe(70);
  await studio.button('復原').click();
  await studio.button('復原').click();
  const undone = (await studio.save()).mannequins[0];
  expect([undone.motions[1].start, undone.presence]).toEqual([40, [{ start: 10, end: 80 }]]);
});
