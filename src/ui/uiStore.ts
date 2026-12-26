import { create } from 'zustand';
import type { GizmoMode, Studio, ViewMode } from '../studio/studio';

interface UiState {
  studio: Studio | null;
  view: ViewMode;
  gizmo: GizmoMode;
  dialog: 'output' | 'credits' | 'saveNotice' | null;
  problem: string | null;
  fps: number;
  backend: string;
}

export const useUi = create<UiState>()(() => ({
  studio: null,
  view: 'split',
  gizmo: 'move',
  dialog: null,
  problem: null,
  fps: 0,
  backend: '',
}));

export const setUi = useUi.setState;
