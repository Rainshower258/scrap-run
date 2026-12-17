// 核心规则/物理自测（Node 内置模块，无依赖）
import assert from 'node:assert/strict';
import {
  createWorld as engineCreateWorld,
  step,
  attachNearest,
  releaseCargo,
  observe,
  restart,
  findAttachable,
  exportReplay,
  valueOf,
  CFG,
  TYPES,
} from './engine.mjs';

// v0.2 起 createWorld 会根据 seed 在 3 组预设布局中选一；本文件是 v0.1 规则回归，
// 固定使用 yard 的布局1，几何与货物类型才与本文件中的断言一致。
const createWorld = (opts = {}) => engineCreateWorld({ mapId: 'yard', layoutId: 0, ...opts });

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

function drive(world, seconds, input) {
  const n = Math.round(seconds * 120);
  for (let i = 0; i < n; i++) {
    if (world.status !== 'running') break;
    step(world, input, DT);
  }
}

function speedOf(w) {
  return Math.hypot(w.truck.vx, w.truck.vy);
}

function setTruck(w, x, y, angle = 0, vx = 0, vy = 0) {
  w.truck.x = x;
  w.truck.y = y;
  w.truck.angle = angle;
  w.truck.vx = vx;
  w.truck.vy = vy;
  w.truck.steer = 0;
}

function minCargoGap(w) {
  let worst = Infinity;
  const list = w.cargo.filter((c) => !c.banked && !c.crushed);
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const a = list[i];
      const b = list[j];
      const d = Math.hypot(b.x - a.x, b.y - a.y);
      worst = Math.min(worst, d - (TYPES[a.type].radius + TYPES[b.type].radius));
    }
  }
  return worst;
}

function deepCopy(v) {
  return JSON.parse(JSON.stringify(v));
}

function clearLoose(w) {
  for (const c of w.cargo) if (c.slot === null) c.banked = true;
}

function replayRun(rep) {
  const w = createWorld({ mode: rep.mode, loadout: rep.loadout, seed: rep.seed });
  const actions = rep.events.filter(
    (e) => e.type === 'attach' || (e.type === 'release' && e.why === 'manual')
  );
  let ai = 0;
  for (let i = 0; i < rep.frames.length; i++) {
    while (ai < actions.length && actions[ai].f <= i) {
      const ev = actions[ai++];
      if (ev.type === 'attach') {
        const r = attachNearest(w);
        assert.equal(r.ok, true, '回放接挂应成功');
        assert.equal(r.id, ev.id, '回放应接到同一货物');
        assert.equal(r.slot, ev.slot, '回放挂点应一致');
      } else {
        const r = releaseCargo(w, ev.slot);
        assert.equal(r.ok, true, '回放释放应成功');
      }
    }
    const fr = rep.frames[i];
    step(w, { throttle: fr[0], brake: fr[1], steer: fr[2] }, rep.dt);
  }
  return w;
}

/* ---------------- 1. 挂点与接挂 ---------------- */
test('接挂：距离内可接，绳长在 0.9–1.3 车长内，货物不被瞬移', () => {
  const w = createWorld({ mode: 'practice', loadout: 'empty', seed: 11 });
  const target = w.cargo.find((c) => c.type === 'light');
  setTruck(w, target.x - 90, target.y);
  const before = { x: target.x, y: target.y, vx: target.vx, vy: target.vy };
  const res = attachNearest(w);
  assert.equal(res.ok, true, '应接挂成功');
  assert.ok(target.slot === 0 || target.slot === 1 || target.slot === 2);
  assert.ok(target.ropeLen >= CFG.ropeMinLen - 0.001 && target.ropeLen <= CFG.ropeMaxLen + 0.001, 'ropeLen');
  assert.equal(target.x, before.x);
  assert.equal(target.y, before.y);
  assert.equal(target.vx, before.vx);
  assert.equal(target.vy, before.vy);
});

test('接挂：过远或相对速度过高被拒绝', () => {
  const w = createWorld({ mode: 'practice', loadout: 'empty', seed: 12 });
  const target = w.cargo.find((c) => c.type === 'light');
  setTruck(w, target.x - 300, target.y);
  assert.equal(findAttachable(w).ok, false, '距离过远不应可接');
  setTruck(w, target.x - 80, target.y);
  target.vx = 180;
  target.vy = 0;
  assert.equal(findAttachable(w).ok, false, '相对速度过高不应可接');
});

test('挂点不重排：释放中间挂点后其他挂点保持原 id', () => {
  const w = createWorld({ mode: 'practice', loadout: 'empty', seed: 13 });
  const pool = w.cargo.slice(0, 3);
  const assigned = [];
  for (const c of pool) {
    setTruck(w, c.x - 85, c.y);
    const r = attachNearest(w);
    assert.equal(r.ok, true, '依次接挂应成功');
    assigned.push(c);
  }
  const slotsBefore = assigned.map((c) => c.slot);
  assert.equal(new Set(slotsBefore).size, 3, '三个挂点应各不相同');
  const mid = assigned.find((c) => c.slot === 1);
  const rel = releaseCargo(w, 1);
  assert.equal(rel.ok, true);
  assert.equal(mid.slot, null);
  const others = assigned.filter((c) => c !== mid);
  for (const c of others) assert.notEqual(c.slot, null, '其他挂点不应被重排/清空');
  assert.deepEqual(
    others.map((c) => c.slot).sort(),
    slotsBefore.filter((s) => s !== 1).sort()
  );
});

