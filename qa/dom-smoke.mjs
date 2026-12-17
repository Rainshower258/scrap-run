// 临时无头 DOM/canvas 冒烟：只验证 UI 初始化与游戏流程不抛错（非像素验收）
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(join(root, 'dist/index.html'), 'utf8');
const m = html.match(/<script type="module">([\s\S]*?)<\/script>/);
if (!m) throw new Error('bundle not found');
const bundle = m[1];

const noop = () => {};
const ctxHandler = {
  get(t, prop) {
    if (prop === 'canvas') return t.canvas;
    if (prop === 'measureText') return () => ({ width: 12 });
    if (prop === 'createLinearGradient' || prop === 'createPattern') return () => ({ addColorStop: noop });
    if (prop in t) return t[prop];
    return noop;
  },
  set(t, prop, v) {
    t[prop] = v;
    return true;
  },
};

function makeCanvas() {
  const c = {
    width: 1280,
    height: 800,
    style: {},
    dataset: {},
    classList: { add: noop, remove: noop, toggle: noop, contains: () => false },
  };
  const ctx = new Proxy({ canvas: c }, ctxHandler);
  c.getContext = () => ctx;
  return c;
}

function makeEl(id = '') {
  const el = {
    id,
    tagName: 'DIV',
    dataset: {},
    style: {},
    className: '',
    textContent: '',
    innerHTML: '',
    disabled: false,
    checked: false,
    children: [],
    classList: {
      add: noop,
      remove: noop,
      toggle: noop,
      contains: () => false,
    },
    addEventListener: noop,
    removeEventListener: noop,
    appendChild(child) {
      this.children.push(child);
      return child;
    },
    remove: noop,
    click: noop,
    querySelector: () => makeEl(),
    querySelectorAll: () => [],
  };
  return el;
}

const elements = new Map();
const ids = [
  'game', 'hud', 'modePill', 'modeSub', 'mapLine', 'statSpeed', 'statLoad', 'statBankLabel', 'statBank',
  'statSub', 'slots', 'warning', 'toast', 'startOverlay', 'cardPractice', 'cardEscape',
  'mapChips', 'mapHint', 'loadoutBlock', 'loadoutChips', 'startBtn', 'reduceBtn', 'pauseOverlay', 'pauseSub',
  'pauseMap', 'pauseStats', 'pauseLoadoutBlock', 'pauseChips', 'resumeBtn', 'pauseRestartBtn',
  'pauseRandomBtn', 'pauseExportBtn', 'pauseMenuBtn', 'reduceCheck', 'endOverlay', 'endTitle', 'endBadge',
  'endBanked', 'endFee', 'endNet', 'endStats', 'endMap', 'endDetail', 'againBtn', 'endRandomBtn',
  'endExportBtn', 'endMenuBtn',
];
for (const id of ids) elements.set(id, id === 'game' ? makeCanvas() : makeEl(id));

const document = {
  readyState: 'complete',
  hidden: false,
  body: { classList: { add: noop, remove: noop, toggle: noop }, appendChild: noop },
  getElementById: (id) => elements.get(id) || makeEl(id),
  createElement: (tag) => (tag === 'canvas' ? makeCanvas() : makeEl()),
  querySelector: () => makeEl(),
  querySelectorAll: () => [],
  addEventListener: noop,
  removeEventListener: noop,
  documentElement: makeEl(),
};

let rafId = 1;
const rafQueue = new Map();
function requestAnimationFrame(cb) {
  const id = rafId++;
  const t = setTimeout(() => {
    rafQueue.delete(id);
    try {
      cb(performance.now());
    } catch (e) {
      console.error('RAF ERROR', e);
      process.exitCode = 1;
    }
  }, 16);
  rafQueue.set(id, t);
  return id;
}
function cancelAnimationFrame(id) {
  const t = rafQueue.get(id);
  if (t) clearTimeout(t);
  rafQueue.delete(id);
}

const ls = new Map();
ls.set('scrapRun.best.v1', JSON.stringify({ escape: { net: 123, time: 45 }, practice: { tool: 2.22 } }));
const localStorage = {
  getItem: (k) => (ls.has(k) ? ls.get(k) : null),
  setItem: (k, v) => ls.set(k, String(v)),
  removeItem: (k) => ls.delete(k),
};

