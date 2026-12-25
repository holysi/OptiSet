import type { MotionData } from '../project/types';
import { decodeMotion, type MotionClip } from './clip';

export type MotionGroup = '站立' | '移動' | '舞蹈' | '其他';
export interface LibraryMotion {
  id: string;
  name: string;
  group: MotionGroup;
  source: 'mesh2motion' | 'rocketbox';
}

const m = (id: string, name: string, group: MotionGroup, source: LibraryMotion['source'] = 'mesh2motion') => ({
  id,
  name,
  group,
  source,
});

export const MOTION_LIBRARY: LibraryMotion[] = [
  m('idle-a', '自然站立', '站立'),
  m('idle-subtle', '輕微站立', '站立'),
  m('idle-talking', '站立說話', '站立'),
  m('idle-foldarms', '雙手抱胸', '站立'),
  m('walk', '走路', '移動'),
  m('walk-female', '走路（女）', '移動'),
  m('walk-relaxed', '輕鬆走路', '移動'),
  m('walk-happy', '開心走路', '移動'),
  m('jog', '慢跑', '移動'),
  m('run-female', '跑步（女）', '移動'),
  m('dance-simple', '簡單律動', '舞蹈'),
  m('dance-arm-pump', '揮臂舞', '舞蹈'),
  m('dance-body-roll', '身體波浪', '舞蹈'),
  m('dance-charleston', '查爾斯頓', '舞蹈'),
  m('dance-reach-hip', '伸手擺臀', '舞蹈'),
  m('moonwalk', '月球漫步', '舞蹈'),
  m('rocketbox-f-dancing-neutral', '自由舞 A（25 秒）', '舞蹈', 'rocketbox'),
  m('rocketbox-f-dancing-cool', '自由舞 B（24 秒）', '舞蹈', 'rocketbox'),
  m('rocketbox-f-dancing-affective', '自由舞 C（31 秒）', '舞蹈', 'rocketbox'),
  m('rocketbox-f-dancing-aggressive', '自由舞 D（24 秒）', '舞蹈', 'rocketbox'),
  m('rocketbox-f-dancing-silly', '自由舞 E（35 秒）', '舞蹈', 'rocketbox'),
  m('rocketbox-m-dancing-neutral', '自由舞 F（22 秒）', '舞蹈', 'rocketbox'),
  m('rocketbox-m-dancing-cool', '自由舞 G（29 秒）', '舞蹈', 'rocketbox'),
  m('rocketbox-m-dancing-aggressive', '自由舞 H（26 秒）', '舞蹈', 'rocketbox'),
  m('rocketbox-m-dancing-sexy', '自由舞 I（27 秒）', '舞蹈', 'rocketbox'),
  m('rocketbox-m-dancing-silly', '自由舞 J（26 秒）', '舞蹈', 'rocketbox'),
  m('clapping', '拍手', '其他'),
  m('sitting-idle', '坐姿', '其他'),
];

const cache = new Map<string, Promise<MotionClip>>();

export function loadLibraryMotion(id: string): Promise<MotionClip> {
  let clip = cache.get(id);
  if (!clip) {
    clip = fetch(`${import.meta.env.BASE_URL}assets/motions/${id}.json`).then(async (r) => {
      if (!r.ok) throw new Error(`無法載入動作「${id}」`);
      return decodeMotion((await r.json()) as MotionData);
    });
    clip.catch(() => cache.delete(id));
    cache.set(id, clip);
  }
  return clip;
}
