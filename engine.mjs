// 拖着破烂逃命 —— 无 DOM 物理/规则引擎（Node 可直接导入）
// 固定时间步由调用方控制；step 内部再按 1/120 子步进。

import {
  MAPS as MAP_DATA,
  MAP_IDS as MAP_ID_LIST,
  DEFAULT_MAP as DEFAULT_MAP_ID,
  isMapId as isKnownMapId,
} from './maps.mjs';

export const VERSION = '0.6.0';
export const MAPS = MAP_DATA;
export const MAP_IDS = MAP_ID_LIST;
export const DEFAULT_MAP = DEFAULT_MAP_ID;
export function isMapId(v) {
  return isKnownMapId(v);
}

export const CFG = {
  mapW: 3600,
  mapH: 2400,

  truckLen: 80,
  truckWidth: 45,
  massTruck: 6,
  vmax: 240,
  reverseMax: 90,
  engineForce: 1440,
  brakeForce: 2600,
  reverseForce: 1600,
  drag: 0.35,
  wheelbase: 52,
  maxSteer: 0.46,
  steerRate: 9,
  lateralGrip: 8.2,

  hookBack: 44,
  hookOffsets: [-17, 0, 17],
  ropeMinLen: 72,
  ropeMaxLen: 104,
  ropeK: 105,
  ropeC: 13,
  ropeMaxPull: 620,
  solverIterations: 8,

  attachDist: 104,
  attachRelSpeed: 80,

  crusherStart: -160,
  crusherDelay: 10,
  crusherSpeed: 44,
  rescueFee: 50,

  damageSpeed: 100,
  damageCooldown: 0.32,
  fenceBreakSpeed: 185,
  numericEventCap: 8,
  waterSpeedFactor: 0.8,
  waterAccelerationFactor: 0.8,
  waterLimitDeceleration: 240,
  wetValueFactor: 0.75,

  gateGap: 200,
  bankZone: { x: 3120, y: 820, w: 400, h: 880 },
  start: { x: 420, y: 1250, angle: 0 },
};

export const TYPES = {
  light: { mass: 1, value: 100, radius: 22, len: 46, wid: 38, hp: 100, label: '轻箱' },
  heavy: { mass: 3, value: 140, radius: 27, len: 54, wid: 43, hp: 100, label: '重箱' },
  scrap: { mass: 3, value: 30, radius: 27, len: 54, wid: 46, hp: Infinity, label: '废铁' },
};

export const LOADOUTS = {
  empty: [],
  light: ['light', 'light', 'light'],
  heavyMixed: ['heavy', 'light', 'light'],
  mixed: ['heavy', 'heavy', 'light'],
  heavy: ['heavy', 'heavy', 'heavy'],
  tool: ['scrap', 'light', 'heavy'],
};

export const PROP_TYPES = {
  rubble: { radius: 30, mass: Infinity, static: true, label: '碎石堆' },
  barrel: { radius: 18, mass: 1.2, static: false, label: '油桶' },
  cone: { radius: 13, mass: 0.3, static: false, label: '路锥' },
  pine: { radius: 34, mass: Infinity, static: true, label: '松树' },
  snowpine: { radius: 36, mass: Infinity, static: true, label: '雪松' },
};

const LAYOUT_SALT = { yard: 0x9e3779b9, loop: 0x85ebca6b, warehouses: 0xc2b2ae35, fjord: 0x27d4eb2f };

export function normalizeSeed(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return 1;
  return Math.trunc(n);
}

// 由地图 + seed 稳定选出布局 0..2；同图同 seed 永远相同。
export function layoutForSeed(mapId, seed) {
  const id = isMapId(mapId) ? mapId : DEFAULT_MAP;
  let x = (normalizeSeed(seed) >>> 0) ^ LAYOUT_SALT[id];
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d) >>> 0;
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b) >>> 0;
  x = (x ^ (x >>> 16)) >>> 0;
  return x % 3;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return function rand() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function len(x, y) {
  return Math.sqrt(x * x + y * y);
}

function normAngle(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export function tierOf(health, base) {
  if (base === Infinity) return 1;
  if (health >= 70) return 1;
  if (health >= 35) return 0.7;
  if (health > 0) return 0.4;
  return 0;
}

export function valueOf(cargo) {
  if (cargo.banked) return 0;
  const base = TYPES[cargo.type].value;
  const moisture = cargo.wet ? CFG.wetValueFactor : 1;
  return Math.round(base * tierOf(cargo.health, TYPES[cargo.type].hp) * moisture);
}

export function makeWalls(mapId = DEFAULT_MAP, extraWalls = []) {
  const id = isMapId(mapId) ? mapId : DEFAULT_MAP;
  const defs = MAPS[id].walls.concat(extraWalls);
  return defs.map((w, i) => {
    const out = {
      id: 'w' + i,
      x: w.x,
      y: w.y,
      w: w.w,
      h: w.h,
      kind: w.kind,
      tint: w.tint || 0,
      broken: false,
      solid: true,
      points: null,
    };
    if (Array.isArray(w.points) && w.points.length >= 3) {
      // 低顶点地形：points 是唯一几何来源，包围盒只用于快速排除。
      const pts = w.points.map((p) => [p[0], p[1]]);
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const [px, py] of pts) {
        if (px < minX) minX = px;
        if (px > maxX) maxX = px;
        if (py < minY) minY = py;
        if (py > maxY) maxY = py;
      }
      out.points = pts;
      out.x = minX;
      out.y = minY;
      out.w = maxX - minX;
      out.h = maxY - minY;
    }
    return out;
  });
}

function buildProp(id, def) {
  const t = PROP_TYPES[def.kind] || PROP_TYPES.cone;
  return {
    id,
    kind: def.kind,
    x: def.x,
    y: def.y,
    vx: 0,
    vy: 0,
    radius: t.radius,
    mass: t.mass,
    static: t.static,
    crushed: false,
    rot: Number.isFinite(def.rot) ? def.rot : 0,
    spin: 0,
    waterFraction: 0,
  };
}

function buildCargo(id, type, x, y) {
  return {
    id,
    type,
    x,
    y,
    vx: 0,
    vy: 0,
    angle: 0,
    spin: 0,
    slot: null,
    ropeLen: 0,
    health: TYPES[type].hp,
    banked: false,
    crushed: false,
    dead: false,
    lastHit: -10,
    wet: false,
    waterFraction: 0,
  };
}

function hookWorld(truck, slot) {
  const c = Math.cos(truck.angle);
  const s = Math.sin(truck.angle);
  const lx = -CFG.hookBack;
  const ly = CFG.hookOffsets[slot] || 0;
  return { x: truck.x + lx * c - ly * s, y: truck.y + lx * s + ly * c };
}

function freeSlot(world) {
  const used = new Set();
  for (const c of world.cargo) if (c.slot !== null) used.add(c.slot);
  for (let i = 0; i < 3; i++) if (!used.has(i)) return i;
  return -1;
}

export function loadMass(world) {
  let m = 0;
  for (const c of world.cargo) {
    if (c.slot !== null && !c.crushed && !c.dead) m += TYPES[c.type].mass;
  }
  return m;
}

