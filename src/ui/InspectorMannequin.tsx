import { useRef, useState } from 'react';
import { MotionImportError, importMotion } from '../motion/import';
import { MOTION_LIBRARY } from '../motion/library';
import { ROLE_COLORS, newId } from '../project/defaults';
import { addSegment, duplicateObject, edit, moveSegment, patchObject, patchSegment, removeObject, removeSegment, useStore } from '../project/store';
import { MAX_EVENTS, MAX_FRAMES, MAX_MANNEQUINS, type Mannequin, type MotionSegment } from '../project/types';
import { mannequinLegs, motionKind, segmentAt, type TravelLeg } from '../shot/travel';
import { ColorField, NumberField, Row, Section, SelectField, TextField, VectorField } from './fields';
import { Actions, PresenceSection, playhead } from './InspectorShared';
import { TravelSection } from './InspectorTravel';
import { setUi, useUi } from './uiStore';

function ImportMotion({ mannequinId, segmentId }: { mannequinId: string; segmentId: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  return (
    <>
      <button className="btn-line w-full" disabled={busy} onClick={() => input.current!.click()}>
        {busy ? '匯入中…' : '匯入動作檔（GLB、FBX）'}
      </button>
      <input
        ref={input}
        type="file"
        aria-label="匯入動作檔"
        accept=".glb,.gltf,.fbx"
        className="hidden"
        onChange={async (e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (!file) return;
          setBusy(true);
          try {
            const motion = await importMotion(file);
            edit((p) => ({
              ...p,
              importedMotions: [...p.importedMotions, motion],
              mannequins: p.mannequins.map((m) =>
                m.id === mannequinId ? { ...m, motions: m.motions.map((s) => (s.id === segmentId ? { ...s, motionId: motion.id, offset: 0 } : s)) } : m,
              ),
            }));
          } catch (err) {
            setUi({ problem: err instanceof MotionImportError ? err.message : `匯入失敗：${(err as Error).message}` });
          } finally {
            setBusy(false);
          }
        }}
      />
    </>
  );
}

/** 匯入的動作是否為走路類，以及它的自然速度。 */
function WalkSpeedFields({ motionId }: { motionId: string }) {
  const speed = useStore((s) => s.project.importedMotions.find((i) => i.id === motionId)?.walkSpeed);
  const studio = useUi((s) => s.studio);
  if (speed === undefined) return null;
  const set = (walkSpeed: number | null) =>
    edit((p) => ({ ...p, importedMotions: p.importedMotions.map((i) => (i.id === motionId ? { ...i, walkSpeed } : i)) }), `motion:${motionId}:walkSpeed`);
  return (
    <>
      <Row label="走路或跑步">
        <input
          type="checkbox"
          className="size-4 accent-key"
          checked={speed !== null}
          // 估不出來（含原地踏步的 0）時用一般走路速度
          onChange={(e) => set(e.target.checked ? studio?.estimateWalkSpeed(motionId) || 0.85 : null)}
        />
      </Row>
      {speed !== null && <NumberField label="自然速度" unit="m/s" min={0.2} max={8} step={0.05} value={speed} onChange={set} />}
    </>
  );
}

function MotionSection({ m }: { m: Mannequin }) {
  const imported = useStore((s) => s.project.importedMotions);
  const mannequins = useStore((s) => s.project.mannequins.length);
  const detail = useUi((s) => s.detail);
  const atPlayhead = useStore((s) => segmentAt(m.motions, s.frame));
  const taken = useStore((s) => m.motions.some((o) => o.start === Math.round(s.frame)));
  const picked = detail?.type === 'segment' ? m.motions.findIndex((s) => s.id === detail.id) : -1;
  const index = picked < 0 ? atPlayhead : picked;
  const segment = m.motions[index];
  const patch = (v: Partial<MotionSegment>) => patchSegment(m.id, segment.id, v);
  return (
    <Section title="動作">
      {m.motions.length > 1 && (
        <p className="text-ink-400">
          第 {index + 1} 段，共 {m.motions.length} 段
        </p>
      )}
      {/* 換段時重建欄位，打到一半的文字才不會寫到另一段 */}
      <div key={segment.id} className="space-y-2">
        <SelectField
          label="動作"
          value={segment.motionId}
          options={[
            ...imported.map((i) => ({ value: i.id, label: i.name, group: '已匯入' })),
            ...MOTION_LIBRARY.map((l) => ({ value: l.id, label: l.name, group: l.group })),
          ]}
          onChange={(motionId) => patch({ motionId })}
        />
        <NumberField label="開始格" min={0} max={MAX_FRAMES - 1} step={1} value={segment.start} onChange={(v) => moveSegment(m.id, segment.id, v)} />
        <NumberField label="動作起點" unit="格" min={0} max={1440} step={1} value={segment.offset} onChange={(v) => patch({ offset: Math.round(v) })} />
        <SelectField label="結束後" value={segment.ending} options={[{ value: 'loop', label: '循環' }, { value: 'hold', label: '停在最後姿勢' }]} onChange={(ending) => patch({ ending })} />
        {index > 0 && <NumberField label="過渡" unit="秒" min={0} max={2} step={0.05} slider value={segment.blend} onChange={(blend) => patch({ blend })} />}
        <p className="text-ink-400">動作起點代表從動作的第幾格開始播。</p>
        <WalkSpeedFields motionId={segment.motionId} />
      </div>
      <button
        className="btn-line w-full"
        disabled={taken || m.motions.length >= MAX_EVENTS}
        onClick={() => {
          const id = addSegment(m.id, playhead());
          if (id) setUi({ detail: { type: 'segment', id }, routePoint: null });
        }}
      >
        在播放頭新增動作段
      </button>
      {m.motions.length > 1 && (
        <button
          className="btn-line w-full"
          onClick={() => {
            removeSegment(m.id, segment.id);
            setUi({ detail: null });
          }}
        >
          刪除動作段
        </button>
      )}
      {mannequins > 1 && (
        <button
          className="btn-line w-full"
          onClick={() =>
            edit((p) => ({
              ...p,
              mannequins: p.mannequins.map((o) => (o.id === m.id ? o : { ...o, motions: m.motions.map((s) => ({ ...s, id: newId() })) })),
            }))
          }
        >
          套用到所有假人
        </button>
      )}
      <ImportMotion mannequinId={m.id} segmentId={segment.id} />
    </Section>
  );
}

export function MannequinPanel({ m }: { m: Mannequin }) {
  const project = useStore((s) => s.project);
  const { mannequins } = project;
  const patch = (v: Partial<Mannequin>) => patchObject('mannequin', m.id, v);
  const advise = (leg: TravelLeg) => {
    const { kind } = motionKind(project, m.motions[segmentAt(m.motions, leg.t0)].motionId);
    const ratio = leg.speed / leg.natural;
    const warnings: string[] = [];
    if (kind === 'other') warnings.push('這段動作不是走路，腳會滑動。');
    else if (ratio < 0.75) warnings.push('步伐會不自然，建議提早抵達時間，或改用較慢的走路動作。');
    else if (ratio > 1.35) warnings.push('步伐會不自然，建議延後抵達時間，或改用較快的走路動作。');
    if (leg.minRadius < 0.5) warnings.push('轉彎太急，建議把轉彎點拉開。');
    return warnings;
  };
  return (
    <>
      <Section title="角色">
        <TextField label="名稱" value={m.name} onChange={(name) => patch({ name })} />
        <ColorField label="角色色" value={m.roleColor} onChange={(roleColor) => patch({ roleColor })} />
        <SelectField label="性別" value={m.body} options={[{ value: 'female', label: '女性' }, { value: 'male', label: '男性' }]} onChange={(body) => patch({ body, height: body === 'male' ? 1.78 : 1.68 })} />
        <SelectField label="體型" value={m.build} options={[{ value: 'slim', label: '纖細' }, { value: 'regular', label: '標準' }, { value: 'broad', label: '壯碩' }]} onChange={(build) => patch({ build })} />
        <NumberField label="身高" unit="m" min={0.8} max={2.3} step={0.01} slider value={m.height} onChange={(height) => patch({ height })} />
      </Section>
      <Section title={m.moves.length ? '起始站位' : '站位'}>
        <VectorField label="位置" value={m.position} min={-20} max={20} onChange={(position) => patch({ position })} />
        <NumberField label="面向" unit="°" min={-180} max={180} step={1} slider value={m.heading} onChange={(heading) => patch({ heading })} />
      </Section>
      <MotionSection m={m} />
      <TravelSection kind="mannequin" id={m.id} moves={m.moves} legs={mannequinLegs(project, m)} advise={advise} />
      <PresenceSection kind="mannequin" id={m.id} presence={m.presence} />
      <Actions
        copyDisabled={mannequins.length >= MAX_MANNEQUINS}
        onCopy={() => {
          const used = new Set(mannequins.map((o) => o.roleColor));
          duplicateObject('mannequin', m.id, {
            roleColor: ROLE_COLORS.find((c) => !used.has(c)) ?? ROLE_COLORS[0],
            motions: m.motions.map((s) => ({ ...s, id: newId() })),
          });
        }}
        onDelete={() => removeObject('mannequin', m.id)}
      />
    </>
  );
}
