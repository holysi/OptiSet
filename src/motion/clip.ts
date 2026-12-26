import type { MotionData } from '../project/types';

/** 解碼後的動作：等間隔取樣，方便在任意時間點求值。 */
export interface MotionClip {
  fps: number;
  frames: number;
  joints: string[];
  rotations: Float32Array;
  hips: Float32Array;
}

export interface Pose {
  rotations: Float32Array;
  hips: [number, number, number];
}

const toBase64 = (bytes: Uint8Array) => {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};
const fromBase64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

export function encodeMotion(clip: MotionClip): MotionData {
  const q = Int16Array.from(clip.rotations, (v) => Math.round(v * 32767));
  return {
    fps: clip.fps,
    frames: clip.frames,
    joints: clip.joints,
    rotations: toBase64(new Uint8Array(q.buffer)),
    hips: toBase64(new Uint8Array(clip.hips.buffer, clip.hips.byteOffset, clip.hips.byteLength)),
  };
}

export function decodeMotion(data: MotionData): MotionClip {
  const q = new Int16Array(fromBase64(data.rotations).buffer);
  const hips = new Float32Array(fromBase64(data.hips).buffer);
  if (q.length !== data.frames * data.joints.length * 4 || hips.length !== data.frames * 3 || data.frames < 1) {
    throw new Error('動作資料長度不正確');
  }
  return { ...data, rotations: Float32Array.from(q, (v) => v / 32767), hips };
}

export const motionSeconds = (clip: MotionClip) => (clip.frames - 1) / clip.fps;

function lerpPose(a: Pose, b: Pose, t: number): Pose {
  const rotations = new Float32Array(a.rotations.length);
  for (let i = 0; i < rotations.length; i += 4) {
    let dot = 0;
    for (let c = 0; c < 4; c++) dot += a.rotations[i + c] * b.rotations[i + c];
    const sign = dot < 0 ? -1 : 1;
    let len = 0;
    for (let c = 0; c < 4; c++) {
      const v = a.rotations[i + c] * (1 - t) + b.rotations[i + c] * t * sign;
      rotations[i + c] = v;
      len += v * v;
    }
    len = Math.sqrt(len) || 1;
    for (let c = 0; c < 4; c++) rotations[i + c] /= len;
  }
  const mix = (c: number) => a.hips[c] * (1 - t) + b.hips[c] * t;
  return { rotations, hips: [mix(0), mix(1), mix(2)] };
}

function poseAt(clip: MotionClip, seconds: number): Pose {
  const n = clip.joints.length * 4;
  const f = Math.min(Math.max(seconds * clip.fps, 0), clip.frames - 1);
  const i = Math.floor(f);
  const frame = (k: number): Pose => ({
    rotations: clip.rotations.subarray(k * n, (k + 1) * n),
    hips: [clip.hips[k * 3], clip.hips[k * 3 + 1], clip.hips[k * 3 + 2]],
  });
  const t = f - i;
  return t < 1e-4 || i + 1 >= clip.frames ? frame(i) : lerpPose(frame(i), frame(i + 1), t);
}

/** 頭尾姿勢不同的動作，循環時用結尾這段時間銜接回開頭。 */
const BLEND_SECONDS = 0.3;

/** 動作在某個時間點的姿勢。結果只取決於輸入。 */
export function samplePose(clip: MotionClip, seconds: number, ending: 'loop' | 'hold'): Pose {
  const length = motionSeconds(clip);
  if (ending === 'hold' || length <= 0) return poseAt(clip, seconds);
  const t = ((seconds % length) + length) % length;
  const blend = Math.min(BLEND_SECONDS, length / 3);
  const into = t - (length - blend);
  if (into <= 0) return poseAt(clip, t);
  const w = into / blend;
  return lerpPose(poseAt(clip, t), poseAt(clip, 0), w * w * (3 - 2 * w));
}
