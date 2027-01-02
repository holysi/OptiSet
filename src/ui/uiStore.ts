import { create } from 'zustand';
import { useStore } from '../project/store';
import { onAirAt } from '../shot/camera';
import type { Project, Vec3 } from '../project/types';
import type { ViewfinderMode } from '../shot/viewfinder';
import type { GizmoMode, RoutePoint, Studio, ViewMode } from '../studio/studio';

export interface XRFrameHandlers {
  onPose(sample: { position: Vec3; yaw: number; pitch: number; timeMs: number }): void;
  onFrame?(timeMs: number): void;
}

let xrFrameHandlers: XRFrameHandlers | null = null;

export function setXRFrameHandlers(handlers: XRFrameHandlers | null) {
  xrFrameHandlers = handlers;
}

/** 偵測是否為手機觸控環境（粗指標且窄螢幕，兼顧橫拿手機）。 */
export function detectMobileViewport(): boolean {
  if (typeof window === 'undefined') return false;
  const coarse =
    (window.matchMedia?.('(pointer: coarse)').matches ?? false) ||
    (window.matchMedia?.('(any-pointer: coarse)').matches ?? false);
  if (!coarse) return false;
  return window.innerWidth <= 900 || Math.max(window.innerWidth, window.innerHeight) <= 950;
}

/** 選取物件內的細項；時間軸與參數面板共用。span 的 id 是時段的編號。 */
export interface Detail {
  type: 'segment' | 'move' | 'hold' | 'span' | 'cut' | 'key';
  id: string;
}

interface UiState {
  studio: Studio | null;
  view: ViewMode;
  gizmo: GizmoMode;
  dialog: 'output' | 'credits' | 'saveNotice' | 'templates' | null;
  problem: string | null;
  detail: Detail | null;
  /** 路線上選取的點，可用把手拖曳。 */
  routePoint: RoutePoint | null;
  /** 正在點地面選擇這個物件的目的地。 */
  placing: { kind: 'mannequin' | 'prop'; id: string } | null;
  /** 固定顯示在大畫面的機位；null 代表跟著切換走。 */
  pinnedCamera: string | null;
  isMobile: boolean;
  mobileOverlay: boolean;
  viewfinder: boolean;
  viewfinderCameraId: string | null;
  viewfinderMode: ViewfinderMode;
  viewfinderNotice: string | null;
  viewfinderRecording: boolean;
  xrTrackingLost: boolean;
  fps: number;
  backend: string;
}

const initialMobile = detectMobileViewport();

export const useUi = create<UiState>()(() => ({
  studio: null,
  view: 'split',
  gizmo: 'move',
  dialog: null,
  problem: null,
  detail: null,
  routePoint: null,
  placing: null,
  pinnedCamera: null,
  isMobile: initialMobile,
  mobileOverlay: initialMobile,
  viewfinder: false,
  viewfinderCameraId: null,
  viewfinderMode: 'keyboard',
  viewfinderNotice: null,
  viewfinderRecording: false,
  xrTrackingLost: false,
  fps: 0,
  backend: '',
}));

export const setUi = useUi.setState;

export function enterViewfinder(options?: { mode?: ViewfinderMode; notice?: string | null }) {
  const { project, frame } = useStore.getState();
  const { pinnedCamera } = useUi.getState();
  const viewed =
    pinnedCamera && project.cameras.some((c) => c.id === pinnedCamera)
      ? pinnedCamera
      : onAirAt(project.shot, Math.round(frame));
  setUi({
    viewfinder: true,
    viewfinderCameraId: viewed,
    viewfinderMode: options?.mode ?? 'keyboard',
    viewfinderNotice: options?.notice ?? null,
    viewfinderRecording: false,
    xrTrackingLost: false,
    mobileOverlay: false,
    placing: null,
  });
}

let enteringGesture = false;

/**
 * 於按鈕點擊手勢內同步執行三層能力偵測漏斗：
 * 1) WebXR immersive-ar (6DoF) → 2) DeviceOrientationEvent (3DoF，含 iOS 授權) → 3) 純觸控模式。
 */
