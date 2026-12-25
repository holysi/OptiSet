export type Vec3 = [number, number, number];

export const PROJECT_VERSION = 1;
/** 時間軸固定以 24 fps 計格；輸出幀率另外設定。 */
export const TIMELINE_FPS = 24;
export const MAX_FRAMES = 243;
export const MAX_MANNEQUINS = 4;
export const MAX_LIGHTS = 6;

export type SetKind = 'white' | 'gray' | 'black' | 'green';
export type BodyKind = 'male' | 'female';
export type BuildKind = 'slim' | 'regular' | 'broad';
export type PropKind = 'box' | 'cylinder' | 'sphere';
export type LightKind = 'spot' | 'softbox' | 'ambient';

export interface MotionUse {
  /** 內建動作的 id，或匯入動作的 id。 */
  motionId: string;
  /** 動作從鏡頭段的第幾格開始；可為負值，代表開場時已在動作中。 */
  startFrame: number;
  ending: 'loop' | 'hold';
}

export interface Mannequin {
  id: string;
  name: string;
  body: BodyKind;
  build: BuildKind;
  /** 身高（公尺）。 */
  height: number;
  roleColor: string;
  position: Vec3;
  /** 面向角度（度）。0 為面向 +Z。 */
  heading: number;
  motion: MotionUse;
}

export interface Prop {
  id: string;
  name: string;
  kind: PropKind;
  position: Vec3;
  /** 旋轉（度），XYZ 順序。 */
  rotation: Vec3;
  /** 寬、高、深（公尺）。 */
  size: Vec3;
  color: string;
}

export interface Light {
  id: string;
  name: string;
  kind: LightKind;
  enabled: boolean;
  /** 光通量（流明）。 */
  lumens: number;
  colorMode: 'kelvin' | 'rgb';
  kelvin: number;
  rgb: string;
  position: Vec3;
  /** 照射目標點；aimAt 有值時以該假人的胸口為準。 */
  target: Vec3;
  aimAt: string | null;
  /** 聚光燈：光束全角（度）與邊緣柔化 0–1。 */
  beamAngle: number;
  softness: number;
  /** 柔光箱尺寸（公尺）。 */
  width: number;
  height: number;
}

export interface CameraPose {
  position: Vec3;
  target: Vec3;
  /** 等效全片幅焦距（mm）。 */
  focal: number;
}

export interface CameraKey extends CameraPose {
  id: string;
  frame: number;
}

export interface Camera extends CameraPose {
  orientation: 'landscape' | 'portrait';
  keys: CameraKey[];
}

export interface Shot {
  name: string;
  frames: number;
}

/** 已對應到內建骨架的動作；旋轉為各關節的本地四元數。 */
export interface MotionData {
  fps: number;
  frames: number;
  joints: string[];
  /** base64 的 Int16 四元數，順序為 frame → joint → xyzw。 */
  rotations: string;
  /** base64 的 Float32 骨盆位置（骨架單位），順序為 frame → xyz。 */
  hips: string;
}

export interface ImportedMotion {
  id: string;
  name: string;
  fileName: string;
  data: MotionData;
}

export interface Project {
  format: 'optiset';
  version: number;
  set: SetKind;
  mannequins: Mannequin[];
  props: Prop[];
  lights: Light[];
  camera: Camera;
  shot: Shot;
  importedMotions: ImportedMotion[];
}

export type ObjectKind = 'mannequin' | 'prop' | 'light' | 'camera';
export interface Selection {
  kind: ObjectKind;
  id: string;
}
