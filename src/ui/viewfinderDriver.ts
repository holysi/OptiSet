import type { CameraPose, Vec3 } from '../project/types';
import {
  MAX_PITCH_DEG,
  MIN_CAMERA_Y,
  ONE_EURO_PRESETS,
  OneEuroFilter,
  applyRelativeViewfinder,
  cameraPoseToViewfinder,
  clampViewfinderPose,
  createViewfinderAnchor,
  deviceOrientationToYawPitch,
  headingBasis,
  viewfinderToCameraPose,
  wrapAngleDeg,
  type StabilizationPreset,
  type ViewfinderAnchor,
  type ViewfinderDriver,
  type ViewfinderPose,
} from '../shot/viewfinder';

const BASE_MOVE_SPEED = 2.5;
const BASE_TURN_SPEED = 60;
const FAST_MULTIPLIER = 2.5;
const SLOW_MULTIPLIER = 0.3;
const MOUSE_SENSITIVITY = 0.12;
const MIN_TAP_STEP = 1 / 60;

/** 桌機鍵鼠取景驅動：WASD 依朝向水平移動、Q/E 垂直升降、Shift/Alt 調速、滑鼠與方向鍵轉向、滾輪調焦距。 */
export class KeyboardViewfinderDriver implements ViewfinderDriver {
  readonly mode = 'keyboard' as const;
  private pose: ViewfinderPose;
  private lookDistance: number;

  constructor(initial: CameraPose) {
    const converted = cameraPoseToViewfinder(initial);
    this.pose = converted.pose;
    this.lookDistance = converted.lookDistance;
  }

  sample(): ViewfinderPose {
    return clampViewfinderPose(this.pose);
  }

  toCameraPose(): CameraPose {
    return viewfinderToCameraPose(this.pose, this.lookDistance);
  }

  syncFromCameraPose(cameraPose: CameraPose) {
    const converted = cameraPoseToViewfinder(cameraPose);
    this.pose = converted.pose;
    this.lookDistance = converted.lookDistance;
  }

  recenter(anchor: ViewfinderPose) {
    this.pose = clampViewfinderPose(anchor);
  }

  setFocal(focal: number) {
    this.pose = clampViewfinderPose({ ...this.pose, focal });
  }

  adjustFocal(deltaMm: number) {
    this.setFocal(this.pose.focal + deltaMm);
  }

  applyMouseDelta(dx: number, dy: number): boolean {
    if (dx === 0 && dy === 0) return false;
    this.pose = clampViewfinderPose({
      ...this.pose,
      yaw: this.pose.yaw + dx * MOUSE_SENSITIVITY,
      pitch: this.pose.pitch - dy * MOUSE_SENSITIVITY,
    });
    return true;
  }

  step(dt: number, heldKeys: ReadonlySet<string>, tapKeys: ReadonlySet<string>): { moved: boolean; steered: boolean } {
    const active = (code: string) => heldKeys.has(code) || tapKeys.has(code);
    const stepFor = (code: string) => (heldKeys.has(code) ? dt : Math.max(dt, MIN_TAP_STEP));

    const fast = active('ShiftLeft') || active('ShiftRight');
    const slow = active('AltLeft') || active('AltRight');
    const scale = fast && !slow ? FAST_MULTIPLIER : slow && !fast ? SLOW_MULTIPLIER : 1;

    const moveSpeed = BASE_MOVE_SPEED * scale;
    const turnSpeed = BASE_TURN_SPEED * scale;
    const { forward, right } = headingBasis(this.pose.yaw);

    const pos: Vec3 = [...this.pose.position];
    let yaw = this.pose.yaw;
    let pitch = this.pose.pitch;
    let moved = false;
    let steered = false;

    const translate = (dir: Vec3, sign: number, code: string) => {
      const dist = moveSpeed * stepFor(code) * sign;
      pos[0] += dir[0] * dist;
      pos[1] += dir[1] * dist;
      pos[2] += dir[2] * dist;
      moved = true;
    };

    if (active('KeyW')) translate(forward, 1, 'KeyW');
    if (active('KeyS')) translate(forward, -1, 'KeyS');
    if (active('KeyD')) translate(right, 1, 'KeyD');
    if (active('KeyA')) translate(right, -1, 'KeyA');
    if (active('KeyE')) {
      pos[1] += moveSpeed * stepFor('KeyE');
      moved = true;
    }
    if (active('KeyQ')) {
      pos[1] -= moveSpeed * stepFor('KeyQ');
      moved = true;
    }

    if (active('ArrowRight')) {
      yaw += turnSpeed * stepFor('ArrowRight');
      steered = true;
    }
    if (active('ArrowLeft')) {
      yaw -= turnSpeed * stepFor('ArrowLeft');
      steered = true;
    }
    if (active('ArrowUp')) {
      pitch += turnSpeed * stepFor('ArrowUp');
      steered = true;
    }
    if (active('ArrowDown')) {
      pitch -= turnSpeed * stepFor('ArrowDown');
      steered = true;
    }

    if (moved || steered) {
      this.pose = clampViewfinderPose({ ...this.pose, position: pos, yaw, pitch });
    }
    return { moved, steered };
  }
}