function buildWorldForLayout(mode, loadout, seed, mapId, layoutId) {
  const map = MAPS[mapId];
  const layout = map.layouts[layoutId];
  const world = {
    version: VERSION,
    mode,
    loadout,
    seed,
    mapId,
    mapName: map.name,
    layoutId,
    layoutName: layout.name,
    layoutFallback: false,
    time: 0,
    status: 'running',
    truck: {
      x: CFG.start.x,
      y: CFG.start.y,
      vx: 0,
      vy: 0,
      angle: CFG.start.angle,
      steer: 0,
      brakeHold: 0,
      waterFraction: 0,
    },
    cargo: [],
    props: [],
    walls: makeWalls(mapId, layout.extraWalls || []),
    crusherActive: mode === 'escape',
    crusherX: mode === 'escape' ? CFG.crusherStart : -100000,
    banked: 0,
    bankedCount: 0,
    rescueFee: 0,
    net: 0,
    accelTime: null,
    accelRunning: false,
    accelStartedAt: null,
    accelInvalidated: false,
    zoneEntered: false,
    numericFixes: 0,
    numericEvents: 0,
    impactTimes: {},
    ropeStats: { maxActual: 0, maxExcess: 0 },
    events: [],
    eventSeq: 0,
    replay: { dt: 1 / 120, frames: [], events: [], cap: 36000, truncated: false },
    nextCargoId: 1,
    nextPropId: 1,
  };

  const addCargo = (type, x, y) => {
    const c = buildCargo(world.nextCargoId++, type, x, y);
    world.cargo.push(c);
    return c;
  };
  const addProp = (def) => {
    const p = buildProp('p' + world.nextPropId++, def);
    world.props.push(p);
    return p;
  };

  for (const def of layout.props) addProp(def);

  if (mode === 'escape') {
    for (const e of layout.escapeCargo) addCargo(e.type, e.x, e.y);
  } else {
    for (const e of layout.practiceLoose) addCargo(e.type, e.x, e.y);
    const types = LOADOUTS[loadout];
    const spots = [
      { x: 286, y: 1193 },
      { x: 286, y: 1250 },
      { x: 286, y: 1307 },
    ];
    for (let i = 0; i < types.length; i++) {
      const c = addCargo(types[i], spots[i].x, spots[i].y);
      c.slot = i;
      c.angle = 0;
      const hook = hookWorld(world.truck, i);
      c.ropeLen = clamp(len(c.x - hook.x, c.y - hook.y), CFG.ropeMinLen, CFG.ropeMaxLen);
    }
  }
  return world;
}

export function createWorld(opts = {}) {
  const mode = opts.mode === 'escape' ? 'escape' : 'practice';
  const loadout = mode === 'escape' ? 'empty' : (LOADOUTS[opts.loadout] ? opts.loadout : 'tool');
  const mapId = isMapId(opts.mapId) ? opts.mapId : DEFAULT_MAP;
  const seed = normalizeSeed(opts.seed);
  const requested = Number.isInteger(opts.layoutId) ? clamp(opts.layoutId, 0, 2) : layoutForSeed(mapId, seed);

  // 预设布局都应在生成时通过几何检查；万一失败，限次退到其它已验证预设，
  // 结果仍由 mapId+seed 唯一决定，不会删除障碍或货物来“通过”。
  const candidates = [requested, (requested + 1) % 3, (requested + 2) % 3];
  for (const lid of candidates) {
    const w = buildWorldForLayout(mode, loadout, seed, mapId, lid);
    const v = validateLayout(w);
    w.validation = v;
    if (v.ok) {
      w.layoutFallback = lid !== requested;
      pushEvent(w, 'start', {
        mode, loadout, seed, mapId, layoutId: lid, mapName: w.mapName,
      });
      return w;
    }
  }
  const safeWorld = buildWorldForLayout(mode, loadout, seed, DEFAULT_MAP, 0);
  safeWorld.validation = validateLayout(safeWorld);
  if (!safeWorld.validation.ok) {
    throw new Error('地图布局未通过安全检查');
  }
  safeWorld.layoutFallback = true;
  safeWorld.requestedMapId = mapId;
  pushEvent(safeWorld, 'start', {
    mode, loadout, seed, mapId: DEFAULT_MAP, layoutId: 0, mapName: safeWorld.mapName,
  });
  return safeWorld;
}

function rectsOverlap(a, b, pad = 0) {
  return (
    a.x - pad < b.x + b.w &&
    a.x + a.w + pad > b.x &&
    a.y - pad < b.y + b.h &&
    a.y + a.h + pad > b.y
  );
}

// 初始布局几何验收：越界、穿墙、实体重叠、禁放区、基地走廊扫掠宽度。
// 只读取世界几何，不改动任何实体；返回 {ok, errors}。
export function validateLayout(world) {
  const errors = [];
  const map = MAPS[world.mapId];
  if (!map || !map.layouts[world.layoutId]) return { ok: false, errors: ['unknown-mapid-or-layout'] };
  const solid = world.walls.filter((w) => w.solid && !w.broken);
  const bodies = [{ label: 'truck', x: world.truck.x, y: world.truck.y, r: 30 }];
  for (const c of world.cargo) {
    bodies.push({ label: 'cargo#' + c.id + ':' + c.type, x: c.x, y: c.y, r: TYPES[c.type].radius });
  }
  for (const p of world.props) {
    bodies.push({ label: 'prop#' + p.id + ':' + p.kind, x: p.x, y: p.y, r: p.radius });
  }

  for (const b of bodies) {
    if (
      b.x - b.r < 50 ||
      b.x + b.r > CFG.mapW - 60 ||
      b.y - b.r < 50 ||
      b.y + b.r > CFG.mapH - 50
    ) {
      errors.push(b.label + ' 越界');
    }
    for (const w of solid) {
      if (circleRect(b.x, b.y, b.r, w)) errors.push(b.label + ' 穿墙 ' + w.id);
    }
  }

  for (let i = 0; i < bodies.length; i++) {
    for (let j = i + 1; j < bodies.length; j++) {
      const a = bodies[i];
      const b = bodies[j];
      if (len(a.x - b.x, a.y - b.y) < a.r + b.r + 2) {
        errors.push(a.label + ' 与 ' + b.label + ' 重叠');
      }
    }
  }

  for (const p of world.props) {
    for (const z of map.noSpawn) {
      if (rectsOverlap({ x: p.x - p.radius, y: p.y - p.radius, w: p.radius * 2, h: p.radius * 2 }, z)) {
        errors.push('prop#' + p.id + ':' + p.kind + ' 落入禁放区 ' + z.label);
      }
    }
  }
  for (const w of map.layouts[world.layoutId].extraWalls || []) {
    for (const z of map.noSpawn) {
      if (rectsOverlap(w, z)) errors.push('附加墙 ' + w.kind + ' 压住禁放区 ' + z.label);
    }
  }

  // 走廊：用“半径 half 的圆沿折线扫掠”判定，而不是点连通。
  for (const cor of map.corridors) {
    let bad = false;
    for (let s = 0; s < cor.pts.length - 1 && !bad; s++) {
      const [x1, y1] = cor.pts[s];
      const [x2, y2] = cor.pts[s + 1];
      const segLen = len(x2 - x1, y2 - y1);
      const n = Math.max(1, Math.ceil(segLen / 10));
      for (let k = 0; k <= n; k++) {
        const x = x1 + ((x2 - x1) * k) / n;
        const y = y1 + ((y2 - y1) * k) / n;
        for (const w of solid) {
          if (circleRect(x, y, cor.half, w)) {
            errors.push('走廊被 ' + w.id + '(' + w.kind + ') 占据 @ ' + Math.round(x) + ',' + Math.round(y));
            bad = true;
            break;
          }
        }
        if (bad) break;
        for (const p of world.props) {
          if (len(x - p.x, y - p.y) < cor.half + p.radius + 4) {
            errors.push('走廊被 prop#' + p.id + ':' + p.kind + ' 侵入 @ ' + Math.round(x) + ',' + Math.round(y));
            bad = true;
            break;
          }
        }
        if (bad) break;
      }
    }
  }

  return { ok: errors.length === 0, errors };
}

function pushEvent(world, type, data = {}) {
  const ev = { seq: ++world.eventSeq, t: Math.round(world.time * 1000) / 1000, ...data };
  // 事件类型永远以调用方传入的 type 为准，避免 payload 里的 type 字段覆盖
  ev.type = type;
  world.events.push(ev);
  if (world.events.length > 200) world.events.shift();
  // 碰撞音由物理输入重放自然再生，不占用接挂/释放等操作事件的记录容量。
  if (type !== 'impact' && type !== 'waterEnter') {
    if (world.replay.events.length < 4000) world.replay.events.push({ f: world.replay.frames.length, ...ev });
    else world.replay.truncated = true;
  }
  return ev;
}
function sanitizeInput(input) {
  const inp = input || {};
  return {
    throttle: clamp(Number(inp.throttle) || 0, 0, 1),
    brake: clamp(Number(inp.brake) || 0, 0, 1),
    steer: clamp(Number(inp.steer) || 0, -1, 1),
  };
}

