import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { create } from 'zustand';
import { useStore } from '../project/store';
import { TIMELINE_FPS } from '../project/types';
import { pos, scrub, selectOwner, trackRef } from './TimelineDrag';
import { cameraRows, cutRow, lightRows, mannequinRows, propRows } from './TimelineRows';

/** 放到最大時一格約這麼寬（像素）。 */
const MAX_FRAME_WIDTH = 14;
/** 刻度數字之間至少留的寬度（像素）。 */
const TICK_WIDTH = 44;
const TICK_SECONDS = [1, 2, 5, 10, 15, 20, 30, 60];

/** 縮放 1 代表整個鏡頭段剛好放滿。 */
export const useZoom = create(() => ({ zoom: 1, max: 1 }));

const scrollRef: { current: HTMLDivElement | null } = { current: null };
const labelRef: { current: HTMLDivElement | null } = { current: null };
/** 縮放後要停在原本螢幕位置的那一點。 */
let anchor: { at: number; x: number } | null = null;

const labelEdge = () => scrollRef.current!.getBoundingClientRect().left + labelRef.current!.offsetWidth;

/** 以 x（螢幕座標）為中心縮放；沒有給就以播放頭為中心。 */
export function zoomTo(next: number, x?: number) {
  const { zoom, max } = useZoom.getState();
  const to = Math.min(max, Math.max(1, next));
  if (to === zoom) return;
  const r = trackRef.current!.getBoundingClientRect();
  if (x === undefined) {
    const { frame, project } = useStore.getState();
    const playhead = r.left + (r.width * frame) / Math.max(1, project.shot.frames - 1);
    const [left, right] = [labelEdge(), scrollRef.current!.getBoundingClientRect().right];
    x = playhead >= left && playhead <= right ? playhead : (left + right) / 2;
  }
  anchor = { at: (x - r.left) / r.width, x };
  useZoom.setState({ zoom: to });
}

function Slider({ frames, children }: { frames: number; children: ReactNode }) {
  const current = useStore((s) => Math.round(s.frame));
  return (
    <div
      ref={(el) => void (trackRef.current = el)}
      className="relative cursor-pointer touch-none select-none focus-visible:outline-2 focus-visible:outline-key"
      role="slider"
      tabIndex={0}
      aria-label="播放頭"
      aria-valuemin={0}
      aria-valuemax={frames - 1}
      aria-valuenow={current}
      onPointerDown={scrub}
    >
      {children}
    </div>
  );
}

function Playhead({ frames }: { frames: number }) {
  const frame = useStore((s) => s.frame);
  return <div className="pointer-events-none absolute inset-y-0 z-20 w-px bg-key" style={{ left: pos(frame, frames) }} />;
}

export function TimelineTracks() {
  const project = useStore((s) => s.project);
  const selection = useStore((s) => s.selection);
  const zoom = useZoom((s) => s.zoom);
  const [trackWidth, setTrackWidth] = useState(0);
  const content = useRef<HTMLDivElement>(null);
  const { frames } = project.shot;

  const rows = useMemo(
    () => [
      ...(project.cameras.length > 1 ? [cutRow(project)] : []),
      ...cameraRows(project, selection),
      ...project.mannequins.flatMap((m) => mannequinRows(project, m, selection)),
      ...project.props.flatMap((o) => propRows(project, o, selection)),
      ...project.lights.flatMap((l) => lightRows(project, l, selection)),
    ],
    [project, selection],
  );

  useEffect(() => {
    const box = scrollRef.current!;
    const measure = () => {
      const track = trackRef.current!;
      setTrackWidth(track.clientWidth);
      const padding = content.current!.clientWidth - track.clientWidth;
      const fit = box.clientWidth - labelRef.current!.offsetWidth - padding;
      const max = Math.max(1, (MAX_FRAME_WIDTH * (frames - 1)) / Math.max(1, fit));
      useZoom.setState((s) => ({ max, zoom: Math.min(s.zoom, max) }));
    };
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    observer.observe(trackRef.current!);
    measure();
    return () => observer.disconnect();
  }, [frames]);

  useLayoutEffect(() => {
    if (!anchor) return;
    const r = trackRef.current!.getBoundingClientRect();
    scrollRef.current!.scrollLeft += r.left + anchor.at * r.width - anchor.x;
    anchor = null;
  }, [zoom]);

  // 選取物件後，把它展開的軌道捲進畫面
  useLayoutEffect(() => {
    const own = [...labelRef.current!.querySelectorAll<HTMLElement>('[data-row]')].filter((el) => el.dataset.row!.split(':')[0] === selection?.id);
    own.at(-1)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    own[0]?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [selection]);

  // React 的 onWheel 是 passive，擋不掉瀏覽器本身的縮放
  useEffect(() => {
    const box = scrollRef.current!;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      zoomTo(useZoom.getState().zoom * Math.exp(-e.deltaY * 0.002), e.clientX);
    };
    box.addEventListener('wheel', onWheel, { passive: false });
    return () => box.removeEventListener('wheel', onWheel);
  }, []);

  // 播放中播放頭跑出畫面就翻頁
  useEffect(
    () =>
      useStore.subscribe((now, before) => {
        if (!now.playing || now.frame === before.frame || useZoom.getState().zoom <= 1) return;
        const r = trackRef.current!.getBoundingClientRect();
        const x = r.left + (r.width * now.frame) / Math.max(1, now.project.shot.frames - 1);
        const left = labelEdge();
        const right = scrollRef.current!.getBoundingClientRect().right - 16;
        if (x < left || x > right) scrollRef.current!.scrollLeft += x - left - 8;
      }),
    [],
  );

  const frameWidth = trackWidth / Math.max(1, frames - 1);
  const step = TIMELINE_FPS * (TICK_SECONDS.find((s) => s * TIMELINE_FPS * frameWidth >= TICK_WIDTH) ?? 60);
  const ticks = [];
  for (let f = 0; f < frames; f += step) ticks.push(f);

  return (
    <div ref={(el) => void (scrollRef.current = el)} className="max-h-52 overflow-auto [scrollbar-gutter:stable]">
      <div className="flex" style={{ width: `calc(6.5rem + (100% - 6.5rem) * ${zoom})` }}>
        <div ref={(el) => void (labelRef.current = el)} className="sticky left-0 z-30 w-26 shrink-0 bg-ink-900 text-[12px] text-ink-400">
          <div className="sticky top-0 z-10 h-5 bg-ink-900" />
          <div className="space-y-px">
            {rows.map((r) => (
              <div key={r.key} data-row={r.key} className="h-4 scroll-mt-5 truncate pr-2 leading-4">{r.label}</div>
            ))}
          </div>
        </div>
        <div ref={content} className="min-w-0 flex-1 overflow-x-clip px-2">
          <Slider frames={frames}>
            <div className="sticky top-0 z-10 h-5 overflow-hidden bg-ink-900 text-[11px] text-ink-400">
              {ticks.map((f) => (
                <span key={f} className="absolute border-l border-ink-600 pl-1" style={{ left: pos(f, frames) }}>{f}</span>
              ))}
            </div>
            <div className="space-y-px">
              {rows.map((r) => (
                <div key={r.key} className="relative h-4 rounded-sm bg-ink-800" onPointerDown={r.owner && (() => selectOwner(r.owner!))}>
                  {r.track}
                </div>
              ))}
            </div>
            <Playhead frames={frames} />
          </Slider>
        </div>
      </div>
    </div>
  );
}
