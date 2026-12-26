import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Picture } from './studio';

const source = path.join(import.meta.dirname, 'fixtures/v1.optiset.json');

test('第一版專案檔可直接開啟，內容與輸出不變', async ({ studio, page }) => {
  const old = JSON.parse(fs.readFileSync(source, 'utf8'));
  const opened = async (file: string) => {
    await studio.openFile(file);
    await expect(page.getByLabel('鏡頭段名稱')).toHaveValue(old.shot.name);
  };
  const pictures = async () => {
    const all: Picture[] = [];
    for (const frame of [0, 11, 30]) {
      await studio.goTo(frame);
      all.push(await studio.picture('深度'), await studio.picture('角色色塊'));
    }
    return all;
  };

  await opened(source);
  const before = await pictures();
  const file = await studio.saveFile();
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));

  const { orientation, ...pose } = old.camera;
  expect(saved.version).toBe(2);
  expect(saved).not.toHaveProperty('camera');
  expect(saved.cameras).toEqual([{ ...pose, id: expect.any(String), name: '機位 A', track: null }]);
  expect(saved.shot).toEqual({ ...old.shot, orientation, opening: saved.cameras[0].id, cuts: [] });
  // 負的開始格改成從動作中段開始
  const segments = [
    { motionId: 'dance-charleston', start: 12, offset: 0, ending: 'hold' },
    { motionId: 'walk', start: 0, offset: 20, ending: 'loop' },
  ];
  expect(saved.mannequins).toEqual(
    old.mannequins.map(({ motion: _, ...m }: { motion: unknown }, i: number) => ({
      ...m,
      motions: [{ ...segments[i], id: expect.any(String), blend: 0.3 }],
      moves: [],
      presence: null,
    })),
  );
  expect(saved.props).toEqual(old.props.map((o: object) => ({ ...o, moves: [], holds: [], presence: null })));
  expect(saved.lights).toEqual(old.lights.map((l: object) => ({ ...l, presence: null })));
  expect([saved.set, saved.importedMotions]).toEqual([old.set, []]);

  await studio.visit();
  await opened(file);
  const after = await pictures();
  after.forEach((image, i) => expect(image.difference(before[i]), `第 ${i} 張`).toBe(0));
});
