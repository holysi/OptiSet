// 原型（拋棄式，不可直接上線）。問題：使用者要怎麼設定假人邊做動作邊位移，步伐看起來自不自然？
// 三種操作方式以 ?variant=A|B|C 切換：A 畫路徑、B 站位關鍵影格、C 走到這裡。
import {
  BufferGeometry, CircleGeometry, Color, DirectionalLight, GridHelper, Group, HemisphereLight, Line, LineBasicNodeMaterial, Mesh,
  MeshBasicNodeMaterial, PerspectiveCamera, Plane, Raycaster, Scene, SphereGeometry, Vector2, Vector3, WebGPURenderer,
} from 'three/webgpu';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import '../index.css';
import { loadLibraryMotion } from '../motion/library';
import type { MotionClip } from '../motion/clip';
import { makeMannequin } from '../project/defaults';
import { loadBody, MannequinActor } from '../studio/mannequin';
import { makeSet } from '../studio/set';
import {
  analyse, FPS, keyedMove, measureSlip, planSteps, poseWalker, steadyMove, type Facing, type Feet, type Gait, type Move, type Walker,
} from './gait';

const TOTAL = 480;
type Variant = 'A' | 'B' | 'C';
const VARIANTS: Record<Variant, { name: string; how: string }> = {
  A: { name: '畫路徑', how: '點地面依序加入路徑點，整條路徑一口氣走完。下方色塊可拖曳出發與抵達時間。' },
  B: { name: '站位關鍵影格', how: '先移動播放頭，再點地面：假人在那個時間會站在那裡。下方菱形可拖曳時間。' },
  C: { name: '走到這裡', how: '點地面，假人就從播放頭的時間走過去，抵達時間自動算好；再點一次接著走。拖曳線中間的小點可以讓路線轉彎。' },
};
const MOTIONS = [
  { id: 'walk', name: '走路', speed: null }, { id: 'walk-female', name: '走路（女）', speed: null },
  { id: 'walk-relaxed', name: '輕鬆走路', speed: null }, { id: 'walk-happy', name: '開心走路', speed: null },
  { id: 'jog', name: '慢跑（實為大步跑）', speed: null }, { id: 'run-female', name: '跑步（女）（速度為猜測）', speed: 3.3 },
  { id: 'moonwalk', name: '月球漫步（速度為猜測）', speed: 0.9 },
  { id: 'dance-simple', name: '簡單律動（跳舞）', speed: 'time' }, { id: 'rocketbox-f-dancing-cool', name: '自由舞 B（跳舞）', speed: 'time' },
] as const;

const v = (x: number, z: number) => new Vector3(x, 0, z);
const state = {
  variant: (new URLSearchParams(location.search).get('variant') ?? 'A') as Variant,
  motion: 'walk-relaxed', feet: 'lock' as Feet, facing: 'follow' as Facing, rate: 1,
  frame: 0, playing: false, followCam: false,
  station: v(-2.5, 0),
  a: { points: [] as Vector3[], t0: 24, end: null as number | null },
  b: { keys: [] as { frame: number; p: Vector3 }[] },
  c: { moves: [] as { t0: number; to: Vector3; via: Vector3 | null; end: number | null }[] },
  sel: null as { list: 'point' | 'key' | 'to' | 'via' | 'station'; i: number } | null,
};
if (!(state.variant in VARIANTS)) state.variant = 'A';
function demo() {
  state.station = v(-2.5, 0);
  state.a = { points: [v(0, 0.7), v(1.9, 0), v(2.6, -2)], t0: 24, end: null };
  state.b = { keys: [{ frame: 24, p: v(-2.5, 0) }, { frame: 110, p: v(0, 0.6) }, { frame: 160, p: v(0, 0.6) }, { frame: 240, p: v(2, -0.8) }] };
  state.c = { moves: [{ t0: 24, to: v(0, 0.6), via: null, end: null }, { t0: 160, to: v(2.2, -1), via: v(1.6, 0.9), end: null }] };
  state.sel = null;
}
demo();