export function step(world, input, dt) {
  if (!world || world.status !== 'running') return world;
  const delta = clamp(Number(dt) || 0, 0, 0.05);
  if (delta <= 0) return world;
  const inp = sanitizeInput(input);

  if (world.replay.frames.length < world.replay.cap) {
    world.replay.frames.push([
      Math.round(inp.throttle * 1000) / 1000,
      Math.round(inp.brake * 1000) / 1000,
      Math.round(inp.steer * 1000) / 1000,
    ]);
  } else {
    world.replay.truncated = true;
  }

  const subs = Math.min(8, Math.max(1, Math.ceil(delta / (1 / 120))));
  const h = delta / subs;
  for (let i = 0; i < subs && world.status === 'running'; i++) {
    substep(world, inp, h);
  }

  // 清场前沿
  if (world.mode === 'escape' && world.status === 'running') {
    const t = Math.max(0, world.time - CFG.crusherDelay);
    world.crusherX = CFG.crusherStart + t * CFG.crusherSpeed;
    consumeByCrusher(world);
  }

  // 终态判定
  if (world.status === 'running') checkEnd(world);

  return world;
}

function guardNumeric(world) {
  let fixes = 0;
  const fix = (o, keys) => {
    for (const k of keys) {
      if (!Number.isFinite(o[k])) {
        o[k] = 0;
        fixes++;
      }
    }
  };
  fix(world.truck, ['x', 'y', 'vx', 'vy', 'angle', 'steer', 'brakeHold']);
  for (const c of world.cargo) fix(c, ['x', 'y', 'vx', 'vy', 'angle', 'spin']);
  for (const p of world.props) fix(p, ['x', 'y', 'vx', 'vy', 'rot', 'spin']);
  if (fixes > 0) {
    // 非有限值属于物理异常，显式记录，测试据此断言“从未触发”
    world.numericFixes += fixes;
    if (world.numericEvents < CFG.numericEventCap) {
      world.numericEvents++;
      pushEvent(world, 'numericGuard', { count: fixes });
    }
  }
  return fixes;
}

function substep(world, inp, h) {
  world.time += h;
  world._lastThrottle = inp.throttle;
  world._lastBrake = inp.brake;
  world.feedbackStep = h;
  for (const cargo of world.cargo) cargo.ropeImpulse = 0;
  updateWaterState(world);
  driveTruck(world, inp, h);
  integrateCargo(world, h);
  integrateProps(world, h);
  pullCargo(world, h);
  solveContacts(world);
  clampBodySpeeds(world);
  recordRopeStats(world);
  guardNumeric(world);
  updateWaterState(world);
  updateAccelClock(world, h);
}

// Presentation-only entry latch: boundary jitter cannot retrigger it every substep.
function recordWaterEntry(world, body, id) {
  if (!body.waterFraction) body.waterContact = false;
  if (body.waterFraction < 0.4 || body.waterContact) return;
  body.waterContact = true;
  if (world.time - (body.lastWaterEntry ?? -Infinity) < 0.55) return;
  body.lastWaterEntry = world.time;
  pushEvent(world, 'waterEnter', { id, x: body.x, y: body.y, angle: body.angle,
    intensity: clamp(len(body.vx, body.vy) / CFG.vmax, 0.15, 1) });
}

function waterContains(waters, x, y) {
  return waters.some(water => {
    if (x < water.x || x > water.x + water.w || y < water.y || y > water.y + water.h) return false;
    return water.points ? pointInPolygon(x, y, water.points) : true;
  });
}

function sampledWaterFraction(waters, body, front, side) {
  const angle = body.angle || 0;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  let immersed = 0;
  for (const [forward, lateral] of [[0, 0], [front, 0], [-front, 0], [0, side], [0, -side]]) {
    const x = body.x + forward * cos - lateral * sin;
    const y = body.y + forward * sin + lateral * cos;
    if (waterContains(waters, x, y)) immersed++;
  }
  return immersed / 5;
}

function updateWaterState(world) {
  const waters = world.walls.filter(wall => wall.kind === 'water' && !wall.broken);
  const truck = world.truck;
  if (waters.length === 0) {
    truck.waterFraction = 0;
    for (const cargo of world.cargo) cargo.waterFraction = 0;
    for (const prop of world.props) prop.waterFraction = 0;
    return;
  }
  truck.waterFraction = sampledWaterFraction(waters, truck, 27, 17);
  recordWaterEntry(world, truck, 'truck');
  let loadedWater = truck.waterFraction > 0;
  for (const cargo of world.cargo) {
    if (cargo.banked || cargo.crushed) {
      cargo.waterFraction = 0;
      continue;
    }
    const sampleRadius = TYPES[cargo.type].radius * 0.65;
    cargo.waterFraction = sampledWaterFraction(waters, cargo, sampleRadius, sampleRadius);
    recordWaterEntry(world, cargo, 'cargo:' + cargo.id);
    if (cargo.slot !== null && cargo.waterFraction > 0) loadedWater = true;
    if (!cargo.wet && waterContains(waters, cargo.x, cargo.y)) {
      const beforeValue = valueOf(cargo);
      cargo.wet = true;
      pushEvent(world, 'wet', { id: cargo.id, cargoType: cargo.type, beforeValue, value: valueOf(cargo) });
    }
  }
  for (const prop of world.props) {
    prop.waterFraction = prop.static || prop.crushed ? 0 : sampledWaterFraction(waters, prop, prop.radius * 0.65, prop.radius * 0.65);
  }
  if (loadedWater && world.mode === 'practice' && world.accelTime === null) {
    world.accelInvalidated = true;
    world.accelRunning = false;
  }
}

