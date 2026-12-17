// 雪山峡湾回归：地形几何、v0.4涉水、岩壁/松树阻挡、支路满载与撤离。
// Node 内置模块，无依赖。真实引擎输入，不做传送式“伪造通行”。
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  VERSION,
  CFG,
  TYPES,
  LOADOUTS,
  MAPS,
  MAP_IDS,
  createWorld,
  step,
  observe,
  restart,
  exportReplay,
  validateLayout,
  layoutForSeed,
  attachNearest,
  _internals,
} from './engine.mjs';

const ROOT = dirname(fileURLToPath(import.meta.url));
const DT = 1 / 120;
let pass = 0;
let fail = 0;
const failures = [];

function test(name, fn) {
  try {
    fn();
    pass++;
    console.log(`PASS  ${name}`);
  } catch (err) {
    fail++;
    failures.push({ name, err });
    console.log(`FAIL  ${name}\n      ${err && err.message ? err.message.split('\n')[0] : err}`);
  }
}

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
function normAngle(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}
const speedOf = (b) => Math.hypot(b.vx, b.vy);

function drive(w, seconds, input) {
  const n = Math.round(seconds * 120);
  for (let i = 0; i < n; i++) {
    if (w.status !== 'running') break;
    step(w, input, DT);
  }
}

function clearLoose(w) {
  for (const c of w.cargo) if (c.slot === null) c.banked = true;
}

const waterWalls = (w) => w.walls.filter((x) => x.kind === 'water' && !x.broken);
const rockWalls = (w) => w.walls.filter((x) => x.kind === 'rock' && !x.broken);

function outsideAll(x, y, walls) {
  return walls.every((w) => !_internals.pointInPolygon(x, y, w.points));
}

/* ---------------- 1. 元数据与资产 ---------------- */

test('雪山峡湾元数据：名称/入口/三布局/地景/道路/取货支路', () => {
  assert.equal(VERSION, '0.6.0');
  assert.ok(MAP_IDS.includes('fjord'));
  assert.equal(MAPS.fjord.id, 'fjord');
  assert.equal(MAPS.fjord.name, '雪山峡湾');
  assert.equal(MAPS.fjord.layouts.length, 3);
  assert.equal(MAPS.fjord.order, 3);
  assert.ok(MAPS.fjord.scenery.mountains.length >= 4, '应有多座雪山/峭壁');
  assert.ok(MAPS.fjord.scenery.forest.length >= 30, '远景森林应有足够树木');
  assert.equal(MAPS.fjord.scenery.labels.length, 3);
  assert.ok(MAPS.fjord.roads.length >= 2, '应有湖岸主路与北侧支路');
  assert.equal(MAPS.fjord.corridors.length, 2);
  const branchPts = MAPS.fjord.corridors[1].pts;
  assert.ok(branchPts.length >= 12, '取货支路应有可审查的点列');
  assert.ok(branchPts.some(([x, y]) => y < 800 && x > 900 && x < 1800), '支路应经过北侧山脚');
  const layoutIds = new Set();
  for (let seed = 0; seed < 60; seed++) layoutIds.add(layoutForSeed('fjord', seed));
  assert.deepEqual([...layoutIds].sort(), [0, 1, 2], 'fjord seed 应覆盖三布局');
});

test('自然图集资产：PNG 真实存在，四张矩形落在图集内', () => {
  const png = readFileSync(join(ROOT, 'assets/landscape.png'));
  assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10], 'landscape.png 应为有效 PNG');
  const meta = JSON.parse(readFileSync(join(ROOT, 'assets/landscape.json'), 'utf8'));
  assert.equal(meta.width, 1254);
  assert.equal(meta.height, 1254);
  for (const k of ['mountain', 'pine', 'cliff', 'snowpine']) {
    const r = meta.sprites[k];
    assert.ok(r, '缺少图集矩形 ' + k);
    assert.ok(r.x >= 0 && r.y >= 0 && r.w > 0 && r.h > 0, k + ' 矩形非法');
    assert.ok(r.x + r.w <= meta.width && r.y + r.h <= meta.height, k + ' 超出图集');
  }
});

