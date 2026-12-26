import { addCamera, moveCut, patchCamera, patchCameraPose, patchCut, patchShot, removeCamera, removeCut, useStore } from '../project/store';
import { MAX_CAMERAS, type Camera, type CameraPose, type Cut, type Vec3 } from '../project/types';
import { cameraAt, trackOffset } from '../shot/camera';
import { NumberField, Section, SelectField, TextField, VectorField } from './fields';
import { Actions, AimFields } from './InspectorShared';
import { setUi, useUi } from './uiStore';

type TrackMode = 'none' | NonNullable<Camera['track']>['mode'];

export function CameraPanel({ camera }: { camera: Camera }) {
  const orientation = useStore((s) => s.project.shot.orientation);
  const count = useStore((s) => s.project.cameras.length);
  const mannequins = useStore((s) => s.project.mannequins);
  // 沒有運鏡時鏡位不隨時間改變，播放中不必重繪
  const keyFrame = useStore((s) => (camera.keys.length ? Math.round(s.frame) : null));
  const pose = cameraAt(camera, keyFrame ?? 0);
  const studio = useUi((s) => s.studio);
  const patchPose = (v: Partial<CameraPose>) => patchCameraPose(camera.id, v);
  const { track } = camera;
  const follow = (mode: TrackMode) =>
    patchCamera(camera.id, { track: mode === 'none' ? null : { mode, mannequinId: track?.mannequinId ?? mannequins[0].id } });
  const useEditorView = () => {
    if (!studio) return;
    const view = studio.editorPose();
    // 跟拍時扣掉跟隨的平移，拍到的畫面才會等於編輯視角
    const { project, frame } = useStore.getState();
    const offset = trackOffset(project, camera, Math.round(frame));
    const back = (v: Vec3): Vec3 => [v[0] - offset[0], v[1] - offset[1], v[2] - offset[2]];
    patchPose({ position: back(view.position), target: back(view.target) });
  };
  return (
    <>
      <Section title="畫面">
        <TextField label="名稱" value={camera.name} onChange={(name) => patchCamera(camera.id, { name })} />
        <SelectField label="方向" value={orientation} options={[{ value: 'landscape', label: '橫式' }, { value: 'portrait', label: '直式' }]} onChange={(v) => patchShot({ orientation: v })} />
        {count > 1 && <p className="text-ink-400">所有機位共用</p>}
        <NumberField label="焦距" unit="mm" min={14} max={200} step={1} slider value={pose.focal} onChange={(focal) => patchPose({ focal })} />
      </Section>
      <Section title="位置與方向">
        <VectorField label="位置" value={pose.position} min={-30} max={30} onChange={(position) => patchPose({ position })} />
        {track?.mode === 'aim' ? (
          <p className="text-ink-400">鏡頭會一直注視假人，所以不用設定注視點與角度。</p>
        ) : (
          <>
            <VectorField label="注視點" value={pose.target} min={-30} max={30} onChange={(target) => patchPose({ target })} />
            <AimFields position={pose.position} target={pose.target} onTarget={(target) => patchPose({ target })} />
          </>
        )}
        <button className="btn-line w-full" onClick={useEditorView}>
          使用目前的編輯視角
        </button>
        {keyFrame !== null && <p className="text-ink-400">已有運鏡，調整會寫入第 {keyFrame} 格的關鍵影格。</p>}
      </Section>
      <Section title="跟隨">
        <fieldset className="space-y-2 disabled:opacity-40" disabled={!mannequins.length}>
          <SelectField<TrackMode>
            label="跟隨方式"
            value={track?.mode ?? 'none'}
            options={[{ value: 'none', label: '不跟隨' }, { value: 'aim', label: '注視假人' }, { value: 'follow', label: '跟拍假人' }]}
            onChange={follow}
          />
          {track && (
            <SelectField
              label="跟隨對象"
              value={track.mannequinId}
              options={mannequins.map((m) => ({ value: m.id, label: m.name }))}
              onChange={(mannequinId) => patchCamera(camera.id, { track: { ...track, mannequinId } })}
            />
          )}
        </fieldset>
        {!mannequins.length && <p className="text-ink-400">棚內沒有假人可以跟隨。</p>}
        {track?.mode === 'follow' && <p className="text-ink-400">機位會跟著假人平移，運鏡疊加在上面。</p>}
      </Section>
      <Actions
        copyDisabled={count >= MAX_CAMERAS}
        onCopy={() => addCamera(pose)}
        deleteLabel="刪除機位"
        deleteDisabled={count < 2}
        onDelete={() => removeCamera(camera.id)}
      />
    </>
  );
}

export function CutPanel({ cut }: { cut: Cut }) {
  const cameras = useStore((s) => s.project.cameras);
  const frames = useStore((s) => s.project.shot.frames);
  return (
    <>
      <Section title="切換">
        <NumberField label="切換格" min={1} max={frames - 1} step={1} value={cut.frame} onChange={(v) => moveCut(cut.id, v)} />
        <SelectField label="切換到" value={cut.cameraId} options={cameras.map((c) => ({ value: c.id, label: c.name }))} onChange={(id) => patchCut(cut.id, id)} />
      </Section>
      <div className="p-3">
        <button
          className="btn-line w-full"
          onClick={() => {
            removeCut(cut.id);
            setUi({ detail: null });
          }}
        >
          刪除切換
        </button>
      </div>
    </>
  );
}