function driveTruck(world, inp, h) {
  const tr = world.truck;
  const m = CFG.massTruck + loadMass(world);
  // 引擎冲量只作用在车体上；拖挂负载的惯性由绳索约束自然传递，
  // 避免“按总重加速 + 绳子再按质量分配”造成双重减速。
  const mBody = CFG.massTruck;
  const c = Math.cos(tr.angle);
  const s = Math.sin(tr.angle);
  const rx = -s;
  const ry = c;
  let vf = tr.vx * c + tr.vy * s;
  let vl = tr.vx * rx + tr.vy * ry;
  const immersion = tr.waterFraction || 0;
  const waterLimit = 1 - (1 - CFG.waterSpeedFactor) * immersion;
  const forwardLimit = CFG.vmax * waterLimit;
  const reverseLimit = CFG.reverseMax * waterLimit;
  const accelerationFactor = 1 - (1 - CFG.waterAccelerationFactor) * immersion;

  tr.steer += (inp.steer * CFG.maxSteer - tr.steer) * Math.min(1, CFG.steerRate * h);

  if (inp.throttle > 0.01) {
    if (vf < forwardLimit) vf = Math.min(forwardLimit, vf + (CFG.engineForce * accelerationFactor * inp.throttle * h) / mBody);
  }
  if (inp.brake > 0.01) {
    if (vf > 0.5) {
      // 制动按整车质量计：绳只拉不推，重货靠惯性拖长刹停距离（设计目标）
      vf -= (CFG.brakeForce * inp.brake * h) / m;
      if (vf < 0) vf = 0;
      tr.brakeHold = 0;
    } else {
      // 停稳后先顿一下再倒车，避免轻点制动就倒冲
      tr.brakeHold += h;
      if (tr.brakeHold > 0.12) {
        if (vf > -reverseLimit) vf = Math.max(-reverseLimit, vf - (CFG.reverseForce * accelerationFactor * inp.brake * h) / m);
        else if (immersion === 0) vf = -CFG.reverseMax;
      }
    }
  } else {
    tr.brakeHold = 0;
  }
  if (inp.throttle < 0.01 && inp.brake < 0.01) {
    const drag = CFG.drag * h + 6 * h / Math.max(1, Math.abs(vf));
    vf *= Math.exp(-CFG.drag * h);
    const roll = 10 * h * Math.sign(vf);
    if (Math.abs(vf) < Math.abs(roll)) vf = 0;
    else vf -= roll;
    void drag;
  }
  // 只消除超过涉水限速的部分，入水时平滑减速；起步阶段不叠加额外水阻。
  const speedLimit = vf < 0 ? reverseLimit : forwardLimit;
  if (immersion > 0 && Math.abs(vf) > speedLimit) {
    const reduction = Math.min(Math.abs(vf) - speedLimit, CFG.waterLimitDeceleration * immersion * h);
    vf -= Math.sign(vf) * reduction;
  }

  // 侧向抓地：载重越大抓地越弱但仍可驾驶
  const grip = CFG.lateralGrip / (1 + 0.028 * Math.max(0, m - CFG.massTruck));
  vl *= Math.exp(-grip * h);
  vl = clamp(vl, -120, 120);

  // 转向（低/倒车速度自然生效）
  const loadTurn = 1 / (1 + 0.03 * Math.max(0, m - CFG.massTruck));
  const speedUnder = 1 / (1 + Math.pow(Math.abs(vf) / 430, 2));
  let yaw = (vf / CFG.wheelbase) * Math.tan(tr.steer) * loadTurn * speedUnder;
  yaw = clamp(yaw, -1.9, 1.9);
  tr.angle = normAngle(tr.angle + yaw * h);

  // 绳子对车的反作用力在 pullCargo 中按逆质量施加，这里不再重复改 tr.vx/vy
  // （此前先加 tug 再用局部 vf/vl 覆盖，平移牵引实际丢失）

  // 限速与重组
  const c2 = Math.cos(tr.angle);
  const s2 = Math.sin(tr.angle);
  let vfx = c2 * vf + -s2 * vl;
  let vfy = s2 * vf + c2 * vl;
  const sp = len(vfx, vfy);
  if (sp > CFG.vmax) {
    vfx = (vfx / sp) * CFG.vmax;
    vfy = (vfy / sp) * CFG.vmax;
  }
  tr.vx = vfx;
  tr.vy = vfy;
  tr.x += tr.vx * h;
  tr.y += tr.vy * h;

  // 单向回收区：仅撤离模式生效，练习可自由往返
  const z = CFG.bankZone;
  if (world.mode === 'escape' && world.zoneEntered) {
    const minX = z.x + 12;
    if (tr.x < minX) {
      tr.x = minX;
      if (tr.vx < 0) tr.vx = 0;
    }
  }
}

function pullCargo(world, h) {
  const tr = world.truck;
  const mTruck = CFG.massTruck;
  for (const cg of world.cargo) {
    if (cg.slot === null || cg.crushed || cg.dead || cg.banked) continue;
    const hook = hookWorld(tr, cg.slot);
    const dx = cg.x - hook.x;
    const dy = cg.y - hook.y;
    const d = len(dx, dy);
    if (d <= cg.ropeLen) continue;
    const nx = dx / (d || 1);
    const ny = dy / (d || 1);
    const stretch = d - cg.ropeLen;
    const rel = (cg.vx - tr.vx) * nx + (cg.vy - tr.vy) * ny;
    let F = CFG.ropeK * stretch + CFG.ropeC * rel;
    if (F <= 0) continue;
    if (F > CFG.ropeMaxPull) F = CFG.ropeMaxPull;
    cg.ropeImpulse = (cg.ropeImpulse || 0) + F * h;
    // 同一张力按逆质量分配：轻货先被拉动，重货反过来拖慢车
    const mc = TYPES[cg.type].mass;
    cg.vx -= (F / mc) * nx * h;
    cg.vy -= (F / mc) * ny * h;
    tr.vx += (F / mTruck) * nx * h;
    tr.vy += (F / mTruck) * ny * h;
    cg.spin += (nx * cg.vy - ny * cg.vx) * 0.0006 * h;
  }
}

function integrateCargo(world, h) {
  const tr = world.truck;
  for (const cg of world.cargo) {
    if (cg.banked || cg.crushed) continue;
    const towed = cg.slot !== null && !cg.dead;
    const drag = towed ? 0.12 : 0.75;
    cg.vx *= Math.exp(-drag * h);
    cg.vy *= Math.exp(-drag * h);
    const sp = len(cg.vx, cg.vy);
    if (sp > 460) {
      cg.vx = (cg.vx / sp) * 460;
      cg.vy = (cg.vy / sp) * 460;
    }
    cg.x += cg.vx * h;
    cg.y += cg.vy * h;
    cg.angle = normAngle(cg.angle + cg.spin * h);
    cg.spin *= Math.exp(-2.6 * h);

    // 未拖挂时缓慢转向运动方向，视觉更自然
    if (!towed && sp > 35) {
      const want = Math.atan2(cg.vy, cg.vx);
      const diff = normAngle(want - cg.angle);
      cg.angle = normAngle(cg.angle + diff * Math.min(1, 2.2 * h));
    }
  }
  void tr;
}

function integrateProps(world, h) {
  for (const p of world.props) {
    if (p.crushed) continue;
    if (p.static) {
      p.vx = 0;
      p.vy = 0;
      continue;
    }
    const drag = 2.1;
    p.vx *= Math.exp(-drag * h);
    p.vy *= Math.exp(-drag * h);
    const sp = len(p.vx, p.vy);
    if (sp > 500) {
      p.vx = (p.vx / sp) * 500;
      p.vy = (p.vy / sp) * 500;
    }
    p.x += p.vx * h;
    p.y += p.vy * h;
    p.rot = normAngle(p.rot + p.spin * h);
    p.spin *= Math.exp(-2.4 * h);
  }
}

const TRUCK_CIRCLES = [22, -22];
const TRUCK_CIRCLE_R = 23;

function truckInvMass() {
  return 1 / CFG.massTruck;
}

function solveContacts(world) {
  for (let it = 0; it < CFG.solverIterations; it++) {
    resolveTruckWalls(world);
    resolveCargoWalls(world);
    resolvePropWalls(world);
    solveRopes(world);
    resolveCargoCargo(world);
    resolveCargoProps(world);
    resolvePropProps(world);
    resolveCargoTruck(world);
    resolveTruckProps(world);
  }
  // 收尾：保证最后一轮冲量没有把任何刚体留在墙里或压进场景实体
  resolveTruckWalls(world);
  resolveCargoWalls(world);
  resolvePropWalls(world);
  resolveTruckProps(world);
  resolveTruckWalls(world);
}

function resolveTruckWalls(world) {
  const tr = world.truck;
  const c = Math.cos(tr.angle);
  const s = Math.sin(tr.angle);
  for (const off of TRUCK_CIRCLES) {
    for (const w of world.walls) {
      if (!w.solid || w.broken || w.kind === 'water') continue;
      const px = tr.x + c * off;
      const py = tr.y + s * off;
      const res = circleRect(px, py, TRUCK_CIRCLE_R, w);
      if (!res) continue;
      tr.x += res.nx * res.depth;
      tr.y += res.ny * res.depth;
      const vn = tr.vx * res.nx + tr.vy * res.ny;
      if (vn < 0) {
        recordImpact(world, 'truck', w.id, -vn, w.kind, px + res.nx * (res.depth - TRUCK_CIRCLE_R), py + res.ny * (res.depth - TRUCK_CIRCLE_R), res.nx, res.ny);
        tr.vx -= vn * res.nx * 1.05;
        tr.vy -= vn * res.ny * 1.05;
        tr.vx *= 0.9;
        tr.vy *= 0.9;
      }
    }
  }
}

function resolveCargoWalls(world) {
  for (const cg of world.cargo) {
    if (cg.banked || cg.crushed) continue;
    const r = TYPES[cg.type].radius;
    for (const w of world.walls) {
      if (!w.solid || w.broken || w.kind === 'water') continue;
      const res = circleRect(cg.x, cg.y, r, w);
      if (!res) continue;
      cg.x += res.nx * res.depth;
      cg.y += res.ny * res.depth;
      const vn = cg.vx * res.nx + cg.vy * res.ny;
      if (vn < 0) {
        const impact = -vn;
        recordImpact(world, 'cargo:' + cg.id, w.id, impact, w.kind, cg.x - res.nx * r, cg.y - res.ny * r, res.nx, res.ny);
        cg.vx -= vn * res.nx * 1.08;
        cg.vy -= vn * res.ny * 1.08;
        cg.vx *= 0.94;
        cg.vy *= 0.94;
        handleImpact(world, cg, impact, w);
      }
    }
  }
}

