import { addHold, duplicateObject, patchHold, patchObject, removeHold, removeObject, useStore } from '../project/store';
import { MAX_EVENTS, type Hold, type Prop } from '../project/types';
import { PROP_SPEED, makeLegs } from '../shot/travel';
import { ColorField, NumberField, Section, SelectField, TextField, VectorField } from './fields';
import { Actions, ItemRow, PresenceSection, Warning, playhead } from './InspectorShared';
import { TravelSection } from './InspectorTravel';
import { setUi, useUi } from './uiStore';

const HANDS: { value: Hold['hand']; label: string }[] = [
  { value: 'left', label: '左手' },
  { value: 'right', label: '右手' },
];

function HoldSection({ o }: { o: Prop }) {
  const mannequins = useStore((s) => s.project.mannequins);
  const frames = useStore((s) => s.project.shot.frames);
  const detail = useUi((s) => s.detail);
  const studio = useUi((s) => s.studio);
  const selected = detail?.type === 'hold' ? o.holds.find((h) => h.id === detail.id) : undefined;
  const nameOf = (id: string) => mannequins.find((m) => m.id === id)?.name;
  const show = (id: string) => setUi({ detail: { type: 'hold', id }, routePoint: null });
  const patch = (v: Partial<Hold>) => patchHold(o.id, selected!.id, v);
  const overlap = o.holds.some((a, i) => o.holds.some((b, k) => k > i && a.start < b.end && b.start < a.end));
  return (
    <Section title="手持">
      <button
        className="btn-line w-full"
        disabled={!mannequins.length || o.holds.length >= MAX_EVENTS}
        onClick={() => {
          const mannequinId = mannequins[0].id;
          const start = Math.min(playhead(), frames - 1);
          const rotation = studio?.holdRotation(o.id, mannequinId, 'right') ?? [0, 0, 0];
          show(addHold(o.id, { mannequinId, start, end: Math.min(start + 48, frames), rotation }));
        }}
      >
        在播放頭拿起
      </button>
      {o.holds.map((h) => (
        <ItemRow key={h.id} selected={h === selected} onSelect={() => show(h.id)}>
          第 {h.start} 到 {h.end} 格，{nameOf(h.mannequinId)}
          {HANDS.find((x) => x.value === h.hand)!.label}
        </ItemRow>
      ))}
      {overlap && <Warning>有手持時段重疊，請錯開時間。</Warning>}
      {selected && (
        <div key={selected.id} className="space-y-2">
          <SelectField label="拿的人" value={selected.mannequinId} options={mannequins.map((m) => ({ value: m.id, label: m.name }))} onChange={(mannequinId) => patch({ mannequinId })} />
          <SelectField label="手" value={selected.hand} options={HANDS} onChange={(hand) => patch({ hand })} />
          <NumberField label="拿起格" min={0} max={selected.end - 1} step={1} value={selected.start} onChange={(v) => patch({ start: Math.round(v) })} />
          <NumberField label="放開格" min={selected.start + 1} max={frames} step={1} value={selected.end} onChange={(v) => patch({ end: Math.max(selected.start + 1, Math.round(v)) })} />
          <VectorField label="手上位置" value={selected.offset} min={-2} max={2} onChange={(offset) => patch({ offset })} />
          <VectorField label="手上角度" value={selected.rotation} step={1} min={-360} max={360} onChange={(rotation) => patch({ rotation })} />
          <button
            className="btn-line w-full"
            onClick={() => {
              removeHold(o.id, selected.id);
              setUi({ detail: null });
            }}
          >
            刪除手持
          </button>
        </div>
      )}
    </Section>
  );
}

export function PropPanel({ o }: { o: Prop }) {
  const patch = (v: Partial<Prop>) => patchObject('prop', o.id, v);
  const legs = makeLegs({ position: o.position, heading: (o.rotation[1] * Math.PI) / 180 }, o.moves, () => PROP_SPEED);
  return (
    <>
      <Section title="道具">
        <TextField label="名稱" value={o.name} onChange={(name) => patch({ name })} />
        <ColorField label="顏色" value={o.color} onChange={(color) => patch({ color })} />
      </Section>
      <Section title={o.moves.length || o.holds.length ? '起始擺放' : '擺放'}>
        <VectorField label="位置" value={o.position} min={-20} max={20} onChange={(position) => patch({ position })} />
        <VectorField label="旋轉" value={o.rotation} step={1} min={-360} max={360} onChange={(rotation) => patch({ rotation })} />
        <VectorField label="尺寸" axes={['寬', '高', '深']} value={o.size} min={0.02} max={12} onChange={(size) => patch({ size })} />
      </Section>
      <TravelSection kind="prop" id={o.id} moves={o.moves} legs={legs} unknownArrival={o.holds.length > 0} />
      <HoldSection o={o} />
      <PresenceSection kind="prop" id={o.id} presence={o.presence} />
      <Actions onCopy={() => duplicateObject('prop', o.id)} onDelete={() => removeObject('prop', o.id)} />
    </>
  );
}
