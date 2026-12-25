import { useRef, type PointerEvent as ReactPointerEvent } from 'react';
import { newId } from '../project/defaults';
import { beginDrag, edit, endDrag, patchCamera, patchShot, setFrame, setPlaying, useStore } from '../project/store';
import { MAX_FRAMES, TIMELINE_FPS } from '../project/types';
import { CAMERA_MOVES, cameraAt, makeCameraMove, type CameraMove } from '../shot/camera';
import { NumberField } from './fields';

export function goTo(frame: number) {
  const { frames } = useStore.getState().project.shot;
  setPlaying(false);
  setFrame(Math.min(Math.max(0, Math.round(frame)), frames - 1));
}

/** 拖曳期間持續回報指標所在的格。 */
function useScrub(track: React.RefObject<HTMLDivElement | null>, frames: number) {
  return (e: ReactPointerEvent, onFrame: (frame: number) => void, onEnd?: () => void) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const at = (x: number) => {
      const r = track.current!.getBoundingClientRect();
      return Math.round(Math.min(Math.max((x - r.left) / r.width, 0), 1) * (frames - 1));
    };
    const move = (ev: PointerEvent) => onFrame(at(ev.clientX));
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      onEnd?.();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    onFrame(at(e.clientX));
  };
}

export function Timeline() {
  const project = useStore((s) => s.project);
  const frame = useStore((s) => s.frame);
  const playing = useStore((s) => s.playing);
  const track = useRef<HTMLDivElement>(null);
  const { shot, camera, mannequins } = project;
  const current = Math.round(frame);
  const scrub = useScrub(track, shot.frames);
  const left = (f: number) => `${shot.frames > 1 ? (f / (shot.frames - 1)) * 100 : 0}%`;
  const key = camera.keys.find((k) => k.frame === current);

  const addKey = () => {
    const { position, target, focal } = cameraAt(camera, current);
    patchCamera({
      keys: [...camera.keys, { id: newId(), frame: current, position, target, focal }].sort((a, b) => a.frame - b.frame),
    });
  };
  const moveKey = (id: string, to: number) =>
    edit((p) => {
      if (p.camera.keys.some((k) => k.id !== id && k.frame === to)) return p;
      const keys = p.camera.keys.map((k) => (k.id === id ? { ...k, frame: to } : k)).sort((a, b) => a.frame - b.frame);
      return { ...p, camera: { ...p.camera, keys } };
    });

  const ticks = [];
  for (let f = 0; f < shot.frames; f += TIMELINE_FPS) ticks.push(f);

  return (
    <section aria-label="時間軸" className="border-t border-ink-800 bg-ink-900 px-3 py-2">
      <div className="mb-2 flex flex-wrap items-center gap-1">
        <button className="btn-line w-16" onClick={() => setPlaying(!playing)}>
          {playing ? '暫停' : '播放'}
        </button>
        <button className="btn" aria-label="回到開頭" onClick={() => goTo(0)}>⏮</button>
        <button className="btn" aria-label="上一格" onClick={() => goTo(current - 1)}>◀</button>
        <button className="btn" aria-label="下一格" onClick={() => goTo(current + 1)}>▶</button>
        <div className="w-16">
          <NumberField hideLabel label="目前格" step={1} min={0} max={shot.frames - 1} value={current} onChange={goTo} />
        </div>
        <span className="mr-3 text-ink-400 tabular-nums">{(current / TIMELINE_FPS).toFixed(2)} 秒</span>

        <span className="heading">長度</span>
        <div className="w-16">
          <NumberField
            hideLabel
            label="鏡頭段長度"
            step={1}
            min={1}
            max={MAX_FRAMES}
            value={shot.frames}
            onChange={(v) => {
              const frames = Math.round(v);
              patchShot({ frames });
              if (current >= frames) goTo(frames - 1);
            }}
          />
        </div>
        <span className="mr-auto text-ink-400 tabular-nums">格，{(shot.frames / TIMELINE_FPS).toFixed(2)} 秒</span>

        <button
          className="btn-line"
          onClick={() => (key ? patchCamera({ keys: camera.keys.filter((k) => k !== key) }) : addKey())}
        >
          {key ? '刪除關鍵影格' : '新增關鍵影格'}
        </button>
        <select
          aria-label="套用運鏡"
          className="field w-28"
          value=""
          onChange={(e) =>
            patchCamera({ keys: makeCameraMove(e.target.value as CameraMove, cameraAt(camera, current), shot.frames) })
          }
        >
          <option value="" disabled>套用運鏡…</option>
          {CAMERA_MOVES.map((m) => (
            <option key={m.id} value={m.id}>{m.label}</option>
          ))}
        </select>
        <button
          className="btn"
          disabled={camera.keys.length === 0}
          onClick={() => {
            const { position, target, focal } = cameraAt(camera, current);
            patchCamera({ keys: [], position, target, focal });
          }}
        >
          清除運鏡
        </button>
      </div>

      <div className="grid grid-cols-[5.5rem_1fr] gap-x-2">
        <div className="space-y-0.5 pt-5 text-ink-400">
          <div className="h-4 leading-4">運鏡</div>
          {mannequins.map((m) => (
            <div key={m.id} className="h-4 truncate leading-4">{m.name}</div>
          ))}
        </div>
        <div className="px-2">
          <div
            ref={track}
            className="relative cursor-pointer touch-none select-none"
            role="slider"
            tabIndex={0}
            aria-label="播放頭"
            aria-valuemin={0}
            aria-valuemax={shot.frames - 1}
            aria-valuenow={current}
            onPointerDown={(e) => scrub(e, goTo)}
          >
            <div className="relative h-5 text-[11px] text-ink-400">
              {ticks.map((f) => (
                <span key={f} className="absolute border-l border-ink-600 pl-1" style={{ left: left(f) }}>{f}</span>
              ))}
            </div>
            <div className="space-y-0.5">
              <div className="relative h-4 rounded-sm bg-ink-800">
                {camera.keys.filter((k) => k.frame < shot.frames).map((k) => (
                  <button
                    key={k.id}
                    aria-label={`關鍵影格 ${k.frame}`}
                    className={`absolute top-0.5 size-3 -translate-x-1/2 rotate-45 cursor-ew-resize ${k.frame === current ? 'bg-key' : 'bg-[#9ec1ff]'}`}
                    style={{ left: left(k.frame) }}
                    onPointerDown={(e) => {
                      goTo(k.frame);
                      beginDrag();
                      scrub(e, (f) => { moveKey(k.id, f); goTo(f); }, endDrag);
                    }}
                  />
                ))}
              </div>
              {mannequins.map((m) => (
                <div key={m.id} className="relative h-4 overflow-hidden rounded-sm bg-ink-800">
                  <div
                    className="absolute inset-y-0 right-0 opacity-70"
                    style={{ left: left(Math.max(0, Math.min(m.motion.startFrame, shot.frames - 1))), backgroundColor: m.roleColor }}
                  />
                </div>
              ))}
            </div>
            <div className="pointer-events-none absolute inset-y-0 w-px bg-key" style={{ left: left(frame) }} />
          </div>
        </div>
      </div>
    </section>
  );
}
