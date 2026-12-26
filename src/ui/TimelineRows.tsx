import type { PointerEvent as ReactPointerEvent, ReactNode } from 'react';
import { MOTION_LIBRARY } from '../motion/library';
import {
  addHold,
  addSegment,
  moveCut,
  moveSegment,
  patchHold,
  patchMove,
  setPresence,
  tidySpans,
  useStore,
} from '../project/store';
import { MAX_EVENTS, MAX_FRAMES, MAX_SPANS, TIMELINE_FPS, type Mannequin, type Presence, type Project, type Prop, type Selection, type Span } from '../project/types';
import { takesOf } from '../shot/camera';
import { AddButton, Block, Diamond, type Edge } from './TimelineBlocks';
import { clamp, dragFrames, mannequinMoves, pick, pos, propMoves, selectOwner, snap, snapTargets, width, type MoveSpan } from './TimelineDrag';
import { setUi, startPlacing, useUi } from './uiStore';

export interface TrackRow {
  key: string;
  label: ReactNode;
  track: ReactNode;
  /** 摘要列：點空白處也會選取物件。 */
  owner?: Selection;
}

const TAKE_COLORS = ['#3b5b8c', '#6a4b8a', '#3f7a5e'];

function header(owner: Selection, name: string, selection: Selection | null, track: ReactNode, text = name): TrackRow {
  const active = selection?.kind === owner.kind && selection.id === owner.id;
  return {
    key: owner.id,
    owner,
    track,
    label: (
      <button
        className={`h-full w-full cursor-pointer truncate text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-key ${active ? 'text-ink-100' : 'hover:text-ink-100'}`}
        title={name}
        aria-pressed={active}
        onClick={() => selectOwner(owner)}
      >
        {text}
      </button>
    ),
  };
}

function sub(owner: Selection, name: string, track: ReactNode, add?: ReactNode): TrackRow {
  return {
    key: `${owner.id}:${name}`,
    track,
    label: (
      <div className="flex items-center justify-between pl-2.5">
        <span>{name}</span>
        {add}
      </div>
    ),
  };
}

// ---- 出現與亮燈 ----

function dragSpan(owner: Selection & { kind: 'mannequin' | 'prop' | 'light' }, spans: Span[], index: number, edge: Edge, e: ReactPointerEvent) {
  const { kind, id } = owner;
  const { frames } = useStore.getState().project.shot;
  const { start, end } = spans[index];
  const targets = snapTargets();
  let next = spans;
  dragFrames(
    e,
    (delta, tolerance) => {
      const d = snap(delta, edge === 'start' ? [start] : edge === 'end' ? [end] : [start, end], targets, tolerance);
      const moved =
        edge === 'start'
          ? { start: clamp(start + d, 0, Math.min(end, frames) - 1), end }
          : edge === 'end'
            ? { start, end: clamp(end + d, start + 1, frames) }
            : (() => {
                const by = clamp(d, -start, Math.max(0, frames - end));
                return { start: start + by, end: end + by };
              })();
      next = spans.map((s, i) => (i === index ? moved : s));
      setPresence(kind, id, next);
    },
    () => {
      const tidy = tidySpans(next);
      setPresence(kind, id, tidy);
      const at = next[index].start;
      const found = tidy?.findIndex((s) => at >= s.start && at < s.end) ?? -1;
      setUi({ detail: found < 0 ? null : { type: 'span', id: String(found) } });
    },
  );
}

function presenceRow(owner: Selection & { kind: 'mannequin' | 'prop' | 'light' }, presence: Presence, frames: number): TrackRow {
  const light = owner.kind === 'light';
  const name = light ? '亮燈' : '出現';
  const add = (frame: number) => {
    const span = { start: frame, end: Math.min(frame + 2 * TIMELINE_FPS, frames) };
    const next = presence ? tidySpans([...presence, span])! : [span];
    setPresence(owner.kind, owner.id, next);
    pick(owner, { type: 'span', id: String(next.findIndex((s) => frame >= s.start && frame < s.end)) });
  };
  return sub(
    owner,
    name,
    presence === null ? (
      <Block from={0} to={frames - 1} frames={frames} className="bg-ink-700/60 text-ink-400" onPick={() => selectOwner(owner)}>
        {light ? '整段都亮' : '整段都在'}
      </Block>
    ) : (
      presence.map((s, i) => (
        <Block
          key={i}
          label={`${name} ${s.start}`}
          from={s.start}
          to={s.end}
          frames={frames}
          type="span"
          id={String(i)}
          className="bg-ink-600"
          edges={['start', 'end', 'body']}
          onPick={() => pick(owner, { type: 'span', id: String(i) })}
          onDrag={(edge, e) => dragSpan(owner, presence, i, edge, e)}
        />
      ))
    ),
    <AddButton
      label={light ? '新增亮燈時段' : '新增出現時段'}
      disabled={(f) => f >= frames || (presence?.length ?? 0) >= MAX_SPANS}
      onAdd={add}
    />,
  );
}