function resolvePropWalls(world) {
  for (const p of world.props) {
    if (p.static || p.crushed) continue;
    for (const w of world.walls) {
      if (!w.solid || w.broken || w.kind === 'water') continue;
      const res = circleRect(p.x, p.y, p.radius, w);
      if (!res) continue;
      p.x += res.nx * res.depth;
      p.y += res.ny * res.depth;
      const vn = p.vx * res.nx + p.vy * res.ny;
      if (vn < 0) {
        recordImpact(world, 'prop:' + p.id, w.id, -vn, w.kind, p.x - res.nx * p.radius, p.y - res.ny * p.radius, res.nx, res.ny);
        p.vx -= vn * res.nx * 1.18;
        p.vy -= vn * res.ny * 1.18;
        p.vx *= 0.9;
        p.vy *= 0.9;
        p.spin += (res.nx * p.vy - res.ny * p.vx) * 0.0006;
      }
    }
  }
}

function propState(p) {
  return p.static ? { w: 0, mass: Infinity } : { w: 1 / p.mass, mass: p.mass };
}

function resolveCargoProps(world) {
  for (const cg of world.cargo) {
    if (cg.banked || cg.crushed) continue;
    const mc = TYPES[cg.type].mass;
    const ra = TYPES[cg.type].radius;
    for (const p of world.props) {
      if (p.crushed) continue;
      const ps = propState(p);
      const dx = p.x - cg.x;
      const dy = p.y - cg.y;
      const d = len(dx, dy);
      const min = ra + p.radius;
      if (d >= min || d < 0.0001) continue;
      const nx = dx / d;
      const ny = dy / d;
      const depth = min - d;
      const wC = 1 / mc;
      const total = wC + ps.w;
      cg.x -= nx * depth * (wC / total);
      cg.y -= ny * depth * (wC / total);
      p.x += nx * depth * (ps.w / total);
      p.y += ny * depth * (ps.w / total);
      const rel = (p.vx - cg.vx) * nx + (p.vy - cg.vy) * ny;
      if (rel < 0) {
        const e = 0.08;
        const j = (-(1 + e) * rel) / total;
        cg.vx -= nx * j * wC;
        cg.vy -= ny * j * wC;
        if (ps.w > 0) {
          p.vx += nx * j * ps.w;
          p.vy += ny * j * ps.w;
          p.spin += (nx * p.vy - ny * p.vx) * 0.0005;
        }
        const impact = -rel;
        recordImpact(world, 'cargo:' + cg.id, 'prop:' + p.id, impact, p.kind, cg.x + nx * ra, cg.y + ny * ra, -nx, -ny);
        // 可推轻物的有效冲量按质量比折算，避免轻路锥碰出不成比例的伤害；
        // 静态碎石是环境障碍，按墙体处理。
        const eff = p.static ? impact : impact * (ps.mass / (ps.mass + mc));
        handleImpact(world, cg, eff, { kind: p.static ? 'rubble' : 'prop' });
      }
    }
  }
}

function resolvePropProps(world) {
  const list = world.props.filter((p) => !p.crushed);
  for (let i = 0; i < list.length; i++) {
    const a = list[i];
    for (let j = i + 1; j < list.length; j++) {
      const b = list[j];
      if (a.static && b.static) continue;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const d = len(dx, dy);
      const min = a.radius + b.radius;
      if (d >= min || d < 0.0001) continue;
      const nx = dx / d;
      const ny = dy / d;
      const depth = min - d;
      const wa = a.static ? 0 : 1 / a.mass;
      const wb = b.static ? 0 : 1 / b.mass;
      const total = wa + wb;
      if (total === 0) continue;
      a.x -= nx * depth * (wa / total);
      a.y -= ny * depth * (wa / total);
      b.x += nx * depth * (wb / total);
      b.y += ny * depth * (wb / total);
      const rel = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
      if (rel < 0) {
        recordImpact(world, 'prop:' + a.id, 'prop:' + b.id, -rel, b.kind, a.x + nx * a.radius, a.y + ny * a.radius, -nx, -ny);
        const e = 0.1;
        const j = (-(1 + e) * rel) / total;
        a.vx -= nx * j * wa;
        a.vy -= ny * j * wa;
        b.vx += nx * j * wb;
        b.vy += ny * j * wb;
      }
    }
  }
}

function resolveTruckProps(world) {
  const tr = world.truck;
  const c = Math.cos(tr.angle);
  const s = Math.sin(tr.angle);
  const wT = truckInvMass();
  for (const p of world.props) {
    if (p.crushed) continue;
    const ps = propState(p);
    const total = wT + ps.w;
    for (const off of TRUCK_CIRCLES) {
      const px = tr.x + c * off;
      const py = tr.y + s * off;
      const dx = p.x - px;
      const dy = p.y - py;
      const d = len(dx, dy);
      const min = p.radius + TRUCK_CIRCLE_R;
      if (d >= min || d < 0.0001) continue;
      const nx = dx / d;
      const ny = dy / d;
      const depth = min - d;
      tr.x -= nx * depth * (wT / total);
      tr.y -= ny * depth * (wT / total);
      p.x += nx * depth * (ps.w / total);
      p.y += ny * depth * (ps.w / total);
      const rel = (p.vx - tr.vx) * nx + (p.vy - tr.vy) * ny;
      if (rel < 0) {
        recordImpact(world, 'truck', 'prop:' + p.id, -rel, p.kind, p.x - nx * p.radius, p.y - ny * p.radius, -nx, -ny);
        const e = 0.12;
        const j = (-(1 + e) * rel) / total;
        tr.vx -= nx * j * wT;
        tr.vy -= ny * j * wT;
        if (ps.w > 0) {
          p.vx += nx * j * ps.w;
          p.vy += ny * j * ps.w;
          p.spin += (nx * p.vy - ny * p.vx) * 0.0006;
        }
      }
    }
  }
}

function solveRopes(world) {
  const tr = world.truck;
  const wT = truckInvMass();
  for (const cg of world.cargo) {
    if (cg.slot === null || cg.crushed || cg.dead || cg.banked) continue;
    const hook = hookWorld(tr, cg.slot);
    const dx = cg.x - hook.x;
    const dy = cg.y - hook.y;
    const d = len(dx, dy);
    if (d < 0.0001) continue;
    const nx = dx / d;
    const ny = dy / d;
    const wC = 1 / TYPES[cg.type].mass;
    const total = wT + wC;
    if (d > cg.ropeLen) {
      // 硬性最大绳长：按逆质量同时拉动车与货；货被墙卡住时会把车拽停
      const ex = d - cg.ropeLen;
      tr.x += nx * ex * (wT / total);
      tr.y += ny * ex * (wT / total);
      cg.x -= nx * ex * (wC / total);
      cg.y -= ny * ex * (wC / total);
    }
    if (d >= cg.ropeLen - 0.25) {
      // 绷紧时只约束“继续拉长”的相对速度，不获得弹簧能量
      const rel = (cg.vx - tr.vx) * nx + (cg.vy - tr.vy) * ny;
      if (rel > 0) {
        const j = rel / total;
        cg.ropeImpulse = (cg.ropeImpulse || 0) + j;
        tr.vx += nx * j * wT;
        tr.vy += ny * j * wT;
        cg.vx -= nx * j * wC;
        cg.vy -= ny * j * wC;
      }
    }
  }
}

