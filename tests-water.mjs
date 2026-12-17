import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  CFG, TYPES, VERSION, createWorld, step, observe, valueOf,
  attachNearest, releaseCargo, restart, exportReplay
} from './engine.mjs';

const checks = [];
const metrics = {};
const dt = 1 / 120;
const idle = { throttle: 0, brake: 0, steer: 0 };
const forward = { throttle: 1, brake: 0, steer: 0 };

function test(name, run) {
  try {
    run();
    checks.push({ name, pass: true });
    console.log('PASS ' + name);
  } catch (error) {
    checks.push({ name, pass: false, error: error.message });
    console.log('FAIL ' + name + ' ' + error.message);
  }
}

function tick(world, seconds, input = idle) {
  for (let i = 0; i < Math.round(seconds / dt); i++) step(world, input, dt);
}

function lakeWorld(loadout = 'empty', right = 3000) {
  const world = createWorld({ mapId: 'fjord', mode: 'practice', loadout, layoutId: 0, seed: 19 });
  world.cargo = world.cargo.filter(cargo => cargo.slot !== null);
  world.props = [];
  world.walls = [{
    id: 'test-water', kind: 'water', x: 800, y: 200, w: right - 800, h: 2100,
    points: [[800, 200], [right, 200], [right, 2300], [800, 2300]],
    solid: true, broken: false
  }];
  const dx = 600 - world.truck.x;
  const dy = 1200 - world.truck.y;
  world.truck.x += dx;
  world.truck.y += dy;
  for (const cargo of world.cargo) {
    cargo.x += dx;
    cargo.y += dy;
  }
  return world;
}

function loose(world, type = 'light') {
  const source = createWorld({ mode: 'practice', mapId: 'yard', loadout: 'empty', layoutId: 0 });
  const cargo = source.cargo.find(item => item.type === type);
  assert.ok(cargo);
  Object.assign(cargo, { x: 900, y: 1200, vx: 0, vy: 0, slot: null });
  world.cargo = [cargo];
  Object.assign(world.truck, { x: 1500, y: 1500, vx: 0, vy: 0 });
  return cargo;
}

test('v0.5 keeps existing values while wet defaults to false', () => {
  assert.equal(VERSION, '0.6.0');
  for (const [type, value] of [['light', 100], ['heavy', 140], ['scrap', 30]]) {
    assert.equal(valueOf({ type, health: TYPES[type].hp }), value);
  }
});

test('normal forward input enters water and slows progressively', () => {
  const world = lakeWorld();
  let biggestSpeedDrop = 0;
  let previousSpeed = 0;
  for (let i = 0; i < 600; i++) {
    step(world, forward, dt);
    const speed = Math.hypot(world.truck.vx, world.truck.vy);
    biggestSpeedDrop = Math.max(biggestSpeedDrop, previousSpeed - speed);
    previousSpeed = speed;
  }
  assert.ok(world.truck.x > 900);
  assert.equal(world.truck.waterFraction, 1);
  assert.ok(previousSpeed > CFG.vmax * 0.75 && previousSpeed < CFG.vmax * 0.82);
  assert.ok(biggestSpeedDrop < 10, 'abrupt entry speed drop ' + biggestSpeedDrop);
  assert.equal(world.numericFixes, 0);
  metrics.waterSpeed = previousSpeed;
  metrics.biggestEntrySpeedDrop = biggestSpeedDrop;
});

test('driving out restores normal acceleration and dry cruising', () => {
  const world = lakeWorld('empty', 1200);
  let sawWater = false;
  for (let i = 0; i < 2400; i++) {
    step(world, forward, dt);
    if (world.truck.waterFraction > 0) sawWater = true;
    if (sawWater && world.truck.x > 1250 && world.truck.waterFraction === 0) break;
  }
  assert.ok(sawWater && world.truck.x > 1250);
  tick(world, 1, forward);
  assert.ok(Math.hypot(world.truck.vx, world.truck.vy) > CFG.vmax * 0.95);
});

test('cargo gets one persistent wet discount without water health damage', () => {
  const world = lakeWorld();
  const cargo = loose(world);
  step(world, idle, dt);
  assert.equal(cargo.wet, true);
  assert.equal(cargo.health, 100);
  assert.equal(valueOf(cargo), 75);
  Object.assign(cargo, { x: 700, y: 800, vx: 0, vy: 0 });
  tick(world, 30);
  assert.equal(cargo.waterFraction, 0);
  assert.equal(cargo.wet, true);
  assert.equal(valueOf(cargo), 75);
  Object.assign(cargo, { x: 900, y: 1200 });
  tick(world, 5);
  assert.equal(valueOf(cargo), 75);
  assert.equal(cargo.health, 100);
  assert.equal(world.events.filter(event => event.type === 'wet').length, 1);
});

test('wet discount multiplies damage tier and applies to all cargo kinds', () => {
  assert.equal(valueOf({ type: 'light', health: 50, wet: true }), 53);
  assert.equal(valueOf({ type: 'heavy', health: 100, wet: true }), 105);
  assert.equal(valueOf({ type: 'scrap', health: Infinity, wet: true }), 23);
  assert.equal(valueOf({ type: 'heavy', health: 0, wet: true }), 0);
});

