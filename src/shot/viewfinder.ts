import { Euler, Quaternion, Vector3 } from 'three/webgpu';
import type { CameraKey, CameraPose, Vec3 } from '../project/types';
import { cameraAt } from './camera';

export const MIN_CAMERA_Y = 0.05;
export const MAX_PITCH_DEG = 85;
export const MIN_FOCAL = 14;
export const MAX_FOCAL = 200;
export const MIN_LOOK_DISTANCE = 1;
export const MAX_LOOK_DISTANCE = 10;
export const DEFAULT_LOOK_DISTANCE = 3;

export const THIN_POS_TOLERANCE = 0.01;
export const THIN_ANGLE_TOLERANCE_DEG = 0.5;
export const THIN_FOCAL_TOLERANCE = 0.5;
export const THIN_MAX_KEY_GAP = 24;
const THIN_MAX_SEGMENT_ANGLE_DEG = 45;

const DEG = 180 / Math.PI;
const RAD = Math.PI / 180;

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

/** 取景驅動統一輸出的世界座標姿態（水平鎖定、無 Roll）。 */
export interface ViewfinderPose {
  position: Vec3;
  /** 水平方向角（度）：0 為朝向 -Z，+90 為朝向 +X。 */
  yaw: number;
  /** 俯仰角（度），限制於 [-85, +85]。 */
  pitch: number;
  /** 等效全片幅焦距（mm）。 */
  focal: number;
}

export type ViewfinderMode = 'keyboard' | '3dof' | '6dof' | 'touch';
export type StabilizationPreset = 'off' | 'standard' | 'cinema';

export interface OneEuroParams {
  minCutoff: number;
  beta: number;
  dCutoff: number;
}

export const ONE_EURO_PRESETS: Record<Exclude<StabilizationPreset, 'off'>, OneEuroParams> = {
  standard: { minCutoff: 1.5, beta: 0.04, dCutoff: 1.0 },
  cinema: { minCutoff: 0.5, beta: 0.01, dCutoff: 1.0 },
};

function smoothingAlpha(dt: number, cutoffHz: number): number {
  const tau = 1 / (2 * Math.PI * cutoffHz);
  return 1 / (1 + tau / dt);
}

/** 速度自適應 One Euro Filter；支援線性值與 ±180° 角度值。 */
export class OneEuroFilter {
  private minCutoff: number;
  private beta: number;
  private dCutoff: number;
  private readonly angular: boolean;
  private initialized = false;
  private xHat = 0;
  private dxHat = 0;

  constructor(params: { minCutoff: number; beta: number; dCutoff?: number; angular?: boolean }) {
    this.minCutoff = params.minCutoff;
    this.beta = params.beta;
    this.dCutoff = params.dCutoff ?? 1.0;
    this.angular = params.angular ?? false;
  }

  setParams(params: { minCutoff: number; beta: number; dCutoff?: number }) {
    this.minCutoff = params.minCutoff;
    this.beta = params.beta;
    this.dCutoff = params.dCutoff ?? 1.0;
  }

  reset(value?: number) {
    if (value !== undefined && Number.isFinite(value)) {
      this.xHat = this.angular ? wrapAngleDeg(value) : value;
      this.dxHat = 0;
      this.initialized = true;
    } else {
      this.initialized = false;
      this.xHat = 0;
      this.dxHat = 0;
    }
  }

  filter(value: number, dt: number): number {
    if (!Number.isFinite(value)) return this.xHat;
    if (!this.initialized) {
      this.xHat = this.angular ? wrapAngleDeg(value) : value;
      this.dxHat = 0;
      this.initialized = true;
      return this.xHat;
    }
    if (!Number.isFinite(dt) || dt <= 0) return this.xHat;

    const delta = this.angular ? wrapAngleDeg(value - this.xHat) : value - this.xHat;
    const effective = this.xHat + delta;
    const dx = delta / dt;
    const alphaD = smoothingAlpha(dt, this.dCutoff);
    this.dxHat = alphaD * dx + (1 - alphaD) * this.dxHat;

    const cutoff = this.minCutoff + this.beta * Math.abs(this.dxHat);
    const alpha = smoothingAlpha(dt, cutoff);
    const filtered = alpha * effective + (1 - alpha) * this.xHat;
    this.xHat = this.angular ? wrapAngleDeg(filtered) : filtered;
    return this.xHat;
  }
}