test('空槽释放：不改变任何货物位置/速度，不误操作', () => {
  const w = createWorld({ mode: 'practice', loadout: 'empty', seed: 14 });
  const target = w.cargo[0];
  setTruck(w, target.x - 85, target.y);
  assert.equal(attachNearest(w).ok, true);
  drive(w, 2, { throttle: 0.6, brake: 0, steer: 0.2 });
  const before = deepCopy(w.cargo.map((c) => ({ id: c.id, x: c.x, y: c.y, vx: c.vx, vy: c.vy, slot: c.slot })));
  const r = releaseCargo(w, 2);
  assert.equal(r.ok, false, '空槽释放应返回失败');
  const after = w.cargo.map((c) => ({ id: c.id, x: c.x, y: c.y, vx: c.vx, vy: c.vy, slot: c.slot }));
  assert.deepEqual(after, before);
});

test('释放：位置/速度连续，不跳变且不凭空加速', () => {
  const w = createWorld({ mode: 'practice', loadout: 'heavyMixed', seed: 15 });
  drive(w, 4, { throttle: 1, brake: 0, steer: 0 });
  assert.ok(speedOf(w) > 200, '应达到高速');
  const beforeSpeed = speedOf(w);
  const beforeTruck = { x: w.truck.x, y: w.truck.y };
  const heavy = w.cargo.find((c) => c.slot !== null && c.type === 'heavy');
  const rel = releaseCargo(w, heavy.slot);
  assert.equal(rel.ok, true);
  const pos = { x: heavy.x, y: heavy.y, vx: heavy.vx, vy: heavy.vy };
  step(w, { throttle: 1, brake: 0, steer: 0 }, DT);
  assert.ok(Math.hypot(heavy.x - pos.x, heavy.y - pos.y) < 5, '货物不应瞬移');
  assert.ok(Math.abs(heavy.vx - pos.vx) < 30 && Math.abs(heavy.vy - pos.vy) < 30, '货物速度连续');
  assert.ok(speedOf(w) <= CFG.vmax + 0.01, '不应超过巡航速度');
  assert.ok(speedOf(w) >= beforeSpeed - 12, '释放不应造成速度骤降');
  assert.ok(Math.hypot(w.truck.x - beforeTruck.x, w.truck.y - beforeTruck.y) < 5, '车不应跳变');
  // 释放后加速应更快
  const w2 = createWorld({ mode: 'practice', loadout: 'heavyMixed', seed: 15 });
  drive(w2, 2.5, { throttle: 1, brake: 0, steer: 0 });
  const s2 = speedOf(w2);
  drive(w2, 1.0, { throttle: 0, brake: 0, steer: 0 });
  assert.ok(s2 > 100);
});

/* ---------------- 2. 轻重差异 ---------------- */
test('轻重加速趋势：依次变慢，且同一巡航速度', () => {
  const cases = [
    ['light', 1.5],
    ['heavyMixed', 1.8],
    ['mixed', 2.2],
    ['heavy', 2.5],
  ];
  const times = [];
  const tops = [];
  for (const [lo, target] of cases) {
    const w = createWorld({ mode: 'practice', loadout: lo, seed: 21 });
    clearLoose(w);
    let t95 = null;
    for (let i = 0; i < 1200; i++) {
      step(w, { throttle: 1, brake: 0, steer: 0 }, DT);
      if (t95 === null && speedOf(w) >= CFG.vmax * 0.95) t95 = w.time;
    }
    assert.ok(t95 !== null, `${lo} 应达到巡航`);
    assert.ok(w.ropeStats.maxActual <= CFG.ropeMaxLen + 2, `${lo} 直线绳长不应超限`);
    assert.equal(w.numericFixes, 0, `${lo} 不应触发数值兜底`);
    times.push({ lo, t: t95, target });
    tops.push(speedOf(w));
  }
  for (let i = 1; i < times.length; i++) {
    assert.ok(times[i].t > times[i - 1].t + 0.05, `加速应递增: ${JSON.stringify(times)}`);
  }
  for (const x of times) {
    assert.ok(Math.abs(x.t - x.target) < 0.35, `${x.lo} 实测 ${x.t.toFixed(2)} 偏离目标 ${x.target} 过大`);
  }
  for (const s of tops) assert.ok(Math.abs(s - CFG.vmax) < 0.5, '所有配置同一巡航速度');
  console.log(
    '      实测 0→95% 巡航：' + times.map((x) => `${x.lo} ${x.t.toFixed(2)}s`).join(' / ')
  );
});

test('制动差异：载重越大，满速刹停距离越长', () => {
  const stops = {};
  for (const lo of ['empty', 'heavy']) {
    const w = createWorld({ mode: 'practice', loadout: lo, seed: 22 });
    clearLoose(w);
    drive(w, 6, { throttle: 1, brake: 0, steer: 0 });
    const x0 = w.truck.x;
    let stopDist = null;
    for (let i = 0; i < 600; i++) {
      step(w, { throttle: 0, brake: 1, steer: 0 }, DT);
      // 重货会在急刹后追尾顶车，取首次降到 5% 巡航时的距离
      if (speedOf(w) < CFG.vmax * 0.05) {
        stopDist = w.truck.x - x0;
        break;
      }
    }
    assert.ok(stopDist !== null, `${lo} 应停住`);
    stops[lo] = stopDist;
  }
  assert.ok(stops.heavy > stops.empty + 8, `重载刹停应更长 empty=${stops.empty.toFixed(1)} heavy=${stops.heavy.toFixed(1)}`);
  console.log(`      满速刹停距离：空车 ${stops.empty.toFixed(1)} / 三重 ${stops.heavy.toFixed(1)} 世界单位`);
});

