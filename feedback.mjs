// Bounded, presentation-only feedback. Coordinates, velocities and collision rules are never written.
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
export const FEEDBACK_LIMIT = 48;

export function ropeGeometry(truck, cargo, config, radius, displayForce = 0, twitch = 0) {
  const cs = Math.cos(truck.angle), sn = Math.sin(truck.angle);
  const lateral = config.hookOffsets[cargo.slot] || 0;
  const hook = { x: truck.x - config.hookBack * cs - lateral * sn, y: truck.y - config.hookBack * sn + lateral * cs };
  const dx = cargo.x - hook.x, dy = cargo.y - hook.y;
  const distance = Math.hypot(dx, dy) || 1;
  const nx = dx / distance, ny = dy / distance;
  const end = { x: cargo.x - nx * radius * .7, y: cargo.y - ny * radius * .7 };
  const slack = clamp(((cargo.ropeLen || config.ropeMaxLen) - distance) * .55, 0, 14);
  return { hook, end, distance, slack, force: clamp(displayForce, 0, 1),
    control: { x: (hook.x + end.x) / 2 - ny * (slack + twitch), y: (hook.y + end.y) / 2 + nx * (slack + twitch) } };
}

export function impactColor(event) {
  const pair = [event.sourceMaterial, event.targetMaterial];
  if (pair.some(m => ['pine', 'snowpine', 'light'].includes(m))) return '#b9a178';
  if (pair.some(m => ['wall', 'rock', 'rubble'].includes(m))) return '#d0c9b6';
  if (pair.includes('cone')) return '#da9b68';
  return '#e3c68b';
}

export function createFeedback() {
  let effects = [], lastSeq = 0, time = 0;
  const ropes = new Map(), damage = new Map(), wakes = new Map();
  function add(effect) {
    effects.push(effect);
    if (effects.length > FEEDBACK_LIMIT) effects.shift();
  }
  function reset() { effects = []; lastSeq = 0; time = 0; ropes.clear(); damage.clear(); wakes.clear(); }
  function update(world, obs, reduced = false) {
    const dt = clamp(world.time - time, 0, .1);
    time = world.time;
    effects = effects.filter(e => time - e.t < e.life && (!reduced || e.kind === 'impact'));
    for (const [id, end] of damage) if (time >= end) damage.delete(id);
    const active = new Set();
    for (const cargo of obs.cargo) {
      if (cargo.slot === null || cargo.banked || cargo.crushed || cargo.dead) continue;
      active.add(cargo.id);
      const state = ropes.get(cargo.id) || { force: 0, snap: -Infinity, target: 0 };
      const target = clamp(cargo.ropeForce / 620, 0, 1);
      if (target > .35 && state.target < .12 && time - state.snap > .35) state.snap = time;
      state.force += (target - state.force) * (1 - Math.exp(-dt * 18));
      state.target = target;
      const age = time - state.snap;
      state.twitch = reduced || age > .18 ? 0 : Math.sin(age * 72) * 1.2 * (1 - age / .18);
      ropes.set(cargo.id, state);
    }
    for (const id of ropes.keys()) if (!active.has(id)) ropes.delete(id);
    for (const e of world.events) {
      if (e.seq <= lastSeq) continue;
      lastSeq = e.seq;
      if (time - e.t > .3) continue;
      if (e.type === 'damage') damage.set(e.id, time + .24);
      if (!Number.isFinite(e.x) || !Number.isFinite(e.y) || Math.hypot(e.x - obs.truck.x, e.y - obs.truck.y) > 900) continue;
      if (e.type === 'impact') add({ kind: 'impact', x: e.x, y: e.y, nx: e.nx || 0, ny: e.ny || 0,
        t: e.t, life: reduced ? .16 : .27, strength: e.intensity, color: impactColor(e) });
      if (e.type === 'waterEnter' && !reduced) add({ kind: 'splash', x: e.x, y: e.y, angle: e.angle || 0,
        t: e.t, life: .44, strength: e.intensity });
    }
    if (!reduced && world.status === 'running') {
      const bodies = [{ ...obs.truck, id: 'truck', radius: 35 }, ...obs.cargo.filter(c => !c.banked && !c.crushed && c.waterFraction > 0)
        .map(c => ({ ...c, id: 'cargo:' + c.id, radius: c.type === 'light' ? 22 : 27 }))];
      for (const b of bodies) {
        const speed = Math.hypot(b.vx || 0, b.vy || 0);
        if (!b.waterFraction || speed < 18 || time - (wakes.get(b.id) ?? -Infinity) < .18 || Math.hypot(b.x - obs.truck.x, b.y - obs.truck.y) > 900) continue;
        wakes.set(b.id, time);
        const angle = Math.atan2(b.vy, b.vx);
        add({ kind: 'wake', x: b.x - Math.cos(angle) * b.radius * .7, y: b.y - Math.sin(angle) * b.radius * .7,
          angle, radius: b.radius, t: time, life: .44, strength: clamp(speed / 240, .2, 1) });
      }
    }
  }
  return { reset, update, get effects() { return effects; }, rope: id => ropes.get(id) || { force: 0, twitch: 0 },
    damage: id => clamp(((damage.get(id) || 0) - time) / .24, 0, 1),
    stats: () => ({ count: effects.length, limit: FEEDBACK_LIMIT, impact: effects.filter(e => e.kind === 'impact').length,
      water: effects.filter(e => e.kind !== 'impact').length, ropes: [...ropes].map(([id, r]) => ({ id, force: r.force, twitch: r.twitch })) }) };
}