// ── 畫面骨架 ──────────────────────────────────────────────────
document.getElementById('root')!.innerHTML = `
<div class="flex h-full flex-col">
  <header class="flex items-center gap-3 border-b border-ink-700 px-3 py-2">
    <b class="rounded bg-key px-1.5 py-0.5 text-ink-950">原型</b>
    <span>假人位移</span><span id="how" class="text-ink-300"></span>
  </header>
  <div class="flex min-h-0 flex-1">
    <div id="view" class="relative min-w-0 flex-1 touch-none overflow-hidden"><canvas id="cv" class="block"></canvas>
      <div id="warn" class="pointer-events-none absolute left-3 top-3 space-y-1"></div>
    </div>
    <aside class="w-72 space-y-4 overflow-y-auto border-l border-ink-700 bg-ink-900 p-3" id="panel"></aside>
  </div>
  <footer class="border-t border-ink-700 bg-ink-900 px-3 pb-14 pt-2">
    <div class="mb-1 flex items-center gap-2" id="bar"></div>
    <div id="track" class="relative h-14 cursor-pointer touch-none select-none rounded bg-ink-800" aria-label="時間軸"></div>
  </footer>
</div>
<div class="fixed bottom-2 left-1/2 flex -translate-x-1/2 items-center gap-1 rounded-full bg-white px-2 py-1 text-black shadow-xl">
  <button id="prev" class="cursor-pointer px-2" aria-label="上一種">←</button><b id="vname" class="min-w-44 text-center"></b>
  <button id="next" class="cursor-pointer px-2" aria-label="下一種">→</button>
</div>`;
const $ = (id: string) => document.getElementById(id)!;
const view = $('view'), track = $('track');

const renderer = new WebGPURenderer({ canvas: $('cv') as HTMLCanvasElement, antialias: true });
renderer.shadowMap.enabled = true;
const scene = new Scene();
scene.background = new Color('#2a2d33');
const camera = new PerspectiveCamera(40, 1, 0.05, 80);
camera.position.set(3.2, 3.2, 6.4);
const orbit = new OrbitControls(camera, view);
orbit.target.set(0, 0.7, 0);
const set = makeSet();
set.setKind('gray');
const sun = new DirectionalLight('#fff', 2.6);
sun.position.set(3, 6, 4);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -6, right: 6, top: 6, bottom: -6 });
sun.shadow.bias = -0.0005;
const grid = new GridHelper(12, 24, '#555', '#777');
grid.position.y = 0.002;
const marks = new Group();
scene.add(set.mesh, sun, new HemisphereLight('#fff', '#888', 1.4), grid, marks);

let actor: MannequinActor, idle: MotionClip, clip: MotionClip, gait: Gait | null = null;
let walker: Walker, plans: ReturnType<typeof planSteps>[] | null[] = [];
let slips: Partial<Record<Feet, ReturnType<typeof measureSlip>>> = {};
let handles: { mesh: Mesh; sel: NonNullable<typeof state.sel> }[] = [];

const natural = () => (gait ? gait.stride / gait.period : 0.6);
const speed = () => natural() * state.rate;