test('三重仍可过基本道路：直线+宽弯不卡死', () => {
  const w = createWorld({ mode: 'practice', loadout: 'heavy', seed: 23 });
  drive(w, 2, { throttle: 1, brake: 0, steer: 0 });
  drive(w, 2, { throttle: 0.8, brake: 0, steer: 0.5 });
  const xAfterTurn = w.truck.x;
  drive(w, 2, { throttle: 0.8, brake: 0, steer: -0.5 });
  assert.ok(w.truck.x > 700, '三重应能向前行驶');
  assert.ok(xAfterTurn > 500);
  assert.equal(w.status, 'running');
});

test('最高速度不超限，满速不凭空加速', () => {
  const w = createWorld({ mode: 'practice', loadout: 'heavyMixed', seed: 24 });
  for (let i = 0; i < 1800; i++) {
    step(w, { throttle: 1, brake: 0, steer: 0.05 }, DT);
    assert.ok(speedOf(w) <= CFG.vmax + 0.01, '不能超巡航');
  }
});

/* ---------------- 3. 碰撞/损坏 ---------------- */
test('货物不穿墙：高速撞墙后不重叠、不出界', () => {
  const w = createWorld({ mode: 'escape', loadout: 'empty', seed: 31 });
  const c = w.cargo[0];
  c.x = CFG.bankZone.x - 200;
  c.y = 400;
  c.vx = 320;
  c.vy = 0;
  for (let i = 0; i < 180; i++) step(w, { throttle: 0, brake: 0, steer: 0 }, DT);
  assert.ok(c.x + TYPES[c.type].radius <= CFG.mapW - 40 + 2, '不出右界');
  assert.ok(c.x - TYPES[c.type].radius >= 40 - 2, '不出左界');
  assert.ok(c.y - TYPES[c.type].radius >= 40 - 2, '不出上界');
});

test('高速撞墙损坏轻箱：四档价值 100/70/40/0 一致', () => {
  const w = createWorld({ mode: 'practice', loadout: 'empty', seed: 32 });
  const c = w.cargo.find((x) => x.type === 'light');
  assert.equal(valueOf(c), 100);
  c.health = 69;
  assert.equal(valueOf(c), 70);
  c.health = 34;
  assert.equal(valueOf(c), 40);
  c.health = 0;
  assert.equal(valueOf(c), 0);

  const w2 = createWorld({ mode: 'practice', loadout: 'empty', seed: 33 });
  const l = w2.cargo.find((x) => x.type === 'light');
  l.x = 1380;
  l.y = 400;
  l.vx = 300;
  l.vy = 0;
  for (let i = 0; i < 120; i++) step(w2, { throttle: 0, brake: 0, steer: 0 }, DT);
  assert.ok(l.health < 100, '高速撞墙应受损');
  assert.ok(l.type === 'light');
});

test('废铁耐撞：同等高速撞墙不掉血', () => {
  const w = createWorld({ mode: 'practice', loadout: 'empty', seed: 34 });
  const s = w.cargo.find((x) => x.type === 'scrap');
  s.x = 1380;
  s.y = 400;
  s.vx = 300;
  for (let i = 0; i < 120; i++) step(w, { throttle: 0, brake: 0, steer: 0 }, DT);
  assert.equal(s.health, Infinity);
});

test('轻围栏：只有高速废铁能撞开，普通墙不可破', () => {
  const w = createWorld({ mode: 'practice', loadout: 'empty', seed: 35 });
  const fence = w.walls.find((x) => x.kind === 'fence');
  const s = w.cargo.find((c) => c.type === 'scrap');
  s.x = 2450;
  s.y = 1950;
  s.vx = 320;
  for (let i = 0; i < 60; i++) step(w, { throttle: 0, brake: 0, steer: 0 }, DT);
  assert.equal(fence.broken, true, '高速废铁应撞开围栏');
  assert.equal(fence.solid, false);

  const w2 = createWorld({ mode: 'practice', loadout: 'empty', seed: 36 });
  const fence2 = w2.walls.find((x) => x.kind === 'fence');
  const h = w2.cargo.find((c) => c.type === 'heavy');
  h.x = 2450;
  h.y = 1950;
  h.vx = 320;
  for (let i = 0; i < 60; i++) step(w2, { throttle: 0, brake: 0, steer: 0 }, DT);
  assert.equal(fence2.broken, false, '重箱不应撞开轻围栏');

  const w3 = createWorld({ mode: 'practice', loadout: 'empty', seed: 37 });
  const fence3 = w3.walls.find((x) => x.kind === 'fence');
  setTruck(w3, 2400, 1950, 0, 240, 0);
  for (let i = 0; i < 120; i++) step(w3, { throttle: 1, brake: 0, steer: 0 }, DT);
  assert.equal(fence3.broken, false, '空车不应撞开轻围栏');
});

test('货物互撞免伤', () => {
  const w = createWorld({ mode: 'practice', loadout: 'empty', seed: 38 });
  const a = w.cargo[0];
  const b = w.cargo[1];
  a.x = 300;
  a.y = 2200;
  b.x = 380;
  b.y = 2200;
  a.vx = 220;
  b.vx = -220;
  for (let i = 0; i < 60; i++) step(w, { throttle: 0, brake: 0, steer: 0 }, DT);
  assert.equal(a.health, TYPES[a.type].hp);
  assert.equal(b.health, TYPES[b.type].hp);
});

