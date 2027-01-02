import { useEffect, useRef, useState } from 'react';
import { MOTION_LIBRARY } from '../motion/library';
import { download } from '../output/export';
import { ProjectFileError, parseProject, serializeProject } from '../project/file';
import { makeProject } from '../project/defaults';
import {
  addMove,
  beginDrag,
  cutTo,
  edit,
  endDrag,
  isDirty,
  loadProject,
  markSaved,
  patchCamera,
  patchCameraPose,
  insertVia,
  patchHold,
  patchObject,
  patchRoutePoint,
  patchShot,
  redo,
  removeCamera,
  removeCut,
  removeHold,
  removeMove,
  removeObject,
  removeSegment,
  removeVia,
  select,
  setFrame,
  setPlaying,
  setPresence,
  undo,
  useStore,
} from '../project/store';
import { TIMELINE_FPS } from '../project/types';
import { onAirAt } from '../shot/camera';
import { Studio, type GizmoChange, type GizmoMode, type Rect, type ViewMode } from '../studio/studio';
import { CreditsDialog } from './CreditsDialog';
import { Inspector } from './Inspector';
import { ObjectList } from './ObjectList';
import { OutputDialog } from './OutputDialog';
import { TemplateDialog } from './TemplateDialog';
import { Timeline, goTo } from './Timeline';
import { Dialog } from './fields';
import { ViewfinderHud } from './Viewfinder';
import {
  detectMobileViewport,
  enterViewfinderFromGesture,
  pruneDetail,
  setUi,
  toggleMobileFullscreenLandscape,
  useUi,
  useViewedCamera,
} from './uiStore';

const MAX_PROJECT_BYTES = 20 * 1024 * 1024;