function buildMoves(): Move[] {
  const far = (a: Vector3, b: Vector3) => a.distanceTo(b) > 0.05;
  if (state.variant === 'A') {
    const pts = [state.station, ...state.a.points].filter((p, i, l) => i === 0 || far(p, l[i - 1]));
    return pts.length < 2 ? [] : [steadyMove(pts, state.a.t0, speed(), state.a.end)];
  }
  if (state.variant === 'B') {
    const keys = [...state.b.keys].sort((x, y) => x.frame - y.frame);
    if (!keys.length || keys[0].frame > 0) keys.unshift({ frame: 0, p: state.station });
    const out: Move[] = [];
    let run = [keys[0]];
    const flush = () => { if (run.length > 1) out.push(keyedMove(run.map((k) => k.p), run.map((k) => k.frame))); };
    for (let i = 1; i < keys.length; i++) {
      if (far(keys[i].p, keys[i - 1].p)) run.push(keys[i]);
      else { flush(); run = [keys[i]]; }
    }
    flush();
    return out;
  }
  const out: Move[] = [];
  let from = state.station;
  for (const m of [...state.c.moves].sort((x, y) => x.t0 - y.t0)) {
    if (!far(from, m.to)) continue;
    const t0 = Math.max(m.t0, out.length ? out[out.length - 1].t1 : 0);
    out.push(steadyMove(m.via ? [from, m.via, m.to] : [from, m.to], t0, speed(), m.end !== null && m.end > t0 + 5 ? m.end : null));
    from = m.to;
  }
  return out;
}
const homeStation = () => (state.variant === 'B' && state.b.keys.some((k) => k.frame === 0) ? state.b.keys.find((k) => k.frame === 0)!.p : state.station);

const dot = (color: string, r: number) => {
  const m = new Mesh(new SphereGeometry(r, 16, 12), new MeshBasicNodeMaterial({ color, depthTest: false, transparent: true }));
  m.renderOrder = 10;
  return m;
};
function rebuild() {
  if (!actor) return;
  walker = { actor, idle, gait, clip, moves: buildMoves(), station: homeStation(), heading: Math.PI / 2, facing: state.facing, feet: state.feet };
  plans = gait ? walker.moves.map((_, k) => planSteps(walker, k)) : walker.moves.map(() => null);
  slips = {};
  if (gait?.lockable) for (const feet of ['raw', 'rate', 'lock'] as Feet[]) slips[feet] = measureSlip({ ...walker, feet }, plans);

  marks.traverse((o) => { if (o instanceof Mesh || o instanceof Line) { o.geometry.dispose(); (o.material as { dispose(): void }).dispose(); } });
  marks.clear();
  handles = [];
  for (const m of walker.moves) {
    const pts = Array.from({ length: 81 }, (_, i) => m.at((i / 80) * m.length).p.setY(0.02));
    const line = new Line(new BufferGeometry().setFromPoints(pts), new LineBasicNodeMaterial({ color: '#e8a33d', depthTest: false }));
    line.renderOrder = 9;
    marks.add(line);
  }
  if (state.feet === 'lock') for (const plan of plans) if (plan) for (const side of ['l', 'r'] as const) for (const f of plan.falls[side]) {
    const m = new Mesh(new CircleGeometry(0.045, 12), new MeshBasicNodeMaterial({ color: side === 'l' ? '#5fb0ff' : '#ff8f8f' }));
    m.rotation.x = -Math.PI / 2;
    m.position.copy(f.p).setY(0.006);
    marks.add(m);
  }
  const handle = (p: Vector3, list: NonNullable<typeof state.sel>['list'], i: number, small = false) => {
    const on = state.sel?.list === list && state.sel.i === i;
    const mesh = dot(on ? '#ffffff' : small ? '#9ec1ff' : list === 'station' ? '#7bd88f' : '#e8a33d', small ? 0.05 : 0.08);
    mesh.position.copy(p).setY(0.05);
    marks.add(mesh);
    handles.push({ mesh, sel: { list, i } });
  };
  if (state.variant !== 'B' || !state.b.keys.some((k) => k.frame === 0)) handle(state.station, 'station', 0);
  if (state.variant === 'A') state.a.points.forEach((p, i) => handle(p, 'point', i));
  if (state.variant === 'B') state.b.keys.forEach((k, i) => handle(k.p, 'key', i));
  if (state.variant === 'C') {
    let from = state.station;
    state.c.moves.forEach((m, i) => {
      handle(m.via ?? from.clone().lerp(m.to, 0.5), 'via', i, true);
      handle(m.to, 'to', i);
      from = m.to;
    });
  }
  drawUi();
}

