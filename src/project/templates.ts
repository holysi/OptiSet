import { MOTION_LIBRARY } from '../motion/library';
import { ProjectFileError, parseProject } from './file';
import type { Project } from './types';

export interface TemplateCategory {
  id: string;
  name: string;
  subtitle: string;
  description: string;
}

export interface TemplateEntry {
  id: string;
  categoryId: string;
  name: string;
  subtitle: string;
  visual: string;
  purpose: string;
  tip: string;
  file: string;
  stats: {
    mannequins: number;
    cameras: number;
    frames: number;
    seconds: number;
  };
}

export interface TemplateIndex {
  version: number;
  categories: TemplateCategory[];
  templates: TemplateEntry[];
}

let indexCache: Promise<TemplateIndex> | null = null;

export function loadTemplateIndex(): Promise<TemplateIndex> {
  if (!indexCache) {
    indexCache = fetch(`${import.meta.env.BASE_URL}assets/templates/index.json`).then(async (r) => {
      if (!r.ok) throw new Error('無法讀取樣板清單。');
      return (await r.json()) as TemplateIndex;
    });
    indexCache.catch(() => {
      indexCache = null;
    });
  }
  return indexCache;
}

export async function loadTemplateProject(file: string): Promise<Project> {
  const res = await fetch(`${import.meta.env.BASE_URL}assets/templates/${file}`);
  if (!res.ok) throw new ProjectFileError(`無法載入樣板檔「${file}」。`);
  const project = parseProject(await res.text());
  const known = new Set([...MOTION_LIBRARY.map((m) => m.id), ...project.importedMotions.map((m) => m.id)]);
  const lost = project.mannequins.find((m) => m.motions.some((s) => !known.has(s.motionId)));
  if (lost) throw new ProjectFileError(`樣板檔損壞：找不到「${lost.name}」使用的動作。`);
  return project;
}
