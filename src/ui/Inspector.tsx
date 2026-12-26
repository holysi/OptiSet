import { useRef, useState } from 'react';
import { MotionImportError, importMotion } from '../motion/import';
import { MOTION_LIBRARY } from '../motion/library';
import { duplicateObject, edit, patchCamera, patchCameraPose, patchObject, removeObject, useStore } from '../project/store';
import {
  MAX_FRAMES,
  MAX_LIGHTS,
  MAX_MANNEQUINS,
  type Light,
  type Mannequin,
  type Prop,
  type Vec3,
} from '../project/types';
import { cameraAt } from '../shot/camera';
import { ROLE_COLORS } from '../project/defaults';
import { ColorField, NumberField, Row, Section, SelectField, TextField, VectorField } from './fields';
import { setUi, useUi } from './uiStore';

const DEG = 180 / Math.PI;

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

function AimFields(p: { position: Vec3; target: Vec3; onTarget(target: Vec3): void }) {
  const a = anglesOf(p.position, p.target);
  const distance = Math.max(a.distance, 0.1);
  return (
    <>
      <NumberField label="水平角" unit="°" min={-180} max={180} step={0.1} slider value={a.pan} onChange={(v) => p.onTarget(targetFrom(p.position, v, a.tilt, distance))} />
      <NumberField label="俯仰角" unit="°" min={-89} max={89} step={0.1} slider value={a.tilt} onChange={(v) => p.onTarget(targetFrom(p.position, a.pan, v, distance))} />
    </>
  );
}

function Actions(p: { onCopy?: () => void; copyDisabled?: boolean; onDelete(): void }) {
  return (
    <div className="flex gap-2 p-3">
      <button className="btn-line flex-1" disabled={p.copyDisabled} onClick={p.onCopy}>
        複製
      </button>
      <button className="btn-line flex-1" onClick={p.onDelete}>
        刪除
      </button>
    </div>
  );
}