/** 摘要列上蓋住沒有出現的時間。 */
function absent(presence: Presence, frames: number) {
  if (!presence) return null;
  const gaps: Span[] = [];
  let from = 0;
  for (const s of [...presence].sort((a, b) => a.start - b.start)) {
    if (s.start > from) gaps.push({ start: from, end: s.start });
    from = Math.max(from, s.end);
  }
  if (from < frames) gaps.push({ start: from, end: frames });
  return gaps.map((g) => (
    <div key={g.start} className="pointer-events-none absolute inset-y-0 bg-ink-800/80" style={{ left: pos(g.start, frames), width: width(g.start, g.end, frames) }} />
  ));
}

const travelLines = (moves: MoveSpan[], frames: number) =>
  moves.map((v) => (
    <div key={v.id} className="pointer-events-none absolute top-1/2 h-0.5 -translate-y-1/2 bg-ink-100" style={{ left: pos(v.t0, frames), width: width(v.t0, v.t1, frames) }} />
  ));

// ---- 位移 ----

function moveRow(owner: Selection & { kind: 'mannequin' | 'prop' }, object: Mannequin | Prop, spans: MoveSpan[], frames: number): TrackRow {
  const { kind, id } = owner;
  const drag = (moveId: string, t0: number, t1: number, edge: Edge, e: ReactPointerEvent) => {
    const move = object.moves.find((v) => v.id === moveId)!;
    const targets = snapTargets();
    const [a, b] = [Math.round(t0), Math.round(t1)];
    dragFrames(e, (delta, tolerance) => {
      if (edge === 'end') {
        // 至少留 1/4 秒，與路線計算的下限一致
        const end = clamp(b + snap(delta, [b], targets, tolerance), Math.ceil(t0) + TIMELINE_FPS / 4, Math.max(frames, b));
        patchMove(kind, id, moveId, { end: Math.min(end, MAX_FRAMES) });
      } else {
        const d = clamp(snap(delta, [a, b], targets, tolerance), -move.start, Math.max(0, frames - 1 - move.start));
        patchMove(kind, id, moveId, { start: move.start + d, ...(move.end === null ? {} : { end: Math.min(move.end + d, MAX_FRAMES) }) });
      }
    });
  };
  return sub(
    owner,
    '位移',
    spans.map((v) => (
      <Block
        key={v.id}
        label={`位移 ${Math.round(v.t0)}`}
        from={v.t0}
        to={v.t1}
        frames={frames}
        type="move"
        id={v.id}
        className="bg-[#3f6485]"
        edges={['body', 'end']}
        onPick={() => pick(owner, { type: 'move', id: v.id }, v.id)}
        onDrag={(edge, e) => drag(v.id, v.t0, v.t1, edge, e)}
      />
    )),
    <AddButton label="在播放頭新增位移" disabled={() => object.moves.length >= MAX_EVENTS} onAdd={() => startPlacing(owner)} />,
  );
}

// ---- 假人 ----