class FakeImage {
  constructor() {
    this.width = 1254;
    this.height = 1254;
  }
  set src(v) {
    this._src = v;
    setTimeout(() => this.onload && this.onload(), 0);
  }
  get src() {
    return this._src;
  }
}

const windowObj = {
  innerWidth: 1440,
  innerHeight: 900,
  devicePixelRatio: 2,
  location: { search: '?qa=1' },
  addEventListener: noop,
  removeEventListener: noop,
  __SCRAP_ATLAS__: 'data:image/png;base64,AA==',
};

const sandbox = {
  window: windowObj,
  document,
  localStorage,
  Image: FakeImage,
  requestAnimationFrame,
  cancelAnimationFrame,
  performance: { now: () => Date.now() },
  Blob: class Blob {
    constructor(parts) {
      this.parts = parts;
    }
  },
  URLSearchParams,
  URL: { createObjectURL: () => 'blob:fake', revokeObjectURL: noop },
  setTimeout,
  clearTimeout,
  console,
  Math,
  JSON,
  Date,
  Number,
  Object,
  Array,
  Set,
  Map,
  Error,
  isFinite,
  Infinity,
  NaN,
  undefined,
};
sandbox.globalThis = sandbox;
sandbox.window.window = sandbox.window;
for (const k of ['innerWidth', 'innerHeight', 'devicePixelRatio']) {
  Object.defineProperty(windowObj, k, { value: windowObj[k], writable: true });
}

vm.createContext(sandbox);
vm.runInContext(bundle, sandbox, { filename: 'dist-bundle.mjs' });

await new Promise((r) => setTimeout(r, 30));

const qa = windowObj.gameQA;
if (!qa) throw new Error('gameQA 未安装');
console.log('boot OK, state =', qa.state);
if (!qa.landscapeLoaded) throw new Error('自然图集未加载');
const spriteKeys = qa.landscapeSprites;
console.log('landscape sprites:', spriteKeys.join(','));
if (!['mountain', 'pine', 'cliff', 'snowpine'].every((k) => spriteKeys.includes(k))) throw new Error('自然图集矩形不完整');
if (qa.mapChoice !== 'fjord' || qa.menuPreviewMap !== 'fjord') throw new Error('菜单默认未使用雪山峡湾');
if (qa.setMapChoice('fjord') !== 'fjord' || qa.menuPreviewMap !== 'fjord') throw new Error('无法手动切换到雪山峡湾');
qa.setMapChoice('random');

qa.start({ mode: 'practice', loadout: 'tool', mapId: 'yard', seed: 101, layoutId: 0 });
await new Promise((r) => setTimeout(r, 60));
let o = qa.observe();
console.log('practice started:', o.mode, o.loadout, o.mapId, o.layoutId, 'cargo', o.cargo.length, 'slots', o.slots.filter(Boolean).length);
if (o.mapId !== 'yard' || o.layoutId !== 0) throw new Error('显式地图/布局未生效');
if (!o.props.length) throw new Error('场景实体未进入 observe');
if (!elements.get('mapLine').textContent.includes('回收场')) throw new Error('HUD 未显示实际地图');

const before = o.truck.x;
o = qa.advance(3, { throttle: 1, brake: 0, steer: 0 });
console.log('advance 3s: x', o.truck.x.toFixed(0), 'speed', o.truck.speed.toFixed(0), 'accelTime', o.accelTime);
if (!(o.truck.x > before + 100)) throw new Error('advance 未推进');

const rel = qa.release(0);
console.log('release0', JSON.stringify(rel));
if (!rel.ok) throw new Error('release failed');
qa.advance(1, { throttle: 0, brake: 1, steer: 0 });
const at = qa.attach();
console.log('attach', JSON.stringify(at));
if (!at.ok) throw new Error('释放减速后应能重新接挂');

qa.restart({ mode: 'escape' });
o = qa.observe();
console.log('escape restart:', o.mode, o.loadout, 'cargo', o.cargo.length, 'crusher', o.crusherActive);
qa.advance(12, { throttle: 1, brake: 0, steer: 0 });
o = qa.observe();
console.log('escape 12s: t', o.time.toFixed(1), 'crusherX', o.crusherX.toFixed(0), 'status', o.status, 'x', o.truck.x.toFixed(0));

