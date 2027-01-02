import { useEffect, useState } from 'react';
import { ProjectFileError } from '../project/file';
import { isDirty, loadProject } from '../project/store';
import { loadTemplateIndex, loadTemplateProject, type TemplateEntry, type TemplateIndex } from '../project/templates';
import { Dialog } from './fields';
import { setUi } from './uiStore';

const ALL = 'all';

export function TemplateDialog() {
  const [index, setIndex] = useState<TemplateIndex | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [categoryId, setCategoryId] = useState<string>(ALL);
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const close = () => setUi({ dialog: null });

  useEffect(() => {
    let cancelled = false;
    loadTemplateIndex()
      .then((data) => {
        if (!cancelled) setIndex(data);
      })
      .catch((e: Error) => {
        if (!cancelled) setError(e.message);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleLoad = async (entry: TemplateEntry) => {
    if (loadingId) return;
    if (isDirty() && !window.confirm('目前的專案有未存檔的變更，確定要放棄嗎？')) return;
    setLoadingId(entry.id);
    try {
      const project = await loadTemplateProject(entry.file);
      loadProject(project);
      close();
    } catch (e) {
      setUi({ problem: e instanceof ProjectFileError ? e.message : `無法載入樣板：${(e as Error).message}` });
      setLoadingId(null);
    }
  };

  const activeCategory = index?.categories.find((c) => c.id === categoryId) ?? null;
  const visible = index
    ? categoryId === ALL
      ? index.templates
      : index.templates.filter((t) => t.categoryId === categoryId)
    : [];

  return (
    <Dialog title="載入樣板" wide onClose={close}>
      {error && (
        <p role="alert" className="rounded border border-red-400/40 bg-ink-950 p-3 text-red-300">
          {error}
        </p>
      )}
      {!index && !error && <p className="py-8 text-center text-ink-400">正在讀取樣板清單…</p>}
      {index && (
        <div className="space-y-4">
          <div role="tablist" aria-label="樣板分類" className="flex flex-wrap gap-1.5">
            <button
              role="tab"
              aria-selected={categoryId === ALL}
              className={`rounded border px-2.5 py-1 text-xs transition ${
                categoryId === ALL
                  ? 'border-key bg-key/15 text-key'
                  : 'border-ink-700 bg-ink-950 text-ink-300 hover:border-ink-500'
              }`}
              onClick={() => setCategoryId(ALL)}
            >
              全部（{index.templates.length}）
            </button>
            {index.categories.map((cat) => (
              <button
                key={cat.id}
                role="tab"
                aria-selected={categoryId === cat.id}
                className={`rounded border px-2.5 py-1 text-xs transition ${
                  categoryId === cat.id
                    ? 'border-key bg-key/15 text-key'
                    : 'border-ink-700 bg-ink-950 text-ink-300 hover:border-ink-500'
                }`}
                onClick={() => setCategoryId(cat.id)}
              >
                {cat.name}
              </button>
            ))}
          </div>

          {activeCategory && (
            <p className="rounded border border-ink-800 bg-ink-950/70 px-3 py-2 text-xs text-ink-300">
              <span className="font-medium text-ink-100">{activeCategory.name}</span>
              <span className="ml-1.5 text-ink-400">{activeCategory.subtitle}</span>
              <span className="mx-2 text-ink-600">·</span>
              {activeCategory.description}
            </p>
          )}

          <div className="grid max-h-[54vh] grid-cols-1 gap-3 overflow-y-auto pr-1 sm:grid-cols-2">
            {visible.map((t) => {
              const busy = loadingId === t.id;
              return (
                <article
                  key={t.id}
                  data-testid={`template-card-${t.id}`}
                  className="flex flex-col justify-between rounded-lg border border-ink-800 bg-ink-950/80 p-3.5 transition hover:border-ink-600"
                >
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="truncate text-sm font-medium text-ink-100">{t.name}</h3>
                        <p className="truncate text-[11px] text-ink-400">{t.subtitle}</p>
                      </div>
                      <span className="shrink-0 rounded bg-ink-800 px-1.5 py-0.5 text-[11px] text-ink-300 tabular-nums">
                        {t.stats.mannequins} 假人 · {t.stats.cameras} 機位 · {t.stats.seconds} 秒
                      </span>
                    </div>
                    <dl className="space-y-1 text-xs leading-relaxed text-ink-300">
                      <div>
                        <dt className="inline font-medium text-ink-400">畫面：</dt>
                        <dd className="inline">{t.visual}</dd>
                      </div>
                      <div>
                        <dt className="inline font-medium text-ink-400">功能：</dt>
                        <dd className="inline">{t.purpose}</dd>
                      </div>
                    </dl>
                  </div>
                  <div className="mt-3 flex items-end justify-between gap-2 border-t border-ink-800/80 pt-2.5">
                    <p className="text-[11px] leading-snug text-ink-400">{t.tip}</p>
                    <button
                      className="btn-solid shrink-0 px-3 py-1 text-xs"
                      disabled={loadingId !== null}
                      aria-label={`載入${t.name}`}
                      onClick={() => void handleLoad(t)}
                    >
                      {busy ? '載入中…' : '載入'}
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        </div>
      )}
      <div className="mt-4 flex justify-end">
        <button className="btn-line" disabled={loadingId !== null} onClick={close}>
          關閉
        </button>
      </div>
    </Dialog>
  );
}