const Q_ENU_TO_THREE = new Quaternion(-Math.SQRT1_2, 0, 0, Math.SQRT1_2);
const Z_AXIS = new Vector3(0, 0, 1);

/**
 * 將 DeviceOrientationEvent (alpha, beta, gamma) 經由四元數管線解算為世界空間 (yaw, pitch)：
 * 內稟 Z-X'-Y'' 歐拉 → 繞 X 軸轉 -90° 對齊後鏡頭 → 補償 screen.orientation.angle → 提取前向向量反推角度。
 */
export function deviceOrientationToYawPitch(
  alpha: number | null | undefined,
  beta: number | null | undefined,
  gamma: number | null | undefined,
  screenAngleDeg = 0,
): { yaw: number; pitch: number } | null {
  if (
    alpha == null ||
    beta == null ||
    gamma == null ||
    !Number.isFinite(alpha) ||
    !Number.isFinite(beta) ||
    !Number.isFinite(gamma)
  ) {
    return null;
  }
  const qDev = new Quaternion().setFromEuler(new Euler(beta * RAD, gamma * RAD, alpha * RAD, 'ZXY'));
  const qScreen = new Quaternion().setFromAxisAngle(Z_AXIS, -(Number.isFinite(screenAngleDeg) ? screenAngleDeg : 0) * RAD);
  const qWorld = Q_ENU_TO_THREE.clone().multiply(qDev).multiply(qScreen);
  const forward = new Vector3(0, 0, -1).applyQuaternion(qWorld);
  const horiz = Math.hypot(forward.x, forward.z);
  const yaw = horiz < 1e-6 ? 0 : wrapAngleDeg(Math.atan2(forward.x, -forward.z) * DEG);
  const pitch = Math.atan2(forward.y, horiz) * DEG;
  return { yaw, pitch };
}

/** 所有取景輸入源（鍵鼠、6DoF、3DoF、純觸控）共用的驅動契約。 */
export interface ViewfinderDriver {
  readonly mode: ViewfinderMode;
  sample(): ViewfinderPose;
  recenter?(anchor: ViewfinderPose): void;
  dispose?(): void;
}

/** 零跳動相對對齊與離合器 Re-center 使用的錨點狀態。 */
export interface ViewfinderAnchor {
  anchor: ViewfinderPose;
  sensorOrigin: {
    position: Vec3;
    yaw: number;
    pitch: number;
  };
}

/** 將角度正規化到 (-180, 180] 度。 */
export function wrapAngleDeg(deg: number): number {
  if (!Number.isFinite(deg)) return 0;
  const wrapped = ((((deg + 180) % 360) + 360) % 360) - 180;
  return wrapped === -180 ? 180 : wrapped;
}

/** 在驅動輸出邊界強制套用共用限制：無 Roll、pitch ∈ [-85°, +85°]、position.y >= 0.05 m、焦距於合理範圍。 */
export function clampViewfinderPose(pose: ViewfinderPose): ViewfinderPose {
  const [x, y, z] = pose.position;
  return {
    position: [
      Number.isFinite(x) ? x : 0,
      Math.max(MIN_CAMERA_Y, Number.isFinite(y) ? y : MIN_CAMERA_Y),
      Number.isFinite(z) ? z : 0,
    ],
    yaw: wrapAngleDeg(pose.yaw),
    pitch: clamp(Number.isFinite(pose.pitch) ? pose.pitch : 0, -MAX_PITCH_DEG, MAX_PITCH_DEG),
    focal: clamp(Number.isFinite(pose.focal) ? pose.focal : 40, MIN_FOCAL, MAX_FOCAL),
  };
}