// ── 面板與時間軸 ──────────────────────────────────────────────
const choice = (title: string, key: 'feet' | 'facing', opts: [string, string, string][]) => `
  <div><div class="mb-1 text-ink-400">${title}</div>${opts.map(([id, label, note]) => `
    <button data-${key}="${id}" aria-pressed="${state[key] === id}" class="mb-1 block w-full cursor-pointer rounded border border-ink-600 px-2 py-1 text-left aria-pressed:border-key aria-pressed:bg-ink-700">
      ${label}<div class="text-[11px] text-ink-400">${note}</div></button>`).join('')}</div>`;

function drawUi() {
  const V = VARIANTS[state.variant];
  $('how').textContent = V.how;
  $('vname').textContent = `${state.variant}　${V.name}`;
  const slip = (f: Feet) => (slips[f] && walker.moves.length ? `每步平均滑 ${slips[f]!.avg.toFixed(1)} 公分` : '');
  $('panel').innerHTML = `
    <label class="block"><span class="text-ink-400">移動時的動作</span>
      <select id="motion" class="mt-1 w-full rounded border border-ink-600 bg-ink-800 p-1">${MOTIONS.map((m) => `<option value="${m.id}" ${m.id === state.motion ? 'selected' : ''}>${m.name}</option>`).join('')}</select></label>
    ${gait ? choice('腳步處理', 'feet', [
      ['raw', '1 照原速播放', `現在的做法。${slip('raw')}`],
      ['rate', '2 步伐配合速度', slip('rate')],
      ...(gait.lockable ? [['lock', '3 配合速度＋鎖住腳', slip('lock')] as [string, string, string]] : []),
    ]) + (gait.lockable ? '' : '<div class="text-ink-400">這個動作兩腳幾乎都貼地，無法判斷何時踩定，所以不能鎖腳。</div>') : '<div class="rounded bg-ink-800 p-2 text-ink-300">舞蹈依時間播放，移動時身體會平移，不處理腳步。</div>'}
    ${choice('面向', 'facing', [['follow', '跟著路線', '前進時面向行進方向'], ['back', '背對路線', '倒退走、月球漫步'], ['fixed', '固定不變', '側移或面向鏡頭跳舞']])}
    ${state.variant === 'B' ? '<div class="text-ink-400">速度由關鍵影格的時間決定。</div>' : `
    <label class="block"><span class="text-ink-400">移動速度　${speed().toFixed(2)} m/s（自然速度的 ${state.rate.toFixed(2)} 倍）</span>
      <input id="rate" type="range" min="0.5" max="2" step="0.05" value="${state.rate}" class="w-full" /></label>`}
    <label class="flex items-center gap-2"><input id="follow" type="checkbox" ${state.followCam ? 'checked' : ''} />鏡頭跟著假人（方便看腳）</label>
    <div class="flex flex-wrap gap-1"><button id="del" class="btn-line" ${state.sel && state.sel.list !== 'station' ? '' : 'disabled'}>刪除選取的點</button>
      <button id="clear" class="btn-line">清空重畫</button><button id="demo" class="btn-line">還原示範</button></div>
    <div id="live" class="rounded bg-ink-800 p-2 leading-5 text-ink-300"></div>`;

  const x = (f: number) => `${(Math.min(f, TOTAL) / TOTAL) * 100}%`;
  let html = '';
  for (let f = 0; f < TOTAL; f += 48) html += `<span class="absolute top-0 border-l border-ink-600 pl-1 text-[11px] text-ink-400" style="left:${x(f)}">${f / FPS} 秒</span>`;
  const label = (m: Move) => `${m.length.toFixed(1)} 公尺`;
  walker.moves.forEach((m, i) => {
    html += `<div data-block="${i}" class="absolute top-6 h-6 overflow-hidden whitespace-nowrap rounded bg-key/70 px-2 leading-6 text-ink-950 ${state.variant === 'B' ? 'pointer-events-none' : 'cursor-grab'}" style="left:${x(m.t0)};width:calc(${x(m.t1)} - ${x(m.t0)})">${label(m)}
      ${state.variant === 'B' ? '' : `<i data-edge="${i}" title="拖曳改抵達時間；按兩下恢復自然速度" class="absolute inset-y-0 right-0 w-2 cursor-ew-resize bg-white/70"></i>`}</div>`;
  });
  if (state.variant === 'B') state.b.keys.forEach((k, i) => {
    html += `<i data-key="${i}" class="absolute top-7 size-4 -translate-x-1/2 rotate-45 cursor-ew-resize border border-ink-950 ${state.sel?.list === 'key' && state.sel.i === i ? 'bg-white' : 'bg-[#9ec1ff]'}" style="left:${x(k.frame)}"></i>`;
  });
  track.innerHTML = `${html}<div id="head" class="pointer-events-none absolute inset-y-0 w-px bg-white"></div>`;
  $('bar').innerHTML = `<button id="play" class="btn-solid">${state.playing ? '暫停' : '播放'}</button><button id="home" class="btn-line">回開頭</button>
    ${state.variant === 'B' ? '<button id="stay" class="btn-line">在播放頭加「停在原地」</button>' : ''}<span id="time" class="text-ink-300"></span>`;

  const warn: string[] = [];
  if (gait) for (const m of walker.moves) {
    const r = m.length / ((m.t1 - m.t0) / FPS - (state.variant === 'B' ? 0 : 0.35)) / natural();
    if (r > 1.35 || r < 0.75) warn.push(`有一段的速度是自然速度的 ${r.toFixed(2)} 倍，步伐會太${r > 1 ? '急' : '慢'}`);
    if (m.minRadius < 0.6) warn.push(`有一段轉彎很急（半徑 ${m.minRadius.toFixed(1)} 公尺）`);
  }
  $('warn').innerHTML = [...new Set(warn)].map((t) => `<div class="w-fit rounded bg-amber-900/90 px-2 py-1">${t}</div>`).join('');
}

