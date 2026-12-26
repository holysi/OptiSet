import { Vector3, type PerspectiveCamera } from 'three/webgpu';
import type { MannequinActor } from './mannequin';

/**
 * DWPose／OpenPose 18 點身體骨架，加上每手 21 點，黑底 RGB。
 * 配色、連線順序與線寬比照 DWPose 的 draw_bodypose 與 draw_handpose。
 */
const COLORS = [
  [255, 0, 0], [255, 85, 0], [255, 170, 0], [255, 255, 0], [170, 255, 0], [85, 255, 0], [0, 255, 0], [0, 255, 85],
  [0, 255, 170], [0, 255, 255], [0, 170, 255], [0, 85, 255], [0, 0, 255], [85, 0, 255], [170, 0, 255], [255, 0, 255],
  [255, 0, 170], [255, 0, 85],
];
const BODY = [
  'nose', 'neck', 'upperarm_r', 'lowerarm_r', 'hand_r', 'upperarm_l', 'lowerarm_l', 'hand_l', 'thigh_r', 'calf_r',
  'foot_r', 'thigh_l', 'calf_l', 'foot_l', 'eye_r', 'eye_l', 'ear_r', 'ear_l',
];
const LIMBS = [
  [1, 2], [1, 5], [2, 3], [3, 4], [5, 6], [6, 7], [1, 8], [8, 9], [9, 10], [1, 11], [11, 12], [12, 13], [1, 0],
  [0, 14], [14, 16], [0, 15], [15, 17],
];
const FINGERS = ['thumb', 'index', 'middle', 'ring', 'pinky'];
const HAND = (side: string) => [
  `hand_${side}`,
  ...FINGERS.flatMap((f) => [`${f}_01_${side}`, `${f}_02_${side}`, `${f}_03_${side}`, `${f}_04_leaf_${side}`]),
];
const HAND_EDGES = FINGERS.flatMap((_, f) => {
  const b = f * 4 + 1;
  return [[0, b], [b, b + 1], [b + 1, b + 2], [b + 2, b + 3]];
});

type P = { x: number; y: number } | null;
const rgb = (c: number[], k = 1) => `rgb(${c.map((v) => Math.round(v * k)).join()})`;

export function drawSkeletons(
  ctx: OffscreenCanvasRenderingContext2D,
  actors: MannequinActor[],
  camera: PerspectiveCamera,
  width: number,
  height: number,
) {
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, width, height);
  const eye = new Vector3().setFromMatrixPosition(camera.matrixWorld);
  const unit = Math.min(width, height) / 512;
  const v = new Vector3();

  const project = (world: Vector3): P => {
    v.copy(world).applyMatrix4(camera.matrixWorldInverse);
    if (v.z > -camera.near) return null;
    v.applyMatrix4(camera.projectionMatrix);
    return { x: (v.x * 0.5 + 0.5) * width, y: (0.5 - v.y * 0.5) * height };
  };

  const sorted = actors
    .map((actor) => ({ actor, distance: actor.point('pelvis').distanceTo(eye) }))
    .sort((a, b) => b.distance - a.distance);

  for (const { actor } of sorted) {
    const at = (name: string) =>
      name === 'neck'
        ? actor.point('upperarm_l').add(actor.point('upperarm_r')).multiplyScalar(0.5)
        : actor.point(name);
    // 背對鏡頭時看不到臉；側面時看不到另一側的眼與耳
    const [earL, earR, nose] = [at('ear_l'), at('ear_r'), at('nose')];
    const center = earL.clone().add(earR).multiplyScalar(0.5);
    const toEye = eye.clone().sub(center).normalize();
    const facing = nose.clone().sub(center).normalize().dot(toEye);
    const side = earL.clone().sub(earR).normalize().dot(toEye);
    const hidden = new Set<string>();
    if (facing < -0.2) ['nose', 'eye_l', 'eye_r'].forEach((n) => hidden.add(n));
    if (side > 0.55) ['ear_r', ...(side > 0.85 ? ['eye_r'] : [])].forEach((n) => hidden.add(n));
    if (side < -0.55) ['ear_l', ...(side < -0.85 ? ['eye_l'] : [])].forEach((n) => hidden.add(n));

    const points = BODY.map((n) => (hidden.has(n) ? null : project(at(n))));
    LIMBS.forEach(([a, b], i) => {
      const [p, q] = [points[a], points[b]];
      if (!p || !q) return;
      const length = Math.hypot(p.x - q.x, p.y - q.y);
      ctx.fillStyle = rgb(COLORS[i], 0.6);
      ctx.beginPath();
      ctx.ellipse((p.x + q.x) / 2, (p.y + q.y) / 2, length / 2, 4 * unit, Math.atan2(q.y - p.y, q.x - p.x), 0, Math.PI * 2);
      ctx.fill();
    });
    points.forEach((p, i) => {
      if (!p) return;
      ctx.fillStyle = rgb(COLORS[i]);
      ctx.beginPath();
      ctx.arc(p.x, p.y, 4 * unit, 0, Math.PI * 2);
      ctx.fill();
    });

    for (const s of ['l', 'r']) {
      const hand = HAND(s).map((n) => project(actor.point(n)));
      HAND_EDGES.forEach(([a, b], i) => {
        const [p, q] = [hand[a], hand[b]];
        if (!p || !q) return;
        ctx.strokeStyle = `hsl(${(i / HAND_EDGES.length) * 360} 100% 50%)`;
        ctx.lineWidth = Math.max(1, 1.5 * unit);
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(q.x, q.y);
        ctx.stroke();
      });
      ctx.fillStyle = 'rgb(0,0,255)';
      for (const p of hand) {
        if (!p) continue;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 1.8 * unit, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
}