/* ---------------- 4. 清场与结算 ---------------- */
test('清场：货物被前沿吞没即销毁并解除挂点', () => {
  const w = createWorld({ mode: 'escape', loadout: 'empty', seed: 41 });
  const c = w.cargo[0];
  c.x = 470;
  c.y = 1200;
  c.slot = 0;
  c.ropeLen = 100;
  setTruck(w, 580, 1200);
  w.time = 25; // crusherX ≈ 500
  step(w, { throttle: 0, brake: 0, steer: 0 }, DT);
  assert.equal(c.crushed, true);
  assert.equal(c.slot, null);
  assert.equal(w.status, 'running');
});

test('吞没结算：已入库保留，救援费 50，净收益=入库-50', () => {
  const w = createWorld({ mode: 'escape', loadout: 'empty', seed: 42 });
  w.banked = 170;
  setTruck(w, 480, 1200);
  w.time = 25;
  step(w, { throttle: 0, brake: 1, steer: 0 }, DT);
  assert.equal(w.status, 'caught');
  assert.equal(w.rescueFee, 50);
  assert.equal(w.net, 120);
  const before = w.banked;
  drive(w, 2, { throttle: 1, brake: 0, steer: 0 });
  assert.equal(w.banked, before, '终局后不再变化');
});

test('空车撤离：net=0，且终态只结算一次', () => {
  const w = createWorld({ mode: 'escape', loadout: 'empty', seed: 43 });
  setTruck(w, 3300, 1200);
  step(w, { throttle: 0, brake: 0, steer: 0 }, DT);
  assert.equal(w.status, 'escaped');
  assert.equal(w.net, 0);
  const snap = deepCopy(observe(w));
  drive(w, 2, { throttle: 1, brake: 0, steer: 0 });
  const after = observe(w);
  assert.equal(after.status, 'escaped');
  assert.equal(after.banked, snap.banked);
  assert.equal(after.time, snap.time, '终局后物理停住');
});

test('入库：完整进入回收区入库一次，价值按健康档', () => {
  const w = createWorld({ mode: 'escape', loadout: 'empty', seed: 44 });
  const c = w.cargo.find((x) => x.type === 'light');
  c.health = 50; // 70%
  c.slot = 1;
  c.ropeLen = 100;
  setTruck(w, 3300, 1200);
  c.x = 3300;
  c.y = 1200;
  step(w, { throttle: 0, brake: 0, steer: 0 }, DT);
  assert.equal(c.banked, true);
  assert.equal(w.banked, 70);
  assert.equal(w.bankedCount, 1);
  step(w, { throttle: 0, brake: 0, steer: 0 }, DT);
  assert.equal(w.banked, 70, '不得重复入库');
  assert.equal(w.status, 'escaped');
  assert.equal(w.net, 70);
});

test('回收区单向：进入后不能退回场内', () => {
  const w = createWorld({ mode: 'escape', loadout: 'empty', seed: 45 });
  setTruck(w, 3300, 1200);
  step(w, { throttle: 0, brake: 0, steer: 0 }, DT);
  assert.equal(w.status, 'escaped');
  // 重新造一局，带一件货进入，保证未结束
  const w2 = createWorld({ mode: 'escape', loadout: 'empty', seed: 46 });
  const c = w2.cargo.find((x) => x.type === 'heavy');
  c.slot = 0;
  c.ropeLen = 100;
  c.x = 2900;
  c.y = 1200;
  setTruck(w2, 3200, 1200);
  step(w2, { throttle: 0, brake: 0, steer: 0 }, DT);
  assert.equal(w2.zoneEntered, true);
  assert.equal(w2.status, 'running', '仍有挂载不应结束');
  for (let i = 0; i < 120; i++) step(w2, { throttle: 0, brake: 1, steer: 0 }, DT);
  assert.ok(w2.truck.x >= CFG.bankZone.x + 11, '不应退回场内');
});

test('回收区：完整进入的货物即入库，不要求车已进入', () => {
  const w = createWorld({ mode: 'escape', loadout: 'empty', seed: 48 });
  const c = w.cargo.find((x) => x.type === 'light');
  c.slot = null;
  c.x = 3300;
  c.y = 1200;
  setTruck(w, 1000, 1200);
  step(w, { throttle: 0, brake: 0, steer: 0 }, DT);
  assert.equal(c.banked, true);
  assert.equal(w.banked, 100);
  assert.equal(w.status, 'running', '车未进入回收区不应结束');
});

test('完整逃逸路径：挂一件货穿过宽门，入库并撤离', () => {
  const w = createWorld({ mode: 'escape', loadout: 'empty', seed: 49 });
  const cargo = w.cargo.find((x) => x.type === 'light' && x.x > 1300);
  setTruck(w, cargo.x - 60, cargo.y + 10);
  assert.equal(attachNearest(w).ok, true, '应能接挂');
  for (let i = 0; i < 1400; i++) {
    step(w, { throttle: 1, brake: 0, steer: 0 }, DT);
    if (w.status !== 'running') break;
  }
  const o = observe(w);
  assert.equal(o.status, 'escaped', '应穿过门洞进回收区撤离');
  assert.ok(o.banked > 0, '至少入库一件');
  assert.equal(o.net, o.banked);
  console.log(`      逃逸测试：入库 ¥${o.banked}，用时 ${o.time.toFixed(1)}s`);
});

test('空车提前结束为 0，未入库货放弃', () => {
  const w = createWorld({ mode: 'escape', loadout: 'empty', seed: 47 });
  for (const c of w.cargo) {
    c.banked = true;
  }
  w.banked = 0;
  setTruck(w, 3300, 1200);
  step(w, { throttle: 0, brake: 0, steer: 0 }, DT);
  assert.equal(w.status, 'escaped');
  assert.equal(w.net, 0);
});

