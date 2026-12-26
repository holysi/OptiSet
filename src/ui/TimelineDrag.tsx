import type { PointerEvent as ReactPointerEvent } from 'react';
import { beginDrag, endDrag, select, setFrame, setPlaying, useStore } from '../project/store';
import { TIMELINE_FPS, type Mannequin, type Project, type Prop, type Selection, type Vec3 } from '../project/types';
import { PROP_SPEED, mannequinLegs } from '../shot/travel';
import { setUi, useUi, type Detail } from './uiStore';

export function goTo(frame: number) {
  const { frames } = useStore.getState().project.shot;
  setPlaying(false);
  setFrame(Math.min(Math.max(0, Math.round(frame)), frames - 1));
}

export const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

/** 第 0 格在最左、最後一格在最右。 */
const ratio = (f: number, frames: number) => (frames > 1 ? clamp(f / (frames - 1), 0, 1) : 0);
export const pos = (f: number, frames: number) => `${ratio(f, frames) * 100}%`;
export const width = (from: number, to: number, frames: number) => `${(ratio(to, frames) - ratio(from, frames)) * 100}%`;

/** 時間軸的刻度區（播放頭滑桿），所有指標座標都以它換算。 */
export const trackRef: { current: HTMLDivElement | null } = { current: null };

function frameAt(x: number) {
  const r = trackRef.current!.getBoundingClientRect();
  return ((x - r.left) / r.width) * (useStore.getState().project.shot.frames - 1);
}

function follow(move: (x: number) => void, up: () => void) {
  const onMove = (e: PointerEvent) => move(e.clientX);
  const onUp = () => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onUp);
    up();
  };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onUp);
}

function claim(e: ReactPointerEvent) {
  e.preventDefault();
  e.stopPropagation();
  // preventDefault 會讓輸入框保留焦點，之後的快速鍵就失效
  (document.activeElement as HTMLElement | null)?.blur();
}

/** 播放頭跟著指標走，不改動專案。 */
export function scrub(e: ReactPointerEvent) {
  if (e.button !== 0) return;
  claim(e);
  goTo(frameAt(e.clientX));
  follow((x) => goTo(frameAt(x)), () => {});
}

/**
 * 拖曳細項：回報相對於按下時的位移（格）與吸附容許值。整次拖曳算一個復原步驟；
 * 指標沒有移動時不回報，單純點選不會改動專案。
 */
export function dragFrames(e: ReactPointerEvent, move: (delta: number, tolerance: number) => void, release?: () => void) {
  if (e.button !== 0) return;
  claim(e);
  const startX = e.clientX;
  const from = frameAt(startX);
  let moved = false;
  beginDrag();
  follow(
    (x) => {
      if (!moved && Math.abs(x - startX) <= 3) return;
      moved = true;
      const { frames } = useStore.getState().project.shot;
      move(frameAt(x) - from, (6 * Math.max(1, frames - 1)) / trackRef.current!.getBoundingClientRect().width);
    },
    () => {
      if (moved) release?.();
      endDrag();
    },
  );
}

export interface MoveSpan {
  id: string;
  t0: number;
  t1: number;
}

/** 假人的位移時間取自實際路線；路線太短而沒有走動的位移仍要看得到、刪得掉。 */
export function mannequinMoves(project: Project, m: Mannequin): MoveSpan[] {
  const legs = mannequinLegs(project, m);
  return m.moves.map((v) => {
    const leg = legs.find((l) => l.move.id === v.id);
    return leg ? { id: v.id, t0: leg.t0, t1: leg.t1 } : { id: v.id, t0: v.start, t1: v.end ?? v.start + TIMELINE_FPS / 2 };
  });
}

/** 道具的位移時間；沒有指定抵達格時依路線折線長度估算。 */
export function propMoves(o: Prop): MoveSpan[] {
  let from: Vec3 = o.position;
  return o.moves.map((v) => {
    let length = 0;
    for (const p of [...v.via, v.to]) {
      length += Math.hypot(p[0] - from[0], p[2] - from[2]);
      from = p;
    }
    return { id: v.id, t0: v.start, t1: v.end ?? v.start + Math.max(TIMELINE_FPS / 4, (length / PROP_SPEED) * TIMELINE_FPS) };
  });
}

/** 拖曳開始時可吸附的格。 */
export function snapTargets(): number[] {
  const { project, frame } = useStore.getState();
  const { shot, mannequins, props, lights } = project;
  const spans = [...mannequins, ...props, ...lights].flatMap((o) => o.presence ?? []);
  return [
    Math.round(frame),
    0,
    shot.frames,
    ...shot.cuts.map((c) => c.frame),
    ...mannequins.flatMap((m) => [...m.motions.map((s) => s.start), ...mannequinMoves(project, m).flatMap((v) => [Math.round(v.t0), Math.round(v.t1)])]),
    ...props.flatMap((o) => propMoves(o).flatMap((v) => [Math.round(v.t0), Math.round(v.t1)])),
    ...[...spans, ...props.flatMap((o) => o.holds)].flatMap((s) => [s.start, s.end]),
  ];
}

/** 讓被拖曳的任一端貼齊最近的目標，回傳整數位移。自己原本的位置不算目標，才能做 1 格的微調。 */
export function snap(delta: number, edges: number[], targets: number[], tolerance: number) {
  let best = Infinity;
  for (const edge of edges) {
    for (const t of targets) {
      if (edges.includes(t)) continue;
      const off = t - (edge + delta);
      if (Math.abs(off) <= tolerance && Math.abs(off) < Math.abs(best)) best = off;
    }
  }
  return Math.round(delta + (best === Infinity ? 0 : best));
}

export function selectOwner(owner: Selection) {
  const now = useStore.getState().selection;
  if (now?.kind !== owner.kind || now.id !== owner.id) select(owner);
  // 切換不屬於任何物件，點選物件時要離開它的面板
  else if (useUi.getState().detail?.type === 'cut') setUi({ detail: null });
}

/** 選取細項。App 在選取物件改變時會清掉細項，所以一定要先選物件。 */
export function pick(owner: Selection | null, detail: Detail, moveId?: string) {
  if (owner) selectOwner(owner);
  setUi(moveId ? { detail, routePoint: { moveId, via: null }, gizmo: 'move' } : { detail, routePoint: null });
}