const setFrame = (f: number) => { state.frame = Math.min(TOTAL - 1, Math.max(0, f)); };
async function setMotion(id: string) {
  const m = MOTIONS.find((o) => o.id === id)!;
  const loaded = await loadLibraryMotion(id);
  state.motion = id;
  clip = loaded;
  gait = m.speed === 'time' ? null : analyse(actor, clip, m.speed);
  if (gait && !gait.lockable && state.feet === 'lock') state.feet = 'rate';
  if (id === 'moonwalk') state.facing = 'back';
  rebuild();
}

$('panel').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest('button');
  if (!b) return;
  if (b.dataset.feet) state.feet = b.dataset.feet as Feet;
  else if (b.dataset.facing) state.facing = b.dataset.facing as Facing;
  else if (b.id === 'del') removeSelected();
  else if (b.id === 'demo') demo();
  else if (b.id === 'clear') {
    state.a = { points: [], t0: 24, end: null };
    state.b = { keys: [] };
    state.c = { moves: [] };
    state.sel = null;
    setFrame(state.variant === 'A' ? 0 : 24);
  }
  rebuild();
});
$('panel').addEventListener('change', (e) => {
  const t = e.target as HTMLInputElement;
  if (t.id === 'motion') void setMotion(t.value);
  if (t.id === 'follow') state.followCam = t.checked;
  if (t.id === 'rate') { state.rate = Number(t.value); rebuild(); }
});
$('bar').addEventListener('click', (e) => {
  const id = (e.target as HTMLElement).id;
  if (id === 'play') state.playing = !state.playing;
  else if (id === 'home') setFrame(0);
  else if (id === 'stay') {
    const { x, z } = actor.object.position;
    putKey(v(x, z));
  } else return;
  rebuild();
});
function putKey(p: Vector3) {
  const frame = Math.round(state.frame);
  const old = state.b.keys.find((k) => Math.abs(k.frame - frame) < 2);
  if (old) old.p = p; else state.b.keys.push({ frame, p });
  state.b.keys.sort((x, y) => x.frame - y.frame);
  state.sel = { list: 'key', i: state.b.keys.findIndex((k) => k.p === p) };
}
function removeSelected() {
  const s = state.sel;
  if (!s) return;
  if (s.list === 'point') state.a.points.splice(s.i, 1);
  if (s.list === 'key') state.b.keys.splice(s.i, 1);
  if (s.list === 'to') state.c.moves.splice(s.i, 1);
  if (s.list === 'via') state.c.moves[s.i].via = null;
  state.sel = null;
}