function resolveCargoCargo(world) {
  const list = world.cargo.filter((c) => !c.banked && !c.crushed && !c.dead);
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const a = list[i];
      const b = list[j];
      const ra = TYPES[a.type].radius;
      const rb = TYPES[b.type].radius;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const d = len(dx, dy);
      const min = ra + rb;
      if (d >= min || d < 0.0001) continue;
      const nx = dx / d;
      const ny = dy / d;
      const depth = min - d;
      const ma = TYPES[a.type].mass;
      const mb = TYPES[b.type].mass;
      const total = ma + mb;
      a.x -= nx * depth * (mb / total);
      a.y -= ny * depth * (mb / total);
      b.x += nx * depth * (ma / total);
      b.y += ny * depth * (ma / total);
      const rel = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
      if (rel < 0) {
        recordImpact(world, 'cargo:' + a.id, 'cargo:' + b.id, -rel, b.type, a.x + nx * ra, a.y + ny * ra, -nx, -ny);
        const imp = (-(1 + 0.12) * rel) / (1 / ma + 1 / mb);
        a.vx -= (imp / ma) * nx;
        a.vy -= (imp / ma) * ny;
        b.vx += (imp / mb) * nx;
        b.vy += (imp / mb) * ny;
      }
    }
  }
}

function resolveCargoTruck(world) {
  const tr = world.truck;
  const c = Math.cos(tr.angle);
  const s = Math.sin(tr.angle);
  const wT = truckInvMass();
  for (const cg of world.cargo) {
    if (cg.banked || cg.crushed || cg.dead) continue;
    const r = TYPES[cg.type].radius;
    const wC = 1 / TYPES[cg.type].mass;
    const total = wT + wC;
    // 已挂载货物同样参与碰撞，急刹/倒车时不能穿过车尾
    for (const off of TRUCK_CIRCLES) {
      const px = tr.x + c * off;
      const py = tr.y + s * off;
      const dx = cg.x - px;
      const dy = cg.y - py;
      const d = len(dx, dy);
      const min = r + TRUCK_CIRCLE_R;
      if (d >= min || d < 0.0001) continue;
      const nx = dx / d;
      const ny = dy / d;
      const depth = min - d;
      cg.x += nx * depth * (wC / total);
      cg.y += ny * depth * (wC / total);
      tr.x -= nx * depth * (wT / total);
      tr.y -= ny * depth * (wT / total);
      const rel = (cg.vx - tr.vx) * nx + (cg.vy - tr.vy) * ny;
      if (rel < 0) {
        recordImpact(world, 'truck', 'cargo:' + cg.id, -rel, cg.type, cg.x - nx * r, cg.y - ny * r, -nx, -ny);
        const j = (-(1 + 0.08) * rel) / total;
        cg.vx += nx * j * wC;
        cg.vy += ny * j * wC;
        tr.vx -= nx * j * wT;
        tr.vy -= ny * j * wT;
      }
    }
  }
}

function clampBodySpeeds(world) {
  const tr = world.truck;
  const sp = len(tr.vx, tr.vy);
  if (sp > CFG.vmax) {
    tr.vx = (tr.vx / sp) * CFG.vmax;
    tr.vy = (tr.vy / sp) * CFG.vmax;
  }
  for (const cg of world.cargo) {
    if (cg.banked || cg.crushed) continue;
    const s = len(cg.vx, cg.vy);
    if (s > 460) {
      cg.vx = (cg.vx / s) * 460;
      cg.vy = (cg.vy / s) * 460;
    }
    // 场地边界最终兜底（边界墙通常已挡住；防止多体挤压瞬间越界）
    const r = TYPES[cg.type].radius;
    cg.x = clamp(cg.x, 52 + r, CFG.mapW - 52 - r);
    cg.y = clamp(cg.y, 52 + r, CFG.mapH - 52 - r);
  }
  for (const p of world.props) {
    if (p.crushed || p.static) continue;
    p.x = clamp(p.x, 52 + p.radius, CFG.mapW - 52 - p.radius);
    p.y = clamp(p.y, 52 + p.radius, CFG.mapH - 52 - p.radius);
  }
}

function recordRopeStats(world) {
  const stats = world.ropeStats;
  for (const cg of world.cargo) {
    if (cg.slot === null || cg.crushed || cg.dead || cg.banked) continue;
    const hook = hookWorld(world.truck, cg.slot);
    const d = len(cg.x - hook.x, cg.y - hook.y);
    if (d > stats.maxActual) stats.maxActual = d;
    const ex = d - cg.ropeLen;
    if (ex > stats.maxExcess) stats.maxExcess = ex;
  }
}

function impactMaterial(world, id, fallback) {
  if (id === 'truck') return 'truck';
  if (String(id).startsWith('cargo:')) return world.cargo.find(c => String(c.id) === String(id).slice(6))?.type || fallback;
  if (String(id).startsWith('prop:')) return world.props.find(p => String(p.id) === String(id).slice(5))?.kind || fallback;
  return fallback;
}

function recordImpact(world, bodyId, targetId, strength, material, x, y, nx, ny) {
  if (strength < 30) return;
  const key = [String(bodyId), String(targetId)].sort().join('|');
  const previous = world.impactTimes[key] ?? -Infinity;
  if (world.time - previous < 0.18) return;
  world.impactTimes[key] = world.time;
  pushEvent(world, 'impact', { id: bodyId, targetId, material,
    sourceMaterial: impactMaterial(world, bodyId, 'truck'),
    targetMaterial: impactMaterial(world, targetId, material),
    intensity: Math.min(1, strength / 240), x, y, nx, ny });
}

function handleImpact(world, cg, impact, wall) {
  if (impact > CFG.damageSpeed && !cg.dead && TYPES[cg.type].hp !== Infinity) {
    if (world.time - cg.lastHit > CFG.damageCooldown) {
      const dmg = (impact - CFG.damageSpeed) * 0.45;
      cg.lastHit = world.time;
      cg.health = Math.max(0, cg.health - dmg);
      if (cg.health <= 0) {
        cg.dead = true;
        if (cg.slot !== null) dropSlot(world, cg.slot, 'destroyed');
        pushEvent(world, 'destroyed', { id: cg.id, cargoType: cg.type, x: cg.x, y: cg.y });
      } else {
        pushEvent(world, 'damage', { id: cg.id, cargoType: cg.type, health: Math.round(cg.health) });
      }
    }
  }
  if (wall.kind === 'fence' && !wall.broken && cg.type === 'scrap' && impact > CFG.fenceBreakSpeed) {
    wall.broken = true;
    wall.solid = false;
    pushEvent(world, 'fenceBreak', { wall: wall.id, x: cg.x, y: cg.y });
  }
}

function circleRect(cx, cy, r, w) {
  if (w.points) {
    // 包围盒先排除，随后按真实多边形求最近边/内部穿透
    const pad = r + 2;
    if (
      cx < w.x - pad || cx > w.x + w.w + pad ||
      cy < w.y - pad || cy > w.y + w.h + pad
    ) return null;
    return circlePolygon(cx, cy, r, w.points);
  }
  const nx0 = clamp(cx, w.x, w.x + w.w);
  const ny0 = clamp(cy, w.y, w.y + w.h);
  let dx = cx - nx0;
  let dy = cy - ny0;
  let d = len(dx, dy);
  if (d < 0.0001) {
    // 圆心在矩形内部：沿最近边推出
    const left = cx - w.x;
    const right = w.x + w.w - cx;
    const top = cy - w.y;
    const bottom = w.y + w.h - cy;
    const m = Math.min(left, right, top, bottom);
    if (m === left) return { nx: -1, ny: 0, depth: left + r };
    if (m === right) return { nx: 1, ny: 0, depth: right + r };
    if (m === top) return { nx: 0, ny: -1, depth: top + r };
    return { nx: 0, ny: 1, depth: bottom + r };
  }
  if (d >= r) return null;
  dx /= d;
  dy /= d;
  return { nx: dx, ny: dy, depth: r - d };
}

