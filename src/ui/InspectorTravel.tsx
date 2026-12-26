import { patchMove, removeMove } from '../project/store';
import { MAX_EVENTS, MAX_FRAMES, type Move } from '../project/types';
import type { TravelLeg } from '../shot/travel';
import { NumberField, Row, Section, SelectField, VectorField } from './fields';
import { ItemRow, Warning } from './InspectorShared';
import { setUi, startPlacing, useUi } from './uiStore';

const FACING: { value: Move['facing']; label: string }[] = [
  { value: 'follow', label: '跟著路線' },
  { value: 'back', label: '背對路線' },
  { value: 'fixed', label: '固定不變' },
];

interface Props {
  kind: 'mannequin' | 'prop';
  id: string;
  moves: Move[];
  legs: TravelLeg[];
  /** 道具有手持時，出發位置要到畫面上才知道，不顯示推算的抵達時間。 */
  unknownArrival?: boolean;
  /** 假人的步伐提醒。 */
  advise?(leg: TravelLeg): string[];
}

export function TravelSection({ kind, id, moves, legs, unknownArrival, advise }: Props) {
  const detail = useUi((s) => s.detail);
  const placing = useUi((s) => s.placing?.id === id);
  const legOf = (move: Move) => legs.find((l) => l.move.id === move.id);
  const arrival = (move: Move) => move.end ?? (unknownArrival ? null : Math.round(legOf(move)?.t1 ?? move.start));
  const selected = detail?.type === 'move' ? moves.find((v) => v.id === detail.id) : undefined;
  return (
    <Section title="位移">
      {placing ? (
        <button className="btn-line w-full" onClick={() => setUi({ placing: null })}>
          取消選位置
        </button>
      ) : (
        <button className="btn-line w-full" disabled={moves.length >= MAX_EVENTS} onClick={() => startPlacing({ kind, id })}>
          走到這裡
        </button>
      )}
      <p className="text-ink-400">從播放頭的時間出發，點地面選擇目的地。</p>
      {moves.map((v) => (
        <ItemRow
          key={v.id}
          selected={v === selected}
          onSelect={() => setUi({ detail: { type: 'move', id: v.id }, routePoint: { moveId: v.id, via: null }, gizmo: 'move' })}
        >
          第 {Math.round((!unknownArrival && legOf(v)?.t0) || v.start)} 到 {arrival(v) ?? '自動'} 格
        </ItemRow>
      ))}
      {selected && <MoveFields kind={kind} id={id} move={selected} leg={legOf(selected)} arrival={arrival(selected)} unknownArrival={unknownArrival} advise={advise} />}
    </Section>
  );
}

function MoveFields(p: Omit<Props, 'moves' | 'legs'> & { move: Move; leg?: TravelLeg; arrival: number | null }) {
  const { kind, id, move, leg, arrival } = p;
  const patch = (v: Partial<Move>) => patchMove(kind, id, move.id, v);
  // 手持道具又沒指定抵達時間時，推算的數字不可靠
  const shown = p.unknownArrival && move.end === null ? undefined : leg;
  const delayed = !p.unknownArrival && leg && leg.t0 > move.start;
  return (
    <>
      <NumberField label="出發格" min={0} max={MAX_FRAMES - 1} step={1} value={move.start} onChange={(v) => patch({ start: Math.round(v) })} />
      {arrival === null ? (
        <>
          <Row label="抵達格">
            <span>自動</span>
          </Row>
          <button className="btn-line w-full" onClick={() => patch({ end: Math.round(leg?.t1 ?? move.start + 48) })}>
            指定抵達時間
          </button>
        </>
      ) : (
        <NumberField label="抵達格" min={move.start + 1} max={MAX_FRAMES} step={1} value={arrival} onChange={(v) => patch({ end: Math.round(v) })} />
      )}
      {move.end !== null && (
        <button className="btn-line w-full" onClick={() => patch({ end: null })}>
          自動計算抵達時間
        </button>
      )}
      <VectorField label="目的地" value={move.to} min={-20} max={20} onChange={(to) => patch({ to })} />
      <SelectField
        label="移動面向"
        value={move.facing}
        options={kind === 'mannequin' ? FACING : FACING.filter((f) => f.value !== 'back')}
        onChange={(facing) => patch({ facing })}
      />
      {shown && (
        <p className="text-ink-400 tabular-nums">
          速度 {shown.speed.toFixed(2)} m/s{p.advise && `，為自然速度的 ${(shown.speed / shown.natural).toFixed(2)} 倍`}
        </p>
      )}
      {shown && p.advise?.(shown).map((text) => <Warning key={text}>{text}</Warning>)}
      {delayed && <Warning>前一次位移還沒走完，會順延到第 {Math.round(leg.t0)} 格才出發。</Warning>}
      {move.via.length > 0 && (
        <>
          <p className="text-ink-400">有 {move.via.length} 個轉彎點</p>
          <button
            className="btn-line w-full"
            onClick={() => {
              patch({ via: [] });
              setUi({ routePoint: { moveId: move.id, via: null } });
            }}
          >
            清除轉彎點
          </button>
        </>
      )}
      <p className="text-ink-400">在畫面上點路線可加入轉彎點。</p>
      <button
        className="btn-line w-full"
        onClick={() => {
          removeMove(kind, id, move.id);
          setUi({ detail: null, routePoint: null });
        }}
      >
        刪除位移
      </button>
    </>
  );
}