function cycle(d: number) {
  const ids = Object.keys(VARIANTS) as Variant[];
  state.variant = ids[(ids.indexOf(state.variant) + d + ids.length) % ids.length];
  state.sel = null;
  history.replaceState(null, '', `?variant=${state.variant}`);
  rebuild();
}
$('prev').onclick = () => cycle(-1);
$('next').onclick = () => cycle(1);
addEventListener('keydown', (e) => {
  if (/INPUT|SELECT|TEXTAREA/.test((e.target as HTMLElement).tagName)) return;
  if (e.key === 'ArrowLeft') cycle(-1);
  else if (e.key === 'ArrowRight') cycle(1);
  else if (e.key === 'Delete') { removeSelected(); rebuild(); }
  else if (e.key === ' ') { e.preventDefault(); state.playing = !state.playing; rebuild(); }
});

const drag = (onMove: (e: PointerEvent) => void) => {
  const up = () => { removeEventListener('pointermove', onMove); removeEventListener('pointerup', up); };
  addEventListener('pointermove', onMove);
  addEventListener('pointerup', up);
};
const frameAt = (e: PointerEvent) => { const r = track.getBoundingClientRect(); return Math.round(Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * TOTAL); };
let lastEdge = 0;
track.addEventListener('pointerdown', (e) => {
  const t = e.target as HTMLElement;
  const edge = t.dataset.edge, block = t.dataset.block, key = t.dataset.key;
  const target = (i: number) => (state.variant === 'A' ? state.a : [...state.c.moves].sort((p, q) => p.t0 - q.t0)[i]);
  if (edge !== undefined) {
    const m = target(Number(edge));
    if (performance.now() - lastEdge < 350) { m.end = null; rebuild(); return; }
    lastEdge = performance.now();
    drag((q) => { m.end = Math.max(walker.moves[Number(edge)].t0 + 6, frameAt(q)); rebuild(); });
  } else if (block !== undefined) {
    const m = target(Number(block)), at = frameAt(e), t0 = walker.moves[Number(block)].t0, end = m.end;
    drag((q) => { const d = frameAt(q) - at; m.t0 = Math.max(0, t0 + d); if (end !== null) m.end = end + d; rebuild(); });
  } else if (key !== undefined) {
    const k = state.b.keys[Number(key)];
    state.sel = { list: 'key', i: Number(key) };
    setFrame(k.frame);
    rebuild();
    drag((q) => {
      const f = frameAt(q);
      if (state.b.keys.some((o) => o !== k && Math.abs(o.frame - f) < 3)) return;
      k.frame = f;
      state.b.keys.sort((a, b) => a.frame - b.frame);
      state.sel = { list: 'key', i: state.b.keys.indexOf(k) };
      setFrame(f);
      rebuild();
    });
  } else {
    setFrame(frameAt(e));
    drag((q) => setFrame(frameAt(q)));
  }
});

