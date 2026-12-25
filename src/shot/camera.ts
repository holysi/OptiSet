import { newId } from '../project/defaults';
import type { Camera, CameraKey, CameraPose, Vec3 } from '../project/types';

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];

const values = (k: CameraPose) => [...k.position, ...k.target, k.focal];

/** 任一時間點（格，可為小數）的相機狀態。以三次 Hermite 補間，只有兩個關鍵影格時等同線性。 */
export function cameraAt(camera: Camera, frame: number): CameraPose {
  const keys = [...camera.keys].sort((a, b) => a.frame - b.frame);
  if (keys.length === 0) return camera;
  if (frame <= keys[0].frame) return keys[0];
  const last = keys[keys.length - 1];
  if (frame >= last.frame) return last;

  const i = keys.findIndex((k, n) => frame >= k.frame && frame < keys[n + 1].frame);
  const [k0, k1] = [keys[i], keys[i + 1]];
  const span = k1.frame - k0.frame;
  const t = (frame - k0.frame) / span;
  const [v0, v1] = [values(k0), values(k1)];
  const slope = (n: number, c: number) => {
    const a = keys[Math.max(0, n - 1)];
    const b = keys[Math.min(keys.length - 1, n + 1)];
    return (values(b)[c] - values(a)[c]) / (b.frame - a.frame);
  };
  const h1 = 2 * t ** 3 - 3 * t ** 2 + 1;
  const h2 = t ** 3 - 2 * t ** 2 + t;
  const h3 = -2 * t ** 3 + 3 * t ** 2;
  const h4 = t ** 3 - t ** 2;
  const v = v0.map((_, c) => h1 * v0[c] + h2 * span * slope(i, c) + h3 * v1[c] + h4 * span * slope(i + 1, c));
  return { position: [v[0], v[1], v[2]], target: [v[3], v[4], v[5]], focal: Math.max(8, v[6]) };
}

/** 長邊固定對應 36mm，因此橫式與直式的焦距感一致。回傳垂直視角（度）。 */
export function verticalFov(focal: number, aspect: number) {
  const vertical = aspect >= 1 ? 36 / aspect : 36;
  return (2 * Math.atan(vertical / 2 / focal) * 180) / Math.PI;
}

export type CameraMove = 'push-in' | 'orbit' | 'truck';
export const CAMERA_MOVES: { id: CameraMove; label: string }[] = [
  { id: 'push-in', label: '推近' },
  { id: 'orbit', label: '環繞' },
  { id: 'truck', label: '橫移' },
];

/** 以目前構圖為起點，產生可再編輯的關鍵影格。 */
export function makeCameraMove(move: CameraMove, from: CameraPose, frames: number): CameraKey[] {
  const end = Math.max(1, frames - 1);
  const key = (frame: number, pose: Partial<CameraPose> = {}): CameraKey => ({
    id: newId(),
    frame,
    position: from.position,
    target: from.target,
    focal: from.focal,
    ...pose,
  });
  const offset = sub(from.position, from.target);
  if (move === 'push-in') return [key(0), key(end, { position: add(from.target, scale(offset, 0.6)) })];
  if (move === 'truck') {
    const len = Math.hypot(offset[0], offset[2]) || 1;
    const side = scale([offset[2] / len, 0, -offset[0] / len], len * 0.18);
    const shifted = (s: number) => ({
      position: add(from.position, scale(side, s)),
      target: add(from.target, scale(side, s)),
    });
    return [key(0, shifted(-1)), key(end, shifted(1))];
  }
  const steps = Math.min(6, end);
  return Array.from({ length: steps + 1 }, (_, i) => {
    const angle = ((i / steps - 0.5) * 70 * Math.PI) / 180;
    const [c, s] = [Math.cos(angle), Math.sin(angle)];
    const turned: Vec3 = [offset[0] * c + offset[2] * s, offset[1], offset[2] * c - offset[0] * s];
    return key(Math.round((i / steps) * end), { position: add(from.target, turned) });
  });
}
