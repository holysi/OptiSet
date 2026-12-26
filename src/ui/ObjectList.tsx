import type { ReactNode } from 'react';
import { LIGHT_LABEL, PROP_LABEL, makeLight, makeMannequin, makeProp } from '../project/defaults';
import { addCamera, addObject, edit, patchObject, select, useStore } from '../project/store';
import {
  MAX_CAMERAS,
  MAX_LIGHTS,
  MAX_MANNEQUINS,
  type LightKind,
  type ObjectKind,
  type PropKind,
  type SetKind,
} from '../project/types';
import { onAirAt } from '../shot/camera';
import { SET_LABEL } from '../studio/set';
import { useUi } from './uiStore';

const SWATCH: Record<SetKind, string> = { white: '#f2f2f0', gray: '#8a8c8f', black: '#17181a', green: '#1f9c35' };

function Group(p: { title: string; note?: string; children: ReactNode }) {
  return (
    <section className="border-b border-ink-800 px-2 py-3">
      <h2 className="mb-1 flex justify-between px-1 font-medium text-ink-300">
        {p.title}
        {p.note && <span className="font-normal text-ink-400 tabular-nums">{p.note}</span>}
      </h2>
      {p.children}
    </section>
  );
}

function Item(p: { kind: ObjectKind; id: string; name: string; swatch?: string; dim?: boolean; extra?: ReactNode }) {
  const active = useStore((s) => s.selection?.kind === p.kind && s.selection.id === p.id);
  return (
    <li className={`flex items-center rounded ${active ? 'bg-ink-700' : 'hover:bg-ink-800'}`}>
      <button
        className="flex h-7 min-w-0 flex-1 cursor-pointer items-center gap-2 px-2 text-left focus-visible:outline-2 focus-visible:outline-key"
        aria-pressed={active}
        onClick={() => select({ kind: p.kind, id: p.id })}
      >
        {p.swatch && <span className="size-3 shrink-0 rounded-sm border border-black/40" style={{ backgroundColor: p.swatch }} />}
        <span className={`truncate ${p.dim ? 'text-ink-400 line-through' : ''}`}>{p.name}</span>
      </button>
      {p.extra}
    </li>
  );
}

export function ObjectList() {
  const project = useStore((s) => s.project);
  const { mannequins, lights, props, cameras } = project;
  const studio = useUi((s) => s.studio);
  const onAir = useStore((s) => onAirAt(s.project.shot, Math.round(s.frame)));
  const [fullCast, fullLights] = [mannequins.length >= MAX_MANNEQUINS, lights.length >= MAX_LIGHTS];
  return (
    <nav aria-label="棚內物件" className="overflow-y-auto border-r border-ink-800 bg-ink-900">
      <Group title="棚景">
        <div className="grid grid-cols-4 gap-1" role="radiogroup" aria-label="棚景">
          {(Object.keys(SET_LABEL) as SetKind[]).map((kind) => (
            <button
              key={kind}
              role="radio"
              aria-checked={project.set === kind}
              className={`cursor-pointer rounded border p-1 text-center ${project.set === kind ? 'border-key' : 'border-ink-700 hover:border-ink-600'}`}
              onClick={() => edit((p) => ({ ...p, set: kind }))}
            >
              <span className="mb-1 block h-5 rounded-sm" style={{ backgroundColor: SWATCH[kind] }} />
              {SET_LABEL[kind]}
            </button>
          ))}
        </div>
      </Group>

      <Group title="假人" note={`${mannequins.length}/${MAX_MANNEQUINS}`}>
        <ul>
          {mannequins.map((m) => (
            <Item key={m.id} kind="mannequin" id={m.id} name={m.name} swatch={m.roleColor} />
          ))}
        </ul>
        <button
          className="btn w-full text-ink-300"
          disabled={fullCast}
          onClick={() => addObject('mannequin', makeMannequin(mannequins))}
        >
          新增假人
        </button>
        {fullCast && <p className="px-1 text-ink-400">最多 {MAX_MANNEQUINS} 個假人。</p>}
      </Group>

      <Group title="燈光" note={`${lights.length}/${MAX_LIGHTS}`}>
        <ul>
          {lights.map((l) => (
            <Item
              key={l.id}
              kind="light"
              id={l.id}
              name={l.name}
              dim={!l.enabled}
              extra={
                <button
                  className="btn px-2 text-ink-400"
                  role="switch"
                  aria-checked={l.enabled}
                  aria-label={`${l.name}開關`}
                  onClick={() => patchObject('light', l.id, { enabled: !l.enabled })}
                >
                  {l.enabled ? '開' : '關'}
                </button>
              }
            />
          ))}
        </ul>
        <div className="flex">
          {(Object.keys(LIGHT_LABEL) as LightKind[]).map((kind) => (
            <button
              key={kind}
              className="btn flex-1 px-1 text-ink-300"
              aria-label={`新增${LIGHT_LABEL[kind]}`}
              disabled={fullLights}
              onClick={() => addObject('light', makeLight(kind, lights))}
            >
              ＋{kind === 'ambient' ? '補光' : LIGHT_LABEL[kind]}
            </button>
          ))}
        </div>
        {fullLights && <p className="px-1 text-ink-400">最多 {MAX_LIGHTS} 盞燈。</p>}
      </Group>

      <Group title="道具">
        <ul>
          {props.map((o) => (
            <Item key={o.id} kind="prop" id={o.id} name={o.name} swatch={o.color} />
          ))}
        </ul>
        <div className="flex">
          {(Object.keys(PROP_LABEL) as PropKind[]).map((kind) => (
            <button
              key={kind}
              className="btn flex-1 px-1 text-ink-300"
              aria-label={`新增${PROP_LABEL[kind]}`}
              onClick={() => addObject('prop', makeProp(kind, props))}
            >
              ＋{PROP_LABEL[kind]}
            </button>
          ))}
        </div>
      </Group>

      <Group title="機位" note={`${cameras.length}/${MAX_CAMERAS}`}>
        <ul>
          {cameras.map((c) => (
            <Item
              key={c.id}
              kind="camera"
              id={c.id}
              name={c.name}
              extra={cameras.length > 1 && c.id === onAir && <span className="px-2 text-[#ff8a80]">上鏡</span>}
            />
          ))}
        </ul>
        <button
          className="btn w-full text-ink-300"
          title="以目前的編輯視角建立"
          disabled={!studio || cameras.length >= MAX_CAMERAS}
          onClick={() => addCamera(studio!.editorPose())}
        >
          新增機位
        </button>
      </Group>
    </nav>
  );
}
