import { LoadingManager, type AnimationClip, type Object3D } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { newId } from '../project/defaults';
import type { ImportedMotion } from '../project/types';
import { loadBody } from '../studio/mannequin';
import { clipDrift, encodeMotion, motionSeconds, type MotionClip } from './clip';
import { RetargetError, retarget } from './retarget';

export class MotionImportError extends Error {}

/** 匯入動作最多保留 60 秒，避免專案檔過大。 */
const MAX_SECONDS = 60;
/** 前進速度超過這個值（公尺／秒），視為走路或跑步。 */
const MIN_WALK_SPEED = 0.4;
/** 內建骨架原始比例的身高（公尺）。 */
const RIG_HEIGHT = 1.82;

/** 動作檔可能來自他人；只需要骨架與動作，不讓檔案內的網址觸發任何外部連線。 */
const offline = new LoadingManager();
offline.setURLModifier((url) => (/^(blob|data):/i.test(url) ? url : 'data:,'));

async function parse(file: File): Promise<{ root: Object3D; clips: AnimationClip[] }> {
  const buffer = await file.arrayBuffer();
  if (/\.fbx$/i.test(file.name)) {
    const { FBXLoader } = await import('three/addons/loaders/FBXLoader.js');
    const root = new FBXLoader(offline).parse(buffer, '');
    return { root, clips: root.animations };
  }
  if (/\.(glb|gltf)$/i.test(file.name)) {
    const gltf = await new GLTFLoader(offline).setMeshoptDecoder(MeshoptDecoder).parseAsync(buffer, '');
    return { root: gltf.scene, clips: gltf.animations };
  }
  throw new MotionImportError('只支援 GLB 與 FBX 檔案。');
}

function trim(clip: MotionClip): MotionClip {
  const frames = Math.min(clip.frames, MAX_SECONDS * clip.fps);
  const n = clip.joints.length * 4;
  return { ...clip, frames, rotations: clip.rotations.slice(0, frames * n), hips: clip.hips.slice(0, frames * 3) };
}

export async function importMotion(file: File): Promise<ImportedMotion> {
  let parsed;
  try {
    parsed = await parse(file);
  } catch (e) {
    if (e instanceof MotionImportError) throw e;
    throw new MotionImportError(`無法讀取「${file.name}」，檔案可能已損壞。`);
  }
  const { root, clips } = parsed;
  if (clips.length === 0) throw new MotionImportError(`「${file.name}」裡沒有動作資料。`);
  const clip = clips.reduce((a, b) => (b.duration > a.duration ? b : a));
  if (!(clip.duration > 0)) throw new MotionImportError(`「${file.name}」的動作長度為零。`);
  try {
    const result = trim(retarget(root, clip, await loadBody('male')));
    if (!result.rotations.every(Number.isFinite) || !result.hips.every(Number.isFinite)) {
      throw new MotionImportError(`「${file.name}」含有無效的動作數值。`);
    }
    const drift = clipDrift(result);
    const speed = drift ? (Math.hypot(...drift) / motionSeconds(result)) * (1.68 / RIG_HEIGHT) : 0;
    return {
      id: newId(),
      name: file.name.replace(/\.[^.]+$/, ''),
      fileName: file.name,
      // 自己會前進的動作多半是走路或跑步；使用者可在參數面板更正
      walkSpeed: speed > MIN_WALK_SPEED ? speed : null,
      data: encodeMotion(result),
    };
  } catch (e) {
    if (e instanceof RetargetError) throw new MotionImportError(`「${file.name}」${e.message}`);
    throw e;
  }
}