export function mannequinRows(project: Project, m: Mannequin, selection: Selection | null): TrackRow[] {
  const { frames } = project.shot;
  const owner = { kind: 'mannequin' as const, id: m.id };
  const moves = mannequinMoves(project, m);
  const ends = (i: number) => m.motions[i + 1]?.start ?? frames;
  const summary = (
    <>
      {m.motions.map(
        (s, i) =>
          s.start < frames && (
            <div
              key={s.id}
              className="pointer-events-none absolute inset-y-0 border-l border-ink-900 opacity-70"
              style={{ left: pos(s.start, frames), width: width(s.start, ends(i), frames), backgroundColor: m.roleColor }}
            />
          ),
      )}
      {travelLines(moves, frames)}
      {absent(m.presence, frames)}
    </>
  );
  const head = header(owner, m.name, selection, summary);
  if (selection?.id !== m.id) return [head];

  const name = (id: string) => (MOTION_LIBRARY.find((o) => o.id === id) ?? project.importedMotions.find((o) => o.id === id))?.name ?? id;
  const dragSegment = (id: string, start: number, e: ReactPointerEvent) => {
    const targets = snapTargets();
    dragFrames(e, (delta, tolerance) => moveSegment(m.id, id, Math.min(frames - 1, start + snap(delta, [start], targets, tolerance))));
  };
  const motions = sub(
    owner,
    '動作',
    m.motions.map((s, i) => (
      <Block
        key={s.id}
        label={`動作段 ${s.start}`}
        from={s.start}
        to={ends(i)}
        frames={frames}
        type="segment"
        id={s.id}
        className="border-l border-ink-900 bg-ink-600"
        edges={['start']}
        onPick={() => pick(owner, { type: 'segment', id: s.id })}
        onDrag={(_, e) => dragSegment(s.id, s.start, e)}
      >
        {name(s.motionId)}
      </Block>
    )),
    <AddButton
      label="在播放頭新增動作段"
      disabled={(f) => m.motions.length >= MAX_EVENTS || m.motions.some((s) => s.start === f)}
      onAdd={(f) => {
        const id = addSegment(m.id, f);
        if (id) pick(owner, { type: 'segment', id });
      }}
    />,
  );
  return [head, motions, moveRow(owner, m, moves, frames), presenceRow(owner, m.presence, frames)];
}

// ---- 道具 ----

function dragHold(o: Prop, index: number, edge: Edge, e: ReactPointerEvent) {
  const { frames } = useStore.getState().project.shot;
  const { id, start, end } = o.holds[index];
  // 不可與前後的手持重疊
  const floor = o.holds[index - 1]?.end ?? 0;
  const ceil = Math.min(o.holds[index + 1]?.start ?? frames, frames);
  const targets = snapTargets();
  dragFrames(e, (delta, tolerance) => {
    const d = snap(delta, edge === 'start' ? [start] : edge === 'end' ? [end] : [start, end], targets, tolerance);
    if (edge === 'start') patchHold(o.id, id, { start: clamp(start + d, Math.min(floor, start), end - 1) });
    else if (edge === 'end') patchHold(o.id, id, { end: clamp(end + d, start + 1, Math.max(ceil, start + 1)) });
    else {
      const by = clamp(d, Math.min(0, floor - start), Math.max(0, ceil - end));
      patchHold(o.id, id, { start: start + by, end: end + by });
    }
  });
}

export function propRows(project: Project, o: Prop, selection: Selection | null): TrackRow[] {
  const { shot, mannequins } = project;
  const { frames } = shot;
  const owner = { kind: 'prop' as const, id: o.id };
  const moves = propMoves(o);
  const holder = (id: string) => mannequins.find((m) => m.id === id);
  const summary = (
    <>
      <div className="pointer-events-none absolute inset-0 opacity-25" style={{ backgroundColor: o.color }} />
      {o.holds.map(
        (h) =>
          h.start < frames && (
            <div
              key={h.id}
              className="pointer-events-none absolute inset-y-1 rounded-sm"
              style={{ left: pos(h.start, frames), width: width(h.start, h.end, frames), backgroundColor: holder(h.mannequinId)?.roleColor }}
            />
          ),
      )}
      {travelLines(moves, frames)}
      {absent(o.presence, frames)}
    </>
  );
  const head = header(owner, o.name, selection, summary);
  if (selection?.id !== o.id) return [head];

  const holds = sub(
    owner,
    '手持',
    o.holds.map((h, i) => (
      <Block
        key={h.id}
        label={`手持 ${h.start}`}
        from={h.start}
        to={h.end}
        frames={frames}
        type="hold"
        id={h.id}
        className="border-b-2 bg-ink-600"
        style={{ borderColor: holder(h.mannequinId)?.roleColor }}
        edges={['start', 'end', 'body']}
        onPick={() => pick(owner, { type: 'hold', id: h.id })}
        onDrag={(edge, e) => dragHold(o, i, edge, e)}
      >
        {holder(h.mannequinId)?.name}
      </Block>
    )),
    mannequins.length > 0 && (
      <AddButton
        label="新增手持時段"
        disabled={(f) => f >= frames || o.holds.length >= MAX_EVENTS || o.holds.some((h) => f >= h.start && f < h.end)}
        onAdd={(f) => {
          const mannequinId = mannequins[0].id;
          const next = o.holds.find((h) => h.start > f)?.start ?? frames;
          const rotation = useUi.getState().studio?.holdRotation(o.id, mannequinId, 'right') ?? [0, 0, 0];
          const id = addHold(o.id, { start: f, end: Math.min(f + 2 * TIMELINE_FPS, next, frames), mannequinId, hand: 'right', rotation });
          pick(owner, { type: 'hold', id });
        }}
      />
    ),
  );
  return [head, moveRow(owner, o, moves, frames), holds, presenceRow(owner, o.presence, frames)];
}