test('三布局均固定 20 棵实体松树/雪松，且与湖泊/峡湾分开', () => {
  for (let layoutId = 0; layoutId < 3; layoutId++) {
    const w = createWorld({ mode: 'practice', loadout: 'empty', mapId: 'fjord', layoutId, seed: 31 });
    const trees = w.props.filter((p) => p.kind === 'pine' || p.kind === 'snowpine');
    assert.equal(trees.length, 20, '布局' + layoutId + ' 应有 20 棵可达松树');
    assert.ok(trees.every((p) => p.static && p.mass === Infinity));
    for (const t of trees) {
      for (const water of waterWalls(w)) {
        assert.equal(_internals.circleRect(t.x, t.y, t.radius, water), null, `${t.kind} 应在岸上而不是水里`);
      }
    }
  }
});

/* ---------------- 2. 多边形碰撞 ---------------- */

test('多边形水域：包围盒空心处不阻挡，真实岸线外法线正确', () => {
  const w = createWorld({ mode: 'practice', loadout: 'empty', mapId: 'fjord', layoutId: 0, seed: 41 });
  const lake = waterWalls(w)[0];
  // 湖包围盒西北角 (700,1440) 附近多为空心草地：只按包围盒会误挡
  assert.equal(_internals.circleRect(730, 1460, 20, lake), null, '包围盒内但多边形外不应碰撞');
  // 西岸 (700,1700) 左侧的圆应被向 -x 推出
  const hit = _internals.circleRect(688, 1700, 20, lake);
  assert.ok(hit, '贴近西岸应产生接触');
  assert.ok(hit.nx < -0.75, '西岸外法线应朝 -x，实际 ' + hit.nx.toFixed(2));
  assert.ok(hit.depth > 0 && hit.depth <= 20 + 1, '穿透深度应受半径约束 ' + hit.depth.toFixed(2));
  const pushed = { x: 688 + hit.nx * hit.depth, y: 1700 + hit.ny * hit.depth };
  assert.equal(_internals.pointInPolygon(pushed.x, pushed.y, lake.points), false, '推出后应在水面外');
});

test('凹多边形岩壁：外部接触与内部穿透都能正确推出', () => {
  const w = createWorld({ mode: 'practice', loadout: 'empty', mapId: 'fjord', layoutId: 0, seed: 42 });
  const rock = rockWalls(w)[0];
  // 岩壁内部深处
  const inside = _internals.circleRect(700, 300, 23, rock);
  assert.ok(inside && inside.depth >= 23, '圆心在岩体内应得到推出解');
  const p1 = { x: 700 + inside.nx * inside.depth, y: 300 + inside.ny * inside.depth };
  assert.equal(_internals.pointInPolygon(p1.x, p1.y, rock.points), false, '内部圆心应被推到多边形外');
  // 岩壁南侧凹口附近的外部接触，法线应朝向车侧（+y 方向分量）
  const probe = { x: 1090, y: 560 };
  assert.equal(_internals.pointInPolygon(probe.x, probe.y, rock.points), false, '探针应位于岩壁外');
  const ext = _internals.circleRect(probe.x, probe.y, 80, rock);
  assert.ok(ext, '岩壁外 80 半径内应有接触');
  assert.ok(ext.ny > 0.3, '南侧接触法线应含 +y 分量，实际 ' + ext.ny.toFixed(2));
});

test('地形相交检测使用真实多边形，空心包围盒不误判', () => {
  const w = createWorld({ mode: 'practice', loadout: 'empty', mapId: 'fjord', layoutId: 0, seed: 43 });
  const lake = waterWalls(w)[0];
  // 湖包围盒内部、多边形外的两点之间视线应通畅（西北角草地）
  assert.equal(_internals.segRect(750, 1450, 900, 1430, lake), false, '空心包围盒不应挡住视线');
  assert.equal(_internals.segRect(760, 1700, 1200, 1750, lake), true, '几何上应检测到水面相交');
});

test('卡车可驶入湖面并显著减速，无数值恢复', () => {
  const w = createWorld({ mode: 'practice', loadout: 'empty', mapId: 'fjord', layoutId: 0, seed: 44 });
  clearLoose(w);
  w.props = [];
  Object.assign(w.truck, { x: 560, y: 1700, angle: 0, vx: 0, vy: 0 });
  drive(w, 5, { throttle: 1, brake: 0, steer: 0 });
  const lake = waterWalls(w)[0];
  assert.equal(_internals.pointInPolygon(w.truck.x, w.truck.y, lake.points), true);
  assert.equal(w.truck.waterFraction, 1);
  assert.ok(speedOf(w.truck) > CFG.vmax * 0.75 && speedOf(w.truck) < CFG.vmax * 0.82);
  assert.equal(w.numericFixes, 0);
});

