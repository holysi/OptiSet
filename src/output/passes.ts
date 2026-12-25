export type Pass = 'lit' | 'roles' | 'depth' | 'skeleton';

export const PASSES: { id: Pass; label: string; hint: string }[] = [
  { id: 'depth', label: '深度', hint: '近亮遠暗；下游工具可直接使用' },
  { id: 'skeleton', label: '骨架', hint: 'DWPose 格式；下游工具可直接使用' },
  { id: 'roles', label: '角色色塊', hint: '每人一種純色；建議輸出 PNG 序列' },
  { id: 'lit', label: '打光', hint: '攝影棚實際光影；作為參考影片' },
];

export const passLabel = (pass: Pass) => PASSES.find((p) => p.id === pass)!.label;