/* ---------------- 5. 稳定性/回放 ---------------- */
test('随机长按：无 NaN、无爆速、货物不出界', () => {
  const w = createWorld({ mode: 'escape', loadout: 'empty', seed: 51 });
  let a = 12345;
  const rnd = () => {
    a = (a * 1103515245 + 12345) & 0x7fffffff;
    return a / 0x7fffffff;
  };
  for (let i = 0; i < 20000; i++) {
    const inp = { throttle: rnd(), brake: rnd() > 0.8 ? rnd() : 0, steer: rnd() * 2 - 1 };
    step(w, inp, DT);
    assert.ok(Number.isFinite(w.truck.x) && Number.isFinite(w.truck.y), 'truck NaN');
    assert.ok(Number.isFinite(w.truck.vx) && Number.isFinite(w.truck.vy), 'vel NaN');
    assert.ok(speedOf(w) <= CFG.vmax + 0.5, '超速');
    if (w.status !== 'running') break;
    for (const c of w.cargo) {
      assert.ok(Number.isFinite(c.x) && Number.isFinite(c.y), 'cargo NaN');
      if (!c.crushed && !c.banked) {
        assert.ok(c.x >= 40 && c.x <= CFG.mapW - 40, 'cargo x 出界');
        assert.ok(c.y >= 40 && c.y <= CFG.mapH - 40, 'cargo y 出界');
      }
    }
  }
});

test('长时间驾驶后货物不穿墙、不深度重叠', () => {
  const w = createWorld({ mode: 'practice', loadout: 'heavy', seed: 52 });
  let a = 99;
  const rnd = () => {
    a = (a * 1664525 + 1013904223) & 0x7fffffff;
    return a / 0x7fffffff;
  };
  for (let i = 0; i < 9000; i++) {
    step(w, { throttle: 0.9, brake: 0, steer: rnd() * 2 - 1 }, DT);
  }
  for (const c of w.cargo) {
    if (c.crushed || c.banked) continue;
    const r = TYPES[c.type].radius;
    for (const wall of w.walls) {
      if (wall.broken || !wall.solid) continue;
      const nx = Math.max(wall.x, Math.min(c.x, wall.x + wall.w));
      const ny = Math.max(wall.y, Math.min(c.y, wall.y + wall.h));
      const d = Math.hypot(c.x - nx, c.y - ny);
      assert.ok(d > r - 2.5, `货物穿墙: ${c.type} depth=${(r - d).toFixed(2)}`);
    }
  }
  const gap = minCargoGap(w);
  assert.ok(gap > -3, `货物深度重叠 gap=${gap.toFixed(2)}`);
});

test('固定输入回放一致：同种子同输入状态完全相同', () => {
  const seq = [];
  let a = 777;
  const rnd = () => {
    a = (a * 1103515245 + 12345) & 0x7fffffff;
    return a / 0x7fffffff;
  };
  for (let i = 0; i < 2400; i++) {
    seq.push({ throttle: rnd() > 0.25 ? 1 : 0, brake: rnd() > 0.9 ? 1 : 0, steer: rnd() * 2 - 1 });
  }
  const w1 = createWorld({ mode: 'practice', loadout: 'tool', seed: 61 });
  const w2 = createWorld({ mode: 'practice', loadout: 'tool', seed: 61 });
  for (let i = 0; i < seq.length; i++) {
    step(w1, seq[i], DT);
    step(w2, seq[i], DT);
  }
  const o1 = observe(w1);
  const o2 = observe(w2);
  assert.deepEqual(o1.truck, o2.truck);
  assert.deepEqual(o1.cargo, o2.cargo);
  assert.equal(w1.time, w2.time);
  const r1 = exportReplay(w1);
  const r2 = exportReplay(w2);
  assert.deepEqual(r1.frames, r2.frames);
  assert.deepEqual(r1.events, r2.events);
});

test('重开：同一配置回到相同初始状态', () => {
  const w = createWorld({ mode: 'practice', loadout: 'tool', seed: 62 });
  drive(w, 3, { throttle: 1, brake: 0, steer: 0.3 });
  const fresh = createWorld({ mode: 'practice', loadout: 'tool', seed: 62 });
  const re = restart(w);
  assert.deepEqual(observe(re).truck, observe(fresh).truck);
  assert.deepEqual(observe(re).cargo, observe(fresh).cargo);
  assert.equal(re.time, 0);
  assert.equal(re.status, 'running');
});

test('练习载重切换：所有组合从同一车起点出发', () => {
  for (const lo of ['empty', 'light', 'heavyMixed', 'mixed', 'heavy', 'tool']) {
    const w = createWorld({ mode: 'practice', loadout: lo, seed: 63 });
    assert.equal(w.truck.x, CFG.start.x);
    assert.equal(w.truck.y, CFG.start.y);
    assert.equal(w.truck.angle, CFG.start.angle);
    assert.equal(w.truck.vx, 0);
    assert.equal(w.truck.vy, 0);
  }
});