/** 由水平角與俯仰角（度）計算單位前向向量。 */
export function forwardFromAngles(yawDeg: number, pitchDeg: number): Vec3 {
  const y = yawDeg * RAD;
  const p = clamp(pitchDeg, -MAX_PITCH_DEG, MAX_PITCH_DEG) * RAD;
  const cp = Math.cos(p);
  return [Math.sin(y) * cp, Math.sin(p), -Math.cos(y) * cp];
}

/** 依水平朝向取得水平面上的前後與左右單位向量，供 WASD 與虛擬搖桿共用。 */
export function headingBasis(yawDeg: number): { forward: Vec3; right: Vec3 } {
  const y = yawDeg * RAD;
  const s = Math.sin(y);
  const c = Math.cos(y);
  return {
    forward: [s, 0, -c],
    right: [c, 0, s],
  };
}

/** 保留既有對焦距離並限制於 [1m, 10m]，退化（過近或非數值）時回傳預設 3m。 */
export function lookDistanceOf(pose: Pick<CameraPose, 'position' | 'target'>): number {
  const dx = pose.target[0] - pose.position[0];
  const dy = pose.target[1] - pose.position[1];
  const dz = pose.target[2] - pose.position[2];
  const dist = Math.hypot(dx, dy, dz);
  if (!Number.isFinite(dist) || dist < 1e-4) return DEFAULT_LOOK_DISTANCE;
  return clamp(dist, MIN_LOOK_DISTANCE, MAX_LOOK_DISTANCE);
}

/** 從既有 CameraPose 反推取景姿態與保留的對焦距離。 */
export function cameraPoseToViewfinder(pose: CameraPose): { pose: ViewfinderPose; lookDistance: number } {
  const dx = pose.target[0] - pose.position[0];
  const dy = pose.target[1] - pose.position[1];
  const dz = pose.target[2] - pose.position[2];
  const horiz = Math.hypot(dx, dz);
  const dist = Math.hypot(dx, dy, dz);
  const lookDistance = lookDistanceOf(pose);
  if (!Number.isFinite(dist) || dist < 1e-4) {
    return {
      pose: clampViewfinderPose({ position: [...pose.position], yaw: 0, pitch: 0, focal: pose.focal }),
      lookDistance,
    };
  }
  const yaw = horiz < 1e-6 ? 0 : Math.atan2(dx, -dz) * DEG;
  const pitch = Math.atan2(dy, horiz) * DEG;
  return {
    pose: clampViewfinderPose({ position: [...pose.position], yaw, pitch, focal: pose.focal }),
    lookDistance,
  };
}

/** 將取景輸出 (position, yaw, pitch, focal) 依對焦距離 D ∈ [1, 10]（預設 3）轉為規範 CameraPose。 */
export function viewfinderToCameraPose(viewfinder: ViewfinderPose, lookDistance = DEFAULT_LOOK_DISTANCE): CameraPose {
  const clamped = clampViewfinderPose(viewfinder);
  const d = Number.isFinite(lookDistance) && lookDistance > 1e-4 ? clamp(lookDistance, MIN_LOOK_DISTANCE, MAX_LOOK_DISTANCE) : DEFAULT_LOOK_DISTANCE;
  const forward = forwardFromAngles(clamped.yaw, clamped.pitch);
  return {
    position: clamped.position,
    target: [
      clamped.position[0] + forward[0] * d,
      clamped.position[1] + forward[1] * d,
      clamped.position[2] + forward[2] * d,
    ],
    focal: clamped.focal,
  };
}