// 直接驱动到回收区，验证结算 UI 路径
const w = windowObj.__scrapWorld();
w.truck.x = 3300;
w.truck.y = 1200;
w.truck.vx = 0;
w.truck.vy = 0;
qa.advance(0.1, { throttle: 0, brake: 0, steer: 0 });
o = qa.observe();
console.log('end status:', o.status, 'net', o.net, 'ui state', qa.state);
if (o.status !== 'escaped') throw new Error('escaped 未触发');

qa.start({ mode: 'practice', loadout: 'heavy' });
qa.advance(2, { throttle: 1, brake: 0, steer: 0.3 });
console.log('second start OK, state =', qa.state, 'map =', qa.mapId, 'layout =', qa.layoutId);

// 显式地图/种子可复现；随机换局必须换掉当前地图+布局组合
qa.restart({ mapId: 'loop', seed: 2024 });
const a = qa.observe();
qa.restart({ mapId: 'loop', seed: 2024 });
const b = qa.observe();
console.log('repro loop:', a.layoutId, b.layoutId, 'props', a.props.length);
if (a.mapId !== 'loop' || a.layoutId !== b.layoutId) throw new Error('同图同种子布局不一致');
if (!a.props.length) throw new Error('场景实体缺失');
const beforeRandom = { mapId: qa.mapId, layoutId: qa.layoutId };
const r = qa.randomize({ paused: true });
console.log('randomize:', JSON.stringify(r), 'state =', qa.state);
if (r.mapId === beforeRandom.mapId && r.layoutId === beforeRandom.layoutId) {
  throw new Error('随机换局未避开刚玩过的布局');
}
qa.restart();
if (qa.mapId !== r.mapId || qa.layoutId !== r.layoutId || qa.seed !== r.seed) {
  throw new Error('同局重试未保留地图/布局/种子');
}

// 四图随机池：多次换局应能抽到雪山峡湾
let sawFjord = false;
for (let i = 0; i < 80 && !sawFjord; i++) {
  sawFjord = qa.randomize({ paused: true }).mapId === 'fjord';
}
if (!sawFjord) throw new Error('随机池未覆盖雪山峡湾');
console.log('random pool includes fjord');

// 结算最佳成绩：按地图+布局分键，旧 v1 记录只迁到 yard:0
function bankEscape(mapId, seed, layoutId) {
  qa.start({ mode: 'escape', mapId, seed, layoutId });
  const w = windowObj.__scrapWorld();
  const cg = w.cargo.find((c) => c.type === 'heavy' && !c.banked && !c.crushed);
  cg.x = 3300;
  cg.y = 1200;
  w.truck.x = 3300;
  w.truck.y = 1200;
  w.truck.vx = 0;
  w.truck.vy = 0;
  const out = qa.advance(0.1, { throttle: 0, brake: 0, steer: 0 });
  if (out.status !== 'escaped') throw new Error(mapId + ' 结算未触发 escaped');
  return out;
}
const yardEnd = bankEscape('yard', 777, 0);
if (!elements.get('endMap').textContent.includes('回收场')) throw new Error('结算未显示实际地图');
bankEscape('loop', 888, 1);
const saved = JSON.parse(ls.get('scrapRun.best.v2'));
console.log('best keys:', Object.keys(saved.escape).join(','), '| practice', Object.keys(saved.practice).join(','));
if (!saved.escape['yard:0'] || !saved.escape['loop:1']) throw new Error('最佳成绩未按地图+布局分键');
const leaked = Object.entries(saved.escape).filter(([k, v]) => k !== 'yard:0' && v.net === 123);
if (leaked.length) throw new Error('旧全局最佳被复制到其它地图: ' + leaked.map(([k]) => k).join(','));
if (saved.practice['yard:0:tool'] !== 2.22) throw new Error('旧练习记录迁移错误');
if (!(yardEnd.banked > 0)) throw new Error('结算入库应为正');

console.log('DOM SMOKE OK');
process.exit(process.exitCode || 0);