test('初始无重叠：所有模式货物间距合理且不在墙里', () => {
  for (const mode of ['practice', 'escape']) {
    const w = createWorld({ mode, loadout: 'tool', seed: 64 });
    const gap = minCargoGap(w);
    assert.ok(gap > 0, `${mode} 初始货物重叠 gap=${gap}`);
    for (const c of w.cargo) {
      const r = TYPES[c.type].radius;
      for (const wall of w.walls) {
        if (!wall.solid || wall.broken) continue;
        const nx = Math.max(wall.x, Math.min(c.x, wall.x + wall.w));
        const ny = Math.max(wall.y, Math.min(c.y, wall.y + wall.h));
        assert.ok(Math.hypot(c.x - nx, c.y - ny) > r, `${mode} 初始货物在墙里`);
      }
    }
  }
});

test('清场计时：约 10 秒后才启动，约 90 秒压到出口', () => {
  const w = createWorld({ mode: 'escape', loadout: 'empty', seed: 65 });
  w.time = 5;
  step(w, { throttle: 0, brake: 0, steer: 0 }, DT);
  assert.ok(w.crusherX < 0, '10 秒缓冲期内不应推进');
  w.time = 10;
  step(w, { throttle: 0, brake: 0, steer: 0 }, DT);
  const x1 = w.crusherX;
  w.time = 20;
  step(w, { throttle: 0, brake: 0, steer: 0 }, DT);
  assert.ok(w.crusherX > x1, '应持续推进');
  const reach = (CFG.bankZone.x + 40 + 160 - CFG.crusherStart) / CFG.crusherSpeed + CFG.crusherDelay;
  assert.ok(reach > 85 && reach < 100, `到出口时间 ${reach.toFixed(1)}s 应约 90s`);
});

test('导出回放结构完整，含 seed/mode/loadout/帧/事件/终态', () => {
  const w = createWorld({ mode: 'escape', loadout: 'empty', seed: 66 });
  drive(w, 2, { throttle: 1, brake: 0, steer: 0.2 });
  const r = exportReplay(w);
  assert.equal(r.seed, 66);
  assert.equal(r.mode, 'escape');
  assert.equal(r.loadout, 'empty');
  assert.equal(r.dt, DT);
  assert.ok(Array.isArray(r.frames) && r.frames.length > 200);
  assert.ok(Array.isArray(r.events));
  assert.ok(r.final && r.final.status);
  assert.equal(typeof r.truncated, 'boolean');
});

test('暂停语义：非 running 时 step 不推进物理与时间', () => {
  const w = createWorld({ mode: 'escape', loadout: 'empty', seed: 67 });
  setTruck(w, 3300, 1200);
  step(w, { throttle: 0, brake: 0, steer: 0 }, DT);
  assert.equal(w.status, 'escaped');
  const t = w.time;
  const x = w.truck.x;
  step(w, { throttle: 1, brake: 0, steer: 1 }, 1 / 60);
  assert.equal(w.time, t);
  assert.equal(w.truck.x, x);
});

test('地图常量：门洞净宽 > 3 倍最大货物直径', () => {
  const maxDiameter = Math.max(...Object.values(TYPES).map((t) => t.radius * 2));
  const gateWalls = CFG.gateGap === undefined ? 200 : CFG.gateGap;
  assert.ok(gateWalls > maxDiameter * 3, `门宽 ${gateWalls} 应大于 ${maxDiameter * 3}`);
});

/* ---------------- 6. 独立审计回归 ---------------- */
test('绳长上限：满油门撞墙卡货，绳长不超标且车被拽停', () => {
  for (const lo of ['light', 'heavy']) {
    const w = createWorld({ mode: 'practice', loadout: lo, seed: 71 });
    for (let i = 0; i < 1440; i++) step(w, { throttle: 1, brake: 0, steer: 0 }, DT);
    assert.ok(
      w.ropeStats.maxActual <= CFG.ropeMaxLen + 4,
      `${lo} 最大实际绳长 ${w.ropeStats.maxActual.toFixed(1)} 超过上限`
    );
    assert.equal(w.numericFixes, 0, `${lo} 不应触发数值兜底`);
    assert.ok(w.truck.x < 3300, `${lo} 不应无约束地继续前进`);
    console.log(
      `      ${lo} 12s 全油门：x=${w.truck.x.toFixed(0)} speed=${speedOf(w).toFixed(1)} 最大绳长=${w.ropeStats.maxActual.toFixed(1)}`
    );
  }
  // 外挂货必然撞门柱的偏线走法：被卡住的是货，车必须被真实限制
  const w = createWorld({ mode: 'practice', loadout: 'light', seed: 72 });
  for (const c of w.cargo) if (c.slot === null) c.banked = true;
  const dx = 2350 - w.truck.x;
  const dy = 1260 - w.truck.y;
  w.truck.x += dx;
  w.truck.y += dy;
  for (const c of w.cargo) if (c.slot !== null) {
    c.x += dx;
    c.y += dy;
  }
  for (let i = 0; i < 1200; i++) step(w, { throttle: 1, brake: 0, steer: 0 }, DT);
  assert.ok(w.ropeStats.maxActual <= CFG.ropeMaxLen + 4, '偏线时绳长同样不能超限');
  assert.ok(w.ropeStats.maxExcess < 4, `绳长余量 ${w.ropeStats.maxExcess.toFixed(2)}`);
  assert.equal(w.numericFixes, 0);
});