const TOUCH_LOOK_SENSITIVITY = 0.2;
const JOYSTICK_MOVE_SPEED = 2.5;

/** 手機 3DoF 陀螺儀與純觸控共用取景驅動：陀螺儀相對感測、One Euro 防手震、虛擬搖桿、高度條與單指轉向。 */
export class MobileViewfinderDriver implements ViewfinderDriver {
  readonly mode: '3dof' | 'touch';
  private anchor: ViewfinderAnchor;
  private lookDistance: number;
  private hasSensorOrigin = false;
  private rawSensor: { yaw: number; pitch: number } | null = null;
  private filteredSensor: { yaw: number; pitch: number } = { yaw: 0, pitch: 0 };
  private lastFilterTimeMs: number | null = null;
  private stabilization: StabilizationPreset;
  private readonly yawFilter: OneEuroFilter;
  private readonly pitchFilter: OneEuroFilter;
  private touchYawOffset = 0;
  private touchPitchOffset = 0;

  constructor(initial: CameraPose, mode: '3dof' | 'touch', stabilization: StabilizationPreset = 'standard') {
    this.mode = mode;
    this.stabilization = stabilization;
    const preset = stabilization === 'off' ? ONE_EURO_PRESETS.standard : ONE_EURO_PRESETS[stabilization];
    this.yawFilter = new OneEuroFilter({ ...preset, angular: true });
    this.pitchFilter = new OneEuroFilter({ ...preset, angular: true });
    const converted = cameraPoseToViewfinder(initial);
    this.lookDistance = converted.lookDistance;
    this.anchor = createViewfinderAnchor(converted.pose, { position: [0, 0, 0], yaw: 0, pitch: 0 });
  }

  getStabilization(): StabilizationPreset {
    return this.stabilization;
  }

  setStabilization(preset: StabilizationPreset) {
    this.stabilization = preset;
    if (preset !== 'off') {
      const params = ONE_EURO_PRESETS[preset];
      this.yawFilter.setParams(params);
      this.pitchFilter.setParams(params);
      if (this.hasSensorOrigin) {
        this.yawFilter.reset(this.filteredSensor.yaw);
        this.pitchFilter.reset(this.filteredSensor.pitch);
      }
    }
  }

  sample(): ViewfinderPose {
    const base =
      this.mode === '3dof' && this.hasSensorOrigin
        ? applyRelativeViewfinder(
            this.anchor,
            { position: [0, 0, 0], yaw: this.filteredSensor.yaw, pitch: this.filteredSensor.pitch },
            this.anchor.anchor.focal,
            1,
          )
        : this.anchor.anchor;
    return clampViewfinderPose({
      ...base,
      yaw: base.yaw + this.touchYawOffset,
      pitch: base.pitch + this.touchPitchOffset,
    });
  }

  toCameraPose(): CameraPose {
    return viewfinderToCameraPose(this.sample(), this.lookDistance);
  }

  syncFromCameraPose(cameraPose: CameraPose) {
    const converted = cameraPoseToViewfinder(cameraPose);
    this.lookDistance = converted.lookDistance;
    this.touchYawOffset = 0;
    this.touchPitchOffset = 0;
    this.anchor = createViewfinderAnchor(converted.pose, {
      position: [0, 0, 0],
      yaw: this.hasSensorOrigin ? this.filteredSensor.yaw : 0,
      pitch: this.hasSensorOrigin ? this.filteredSensor.pitch : 0,
    });
  }

