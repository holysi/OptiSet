import { useShallow } from 'zustand/react/shallow';
import { duplicateObject, patchObject, removeObject, useStore } from '../project/store';
import { MAX_LIGHTS, type Light, type Vec3 } from '../project/types';
import { chestAt } from '../shot/travel';
import { ColorField, NumberField, Row, Section, SelectField, TextField, VectorField } from './fields';
import { CameraPanel, CutPanel } from './InspectorCamera';
import { MannequinPanel } from './InspectorMannequin';
import { PropPanel } from './InspectorProp';
import { Actions, AimFields, PresenceSection } from './InspectorShared';
import { useUi } from './uiStore';

function LightPanel({ l }: { l: Light }) {
  const { mannequins, lights } = useStore((s) => s.project);
  const patch = (v: Partial<Light>) => patchObject('light', l.id, v);
  // 對準假人時，顯示的角度跟著播放頭上的胸口位置
  const target: Vec3 = useStore(
    useShallow((s) => {
      const aimed = s.project.mannequins.find((m) => m.id === l.aimAt);
      return aimed ? chestAt(s.project, aimed, Math.round(s.frame)) : l.target;
    }),
  );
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
      <PresenceSection kind="light" id={l.id} presence={l.presence} />
      <Actions
        copyDisabled={lights.length >= MAX_LIGHTS}
        onCopy={() => duplicateObject('light', l.id)}
        onDelete={() => removeObject('light', l.id)}
      />
    </>
  );
}

export function Inspector() {
  const selection = useStore((s) => s.selection);
  const project = useStore((s) => s.project);
  const detail = useUi((s) => s.detail);
  const cut = detail?.type === 'cut' ? project.shot.cuts.find((c) => c.id === detail.id) : undefined;
  let panel = <p className="p-4 text-ink-400">從左側清單或畫布選取物件，即可在這裡調整。</p>;
  if (cut) panel = <CutPanel key={cut.id} cut={cut} />;
  else if (selection) {
    const { id } = selection;
    const m = project.mannequins.find((o) => o.id === id);
    const o = project.props.find((p) => p.id === id);
    const l = project.lights.find((x) => x.id === id);
    const c = project.cameras.find((x) => x.id === id);
    if (m) panel = <MannequinPanel key={id} m={m} />;
    else if (o) panel = <PropPanel key={id} o={o} />;
    else if (l) panel = <LightPanel key={id} l={l} />;
    else if (c) panel = <CameraPanel key={id} camera={c} />;
  }
  return (
    <aside aria-label="參數" className="overflow-y-auto border-l border-ink-800 bg-ink-900">
      {panel}
    </aside>
  );
}