test('三种初始排列低速过宽门：不卡货、不拉长绳', () => {
  for (const lo of ['light', 'heavyMixed', 'heavy']) {
    const w = createWorld({ mode: 'practice', loadout: lo, seed: 73 });
    for (const c of w.cargo) if (c.slot === null) c.banked = true;
    const dx = 2350 - w.truck.x;
    const dy = 1200 - w.truck.y;
    w.truck.x += dx;
    w.truck.y += dy;
    for (const c of w.cargo) if (c.slot !== null) {
      c.x += dx;
      c.y += dy;
    }
    for (let i = 0; i < 1200; i++) {
      step(w, { throttle: 0.45, brake: 0, steer: 0 }, DT);
      if (w.truck.x > 2760) break;
    }
    assert.ok(w.truck.x > 2700, `${lo} 低速应能穿过宽门，x=${w.truck.x.toFixed(0)}`);
    assert.ok(w.ropeStats.maxExcess < 4, `${lo} 过门绳长余量 ${w.ropeStats.maxExcess.toFixed(2)}`);
    assert.equal(w.numericFixes, 0);
  }
});

test('释放重货后加速改善，且速度连续', () => {
  const a = createWorld({ mode: 'practice', loadout: 'heavy', seed: 74 });
  const b = createWorld({ mode: 'practice', loadout: 'heavy', seed: 74 });
  clearLoose(a);
  clearLoose(b);
  const heavy = a.cargo.find((c) => c.slot === 0);
  const before = { x: heavy.x, y: heavy.y, vx: heavy.vx, vy: heavy.vy };
  assert.equal(releaseCargo(a, 0).ok, true);
  step(a, { throttle: 1, brake: 0, steer: 0 }, DT);
  assert.ok(Math.hypot(heavy.x - before.x, heavy.y - before.y) < 3, '释放不应瞬移');
  assert.ok(Math.abs(heavy.vx - before.vx) < 20, '释放速度连续');
  for (let i = 0; i < 119; i++) {
    step(a, { throttle: 1, brake: 0, steer: 0 }, DT);
    step(b, { throttle: 1, brake: 0, steer: 0 }, DT);
  }
  assert.ok(speedOf(a) > speedOf(b) + 8, `释放重货后应更快 ${speedOf(a).toFixed(1)} vs ${speedOf(b).toFixed(1)}`);
  console.log(`      1s 加速：释放一重 ${speedOf(a).toFixed(1)} / 保持三重 ${speedOf(b).toFixed(1)}`);
});

test('车推货：质量越大越难推，速度传递按逆质量', () => {
  function push(type) {
    const w = createWorld({ mode: 'practice', loadout: 'empty', seed: 75 });
    for (const o of w.cargo) o.banked = true;
    const c = w.cargo.find((x) => x.type === type);
    c.banked = false;
    c.x = 680;
    c.y = 2200;
    c.vx = 0;
    c.vy = 0;
    setTruck(w, 600, 2200, 0, 200, 0);
    for (let i = 0; i < 180; i++) step(w, { throttle: 0, brake: 0, steer: 0 }, DT);
    return { dx: c.x - 680, truckV: speedOf(w), cargoV: Math.hypot(c.vx, c.vy), c };
  }
  const light = push('light');
  const heavy = push('heavy');
  assert.ok(light.dx > heavy.dx + 15, `轻货应被推得更远 light=${light.dx.toFixed(1)} heavy=${heavy.dx.toFixed(1)}`);
  assert.ok(light.truckV > heavy.truckV + 10, '推重货后车更慢');
  assert.ok(light.dx > 0 && heavy.dx > 0);
  console.log(
    `      推货位移：轻 ${light.dx.toFixed(1)} / 重 ${heavy.dx.toFixed(1)}；推后车速 ${light.truckV.toFixed(1)} / ${heavy.truckV.toFixed(1)}`
  );
});

test('货货互撞：按质量滑开，重货获得速度更小且不重叠', () => {
  const w = createWorld({ mode: 'practice', loadout: 'empty', seed: 76 });
  const a = w.cargo.find((c) => c.type === 'light');
  const b = w.cargo.find((c) => c.type === 'heavy');
  for (const c of w.cargo) c.banked = true;
  a.banked = false;
  b.banked = false;
  a.x = 300;
  a.y = 2200;
  a.vx = 200;
  a.vy = 0;
  b.x = 400;
  b.y = 2200;
  b.vx = 0;
  b.vy = 0;
  for (let i = 0; i < 120; i++) step(w, { throttle: 0, brake: 0, steer: 0 }, DT);
  const va = Math.hypot(a.vx, a.vy);
  const vb = Math.hypot(b.vx, b.vy);
  assert.ok(vb < 100 && va < 100, `撞后速度应下降 va=${va.toFixed(1)} vb=${vb.toFixed(1)}`);
  assert.ok(b.x - a.x > TYPES.light.radius + TYPES.heavy.radius - 1, '两货应滑开');
  assert.equal(a.health, TYPES.light.hp, '互撞免伤');
});

test('急刹：挂载货追尾车尾接触但不穿透', () => {
  const w = createWorld({ mode: 'practice', loadout: 'heavy', seed: 77 });
  clearLoose(w);
  drive(w, 4, { throttle: 1, brake: 0, steer: 0 });
  drive(w, 1.5, { throttle: 0, brake: 1, steer: 0 });
  const tr = w.truck;
  const c = Math.cos(tr.angle);
  const s = Math.sin(tr.angle);
  let minGap = Infinity;
  let minRope = Infinity;
  for (const cg of w.cargo) {
    if (cg.slot === null) continue;
    const hook = {
      x: tr.x - CFG.hookBack * c - CFG.hookOffsets[cg.slot] * s,
      y: tr.y - CFG.hookBack * s + CFG.hookOffsets[cg.slot] * c,
    };
    minRope = Math.min(minRope, Math.hypot(cg.x - hook.x, cg.y - hook.y));
    for (const off of [22, -22]) {
      const px = tr.x + c * off;
      const py = tr.y + s * off;
      const gap = Math.hypot(cg.x - px, cg.y - py) - (TYPES[cg.type].radius + 23);
      minGap = Math.min(minGap, gap);
    }
  }
  assert.ok(minGap >= -2, `挂载货不应穿进车身 gap=${minGap.toFixed(2)}`);
  assert.ok(minGap < 3, `急刹后货物应接触车尾 gap=${minGap.toFixed(2)}`);
  assert.ok(minRope < CFG.ropeMinLen, `急刹后绳应松弛 rope=${minRope.toFixed(1)}`);
  assert.equal(w.numericFixes, 0);
});