test('货物能入水，湖心车货不会被瞬移到岸外', () => {
  const w = createWorld({ mode: 'practice', loadout: 'empty', mapId: 'fjord', layoutId: 0, seed: 45 });
  const cg = w.cargo[0];
  w.cargo = [cg];
  w.props = [];
  Object.assign(w.truck, { x: 2000, y: 1200, vx: 0, vy: 0 });
  Object.assign(cg, { x: 560, y: 1700, vx: 260, vy: 0 });
  drive(w, 2, { throttle: 0, brake: 0, steer: 0 });
  assert.equal(_internals.pointInPolygon(cg.x, cg.y, waterWalls(w)[0].points), true);
  assert.equal(cg.wet, true);
  assert.equal(cg.health, 100);

  const w2 = createWorld({ mode: 'practice', loadout: 'empty', mapId: 'fjord', layoutId: 0, seed: 46 });
  const loose = w2.cargo[0];
  w2.cargo = [loose];
  Object.assign(w2.truck, { x: 1300, y: 1780, vx: 0, vy: 0 });
  Object.assign(loose, { x: 1100, y: 1800, vx: 0, vy: 0 });
  drive(w2, 6, { throttle: 0, brake: 0, steer: 0 });
  assert.equal(w2.truck.x, 1300);
  assert.equal(loose.x, 1100);
  assert.equal(loose.wet, true);
  assert.equal(w2.numericFixes, 0);
});

test('松树是真实障碍：挡车、挡货，且不参与计价', () => {
  const w = createWorld({ mode: 'practice', loadout: 'empty', mapId: 'fjord', layoutId: 0, seed: 47 });
  clearLoose(w);
  const tree = w.props.find((p) => p.kind === 'snowpine' && p.x === 1080 && p.y === 900);
  assert.ok(tree, '应存在北侧草地的雪松');
  w.truck.x = tree.x;
  w.truck.y = tree.y + 220;
  w.truck.angle = -Math.PI / 2;
  w.truck.vx = 0;
  w.truck.vy = 0;
  drive(w, 4, { throttle: 1, brake: 0, steer: 0 });
  const minCenterY = tree.y + tree.radius + 22 + 23;
  assert.ok(w.truck.y > minCenterY - 4, `卡车应被雪松挡住 y=${w.truck.y.toFixed(1)} limit=${minCenterY.toFixed(1)}`);
  assert.ok(speedOf(w.truck) < 40, '撞树后应减速');

  const w2 = createWorld({ mode: 'practice', loadout: 'empty', mapId: 'fjord', layoutId: 0, seed: 48 });
  clearLoose(w2);
  const tree2 = w2.props.find((p) => p.kind === 'snowpine' && p.x === 1080 && p.y === 900);
  const cg = w2.cargo[0];
  cg.x = tree2.x;
  cg.y = tree2.y + 200;
  cg.vx = 0;
  cg.vy = -260;
  let minY = cg.y;
  for (let i = 0; i < 240; i++) {
    step(w2, { throttle: 0, brake: 0, steer: 0 }, DT);
    minY = Math.min(minY, cg.y);
  }
  assert.ok(minY > tree2.y + tree2.radius + TYPES[cg.type].radius - 3, `货物不应穿过雪松 minY=${minY.toFixed(1)}`);
  assert.equal('value' in observe(w2).props[0], false, '树木不应有货值字段');
});

/* ---------------- 3. 布局与真实路线 ---------------- */

test('峡湾 3 布局 × 练习六载重/撤离：货物不落水、不嵌树、无回退', () => {
  for (let layoutId = 0; layoutId < 3; layoutId++) {
    for (const loadout of Object.keys(LOADOUTS)) {
      const w = createWorld({ mode: 'practice', loadout, mapId: 'fjord', layoutId, seed: 500 + layoutId });
      assert.equal(w.layoutFallback, false);
      assert.ok(w.validation.ok, w.validation.errors.join('; '));
      const trees = w.props.filter((p) => p.kind === 'pine' || p.kind === 'snowpine');
      for (const c of w.cargo) {
        const r = TYPES[c.type].radius;
        for (const water of waterWalls(w)) {
          assert.equal(_internals.circleRect(c.x, c.y, r, water), null, `${c.type} 初始不应入水`);
        }
        for (const t of trees) {
          assert.ok(Math.hypot(c.x - t.x, c.y - t.y) >= r + t.radius, `${c.type} 初始不应嵌树`);
        }
      }
    }
    const e = createWorld({ mode: 'escape', loadout: 'empty', mapId: 'fjord', layoutId, seed: 600 + layoutId });
    assert.equal(e.layoutFallback, false);
    assert.ok(e.validation.ok, e.validation.errors.join('; '));
    const trees = e.props.filter((p) => p.kind === 'pine' || p.kind === 'snowpine');
    for (const c of e.cargo) {
      for (const water of waterWalls(e)) {
        assert.equal(_internals.circleRect(c.x, c.y, TYPES[c.type].radius, water), null, '撤离货物不应入水');
      }
      for (const t of trees) {
        assert.ok(Math.hypot(c.x - t.x, c.y - t.y) >= TYPES[c.type].radius + t.radius, '撤离货物不应嵌树');
      }
    }
  }
});

