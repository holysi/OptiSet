import type { CSSProperties, PointerEvent as ReactPointerEvent, ReactNode } from 'react';
import { patchCamera, useStore } from '../project/store';
import type { Camera, CameraKey } from '../project/types';
import { clamp, dragFrames, goTo, pick, pos, snap, snapTargets, width } from './TimelineDrag';
import { useUi, type Detail } from './uiStore';

export type Edge = 'start' | 'end' | 'body';

const FOCUS = 'focus-visible:outline-2 focus-visible:outline-key';

const useSelected = (type: Detail['type'], id: string) => useUi((s) => s.detail?.type === type && s.detail.id === id);

/** 一段有起訖的細項。edges 列出可以拖曳的邊。 */
export function Block(p: {
  label?: string;
  from: number;
  to: number;
  frames: number;
  type?: Detail['type'];
  id?: string;
  className?: string;
  style?: CSSProperties;
  edges?: Edge[];
  onPick(): void;
  onDrag?(edge: Edge, e: ReactPointerEvent): void;
  children?: ReactNode;
}) {
  const selected = useSelected(p.type ?? 'span', p.id ?? '');
  if (p.from >= p.frames) return null;
  return (
    <button
      aria-label={p.label}
      aria-pressed={p.type ? selected : undefined}
      className={`absolute inset-y-0 min-w-2 overflow-hidden rounded-sm text-left text-[11px] leading-4 ${p.edges?.includes('body') ? 'cursor-grab' : 'cursor-pointer'} ${selected ? 'z-[1] outline-1 -outline-offset-1 outline-key' : ''} ${FOCUS} ${p.className ?? ''}`}
      style={{ left: pos(p.from, p.frames), width: width(p.from, p.to, p.frames), ...p.style }}
      onPointerDown={(e) => {
        e.stopPropagation();
        if (e.button !== 0) return;
        p.onPick();
        const edge = ((e.target as HTMLElement).dataset.edge ?? 'body') as Edge;
        if (p.edges?.includes(edge)) p.onDrag!(edge, e);
        else e.preventDefault();
      }}
      // 鍵盤啟動；滑鼠已在 pointerdown 處理
      onClick={(e) => e.detail === 0 && p.onPick()}
    >
      <span className="pointer-events-none block truncate px-1.5">{p.children}</span>
      {p.edges?.includes('start') && <span data-edge="start" className="absolute inset-y-0 left-0 w-1.5 cursor-ew-resize bg-ink-100/30" />}
      {p.edges?.includes('end') && <span data-edge="end" className="absolute inset-y-0 right-0 w-1.5 cursor-ew-resize bg-ink-100/30" />}
    </button>
  );
}

export function Diamond({ camera, mark, frames }: { camera: Camera; mark: CameraKey; frames: number }) {
  const current = useStore((s) => Math.round(s.frame) === mark.frame);
  const selected = useSelected('key', mark.id);
  const choose = () => {
    pick({ kind: 'camera', id: camera.id }, { type: 'key', id: mark.id });
    goTo(mark.frame);
  };
  const drag = (delta: number, tolerance: number, targets: number[]) => {
    const to = clamp(snap(delta, [mark.frame], targets, tolerance) + mark.frame, 0, frames - 1);
    const keys = useStore.getState().project.cameras.find((c) => c.id === camera.id)?.keys;
    if (!keys || keys.some((k) => k.id !== mark.id && k.frame === to)) return;
    patchCamera(camera.id, { keys: keys.map((k) => (k.id === mark.id ? { ...k, frame: to } : k)).sort((a, b) => a.frame - b.frame) });
    goTo(to);
  };
  return (
    <button
      aria-label={`關鍵影格 ${mark.frame}`}
      aria-pressed={selected}
      className={`absolute top-0.5 size-3 -translate-x-1/2 rotate-45 cursor-ew-resize ${current ? 'bg-key' : 'bg-[#9ec1ff]'} ${selected ? 'outline-1 outline-ink-100' : ''} ${FOCUS}`}
      style={{ left: pos(mark.frame, frames) }}
      onPointerDown={(e) => {
        e.stopPropagation();
        if (e.button !== 0) return;
        choose();
        const targets = snapTargets().filter((t) => t !== mark.frame);
        dragFrames(e, (d, tolerance) => drag(d, tolerance, targets));
      }}
      onClick={(e) => e.detail === 0 && choose()}
    />
  );
}

/** 子列標籤旁的「在播放頭新增」。 */
export function AddButton(p: { label: string; disabled(frame: number): boolean; onAdd(frame: number): void }) {
  const disabled = useStore((s) => p.disabled(Math.round(s.frame)));
  return (
    <button
      aria-label={p.label}
      title={p.label}
      className={`size-4 shrink-0 cursor-pointer rounded text-[13px] leading-4 text-ink-300 hover:bg-ink-700 disabled:cursor-default disabled:opacity-40 ${FOCUS}`}
      disabled={disabled}
      onClick={() => p.onAdd(Math.round(useStore.getState().frame))}
    >
      ＋
    </button>
  );
}