/** 建立零跳動對齊錨點（進入取景模式或離合器 Re-center 時呼叫）。 */
export function createViewfinderAnchor(
  anchor: ViewfinderPose,
  sensorOrigin: { position: Vec3; yaw: number; pitch: number },
): ViewfinderAnchor {
  return {
    anchor: clampViewfinderPose(anchor),
    sensorOrigin: {
      position: [...sensorOrigin.position],
      yaw: sensorOrigin.yaw,
      pitch: sensorOrigin.pitch,
    },
  };
}

/** 依相對錨點、實體空間比例尺與感測器目前讀值，計算零跳動且符合邊界的取景姿態。 */
export function applyRelativeViewfinder(
  origin: ViewfinderAnchor,
  sensor: { position: Vec3; yaw: number; pitch: number },
  focal: number,
  scale = 1,
): ViewfinderPose {
  const s = Number.isFinite(scale) && scale > 0 ? scale : 1;
  const dx = (sensor.position[0] - origin.sensorOrigin.position[0]) * s;
  const dy = (sensor.position[1] - origin.sensorOrigin.position[1]) * s;
  const dz = (sensor.position[2] - origin.sensorOrigin.position[2]) * s;

  const alignRad = (origin.anchor.yaw - origin.sensorOrigin.yaw) * RAD;
  const cosA = Math.cos(alignRad);
  const sinA = Math.sin(alignRad);
  const rx = dx * cosA - dz * sinA;
  const rz = dx * sinA + dz * cosA;

  const dYaw = wrapAngleDeg(sensor.yaw - origin.sensorOrigin.yaw);
  const dPitch = sensor.pitch - origin.sensorOrigin.pitch;

  return clampViewfinderPose({
    position: [origin.anchor.position[0] + rx, origin.anchor.position[1] + dy, origin.anchor.position[2] + rz],
    yaw: origin.anchor.yaw + dYaw,
    pitch: origin.anchor.pitch + dPitch,
    focal,
  });
}

/** 24 fps 整數格取樣點。 */
export interface ViewfinderSample {
  frame: number;
  pose: CameraPose;
}

function clonePose(pose: CameraPose): CameraPose {
  return {
    position: [pose.position[0], pose.position[1], pose.position[2]],
    target: [pose.target[0], pose.target[1], pose.target[2]],
    focal: pose.focal,
  };
}

function lerpCameraPose(a: CameraPose, b: CameraPose, t: number): CameraPose {
  return {
    position: [
      a.position[0] + (b.position[0] - a.position[0]) * t,
      a.position[1] + (b.position[1] - a.position[1]) * t,
      a.position[2] + (b.position[2] - a.position[2]) * t,
    ],
    target: [
      a.target[0] + (b.target[0] - a.target[0]) * t,
      a.target[1] + (b.target[1] - a.target[1]) * t,
      a.target[2] + (b.target[2] - a.target[2]) * t,
    ],
    focal: a.focal + (b.focal - a.focal) * t,
  };
}

function viewAngleDeg(a: CameraPose, b: CameraPose): number {
  const dax = a.target[0] - a.position[0];
  const day = a.target[1] - a.position[1];
  const daz = a.target[2] - a.position[2];
  const dbx = b.target[0] - b.position[0];
  const dby = b.target[1] - b.position[1];
  const dbz = b.target[2] - b.position[2];
  const la = Math.hypot(dax, day, daz);
  const lb = Math.hypot(dbx, dby, dbz);
  if (la < 1e-4 || lb < 1e-4) return 180;
  const dot = clamp((dax * dbx + day * dby + daz * dbz) / (la * lb), -1, 1);
  return Math.acos(dot) * DEG;
}

function poseErrorRatio(actual: CameraPose, approx: CameraPose): number {
  const posErr = Math.hypot(
    actual.position[0] - approx.position[0],
    actual.position[1] - approx.position[1],
    actual.position[2] - approx.position[2],
  );
  const angleErr = viewAngleDeg(actual, approx);
  const focalErr = Math.abs(actual.focal - approx.focal);
  return Math.max(
    posErr / THIN_POS_TOLERANCE,
    angleErr / THIN_ANGLE_TOLERANCE_DEG,
    focalErr / THIN_FOCAL_TOLERANCE,
  );
}

