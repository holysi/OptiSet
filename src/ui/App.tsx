import { useEffect, useRef, useState } from 'react';
import { MOTION_LIBRARY } from '../motion/library';
import { download } from '../output/export';
import { ProjectFileError, parseProject, serializeProject } from '../project/file';
import { makeProject } from '../project/defaults';
import {
  beginDrag,
  edit,
  endDrag,
  isDirty,
  loadProject,
  markSaved,
  patchCameraPose,
  patchObject,
  patchShot,
  redo,
  removeObject,
  select,
  setFrame,
  setPlaying,
  undo,
  useStore,
} from '../project/store';
import { TIMELINE_FPS } from '../project/types';
import { Studio, type GizmoChange, type GizmoMode, type Rect, type ViewMode } from '../studio/studio';
import { CreditsDialog } from './CreditsDialog';
import { Inspector } from './Inspector';
import { ObjectList } from './ObjectList';
import { OutputDialog } from './OutputDialog';
import { Timeline, goTo } from './Timeline';
import { Dialog } from './fields';
import { setUi, useUi } from './uiStore';

function saveNow() {
  const { project } = useStore.getState();
  const name = project.shot.name.replace(/[\\/:*?"<>|]/g, '_') || 'optiset';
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
    const project = parseProject(await file.text());
    const known = new Set([...MOTION_LIBRARY.map((m) => m.id), ...project.importedMotions.map((m) => m.id)]);
    const lost = project.mannequins.find((m) => !known.has(m.motion.motionId));
    if (lost) throw new ProjectFileError(`專案檔損壞：找不到「${lost.name}」使用的動作。`);
    if (confirmDiscard()) loadProject(project);
  } catch (e) {
    setUi({ problem: e instanceof ProjectFileError ? e.message : `無法開啟專案：${(e as Error).message}` });
  }
}

function onGizmo(c: GizmoChange) {
  const { kind, id } = c.selection;
  if (kind === 'camera') patchCameraPose(c.mode === 'aim' ? { target: c.position } : { position: c.position });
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

function TopBar() {
  const { view, gizmo, fps, backend } = useUi();
  const shotName = useStore((s) => s.project.shot.name);
  const kind = useStore((s) => s.selection?.kind);
  const canUndo = useStore((s) => s.past.length > 0);
  const canRedo = useStore((s) => s.future.length > 0);
  const dirty = useStore((s) => s.project !== s.savedProject);
  const studio = useUi((s) => s.studio);
  const file = useRef<HTMLInputElement>(null);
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
      <button className="btn" onClick={() => file.current!.click()}>開啟</button>
      <input
        ref={file}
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
      <span className="ml-auto text-ink-400 tabular-nums" data-testid="stats" data-fps={fps}>{backend}</span>
      <button className="btn" onClick={() => setUi({ dialog: 'credits' })}>素材與授權</button>
      <button className="btn-solid" disabled={!studio} onClick={() => setUi({ dialog: 'output' })}>輸出</button>
    </header>
  );
}

function Viewport() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const area = useRef<HTMLDivElement>(null);
  const editor = useRef<HTMLDivElement>(null);
  const frameBox = useRef<HTMLDivElement>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const view = useUi((s) => s.view);
  const studio = useUi((s) => s.studio);
  const orientation = useStore((s) => s.project.camera.orientation);

  useEffect(() => {
    let cancelled = false;
    let created: Studio | null = null;
    const unsubscribe: (() => void)[] = [];
    const forceWebGL = new URLSearchParams(location.search).get('backend') === 'webgl';
    Studio.create(
      canvas.current!,
      editor.current!,
      {
        onPick: select,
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
        s.setSelection(state.selection, useUi.getState().gizmo);
        unsubscribe.push(
          useStore.subscribe((now, before) => {
            if (now.project !== before.project) void s.sync(now.project);
            if (now.frame !== before.frame) s.setFrame(now.frame);
            if (now.selection !== before.selection) s.setSelection(now.selection, useUi.getState().gizmo);
          }),
          useUi.subscribe((now, before) => {
            if (now.gizmo !== before.gizmo) s.setSelection(useStore.getState().selection, now.gizmo);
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
      studio.setViews({
        editor: view === 'camera' ? null : rect(editor.current),
        camera: view === 'editor' ? null : rect(frameBox.current),
      });
    };
    const observer = new ResizeObserver(measure);
    for (const el of [area.current!, editor.current!, frameBox.current!]) observer.observe(el);
    measure();
    return () => observer.disconnect();
  }, [studio, view, orientation]);

  return (
    <div ref={area} className="relative min-h-0 min-w-0 overflow-hidden bg-[#2a2d33]">
      <canvas ref={canvas} className="absolute inset-0 size-full" />
      <div className="absolute inset-0 flex">
        <div ref={editor} data-testid="editor-view" className={`relative min-w-0 touch-none overflow-hidden ${view === 'camera' ? 'hidden' : 'flex-[3]'}`} />
        <div
          className={`@container-size relative min-w-0 overflow-hidden ${view === 'editor' ? 'hidden' : 'flex flex-[2] items-center justify-center'} ${view === 'split' ? 'border-l border-ink-950' : ''}`}
        >
          <div
            ref={frameBox}
            data-testid="camera-view"
            className="shadow-[0_0_0_200vmax_var(--color-ink-950)]"
            style={
              orientation === 'landscape'
                ? { width: 'min(100cqw, 100cqh * 16 / 9)', aspectRatio: '16 / 9' }
                : { height: 'min(100cqh, 100cqw * 16 / 9)', aspectRatio: '9 / 16' }
            }
          />
        </div>
      </div>
      {(loading || failure) && (
        <div className="absolute inset-0 grid place-items-center bg-ink-950 p-8 text-center">
          <p role={failure ? 'alert' : 'status'} className="max-w-md leading-relaxed">{failure ?? '正在準備攝影棚…'}</p>
        </div>
      )}
    </div>
  );
}

function SaveNotice() {
  const { importedMotions: imported, mannequins } = useStore((s) => s.project);
  const close = () => setUi({ dialog: null });
  const used = imported.filter((i) => mannequins.some((m) => m.motion.motionId === i.id));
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

/** 播放：依實際時間推進播放頭；輸出不使用這條路徑。 */
function usePlayback() {
  const playing = useStore((s) => s.playing);
  useEffect(() => {
    if (!playing) return;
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
      setFrame(Math.min(Math.round(useStore.getState().frame), useStore.getState().project.shot.frames - 1));
    };
  }, [playing]);
}

function useShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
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
      else if (key === 'delete' && selection && selection.kind !== 'camera') {
        const { kind, id } = selection;
        run(() => removeObject(kind, id));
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
  const { dialog, problem } = useUi();
  return (
    <div className="grid h-full grid-rows-[2.75rem_minmax(0,1fr)_auto]">
      <TopBar />
      <main className="grid min-h-0 grid-cols-[15rem_minmax(0,1fr)_19rem]">
        <ObjectList />
        <Viewport />
        <Inspector />
      </main>
      <Timeline />
      {dialog === 'output' && <OutputDialog />}
      {dialog === 'credits' && <CreditsDialog />}
      {dialog === 'saveNotice' && <SaveNotice />}
      {problem && (
        <div role="alert" className="fixed bottom-4 left-1/2 z-10 flex max-w-xl -translate-x-1/2 items-start gap-3 rounded-lg border border-red-400/50 bg-ink-850 px-4 py-3 shadow-xl">
          <p className="leading-relaxed">{problem}</p>
          <button className="btn shrink-0" onClick={() => setUi({ problem: null })}>關閉</button>
        </div>
      )}
    </div>
  );
}
