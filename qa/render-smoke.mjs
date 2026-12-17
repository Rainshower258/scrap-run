// 无头 Canvas 绘制冒烟：验证峡湾静态地形、图集山体/松树、湖面渐变、菜单取景与动态水纹开关。
// 只记录绘制调用，不评估像素；真正画面由主线程无头浏览器复核。
import assert from 'node:assert/strict';
import { createRenderer } from '../render.mjs';
import { createWorld, observe } from '../engine.mjs';

const SPRITES = {
  truck: { x: 48, y: 160, w: 546, h: 343 },
  scrap: { x: 733, y: 153, w: 417, h: 355 },
  light: { x: 122, y: 777, w: 383, h: 337 },
  heavy: { x: 706, y: 768, w: 468, h: 353 },
};
const LAND = {
  mountain: { x: 54, y: 62, w: 535, h: 525 },
  pine: { x: 709, y: 99, w: 447, h: 449 },
  cliff: { x: 71, y: 703, w: 501, h: 494 },
  snowpine: { x: 694, y: 706, w: 484, h: 475 },
};

const calls = [];
function makeCtx(canvas) {
  const target = { canvas };
  const noop = () => {};
  return new Proxy(target, {
    get(t, prop) {
      if (prop === 'canvas') return t.canvas;
      if (prop === 'createLinearGradient') {
        return (...args) => {
          calls.push({ fn: 'createLinearGradient', args });
          return { addColorStop: noop };
        };
      }
      if (prop === 'createPattern') return () => ({ addColorStop: noop });
      if (prop === 'measureText') return () => ({ width: 12 });
      if (prop in t) return t[prop];
      return (...args) => {
        calls.push({ fn: prop, args });
      };
    },
    set(t, prop, v) {
      t[prop] = v;
      return true;
    },
  });
}
function makeCanvas() {
  const c = { width: 1280, height: 800, style: {}, getContext: null };
  c.getContext = () => makeCtx(c);
  return c;
}
globalThis.document = { createElement: () => makeCanvas() };

const atlas = { __atlas: true };
const landscape = { __landscape: true };
const canvas = makeCanvas();
const r = createRenderer(canvas, atlas, SPRITES, landscape, LAND);
r.resize(1440, 900, 1);

const world = createWorld({ mode: 'practice', loadout: 'tool', mapId: 'fjord', layoutId: 0, seed: 20261116 });
const obs = observe(world);

// 1. 菜单取景：固定中心与缩放，不跟车
r.setView(1820, 960, 0.6);
assert.deepEqual(r.getView(), { x: 1820, y: 960, zoom: 0.6 });
r.update(world, obs, 0);
calls.length = 0;
r.draw(world, obs);

const transforms = calls.filter((c) => c.fn === 'setTransform');
const worldTf = transforms.find(
  (t) => Math.abs(t.args[0] - 0.6) < 1e-6 && Math.abs(t.args[3] - 0.6) < 1e-6
);
assert.ok(worldTf, '菜单缩放应使用 0.6，实际 ' + transforms.map((t) => t.args[0]).join(','));
assert.ok(Math.abs(worldTf.args[4] - (720 - 1820 * 0.6)) < 0.5, '菜单中心 x 未按取景偏移 ' + worldTf.args[4]);
assert.ok(Math.abs(worldTf.args[5] - (450 - 960 * 0.6)) < 0.5, '菜单中心 y 未按取景偏移 ' + worldTf.args[5]);

// 2. 自然图集真实参与世界绘制：山体/峭壁 + 20 棵动态松树
const drawImages = calls.filter((c) => c.fn === 'drawImage' && c.args[0] === landscape);
const byRect = new Map();
for (const d of drawImages) {
  const rect = d.args.slice(1, 5).join(',');
  byRect.set(rect, (byRect.get(rect) || 0) + 1);
}
for (const kind of ['mountain', 'cliff', 'pine', 'snowpine']) {
  const s = LAND[kind];
  const n = byRect.get([s.x, s.y, s.w, s.h].join(',')) || 0;
  assert.ok(n > 0, `图集 ${kind} 未用于绘制`);
}
const pineCount = byRect.get([LAND.pine.x, LAND.pine.y, LAND.pine.w, LAND.pine.h].join(',')) || 0;
const snowPineCount = byRect.get([LAND.snowpine.x, LAND.snowpine.y, LAND.snowpine.w, LAND.snowpine.h].join(',')) || 0;
assert.ok(pineCount + snowPineCount >= 20, `动态树绘制不足 ${pineCount}+${snowPineCount}`);
assert.ok(calls.some((c) => c.fn === 'createLinearGradient'), '湖面应使用渐变填充');

// 3. 动态水纹：正常模式逐帧出现，减少动态后消失；静态缓存不重复重绘
const RIPPLE_SPOTS = [[930, 1620], [1180, 1730], [1430, 1650], [1660, 1740], [1600, 1990], [2800, 470], [2880, 620], [2840, 800]];
function rippleCount() {
  return calls.filter(
    (c) => c.fn === 'ellipse' && RIPPLE_SPOTS.some(([x, y]) => Math.abs(c.args[0] - x) < 1e-6 && Math.abs(c.args[1] - y) < 1e-6)
  ).length;
}
r.setView(null);
r.setReduced(false);
r.update(world, obs, 0);
r.draw(world, obs);
r.update(world, obs, 0.016);
calls.length = 0;
r.draw(world, obs);
const rippleEllipses = rippleCount();
assert.ok(rippleEllipses > 0, '正常模式应有水面波纹');
r.setReduced(true);
r.update(world, obs, 0.016);
calls.length = 0;
r.draw(world, obs);
assert.equal(rippleCount(), 0, '减少动态时不应绘制波纹');

// 4. 旧三图不受影响：无峡湾图集依赖也能照常绘制
const yard = createWorld({ mode: 'practice', loadout: 'tool', mapId: 'yard', layoutId: 0, seed: 5 });
r.reset(yard);
r.setReduced(false);
r.update(yard, observe(yard), 0);
calls.length = 0;
r.draw(yard, observe(yard));
assert.ok(calls.some((c) => c.fn === 'drawImage' && c.args[0] === atlas), '旧图应继续使用车货图集');

// 5. 旧三参数 createRenderer 仍可用；缺自然图集时峡湾降级为程序绘制且不抛错
const rOld = createRenderer(makeCanvas(), atlas, SPRITES);
rOld.resize(1280, 800, 1);
rOld.update(yard, observe(yard), 0);
calls.length = 0;
rOld.draw(yard, observe(yard));
assert.ok(calls.some((c) => c.fn === 'drawImage' && c.args[0] === atlas), '三参数渲染器应使用车货图集');
const rNoLand = createRenderer(makeCanvas(), atlas, SPRITES);
rNoLand.resize(1280, 800, 1);
rNoLand.update(world, obs, 0);
rNoLand.draw(world, obs);

console.log('RENDER SMOKE OK');
console.log(`  图集调用：mountain ${byRect.get([LAND.mountain.x, LAND.mountain.y, LAND.mountain.w, LAND.mountain.h].join(',')) || 0}，` +
  `cliff ${byRect.get([LAND.cliff.x, LAND.cliff.y, LAND.cliff.w, LAND.cliff.h].join(',')) || 0}，` +
  `pine ${pineCount}，snowpine ${snowPineCount}`);
console.log(`  正常模式动态椭圆 ${rippleEllipses}，减少动态 0`);