  /** 離合器式歸零 / 位置同步：原地重設感測原點與觸控偏移，維持當前世界姿態零跳動。 */
  recenter(anchor: ViewfinderPose) {
    this.touchYawOffset = 0;
    this.touchPitchOffset = 0;
    this.anchor = createViewfinderAnchor(anchor, {
      position: [0, 0, 0],
      yaw: this.hasSensorOrigin ? this.filteredSensor.yaw : 0,
      pitch: this.hasSensorOrigin ? this.filteredSensor.pitch : 0,
    });
  }

  setFocal(focal: number) {
    const clamped = clampViewfinderPose({ ...this.anchor.anchor, focal });
    this.anchor = { ...this.anchor, anchor: { ...this.anchor.anchor, focal: clamped.focal } };
  }

  adjustFocal(deltaMm: number) {
    this.setFocal(this.anchor.anchor.focal + deltaMm);
  }

  setHeight(y: number) {
    const nextY = Math.max(MIN_CAMERA_Y, Number.isFinite(y) ? y : MIN_CAMERA_Y);
    this.anchor = {
      ...this.anchor,
      anchor: {
        ...this.anchor.anchor,
        position: [this.anchor.anchor.position[0], nextY, this.anchor.anchor.position[2]],
      },
    };
  }

  applyTouchLook(dx: number, dy: number): boolean {
    if (dx === 0 && dy === 0) return false;
    const cur = this.sample();
    this.touchYawOffset = wrapAngleDeg(this.touchYawOffset + dx * TOUCH_LOOK_SENSITIVITY);
    const targetPitch = Math.max(-MAX_PITCH_DEG, Math.min(MAX_PITCH_DEG, cur.pitch - dy * TOUCH_LOOK_SENSITIVITY));
    this.touchPitchOffset += targetPitch - cur.pitch;
    return true;
  }

  stepJoystick(dt: number, forwardInput: number, rightInput: number): boolean {
    if ((forwardInput === 0 && rightInput === 0) || dt <= 0) return false;
    const { forward, right } = headingBasis(this.sample().yaw);
    const dist = JOYSTICK_MOVE_SPEED * dt;
    const pos = this.anchor.anchor.position;
    this.anchor = {
      ...this.anchor,
      anchor: {
        ...this.anchor.anchor,
        position: [
          pos[0] + (forward[0] * forwardInput + right[0] * rightInput) * dist,
          pos[1],
          pos[2] + (forward[2] * forwardInput + right[2] * rightInput) * dist,
        ],
      },
    };
    return true;
  }

  applyDeviceOrientation(
    alpha: number | null | undefined,
    beta: number | null | undefined,
    gamma: number | null | undefined,
    screenAngleDeg = 0,
    nowMs = performance.now(),
  ): boolean {
    if (this.mode !== '3dof') return false;
    const parsed = deviceOrientationToYawPitch(alpha, beta, gamma, screenAngleDeg);
    if (!parsed) return false;
    this.rawSensor = parsed;
    if (!this.hasSensorOrigin) {
      this.hasSensorOrigin = true;
      this.filteredSensor = { ...parsed };
      const currentPose = this.sample();
      this.touchYawOffset = 0;
      this.touchPitchOffset = 0;
      this.anchor = createViewfinderAnchor(currentPose, { position: [0, 0, 0], yaw: parsed.yaw, pitch: parsed.pitch });
      this.yawFilter.reset(parsed.yaw);
      this.pitchFilter.reset(parsed.pitch);
      this.lastFilterTimeMs = nowMs;
      return false;
    }
    return this.stepFilter(nowMs);
  }