/**
 * 誤差約束抽稀（RDP + 三次 Hermite 過衝驗證）：
 * 強制保留起訖格，同時約束位置（0.01 m）、視角方向角（0.5°）、焦距（0.5 mm）誤差
 * 與相鄰關鍵影格最大間隔（24 格），並避免急轉折造成 Hermite 過衝或 target 穿過 position。
 */
export function thinViewfinderSamples(rawSamples: readonly ViewfinderSample[]): ViewfinderSample[] {
  if (rawSamples.length === 0) return [];
  const byFrame = new Map<number, CameraPose>();
  for (const s of rawSamples) {
    byFrame.set(Math.round(s.frame), clonePose(s.pose));
  }
  const samples = [...byFrame.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([frame, pose]) => ({ frame, pose }));
  if (samples.length <= 2) return samples;

  const keep = new Uint8Array(samples.length);
  keep[0] = 1;
  keep[samples.length - 1] = 1;

  const rdp = (i0: number, i1: number) => {
    if (i1 - i0 <= 1) return;
    const a = samples[i0];
    const b = samples[i1];
    const span = b.frame - a.frame;
    let maxRatio = -1;
    let maxIdx = -1;
    for (let i = i0 + 1; i < i1; i++) {
      const t = span > 0 ? (samples[i].frame - a.frame) / span : 0;
      const ratio = poseErrorRatio(samples[i].pose, lerpCameraPose(a.pose, b.pose, t));
      if (ratio > maxRatio) {
        maxRatio = ratio;
        maxIdx = i;
      }
    }
    const mustSplitBySpacing =
      span > THIN_MAX_KEY_GAP || viewAngleDeg(a.pose, b.pose) > THIN_MAX_SEGMENT_ANGLE_DEG;
    if (maxRatio > 1 || mustSplitBySpacing) {
      let splitIdx = maxIdx;
      if (maxRatio <= 1) {
        const midFrame = (a.frame + b.frame) / 2;
        let bestDist = Infinity;
        for (let i = i0 + 1; i < i1; i++) {
          const d = Math.abs(samples[i].frame - midFrame);
          if (d < bestDist) {
            bestDist = d;
            splitIdx = i;
          }
        }
      }
      keep[splitIdx] = 1;
      rdp(i0, splitIdx);
      rdp(splitIdx, i1);
    }
  };
  rdp(0, samples.length - 1);

  for (let pass = 0; pass < 16; pass++) {
    const keptIndices: number[] = [];
    for (let i = 0; i < samples.length; i++) {
      if (keep[i]) keptIndices.push(i);
    }
    const keys: CameraKey[] = keptIndices.map((idx, n) => ({
      id: String(n),
      frame: samples[idx].frame,
      ...samples[idx].pose,
    }));
    const cam = { ...samples[0].pose, keys };
    let added = false;
    for (let j = 0; j < keptIndices.length - 1; j++) {
      const i0 = keptIndices[j];
      const i1 = keptIndices[j + 1];
      if (i1 - i0 <= 1) continue;
      let worstRatio = 1;
      let worstIdx = -1;
      for (let i = i0 + 1; i < i1; i++) {
        const ratio = poseErrorRatio(samples[i].pose, cameraAt(cam, samples[i].frame));
        if (ratio > worstRatio) {
          worstRatio = ratio;
          worstIdx = i;
        }
      }
      if (worstIdx >= 0) {
        keep[worstIdx] = 1;
        added = true;
      }
    }
    if (!added) break;
  }

  const out: ViewfinderSample[] = [];
  for (let i = 0; i < samples.length; i++) {
    if (keep[i]) out.push(samples[i]);
  }
  return out;
}