function ImportMotion({ mannequin }: { mannequin: Mannequin }) {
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
                m.id === mannequin.id ? { ...m, motion: { ...m.motion, motionId: motion.id, startFrame: 0 } } : m,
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

function MannequinPanel({ m }: { m: Mannequin }) {
  const { mannequins, importedMotions } = useStore((s) => s.project);
  const patch = (v: Partial<Mannequin>) => patchObject('mannequin', m.id, v);
  const motion = (v: Partial<Mannequin['motion']>) => patch({ motion: { ...m.motion, ...v } });
  return (
    <>
      <Section title="角色">
        <TextField label="名稱" value={m.name} onChange={(name) => patch({ name })} />
        <ColorField label="角色色" value={m.roleColor} onChange={(roleColor) => patch({ roleColor })} />
        <SelectField label="性別" value={m.body} options={[{ value: 'female', label: '女性' }, { value: 'male', label: '男性' }]} onChange={(body) => patch({ body, height: body === 'male' ? 1.78 : 1.68 })} />
        <SelectField label="體型" value={m.build} options={[{ value: 'slim', label: '纖細' }, { value: 'regular', label: '標準' }, { value: 'broad', label: '壯碩' }]} onChange={(build) => patch({ build })} />
        <NumberField label="身高" unit="m" min={0.8} max={2.3} step={0.01} slider value={m.height} onChange={(height) => patch({ height })} />
      </Section>
      <Section title="站位">
        <VectorField label="位置" value={m.position} min={-20} max={20} onChange={(position) => patch({ position })} />
        <NumberField label="面向" unit="°" min={-180} max={180} step={1} slider value={m.heading} onChange={(heading) => patch({ heading })} />
      </Section>
      <Section title="動作">
        <SelectField
          label="動作"
          value={m.motion.motionId}
          options={[
            ...importedMotions.map((i) => ({ value: i.id, label: i.name, group: '已匯入' })),
            ...MOTION_LIBRARY.map((l) => ({ value: l.id, label: l.name, group: l.group })),
          ]}
          onChange={(motionId) => motion({ motionId })}
        />
        <NumberField label="開始格" min={-1440} max={MAX_FRAMES - 1} step={1} value={m.motion.startFrame} onChange={(v) => motion({ startFrame: Math.round(v) })} />
        <SelectField label="結束後" value={m.motion.ending} options={[{ value: 'loop', label: '循環' }, { value: 'hold', label: '停在最後姿勢' }]} onChange={(ending) => motion({ ending })} />
        <p className="text-ink-400">開始格可為負值，代表從動作中段開始。</p>
        {mannequins.length > 1 && (
          <button
            className="btn-line w-full"
            onClick={() => edit((p) => ({ ...p, mannequins: p.mannequins.map((o) => ({ ...o, motion: m.motion })) }))}
          >
            套用到所有假人
          </button>
        )}
        <ImportMotion mannequin={m} />
      </Section>
      <Actions
        copyDisabled={mannequins.length >= MAX_MANNEQUINS}
        onCopy={() => {
          const used = new Set(mannequins.map((o) => o.roleColor));
          duplicateObject('mannequin', m.id, { roleColor: ROLE_COLORS.find((c) => !used.has(c)) ?? ROLE_COLORS[0] });
        }}
        onDelete={() => removeObject('mannequin', m.id)}
      />
    </>
  );
}

function PropPanel({ o }: { o: Prop }) {
  const patch = (v: Partial<Prop>) => patchObject('prop', o.id, v);
  return (
    <>
      <Section title="道具">
        <TextField label="名稱" value={o.name} onChange={(name) => patch({ name })} />
        <ColorField label="顏色" value={o.color} onChange={(color) => patch({ color })} />
      </Section>
      <Section title="擺放">
        <VectorField label="位置" value={o.position} min={-20} max={20} onChange={(position) => patch({ position })} />
        <VectorField label="旋轉" value={o.rotation} step={1} min={-360} max={360} onChange={(rotation) => patch({ rotation })} />
        <VectorField label="尺寸" axes={['寬', '高', '深']} value={o.size} min={0.02} max={12} onChange={(size) => patch({ size })} />
      </Section>
      <Actions onCopy={() => duplicateObject('prop', o.id)} onDelete={() => removeObject('prop', o.id)} />
    </>
  );
}

function LightPanel({ l }: { l: Light }) {
  const { mannequins, lights } = useStore((s) => s.project);
  const patch = (v: Partial<Light>) => patchObject('light', l.id, v);
  const aimed = mannequins.find((m) => m.id === l.aimAt);
  const target: Vec3 = aimed ? [aimed.position[0], aimed.position[1] + aimed.height * 0.75, aimed.position[2]] : l.target;
  return (
    <>
      <Section title="光線">
        <TextField label="名稱" value={l.name} onChange={(name) => patch({ name })} />
        <Row label="開啟">
          <input type="checkbox" className="size-4 accent-key" checked={l.enabled} onChange={(e) => patch({ enabled: e.target.checked })} />
        </Row>
        <NumberField label="亮度" unit="lm" min={0} max={30000} step={50} slider value={l.lumens} onChange={(lumens) => patch({ lumens })} />
        <SelectField label="光色" value={l.colorMode} options={[{ value: 'kelvin', label: '色溫' }, { value: 'rgb', label: '顏色' }]} onChange={(colorMode) => patch({ colorMode })} />
        {l.colorMode === 'kelvin' ? (
          <NumberField label="色溫" unit="K" min={1800} max={12000} step={50} slider value={l.kelvin} onChange={(kelvin) => patch({ kelvin })} />
        ) : (
          <ColorField label="顏色" value={l.rgb} onChange={(rgb) => patch({ rgb })} />
        )}
        {l.kind === 'spot' && (
          <>
            <NumberField label="光束角" unit="°" min={5} max={120} step={1} slider value={l.beamAngle} onChange={(beamAngle) => patch({ beamAngle })} />
            <NumberField label="邊緣柔化" min={0} max={1} step={0.01} slider value={l.softness} onChange={(softness) => patch({ softness })} />
          </>
        )}
        {l.kind === 'softbox' && (
          <>
            <NumberField label="寬度" unit="m" min={0.2} max={3} step={0.05} slider value={l.width} onChange={(width) => patch({ width })} />
            <NumberField label="高度" unit="m" min={0.2} max={3} step={0.05} slider value={l.height} onChange={(height) => patch({ height })} />
          </>
        )}
      </Section>
      {l.kind === 'ambient' ? (
        <p className="px-3 py-2 text-ink-400">環境補光均勻照亮整個攝影棚，沒有位置與陰影。</p>
      ) : (
        <Section title="位置與方向">
          <VectorField label="位置" value={l.position} min={-20} max={20} onChange={(position) => patch({ position })} />
          <SelectField
            label="對準"
            value={l.aimAt ?? ''}
            options={[{ value: '', label: '自訂方向' }, ...mannequins.map((m) => ({ value: m.id, label: m.name }))]}
            onChange={(id) => patch(id ? { aimAt: id } : { aimAt: null, target })}
          />
          <AimFields position={l.position} target={target} onTarget={(t) => patch({ target: t, aimAt: null })} />
        </Section>
      )}
      <Actions
        copyDisabled={lights.length >= MAX_LIGHTS}
        onCopy={() => duplicateObject('light', l.id)}
        onDelete={() => removeObject('light', l.id)}
      />
    </>
  );
}

function CameraPanel() {
  const camera = useStore((s) => s.project.camera);
  const frame = useStore((s) => Math.round(s.frame));
  const pose = cameraAt(camera, frame);
  const studio = useUi((s) => s.studio);
  return (
    <>
      <Section title="畫面">
        <SelectField label="方向" value={camera.orientation} options={[{ value: 'landscape', label: '橫式' }, { value: 'portrait', label: '直式' }]} onChange={(orientation) => patchCamera({ orientation })} />
        <NumberField label="焦距" unit="mm" min={14} max={200} step={1} slider value={pose.focal} onChange={(focal) => patchCameraPose({ focal })} />
      </Section>
      <Section title="位置與方向">
        <VectorField label="位置" value={pose.position} min={-30} max={30} onChange={(position) => patchCameraPose({ position })} />
        <VectorField label="注視點" value={pose.target} min={-30} max={30} onChange={(target) => patchCameraPose({ target })} />
        <AimFields position={pose.position} target={pose.target} onTarget={(target) => patchCameraPose({ target })} />
        <button className="btn-line w-full" onClick={() => studio && patchCameraPose(studio.editorPose())}>
          使用目前的編輯視角
        </button>
        {camera.keys.length > 0 && (
          <p className="text-ink-400">已有運鏡，調整會寫入第 {frame} 格的關鍵影格。</p>
        )}
      </Section>
    </>
  );
}

export function Inspector() {
  const selection = useStore((s) => s.selection);
  const project = useStore((s) => s.project);
  let panel = <p className="p-4 text-ink-400">從左側清單或畫布選取物件，即可在這裡調整。</p>;
  if (selection?.kind === 'camera') panel = <CameraPanel />;
  else if (selection) {
    const { id } = selection;
    const m = project.mannequins.find((o) => o.id === id);
    const o = project.props.find((p) => p.id === id);
    const l = project.lights.find((x) => x.id === id);
    if (m) panel = <MannequinPanel key={id} m={m} />;
    else if (o) panel = <PropPanel key={id} o={o} />;
    else if (l) panel = <LightPanel key={id} l={l} />;
  }
  return (
    <aside aria-label="參數" className="overflow-y-auto border-l border-ink-800 bg-ink-900">
      {panel}
    </aside>
  );
}
