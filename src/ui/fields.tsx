import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { beginDrag, endDrag } from '../project/store';
import type { Vec3 } from '../project/types';

const round = (v: number, step: number) => {
  const digits = Math.max(0, Math.ceil(-Math.log10(step)));
  return Number(v.toFixed(digits));
};
const clamp = (v: number, min = -Infinity, max = Infinity) => Math.min(max, Math.max(min, v));

interface NumberProps {
  label: string;
  value: number;
  onChange(value: number): void;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  slider?: boolean;
  hideLabel?: boolean;
}

/** 輸入時立即生效；輸入到一半的內容（例如「-」）不會寫入專案。 */
export function NumberField(p: NumberProps) {
  const { value, onChange, min, max, step = 0.01 } = p;
  const id = useId();
  const [text, setText] = useState<string | null>(null);
  const shown = text ?? String(round(value, step));
  const input = (
    <input
      id={id}
      type="number"
      className="field"
      aria-label={p.hideLabel ? p.label : undefined}
      value={shown}
      step={step}
      min={min}
      max={max}
      onChange={(e) => {
        setText(e.target.value);
        const v = e.target.valueAsNumber;
        if (Number.isFinite(v)) onChange(clamp(v, min, max));
      }}
      onBlur={() => setText(null)}
      onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
    />
  );
  if (p.hideLabel) return input;
  return (
    <div className="grid grid-cols-[5.5rem_1fr] items-center gap-2">
      <label htmlFor={id} className="heading truncate">
        {p.label}
        {p.unit && <span className="ml-1 text-ink-400/70">{p.unit}</span>}
      </label>
      <div className="flex items-center gap-2">
        {p.slider && (
          <input
            type="range"
            className="min-w-0 flex-[3]"
            aria-label={`${p.label}滑桿`}
            min={min}
            max={max}
            step={step}
            value={value}
            onPointerDown={beginDrag}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            onChange={(e) => {
              setText(null);
              onChange(e.target.valueAsNumber);
            }}
          />
        )}
        <div className="min-w-0 flex-[2]">{input}</div>
      </div>
    </div>
  );
}

export function VectorField(p: {
  label: string;
  value: Vec3;
  onChange(value: Vec3): void;
  axes?: [string, string, string];
  step?: number;
  min?: number;
  max?: number;
}) {
  const axes = p.axes ?? ['X', 'Y', 'Z'];
  return (
    <div className="grid grid-cols-[5.5rem_1fr] items-center gap-2">
      <span className="heading">{p.label}</span>
      <div className="grid grid-cols-3 gap-1">
        {axes.map((axis, i) => (
          <NumberField
            key={axis}
            hideLabel
            label={`${p.label} ${axis}`}
            value={p.value[i]}
            step={p.step ?? 0.01}
            min={p.min}
            max={p.max}
            onChange={(v) => p.onChange(p.value.map((o, n) => (n === i ? v : o)) as Vec3)}
          />
        ))}
      </div>
    </div>
  );
}

export function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="grid grid-cols-[5.5rem_1fr] items-center gap-2">
      <span className="heading">{label}</span>
      {children}
    </label>
  );
}

export function SelectField<T extends string>(p: {
  label: string;
  value: T;
  options: { value: T; label: string; group?: string }[];
  onChange(value: T): void;
}) {
  const groups = [...new Set(p.options.map((o) => o.group))];
  return (
    <Row label={p.label}>
      <select className="field" aria-label={p.label} value={p.value} onChange={(e) => p.onChange(e.target.value as T)}>
        {groups.map((g) => {
          const items = p.options
            .filter((o) => o.group === g)
            .map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ));
          return g ? (
            <optgroup key={g} label={g}>
              {items}
            </optgroup>
          ) : (
            items
          );
        })}
      </select>
    </Row>
  );
}

export function TextField(p: { label: string; value: string; onChange(value: string): void }) {
  return (
    <Row label={p.label}>
      <input className="field" value={p.value} maxLength={40} onChange={(e) => p.onChange(e.target.value)} />
    </Row>
  );
}

export function ColorField(p: { label: string; value: string; onChange(value: string): void }) {
  return (
    <Row label={p.label}>
      <input
        type="color"
        className="h-7 w-full cursor-pointer rounded border border-ink-700 bg-ink-950 p-0.5"
        value={p.value}
        onChange={(e) => p.onChange(e.target.value)}
      />
    </Row>
  );
}

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2 border-b border-ink-800 px-3 py-3">
      <h3 className="font-medium text-ink-300">{title}</h3>
      {children}
    </section>
  );
}

export function Dialog(p: { title: string; onClose(): void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={p.title}
      onCancel={(e) => {
        e.preventDefault();
        p.onClose();
      }}
      className={`m-auto max-h-[88vh] max-w-[calc(100vw-2rem)] ${p.wide ? 'w-[46rem]' : 'w-[32rem]'} overflow-y-auto rounded-lg border border-ink-700 bg-ink-900 p-5 text-ink-100 backdrop:bg-black/60`}
    >
      <h2 className="mb-4 text-base font-medium">{p.title}</h2>
      {p.children}
    </dialog>
  );
}
