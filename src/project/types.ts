export type Vec3 = [number, number, number];

export const PROJECT_VERSION = 2;
/** 時間軸固定以 24 fps 計格；輸出幀率另外設定。 */
export const TIMELINE_FPS = 24;
/** 鏡頭段最長 2 分鐘。 */
export const MAX_FRAMES = 2880;
export const MAX_MANNEQUINS = 4;
export const MAX_LIGHTS = 6;
export const MAX_CAMERAS = 3;
/** 單一物件的動作段、位移、手持各自的數量上限。 */
export const MAX_EVENTS = 60;
export const MAX_SPANS = 8;

export type SetKind = 'white' | 'gray' | 'black' | 'green';
export type BodyKind = 'male' | 'female';
export type BuildKind = 'slim' | 'regular' | 'broad';
export type PropKind = 'box' | 'cylinder' | 'sphere';
export type LightKind = 'spot' | 'softbox' | 'ambient';

/** 時間區間（格）：含 start，不含 end。 */
export interface Span {
  start: number;
  end: number;
}
/** 出現的時段；null 代表整個鏡頭段都在。 */
export type Presence = Span[] | null;

/** 動作段：從 start 做到下一段開始為止。 */
export interface MotionSegment {
  id: string;
  /** 內建動作的 id，或匯入動作的 id。 */
  motionId: string;
  start: number;
  /** 從動作的第幾格（24 fps）開始播。 */
  offset: number;
  ending: 'loop' | 'hold';
  /** 從上一段過渡過來的時間（秒）。 */
  blend: number;
}

/** 位移：從目前站位走到 to。 */
export interface Move {
  id: string;
  start: number;
  /** 抵達的格；null 代表依自然速度自動計算。 */
  end: number | null;
  to: Vec3;
  /** 途中依序通過、不停頓的轉彎點。 */
  via: Vec3[];
  facing: 'follow' | 'back' | 'fixed';
}

/** 道具附著在假人手上的時段。位置與角度相對於手。 */
export interface Hold extends Span {
  id: string;
  mannequinId: string;
  hand: 'left' | 'right';
  offset: Vec3;
  rotation: Vec3;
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
  /** 依 start 排序，至少一段。 */
  motions: MotionSegment[];
  moves: Move[];
  presence: Presence;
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
  moves: Move[];
  holds: Hold[];
  presence: Presence;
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
  /** 亮燈的時段。 */
  presence: Presence;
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
  id: string;
  name: string;
  keys: CameraKey[];
  /** aim：只轉向假人；follow：跟著假人平移，運鏡疊加在上面。 */
  track: { mannequinId: string; mode: 'aim' | 'follow' } | null;
}

/** 切換：從 frame 起改由 cameraId 上鏡。 */
export interface Cut {
  id: string;
  frame: number;
  cameraId: string;
}

export interface Shot {
  name: string;
  frames: number;
  orientation: 'landscape' | 'portrait';
  /** 開場機位。 */
  opening: string;
  /** 依 frame 排序。 */
  cuts: Cut[];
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
  /** 走路或跑步類動作的自然速度（公尺／秒，以身高 1.68 公尺計）；null 代表不是。 */
  walkSpeed: number | null;
  data: MotionData;
}

export interface Project {
  format: 'optiset';
  version: number;
  set: SetKind;
  mannequins: Mannequin[];
  props: Prop[];
  lights: Light[];
  cameras: Camera[];
  shot: Shot;
  importedMotions: ImportedMotion[];
}

export type ObjectKind = 'mannequin' | 'prop' | 'light' | 'camera';
export interface Selection {
  kind: ObjectKind;
  id: string;
}