test('truck immersion does not wet dry cargo on shore', () => {
  const world = lakeWorld();
  const cargo = loose(world);
  cargo.x = 700;
  Object.assign(world.truck, { x: 1000, y: 1200 });
  step(world, idle, dt);
  assert.equal(world.truck.waterFraction, 1);
  assert.equal(cargo.wet, false);
  assert.equal(valueOf(cargo), 100);
});

test('cargo immersion works while truck is on shore', () => {
  const world = lakeWorld();
  const cargo = loose(world);
  Object.assign(world.truck, { x: 700, y: 1200 });
  step(world, idle, dt);
  assert.equal(world.truck.waterFraction, 0);
  assert.equal(cargo.wet, true);
});

test('touching water with an edge gives drag before center becomes wet', () => {
  const world = lakeWorld();
  const cargo = loose(world);
  cargo.x = 792;
  step(world, idle, dt);
  assert.ok(cargo.waterFraction > 0);
  assert.equal(cargo.wet, false);
});

test('unhooking and rehooking through water preserve wet status', () => {
  const world = lakeWorld();
  const cargo = loose(world);
  Object.assign(world.truck, { x: 980, y: 1200, angle: 0 });
  step(world, idle, dt);
  const first = attachNearest(world);
  assert.equal(first.ok, true);
  releaseCargo(world, first.slot);
  assert.equal(attachNearest(world).ok, true);
  assert.equal(cargo.wet, true);
  assert.equal(valueOf(cargo), 75);
});

test('deposit uses the final wet damaged value exactly once', () => {
  const world = lakeWorld();
  const cargo = loose(world);
  cargo.wet = true;
  cargo.health = 50;
  world.mode = 'escape';
  const zone = CFG.bankZone;
  Object.assign(cargo, { x: zone.x + 80, y: zone.y + 140 });
  Object.assign(world.truck, { x: zone.x + 160, y: zone.y + 140 });
  step(world, idle, dt);
  assert.equal(world.status, 'escaped');
  assert.equal(world.banked, 53);
  tick(world, 4, forward);
  assert.equal(world.banked, 53);
});

test('same-layout restart creates dry cargo again', () => {
  const world = createWorld({ mode: 'practice', mapId: 'fjord', loadout: 'tool', seed: 7 });
  for (const cargo of world.cargo) cargo.wet = true;
  const again = restart(world);
  assert.equal(again.mapId, world.mapId);
  assert.equal(again.layoutId, world.layoutId);
  assert.equal(again.seed, world.seed);
  assert.ok(again.cargo.every(cargo => cargo.wet === false));
});

test('water does not become a safe zone against clearing', () => {
  const world = lakeWorld();
  Object.assign(world.truck, { x: 1000, y: 1200 });
  world.mode = 'escape';
  world.time = 40;
  step(world, idle, dt);
  assert.equal(world.status, 'caught');
  assert.equal(world.net, -50);
});

test('wet cargo may still be released continuously', () => {
  const world = lakeWorld('heavy');
  tick(world, 8, forward);
  const cargo = world.cargo.find(item => item.slot === 0);
  assert.ok(world.cargo.some(item => item.wet));
  assert.equal(world.numericFixes, 0);
  const before = [world.truck, ...world.cargo].map(body => [body.x, body.y, body.vx, body.vy]);
  releaseCargo(world, cargo.slot);
  assert.deepEqual([world.truck, ...world.cargo].map(body => [body.x, body.y, body.vx, body.vy]), before);
  metrics.heavyWaterSpeed = Math.hypot(world.truck.vx, world.truck.vy);
});

test('normal-input replay reproduces wet state and prices', () => {
  const world = createWorld({ mode: 'practice', mapId: 'fjord', layoutId: 0, loadout: 'tool', seed: 17 });
  for (let frame = 0; frame < 960; frame++) {
    if (frame === 400) releaseCargo(world, 0);
    step(world, { throttle: 1, brake: 0, steer: frame >= 240 && frame < 348 ? 1 : 0 }, dt);
  }
  assert.ok(world.cargo.some(cargo => cargo.wet), 'route must actually enter the lake');
  const replay = exportReplay(world);
  const rebuilt = createWorld({ mode: replay.mode, mapId: replay.mapId, layoutId: replay.layoutId, loadout: replay.loadout, seed: replay.seed });
  for (let frame = 0; frame < replay.frames.length; frame++) {
    for (const event of replay.events.filter(event => event.f === frame && event.type === 'release' && event.why === 'manual')) {
      releaseCargo(rebuilt, event.slot);
    }
    const [throttle, brake, steer] = replay.frames[frame];
    step(rebuilt, { throttle, brake, steer }, replay.dt);
  }
  assert.deepEqual(observe(rebuilt), observe(world));
});

const result = { at: new Date().toISOString(), passed: checks.every(check => check.pass), checks, metrics };
fs.writeFileSync(new URL('./qa/water-tests.json', import.meta.url), JSON.stringify(result, null, 2));
console.log(JSON.stringify({ passed: result.passed, count: checks.length, metrics }, null, 2));
if (!result.passed) process.exitCode = 1;