  stepFilter(nowMs = performance.now()): boolean {
    if (this.mode !== '3dof' || !this.hasSensorOrigin || !this.rawSensor) return false;
    if (this.stabilization === 'off') {
      const changed =
        Math.abs(wrapAngleDeg(this.rawSensor.yaw - this.filteredSensor.yaw)) > 1e-4 ||
        Math.abs(this.rawSensor.pitch - this.filteredSensor.pitch) > 1e-4;
      this.filteredSensor = { ...this.rawSensor };
      this.lastFilterTimeMs = nowMs;
      return changed;
    }
    const dt = this.lastFilterTimeMs === null ? 1 / 60 : Math.min(0.1, (nowMs - this.lastFilterTimeMs) / 1000);
    if (dt < 0.001) return false;
    this.lastFilterTimeMs = nowMs;
    const prevYaw = this.filteredSensor.yaw;
    const prevPitch = this.filteredSensor.pitch;
    const nextYaw = this.yawFilter.filter(this.rawSensor.yaw, dt);
    const nextPitch = this.pitchFilter.filter(this.rawSensor.pitch, dt);
    this.filteredSensor = { yaw: nextYaw, pitch: nextPitch };
    return Math.abs(wrapAngleDeg(nextYaw - prevYaw)) > 1e-4 || Math.abs(nextPitch - prevPitch) > 1e-4;
  }

  isFilterSettling(): boolean {
    if (this.mode !== '3dof' || !this.hasSensorOrigin || !this.rawSensor || this.stabilization === 'off') return false;
    return (
      Math.abs(wrapAngleDeg(this.rawSensor.yaw - this.filteredSensor.yaw)) > 0.02 ||
      Math.abs(this.rawSensor.pitch - this.filteredSensor.pitch) > 0.02
    );
  }
}

export type XRScalePreset = 0.5 | 1 | 2 | 4;

/** Android WebXR 6DoF 空間取景驅動：實體位移旋轉相對對齊、比例尺倍率（切換零跳動）、One Euro Filter 防手震與離合器歸零。 */
export class XR6DoFViewfinderDriver implements ViewfinderDriver {
  readonly mode = '6dof' as const;
  private anchor: ViewfinderAnchor;
  private lookDistance: number;
  private hasSensorOrigin = false;
  private filteredSensor: { position: Vec3; yaw: number; pitch: number } = {
    position: [0, 0, 0],
    yaw: 0,
    pitch: 0,
  };
  private lastFilterTimeMs: number | null = null;
  private stabilization: StabilizationPreset;
  private scale: XRScalePreset;
  private readonly xFilter: OneEuroFilter;
  private readonly yFilter: OneEuroFilter;
  private readonly zFilter: OneEuroFilter;
  private readonly yawFilter: OneEuroFilter;
  private readonly pitchFilter: OneEuroFilter;

  constructor(initial: CameraPose, stabilization: StabilizationPreset = 'standard', scale: XRScalePreset = 1) {
    this.stabilization = stabilization;
    this.scale = scale;
    const preset = stabilization === 'off' ? ONE_EURO_PRESETS.standard : ONE_EURO_PRESETS[stabilization];
    this.xFilter = new OneEuroFilter({ ...preset, angular: false });
    this.yFilter = new OneEuroFilter({ ...preset, angular: false });
    this.zFilter = new OneEuroFilter({ ...preset, angular: false });
    this.yawFilter = new OneEuroFilter({ ...preset, angular: true });
    this.pitchFilter = new OneEuroFilter({ ...preset, angular: true });
    const converted = cameraPoseToViewfinder(initial);
    this.lookDistance = converted.lookDistance;
    this.anchor = createViewfinderAnchor(converted.pose, { position: [0, 0, 0], yaw: 0, pitch: 0 });
  }

  getStabilization(): StabilizationPreset {
    return this.stabilization;
  }

  setStabilization(preset: StabilizationPreset) {
    this.stabilization = preset;
    if (preset !== 'off') {
      const params = ONE_EURO_PRESETS[preset];
      this.xFilter.setParams(params);
      this.yFilter.setParams(params);
      this.zFilter.setParams(params);
      this.yawFilter.setParams(params);
      this.pitchFilter.setParams(params);
      if (this.hasSensorOrigin) {
        this.xFilter.reset(this.filteredSensor.position[0]);
        this.yFilter.reset(this.filteredSensor.position[1]);
        this.zFilter.reset(this.filteredSensor.position[2]);
        this.yawFilter.reset(this.filteredSensor.yaw);
        this.pitchFilter.reset(this.filteredSensor.pitch);
      }
    }
  }

  getScale(): XRScalePreset {
    return this.scale;
  }

