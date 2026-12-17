// v0.2 场景实体 / 四地图 / 受限布局 / 菜单语义回归（Node 内置模块，无依赖）
import assert from 'node:assert/strict';
import {
  VERSION,
  CFG,
  TYPES,
  LOADOUTS,
  PROP_TYPES,
  MAPS,
  MAP_IDS,
  DEFAULT_MAP,
  isMapId,
  normalizeSeed,
  layoutForSeed,
  validateLayout,
  createWorld,
  step,
  observe,
  restart,
  exportReplay,
  findAttachable,
} from './engine.mjs';

const DT = 1 / 120;
const LOADOUT_IDS = Object.keys(LOADOUTS);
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

function drive(w, seconds, input) {
  const n = Math.round(seconds * 120);
  for (let i = 0; i < n; i++) {
    if (w.status !== 'running') break;
    step(w, input, DT);
  }
}

function speedOf(o) {
  return Math.hypot(o.vx, o.vy);
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function normAngle(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function setTruck(w, x, y, angle = 0, vx = 0, vy = 0) {
  w.truck.x = x;
  w.truck.y = y;
  w.truck.angle = angle;
  w.truck.vx = vx;
  w.truck.vy = vy;
  w.truck.steer = 0;
  w.truck.brakeHold = 0;
}

function clearLoose(w) {
  for (const c of w.cargo) if (c.slot === null) c.banked = true;
}

function parkTruck(w) {
  setTruck(w, 3450, 2250, 0, 0, 0);
}

function fingerprint(w) {
  return JSON.stringify({
    version: w.version,
    mapId: w.mapId,
    layoutId: w.layoutId,
    seed: w.seed,
    truck: [w.truck.x, w.truck.y, w.truck.angle],
    cargo: w.cargo.map((c) => [c.id, c.type, c.x, c.y, c.slot, c.ropeLen, c.health]),
    props: w.props.map((p) => [p.id, p.kind, p.x, p.y, p.radius, p.mass, p.static]),
    walls: w.walls.map((x) => [x.id, x.x, x.y, x.w, x.h, x.kind, x.broken]),
  });
}

function boundsViolations(w) {
  const bad = [];
  for (const p of w.props) {
    if (p.crushed) continue;
    if (p.x - p.radius < 50 || p.x + p.radius > CFG.mapW - 60 || p.y - p.radius < 50 || p.y + p.radius > CFG.mapH - 50) {
      bad.push(p.kind + '#' + p.id);
    }
  }
  return bad;
}

// 将已挂货物一起搬到新起点，避免测试传送时绳子把货丢在原地
function teleportWithLoad(w, x, y, angle, speed) {
  setTruck(w, x, y, angle, Math.cos(angle) * speed, Math.sin(angle) * speed);
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  for (const cg of w.cargo) {
    if (cg.slot === null) continue;
    const ly = CFG.hookOffsets[cg.slot] || 0;
    const off = 96;
    cg.x = x - off * c - ly * s;
    cg.y = y - off * s + ly * c;
    cg.vx = w.truck.vx;
    cg.vy = w.truck.vy;
    cg.angle = angle;
    const hx = x - CFG.hookBack * c - ly * s;
    const hy = y - CFG.hookBack * s + ly * c;
    cg.ropeLen = clamp(Math.hypot(cg.x - hx, cg.y - hy), CFG.ropeMinLen, CFG.ropeMaxLen);
  }
}

/* ---------------- 1. 布局生成与安全验收 ---------------- */

test('版本/地图元数据：四图各 3 布局，默认 yard，非法 mapId 回退', () => {
  assert.equal(VERSION, '0.6.0');
  assert.deepEqual(MAP_IDS, ['yard', 'loop', 'warehouses', 'fjord']);
  assert.equal(DEFAULT_MAP, 'yard');
  assert.equal(isMapId('loop'), true);
  assert.equal(isMapId('fjord'), true);
  assert.equal(isMapId('nope'), false);
  for (const id of MAP_IDS) {
    assert.equal(MAPS[id].id, id);
    assert.equal(MAPS[id].layouts.length, 3, id + ' 应有 3 组布局');
    assert.ok(MAPS[id].corridors.length >= 1, id + ' 应有通行走廊数据');
    assert.ok(MAPS[id].roads.length >= 1, id + ' 应有道路数据');
  }
  const w = createWorld({ mode: 'practice', loadout: 'tool', mapId: 'nope', seed: 1 });
  assert.equal(w.mapId, 'yard');
  assert.equal(normalizeSeed('12.9'), 12);
  assert.equal(normalizeSeed(Infinity), 1);
  assert.equal(normalizeSeed('abc'), 1);
});

test('四图×三布局×练习六载重/撤离初始化：无重叠/出界/禁放区，无回退', () => {  let checked = 0;
  for (const mapId of MAP_IDS) {
    for (let layoutId = 0; layoutId < 3; layoutId++) {
      const modes = [
        ...LOADOUT_IDS.map((loadout) => ({ mode: 'practice', loadout })),
        { mode: 'escape', loadout: 'empty' },
      ];
      for (const m of modes) {
        const w = createWorld({ ...m, mapId, layoutId, seed: 900 + layoutId });
        assert.equal(w.mapId, mapId);
        assert.equal(w.layoutId, layoutId, `${mapId}/${layoutId}/${m.mode} 显式布局应生效`);
        assert.equal(w.layoutFallback, false, `${mapId}/${layoutId}/${m.mode} 不应回退`);
        assert.ok(w.validation && w.validation.ok, `${mapId}/${layoutId}/${m.mode}: ${w.validation.errors.join('; ')}`);
        assert.deepEqual(validateLayout(w), w.validation);
        assert.ok(w.props.length >= 6, `${mapId}/${layoutId} 场景实体缺失`);
        assert.equal(new Set(w.props.map((p) => p.id)).size, w.props.length, '实体 id 应唯一');
        for (const p of w.props) {
          const t = PROP_TYPES[p.kind];
          assert.ok(t, '未知实体类型 ' + p.kind);
          assert.equal(p.radius, t.radius);
          assert.equal(p.mass, t.mass);
          assert.equal(p.static, t.static);
          assert.equal(p.crushed, false);
        }
        assert.equal(w.cargo.length, m.mode === 'escape' ? 9 : 6 + LOADOUTS[m.loadout].length);
        checked++;
      }
    }
  }
  console.log(`      已校验 ${checked} 组初始状态`);
});

test('seed 稳定选布局；同图同 seed 指纹完全一致；显式布局不受 seed 影响', () => {
  const seeds = [0, 1, 7, 42, 2024, 565327203, -9];
  for (const mapId of MAP_IDS) {
    for (const seed of seeds) {
      const a = createWorld({ mode: 'practice', loadout: 'tool', mapId, seed });
      const b = createWorld({ mode: 'practice', loadout: 'tool', mapId, seed });
      assert.equal(a.layoutId, layoutForSeed(mapId, seed));
      assert.equal(a.layoutId, b.layoutId, `${mapId}/${seed} 布局不稳定`);
      assert.equal(fingerprint(a), fingerprint(b), `${mapId}/${seed} 初始指纹不一致`);
      assert.equal(a.layoutFallback, false);
      const explicit = createWorld({ mode: 'practice', loadout: 'tool', mapId, seed, layoutId: (a.layoutId + 2) % 3 });
      assert.equal(explicit.layoutId, (a.layoutId + 2) % 3, '显式布局应优先');
      assert.equal(explicit.layoutFallback, false);
    }
  }
});

test('布局选择覆盖 0..2，且四张地图结构确实不同', () => {
  const seen = new Set();
  for (let seed = 0; seed < 40; seed++) seen.add(layoutForSeed('yard', seed));
  assert.deepEqual([...seen].sort(), [0, 1, 2], 'yard seed 分布应覆盖三布局');
  for (const mapId of MAP_IDS) {
    const layouts = new Set();
    for (let seed = 0; seed < 40; seed++) layouts.add(layoutForSeed(mapId, seed));
    assert.equal(layouts.size, 3, mapId + ' seed 分布应覆盖三布局');
  }
  const containers = MAP_IDS.map((id) => MAPS[id].walls.filter((w) => w.kind === 'container').length);
  assert.notEqual(containers[0], containers[1]);
  assert.notEqual(containers[1], containers[2]);
  assert.notEqual(MAPS.yard.corridors.length, MAPS.loop.corridors.length);
  assert.notEqual(MAPS.loop.corridors.length, MAPS.warehouses.corridors.length);
  const poly = MAPS.fjord.walls.filter((w) => Array.isArray(w.points));
  assert.equal(poly.filter((w) => w.kind === 'water').length, 2, '峡湾应有完整湖泊与北侧峡道两片水域');
  assert.equal(poly.filter((w) => w.kind === 'rock').length, 4, '峡湾应有雪山、北岭与两岸峭壁四片岩体');
  assert.ok(MAPS.fjord.corridors.length >= 2, '峡湾应有基础路线与北侧取货支路');
});

/* ---------------- 2. 场景实体物理 ---------------- */

test('碎石堆为静态环境实体，挡住卡车', () => {
  const w = createWorld({ mode: 'practice', loadout: 'empty', mapId: 'yard', layoutId: 0, seed: 3 });
  clearLoose(w);
  const rubble = w.props.find((p) => p.kind === 'rubble');
  assert.ok(rubble.static);
  setTruck(w, rubble.x - 180, rubble.y, 0, 0, 0);
  drive(w, 3, { throttle: 1, brake: 0, steer: 0 });
  const maxCenter = rubble.x - rubble.radius - 23 - 22;
  assert.ok(w.truck.x < maxCenter + 3, `卡车应被碎石挡住 x=${w.truck.x.toFixed(1)} limit=${maxCenter.toFixed(1)}`);
  assert.ok(speedOf(w.truck) < 40, '撞上静态碎石后应明显减速');
  assert.equal(w.numericFixes, 0);
});

test('碎石堆挡住货物，货物不能穿过', () => {
  const w = createWorld({ mode: 'practice', loadout: 'empty', mapId: 'yard', layoutId: 0, seed: 4 });
  parkTruck(w);
  clearLoose(w);
  const cg = w.cargo.find((c) => c.type === 'light');
  const rubble = w.props.find((p) => p.kind === 'rubble' && p.x > 400);
  cg.banked = false;
  cg.dead = false;
  cg.x = rubble.x - 120;
  cg.y = rubble.y;
  cg.vx = 260;
  cg.vy = 0;
  let maxX = cg.x;
  for (let i = 0; i < 240; i++) {
    step(w, { throttle: 0, brake: 0, steer: 0 }, DT);
    maxX = Math.max(maxX, cg.x);
  }
  const limit = rubble.x - rubble.radius - TYPES.light.radius;
  assert.ok(maxX <= limit + 2, `货物越过碎石 maxX=${maxX.toFixed(1)} limit=${limit.toFixed(1)}`);
  assert.ok(cg.health < 100 || cg.dead, '高速撞静态碎石应有代价');
});

test('油桶/路锥可推动，质量差异可测且不越界', () => {
  function hit(kind) {
    const w = createWorld({ mode: 'practice', loadout: 'empty', mapId: 'yard', layoutId: 0, seed: 5 });
    clearLoose(w);
    parkTruck(w);
    const p = w.props.find((x) => x.kind === kind);
    p.x = 1360;
    p.y = 1150;
    setTruck(w, 1180, 1150, 0, 190, 0);
    let peak = 0;
    let maxSpeed = 0;
    for (let i = 0; i < 240; i++) {
      step(w, { throttle: 0, brake: 0, steer: 0 }, DT);
      peak = Math.max(peak, Math.abs(p.vx) + Math.abs(p.vy));
      maxSpeed = Math.max(maxSpeed, speedOf(w.truck));
    }
    return { w, p, peak, disp: Math.hypot(p.x - 1360, p.y - 1150), truckSpeed: speedOf(w.truck) };
  }
  const barrel = hit('barrel');
  const cone = hit('cone');
  assert.ok(barrel.disp > 15, `油桶应被推开 disp=${barrel.disp.toFixed(1)}`);
  assert.ok(cone.disp > 15, `路锥应被推开 disp=${cone.disp.toFixed(1)}`);
  assert.ok(cone.peak > barrel.peak * 1.1, `路锥应比油桶被弹得更快 cone=${cone.peak.toFixed(1)} barrel=${barrel.peak.toFixed(1)}`);
  assert.ok(cone.disp > barrel.disp * 1.15, `路锥应比油桶被推得更远 cone=${cone.disp.toFixed(1)} barrel=${barrel.disp.toFixed(1)}`);
  assert.ok(barrel.truckSpeed < cone.truckSpeed, `撞油桶应让车掉速更多 barrel=${barrel.truckSpeed.toFixed(1)} cone=${cone.truckSpeed.toFixed(1)}`);
  assert.deepEqual(boundsViolations(barrel.w), []);
  assert.deepEqual(boundsViolations(cone.w), []);
  assert.equal(barrel.w.numericFixes + cone.w.numericFixes, 0);
});

test('可推物互撞/顶墙后不粘连、不穿墙、不越界', () => {
  const w = createWorld({ mode: 'practice', loadout: 'empty', mapId: 'yard', layoutId: 0, seed: 6 });
  clearLoose(w);
  parkTruck(w);
  const barrel = w.props.find((p) => p.kind === 'barrel');
  const cone = w.props.find((p) => p.kind === 'cone');
  barrel.x = 1200;
  barrel.y = 1150;
  barrel.vx = 0;
  barrel.vy = 0;
  cone.x = 1380;
  cone.y = 1150;
  cone.vx = 0;
  cone.vy = 0;
  setTruck(w, 1080, 1150, 0, 160, 0);
  drive(w, 4, { throttle: 0, brake: 0, steer: 0 });
  const gap = Math.hypot(barrel.x - cone.x, barrel.y - cone.y) - (barrel.radius + cone.radius);
  assert.ok(gap > -1.5, `两实体不应叠在一起 gap=${gap.toFixed(2)}`);
  drive(w, 2, { throttle: 0, brake: 1, steer: 0 });
  const gap2 = Math.hypot(barrel.x - cone.x, barrel.y - cone.y) - (barrel.radius + cone.radius);
  assert.ok(gap2 > -1.5, `倒车后仍不应粘连 gap=${gap2.toFixed(2)}`);
  assert.deepEqual(boundsViolations(w), []);
  for (const p of [barrel, cone]) {
    for (const wall of w.walls) {
      if (!wall.solid || wall.broken) continue;
      // 用引擎同一套圆-矩形判定检查实体没有留在墙里
      const nx = clamp(p.x, wall.x, wall.x + wall.w);
      const ny = clamp(p.y, wall.y, wall.y + wall.h);
      assert.ok(Math.hypot(p.x - nx, p.y - ny) > p.radius - 1.2, `${p.kind} 嵌进墙 ${wall.id}`);
    }
  }
  assert.equal(w.numericFixes, 0);
});

test('把油桶推到通道中后，倒车绕行仍能恢复基础路线', () => {
  const w = createWorld({ mode: 'practice', loadout: 'empty', mapId: 'yard', layoutId: 0, seed: 21 });
  clearLoose(w);
  parkTruck(w);
  const barrel = w.props.find((p) => p.kind === 'barrel');
  barrel.x = 1800;
  barrel.y = 1200;
  barrel.vx = 0;
  barrel.vy = 0;
  setTruck(w, 1580, 1200, 0, 110, 0);
  drive(w, 1.25, { throttle: 0.35, brake: 0, steer: 0 });
  assert.ok(barrel.x > 1800, '油桶应被推入前方通道');
  drive(w, 1.67, { throttle: 0, brake: 1, steer: 0 });
  drive(w, 1, { throttle: 0.7, brake: 0, steer: 0.45 });
  drive(w, 4, { throttle: 0.7, brake: 0, steer: 0 });
  assert.ok(w.truck.x > 2400, `绕行后应恢复通行 x=${w.truck.x.toFixed(0)}`);
  assert.ok(speedOf(w.truck) > 100, '绕行后应能正常加速');
  assert.deepEqual(boundsViolations(w), []);
  assert.equal(w.numericFixes, 0);
});

test('货物撞路锥不造成不成比例伤害；撞静态碎石则按环境障碍处理', () => {
  function run(targetKind) {
    const w = createWorld({ mode: 'practice', loadout: 'empty', mapId: 'yard', layoutId: 0, seed: 8 });
    parkTruck(w);
    clearLoose(w);
    const cg = w.cargo.find((c) => c.type === 'light');
    cg.banked = false;
    cg.dead = false;
    cg.health = 100;
    cg.x = 1500;
    cg.y = 1150;
    cg.vx = 260;
    cg.vy = 0;
    const target = w.props.find((p) => p.kind === targetKind);
    target.x = 1580;
    target.y = 1150;
    target.vx = 0;
    target.vy = 0;
    const before = cg.health;
    for (let i = 0; i < 90; i++) step(w, { throttle: 0, brake: 0, steer: 0 }, DT);
    return { w, cg, target, before };
  }
  const cone = run('cone');
  assert.equal(cone.cg.health, cone.before, `撞路锥不应掉血 health=${cone.cg.health}`);
  assert.ok(cone.target.vx !== 0 || Math.abs(cone.target.x - 1580) > 5, '路锥应被货撞动');
  const rubble = run('rubble');
  assert.ok(rubble.cg.health < rubble.before || rubble.cg.dead, '高速撞静态碎石应造成损伤');
});

test('清场吞没实体：不计价、不留隐形碰撞、事件带类型', () => {
  const w = createWorld({ mode: 'escape', loadout: 'empty', mapId: 'yard', layoutId: 0, seed: 9 });
  parkTruck(w);
  for (let i = 0; i < 120 * 30; i++) {
    step(w, { throttle: 0, brake: 0, steer: 0 }, DT);
    if (w.status !== 'running') break;
  }
  assert.equal(w.status, 'running', '远处停放的卡车不应被清场追上');
  assert.ok(w.crusherX > 600, '清场应推进');
  const crushed = w.props.filter((p) => p.crushed);
  assert.ok(crushed.length >= 1, '应有实体被清场吞没');
  const ev = w.events.find((e) => e.type === 'propCrushed');
  assert.ok(ev, '应有 propCrushed 事件');
  assert.ok(ev.propKind === 'rubble' || ev.propKind === 'cone' || ev.propKind === 'barrel');
  assert.equal(w.banked, 0, '实体不计价入库');
  const p = crushed[0];
  const bx = w.truck.x;
  const by = w.truck.y;
  setTruck(w, p.x, p.y, 0, 0, 0);
  step(w, { throttle: 0, brake: 0, steer: 0 }, DT);
  assert.ok(Math.hypot(w.truck.x - p.x, w.truck.y - p.y) < 0.05, '被吞没实体不应残留碰撞');
  assert.equal(w.banked, 0);
  assert.ok(Number.isFinite(bx + by));
});

/* ---------------- 3. 重开、捷径与回放元数据 ---------------- */

test('重开恢复油桶/路锥初始位置与破坏的轻围栏', () => {
  const w = createWorld({ mode: 'escape', loadout: 'empty', mapId: 'yard', layoutId: 0, seed: 10 });
  const fence = w.walls.find((x) => x.kind === 'fence');
  assert.ok(fence && !fence.broken);
  const scrap = w.cargo.find((c) => c.type === 'scrap' && !c.banked && !c.crushed);
  scrap.x = fence.x - 60;
  scrap.y = fence.y + fence.h / 2;
  scrap.vx = 260;
  scrap.vy = 0;
  for (let i = 0; i < 120 && !fence.broken; i++) step(w, { throttle: 0, brake: 0, steer: 0 }, DT);
  assert.equal(fence.broken, true, '高速废铁应撞开轻围栏');

  const barrel = w.props.find((p) => p.kind === 'barrel');
  barrel.x += 80;
  const fresh = createWorld({ mode: 'escape', loadout: 'empty', mapId: 'yard', layoutId: 0, seed: 10 });
  const fpBefore = fingerprint(fresh);
  const rw = restart(w);
  assert.equal(rw.time, 0);
  assert.equal(rw.mapId, w.mapId);
  assert.equal(rw.layoutId, w.layoutId);
  assert.equal(rw.seed, w.seed);
  assert.equal(fingerprint(rw), fpBefore, '重开应恢复完全相同初始布局/实体/墙');
  const rf = rw.walls.find((x) => x.id === fence.id);
  assert.equal(rf.broken, false);
  assert.equal(rf.solid, true);
});

test('导出回放带地图/布局/版本；实体与地图状态可观察', () => {
  const w = createWorld({ mode: 'escape', loadout: 'empty', mapId: 'warehouses', layoutId: 2, seed: 77 });
  drive(w, 1.2, { throttle: 1, brake: 0, steer: 0.05 });
  const rep = exportReplay(w);
  assert.equal(rep.version, '0.6.0');
  assert.equal(rep.mapId, 'warehouses');
  assert.equal(rep.mapName, '分区仓库');
  assert.equal(rep.layoutId, 2);
  assert.equal(rep.layoutName, '布局3');
  assert.equal(rep.seed, 77);
  assert.ok(rep.frames.length > 0);
  const o = observe(w);
  assert.equal(o.mapId, 'warehouses');
  assert.equal(o.layoutId, 2);
  assert.equal(o.seed, 77);
  assert.ok(o.props.length > 0);
  assert.ok(o.props.every((p) => ['rubble', 'barrel', 'cone'].includes(p.kind)));
  assert.equal(o.props.some((p) => 'value' in p), false, '实体不应计入货值');
});

test('实体不参与接挂：接挂候选永远只来自 cargo', () => {
  const w = createWorld({ mode: 'practice', loadout: 'empty', mapId: 'yard', layoutId: 0, seed: 12 });
  clearLoose(w);
  const cg = w.cargo[0];
  cg.banked = false;
  cg.dead = false;
  cg.slot = null;
  const p = w.props.find((x) => x.kind === 'barrel');
  setTruck(w, p.x - 60, p.y, 0, 0, 0);
  const near = findAttachable(w);
  assert.equal(near.ok, false, '附近只有实体时不能接挂');
  cg.x = p.x - 80;
  cg.y = p.y;
  const r = findAttachable(w);
  assert.equal(r.ok, true);
  assert.equal(r.cargo.id, cg.id);
});

/* ---------------- 4. 宽门与满载路线 ---------------- */

test('宽门多纵向排列 + 小角度：带三轻挂载可通过', () => {
  const cases = [
    [1145, 0],
    [1170, 0.05],
    [1200, 0],
    [1230, -0.05],
    [1255, -0.03],
  ];
  for (const [y, angle] of cases) {
    const w = createWorld({ mode: 'practice', loadout: 'light', mapId: 'yard', layoutId: 0, seed: 13 });
    clearLoose(w);
    teleportWithLoad(w, 2260, y, angle, 125);
    for (let i = 0; i < 120 * 6.5 && w.truck.x < 2710; i++) {
      step(w, { throttle: 0.55, brake: 0, steer: 0 }, DT);
    }
    assert.ok(w.truck.x > 2700, `y=${y} angle=${angle} 未通过宽门 x=${w.truck.x.toFixed(0)}`);
    assert.equal(w.events.some((e) => e.type === 'destroyed'), false);
    assert.equal(w.numericFixes, 0);
  }
});

test('每图至少一条满载基础路线可用真实引擎跑通', () => {
  const results = [];
  for (const mapId of MAP_IDS) {
    const w = createWorld({ mode: 'practice', loadout: 'heavy', mapId, layoutId: 0, seed: 14 });
    clearLoose(w);
    const corridor = MAPS[mapId].corridors[0];
    const path = [];
    for (let s = 0; s < corridor.pts.length - 1; s++) {
      const [x1, y1] = corridor.pts[s];
      const [x2, y2] = corridor.pts[s + 1];
      const n = Math.max(1, Math.ceil(Math.hypot(x2 - x1, y2 - y1) / 20));
      for (let k = 0; k < n; k++) {
        path.push([x1 + ((x2 - x1) * k) / n, y1 + ((y2 - y1) * k) / n]);
      }
    }
    path.push(corridor.pts[corridor.pts.length - 1]);

    let idx = 0;
    let stuck = 0;
    const maxT = 100;
    while (w.time < maxT && w.status === 'running' && w.truck.x < 3120) {
      let best = idx;
      let bestD = Infinity;
      for (let i = idx; i < Math.min(path.length, idx + 60); i++) {
        const d = Math.hypot(path[i][0] - w.truck.x, path[i][1] - w.truck.y);
        if (d < bestD) {
          bestD = d;
          best = i;
        }
      }
      idx = best;
      const target = path[Math.min(path.length - 1, idx + 10)];
      const desired = Math.atan2(target[1] - w.truck.y, target[0] - w.truck.x);
      const diff = normAngle(desired - w.truck.angle);
      let want = 130;
      if (Math.abs(diff) > 0.5) want = 60;
      else if (Math.abs(diff) > 0.22) want = 95;
      if (idx > path.length - 18) want = 70;
      const sp = speedOf(w.truck);
      const throttle = sp < want ? Math.min(1, (want - sp) / 40 + 0.2) : 0;
      const brake = sp > want + 25 ? 0.9 : 0;
      step(w, { throttle, brake, steer: clamp(diff * 2.8, -1, 1) }, DT);
      if (sp < 4) stuck += DT;
      else stuck = 0;
      if (stuck > 5) break;
    }
    const loadMass = observe(w).loadMass;
    results.push(`${mapId} x=${w.truck.x.toFixed(0)} t=${w.time.toFixed(1)}s load=${loadMass}`);
    assert.equal(loadMass, 9, mapId + ' 应以三重满载测试');
    assert.ok(w.truck.x > 3110, `${mapId} 重载路线未到达回收区入口 ${results[results.length - 1]}`);
    assert.equal(w.numericFixes, 0);
  }
  console.log('      ' + results.join(' | '));
});

/* ---------------- 汇总 ---------------- */
console.log(`\n${pass} passed, ${fail} failed`);
if (fail > 0) {
  for (const f of failures) {
    console.log(`\n--- ${f.name} ---`);
    console.log(f.err && f.err.stack ? f.err.stack : f.err);
  }
  process.exit(1);
}
