import { useEffect, useRef, useState } from 'react';
import { canExportMp4, download, exportImage, exportShot, type VideoFormat } from '../output/export';
import { PASSES, type Pass } from '../output/passes';
import { PRESETS, clampSize, planOutput, type OutputSettings } from '../output/plan';
import { setPlaying, useStore } from '../project/store';
import { Dialog, NumberField, SelectField } from './fields';
import { setUi, useUi } from './uiStore';

type Kind = 'video' | 'image';

/** 設定只在這次使用期間保留，不屬於專案。 */
let remembered: { kind: Kind; passes: Pass[]; format: VideoFormat; settings: OutputSettings; imageType: 'png' | 'jpg' } = {
  kind: 'video',
  passes: ['depth'],
  format: 'mp4',
  settings: { preset: 'h3', startFrame: 0, custom: { fps: 24, frames: null, size: [1920, 1080] } },
  imageType: 'png',
};

export function OutputDialog() {
  const project = useStore((s) => s.project);
  const frame = useStore((s) => Math.round(s.frame));
  const studio = useUi((s) => s.studio)!;
  const [state, setState] = useState(remembered);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mp4Ok, setMp4Ok] = useState(true);
  const abort = useRef<AbortController | null>(null);
  const { kind, passes, format, settings, imageType } = state;
  const update = (patch: Partial<typeof state>) => setState((s) => (remembered = { ...s, ...patch }));
  const plan = planOutput(project, settings);
  const { custom } = settings;
  const setCustom = (patch: Partial<typeof custom>) => update({ settings: { ...settings, custom: { ...custom, ...patch } } });

  useEffect(() => setPlaying(false), []);
  useEffect(() => {
    let live = true;
    void canExportMp4(plan.width, plan.height).then((ok) => live && setMp4Ok(ok));
    return () => void (live = false);
  }, [plan.width, plan.height]);

  const close = () => {
    abort.current?.abort();
    setUi({ dialog: null });
  };

  const run = async () => {
    setError(null);
    const controller = (abort.current = new AbortController());
    setProgress({ done: 0, total: kind === 'image' ? 1 : plan.frames.length });
    try {
      if (kind === 'image') {
        download(await exportImage(studio, project, { pass: passes[0], frame, size: [plan.width, plan.height], type: imageType }));
      } else {
        download(
          await exportShot(studio, project, {
            passes,
            plan,
            format,
            signal: controller.signal,
            onProgress: (done, total) => setProgress({ done, total }),
          }),
        );
      }
    } catch (e) {
      if (!controller.signal.aborted) setError(`輸出失敗：${(e as Error).message}`);
    } finally {
      setProgress(null);
    }
  };

  const choosePass = (id: Pass, on: boolean) => {
    if (kind === 'image') return update({ passes: [id] });
    const next = PASSES.map((p) => p.id).filter((p) => (p === id ? on : passes.includes(p)));
    update({ passes: next });
  };

  return (
    <Dialog title="輸出控制素材" onClose={close}>
      <fieldset disabled={!!progress} className="space-y-4">
        <div className="flex gap-1" role="tablist">
          {(['video', 'image'] as Kind[]).map((k) => (
            <button
              key={k}
              role="tab"
              aria-selected={kind === k}
              className={`btn ${kind === k ? 'bg-ink-700 text-key' : ''}`}
              onClick={() => update({ kind: k, passes: k === 'image' ? passes.slice(0, 1) : passes })}
            >
              {k === 'video' ? '整個鏡頭段' : `單張圖片（第 ${frame} 格）`}
            </button>
          ))}
        </div>

        <div>
          <h3 className="mb-1 font-medium text-ink-300">畫面類型</h3>
          <div className="grid grid-cols-2 gap-1">
            {PASSES.map((p) => (
              <label key={p.id} className="flex cursor-pointer gap-2 rounded p-2 hover:bg-ink-800">
                <input
                  type={kind === 'image' ? 'radio' : 'checkbox'}
                  name="pass"
                  className="mt-0.5 size-4 accent-key"
                  aria-label={p.label}
                  checked={passes.includes(p.id)}
                  onChange={(e) => choosePass(p.id, e.target.checked)}
                />
                <span>
                  {p.label}
                  <span className="block text-ink-400">{p.hint}</span>
                </span>
              </label>
            ))}
          </div>
        </div>

        <div className="space-y-2">
          <SelectField
            label="用於"
            value={settings.preset}
            options={Object.values(PRESETS).map((p) => ({ value: p.id, label: p.label }))}
            onChange={(preset) => update({ settings: { ...settings, preset } })}
          />
          {settings.preset === 'custom' && (
            <>
              <NumberField label="寬度" unit="px" min={64} max={1920} step={2} value={custom.size[0]} onChange={(w) => setCustom({ size: [w, custom.size[1]] })} />
              <NumberField label="高度" unit="px" min={64} max={1920} step={2} value={custom.size[1]} onChange={(h) => setCustom({ size: [custom.size[0], h] })} />
              {kind === 'video' && (
                <>
                  <NumberField label="幀率" unit="fps" min={1} max={60} step={1} value={custom.fps} onChange={(fps) => setCustom({ fps: Math.round(fps) })} />
                  <NumberField label="格數" min={1} max={600} step={1} value={custom.frames ?? plan.frames.length} onChange={(v) => setCustom({ frames: Math.round(v) })} />
                </>
              )}
              {clampSize(custom.size).join() !== custom.size.join() && (
                <p className="text-ink-400">尺寸會調整為 {plan.width}×{plan.height}（偶數，最高 1080p）。</p>
              )}
            </>
          )}
          {kind === 'video' ? (
            <>
              <NumberField label="起始格" min={0} max={project.shot.frames - 1} step={1} value={settings.startFrame} onChange={(v) => update({ settings: { ...settings, startFrame: Math.round(v) } })} />
              <SelectField
                label="格式"
                value={format}
                options={[{ value: 'mp4', label: 'MP4（H.264）' }, { value: 'png', label: 'PNG 序列（ZIP，無損）' }]}
                onChange={(f) => update({ format: f })}
              />
            </>
          ) : (
            <SelectField label="格式" value={imageType} options={[{ value: 'png', label: 'PNG' }, { value: 'jpg', label: 'JPG' }]} onChange={(t) => update({ imageType: t })} />
          )}
        </div>

        <div className="rounded bg-ink-850 px-3 py-2" data-testid="output-summary">
          {plan.width}×{plan.height}
          {kind === 'video' && `，${plan.frames.length} 格，${plan.fps} fps（${(plan.frames.length / plan.fps).toFixed(2)} 秒）`}
          {kind === 'video' && plan.notes.map((n) => <p key={n} className="mt-1 text-key">{n}</p>)}
          {kind === 'video' && format === 'mp4' && !mp4Ok && (
            <p className="mt-1 text-key">這個瀏覽器無法編碼 H.264 影片，請改選 PNG 序列。</p>
          )}
          {settings.preset === 'wan' && (passes.includes('roles') || passes.includes('lit')) && (
            <p className="mt-1 text-ink-400">Wan 2.2 Fun Control 請用深度或骨架；打光與角色色塊會讓人物變成假人或色塊，不會變成真人。</p>
          )}
          {kind === 'video' && format === 'mp4' && passes.includes('roles') && (
            <p className="mt-1 text-ink-400">MP4 會讓角色色塊的邊緣混色；需要精準顏色時請選 PNG 序列。</p>
          )}
        </div>
      </fieldset>

      {error && <p role="alert" className="mt-3 text-red-300">{error}</p>}
      <div className="mt-4 flex items-center gap-2">
        {progress ? (
          <>
            <progress className="h-2 flex-1 accent-key" value={progress.done} max={progress.total} />
            <span className="tabular-nums">{progress.done}/{progress.total}</span>
            <button className="btn-line" onClick={() => abort.current?.abort()}>取消輸出</button>
          </>
        ) : (
          <>
            <button className="btn-solid ml-auto" disabled={passes.length === 0 || (kind === 'video' && format === 'mp4' && !mp4Ok)} onClick={run}>
              {kind === 'video' ? '輸出影片' : '輸出圖片'}
            </button>
            <button className="btn-line order-first" onClick={close}>關閉</button>
          </>
        )}
      </div>
    </Dialog>
  );
}