  /** 切換實體位移比例尺倍率；自動隱性重設感測原點，確保切換瞬間虛擬機位零跳動。 */
  setScale(scale: XRScalePreset) {
    if (this.scale === scale) return;
    const current = this.sample();
    this.scale = scale;
    this.recenter(current);
  }

  sample(): ViewfinderPose {
    if (!this.hasSensorOrigin) return clampViewfinderPose(this.anchor.anchor);
    return applyRelativeViewfinder(this.anchor, this.filteredSensor, this.anchor.anchor.focal, this.scale);
  }

  toCameraPose(): CameraPose {
    return viewfinderToCameraPose(this.sample(), this.lookDistance);
  }

  syncFromCameraPose(cameraPose: CameraPose) {
    const converted = cameraPoseToViewfinder(cameraPose);
    this.lookDistance = converted.lookDistance;
    this.recenter(converted.pose);
  }

  /** 離合器式歸零：原地重設 6DoF 感測原點，維持當前虛擬機位姿態零跳動。 */
  recenter(anchor: ViewfinderPose) {
    this.anchor = createViewfinderAnchor(
      anchor,
      this.hasSensorOrigin
        ? {
            position: [...this.filteredSensor.position],
            yaw: this.filteredSensor.yaw,
            pitch: this.filteredSensor.pitch,
          }
        : { position: [0, 0, 0], yaw: 0, pitch: 0 },
    );
  }

  setFocal(focal: number) {
    const clamped = clampViewfinderPose({ ...this.anchor.anchor, focal });
    this.anchor = { ...this.anchor, anchor: { ...this.anchor.anchor, focal: clamped.focal } };
  }

  adjustFocal(deltaMm: number) {
    this.setFocal(this.anchor.anchor.focal + deltaMm);
  }

  applyXRPose(position: Vec3, yaw: number, pitch: number, nowMs = performance.now()): boolean {
    if (
      !Number.isFinite(position[0]) ||
      !Number.isFinite(position[1]) ||
      !Number.isFinite(position[2]) ||
      !Number.isFinite(yaw) ||
      !Number.isFinite(pitch)
    ) {
      return false;
    }
    const wrappedYaw = wrapAngleDeg(yaw);
    if (!this.hasSensorOrigin) {
      this.hasSensorOrigin = true;
      this.filteredSensor = { position: [position[0], position[1], position[2]], yaw: wrappedYaw, pitch };
      this.anchor = createViewfinderAnchor(this.sample(), {
        position: [position[0], position[1], position[2]],
        yaw: wrappedYaw,
        pitch,
      });
      this.xFilter.reset(position[0]);
      this.yFilter.reset(position[1]);
      this.zFilter.reset(position[2]);
      this.yawFilter.reset(wrappedYaw);
      this.pitchFilter.reset(pitch);
      this.lastFilterTimeMs = nowMs;
      return false;
    }

    const prev = this.filteredSensor;
    let nextPos: Vec3;
    let nextYaw: number;
    let nextPitch: number;

    if (this.stabilization === 'off') {
      nextPos = [position[0], position[1], position[2]];
      nextYaw = wrappedYaw;
      nextPitch = pitch;
      this.lastFilterTimeMs = nowMs;
    } else {
      const dt = this.lastFilterTimeMs === null ? 1 / 60 : Math.min(0.1, (nowMs - this.lastFilterTimeMs) / 1000);
      if (dt < 0.001) return false;
      this.lastFilterTimeMs = nowMs;
      nextPos = [
        this.xFilter.filter(position[0], dt),
        this.yFilter.filter(position[1], dt),
        this.zFilter.filter(position[2], dt),
      ];
      nextYaw = this.yawFilter.filter(wrappedYaw, dt);
      nextPitch = this.pitchFilter.filter(pitch, dt);
    }

    this.filteredSensor = { position: nextPos, yaw: nextYaw, pitch: nextPitch };
    return (
      Math.hypot(nextPos[0] - prev.position[0], nextPos[1] - prev.position[1], nextPos[2] - prev.position[2]) > 1e-5 ||
      Math.abs(wrapAngleDeg(nextYaw - prev.yaw)) > 1e-4 ||
      Math.abs(nextPitch - prev.pitch) > 1e-4
    );
  }
}
