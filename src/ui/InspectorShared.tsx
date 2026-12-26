import type { ReactNode } from 'react';
import { setPresence, tidySpans, useStore } from '../project/store';
import { MAX_SPANS, type Presence, type Span, type Vec3 } from '../project/types';
import { NumberField, Section } from './fields';

const DEG = 180 / Math.PI;

/** 事件處理時才讀播放頭，避免面板跟著播放重繪。 */
export const playhead = () => Math.round(useStore.getState().frame);

/** 由位置指向目標的水平角與俯仰角（度）。 */
function anglesOf(position: Vec3, target: Vec3) {
  const [x, y, z] = target.map((v, i) => v - position[i]);
  return { pan: Math.atan2(x, -z) * DEG, tilt: Math.atan2(y, Math.hypot(x, z)) * DEG, distance: Math.hypot(x, y, z) };
}
function targetFrom(position: Vec3, pan: number, tilt: number, distance: number): Vec3 {
  const [p, t] = [pan / DEG, tilt / DEG];
  return [
    position[0] + Math.sin(p) * Math.cos(t) * distance,
    position[1] + Math.sin(t) * distance,
    position[2] - Math.cos(p) * Math.cos(t) * distance,
  ];
}

export function AimFields(p: { position: Vec3; target: Vec3; onTarget(target: Vec3): void }) {
  const a = anglesOf(p.position, p.target);
  const distance = Math.max(a.distance, 0.1);
  return (
    <>
      <NumberField label="水平角" unit="°" min={-180} max={180} step={0.1} slider value={a.pan} onChange={(v) => p.onTarget(targetFrom(p.position, v, a.tilt, distance))} />
      <NumberField label="俯仰角" unit="°" min={-89} max={89} step={0.1} slider value={a.tilt} onChange={(v) => p.onTarget(targetFrom(p.position, a.pan, v, distance))} />
    </>
  );
}

export function Actions(p: { onCopy?: () => void; copyDisabled?: boolean; onDelete(): void; deleteLabel?: string; deleteDisabled?: boolean }) {
  return (
    <div className="flex gap-2 p-3">
      <button className="btn-line flex-1" disabled={p.copyDisabled} onClick={p.onCopy}>
        複製
      </button>
      <button className="btn-line flex-1" disabled={p.deleteDisabled} onClick={p.onDelete}>
        {p.deleteLabel ?? '刪除'}
      </button>
    </div>
  );
}

/** 位移、手持等清單中可選取的一列。 */
export function ItemRow(p: { selected: boolean; onSelect(): void; children: ReactNode }) {
  return (
    <button className="btn-line w-full tabular-nums" aria-pressed={p.selected} onClick={p.onSelect}>
      {p.children}
    </button>
  );
}

export const Warning = ({ children }: { children: ReactNode }) => <p className="text-key">{children}</p>;

/** 出現（燈具為亮燈）時段。 */
export function PresenceSection({ kind, id, presence }: { kind: 'mannequin' | 'prop' | 'light'; id: string; presence: Presence }) {
  const frames = useStore((s) => s.project.shot.frames);
  const light = kind === 'light';
  const [on, off] = light ? ['亮燈', '熄燈'] : ['出現', '消失'];
  const spanFrom = (start: number): Span => ({ start, end: Math.min(start + 48, frames) });
  const change = (i: number, span: Span) => setPresence(kind, id, presence!.map((s, n) => (n === i ? span : s)));
  // 離開欄位才整理，打字到一半的數字不會讓時段被合併
  const tidy = () => {
    const { project } = useStore.getState();
    const list = kind === 'mannequin' ? project.mannequins : kind === 'prop' ? project.props : project.lights;
    const current = list.find((o) => o.id === id)?.presence;
    if (!current) return;
    const next = tidySpans(current);
    if (JSON.stringify(next) !== JSON.stringify(current)) setPresence(kind, id, next);
  };
  const lastEnd = presence ? Math.max(...presence.map((s) => s.end)) : 0;
  return (
    <Section title={light ? '亮燈時段' : '出現'}>
      {presence === null ? (
        <>
          <p className="text-ink-400">{light ? '整段都亮' : '整段都在'}</p>
          <button className="btn-line w-full" onClick={() => setPresence(kind, id, [spanFrom(Math.min(playhead(), frames - 1))])}>
            {light ? '設定亮燈時段' : '設定出現時段'}
          </button>
        </>
      ) : (
        <>
          {presence.map((s, i) => (
            <div key={i} className="space-y-2" onBlur={tidy}>
              <NumberField label={`${on} ${i + 1}`} min={0} max={Math.max(0, s.end - 1)} step={1} value={s.start} onChange={(v) => change(i, { ...s, start: Math.round(v) })} />
              <NumberField label={`${off} ${i + 1}`} min={s.start + 1} max={Math.max(frames, s.end)} step={1} value={s.end} onChange={(v) => change(i, { ...s, end: Math.max(s.start + 1, Math.round(v)) })} />
              <button
                className="btn-line w-full"
                aria-label={`刪除時段 ${i + 1}`}
                onClick={() => {
                  const rest = presence.filter((_, n) => n !== i);
                  setPresence(kind, id, rest.length ? rest : null);
                }}
              >
                刪除時段
              </button>
            </div>
          ))}
          <div className="flex gap-2">
            <button
              className="btn-line flex-1"
              // 與前一段至少隔一格，否則會併成同一段
              disabled={presence.length >= MAX_SPANS || lastEnd + 1 >= frames}
              onClick={() => setPresence(kind, id, tidySpans([...presence, spanFrom(Math.max(playhead(), lastEnd + 1))]))}
            >
              新增時段
            </button>
            <button className="btn-line flex-1" onClick={() => setPresence(kind, id, null)}>
              整段都在
            </button>
          </div>
        </>
      )}
    </Section>
  );
}