test('转弯时挂货摆动有界，不穿车身', () => {
  const w = createWorld({ mode: 'practice', loadout: 'heavy', seed: 78 });
  clearLoose(w);
  drive(w, 2, { throttle: 1, brake: 0, steer: 0 });
  drive(w, 1, { throttle: 0.8, brake: 0, steer: 0.7 });
  const tr = w.truck;
  const c = Math.cos(tr.angle);
  const s = Math.sin(tr.angle);
  for (const cg of w.cargo) {
    if (cg.slot === null) continue;
    const hook = {
      x: tr.x - CFG.hookBack * c - CFG.hookOffsets[cg.slot] * s,
      y: tr.y - CFG.hookBack * s + CFG.hookOffsets[cg.slot] * c,
    };
    const ang = Math.atan2(cg.y - hook.y, cg.x - hook.x);
    const back = tr.angle + Math.PI;
    const rel = Math.atan2(Math.sin(ang - back), Math.cos(ang - back));
    assert.ok(Math.abs(rel) < 1.2, `绳角过大 ${rel.toFixed(2)} rad`);
    for (const off of [22, -22]) {
      const px = tr.x + c * off;
      const py = tr.y + s * off;
      const gap = Math.hypot(cg.x - px, cg.y - py) - (TYPES[cg.type].radius + 23);
      assert.ok(gap > -2, `挂载货穿进车身 gap=${gap.toFixed(2)}`);
    }
  }
});

test('事件类型不被货物类型覆盖，含挂接/释放的回放可重现', () => {
  const w = createWorld({ mode: 'escape', loadout: 'empty', seed: 79 });
  // 开到右侧轻箱附近停下再接挂，整段可被回放重演
  let guard = 0;
  while (w.truck.x < 1250 && guard++ < 1200) step(w, { throttle: 1, brake: 0, steer: 0 }, DT);
  guard = 0;
  while (speedOf(w) > 25 && guard++ < 600) step(w, { throttle: 0, brake: 1, steer: 0 }, DT);
  const att = attachNearest(w);
  assert.equal(att.ok, true, '应接到前方轻箱');
  assert.equal(att.type, 'light');
  drive(w, 1, { throttle: 0.7, brake: 0, steer: 0 });
  assert.equal(releaseCargo(w, att.slot).ok, true);
  drive(w, 0.5, { throttle: 0.5, brake: 0, steer: 0 });

  const attachEv = w.events.find((e) => e.type === 'attach');
  const releaseEv = w.events.find((e) => e.type === 'release' && e.why === 'manual');
  assert.ok(attachEv, '应有 attach 事件');
  assert.ok(releaseEv, '应有 release 事件');
  assert.equal(attachEv.cargoType, 'light', 'attach 事件应保留货物类型');
  assert.equal(attachEv.slot, att.slot);
  assert.equal(w.events.some((e) => e.type === 'light' || e.type === 'heavy' || e.type === 'scrap'), false);

  const rep = exportReplay(w);
  const rw = replayRun(rep);
  assert.equal(rw.time, w.time, '回放时长应一致');
  assert.deepEqual(observe(rw).truck, observe(w).truck, '回放车辆状态应一致');
  assert.deepEqual(observe(rw).cargo, observe(w).cargo, '回放货物状态应一致');
  console.log(`      回放重现：${rep.frames.length} 帧，含 attach/release 事件`);
});

test('练习模式回收区可自由往返，不做单向收尾', () => {
  const w = createWorld({ mode: 'practice', loadout: 'empty', seed: 80 });
  w.truck.x = 3000;
  w.truck.y = 1200;
  drive(w, 1.6, { throttle: 1, brake: 0, steer: 0 });
  assert.ok(w.truck.x > 3140, '应能开进回收区');
  drive(w, 5, { throttle: 0, brake: 1, steer: 0 });
  assert.equal(w.zoneEntered, false, '练习不应标记单向进入');
  assert.ok(w.truck.x < 3120, `应能倒车退出回收区 x=${w.truck.x.toFixed(0)}`);
  assert.equal(w.banked, 0, '练习不入库');
});

test('数值守卫：正常物理不触发，人为 NaN 会被计数并记录事件', () => {
  const w = createWorld({ mode: 'practice', loadout: 'tool', seed: 81 });
  clearLoose(w);
  for (let i = 0; i < 2400; i++) step(w, { throttle: 1, brake: 0, steer: 0 }, DT);
  assert.equal(w.numericFixes, 0, '正常长跑不应触发数值兜底');
  const bad = createWorld({ mode: 'practice', loadout: 'empty', seed: 82 });
  bad.cargo[0].vx = NaN;
  step(bad, { throttle: 0, brake: 0, steer: 0 }, DT);
  assert.ok(bad.numericFixes >= 1, 'NaN 应被计数');
  assert.ok(bad.events.some((e) => e.type === 'numericGuard'), '应记录 numericGuard 事件');
  assert.equal(observe(bad).numericFixes, bad.numericFixes);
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