function pathFor(corridor) {
  const path = [];
  for (let s = 0; s < corridor.pts.length - 1; s++) {
    const [x1, y1] = corridor.pts[s];
    const [x2, y2] = corridor.pts[s + 1];
    const n = Math.max(1, Math.ceil(Math.hypot(x2 - x1, y2 - y1) / 20));
    for (let k = 0; k < n; k++) path.push([x1 + ((x2 - x1) * k) / n, y1 + ((y2 - y1) * k) / n]);
  }
  path.push(corridor.pts[corridor.pts.length - 1]);
  return path;
}

// 真实输入沿走廊驾驶；返回卡车是否抵达 x 目标
function followRoute(w, path, opts = {}) {
  const stopIdx = opts.stopIdx == null ? path.length - 1 : opts.stopIdx;
  let idx = 0;
  let stuck = 0;
  const maxT = opts.maxT || 100;
  const t0 = w.time;
  while (w.time - t0 < maxT && w.status === 'running' && idx < stopIdx) {
    let best = idx;
    let bestD = Infinity;
    for (let i = idx; i < Math.min(stopIdx + 1, idx + 60); i++) {
      const d = Math.hypot(path[i][0] - w.truck.x, path[i][1] - w.truck.y);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    idx = best;
    const target = path[Math.min(stopIdx, idx + 10)];
    const desired = Math.atan2(target[1] - w.truck.y, target[0] - w.truck.x);
    const diff = normAngle(desired - w.truck.angle);
    let want = 130;
    if (Math.abs(diff) > 0.5) want = 55;
    else if (Math.abs(diff) > 0.22) want = 90;
    if (idx > stopIdx - 18) want = 60;
    const sp = speedOf(w.truck);
    const throttle = sp < want ? Math.min(1, (want - sp) / 40 + 0.2) : 0;
    const brake = sp > want + 25 ? 0.9 : 0;
    step(w, { throttle, brake, steer: clamp(diff * 2.8, -1, 1) }, DT);
    if (sp < 4) stuck += DT;
    else stuck = 0;
    if (stuck > 6) break;
  }
  return { idx, t: w.time - t0, dist: Math.hypot(path[Math.min(stopIdx, idx)][0] - w.truck.x, path[Math.min(stopIdx, idx)][1] - w.truck.y) };
}

test('湖岸主路满载三重真实通行', () => {
  const w = createWorld({ mode: 'practice', loadout: 'heavy', mapId: 'fjord', layoutId: 0, seed: 51 });
  clearLoose(w);
  const r = followRoute(w, pathFor(MAPS.fjord.corridors[0]));
  assert.ok(w.truck.x > 3110, '三重应沿湖岸主路抵达回收区入口 ' + JSON.stringify(r));
  assert.equal(observe(w).loadMass, 9);
  assert.equal(w.events.some((e) => e.type === 'destroyed'), false, '主路不应损毁货物');
  assert.equal(w.numericFixes, 0);
  console.log(`      主路三重 ${r.t.toFixed(1)}s，全载 9`);
});

test('北侧取货支路：三轻与三重均从起点开到回收区', () => {
  const results = [];
  for (const loadout of ['light', 'heavy']) {
    const w = createWorld({ mode: 'practice', loadout, mapId: 'fjord', layoutId: 0, seed: 52 });
    clearLoose(w);
    const r = followRoute(w, pathFor(MAPS.fjord.corridors[1]));
    assert.ok(w.truck.x > 3110, `${loadout} 应沿北侧支路抵达出口 ` + JSON.stringify(r));
    assert.equal(observe(w).loadMass, loadout === 'light' ? 3 : 9, `${loadout} 应保持满载`);
    assert.equal(w.numericFixes, 0);
    results.push(`${loadout} ${r.t.toFixed(1)}s`);
  }
  console.log('      支路 ' + results.join(' | '));
});

test('撤离：空车开上支路取货，装货后驶入回收区取得正收益', () => {
  const w = createWorld({ mode: 'escape', loadout: 'empty', mapId: 'fjord', layoutId: 0, seed: 53 });
  const path = pathFor(MAPS.fjord.corridors[1]);
  // 停在山脚货物 (1080,760) 旁
  let stopIdx = path.length - 1;
  let bestD = Infinity;
  for (let i = 0; i < path.length; i++) {
    const d = Math.hypot(path[i][0] - 1080, path[i][1] - 760);
    if (d < bestD) {
      bestD = d;
      stopIdx = i;
    }
  }
  let r = followRoute(w, path, { stopIdx, maxT: 40 });
  assert.ok(r.dist < 70, '空车应开到山脚货物旁 ' + JSON.stringify(r));
  // 只制动到停稳，长按会进入倒车
  for (let i = 0; i < 120 && speedOf(w.truck) > 5; i++) step(w, { throttle: 0, brake: 1, steer: 0 }, DT);
  drive(w, 0.3, { throttle: 0, brake: 0, steer: 0 });

  // 未进入接挂距离时，用小油门朝最近货物修正；不传送、不改坐标
  const nearestLoose = () =>
    w.cargo
      .filter((c) => c.slot === null && !c.banked && !c.crushed && !c.dead)
      .sort((a, b) => Math.hypot(a.x - w.truck.x, a.y - w.truck.y) - Math.hypot(b.x - w.truck.x, b.y - w.truck.y))[0];
  for (let i = 0; i < 900 && w.status === 'running'; i++) {
    const o = observe(w);
    if (o.nearest) break;
    const cg = nearestLoose();
    if (!cg) break;
    const desired = Math.atan2(cg.y - w.truck.y, cg.x - w.truck.x);
    const diff = normAngle(desired - w.truck.angle);
    const sp = speedOf(w.truck);
    step(w, { throttle: sp < 45 ? 0.5 : 0, brake: sp > 65 ? 0.7 : 0, steer: clamp(diff * 2.6, -1, 1) }, DT);
  }
  const res = attachNearest(w);
  assert.equal(res.ok, true, '应在货物旁成功接挂 ' + JSON.stringify(res));
  assert.ok(observe(w).loadMass > 0, '接挂后应有载重');

  r = followRoute(w, path, { maxT: 90 });
  assert.equal(w.status, 'escaped', '应成功撤离 status=' + w.status + ' x=' + w.truck.x.toFixed(0) + ' t=' + w.time.toFixed(1));
  assert.ok(w.banked > 0, '应至少有一件货物入库 banked=' + w.banked);
  assert.ok(w.net > 0, '净收益应为正 net=' + w.net);
  assert.equal(w.numericFixes, 0);
  console.log(`      撤离入库 ${w.banked}，净收益 ${w.net}，用时 ${w.time.toFixed(1)}s`);
});

test('峡湾回放/观察字段与旧图兼容', () => {
  const w = createWorld({ mode: 'practice', loadout: 'tool', mapId: 'fjord', layoutId: 2, seed: 54 });
  drive(w, 1, { throttle: 1, brake: 0, steer: 0.1 });
  const rep = exportReplay(w);
  assert.equal(rep.version, '0.6.0');
  assert.equal(rep.mapId, 'fjord');
  assert.equal(rep.mapName, '雪山峡湾');
  assert.equal(rep.layoutId, 2);
  assert.equal(rep.layoutName, '布局3');
  const o = observe(w);
  assert.ok(o.walls.filter((x) => x.kind === 'water').every((x) => Array.isArray(x.points) && x.points.length >= 8));
  const rw = restart(w);
  assert.equal(rw.mapId, 'fjord');
  assert.equal(rw.layoutId, 2);
  // 旧三图数据保持不变（水/岩多边形绝不混入）
  for (const id of ['yard', 'loop', 'warehouses']) {
    const ow = createWorld({ mode: 'practice', loadout: 'tool', mapId: id, layoutId: 0, seed: 55 });
    assert.equal(ow.walls.some((x) => x.points), false, id + ' 不应出现多边形墙');
    assert.ok(validateLayout(ow).ok);
  }
});

console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) {
  for (const f of failures) {
    console.log(`\n--- ${f.name} ---`);
    console.log(f.err && f.err.stack ? f.err.stack : f.err);
  }
  process.exit(1);
}