export async function enterViewfinderFromGesture() {
  if (enteringGesture) return;
  const { isMobile, studio } = useUi.getState();
  if (!studio) return;
  if (!isMobile) {
    enterViewfinder({ mode: 'keyboard', notice: null });
    return;
  }

  enteringGesture = true;
  try {
    const xr = typeof navigator !== 'undefined' ? navigator.xr : undefined;
    let fallbackFromXR = false;
    if (xr && typeof xr.isSessionSupported === 'function') {
      try {
        const supported = await xr.isSessionSupported('immersive-ar');
        if (supported && typeof xr.requestSession === 'function') {
          const domOverlayRoot = document.getElementById('root') ?? document.body;
          const session = await xr.requestSession('immersive-ar', {
            requiredFeatures: ['local-floor'],
            optionalFeatures: ['dom-overlay', 'local'],
            domOverlay: { root: domOverlayRoot },
          });
          try {
            await studio.startXRSession(session, {
              onPose: (sample) => xrFrameHandlers?.onPose(sample),
              onFrame: (timeMs) => xrFrameHandlers?.onFrame?.(timeMs),
              onTrackingLost: (lost) => {
                if (useUi.getState().xrTrackingLost !== lost) setUi({ xrTrackingLost: lost });
              },
              onSessionEnd: () => exitViewfinder(false),
            });
            enterViewfinder({ mode: '6dof', notice: null });
            return;
          } catch (err) {
            await session.end().catch(() => {});
            throw err;
          }
        }
        fallbackFromXR = true;
      } catch {
        fallbackFromXR = true;
      }
    } else {
      fallbackFromXR = true;
    }

    const devOrient =
      typeof DeviceOrientationEvent !== 'undefined'
        ? (DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<PermissionState> })
        : undefined;
    let permPromise: Promise<PermissionState> | null = null;
    let permSyncError = false;
    if (typeof devOrient?.requestPermission === 'function') {
      try {
        permPromise = devOrient.requestPermission();
      } catch {
        permSyncError = true;
      }
    }

    let mode: ViewfinderMode = '3dof';
    let notice: string | null = fallbackFromXR
      ? '此裝置不支援 6DoF 空間追蹤，已自動切換為 3DoF 陀螺儀模式。'
      : null;

    if (!devOrient) {
      mode = 'touch';
      notice = '此環境無法使用陀螺儀，目前已啟用純觸控模式。若需啟用陀螺儀，請改用系統 Safari 開啟。';
    } else if (permSyncError) {
      mode = 'touch';
      notice = '無法取得陀螺儀權限，目前已啟用純觸控模式。若需重新啟用，請關閉並重開 Safari 分頁，或改用系統 Safari 重新授權。';
    } else if (permPromise) {
      try {
        const result = await permPromise;
        if (result !== 'granted') {
          mode = 'touch';
          notice = '無法使用陀螺儀權限，目前已啟用純觸控模式。若需重新啟用，請關閉並重開 Safari 分頁，或改用系統 Safari 重新授權。';
        }
      } catch {
        mode = 'touch';
        notice = '無法取得陀螺儀權限，目前已啟用純觸控模式。若需重新啟用，請關閉並重開 Safari 分頁，或改用系統 Safari 重新授權。';
      }
    }

    enterViewfinder({ mode, notice });
  } finally {
    enteringGesture = false;
  }
}

/** 明確由按鈕切換橫向全螢幕，避免自動全螢幕／旋轉干擾 WebXR 與鏡頭方向判斷。 */
export async function toggleMobileFullscreenLandscape(): Promise<boolean> {
  const orient = screen.orientation as (ScreenOrientation & { lock?: (mode: string) => Promise<void>; unlock?: () => void }) | undefined;
  try {
    if (document.fullscreenElement) {
      try {
        orient?.unlock?.();
      } catch {
        // 忽略瀏覽器不支援 unlock
      }
      await document.exitFullscreen?.();
      return false;
    }
    await document.documentElement.requestFullscreen?.();
    try {
      await orient?.lock?.('landscape');
    } catch {
      // iOS Safari 或部分瀏覽器不支援 orientation.lock 時仍維持全螢幕
    }
    return !!document.fullscreenElement;
  } catch {
    return !!document.fullscreenElement;
  }
}

export function exitViewfinder(toEditor = false) {
  const { studio, viewfinder, isMobile } = useUi.getState();
  if (!viewfinder) return;
  void studio?.stopXRSession();
  studio?.setViewfinderPose(null);
  studio?.setMobilePreview(false);
  if (document.pointerLockElement) document.exitPointerLock();
  try {
    if (document.fullscreenElement) void document.exitFullscreen?.().catch(() => {});
  } catch {
    // 忽略退場全螢幕例外
  }
  setUi({
    viewfinder: false,
    viewfinderCameraId: null,
    viewfinderNotice: null,
    viewfinderRecording: false,
    xrTrackingLost: false,
    mobileOverlay: toEditor ? false : isMobile,
  });
}

export function setViewfinderCamera(cameraId: string) {
  const { project } = useStore.getState();
  if (!project.cameras.some((c) => c.id === cameraId)) return;
  useUi.getState().studio?.setViewfinderPose(null);
  setUi({ viewfinderCameraId: cameraId });
}

/** 開始選擇目的地；只看相機視角時沒有地面可點，改成並排。 */
export const startPlacing = ({ kind, id }: { kind: 'mannequin' | 'prop'; id: string }) =>
  setUi((s) => ({ placing: { kind, id }, view: s.view === 'camera' ? 'split' : s.view }));

/** 細項被復原、重做或刪除而消失後，不可留著失效的選取。時段只有編號，內容一變就可能指到別段。 */
export function pruneDetail(now: Project, before: Project) {
  const { detail, routePoint } = useUi.getState();
  const objects = [...now.mannequins, ...now.props];
  if (routePoint) {
    const move = objects.flatMap((o) => o.moves).find((v) => v.id === routePoint.moveId);
    if (!move) setUi({ routePoint: null });
    else if (routePoint.via !== null && routePoint.via >= move.via.length) setUi({ routePoint: { ...routePoint, via: null } });
  }
  if (!detail) return;
  const spansOf = (p: Project) => {
    const id = useStore.getState().selection?.id;
    return [...p.mannequins, ...p.props, ...p.lights].find((o) => o.id === id)?.presence?.length ?? 0;
  };
  const alive = {
    cut: () => now.shot.cuts.some((c) => c.id === detail.id),
    key: () => now.cameras.some((c) => c.keys.some((k) => k.id === detail.id)),
    segment: () => now.mannequins.some((m) => m.motions.some((s) => s.id === detail.id)),
    move: () => objects.some((o) => o.moves.some((v) => v.id === detail.id)),
    hold: () => now.props.some((o) => o.holds.some((h) => h.id === detail.id)),
    span: () => spansOf(now) === spansOf(before),
  }[detail.type];
  if (!alive()) setUi({ detail: null });
}

/** 大畫面正在看的機位。 */
export function useViewedCamera() {
  const pinned = useUi((s) => s.pinnedCamera);
  return useStore((s) => (pinned && s.project.cameras.some((c) => c.id === pinned) ? pinned : onAirAt(s.project.shot, Math.round(s.frame))));
}
