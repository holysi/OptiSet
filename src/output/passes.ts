export type Pass = 'lit' | 'roles' | 'depth' | 'skeleton';

export const PASSES: { id: Pass; label: string; hint: string }[] = [
  { id: 'depth', label: '深度', hint: '近亮遠暗；控制動作、站位與景深' },
  { id: 'skeleton', label: '骨架', hint: 'DWPose 格式；體型與服裝最自由' },
  { id: 'roles', label: '角色色塊', hint: '每人一種純色；分辨誰是誰' },
  { id: 'lit', label: '打光', hint: '攝影棚實際光影；讓結果沿用光線方向與顏色' },
];

export const passLabel = (pass: Pass) => PASSES.find((p) => p.id === pass)!.label;
