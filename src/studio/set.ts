import { DoubleSide, FrontSide, LatheGeometry, Mesh, MeshStandardNodeMaterial, Vector2 } from 'three/webgpu';
import type { SetKind } from '../project/types';

const RADIUS = 9;
const COVE = 1.6;
const WALL = 7;

export const SET_LABEL: Record<SetKind, string> = { white: '白棚', gray: '灰棚', black: '黑棚', green: '綠幕' };
const SET_COLOR: Record<SetKind, string> = {
  white: '#f2f2f0',
  gray: '#8a8c8f',
  black: '#17181a',
  green: '#1f9c35',
};

/** 地面以弧面連到牆面的無縫攝影棚。只畫朝內的面，因此可從牆外看進棚內。 */
export function makeSet() {
  const profile = [new Vector2(0, 0), new Vector2(RADIUS * 0.5, 0), new Vector2(RADIUS - COVE, 0)];
  for (let i = 1; i <= 16; i++) {
    const a = (i / 16) * (Math.PI / 2);
    profile.push(new Vector2(RADIUS - COVE + Math.sin(a) * COVE, COVE - Math.cos(a) * COVE));
  }
  profile.push(new Vector2(RADIUS, WALL));
  const geometry = new LatheGeometry(profile, 96);
  const normal = geometry.getAttribute('normal');
  const inward = normal.getY(0) > 0;
  const material = new MeshStandardNodeMaterial({ roughness: 0.95, side: inward ? FrontSide : DoubleSide });
  const mesh = new Mesh(geometry, material);
  mesh.receiveShadow = true;
  mesh.name = 'set';
  return { mesh, setKind: (kind: SetKind) => material.color.set(SET_COLOR[kind]) };
}