function saveNow() {
  const { project } = useStore.getState();
  const name = project.shot.name.replace(/[\p{Cc}\\/:*?"<>|]/gu, '_').replace(/^\.+|\.+$/g, '').trim() || 'optiset';
  download({ name: `${name}.optiset.json`, blob: new Blob([serializeProject(project)], { type: 'application/json' }) });
  markSaved(project);
}
function save() {
  if (useStore.getState().project.importedMotions.length > 0) setUi({ dialog: 'saveNotice' });
  else saveNow();
}

const confirmDiscard = () => !isDirty() || window.confirm('目前的專案有未存檔的變更，確定要放棄嗎？');

async function open(file: File) {
  try {
    if (file.size > MAX_PROJECT_BYTES) throw new ProjectFileError('專案檔超過 20 MB 上限。');
    const project = parseProject(await file.text());
    const known = new Set([...MOTION_LIBRARY.map((m) => m.id), ...project.importedMotions.map((m) => m.id)]);
    const lost = project.mannequins.find((m) => m.motions.some((s) => !known.has(s.motionId)));
    if (lost) throw new ProjectFileError(`專案檔損壞：找不到「${lost.name}」使用的動作。`);
    if (confirmDiscard()) loadProject(project);
  } catch (e) {
    setUi({ problem: e instanceof ProjectFileError ? e.message : `無法開啟專案：${(e as Error).message}` });
  }
}

function onGizmo(c: GizmoChange) {
  const { kind, id } = c.selection;
  // 位移途中的把手在目的地上；除了道具的旋轉與縮放，拖曳都是在改路線，不可寫進起始站位
  const shaping = kind === 'prop' && (c.mode === 'rotate' || c.mode === 'scale') && !useUi.getState().routePoint;
  if (c.route && (kind === 'mannequin' || kind === 'prop') && !shaping) {
    patchRoutePoint(kind, id, c.route.moveId, c.route.via, c.position);
  } else if (c.hold && c.mode !== 'scale') {
    patchHold(id, c.hold.id, c.mode === 'rotate' ? { rotation: c.hold.rotation } : { offset: c.hold.offset });
  } else if (kind === 'camera') {
    if (c.mode === 'aim') {
      // 手動瞄準後不再注視假人，與燈具相同
      const camera = useStore.getState().project.cameras.find((o) => o.id === id);
      if (camera?.track?.mode === 'aim') patchCamera(id, { track: null });
    }
    patchCameraPose(id, c.mode === 'aim' ? { target: c.position } : { position: c.position });
  }
  else if (kind === 'light') patchObject('light', id, c.mode === 'aim' ? { target: c.position, aimAt: null } : { position: c.position });
  else if (kind === 'mannequin') patchObject('mannequin', id, c.mode === 'rotate' ? { heading: c.rotation[1] } : { position: c.position });
  else if (c.mode === 'rotate') patchObject('prop', id, { rotation: c.rotation });
  else if (c.mode === 'scale') patchObject('prop', id, { size: [Math.max(0.02, Math.abs(c.scale[0])), Math.max(0.02, Math.abs(c.scale[1])), Math.max(0.02, Math.abs(c.scale[2]))] });
  else patchObject('prop', id, { position: c.position });
}

const GIZMOS: { id: GizmoMode; label: string; key: string }[] = [
  { id: 'move', label: '移動', key: 'W' },
  { id: 'rotate', label: '旋轉', key: 'E' },
  { id: 'scale', label: '縮放', key: 'R' },
  { id: 'aim', label: '瞄準', key: 'T' },
];
const VIEWS: { id: ViewMode; label: string }[] = [
  { id: 'split', label: '並排' },
  { id: 'editor', label: '編輯視角' },
  { id: 'camera', label: '相機視角' },
];

function TopBar({ onOpenFile }: { onOpenFile: () => void }) {
  const { view, gizmo, fps, backend } = useUi();
  const shotName = useStore((s) => s.project.shot.name);
  const kind = useStore((s) => s.selection?.kind);
  const canUndo = useStore((s) => s.past.length > 0);
  const canRedo = useStore((s) => s.future.length > 0);
  const dirty = useStore((s) => s.project !== s.savedProject);
  const studio = useUi((s) => s.studio);
  const usable: Record<GizmoMode, boolean> = {
    move: !!kind,
    rotate: kind === 'mannequin' || kind === 'prop',
    scale: kind === 'prop',
    aim: kind === 'light' || kind === 'camera',
  };
  return (
    <header className="flex items-center gap-1 border-b border-ink-800 bg-ink-900 px-3">
      <h1 className="mr-2 font-semibold tracking-wide text-key">OptiSet</h1>
      <input
        aria-label="鏡頭段名稱"
        className="h-7 w-32 rounded bg-transparent px-2 hover:bg-ink-800 focus:bg-ink-950 focus:outline-1 focus:outline-key"
        value={shotName}
        maxLength={40}
        onChange={(e) => patchShot({ name: e.target.value })}
      />
      {dirty && <span className="text-ink-400">未存檔</span>}
      <button className="btn ml-2" onClick={() => confirmDiscard() && loadProject(makeProject())}>新專案</button>
      <button className="btn" onClick={() => setUi({ dialog: 'templates' })}>載入樣板</button>
      <button className="btn" onClick={onOpenFile}>開啟</button>
      <button className="btn" onClick={save}>存檔</button>
      <span className="mx-1 h-4 w-px bg-ink-700" />
      <button className="btn" disabled={!canUndo} onClick={undo}>復原</button>
      <button className="btn" disabled={!canRedo} onClick={redo}>重做</button>
      <span className="mx-1 h-4 w-px bg-ink-700" />
      <div role="group" aria-label="操作方式" className="flex">
        {GIZMOS.map((g) => (
          <button key={g.id} className="btn px-2" title={`快速鍵 ${g.key}`} aria-pressed={gizmo === g.id} disabled={!usable[g.id]} onClick={() => setUi({ gizmo: g.id })}>
            {g.label}
          </button>
        ))}
      </div>
      <span className="mx-1 h-4 w-px bg-ink-700" />
      <div role="group" aria-label="視角" className="flex">
        {VIEWS.map((v) => (
          <button key={v.id} className="btn px-2" aria-pressed={view === v.id} onClick={() => setUi({ view: v.id })}>
            {v.label}
          </button>
        ))}
      </div>
      <span className="mx-1 h-4 w-px bg-ink-700" />
      <button className="btn px-2" disabled={!studio} onClick={() => void enterViewfinderFromGesture()}>
        取景模式
      </button>
      <span className="ml-auto text-ink-400 tabular-nums" data-testid="stats" data-fps={fps}>{backend}</span>
      <button className="btn" onClick={() => setUi({ dialog: 'credits' })}>素材與授權</button>
      <button className="btn-solid" disabled={!studio} onClick={() => setUi({ dialog: 'output' })}>輸出</button>
    </header>
  );
}

function MobileStartupOverlay({ onOpenFile }: { onOpenFile: () => void }) {
  const project = useStore((s) => s.project);
  const studio = useUi((s) => s.studio);
  const [isFs, setIsFs] = useState(() => typeof document !== 'undefined' && !!document.fullscreenElement);
  useEffect(() => {
    const onFs = () => setIsFs(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);
  return (
    <div
      data-testid="mobile-startup-overlay"
      className="fixed inset-0 z-20 flex flex-col items-center justify-center bg-ink-950/95 [padding:max(1.5rem,env(safe-area-inset-top))_max(1.5rem,env(safe-area-inset-right))_max(1.5rem,env(safe-area-inset-bottom))_max(1.5rem,env(safe-area-inset-left))] text-center"
    >
      <div className="w-full max-w-sm rounded-xl border border-ink-800 bg-ink-900/95 p-6 shadow-2xl">
        <h1 className="text-xl font-semibold tracking-wide text-key">OptiSet</h1>
        <p className="mt-1 text-xs text-ink-400">行動取景模式</p>
        <div className="mt-4 rounded-lg border border-ink-800 bg-ink-950/80 px-4 py-3 text-left">
          <div className="truncate font-medium text-ink-100" data-testid="mobile-shot-name">
            {project.shot.name}
          </div>
          <div className="mt-1 text-xs text-ink-400 tabular-nums">
            {project.shot.orientation === 'landscape' ? '橫式 16:9' : '直式 9:16'} · {project.shot.frames} 格 · {project.cameras.length} 個機位
          </div>
        </div>
        <div className="mt-5 flex flex-col gap-2.5">
          <button
            className="btn-solid h-11 w-full text-sm"
            disabled={!studio}
            onClick={() => void enterViewfinderFromGesture()}
          >
            進入取景模式
          </button>
          <button
            className="btn-line h-11 w-full text-sm"
            onClick={() => void toggleMobileFullscreenLandscape().then(setIsFs)}
          >
            {isFs ? '退出全螢幕' : '橫向全螢幕'}
          </button>
          <button className="btn-line h-11 w-full text-sm" onClick={() => setUi({ dialog: 'templates' })}>
            載入樣板
          </button>
          <button className="btn-line h-11 w-full text-sm" onClick={onOpenFile}>
            開啟專案檔（.optiset.json）
          </button>
          <button className="btn h-10 w-full text-sm text-ink-300" onClick={() => setUi({ mobileOverlay: false })}>
            切換至桌機編輯器
          </button>
        </div>
      </div>
    </div>
  );
}

function Viewport({ onOpenFile }: { onOpenFile: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const area = useRef<HTMLDivElement>(null);
  const editor = useRef<HTMLDivElement>(null);
  const frameBox = useRef<HTMLDivElement>(null);
  const viewfinderFrameBox = useRef<HTMLDivElement>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const view = useUi((s) => s.view);
  const viewfinder = useUi((s) => s.viewfinder);
  const viewfinderMode = useUi((s) => s.viewfinderMode);
  const viewfinderCameraId = useUi((s) => s.viewfinderCameraId);
  const xrDomOverlay = viewfinder && viewfinderMode === '6dof';

  useEffect(() => {
    document.documentElement.toggleAttribute('data-xr-overlay', xrDomOverlay);
    return () => document.documentElement.removeAttribute('data-xr-overlay');
  }, [xrDomOverlay]);
  const studio = useUi((s) => s.studio);
  const orientation = useStore((s) => s.project.shot.orientation);
  const cameras = useStore((s) => s.project.cameras);
  const onAir = useStore((s) => onAirAt(s.project.shot, Math.round(s.frame)));
  const viewed = useViewedCamera();
  const pinned = useUi((s) => s.pinnedCamera);
  const placing = useUi((s) => s.placing);
  const thumbs = useRef(new Map<string, HTMLElement>());
  const others = cameras.filter((o) => o.id !== viewed);
  const otherIds = others.map((o) => o.id).join();

  useEffect(() => {
    let cancelled = false;
    let created: Studio | null = null;
    const unsubscribe: (() => void)[] = [];
    const forceWebGL = detectMobileViewport() || new URLSearchParams(location.search).get('backend') === 'webgl';
    Studio.create(
      canvas.current!,
      editor.current!,
      {
        onPick: (selection) => {
          setUi({ routePoint: null });
          select(selection);
        },
        onRoutePick: (routePoint) => setUi({ routePoint, gizmo: 'move', detail: { type: 'move', id: routePoint.moveId } }),
        onRouteInsert: (moveId, index, position) => {
          const { selection } = useStore.getState();
          if (selection?.kind !== 'mannequin' && selection?.kind !== 'prop') return;
          insertVia(selection.kind, selection.id, moveId, index, position);
          setUi({ routePoint: { moveId, via: index }, gizmo: 'move', detail: { type: 'move', id: moveId } });
        },
        onGround: (position) => {
          const { placing: target } = useUi.getState();
          setUi({ placing: null });
          if (!target) return;
          const id = addMove(target.kind, target.id, Math.round(useStore.getState().frame), position);
          if (id) setUi({ routePoint: { moveId: id, via: null }, gizmo: 'move', detail: { type: 'move', id } });
        },
        onGizmo,
        onGizmoStart: beginDrag,
        onGizmoEnd: endDrag,
        onStats: (s) => setUi(s),
        onProblem: (problem) => setUi({ problem }),
        onDeviceLost: () => setFailure('顯示卡中斷了算圖。請先存檔，再重新整理頁面。'),
      },
      forceWebGL,
    )
      .then(async (s) => {
        if (cancelled) return s.dispose();
        created = s;
        const state = useStore.getState();
        await s.sync(state.project);
        if (cancelled) return;
        const show = () => s.setSelection(useStore.getState().selection, useUi.getState().gizmo, useUi.getState().routePoint);
        show();
        unsubscribe.push(
          useStore.subscribe((now, before) => {
            if (now.loads !== before.loads) {
              if (useUi.getState().viewfinder) {
                const opening = now.project.cameras.some((c) => c.id === now.project.shot.opening)
                  ? now.project.shot.opening
                  : (now.project.cameras[0]?.id ?? null);
                s.setViewfinderPose(null);
                setUi({ viewfinderCameraId: opening, viewfinderRecording: false });
              }
            }
            if (now.project !== before.project) {
              void s.sync(now.project);
              const vfCam = useUi.getState().viewfinderCameraId;
              if (vfCam && !now.project.cameras.some((c) => c.id === vfCam)) {
                setUi({ viewfinderCameraId: now.project.cameras[0]?.id ?? null });
              }
            }
            if (now.frame !== before.frame) s.setFrame(now.frame);
            if (now.selection !== before.selection) {
              setUi({ routePoint: null, detail: null, placing: null });
              show();
            }
            if (now.project !== before.project) pruneDetail(now.project, before.project);
          }),
          useUi.subscribe((now, before) => {
            if (now.gizmo !== before.gizmo || now.routePoint !== before.routePoint) show();
            if (now.placing !== before.placing) s.setPlacing(!!now.placing);
          }),
        );
        setUi({ studio: s });
        setLoading(false);
      })
      .catch((e: Error) => {
        if (!cancelled) setFailure(`無法啟動 3D 畫面。請使用最新版的桌面版 Chrome 或 Edge，並確認已開啟硬體加速。（${e.message}）`);
      });
    return () => {
      cancelled = true;
      unsubscribe.forEach((f) => f());
      created?.dispose();
      setUi({ studio: null });
    };
  }, []);

  useEffect(() => {
    if (!studio) return;
    const measure = () => {
      const origin = canvas.current!.getBoundingClientRect();
      const rect = (el: HTMLElement | null): Rect | null => {
        const r = el?.getBoundingClientRect();
        return r && r.width > 1 ? { x: r.left - origin.left, y: r.top - origin.top, width: r.width, height: r.height } : null;
      };
      if (viewfinder) {
        const targetId = viewfinderCameraId && cameras.some((c) => c.id === viewfinderCameraId) ? viewfinderCameraId : viewed;
        const box = rect(viewfinderFrameBox.current);
        studio.setViews({ editor: null, cameras: box ? [{ id: targetId, rect: box }] : [] });
        return;
      }
      studio.setViews({
        editor: view === 'camera' ? null : rect(editor.current),
        cameras: view === 'editor' ? [] : [[viewed, frameBox.current] as const, ...thumbs.current].flatMap(([id, el]) => {
          const box = rect(el);
          return box ? [{ id, rect: box }] : [];
        }),
      });
    };
    const observer = new ResizeObserver(measure);
    for (const el of [area.current!, editor.current!, frameBox.current!, viewfinderFrameBox.current, ...thumbs.current.values()]) {
      if (el) observer.observe(el);
    }
    measure();
    return () => observer.disconnect();
  }, [studio, view, orientation, viewed, otherIds, viewfinder, viewfinderCameraId, cameras]);

  return (
    <div ref={area} className={`relative min-h-0 min-w-0 overflow-hidden ${xrDomOverlay ? 'bg-transparent' : 'bg-[#2a2d33]'}`}>
      <canvas ref={canvas} className={`absolute inset-0 size-full ${xrDomOverlay ? 'pointer-events-none opacity-0' : ''}`} />
      <div className={viewfinder ? 'hidden' : 'absolute inset-0 flex'}>
        <div
          ref={editor}
          data-testid="editor-view"
          className={`relative min-w-0 touch-none overflow-hidden ${view === 'camera' ? 'hidden' : 'flex-[3]'} ${placing ? 'cursor-crosshair' : ''}`}
        >
          {placing && (
            <p role="status" className="pointer-events-none absolute inset-x-0 top-3 mx-auto w-fit rounded bg-ink-950/85 px-3 py-1.5">
              點地面選擇目的地，按 Esc 取消。
            </p>
          )}
        </div>
        <div className={`min-w-0 flex-col ${view === 'editor' ? 'hidden' : 'flex flex-[2]'} ${view === 'split' ? 'border-l border-ink-950' : ''}`}>
          <div className="@container-size relative flex min-h-0 flex-1 items-center justify-center overflow-hidden">
            <div
              ref={frameBox}
              data-testid="camera-view"
              className="relative shadow-[0_0_0_200vmax_var(--color-ink-950)]"
              style={
                orientation === 'landscape'
                  ? { width: 'min(100cqw, 100cqh * 16 / 9)', aspectRatio: '16 / 9' }
                  : { height: 'min(100cqh, 100cqw * 16 / 9)', aspectRatio: '9 / 16' }
              }
            >
              {cameras.length > 1 && (
                <div className="absolute left-1 top-1 flex items-center gap-1 rounded bg-ink-950/80 px-2 py-0.5">
                  <span data-testid="viewed-camera">{cameras.find((o) => o.id === viewed)!.name}</span>
                  {viewed === onAir && <span className="text-[#ff8a80]">上鏡</span>}
                  {pinned && <button className="btn px-1" onClick={() => setUi({ pinnedCamera: null })}>跟隨切換</button>}
                </div>
              )}
            </div>
          </div>
          {others.length > 0 && (
            <div role="group" aria-label="其他機位" className="flex h-28 shrink-0 justify-center gap-2 border-t border-ink-950 p-1.5">
              {others.map((o) => (
                <button
                  key={o.id}
                  ref={(el) => {
                    if (el) thumbs.current.set(o.id, el);
                    return () => void thumbs.current.delete(o.id);
                  }}
                  title="固定看這個機位"
                  aria-label={`查看${o.name}`}
                  className="relative h-full cursor-pointer outline-1 outline-ink-600 hover:outline-key focus-visible:outline-2 focus-visible:outline-key"
                  style={{ aspectRatio: orientation === 'landscape' ? '16 / 9' : '9 / 16' }}
                  onClick={() => setUi({ pinnedCamera: o.id })}
                >
                  <span className="absolute left-0 top-0 max-w-full truncate bg-ink-950/80 px-1 text-[11px]">
                    {o.name}{o.id === onAir && <span className="ml-1 text-[#ff8a80]">上鏡</span>}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
      {viewfinder && <ViewfinderHud frameBoxRef={viewfinderFrameBox} onOpenFile={onOpenFile} onSave={save} />}
      {(loading || failure) && (
        <div className="absolute inset-0 z-30 grid place-items-center bg-ink-950 p-8 text-center">
          <p role={failure ? 'alert' : 'status'} className="max-w-md leading-relaxed">{failure ?? '正在準備攝影棚…'}</p>
        </div>
      )}
    </div>
  );
}

function SaveNotice() {
  const { importedMotions: imported, mannequins } = useStore((s) => s.project);
  const close = () => setUi({ dialog: null });
  const used = imported.filter((i) => mannequins.some((m) => m.motions.some((o) => o.motionId === i.id)));
  return (
    <Dialog title="專案內含匯入的動作" onClose={close}>
      <p className="leading-relaxed">
        專案檔會包含這些動作的完整資料：{imported.map((m) => m.fileName).join('、')}。
        把專案檔分享給別人，等於一併散布這些動作。請先確認來源的授權允許這麼做，例如 Mixamo 不允許散布原始動作檔。
      </p>
      <div className="mt-4 flex justify-end gap-2">
        {used.length < imported.length && (
          <button className="btn-line mr-auto" onClick={() => {
            edit((p) => ({ ...p, importedMotions: used }));
            if (used.length === 0) close();
          }}>
            移除未使用的動作
          </button>
        )}
        <button className="btn-line" onClick={close}>取消</button>
        <button className="btn-solid" onClick={() => { saveNow(); close(); }}>了解，存檔</button>
      </div>
    </Dialog>
  );
}

/** 播放：依實際時間推進播放頭；輸出不使用這條路徑。WebXR 6DoF 期間改由 XR 影格迴圈推進。 */
function usePlayback() {
  const playing = useStore((s) => s.playing);
  const xrActive = useUi((s) => s.viewfinder && s.viewfinderMode === '6dof');
  useEffect(() => {
    if (!playing || xrActive) return;
    let last = performance.now();
    let raf = requestAnimationFrame(function step(now) {
      const { frame, project } = useStore.getState();
      const next = frame + ((now - last) / 1000) * TIMELINE_FPS;
      last = now;
      setFrame(next >= project.shot.frames ? 0 : next);
      raf = requestAnimationFrame(step);
    });
    return () => {
      cancelAnimationFrame(raf);
      if (!useUi.getState().viewfinderRecording) {
        setFrame(Math.min(Math.round(useStore.getState().frame), useStore.getState().project.shot.frames - 1));
      }
    };
  }, [playing, xrActive]);
}

/** 刪除細項；沒有選取細項時回傳 false。 */
function removeDetail(): boolean {
  const { selection, project } = useStore.getState();
  const { detail, routePoint } = useUi.getState();
  const done = () => {
    setUi({ detail: null, routePoint: null });
    return true;
  };
  if (detail?.type === 'cut') {
    removeCut(detail.id);
    return done();
  }
  if (!selection || !detail) return false;
  const { kind, id } = selection;
  if (kind === 'mannequin' || kind === 'prop') {
    if (routePoint && routePoint.via !== null) {
      removeVia(kind, id, routePoint.moveId, routePoint.via);
      setUi({ routePoint: null });
      return true;
    }
    if (detail.type === 'move') return removeMove(kind, id, detail.id), done();
    if (detail.type === 'segment') return removeSegment(id, detail.id), done();
    if (detail.type === 'hold') return removeHold(id, detail.id), done();
  }
  if (kind !== 'camera' && detail.type === 'span') {
    const object = [...project.mannequins, ...project.props, ...project.lights].find((o) => o.id === id);
    const presence = object?.presence?.filter((_, i) => String(i) !== detail.id) ?? null;
    return setPresence(kind, id, presence?.length ? presence : null), done();
  }
  if (kind === 'camera' && detail.type === 'key') {
    const camera = project.cameras.find((o) => o.id === id);
    if (camera) patchCamera(id, { keys: camera.keys.filter((k) => k.id !== detail.id) });
    return done();
  }
  return false;
}

function useShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (useUi.getState().viewfinder) return;
      const el = e.target as HTMLElement;
      // 對話框開啟時（尤其是輸出中）不可更動專案
      if (document.querySelector('dialog[open]')) return;
      if (el.closest('input:not([type=range]):not([type=checkbox]), select, textarea')) return;
      const { selection, frame, playing } = useStore.getState();
      const command = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      const run = (f: () => void) => {
        e.preventDefault();
        f();
      };
      if (command && key === 's') run(save);
      else if (command && (key === 'y' || (key === 'z' && e.shiftKey))) run(redo);
      else if (command && key === 'z') run(undo);
      else if (command) return;
      else if (key === ' ' && !el.closest('button')) run(() => setPlaying(!playing));
      else if (key === 'arrowleft' && el.tagName !== 'INPUT') run(() => goTo(frame - 1));
      else if (key === 'arrowright' && el.tagName !== 'INPUT') run(() => goTo(frame + 1));
      else if (key === 'escape' && useUi.getState().placing) run(() => setUi({ placing: null }));
      else if (/^[123]$/.test(key)) {
        const camera = useStore.getState().project.cameras[Number(key) - 1];
        if (camera) run(() => cutTo(camera.id));
      } else if (key === 'delete') {
        run(() => {
          if (removeDetail() || !selection) return;
          if (selection.kind === 'camera') removeCamera(selection.id);
          else removeObject(selection.kind, selection.id);
        });
      } else {
        const g = GIZMOS.find((x) => x.key.toLowerCase() === key);
        if (g) setUi({ gizmo: g.id });
      }
    };
    const onLeave = (e: BeforeUnloadEvent) => {
      if (isDirty()) e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('beforeunload', onLeave);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('beforeunload', onLeave);
    };
  }, []);
}

export function App() {
  usePlayback();
  useShortcuts();
  const { dialog, problem, viewfinder, mobileOverlay } = useUi();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const triggerOpen = () => fileInputRef.current?.click();
  const hideEditor = viewfinder || mobileOverlay;

  useEffect(() => {
    const syncViewport = () => setUi({ isMobile: detectMobileViewport() });
    window.addEventListener('resize', syncViewport);
    window.addEventListener('orientationchange', syncViewport);
    return () => {
      window.removeEventListener('resize', syncViewport);
      window.removeEventListener('orientationchange', syncViewport);
    };
  }, []);

  return (
    <div className={hideEditor ? 'grid h-full grid-rows-[minmax(0,1fr)]' : 'grid h-full grid-rows-[2.75rem_minmax(0,1fr)_auto]'}>
      <input
        ref={fileInputRef}
        type="file"
        aria-label="開啟專案檔"
        accept=".json"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void open(f);
        }}
      />
      {!hideEditor && <TopBar onOpenFile={triggerOpen} />}
      <main className={hideEditor ? 'grid min-h-0 grid-cols-[minmax(0,1fr)]' : 'grid min-h-0 grid-cols-[15rem_minmax(0,1fr)_19rem]'}>
        {!hideEditor && <ObjectList />}
        <Viewport onOpenFile={triggerOpen} />
        {!hideEditor && <Inspector />}
      </main>
      {!hideEditor && <Timeline />}
      {mobileOverlay && !viewfinder && <MobileStartupOverlay onOpenFile={triggerOpen} />}
      {dialog === 'output' && <OutputDialog />}
      {dialog === 'credits' && <CreditsDialog />}
      {dialog === 'saveNotice' && <SaveNotice />}
      {dialog === 'templates' && <TemplateDialog />}
      {problem && (
        <div role="alert" className="fixed bottom-4 left-1/2 z-40 flex max-w-xl -translate-x-1/2 items-start gap-3 rounded-lg border border-red-400/50 bg-ink-850 px-4 py-3 shadow-xl">
          <p className="leading-relaxed">{problem}</p>
          <button className="btn shrink-0" onClick={() => setUi({ problem: null })}>關閉</button>
        </div>
      )}
    </div>
  );
}