export function pointInPolygon(x, y, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i][0];
    const yi = pts[i][1];
    const xj = pts[j][0];
    const yj = pts[j][1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function closestOnPolygon(cx, cy, pts) {
  let bestD2 = Infinity;
  let bx = 0;
  let by = 0;
  let edgeIndex = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    const ex = b[0] - a[0];
    const ey = b[1] - a[1];
    const l2 = ex * ex + ey * ey;
    if (l2 < 1e-12) continue;
    let t = l2 > 1e-9 ? ((cx - a[0]) * ex + (cy - a[1]) * ey) / l2 : 0;
    t = clamp(t, 0, 1);
    const px = a[0] + ex * t;
    const py = a[1] + ey * t;
    const dx = cx - px;
    const dy = cy - py;
    const d2 = dx * dx + dy * dy;
    if (d2 < bestD2) {
      bestD2 = d2;
      bx = px;
      by = py;
      edgeIndex = i;
    }
  }
  return { d: Math.sqrt(bestD2), x: bx, y: by, edgeIndex };
}

function circlePolygon(cx, cy, r, pts) {
  const q = closestOnPolygon(cx, cy, pts);
  if (q.d < 1e-6) {
    // 在岸线上时，根据接触边和顶点绕序取外法线；凹多边形的质心方向可能朝内。
    let area = 0;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      area += a[0] * b[1] - b[0] * a[1];
    }
    const a = pts[q.edgeIndex];
    const b = pts[(q.edgeIndex + 1) % pts.length];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const distance = Math.hypot(dx, dy);
    const winding = area >= 0 ? 1 : -1;
    return { nx: winding * dy / distance, ny: -winding * dx / distance, depth: r };
  }
  if (pointInPolygon(cx, cy, pts)) {
    // 由圆心指向最近边 = 朝外推出，深度含圆半径
    return { nx: (q.x - cx) / q.d, ny: (q.y - cy) / q.d, depth: q.d + r };
  }
  if (q.d >= r) return null;
  return { nx: (cx - q.x) / q.d, ny: (cy - q.y) / q.d, depth: r - q.d };
}

function consumeByCrusher(world) {
  const cx = world.crusherX;
  for (const cg of world.cargo) {
    if (cg.banked || cg.crushed) continue;
    if (cg.x - TYPES[cg.type].radius < cx) {
      cg.crushed = true;
      cg.slot = null;
      cg.vx = 0;
      cg.vy = 0;
      pushEvent(world, 'crushed', { id: cg.id, cargoType: cg.type });
    }
  }
  // 场景实体被清场吞没：不计价、不入库、不再保留碰撞
  for (const p of world.props) {
    if (p.crushed) continue;
    if (p.x - p.radius < cx) {
      p.crushed = true;
      p.vx = 0;
      p.vy = 0;
      pushEvent(world, 'propCrushed', { id: p.id, propKind: p.kind });
    }
  }
  if (world.truck.x - 30 < cx) {
    world.status = 'caught';
    world.rescueFee = CFG.rescueFee;
    world.net = world.banked - CFG.rescueFee;
    pushEvent(world, 'caught', { banked: world.banked, net: world.net });
  }
}

function bankCargo(world) {
  const z = CFG.bankZone;
  for (const cg of world.cargo) {
    if (cg.banked || cg.crushed || cg.dead) continue;
    const r = TYPES[cg.type].radius;
    if (cg.x - r >= z.x && cg.x + r <= z.x + z.w && cg.y - r >= z.y && cg.y + r <= z.y + z.h) {
      const v = valueOf(cg);
      cg.banked = true;
      cg.slot = null;
      cg.vx = 0;
      cg.vy = 0;
      world.banked += v;
      world.bankedCount++;
      pushEvent(world, 'bank', { id: cg.id, cargoType: cg.type, value: v });
    }
  }
}

function checkEnd(world) {
  if (world.mode !== 'escape') return;
  const z = CFG.bankZone;
  const tr = world.truck;

  // 完整进入回收区的货物即入库并脱钩，与车是否已进入无关
  bankCargo(world);

  const inZone = tr.x > z.x + 6 && tr.x < z.x + z.w && tr.y > z.y && tr.y < z.y + z.h;
  if (inZone && !world.zoneEntered) {
    world.zoneEntered = true;
    pushEvent(world, 'zoneEnter', {});
  }

  const anyHooked = world.cargo.some((c) => c.slot !== null && !c.crushed && !c.dead);
  if (inZone && !anyHooked) {
    world.status = 'escaped';
    world.net = world.banked;
    world.rescueFee = 0;
    pushEvent(world, 'escaped', { banked: world.banked, net: world.net });
  }
}

function updateAccelClock(world, h) {
  if (world.mode !== 'practice' || world.accelInvalidated) return;
  const tr = world.truck;
  const sp = len(tr.vx, tr.vy);
  const thr = world._lastThrottle || 0;
  if (thr > 0.05 && world.accelTime === null && !world.accelRunning) {
    world.accelRunning = true;
    world.accelStartedAt = world.time - h;
  }
  if (world.accelRunning && sp >= CFG.vmax * 0.95) {
    world.accelTime = Math.round((world.time - world.accelStartedAt) * 100) / 100;
    world.accelRunning = false;
  }
}

function lineOfSightClear(world, x1, y1, x2, y2, radius) {
  for (const w of world.walls) {
    if (!w.solid || w.broken || w.kind === 'water') continue;
    if (w.kind === 'boundary') continue;
    if (segRect(x1, y1, x2, y2, w)) return false;
  }
  for (const p of world.props) {
    if (p.crushed) continue;
    // 实体本身遮挡；按实体半径判定
    if (segCircle(x1, y1, x2, y2, p.x, p.y, p.radius)) return false;
  }
  return true;
}

function segCircle(x1, y1, x2, y2, cx, cy, r) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const l2 = dx * dx + dy * dy;
  let t = 0;
  if (l2 > 1e-9) t = clamp(((cx - x1) * dx + (cy - y1) * dy) / l2, 0, 1);
  const px = x1 + dx * t;
  const py = y1 + dy * t;
  const ex = cx - px;
  const ey = cy - py;
  return ex * ex + ey * ey <= r * r;
}

function segRect(x1, y1, x2, y2, w) {
  if (w.points) return segPolygon(x1, y1, x2, y2, w);
  const pad = 4;
  const rx = w.x - pad;
  const ry = w.y - pad;
  const rw = w.w + pad * 2;
  const rh = w.h + pad * 2;
  let t0 = 0;
  let t1 = 1;
  const dx = x2 - x1;
  const dy = y2 - y1;
  const checks = [
    [-dx, x1 - rx],
    [dx, rx + rw - x1],
    [-dy, y1 - ry],
    [dy, ry + rh - y1],
  ];
  for (const [p, q] of checks) {
    if (p === 0) {
      if (q < 0) return false;
    } else {
      const r = q / p;
      if (p < 0) {
        if (r > t1) return false;
        if (r > t0) t0 = r;
      } else {
        if (r < t0) return false;
        if (r < t1) t1 = r;
      }
    }
  }
  return true;
}

function segPolygon(x1, y1, x2, y2, w) {
  const pts = w.points;
  const pad = 4;
  if (
    Math.max(x1, x2) < w.x - pad || Math.min(x1, x2) > w.x + w.w + pad ||
    Math.max(y1, y2) < w.y - pad || Math.min(y1, y2) > w.y + w.h + pad
  ) return false;
  if (pointInPolygon(x1, y1, pts) || pointInPolygon(x2, y2, pts)) return true;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    if (segmentsCross(x1, y1, x2, y2, a[0], a[1], b[0], b[1])) return true;
  }
  return false;
}