// ---- 燈光 ----

export function lightRows(project: Project, l: Project['lights'][number], selection: Selection | null): TrackRow[] {
  const { frames } = project.shot;
  const owner = { kind: 'light' as const, id: l.id };
  const summary = (
    <>
      <div className={`pointer-events-none absolute inset-y-1.5 inset-x-0 bg-key ${l.enabled ? 'opacity-40' : 'opacity-10'}`} />
      {absent(l.presence, frames)}
    </>
  );
  const head = header(owner, l.name, selection, summary);
  return selection?.id === l.id ? [head, presenceRow(owner, l.presence, frames)] : [head];
}

// ---- 機位與切換 ----

export function cameraRows(project: Project, selection: Selection | null): TrackRow[] {
  const { frames } = project.shot;
  return project.cameras.map((c) =>
    header(
      { kind: 'camera', id: c.id },
      c.name,
      selection,
      c.keys.filter((k) => k.frame < frames).map((k) => <Diamond key={k.id} camera={c} mark={k} frames={frames} />),
      project.cameras.length > 1 ? c.name : '運鏡',
    ),
  );
}

export function cutRow(project: Project): TrackRow {
  const { shot, cameras } = project;
  const { frames } = shot;
  const drag = (id: string, from: number, e: ReactPointerEvent) => {
    const targets = snapTargets();
    dragFrames(e, (delta, tolerance) => moveCut(id, from + snap(delta, [from], targets, tolerance)));
  };
  return {
    key: 'cuts',
    label: '切換',
    track: (
      <>
        {takesOf(shot).map((t) => {
          const i = cameras.findIndex((c) => c.id === t.cameraId);
          return (
            <div
              key={t.start}
              className="absolute inset-y-0 cursor-pointer overflow-hidden text-[11px] leading-4 whitespace-nowrap"
              style={{ left: pos(t.start, frames), width: width(t.start, t.end, frames), backgroundColor: TAKE_COLORS[i % TAKE_COLORS.length] }}
              onPointerDown={() => selectOwner({ kind: 'camera', id: t.cameraId })}
            >
              <span className="px-1.5">{cameras[i]?.name}</span>
            </div>
          );
        })}
        {shot.cuts
          .filter((c) => c.frame < frames)
          .map((c) => (
            <CutHandle key={c.id} id={c.id} frame={c.frame} frames={frames} onDrag={(e) => drag(c.id, c.frame, e)} />
          ))}
      </>
    ),
  };
}

function CutHandle(p: { id: string; frame: number; frames: number; onDrag(e: ReactPointerEvent): void }) {
  const selected = useUi((s) => s.detail?.type === 'cut' && s.detail.id === p.id);
  const choose = () => pick(null, { type: 'cut', id: p.id });
  return (
    <button
      aria-label={`切換 ${p.frame}`}
      aria-pressed={selected}
      className="group absolute inset-y-0 z-[1] flex w-2.5 -translate-x-1/2 cursor-ew-resize justify-center focus-visible:outline-2 focus-visible:outline-key"
      style={{ left: pos(p.frame, p.frames) }}
      onPointerDown={(e) => {
        e.stopPropagation();
        if (e.button !== 0) return;
        choose();
        p.onDrag(e);
      }}
      onClick={(e) => e.detail === 0 && choose()}
    >
      <span className={`h-full w-0.5 ${selected ? 'bg-key' : 'bg-ink-100 group-hover:bg-key'}`} />
    </button>
  );
}
