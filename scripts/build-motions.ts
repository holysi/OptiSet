/**
 * 把來源動作檔轉成 OptiSet 的動作格式。只在更新素材時執行：
 *   node scripts/build-motions.ts <mesh2motion 的 GLB 資料夾> [Rocketbox 的 FBX 資料夾]
 */
import fs from 'node:fs';
import path from 'node:path';
import { AnimationMixer, Quaternion, Vector3, type Object3D } from 'three';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { encodeMotion, type MotionClip } from '../src/motion/clip.ts';
import { retarget } from '../src/motion/retarget.ts';

Object.assign(globalThis, {
  self: globalThis,
  createImageBitmap: async () => ({ width: 1, height: 1, close() {} }),
});

const OUT = 'public/assets/motions';
const [glbDir, fbxDir] = process.argv.slice(2);
const read = (file: string) => {
  const b = fs.readFileSync(file);
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
};
const loadGlb = (file: string) => new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(read(file), '');
const write = (id: string, clip: MotionClip) => {
  fs.writeFileSync(path.join(OUT, `${id}.json`), JSON.stringify(encodeMotion(clip)));
  console.log(id, `${clip.frames} 格`, `${((clip.frames - 1) / clip.fps).toFixed(2)} 秒`);
};

/** 與內建假人同骨架的動作：直接取樣，不需重新對應。 */
function sampleNative(root: Object3D, clip: import('three').AnimationClip, fps: number): MotionClip {
  const joints: Object3D[] = [];
  root.traverse((o) => {
    if ((o as { isBone?: boolean }).isBone && o.name !== 'root') joints.push(o);
  });
  const mixer = new AnimationMixer(root);
  mixer.clipAction(clip).play();
  const frames = Math.round(clip.duration * fps) + 1;
  const rotations = new Float32Array(frames * joints.length * 4);
  const hips = new Float32Array(frames * 3);
  for (let f = 0; f < frames; f++) {
    mixer.setTime(Math.min(f / fps, clip.duration - 1e-5));
    joints.forEach((j, i) => new Quaternion().copy(j.quaternion).normalize().toArray(rotations, (f * joints.length + i) * 4));
    new Vector3().copy(root.getObjectByName('pelvis')!.position).toArray(hips, f * 3);
  }
  return { fps, frames, joints: joints.map((j) => j.name), rotations, hips };
}

for (const file of fs.readdirSync(glbDir).filter((f) => f.endsWith('.glb'))) {
  const gltf = await loadGlb(path.join(glbDir, file));
  if (gltf.animations.length) write(file.replace('.glb', ''), sampleNative(gltf.scene, gltf.animations[0], 24));
}

if (fbxDir) {
  for (const file of fs.readdirSync(fbxDir).filter((f) => f.endsWith('.fbx'))) {
    const target = (await loadGlb('public/assets/mannequins/male.glb')).scene;
    const source = new FBXLoader().parse(read(path.join(fbxDir, file)), '');
    const clip = source.animations.reduce((a, b) => (b.duration > a.duration ? b : a));
    write(`rocketbox-${file.replace('.max.fbx', '').replaceAll('_', '-')}`, retarget(source, clip, target));
  }
}
