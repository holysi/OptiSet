import { useRef } from 'react';
import { newId } from '../project/defaults';
import { cutTo, moveRange, patchCamera, patchShot, setPlaying, useStore } from '../project/store';
import { MAX_FRAMES, TIMELINE_FPS } from '../project/types';
import { CAMERA_MOVES, cameraAt, makeCameraMove, onAirAt, type CameraMove } from '../shot/camera';
import { goTo } from './TimelineDrag';
import { TimelineTracks, useZoom, zoomTo } from './TimelineTracks';
import { NumberField } from './fields';
import { useViewedCamera } from './uiStore';

export { goTo };

function Transport() {
  const playing = useStore((s) => s.playing);
  const current = useStore((s) => Math.round(s.frame));
  const frames = useStore((s) => s.project.shot.frames);
  return (
    <>
      <button className="btn-line w-16" onClick={() => setPlaying(!playing)}>
        {playing ? '暫停' : '播放'}
      </button>
      <button className="btn" aria-label="回到開頭" onClick={() => goTo(0)}>⏮</button>
      <button className="btn" aria-label="上一格" onClick={() => goTo(current - 1)}>◀</button>
      <button className="btn" aria-label="下一格" onClick={() => goTo(current + 1)}>▶</button>
      <div className="w-16">
        <NumberField hideLabel label="目前格" step={1} min={0} max={frames - 1} value={current} onChange={goTo} />
      </div>
      <span className="mr-3 text-ink-400 tabular-nums">{(current / TIMELINE_FPS).toFixed(2)} 秒</span>
    </>
  );
}

function Length() {
  /** 開始輸入時的播放頭；打到一半的數字較小時會暫時往前移，打完要回來。 */
  const before = useRef(0);
  const frames = useStore((s) => s.project.shot.frames);
  return (
    <>
      <span className="heading">長度</span>
      <div className="w-16" onFocus={() => (before.current = useStore.getState().frame)}>
        <NumberField
          hideLabel
          label="鏡頭段長度"
          step={1}
          min={1}
          max={MAX_FRAMES}
          value={frames}
          onChange={(v) => {
            const next = Math.round(v);
            patchShot({ frames: next });
            goTo(Math.min(before.current, next - 1));
          }}
        />
      </div>
      <span className="mr-auto text-ink-400 tabular-nums">格，{(frames / TIMELINE_FPS).toFixed(2)} 秒</span>
    </>
  );
}

function CutButtons() {
  const cameras = useStore((s) => s.project.cameras);
  const onAir = useStore((s) => onAirAt(s.project.shot, Math.round(s.frame)));
  if (cameras.length < 2) return null;
  return (
    <div role="group" aria-label="切換機位" className="mr-2 flex">
      {cameras.map((c, i) => (
        <button key={c.id} className="btn px-2" title={`快速鍵 ${i + 1}`} aria-pressed={c.id === onAir} onClick={() => cutTo(c.id)}>
          {c.name}
        </button>
      ))}
    </div>
  );
}

/** 作用於選取的機位；沒有選機位時作用於大畫面看的那一台。 */
function KeyTools() {
  const viewed = useViewedCamera();
  const id = useStore((s) => (s.selection?.kind === 'camera' ? s.selection.id : viewed));
  const camera = useStore((s) => s.project.cameras.find((c) => c.id === id) ?? s.project.cameras[0]);
  const hasKey = useStore((s) => camera.keys.some((k) => k.frame === Math.round(s.frame)));
  const now = () => Math.round(useStore.getState().frame);

  const toggleKey = () => {
    const frame = now();
    const { position, target, focal } = cameraAt(camera, frame);
    patchCamera(camera.id, {
      keys: hasKey
        ? camera.keys.filter((k) => k.frame !== frame)
        : [...camera.keys, { id: newId(), frame, position, target, focal }].sort((a, b) => a.frame - b.frame),
    });
  };
  const apply = (move: CameraMove) => {
    const frame = now();
    const range = moveRange(useStore.getState().project, camera.id, frame);
    const made = makeCameraMove(move, cameraAt(camera, frame), range);
    const kept = camera.keys.filter((k) => (k.frame < range.start || k.frame >= range.end) && !made.some((o) => o.frame === k.frame));
    patchCamera(camera.id, { keys: [...kept, ...made].sort((a, b) => a.frame - b.frame) });
  };

  return (
    <div className="flex items-center gap-1" title={`作用於${camera.name}`}>
      <button className="btn-line" onClick={toggleKey}>
        {hasKey ? '刪除關鍵影格' : '新增關鍵影格'}
      </button>
      <select aria-label="套用運鏡" className="field w-28" value="" onChange={(e) => apply(e.target.value as CameraMove)}>
        <option value="" disabled>套用運鏡…</option>
        {CAMERA_MOVES.map((m) => (
          <option key={m.id} value={m.id}>{m.label}</option>
        ))}
      </select>
      <button
        className="btn"
        disabled={camera.keys.length === 0}
        onClick={() => {
          const { position, target, focal } = cameraAt(camera, now());
          patchCamera(camera.id, { keys: [], position, target, focal });
        }}
      >
        清除運鏡
      </button>
    </div>
  );
}

function ZoomButtons() {
  const { zoom, max } = useZoom();
  return (
    <div className="ml-2 flex">
      <button className="btn px-2" aria-label="縮小時間軸" title="縮小時間軸" disabled={zoom <= 1} onClick={() => zoomTo(zoom / 1.6)}>−</button>
      <button className="btn px-2" aria-label="放大時間軸" title="放大時間軸（Ctrl 加滾輪）" disabled={zoom >= max} onClick={() => zoomTo(zoom * 1.6)}>＋</button>
      <button className="btn px-2" onClick={() => zoomTo(1)}>符合寬度</button>
    </div>
  );
}

export function Timeline() {
  return (
    <section aria-label="時間軸" className="border-t border-ink-800 bg-ink-900 px-3 py-2">
      <div className="mb-2 flex flex-wrap items-center gap-1">
        <Transport />
        <Length />
        <CutButtons />
        <KeyTools />
        <ZoomButtons />
      </div>
      <TimelineTracks />
    </section>
  );
}
