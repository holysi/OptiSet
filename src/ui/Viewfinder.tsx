import {
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react';
import { commitViewfinderTake, keyViewfinderPose, patchCamera, redo, setFrame, setPlaying, undo, useStore } from '../project/store';
import { TIMELINE_FPS, type CameraPose } from '../project/types';
import { onAirAt, shotPoseAt, trackOffset } from '../shot/camera';
import {
  MAX_FOCAL,
  MIN_CAMERA_Y,
  MIN_FOCAL,
  thinViewfinderSamples,
  type StabilizationPreset,
  type ViewfinderMode,
  type ViewfinderSample,
} from '../shot/viewfinder';
import { goTo } from './TimelineDrag';
import {
  exitViewfinder,
  setUi,
  setViewfinderCamera,
  setXRFrameHandlers,
  toggleMobileFullscreenLandscape,
  useUi,
} from './uiStore';
import {
  KeyboardViewfinderDriver,
  MobileViewfinderDriver,
  XR6DoFViewfinderDriver,
  type XRScalePreset,
} from './viewfinderDriver';

const FOCAL_PRESETS = [24, 35, 50, 85] as const;
const COUNTDOWN_OPTIONS = [0, 3] as const;
const SCALE_OPTIONS: readonly XRScalePreset[] = [0.5, 1, 2, 4];
const STABILIZATION_OPTIONS: readonly { id: StabilizationPreset; label: string }[] = [
  { id: 'off', label: '關' },
  { id: 'standard', label: '標準' },
  { id: 'cinema', label: '電影穩定' },
];
const MODE_LABELS: Record<ViewfinderMode, string> = {
  keyboard: '鍵鼠',
  '3dof': '3DoF',
  '6dof': '6DoF',
  touch: '觸控',
};
const JOYSTICK_RADIUS = 32;

type AnyViewfinderDriver = KeyboardViewfinderDriver | MobileViewfinderDriver | XR6DoFViewfinderDriver;

type RecordPhase = 'idle' | 'countdown' | 'recording';

interface RecordingSession {
  cameraId: string;
  startFrame: number;
  lastSampledFrame: number;
  samples: ViewfinderSample[];
  startedAt: number;
}

interface LastTake {
  cameraId: string;
  startFrame: number;
  stopFrame: number;
}

function lerpPose(a: CameraPose, b: CameraPose, t: number): CameraPose {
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

function formatTimecode(frame: number): string {
  const total = Math.max(0, Math.round(frame));
  const ff = total % TIMELINE_FPS;
  const totalSec = Math.floor(total / TIMELINE_FPS);
  const ss = totalSec % 60;
  const mm = Math.floor(totalSec / 60);
  return `${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}:${String(ff).padStart(2, '0')}`;
}

const KEY_CODE_BY_KEY: Record<string, string> = {
  w: 'KeyW',
  a: 'KeyA',
  s: 'KeyS',
  d: 'KeyD',
  q: 'KeyQ',
  e: 'KeyE',
  arrowup: 'ArrowUp',
  arrowdown: 'ArrowDown',
  arrowleft: 'ArrowLeft',
  arrowright: 'ArrowRight',
  shift: 'ShiftLeft',
  alt: 'AltLeft',
};

const CONTROL_CODES = new Set([
  'KeyW',
  'KeyA',
  'KeyS',
  'KeyD',
  'KeyQ',
  'KeyE',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'ShiftLeft',
  'ShiftRight',
  'AltLeft',
  'AltRight',
]);

function normalizeControlCode(e: KeyboardEvent): string | null {
  if (CONTROL_CODES.has(e.code)) return e.code;
  return KEY_CODE_BY_KEY[e.key.toLowerCase()] ?? null;
}

export function ViewfinderHud({
  frameBoxRef,
  onOpenFile,
  onSave,
}: {
  frameBoxRef: RefObject<HTMLDivElement | null>;
  onOpenFile: () => void;
  onSave: () => void;
}) {
  const project = useStore((s) => s.project);
  const loads = useStore((s) => s.loads);
  const frame = useStore((s) => s.frame);
  const playing = useStore((s) => s.playing);
  const canUndo = useStore((s) => s.past.length > 0);
  const canRedo = useStore((s) => s.future.length > 0);
  const studio = useUi((s) => s.studio);
  const isMobile = useUi((s) => s.isMobile);
  const viewfinderMode = useUi((s) => s.viewfinderMode);
  const viewfinderNotice = useUi((s) => s.viewfinderNotice);
  const xrTrackingLost = useUi((s) => s.xrTrackingLost);
  const cameraId = useUi((s) => s.viewfinderCameraId);
  const targetCamera = project.cameras.find((c) => c.id === cameraId) ?? project.cameras[0];
  const onAir = onAirAt(project.shot, Math.round(frame));
  const orientation = project.shot.orientation;
  const currentFrame = Math.round(frame);
  const maxFrame = Math.max(0, project.shot.frames - 1);
  const initialPose = shotPoseAt(project, targetCamera, currentFrame);

  const [focal, setFocal] = useState(() => Math.round(initialPose.focal));
  const [height, setHeight] = useState(() => Number(Math.max(MIN_CAMERA_Y, initialPose.position[1]).toFixed(2)));
  const [heightMax, setHeightMax] = useState(() => Math.max(5, Math.ceil(initialPose.position[1] + 2)));
  const [stabilization, setStabilization] = useState<StabilizationPreset>('standard');
  const [xrScale, setXrScale] = useState<XRScalePreset>(1);
  const [screenLandscape, setScreenLandscape] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth > window.innerHeight : true,
  );
  const [joyThumb, setJoyThumb] = useState({ x: 0, y: 0 });
  const [ruleOfThirds, setRuleOfThirds] = useState(false);
  const [pointerLocked, setPointerLocked] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(() => typeof document !== 'undefined' && !!document.fullscreenElement);
  const [recordPhase, setRecordPhase] = useState<RecordPhase>('idle');
  const [countdownSec, setCountdownSec] = useState<0 | 3>(3);
  const [countdownLeft, setCountdownLeft] = useState(3);
  const [lastTake, setLastTake] = useState<LastTake | null>(null);

  const hudRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const driverRef = useRef<AnyViewfinderDriver | null>(null);
  const stabilizationRef = useRef<StabilizationPreset>('standard');
  const xrScaleRef = useRef<XRScalePreset>(1);
  const modeRef = useRef<ViewfinderMode>(viewfinderMode);
  modeRef.current = viewfinderMode;
  const dirtyRef = useRef(false);
  const heldKeysRef = useRef(new Set<string>());
  const tapKeysRef = useRef(new Set<string>());
  const recordPhaseRef = useRef<RecordPhase>('idle');
  const countdownSecRef = useRef<0 | 3>(3);
  const countdownTimerRef = useRef<number | null>(null);
  const recRafRef = useRef(0);
  const recTickRef = useRef<((now: number) => void) | null>(null);
  const playbackLastRef = useRef<number | null>(null);
  const recSessionRef = useRef<RecordingSession | null>(null);
  const prevFrameRef = useRef(frame);
  const activePointersRef = useRef(new Map<number, { x: number; y: number }>());
  const pinchRef = useRef<{ startDist: number; startFocal: number } | null>(null);
  const joyPointerIdRef = useRef<number | null>(null);
  const joyVecRef = useRef({ x: 0, y: 0 });
  const mobileRafRef = useRef(0);
  const mobileLoopLastRef = useRef(0);

  const isLocked = recordPhase !== 'idle';
  const showTouchMoveControls = viewfinderMode === '3dof' || viewfinderMode === 'touch';
  const allowViewportTouch = showTouchMoveControls || viewfinderMode === '6dof';
  const orientationMismatch = isMobile && screenLandscape !== (orientation === 'landscape');

  const createDriver = (pose: CameraPose): AnyViewfinderDriver => {
    const m = modeRef.current;
    if (m === '6dof') {
      return new XR6DoFViewfinderDriver(pose, stabilizationRef.current, xrScaleRef.current);
    }
    if (m === '3dof' || m === 'touch') {
      return new MobileViewfinderDriver(pose, m, stabilizationRef.current);
    }
    return new KeyboardViewfinderDriver(pose);
  };

  const ensureDriver = (pose: CameraPose): AnyViewfinderDriver => {
    const m = modeRef.current;
    if (!driverRef.current || driverRef.current.mode !== m) {
      driverRef.current = createDriver(pose);
    }
    return driverRef.current;
  };

  const setPhase = (next: RecordPhase) => {
    recordPhaseRef.current = next;
    setRecordPhase(next);
  };

  const selectCountdownSec = (sec: 0 | 3) => {
    if (recordPhaseRef.current !== 'idle') return;
    countdownSecRef.current = sec;
    setCountdownSec(sec);
  };

  const activeCamera = () => {
    const p = useStore.getState().project;
    const id = useUi.getState().viewfinderCameraId;
    return p.cameras.find((c) => c.id === id) ?? p.cameras[0];
  };

  const syncFromProject = () => {
    const { project: p, frame: f } = useStore.getState();
    const cam = activeCamera();
    const pose = shotPoseAt(p, cam, f);
    if (!driverRef.current || driverRef.current.mode !== modeRef.current) {
      driverRef.current = createDriver(pose);
    } else {
      driverRef.current.syncFromCameraPose(pose);
    }
    dirtyRef.current = false;
    prevFrameRef.current = f;
    useUi.getState().studio?.setViewfinderPose(null);
    setFocal(Math.round(pose.focal));
    const clampedY = Math.max(MIN_CAMERA_Y, pose.position[1]);
    setHeight(Number(clampedY.toFixed(2)));
    setHeightMax(Math.max(5, Math.ceil(clampedY + 2)));
  };

  const syncDriverForFrame = (targetFrame: number) => {
    const p = useStore.getState().project;
    const cam = activeCamera();
    const prevF = prevFrameRef.current;
    prevFrameRef.current = targetFrame;

    if (!dirtyRef.current) {
      const pose = shotPoseAt(p, cam, targetFrame);
      if (!driverRef.current || driverRef.current.mode !== modeRef.current) {
        driverRef.current = createDriver(pose);
      } else {
        driverRef.current.syncFromCameraPose(pose);
      }
      setFocal(Math.round(pose.focal));
      setHeight(Number(Math.max(MIN_CAMERA_Y, pose.position[1]).toFixed(2)));
      return;
    }

    if (driverRef.current && cam.track?.mode === 'follow' && targetFrame !== prevF) {
      const prevOff = trackOffset(p, cam, prevF);
      const nextOff = trackOffset(p, cam, targetFrame);
      const dx = nextOff[0] - prevOff[0];
      const dy = nextOff[1] - prevOff[1];
      const dz = nextOff[2] - prevOff[2];
      if (dx !== 0 || dy !== 0 || dz !== 0) {
        const cur = driverRef.current.sample();
        driverRef.current.recenter?.({
          ...cur,
          position: [cur.position[0] + dx, cur.position[1] + dy, cur.position[2] + dz],
        });
        const pose = driverRef.current.toCameraPose();
        useUi.getState().studio?.setViewfinderPose({ cameraId: cam.id, pose });
        setHeight(Number(Math.max(MIN_CAMERA_Y, pose.position[1]).toFixed(2)));
      }
    }
  };

  const pushToStudio = () => {
    const driver = driverRef.current;
    if (!driver) return;
    dirtyRef.current = true;
    const pose = driver.toCameraPose();
    useUi.getState().studio?.setViewfinderPose({ cameraId: activeCamera().id, pose });
    setFocal(Math.round(pose.focal));
    setHeight(Number(Math.max(MIN_CAMERA_Y, pose.position[1]).toFixed(2)));
  };

  const clearAimIfActive = () => {
    // 錄製與倒數期間不先呼叫獨立的 patchCamera，避免將單次錄製拆成兩個 Undo 步驟
    if (recordPhaseRef.current !== 'idle') return;
    const cam = activeCamera();
    if (cam.track?.mode === 'aim') patchCamera(cam.id, { track: null });
  };

  const flushTaps = () => {
    const driver = driverRef.current;
    if (!(driver instanceof KeyboardViewfinderDriver)) return;
    if (heldKeysRef.current.size === 0 && tapKeysRef.current.size === 0) return;
    const { moved, steered } = driver.step(1 / 60, heldKeysRef.current, tapKeysRef.current);
    tapKeysRef.current.clear();
    if (steered) clearAimIfActive();
    if (moved || steered) pushToStudio();
  };

  const currentWorldPose = (cameraId?: string): CameraPose => {
    const { project: p, frame: f } = useStore.getState();
    const cam = (cameraId ? p.cameras.find((c) => c.id === cameraId) : null) ?? activeCamera();
    return driverRef.current ? driverRef.current.toCameraPose() : shotPoseAt(p, cam, Math.round(f));
  };

  const clearCountdownTimer = () => {
    if (countdownTimerRef.current !== null) {
      window.clearInterval(countdownTimerRef.current);
      countdownTimerRef.current = null;
    }
  };

  const cancelCountdown = () => {
    clearCountdownTimer();
    if (recordPhaseRef.current === 'countdown') setPhase('idle');
  };

  const stopAndCommitRecording = () => {
    const session = recSessionRef.current;
    if (!session) return;
    recSessionRef.current = null;
    recTickRef.current = null;
    if (recRafRef.current) {
      cancelAnimationFrame(recRafRef.current);
      recRafRef.current = 0;
    }
    setUi({ viewfinderRecording: false });
    setPhase('idle');

    flushTaps();
    const { project: p, frame: curF } = useStore.getState();
    const maxF = Math.max(0, p.shot.frames - 1);
    const stopFrame = Math.min(maxF, Math.max(session.startFrame, Math.round(curF)));
    const curPose = currentWorldPose(session.cameraId);
    if (stopFrame > session.lastSampledFrame) {
      const prev = session.samples[session.samples.length - 1];
      for (let f = session.lastSampledFrame + 1; f <= stopFrame; f++) {
        const t = (f - session.lastSampledFrame) / (stopFrame - session.lastSampledFrame);
        session.samples.push({
          frame: f,
          pose: f === stopFrame ? curPose : lerpPose(prev.pose, curPose, t),
        });
      }
      session.lastSampledFrame = stopFrame;
    } else if (session.samples.length > 0 && session.samples[session.samples.length - 1].frame === stopFrame) {
      session.samples[session.samples.length - 1] = { frame: stopFrame, pose: curPose };
    }

    setFrame(stopFrame);
    const thinned = thinViewfinderSamples(session.samples);
    const beforeProject = useStore.getState().project;
    commitViewfinderTake(session.cameraId, thinned, session.startFrame, stopFrame);
    if (useStore.getState().project !== beforeProject) {
      setLastTake({ cameraId: session.cameraId, startFrame: session.startFrame, stopFrame });
    }
    syncFromProject();
  };

  const startRecordingNow = () => {
    clearCountdownTimer();
    setPlaying(false);
    setLastTake(null);

    const { project: p, frame: current } = useStore.getState();
    const cam = activeCamera();
    const maxF = Math.max(0, p.shot.frames - 1);
    let startFrame = Math.min(maxF, Math.max(0, Math.round(current)));
    if (startFrame >= maxF) startFrame = 0;

    setFrame(startFrame);
    syncDriverForFrame(startFrame);
    flushTaps();

    const initialPose = dirtyRef.current ? currentWorldPose(cam.id) : shotPoseAt(p, cam, startFrame);
    const driver = ensureDriver(initialPose);
    if (!dirtyRef.current) driver.syncFromCameraPose(initialPose);

    useUi.getState().studio?.setViewfinderPose({ cameraId: cam.id, pose: initialPose });
    recSessionRef.current = {
      cameraId: cam.id,
      startFrame,
      lastSampledFrame: startFrame,
      samples: [{ frame: startFrame, pose: initialPose }],
      startedAt: performance.now(),
    };
    setUi({ viewfinderRecording: true });
    setPhase('recording');

    const recordTick = (now: number) => {
      const session = recSessionRef.current;
      if (!session) return;
      const { project: curProj } = useStore.getState();
      const curCam = curProj.cameras.find((c) => c.id === session.cameraId) ?? activeCamera();
      const curMaxF = Math.max(0, curProj.shot.frames - 1);
      const elapsedFrames = ((now - session.startedAt) / 1000) * TIMELINE_FPS;
      const rawNext = session.startFrame + elapsedFrames;
      const reachedEnd = rawNext >= curMaxF;
      const nextFrame = reachedEnd ? curMaxF : rawNext;

      setFrame(nextFrame);
      syncDriverForFrame(nextFrame);
      const pose = dirtyRef.current && driverRef.current ? driverRef.current.toCameraPose() : shotPoseAt(curProj, curCam, nextFrame);
      useUi.getState().studio?.setViewfinderPose({ cameraId: session.cameraId, pose });

      const targetInt = reachedEnd ? curMaxF : Math.min(curMaxF, Math.floor(nextFrame));
      if (targetInt > session.lastSampledFrame) {
        const prev = session.samples[session.samples.length - 1];
        for (let f = session.lastSampledFrame + 1; f <= targetInt; f++) {
          const t = (f - session.lastSampledFrame) / (targetInt - session.lastSampledFrame);
          session.samples.push({
            frame: f,
            pose: f === targetInt ? pose : lerpPose(prev.pose, pose, t),
          });
        }
        session.lastSampledFrame = targetInt;
      }

      if (reachedEnd) {
        stopAndCommitRecording();
        return;
      }
      if (modeRef.current !== '6dof') recRafRef.current = requestAnimationFrame(recordTick);
    };

    recTickRef.current = recordTick;
    if (modeRef.current !== '6dof') recRafRef.current = requestAnimationFrame(recordTick);
  };

  const toggleRecording = () => {
    const phase = recordPhaseRef.current;
    if (phase === 'countdown') {
      cancelCountdown();
      return;
    }
    if (phase === 'recording') {
      stopAndCommitRecording();
      return;
    }
    if (!useUi.getState().studio) return;
    setPlaying(false);
    setLastTake(null);
    const delay = countdownSecRef.current;
    if (delay === 0) {
      startRecordingNow();
      return;
    }
    let remaining: number = delay;
    setCountdownLeft(remaining);
    setPhase('countdown');
    countdownTimerRef.current = window.setInterval(() => {
      remaining -= 1;
      if (remaining <= 0) {
        startRecordingNow();
      } else {
        setCountdownLeft(remaining);
      }
    }, 1000);
  };

  const commitKey = () => {
    if (recordPhaseRef.current !== 'idle') return;
    setLastTake(null);
    flushTaps();
    const { project: p, frame: f } = useStore.getState();
    const cam = activeCamera();
    const worldPose =
      dirtyRef.current && driverRef.current ? driverRef.current.toCameraPose() : shotPoseAt(p, cam, Math.round(f));
    keyViewfinderPose(cam.id, f, worldPose);
    syncFromProject();
  };

  const performUndo = () => {
    if (recordPhaseRef.current !== 'idle') return;
    const before = useStore.getState().project;
    undo();
    setLastTake(null);
    if (useStore.getState().project !== before) syncFromProject();
  };

  const performRedo = () => {
    if (recordPhaseRef.current !== 'idle') return;
    const before = useStore.getState().project;
    redo();
    setLastTake(null);
    if (useStore.getState().project !== before) syncFromProject();
  };

  const replayLastTake = () => {
    if (!lastTake || recordPhaseRef.current !== 'idle') return;
    if (activeCamera().id !== lastTake.cameraId) setViewfinderCamera(lastTake.cameraId);
    setPlaying(false);
    setFrame(lastTake.startFrame);
    syncFromProject();
    setPlaying(true);
  };

  // 切換目標機位、取景模式、載入新專案或初始化時對齊目前影格的已存姿態
  useEffect(() => {
    setLastTake(null);
    syncFromProject();
  }, [targetCamera.id, viewfinderMode, loads]);

  // 手機取景模式啟用即時預覽效能降級，離場時恢復桌機畫質
  useEffect(() => {
    studio?.setMobilePreview(isMobile);
    return () => studio?.setMobilePreview(false);
  }, [studio, isMobile]);

  // 監聽裝置視窗寬高方向變化，以顯示非阻斷旋轉建議
  useEffect(() => {
    const updateOrientation = () => setScreenLandscape(window.innerWidth > window.innerHeight);
    updateOrientation();
    window.addEventListener('resize', updateOrientation);
    window.addEventListener('orientationchange', updateOrientation);
    return () => {
      window.removeEventListener('resize', updateOrientation);
      window.removeEventListener('orientationchange', updateOrientation);
    };
  }, []);

  const ensureMobileLoop = () => {
    if (mobileRafRef.current) return;
    const step = (now: number) => {
      const dt = mobileLoopLastRef.current ? Math.min(0.1, (now - mobileLoopLastRef.current) / 1000) : 1 / 60;
      mobileLoopLastRef.current = now;
      const driver = driverRef.current;
      const joy = joyVecRef.current;
      const joyActive = Math.hypot(joy.x, joy.y) > 0.02;
      let settling = false;
      if (driver instanceof MobileViewfinderDriver) {
        if (joyActive && driver.stepJoystick(dt, -joy.y, joy.x)) {
          pushToStudio();
        }
        if (driver.stepFilter(now)) {
          clearAimIfActive();
          pushToStudio();
        }
        settling = driver.isFilterSettling();
      }
      if (joyActive || settling) {
        mobileRafRef.current = requestAnimationFrame(step);
      } else {
        mobileRafRef.current = 0;
        mobileLoopLastRef.current = 0;
      }
    };
    mobileRafRef.current = requestAnimationFrame(step);
  };

  // 6DoF WebXR 空間追蹤取樣、影格推進與 dom-overlay 觸控防穿透
  useEffect(() => {
    if (viewfinderMode !== '6dof') {
      playbackLastRef.current = null;
      return;
    }
    const overlayEl = document.getElementById('root') ?? hudRef.current;
    const preventXrSelect = (e: Event) => e.preventDefault();
    overlayEl?.addEventListener('beforexrselect', preventXrSelect);

    setXRFrameHandlers({
      onPose: ({ position, yaw, pitch, timeMs }) => {
        const driver = driverRef.current;
        if (!(driver instanceof XR6DoFViewfinderDriver)) return;
        if (driver.applyXRPose(position, yaw, pitch, timeMs)) {
          clearAimIfActive();
          pushToStudio();
        }
      },
      onFrame: (timeMs) => {
        if (recSessionRef.current && recTickRef.current) {
          playbackLastRef.current = null;
          recTickRef.current(timeMs);
          return;
        }
        if (useStore.getState().playing) {
          const last = playbackLastRef.current;
          playbackLastRef.current = timeMs;
          if (last !== null) {
            const { frame: curF, project: curP } = useStore.getState();
            const next = curF + ((timeMs - last) / 1000) * TIMELINE_FPS;
            setFrame(next >= curP.shot.frames ? 0 : next);
          }
        } else {
          playbackLastRef.current = null;
        }
      },
    });

    return () => {
      overlayEl?.removeEventListener('beforexrselect', preventXrSelect);
      setXRFrameHandlers(null);
      playbackLastRef.current = null;
    };
  }, [viewfinderMode]);

  // 6DoF 模式下暫停播放時對齊整數影格
  useEffect(() => {
    if (viewfinderMode !== '6dof' || playing) return;
    playbackLastRef.current = null;
    if (!recSessionRef.current) {
      setFrame(Math.min(Math.round(useStore.getState().frame), useStore.getState().project.shot.frames - 1));
    }
  }, [viewfinderMode, playing]);

  // 3DoF 陀螺儀事件監聽與平滑濾波
  useEffect(() => {
    if (viewfinderMode !== '3dof') return;
    const onDeviceOrientation = (e: DeviceOrientationEvent) => {
      const driver = driverRef.current;
      if (!(driver instanceof MobileViewfinderDriver)) return;
      const screenAngle =
        screen.orientation?.angle ??
        (typeof (window as unknown as { orientation?: number }).orientation === 'number'
          ? (window as unknown as { orientation: number }).orientation
          : 0);
      const changed = driver.applyDeviceOrientation(e.alpha, e.beta, e.gamma, screenAngle, performance.now());
      if (changed) {
        clearAimIfActive();
        pushToStudio();
      }
      if (driver.isFilterSettling()) ensureMobileLoop();
    };
    window.addEventListener('deviceorientation', onDeviceOrientation);
    return () => {
      window.removeEventListener('deviceorientation', onDeviceOrientation);
      if (mobileRafRef.current) {
        cancelAnimationFrame(mobileRafRef.current);
        mobileRafRef.current = 0;
        mobileLoopLastRef.current = 0;
      }
    };
  }, [viewfinderMode]);

  // 尚未手動改動構圖前，播放或步進影格時跟隨專案動畫更新預覽與焦距顯示；跟拍模式手動構圖後同步疊加平移量
  useEffect(() => {
    syncDriverForFrame(frame);
  }, [project, targetCamera, frame]);

  // Pointer Lock 狀態、滑鼠轉向與滾輪焦距（僅鍵鼠模式啟用）
  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport || viewfinderMode !== 'keyboard') return;

    const onLockChange = () => setPointerLocked(document.pointerLockElement === viewport);
    const onMouseMove = (e: MouseEvent) => {
      const driver = driverRef.current;
      if (document.pointerLockElement !== viewport || !(driver instanceof KeyboardViewfinderDriver)) return;
      if (driver.applyMouseDelta(e.movementX, e.movementY)) {
        clearAimIfActive();
        pushToStudio();
      }
    };
    const onWheel = (e: WheelEvent) => {
      const driver = driverRef.current;
      if (!driver || e.deltaY === 0) return;
      e.preventDefault();
      const step = -Math.sign(e.deltaY) * Math.max(1, Math.min(6, Math.round(Math.abs(e.deltaY) / 40) || 2));
      driver.adjustFocal(step);
      pushToStudio();
    };

    document.addEventListener('pointerlockchange', onLockChange);
    document.addEventListener('mousemove', onMouseMove);
    viewport.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      document.removeEventListener('pointerlockchange', onLockChange);
      document.removeEventListener('mousemove', onMouseMove);
      viewport.removeEventListener('wheel', onWheel);
    };
  }, [viewfinderMode]);

  // 取景模式鍵盤控制與連續移動迴圈
  useEffect(() => {
    let raf = 0;
    let last = 0;

    const stepLoop = (now: number) => {
      const dt = last ? Math.min(0.1, (now - last) / 1000) : 1 / 60;
      last = now;
      const held = heldKeysRef.current;
      const taps = tapKeysRef.current;
      const driver = driverRef.current;
      if (driver instanceof KeyboardViewfinderDriver && (held.size > 0 || taps.size > 0)) {
        const { moved, steered } = driver.step(dt, held, taps);
        taps.clear();
        if (steered) clearAimIfActive();
        if (moved || steered) pushToStudio();
      } else {
        taps.clear();
      }
      if (held.size > 0 || taps.size > 0) {
        raf = requestAnimationFrame(stepLoop);
      } else {
        raf = 0;
        last = 0;
      }
    };

    const ensureLoop = () => {
      if (!raf) raf = requestAnimationFrame(stepLoop);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (document.querySelector('dialog[open]')) return;
      const el = e.target as HTMLElement | null;
      if (el?.closest('input:not([type=range]):not([type=checkbox]), select, textarea')) return;

      const command = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();

      if (command && (key === 'y' || (key === 'z' && e.shiftKey))) {
        e.preventDefault();
        if (recordPhaseRef.current === 'idle') performRedo();
        return;
      }
      if (command && key === 'z') {
        e.preventDefault();
        if (recordPhaseRef.current === 'idle') performUndo();
        return;
      }
      if (command) return;

      if (e.key === 'Escape') {
        e.preventDefault();
        if (document.pointerLockElement) document.exitPointerLock();
        else if (recordPhaseRef.current === 'countdown') cancelCountdown();
        else if (recordPhaseRef.current === 'recording') stopAndCommitRecording();
        else exitViewfinder();
        return;
      }

      if (key === 'r') {
        e.preventDefault();
        if (!e.repeat) toggleRecording();
        return;
      }

      if (e.key === ' ') {
        e.preventDefault();
        if (recordPhaseRef.current === 'idle') setPlaying(!useStore.getState().playing);
        return;
      }

      if (e.key === ',' || e.key === '.') {
        e.preventDefault();
        if (recordPhaseRef.current === 'idle') {
          goTo(Math.round(useStore.getState().frame) + (e.key === ',' ? -1 : 1));
        }
        return;
      }

      if (/^[123]$/.test(key)) {
        const cam = useStore.getState().project.cameras[Number(key) - 1];
        if (cam) {
          e.preventDefault();
          if (recordPhaseRef.current === 'idle') setViewfinderCamera(cam.id);
        }
        return;
      }

      if (key === 'g') {
        e.preventDefault();
        if (!e.repeat && recordPhaseRef.current === 'idle') commitKey();
        return;
      }

      const code = normalizeControlCode(e);
      if (code) {
        e.preventDefault();
        heldKeysRef.current.add(code);
        if (!e.repeat) tapKeysRef.current.add(code);
        ensureLoop();
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      const code = normalizeControlCode(e);
      if (code) heldKeysRef.current.delete(code);
    };

    const clearHeld = () => {
      heldKeysRef.current.clear();
      tapKeysRef.current.clear();
    };

    const onVisibility = () => {
      clearHeld();
      if (!document.hidden) return;
      if (recordPhaseRef.current === 'countdown') cancelCountdown();
      else if (recordPhaseRef.current === 'recording') stopAndCommitRecording();
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', clearHeld);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      if (raf) cancelAnimationFrame(raf);
      if (mobileRafRef.current) cancelAnimationFrame(mobileRafRef.current);
      clearCountdownTimer();
      if (recSessionRef.current) stopAndCommitRecording();
      else setUi({ viewfinderRecording: false });
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', clearHeld);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  useEffect(() => {
    const onFs = () => setIsFullscreen(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  useEffect(() => {
    if (isLocked) setMobileMenuOpen(false);
  }, [isLocked]);

  const changeFocal = (nextFocal: number) => {
    if (!driverRef.current) return;
    driverRef.current.setFocal(nextFocal);
    pushToStudio();
  };

  const changeHeight = (nextY: number) => {
    const driver = driverRef.current;
    if (!(driver instanceof MobileViewfinderDriver)) return;
    driver.setHeight(nextY);
    pushToStudio();
  };

  const selectStabilization = (preset: StabilizationPreset) => {
    stabilizationRef.current = preset;
    setStabilization(preset);
    if (driverRef.current instanceof MobileViewfinderDriver || driverRef.current instanceof XR6DoFViewfinderDriver) {
      driverRef.current.setStabilization(preset);
    }
  };

  const selectXrScale = (scale: XRScalePreset) => {
    xrScaleRef.current = scale;
    setXrScale(scale);
    if (driverRef.current instanceof XR6DoFViewfinderDriver) {
      driverRef.current.setScale(scale);
    }
  };

  const handleRecenterOrReset = () => {
    if (isMobile) {
      const driver = driverRef.current;
      if (driver instanceof MobileViewfinderDriver || driver instanceof XR6DoFViewfinderDriver) {
        driver.recenter(driver.sample());
      }
      return;
    }
    setLastTake(null);
    syncFromProject();
  };

  const requestLock = () => {
    if (viewfinderMode !== 'keyboard') return;
    const el = viewportRef.current;
    if (!el || document.pointerLockElement === el || typeof el.requestPointerLock !== 'function') return;
    try {
      const maybePromise = el.requestPointerLock() as unknown as Promise<void> | undefined;
      if (maybePromise && typeof maybePromise.catch === 'function') void maybePromise.catch(() => {});
    } catch {
      // 瀏覽器或測試環境不允許 Pointer Lock 時忽略，仍可使用方向鍵轉向
    }
  };

  const onViewportPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!allowViewportTouch) return;
    const target = e.target as HTMLElement | null;
    if (
      target?.closest(
        'button, input, [data-testid="viewfinder-joystick"], [data-testid="viewfinder-height-slider"], [data-testid="viewfinder-post-take"], [data-testid="viewfinder-permission-notice"]',
      )
    ) {
      return;
    }
    activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } catch {
      // 合成 PointerEvent 無法設定 capture 時忽略
    }
    if (activePointersRef.current.size === 2) {
      const [p1, p2] = [...activePointersRef.current.values()];
      pinchRef.current = {
        startDist: Math.hypot(p1.x - p2.x, p1.y - p2.y),
        startFocal: driverRef.current?.sample().focal ?? focal,
      };
    } else {
      pinchRef.current = null;
    }
  };

  const onViewportPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!allowViewportTouch) return;
    const prev = activePointersRef.current.get(e.pointerId);
    if (!prev) return;
    activePointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (activePointersRef.current.size === 1) {
      if (!showTouchMoveControls) return;
      const dx = e.clientX - prev.x;
      const dy = e.clientY - prev.y;
      const driver = driverRef.current;
      if (driver instanceof MobileViewfinderDriver && driver.applyTouchLook(dx, dy)) {
        clearAimIfActive();
        pushToStudio();
      }
    } else if (activePointersRef.current.size === 2 && pinchRef.current) {
      const [p1, p2] = [...activePointersRef.current.values()];
      const dist = Math.hypot(p1.x - p2.x, p1.y - p2.y);
      if (pinchRef.current.startDist > 10 && driverRef.current) {
        const nextFocal = Math.max(
          MIN_FOCAL,
          Math.min(MAX_FOCAL, pinchRef.current.startFocal * (dist / pinchRef.current.startDist)),
        );
        driverRef.current.setFocal(nextFocal);
        pushToStudio();
      }
    }
  };

  const onViewportPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!allowViewportTouch) return;
    activePointersRef.current.delete(e.pointerId);
    try {
      e.currentTarget.releasePointerCapture?.(e.pointerId);
    } catch {
      // 忽略合成事件 release 錯誤
    }
    if (activePointersRef.current.size < 2) pinchRef.current = null;
  };

  const updateJoystickFromEvent = (e: ReactPointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const dx = e.clientX - cx;
    const dy = e.clientY - cy;
    const dist = Math.hypot(dx, dy);
    const scale = dist > JOYSTICK_RADIUS && dist > 0 ? JOYSTICK_RADIUS / dist : 1;
    const tx = dx * scale;
    const ty = dy * scale;
    setJoyThumb({ x: tx, y: ty });
    joyVecRef.current = { x: tx / JOYSTICK_RADIUS, y: ty / JOYSTICK_RADIUS };
    ensureMobileLoop();
  };

  const onJoystickPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    joyPointerIdRef.current = e.pointerId;
    try {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } catch {
      // 忽略合成事件 capture 錯誤
    }
    updateJoystickFromEvent(e);
  };

  const onJoystickPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (joyPointerIdRef.current !== e.pointerId) return;
    e.stopPropagation();
    updateJoystickFromEvent(e);
  };

  const onJoystickPointerEnd = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (joyPointerIdRef.current !== e.pointerId) return;
    e.stopPropagation();
    joyPointerIdRef.current = null;
    try {
      e.currentTarget.releasePointerCapture?.(e.pointerId);
    } catch {
      // 忽略合成事件 release 錯誤
    }
    joyVecRef.current = { x: 0, y: 0 };
    setJoyThumb({ x: 0, y: 0 });
  };

  return (
    <div ref={hudRef} data-testid="viewfinder-hud" className="absolute inset-0 z-10 flex flex-col touch-none select-none">
      {isMobile ? (
        <header
          aria-label="取景模式工具列"
          className="relative flex shrink-0 items-center gap-1.5 border-b border-ink-800 bg-ink-900 pb-2 [padding-top:max(1.25rem,env(safe-area-inset-top))] [padding-left:max(0.75rem,env(safe-area-inset-left))] [padding-right:max(0.75rem,env(safe-area-inset-right))]"
        >
          <div role="group" aria-label="取景機位" className="flex min-w-0 items-center gap-1 overflow-x-auto">
            {project.cameras.map((cam, index) => (
              <button
                key={cam.id}
                className="btn min-h-10 shrink-0 px-3 text-sm"
                title={`快速鍵 ${index + 1}`}
                disabled={isLocked}
                aria-pressed={cam.id === targetCamera.id}
                onClick={() => setViewfinderCamera(cam.id)}
              >
                <span>{cam.name}</span>
                {cam.id === onAir && <span className="text-[11px] text-[#ff8a80]">上鏡</span>}
              </button>
            ))}
          </div>
          <span
            data-testid="viewfinder-mode-badge"
            className="shrink-0 rounded border border-ink-700 bg-ink-850 px-2 py-1 text-xs font-medium text-ink-200"
          >
            {MODE_LABELS[viewfinderMode]}
          </span>
          {targetCamera.track?.mode === 'aim' && (
            <span className="shrink-0 rounded border border-key/50 bg-key/15 px-2 py-1 text-xs text-key">注視中</span>
          )}
          {targetCamera.track?.mode === 'follow' && (
            <span className="shrink-0 rounded border border-emerald-400/40 bg-emerald-500/15 px-2 py-1 text-xs text-emerald-300">跟拍中</span>
          )}
          <div className="ml-auto flex shrink-0 items-center gap-1.5">
            <button className="btn-line min-h-10 px-3 text-sm" disabled={isLocked} onClick={handleRecenterOrReset}>
              歸零
            </button>
            <button
              className="btn min-h-10 px-3 text-sm"
              disabled={isLocked}
              aria-pressed={isFullscreen}
              onClick={() => void toggleMobileFullscreenLandscape().then(setIsFullscreen)}
            >
              {isFullscreen ? '退出全螢幕' : '橫向全螢幕'}
            </button>
            <button
              className="btn-line min-h-10 px-3 text-sm"
              disabled={isLocked}
              aria-expanded={mobileMenuOpen && !isLocked}
              onClick={() => setMobileMenuOpen((v) => !v)}
            >
              選單
            </button>
          </div>
          {mobileMenuOpen && !isLocked && (
            <div
              data-testid="viewfinder-mobile-menu"
              className="absolute right-2.5 top-full z-40 mt-1.5 flex w-[min(92vw,20rem)] flex-col gap-3 rounded-xl border border-ink-700 bg-ink-900/98 p-3.5 shadow-2xl"
              onPointerDown={(e) => e.stopPropagation()}
            >
              {viewfinderMode === '6dof' && (
                <div className="flex flex-col gap-1.5">
                  <span className="text-xs text-ink-400">位移比例尺</span>
                  <div role="group" aria-label="比例尺倍率" className="grid grid-cols-4 gap-1.5">
                    {SCALE_OPTIONS.map((s) => (
                      <button
                        key={s}
                        className="btn min-h-10 text-sm tabular-nums"
                        aria-pressed={xrScale === s}
                        onClick={() => selectXrScale(s)}
                      >
                        {s}×
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {(viewfinderMode === '3dof' || viewfinderMode === '6dof') && (
                <div className="flex flex-col gap-1.5">
                  <span className="text-xs text-ink-400">防手震</span>
                  <div role="group" aria-label="防手震" className="grid grid-cols-3 gap-1.5">
                    {STABILIZATION_OPTIONS.map((opt) => (
                      <button
                        key={opt.id}
                        className="btn min-h-10 text-sm"
                        aria-pressed={stabilization === opt.id}
                        onClick={() => selectStabilization(opt.id)}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <div className="grid grid-cols-3 gap-1.5">
                <button className="btn min-h-10 text-sm" aria-pressed={ruleOfThirds} onClick={() => setRuleOfThirds((v) => !v)}>
                  三分線
                </button>
                <button className="btn min-h-10 text-sm" disabled={!canUndo} onClick={performUndo}>
                  復原
                </button>
                <button className="btn min-h-10 text-sm" disabled={!canRedo} onClick={performRedo}>
                  重做
                </button>
              </div>
              <div className="grid grid-cols-2 gap-1.5 border-t border-ink-800 pt-2.5">
                <button
                  className="btn-line min-h-10 text-sm"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    onOpenFile();
                  }}
                >
                  開啟
                </button>
                <button
                  className="btn-line min-h-10 text-sm"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    onSave();
                  }}
                >
                  存檔
                </button>
                <button
                  className="btn col-span-2 min-h-10 text-sm text-ink-300"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    exitViewfinder(true);
                  }}
                >
                  切回編輯器
                </button>
              </div>
            </div>
          )}
        </header>
      ) : (
        <header aria-label="取景模式工具列" className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-ink-800 bg-ink-900/95 px-2.5 py-1.5">
          <button className="btn-line" disabled={isLocked} onClick={() => exitViewfinder(false)}>
            離開
          </button>
          <span className="mx-0.5 h-4 w-px bg-ink-700" />
          <div role="group" aria-label="取景機位" className="flex items-center gap-1">
            {project.cameras.map((cam, index) => (
              <button
                key={cam.id}
                className="btn px-2"
                title={`快速鍵 ${index + 1}`}
                disabled={isLocked}
                aria-pressed={cam.id === targetCamera.id}
                onClick={() => setViewfinderCamera(cam.id)}
              >
                <span>{cam.name}</span>
                {cam.id === onAir && <span className="text-[11px] text-[#ff8a80]">上鏡</span>}
              </button>
            ))}
          </div>
          <span data-testid="viewfinder-mode-badge" className="rounded border border-ink-700 bg-ink-850 px-2 py-0.5 text-xs text-ink-300">
            {MODE_LABELS[viewfinderMode]}
          </span>
          {targetCamera.track?.mode === 'aim' && (
            <span className="rounded border border-key/50 bg-key/15 px-2 py-0.5 text-xs text-key">注視中</span>
          )}
          {targetCamera.track?.mode === 'follow' && (
            <span className="rounded border border-emerald-400/40 bg-emerald-500/15 px-2 py-0.5 text-xs text-emerald-300">跟拍中</span>
          )}
          <div className="ml-auto flex items-center gap-1">
            <button className="btn px-2" disabled={isLocked || !canUndo} onClick={performUndo}>
              復原
            </button>
            <button className="btn px-2" disabled={isLocked || !canRedo} onClick={performRedo}>
              重做
            </button>
            <button className="btn px-2" aria-pressed={ruleOfThirds} onClick={() => setRuleOfThirds((v) => !v)}>
              三分線
            </button>
            <button className="btn-line px-2.5" disabled={isLocked} onClick={handleRecenterOrReset}>
              還原構圖
            </button>
          </div>
        </header>
      )}

      <div
        ref={viewportRef}
        data-testid="viewfinder-viewport"
        className={`@container-size relative flex min-h-0 flex-1 touch-none items-center justify-center overflow-hidden ${
          viewfinderMode === 'keyboard' ? 'cursor-crosshair' : ''
        }`}
        onClick={requestLock}
        onPointerDown={onViewportPointerDown}
        onPointerMove={onViewportPointerMove}
        onPointerUp={onViewportPointerUp}
        onPointerCancel={onViewportPointerUp}
      >
        <div
          ref={frameBoxRef}
          data-testid="viewfinder-frame"
          data-orientation={orientation}
          className={`relative ${
            viewfinderMode === '6dof'
              ? 'shadow-[0_0_0_200vmax_rgba(17,19,23,1)]'
              : 'shadow-[0_0_0_200vmax_rgba(17,19,23,0.92)]'
          } ${
            recordPhase === 'recording' ? 'outline-2 outline-red-500/90' : 'outline-1 outline-ink-600/90'
          }`}
          style={
            orientation === 'landscape'
              ? { width: 'min(100cqw, 100cqh * 16 / 9)', aspectRatio: '16 / 9' }
              : { height: 'min(100cqh, 100cqw * 16 / 9)', aspectRatio: '9 / 16' }
          }
        >
          {ruleOfThirds && (
            <div data-testid="rule-of-thirds" aria-hidden="true" className="pointer-events-none absolute inset-0">
              <div className="absolute inset-y-0 left-1/3 w-px bg-white/30" />
              <div className="absolute inset-y-0 left-2/3 w-px bg-white/30" />
              <div className="absolute inset-x-0 top-1/3 h-px bg-white/30" />
              <div className="absolute inset-x-0 top-2/3 h-px bg-white/30" />
            </div>
          )}
          {recordPhase === 'recording' && (
            <div
              data-testid="viewfinder-rec-indicator"
              className="pointer-events-none absolute left-3 top-3 flex items-center gap-1.5 rounded bg-ink-950/85 px-2.5 py-1 text-xs font-medium tracking-wider text-red-400 tabular-nums"
            >
              <span className="size-2 animate-pulse rounded-full bg-red-500" />
              <span>REC</span>
              <span className="text-ink-100">{formatTimecode(currentFrame)}</span>
            </div>
          )}
          {recordPhase === 'countdown' && (
            <div
              data-testid="viewfinder-countdown"
              className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center bg-ink-950/35"
            >
              <span className="text-6xl font-bold text-white tabular-nums drop-shadow-lg">{countdownLeft}</span>
              <span className="mt-2 rounded bg-ink-950/75 px-2.5 py-0.5 text-xs text-ink-200">準備錄製 · 按 R 取消</span>
            </div>
          )}
          {!isMobile && (
            <div className="pointer-events-none absolute bottom-2 left-2 rounded bg-ink-950/75 px-2 py-0.5 text-[11px] text-ink-300">
              {pointerLocked ? '滑鼠鎖定中（按 Esc 解鎖）' : '點擊畫面滑鼠轉向 · WASD/QE 移動 · 方向鍵轉向 · R 錄製 · G 打點'}
            </div>
          )}
        </div>

        {lastTake && recordPhase === 'idle' && (
          <div
            data-testid="viewfinder-post-take"
            className={`absolute ${
              isMobile ? 'bottom-28' : 'bottom-10'
            } left-1/2 z-30 flex max-w-[calc(100vw-2rem)] -translate-x-1/2 flex-wrap items-center justify-center gap-2 rounded-lg border border-ink-600 bg-ink-900/95 px-3 py-1.5 shadow-lg`}
            onClick={(e) => e.stopPropagation()}
            onPointerDown={(e) => e.stopPropagation()}
          >
            <span className="text-xs text-ink-300 tabular-nums">
              已錄製第 {lastTake.startFrame}–{lastTake.stopFrame} 格
            </span>
            <button className="btn-line px-2.5" onClick={replayLastTake}>
              重播剛錄片段
            </button>
            <button className="btn px-2.5 text-key" disabled={!canUndo} onClick={performUndo}>
              復原此次錄製
            </button>
          </div>
        )}

        {orientationMismatch && viewfinderMode !== '6dof' && (
          <div
            data-testid="viewfinder-orientation-hint"
            role="status"
            className="pointer-events-none absolute top-2 left-1/2 z-20 -translate-x-1/2 whitespace-nowrap rounded-full border border-ink-600 bg-ink-950/85 px-3 py-1 text-xs text-ink-200 shadow"
          >
            建議旋轉手機以獲得最大構圖畫面
          </div>
        )}

        {viewfinderMode === '6dof' && xrTrackingLost && (
          <div
            data-testid="viewfinder-tracking-lost"
            role="status"
            className="pointer-events-none absolute top-10 left-1/2 z-20 -translate-x-1/2 whitespace-nowrap rounded-full border border-amber-400/60 bg-ink-950/90 px-3 py-1 text-xs text-amber-200 shadow"
          >
            空間追蹤暫時中斷
          </div>
        )}

        {viewfinderNotice && (
          <div
            data-testid="viewfinder-permission-notice"
            role="status"
            className="absolute top-10 left-1/2 z-20 flex w-[min(92%,26rem)] -translate-x-1/2 items-start gap-2 rounded-lg border border-amber-400/50 bg-ink-900/95 px-3 py-2 text-xs leading-relaxed text-ink-100 shadow-lg"
            onPointerDown={(e) => e.stopPropagation()}
          >
            <span className="flex-1">{viewfinderNotice}</span>
            <button className="btn shrink-0 px-2 text-xs" onClick={() => setUi({ viewfinderNotice: null })}>
              關閉
            </button>
          </div>
        )}

        {showTouchMoveControls && (
          <>
            <div
              data-testid="viewfinder-joystick"
              aria-label="虛擬搖桿"
              role="application"
              className="absolute bottom-4 left-4 z-20 flex size-24 touch-none items-center justify-center rounded-full border border-ink-500/80 bg-ink-950/60 backdrop-blur-xs"
              onPointerDown={onJoystickPointerDown}
              onPointerMove={onJoystickPointerMove}
              onPointerUp={onJoystickPointerEnd}
              onPointerCancel={onJoystickPointerEnd}
            >
              <div
                className="pointer-events-none size-10 rounded-full bg-key/90 shadow-md"
                style={{ transform: `translate(${joyThumb.x}px, ${joyThumb.y}px)` }}
              />
            </div>

            <div
              data-testid="viewfinder-height-slider"
              className="absolute right-3 top-1/2 z-20 flex -translate-y-1/2 flex-col items-center gap-1.5 rounded-lg border border-ink-600/80 bg-ink-950/75 px-1.5 py-2.5 touch-none"
              onPointerDown={(e) => e.stopPropagation()}
              onTouchStart={(e) => e.stopPropagation()}
            >
              <span className="text-[11px] text-ink-300">高度</span>
              <input
                type="range"
                aria-label="機位高度"
                min={MIN_CAMERA_Y}
                max={heightMax}
                step={0.01}
                value={height}
                style={{ writingMode: 'vertical-lr', direction: 'rtl', height: '8.5rem' }}
                onChange={(e) => changeHeight(Number(e.target.value))}
                onPointerUp={(e) => e.currentTarget.blur()}
              />
              <span className="text-[11px] text-ink-200 tabular-nums">{height.toFixed(2)}m</span>
            </div>
          </>
        )}
      </div>

      <footer
        aria-label="取景模式控制列"
        className={`flex shrink-0 flex-wrap items-center border-t border-ink-800 bg-ink-900 ${
          isMobile
            ? 'gap-2 pt-2.5 [padding-bottom:max(0.75rem,env(safe-area-inset-bottom))] [padding-left:max(0.75rem,env(safe-area-inset-left))] [padding-right:max(0.75rem,env(safe-area-inset-right))]'
            : 'gap-3 px-3 py-2'
        }`}
      >
        <div role="group" aria-label="焦距快捷" className="flex items-center gap-1">
          {FOCAL_PRESETS.map((mm) => (
            <button
              key={mm}
              className={`btn tabular-nums ${isMobile ? 'min-h-10 px-2.5 text-sm' : 'px-2'}`}
              aria-pressed={focal === mm}
              onClick={() => changeFocal(mm)}
            >
              {mm}mm
            </button>
          ))}
        </div>
        <label className="flex items-center gap-2 text-ink-300">
          <span>焦距</span>
          <input
            type="range"
            aria-label="焦距"
            className={isMobile ? 'w-24' : 'w-28'}
            min={MIN_FOCAL}
            max={MAX_FOCAL}
            step={1}
            value={focal}
            onChange={(e) => changeFocal(Number(e.target.value))}
            onPointerUp={(e) => e.currentTarget.blur()}
          />
          <span className="w-12 text-right tabular-nums text-ink-100">{focal} mm</span>
        </label>
        {!isMobile && <span className="h-4 w-px bg-ink-700" />}
        <button
          className={`btn-line ${isMobile ? 'min-h-10 px-3 text-sm' : 'w-16'}`}
          disabled={!studio || isLocked}
          onClick={() => setPlaying(!playing)}
        >
          {playing ? '暫停' : '播放'}
        </button>
        <div className="flex min-w-36 flex-1 items-center gap-2">
          <input
            type="range"
            aria-label="目前影格"
            className="min-w-0 flex-1"
            min={0}
            max={maxFrame}
            step={1}
            disabled={isLocked}
            value={currentFrame}
            onChange={(e) => goTo(Number(e.target.value))}
            onPointerUp={(e) => e.currentTarget.blur()}
          />
          <span className="shrink-0 text-xs text-ink-300 tabular-nums" data-testid="viewfinder-frame-readout">
            {currentFrame} / {maxFrame} 格（{(currentFrame / TIMELINE_FPS).toFixed(2)} 秒）
          </span>
        </div>
        <div role="group" aria-label="錄製倒數" className="flex items-center gap-1">
          {COUNTDOWN_OPTIONS.map((sec) => (
            <button
              key={sec}
              className={`btn tabular-nums ${isMobile ? 'min-h-10 px-2.5 text-sm' : 'px-2'}`}
              disabled={isLocked}
              aria-pressed={countdownSec === sec}
              onClick={() => selectCountdownSec(sec)}
            >
              {sec}秒
            </button>
          ))}
        </div>
        <button
          className={
            isLocked
              ? `btn bg-red-600 font-medium text-white hover:bg-red-500 ${isMobile ? 'min-h-10 px-4 text-sm' : 'px-3'}`
              : `btn-line border-red-500/60 text-red-300 hover:bg-red-500/15 ${isMobile ? 'min-h-10 px-4 text-sm' : 'px-3'}`
          }
          disabled={!studio}
          onClick={toggleRecording}
        >
          {isLocked ? (isMobile ? '停止' : '停止 (R)') : isMobile ? '錄製' : '錄製 (R)'}
        </button>
        {!isMobile && (
          <button className="btn-solid px-3" disabled={isLocked} onClick={commitKey}>
            打點 (G)
          </button>
        )}
      </footer>
    </div>
  );
}