const ray = new Raycaster();
const ground = new Plane(new Vector3(0, 1, 0), 0);
const aim = (e: PointerEvent) => {
  const r = view.getBoundingClientRect();
  ray.setFromCamera(new Vector2(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2), camera);
  const p = ray.ray.intersectPlane(ground, new Vector3());
  return p && Math.hypot(p.x, p.z) < 7 ? p : null;
};
let down: { x: number; y: number } | null = null;
view.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  aim(e);
  ray.params.Line.threshold = 0;
  const near = handles
    .map((h) => ({ h, d: ray.ray.distanceToPoint(h.mesh.position) }))
    .filter((o) => o.d < 0.14).sort((p, q) => p.d - q.d)[0];
  if (!near) { down = { x: e.clientX, y: e.clientY }; return; }
  e.stopImmediatePropagation();
  const { list, i } = near.h.sel;
  state.sel = { list, i };
  // 「停在原地」的前後兩個關鍵影格要一起動
  const twins = list === 'key' ? state.b.keys.filter((k) => k.p.distanceTo(state.b.keys[i].p) < 0.05) : [];
  rebuild();
  drag((q) => {
    const p = aim(q);
    if (!p) return;
    if (list === 'station') state.station = p;
    if (list === 'point') state.a.points[i] = p;
    if (list === 'key') for (const k of twins) k.p = p.clone();
    if (list === 'to') state.c.moves[i].to = p;
    if (list === 'via') state.c.moves[i].via = p;
    rebuild();
  });
}, { capture: true });
view.addEventListener('pointerup', (e) => {
  if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4) { down = null; return; }
  down = null;
  const p = aim(e);
  if (!p) return;
  if (state.variant === 'A') state.a.points.push(p);
  if (state.variant === 'B') putKey(p);
  if (state.variant === 'C') {
    const m = { t0: Math.round(state.frame), to: p, via: null, end: null };
    state.c.moves.push(m);
    state.c.moves.sort((a, b) => a.t0 - b.t0);
    const i = state.c.moves.indexOf(m);
    state.sel = { list: 'to', i };
    rebuild();
    if (i === state.c.moves.length - 1) setFrame(Math.ceil(walker.moves[walker.moves.length - 1].t1)); // 播放頭停在抵達處，方便接著點
  }
  rebuild();
});

const size = () => {
  renderer.setPixelRatio(Math.min(2, devicePixelRatio));
  renderer.setSize(view.clientWidth, view.clientHeight);
  camera.aspect = view.clientWidth / view.clientHeight;
  camera.updateProjectionMatrix();
};
new ResizeObserver(size).observe(view);

let last = performance.now();
const lastPos = new Vector3();
function tick() {
  const now = performance.now();
  const end = Math.min(TOTAL - 1, Math.max(96, ...walker.moves.map((m) => m.t1 + 30)));
  if (state.playing) setFrame(state.frame >= end ? 0 : state.frame + ((now - last) / 1000) * FPS);
  last = now;
  const st = poseWalker(walker, state.frame, plans);
  const pos = actor.object.position;
  if (state.followCam) {
    const d = pos.clone().sub(lastPos);
    camera.position.add(d);
    orbit.target.add(d);
  }
  lastPos.copy(pos);
  orbit.update();
  $('head').style.left = `${(state.frame / TOTAL) * 100}%`;
  $('time').textContent = `${(state.frame / FPS).toFixed(1)} 秒`;
  $('live').innerHTML = `${st.moving >= 0 ? `移動中：第 ${st.moving + 1} 段` : '站立'}<br>速度 ${st.speed.toFixed(2)} m/s${gait ? `<br>步幅調整 ${(st.strideScale * 100).toFixed(0)}%<br>著地：左 ${st.planted.l ? '●' : '○'}　右 ${st.planted.r ? '●' : '○'}` : ''}`;
  renderer.render(scene, camera);
}

await renderer.init();
actor = new MannequinActor('female', await loadBody('female'));
actor.update(makeMannequin([], { roleColor: '#d8d8d8' }));
scene.add(actor.object);
idle = await loadLibraryMotion('idle-a');
await setMotion(state.motion);
size();
renderer.setAnimationLoop(tick);
Object.assign(window, {
  proto: { camera, orbit, pos: () => actor.object.position, state, rebuild, setMotion, setFrame, info: () => ({ slips, moves: walker.moves.map((m) => [m.t0, m.t1, m.length, m.minRadius]), stride: gait?.stride, period: gait?.period, stance: gait?.stance, natural: natural() }) },
});
