import { create } from 'zustand';
import { useStore } from '../project/store';
import { onAirAt } from '../shot/camera';
import type { Project } from '../project/types';
import type { GizmoMode, RoutePoint, Studio, ViewMode } from '../studio/studio';

/** 選取物件內的細項；時間軸與參數面板共用。span 的 id 是時段的編號。 */
export interface Detail {
  type: 'segment' | 'move' | 'hold' | 'span' | 'cut' | 'key';
  id: string;
}

interface UiState {
  studio: Studio | null;
  view: ViewMode;
  gizmo: GizmoMode;
  dialog: 'output' | 'credits' | 'saveNotice' | null;
  problem: string | null;
  detail: Detail | null;
  /** 路線上選取的點，可用把手拖曳。 */
  routePoint: RoutePoint | null;
  /** 正在點地面選擇這個物件的目的地。 */
  placing: { kind: 'mannequin' | 'prop'; id: string } | null;
  /** 固定顯示在大畫面的機位；null 代表跟著切換走。 */
  pinnedCamera: string | null;
  fps: number;
  backend: string;
}

export const useUi = create<UiState>()(() => ({
  studio: null,
  view: 'split',
  gizmo: 'move',
  dialog: null,
  problem: null,
  detail: null,
  routePoint: null,
  placing: null,
  pinnedCamera: null,
  fps: 0,
  backend: '',
}));

export const setUi = useUi.setState;

/** 開始選擇目的地；只看相機視角時沒有地面可點，改成並排。 */
export const startPlacing = ({ kind, id }: { kind: 'mannequin' | 'prop'; id: string }) =>
  setUi((s) => ({ placing: { kind, id }, view: s.view === 'camera' ? 'split' : s.view }));

/** 細項被復原、重做或刪除而消失後，不可留著失效的選取。時段只有編號，內容一變就可能指到別段。 */
export function pruneDetail(now: Project, before: Project) {
  const { detail, routePoint } = useUi.getState();
  const objects = [...now.mannequins, ...now.props];
  if (routePoint) {
    const move = objects.flatMap((o) => o.moves).find((v) => v.id === routePoint.moveId);
    if (!move) setUi({ routePoint: null });
    else if (routePoint.via !== null && routePoint.via >= move.via.length) setUi({ routePoint: { ...routePoint, via: null } });
  }
  if (!detail) return;
  const spansOf = (p: Project) => {
    const id = useStore.getState().selection?.id;
    return [...p.mannequins, ...p.props, ...p.lights].find((o) => o.id === id)?.presence?.length ?? 0;
  };
  const alive = {
    cut: () => now.shot.cuts.some((c) => c.id === detail.id),
    key: () => now.cameras.some((c) => c.keys.some((k) => k.id === detail.id)),
    segment: () => now.mannequins.some((m) => m.motions.some((s) => s.id === detail.id)),
    move: () => objects.some((o) => o.moves.some((v) => v.id === detail.id)),
    hold: () => now.props.some((o) => o.holds.some((h) => h.id === detail.id)),
    span: () => spansOf(now) === spansOf(before),
  }[detail.type];
  if (!alive()) setUi({ detail: null });
}

/** 大畫面正在看的機位。 */
export function useViewedCamera() {
  const pinned = useUi((s) => s.pinnedCamera);
  return useStore((s) => (pinned && s.project.cameras.some((c) => c.id === pinned) ? pinned : onAirAt(s.project.shot, Math.round(s.frame))));
}