function segmentsCross(x1, y1, x2, y2, x3, y3, x4, y4) {
  const o = (px, py, qx, qy, rx, ry) => (qx - px) * (ry - py) - (qy - py) * (rx - px);
  const d1 = o(x1, y1, x2, y2, x3, y3);
  const d2 = o(x1, y1, x2, y2, x4, y4);
  const d3 = o(x3, y3, x4, y4, x1, y1);
  const d4 = o(x3, y3, x4, y4, x2, y2);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

export function findAttachable(world) {
  const tr = world.truck;
  const slot = freeSlot(world);
  if (slot < 0) return { ok: false, reason: 'noSlot', cargo: null, dist: Infinity };
  let best = null;
  let bestD = Infinity;
  for (const cg of world.cargo) {
    if (cg.slot !== null || cg.banked || cg.crushed || cg.dead) continue;
    const dx = cg.x - tr.x;
    const dy = cg.y - tr.y;
    const d = len(dx, dy);
    if (d > CFG.attachDist || d >= bestD) continue;
    const rel = len(cg.vx - tr.vx, cg.vy - tr.vy);
    if (rel > CFG.attachRelSpeed) continue;
    if (!lineOfSightClear(world, tr.x, tr.y, cg.x, cg.y, TYPES[cg.type].radius)) continue;
    best = cg;
    bestD = d;
  }
  if (!best) return { ok: false, reason: 'none', cargo: null, dist: Infinity };
  return { ok: true, reason: '', cargo: best, dist: bestD, slot };
}

export function attachNearest(world) {
  if (!world || world.status !== 'running') return { ok: false, reason: 'ended' };
  const found = findAttachable(world);
  if (!found.ok) return { ok: false, reason: found.reason };
  const cg = found.cargo;
  // 选最近的空钩
  let slot = -1;
  let bestD = Infinity;
  for (let i = 0; i < 3; i++) {
    if (world.cargo.some((c) => c.slot === i)) continue;
    const hook = hookWorld(world.truck, i);
    const d = len(cg.x - hook.x, cg.y - hook.y);
    if (d < bestD) {
      bestD = d;
      slot = i;
    }
  }
  if (slot < 0) return { ok: false, reason: 'noSlot' };
  cg.slot = slot;
  if (world.mode === 'practice' && world.accelTime === null) {
    world.accelInvalidated = true;
    world.accelRunning = false;
  }
  cg.ropeLen = clamp(bestD, CFG.ropeMinLen, CFG.ropeMaxLen);
  pushEvent(world, 'attach', { id: cg.id, cargoType: cg.type, slot });
  return { ok: true, slot, id: cg.id, type: cg.type };
}

function dropSlot(world, slot, why) {
  let dropped = null;
  for (const c of world.cargo) {
    if (c.slot === slot) {
      c.slot = null;
      dropped = c;
    }
  }
  if (dropped) {
    if (world.mode === 'practice' && world.accelTime === null) {
      world.accelInvalidated = true;
      world.accelRunning = false;
    }
    pushEvent(world, 'release', { id: dropped.id, slot, why });
  }
  return dropped;
}

export function releaseCargo(world, slot) {
  if (!world || world.status !== 'running') return { ok: false, reason: 'ended' };
  if (!Number.isInteger(slot) || slot < 0 || slot > 2) return { ok: false, reason: 'badSlot' };
  const dropped = dropSlot(world, slot, 'manual');
  if (!dropped) return { ok: false, reason: 'empty' };
  return { ok: true, id: dropped.id, slot, type: dropped.type };
}

export function restart(world) {
  return createWorld({
    mode: world.mode,
    loadout: world.loadout,
    seed: world.seed,
    mapId: world.mapId,
    layoutId: world.layoutId,
  });
}

export function observe(world) {
  const tr = world.truck;
  const speed = len(tr.vx, tr.vy);
  const slots = [null, null, null];
  let cargoValue = 0;
  for (const c of world.cargo) {
    if (c.slot !== null && !c.crushed && !c.dead && !c.banked) {
      slots[c.slot] = {
        id: c.id,
        type: c.type,
        health: c.health,
        value: valueOf(c),
        tier: tierOf(c.health, TYPES[c.type].hp),
        label: TYPES[c.type].label,
        wet: !!c.wet,
        waterFraction: c.waterFraction || 0,
      };
      cargoValue += valueOf(c);
    }
  }
  const nearest = findAttachable(world);
  const totalValue = world.cargo.reduce((sum, c) => {
    if (c.banked || c.crushed) return sum;
    return sum + valueOf(c);
  }, 0);
  return {
    version: VERSION,
    mode: world.mode,
    loadout: world.loadout,
    mapId: world.mapId,
    mapName: world.mapName,
    layoutId: world.layoutId,
    layoutName: world.layoutName,
    layoutFallback: world.layoutFallback,
    seed: world.seed,
    status: world.status,
    time: world.time,
    truck: {
      x: tr.x,
      y: tr.y,
      vx: tr.vx,
      vy: tr.vy,
      angle: tr.angle,
      speed,
      speedKmh: Math.round((speed / CFG.vmax) * 120),
      waterFraction: tr.waterFraction || 0,
    },
    cargo: world.cargo.map((c) => ({
      id: c.id,
      type: c.type,
      x: c.x,
      y: c.y,
      angle: c.angle,
      vx: c.vx, vy: c.vy,
      ropeLen: c.ropeLen,
      ropeForce: (c.ropeImpulse || 0) / (world.feedbackStep || 1 / 120),
      slot: c.slot,
      health: c.health,
      value: valueOf(c),
      tier: tierOf(c.health, TYPES[c.type].hp),
      banked: c.banked,
      crushed: c.crushed,
      dead: c.dead,
      towed: c.slot !== null && !c.crushed && !c.dead,
      wet: !!c.wet,
      waterFraction: c.waterFraction || 0,
    })),
    slots,
    loadMass: loadMass(world),
    cargoValue,
    cargoOnField: totalValue,
    rope: { maxActual: world.ropeStats.maxActual, maxExcess: world.ropeStats.maxExcess },
    numericFixes: world.numericFixes,
    banked: world.banked,
    bankedCount: world.bankedCount,
    rescueFee: world.rescueFee,
    net: world.status === 'running' ? world.banked : world.net,
    crusherX: world.crusherX,
    crusherActive: world.crusherActive,
    zone: { ...CFG.bankZone },
    zoneEntered: world.zoneEntered,
    accelTime: world.accelTime,
    accelInvalidated: world.accelInvalidated,
    nearest: nearest.ok ? { id: nearest.cargo.id, type: nearest.cargo.type, dist: nearest.dist } : null,
    walls: world.walls.map((w) => ({
      id: w.id,
      x: w.x,
      y: w.y,
      w: w.w,
      h: w.h,
      kind: w.kind,
      broken: w.broken,
      points: w.points || null,
    })),
    props: world.props.map((p) => ({
      id: p.id,
      kind: p.kind,
      x: p.x,
      y: p.y,
      vx: p.vx,
      vy: p.vy,
      radius: p.radius,
      mass: p.mass,
      static: p.static,
      crushed: p.crushed,
      rot: p.rot,
      waterFraction: p.waterFraction || 0,
    })),
    replay: {
      frames: world.replay.frames.length,
      truncated: world.replay.truncated,
      cap: world.replay.cap,
    },
    events: world.events.slice(-12).map((e) => ({
      t: e.t,
      type: e.type,
      id: e.id,
      slot: e.slot,
      cargoType: e.cargoType,
      propKind: e.propKind,
      kind: e.kind,
      material: e.material,
      intensity: e.intensity,
      sourceMaterial: e.sourceMaterial, targetMaterial: e.targetMaterial,
      x: e.x, y: e.y, nx: e.nx, ny: e.ny,
    })),
  };
}

// 供回放导出：完整输入帧 + 事件
export function exportReplay(world) {
  const o = observe(world);
  return {
    game: 'scrap-run',
    version: VERSION,
    seed: world.seed,
    mode: world.mode,
    loadout: world.loadout,
    mapId: world.mapId,
    mapName: world.mapName,
    layoutId: world.layoutId,
    layoutName: world.layoutName,
    layoutFallback: world.layoutFallback,
    dt: world.replay.dt,
    createdAt: new Date().toISOString(),
    duration: world.time,
    frames: world.replay.frames,
    events: world.replay.events,
    truncated: world.replay.truncated,
    final: {
      status: world.status,
      banked: world.banked,
      rescueFee: world.rescueFee,
      net: world.status === 'running' ? world.banked : world.net,
      bankedCount: world.bankedCount,
      accelTime: world.accelTime,
    },
    snapshot: {
      truck: o.truck,
      loadMass: o.loadMass,
    },
  };
}

export const _internals = { hookWorld, circleRect, circlePolygon, pointInPolygon, segRect, segPolygon, segCircle, mulberry32, buildWorldForLayout, validateLayout };
