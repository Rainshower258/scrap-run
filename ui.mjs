// UI / 输入 / HUD / 菜单 / QA 接口
import {
  createWorld,
  step as engineStep,
  attachNearest,
  releaseCargo,
  observe,
  exportReplay,
  findAttachable,
  layoutForSeed,
  normalizeSeed,
  MAPS,
  MAP_IDS,
  CFG,
  TYPES,
} from './engine.mjs';
import { createRenderer } from './render.mjs';
import { createGameAudio } from './audio.mjs';

const SPRITES = {
  truck: { x: 48, y: 160, w: 546, h: 343 },
  scrap: { x: 733, y: 153, w: 417, h: 355 },
  light: { x: 122, y: 777, w: 383, h: 337 },
  heavy: { x: 706, y: 768, w: 468, h: 353 },
};
const LANDSCAPE_SPRITES =
  (typeof window !== 'undefined' && window.__SCRAP_LANDSCAPE_SPRITES__) || {
    mountain: { x: 54, y: 62, w: 535, h: 525 },
    pine: { x: 709, y: 99, w: 447, h: 449 },
    cliff: { x: 71, y: 703, w: 501, h: 494 },
    snowpine: { x: 694, y: 706, w: 484, h: 475 },
  };
const ATLAS_W = 1254;
const ATLAS_H = 1254;
const SEED = 20261116;
const STEP = 1 / 120;
const STORE_KEY = 'scrapRun.best.v2';
const LEGACY_KEY = 'scrapRun.best.v1';
const REDUCE_KEY = 'scrapRun.reduce.v1';
const VOLUME_KEY = 'scrapRun.audioVolume.v1';

const el = (id) => document.getElementById(id);
const canvas = el('game');

let renderer = null;
let atlas = null;
let landscape = null;
let world = null;
let obs = null;
let state = 'menu'; // menu | playing | paused | ended
let mode = 'practice';
let loadout = 'tool';
let mapChoice = 'fjord'; // 'random' | mapId；开始页默认展示雪山峡湾
let previousRun = null; // 最近一局的 {mapId, layoutId}，随机换局时避开
let reduced = false;
let raf = null;
let lastTs = 0;
let accum = 0;
let hudTick = 0;
let lastEventSeq = 0;
let lastSlotsSig = '';
let toastUntil = 0;
let best = loadBest();
let savedAccelFor = -1;

const keys = new Set();
const sound = createGameAudio({ onStateChange: syncAudioUI, maxSpeed: CFG.vmax, crusherDelay: CFG.crusherDelay });

function syncAudioUI() {
  const audio = sound.getState();
  const recover = audio.enabled && audio.playing && audio.contextState !== 'running';
  for (const button of document.querySelectorAll('[data-audio-toggle]')) {
    button.textContent = recover ? '恢复声音' : audio.enabled ? '关闭声音' : '开启声音';
    button.setAttribute('aria-pressed', String(audio.enabled));
  }
  for (const slider of document.querySelectorAll('[data-audio-volume]')) slider.value = String(Math.round(audio.volume * 100));
  for (const label of document.querySelectorAll('[data-audio-percent]')) label.textContent = Math.round(audio.volume * 100) + '%';
  const status = audio.error || (!audio.enabled ? '点击开启，可听到确认音' : audio.volume === 0 ? '音量为0，可调高音量' : audio.playing ? '声音已开启' : '声音已开启，游戏开始后播放');
  for (const label of document.querySelectorAll('[data-audio-status]')) label.textContent = status;
}

async function toggleSound() {
  const audio = sound.getState();
  const recover = audio.enabled && audio.playing && audio.contextState !== 'running';
  await sound.setEnabled(recover || !audio.enabled);
  syncAudioUI();
}

function safeGet(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSet(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* 隐私模式/坏存储不影响运行 */
  }
}

function loadBest() {
  const empty = { escape: {}, practice: {} };
  const read = (key) => {
    const raw = safeGet(key);
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
      return null;
    }
  };
  const v2 = read(STORE_KEY);
  if (v2) {
    return {
      escape: v2.escape && typeof v2.escape === 'object' ? v2.escape : {},
      practice: v2.practice && typeof v2.practice === 'object' ? v2.practice : {},
    };
  }
  // 旧版只有一个全局最佳；旧版本就是回收场，故仅迁到 yard 的布局1，不复制到其它地图。
  const v1 = read(LEGACY_KEY);
  if (!v1) return empty;
  const migrated = { escape: {}, practice: {} };
  const net = v1.escape && v1.escape.net;
  const time = v1.escape && v1.escape.time;
  migrated.escape['yard:0'] = {
    net: Number.isFinite(net) ? net : null,
    time: Number.isFinite(time) ? time : null,
  };
  if (v1.practice && typeof v1.practice === 'object') {
    for (const [lo, val] of Object.entries(v1.practice)) {
      if (Number.isFinite(val)) migrated.practice['yard:0:' + lo] = val;
    }
  }
  return migrated;
}

function escapeBestKey(o) {
  const ruleset = o.mapId === 'fjord' ? ':water2' : '';
  return o.mapId + ruleset + ':' + o.layoutId;
}

function practiceBestKey(o) {
  return escapeBestKey(o) + ':' + o.loadout;
}

function escapeBest(o) {
  const rec = best.escape[escapeBestKey(o)];
  return rec && Number.isFinite(rec.net) ? rec : null;
}

function practiceBest(o) {
  const v = best.practice[practiceBestKey(o)];
  return Number.isFinite(v) ? v : null;
}

function saveBest() {
  safeSet(STORE_KEY, JSON.stringify(best));
}

function reducedPref() {
  const v = safeGet(REDUCE_KEY);
  return v === '1';
}

/* ---------------- 输入 ---------------- */
function currentInput() {
  const up = keys.has('KeyW') || keys.has('ArrowUp');
  const down = keys.has('KeyS') || keys.has('ArrowDown');
  const left = keys.has('KeyA') || keys.has('ArrowLeft');
  const right = keys.has('KeyD') || keys.has('ArrowRight');
  return {
    throttle: up ? 1 : 0,
    brake: down ? 1 : 0,
    steer: (right ? 1 : 0) - (left ? 1 : 0),
  };
}

function clearKeys() {
  keys.clear();
}

/* ---------------- 世界 ---------------- */
function randomSeed() {
  return (Math.floor(Math.random() * 0x7fffffff) ^ (Date.now() & 0xffff)) & 0x7fffffff;
}

const mapIndexFallback = 0;

function randomRun(prev) {
  for (let i = 0; i < 60; i++) {
    const mapId = MAP_IDS[Math.floor(Math.random() * MAP_IDS.length)];
    const seed = randomSeed();
    const layoutId = layoutForSeed(mapId, seed);
    if (!prev || mapId !== prev.mapId || layoutId !== prev.layoutId) return { mapId, seed, layoutId };
  }
  // 极小概率连续同名布局：直接换一张地图，仍由种子决定布局
  const idx = prev ? MAP_IDS.indexOf(prev.mapId) : mapIndexFallback;
  return { mapId: MAP_IDS[(idx + 1) % MAP_IDS.length], seed: randomSeed() };
}

function startGame(m, lo, opts = {}) {
  mode = m;
  const nextLoadout = m === 'practice' ? lo : 'empty';
  let run;
  if (opts.keep && world) {
    run = { mapId: world.mapId, seed: world.seed, layoutId: world.layoutId };
  } else if (opts.mapId || opts.seed !== undefined || opts.layoutId !== undefined) {
    const chosenMap = opts.mapId || (mapChoice === 'random' ? MAP_IDS[Math.floor(Math.random() * MAP_IDS.length)] : mapChoice);
    run = {
      mapId: chosenMap,
      seed: opts.seed !== undefined ? normalizeSeed(opts.seed) : randomSeed(),
      layoutId: opts.layoutId,
    };
  } else if (opts.random || mapChoice === 'random') {
    run = randomRun(previousRun);
  } else {
    run = { mapId: mapChoice, seed: randomSeed() };
  }
  loadout = nextLoadout;
  let built;
  try {
    built = createWorld({ mode, loadout, mapId: run.mapId, seed: run.seed, layoutId: run.layoutId });
  } catch (error) {
    stopLoop();
    sound.setPlaying(false);
    clearKeys();
    state = 'menu';
    el('hud').classList.add('hidden');
    el('pauseOverlay').classList.add('hidden');
    el('endOverlay').classList.add('hidden');
    el('startOverlay').classList.remove('hidden');
    el('mapHint').textContent = '布局未通过安全检查，请换一张地图重试。';
    return null;
  }
  world = built;
  sound.reset();
  previousRun = { mapId: built.mapId, layoutId: built.layoutId };
  lastEventSeq = 0;
  lastSlotsSig = '';
  savedAccelFor = -1;
  toastUntil = 0;
  el('toast').classList.remove('show');
  accum = 0;
  lastTs = 0;
  obs = observe(world);
  renderer.reset(world);
  el('startOverlay').classList.add('hidden');
  el('endOverlay').classList.add('hidden');
  el('pauseOverlay').classList.add('hidden');
  el('hud').classList.remove('hidden');
  document.body.classList.remove('menu-open');
  updateHud();
  if (opts.paused) {
    state = 'paused';
    stopLoop();
    el('pauseOverlay').classList.remove('hidden');
    fillPause();
  } else {
    state = 'playing';
    el('pauseOverlay').classList.add('hidden');
    startLoop();
  }
  sound.setPlaying(state === 'playing');
  drawOnce();
  return world;
}

function drawOnce() {
  if (!world || !renderer) return;
  renderer.update(world, obs, 0);
  renderer.draw(world, obs);
}

function restartCurrent() {
  startGame(mode, loadout, { paused: state === 'paused', keep: true });
  toast('已重置到同一起点');
}

function randomizeGame(opts = {}) {
  if (!renderer) return;
  startGame(mode, loadout, { paused: !!opts.paused, random: true });
  toast(`随机换局 · ${world.mapName} · ${world.layoutName}`, 2400);
}

/* ---------------- 主循环 ---------------- */
function startLoop() {
  if (raf) return;
  lastTs = 0;
  raf = requestAnimationFrame(frame);
}

function stopLoop() {
  if (raf) cancelAnimationFrame(raf);
  raf = null;
}

function frame(ts) {
  raf = requestAnimationFrame(frame);
  if (!world) return;
  if (!lastTs) lastTs = ts;
  let dt = (ts - lastTs) / 1000;
  lastTs = ts;
  if (dt > 0.1) dt = 0.1;
  if (dt < 0) dt = 0;

  if (state === 'playing') {
    accum += dt;
    let guard = 0;
    while (accum >= STEP && guard < 40) {
      engineStep(world, currentInput(), STEP);
      accum -= STEP;
      guard++;
      if (world.status !== 'running') break;
    }
    if (world.status !== 'running') accum = 0;
  }

  obs = observe(world);
  sound.update(obs, currentInput());
  renderer.update(world, obs, state === 'playing' ? dt : 0);
  renderer.draw(world, obs);
  processEvents();
  hudTick += dt;
  if (hudTick > 0.08 || world.status !== 'running') {
    hudTick = 0;
    updateHud();
  }
  if (world.status !== 'running') {
    endGame();
  }
}

function stepHeadless(seconds, input) {
  const n = Math.max(0, Math.round(seconds * 120));
  const inp = input || {};
  const clean = {
    throttle: Math.max(0, Math.min(1, Number(inp.throttle) || 0)),
    brake: Math.max(0, Math.min(1, Number(inp.brake) || 0)),
    steer: Math.max(-1, Math.min(1, Number(inp.steer) || 0)),
  };
  for (let i = 0; i < n; i++) {
    if (world.status !== 'running') break;
    engineStep(world, clean, STEP);
  }
  obs = observe(world);
  renderer.update(world, obs, 1 / 60);
  renderer.draw(world, obs);
  updateHud();
  processEvents();
  if (world.status !== 'running') endGame();
  return obs;
}

/* ---------------- 状态 ---------------- */
function pauseGame(showOverlay = true) {
  if (state !== 'playing') return false;
  state = 'paused';
  stopLoop();
  sound.setPlaying(false);
  clearKeys();
  if (showOverlay) {
    el('pauseOverlay').classList.remove('hidden');
    fillPause();
  }
  return true;
}

function resumeGame() {
  if (state !== 'paused' || !world) return false;
  state = 'playing';
  sound.setPlaying(true);
  el('pauseOverlay').classList.add('hidden');
  lastTs = 0;
  accum = 0;
  startLoop();
  return true;
}

function endGame() {
  if (state === 'ended') return;
  state = 'ended';
  sound.finish(world.status);
  stopLoop();
  clearKeys();
  obs = observe(world);
  renderer.draw(world, obs);
  updateHud();
  const esc = world.status === 'escaped';
  el('endTitle').textContent = esc ? '已撤离' : world.status === 'caught' ? '被清场吞没' : '本局结束';
  const badge = el('endBadge');
  badge.textContent = esc ? 'ESCAPED' : 'CAUGHT';
  badge.className = 'result-badge' + (esc ? '' : ' bad');
  el('endBanked').textContent = '¥' + world.banked;
  el('endFee').textContent = '¥' + world.rescueFee;
  const net = esc ? world.banked : world.net;
  el('endNet').textContent = (net < 0 ? '-¥' : '¥') + Math.abs(net);

  const stats = [];
  stats.push(statItem('用时', world.time.toFixed(1) + 's'));
  stats.push(statItem('入库件数', String(world.bankedCount)));
  stats.push(statItem('载重', String(Math.round(obs.loadMass))));
  const prevBest = escapeBest(obs);
  if (prevBest && prevBest.net !== null) stats.push(statItem('本图最佳', '¥' + prevBest.net));
  el('endStats').innerHTML = stats.join('');

  el('endMap').textContent = `本局 · ${obs.mapName} · ${obs.layoutName}（种子 ${obs.seed}）`;
  const destroyed = world.cargo.filter((c) => c.crushed || c.dead).length;
  el('endDetail').textContent =
    `入库 ${world.bankedCount} 件成品。` +
    (world.rescueFee ? `救援费 ¥${world.rescueFee}，净收益可为负。` : '安全撤离无救援费。') +
    (destroyed ? ` 本局损毁/吞没 ${destroyed} 件。` : '');

  el('hud').classList.add('hidden');
  el('endOverlay').classList.remove('hidden');

  if (esc) {
    const key = escapeBestKey(obs);
    const prev = best.escape[key];
    const rec = prev && typeof prev === 'object' ? prev : { net: null, time: null };
    if (!Number.isFinite(rec.net) || net > rec.net) rec.net = net;
    if (!Number.isFinite(rec.time) || world.time < rec.time) rec.time = world.time;
    best.escape[key] = rec;
    saveBest();
  }
}

function statItem(k, v) {
  return `<div class="item"><div class="k">${k}</div><div class="v">${v}</div></div>`;
}

function backToMenu() {
  sound.setPlaying(false);
  state = 'menu';
  stopLoop();
  clearKeys();
  world = null;
  obs = null;
  el('hud').classList.add('hidden');
  el('pauseOverlay').classList.add('hidden');
  el('endOverlay').classList.add('hidden');
  el('startOverlay').classList.remove('hidden');
  el('startBtn').textContent = mode === 'practice' ? '开始练习' : '开始撤离';
  syncStartUI();
  drawMenuPreview();
}

/* ---------------- HUD ---------------- */
function money(n) {
  return (n < 0 ? '-¥' : '¥') + Math.abs(Math.round(n));
}

function updateHud() {
  if (!world || !obs) return;
  const o = obs;
  el('modePill').textContent = o.mode === 'practice' ? '练习' : '撤离';
  const waterState = o.truck.waterFraction > 0 ? '涉水减速' : o.slots.some(slot => slot && slot.waterFraction > 0) ? '货物涉水' : '';
  el('modeSub').textContent = (o.mode === 'practice' ? '手感练习' : '清场撤离') + (waterState ? ' · ' + waterState : '');
  el('mapLine').textContent = `${o.mapName} · ${o.layoutName}${o.layoutFallback ? '（备用）' : ''}`;
  el('mapLine').title = `地图 ${o.mapId} · 种子 ${o.seed}`;
  el('statSpeed').innerHTML = `${Math.round(o.truck.speedKmh)}<small>km/h</small>`;
  el('statLoad').innerHTML = `${Math.round(o.loadMass)}<small>/ 9</small>`;

  if (o.mode === 'practice') {
    el('statBankLabel').textContent = '用时';
    el('statBank').innerHTML = `${o.time.toFixed(1)}<small>s</small>`;
    if (o.accelTime) {
      el('statSub').textContent = `0→巡航 ${o.accelTime.toFixed(2)}s`;
      if (savedAccelFor !== practiceBestKey(o)) {
        savedAccelFor = practiceBestKey(o);
        const prev = practiceBest(o);
        if (prev === null || o.accelTime < prev) {
          best.practice[practiceBestKey(o)] = o.accelTime;
          saveBest();
        }
      }
    } else if (o.accelInvalidated) {
      el('statSub').textContent = '载货或路况已变化，按 R 重测';
    } else {
      el('statSub').textContent = '全油门可测 0→巡航用时';
    }
  } else {
    el('statBankLabel').textContent = '入库';
    el('statBank').innerHTML = `${money(o.banked)}`;
    const dist = Math.max(0, (o.truck.x - o.crusherX) / CFG.truckLen).toFixed(1);
    el('statSub').textContent = `已入库 ${o.bankedCount} 件 · 清场距 ${dist} 车长`;
  }

  // 清场预警
  const warn = el('warning');
  if (o.mode === 'escape' && o.status === 'running') {
    const ahead = o.truck.x - o.crusherX;
    if (o.time >= CFG.crusherDelay && ahead < 400) {
      warn.classList.remove('hidden');
      warn.textContent = `清场逼近 · ${Math.max(0, ahead / CFG.truckLen).toFixed(1)} 车长`;
    } else {
      warn.classList.add('hidden');
    }
  } else {
    warn.classList.add('hidden');
  }

  // 挂点
  const sig = o.slots.map((s) => (s ? `${s.id}:${s.tier}:${s.value}:${s.wet}` : '-')).join('|');
  if (sig !== lastSlotsSig) {
    lastSlotsSig = sig;
    const host = el('slots');
    host.innerHTML = '';
    for (let i = 0; i < 3; i++) {
      const s = o.slots[i];
      const card = document.createElement('div');
      card.className = 'slot-card' + (s ? '' : ' empty');
      let thumbStyle = '';
      let name = '空挂点';
      let val = '—';
      if (s) {
        const sp = SPRITES[s.type === 'scrap' ? 'scrap' : s.type];
        const scale = Math.min(44 / sp.w, 38 / sp.h);
        const bw = ATLAS_W * scale;
        const bh = ATLAS_H * scale;
        const ox = -(sp.x * scale) + (44 - sp.w * scale) / 2;
        const oy = -(sp.y * scale) + (38 - sp.h * scale) / 2;
        thumbStyle = `background-image:url('${atlasSrc()}');background-size:${bw}px ${bh}px;background-position:${ox}px ${oy}px;`;
        name = s.label;
        const worn = s.tier < 1 ? `<span class="worn">${s.tier >= 0.7 ? '磨损' : '破损'}</span>` : '';
        val = `¥${s.value}${worn}`;
      }
      card.innerHTML =
        `<span class="slot-key">${i + 1}</span>` +
        (s && s.wet ? '<span class="wet-badge" title="潮湿：本局价值七五折，与破损相乘">潮湿</span>' : '') +
        `<div class="slot-thumb" style="${thumbStyle}"></div>` +
        `<div class="slot-meta"><span class="slot-name">${name}</span><span class="slot-val">${val}</span></div>`;
      host.appendChild(card);
    }
  }
}

function atlasSrc() {
  return window.__SCRAP_ATLAS__ || '';
}

function landscapeSrc() {
  return window.__SCRAP_LANDSCAPE__ || '';
}

function drawMenuPreview(mapId) {
  if (!renderer) return;
  const pick = mapId && MAPS[mapId] ? mapId : mapChoice !== 'random' && MAPS[mapChoice] ? mapChoice : 'fjord';
  let preview;
  try {
    preview = createWorld({ mode: 'practice', loadout: 'tool', seed: SEED, mapId: pick, layoutId: 0 });
  } catch {
    return;
  }
  renderer.reset(preview);
  if (pick === 'fjord') renderer.setView(1820, 960, 0.6);
  else renderer.setView(null);
  const po = observe(preview);
  renderer.update(preview, po, 0);
  renderer.draw(preview, po);
}

function fillPause() {
  const o = obs;
  el('pauseSub').textContent = o.mode === 'practice' ? '物理已停住。切换载重会重置到同一起点。' : '物理与清场计时已停住。';
  el('pauseMap').textContent = `${o.mapName} · ${o.layoutName} · 种子 ${o.seed}${o.layoutFallback ? '（备用布局）' : ''}`;
  const items = [statItem('用时', o.time.toFixed(1) + 's')];
  if (o.mode === 'practice') {
    items.push(statItem('加速', o.accelTime ? o.accelTime.toFixed(2) + 's' : '尚未测'));
    items.push(statItem('载重', String(Math.round(o.loadMass))));
    const b = practiceBest(o);
    if (b !== null) items.push(statItem('本图最佳加速', b.toFixed(2) + 's'));
  } else {
    items.push(statItem('入库', money(o.banked)));
    items.push(statItem('件数', String(o.bankedCount)));
  }
  el('pauseStats').innerHTML = items.join('');

  const block = el('pauseLoadoutBlock');
  if (o.mode === 'practice') {
    block.classList.remove('hidden');
    const host = el('pauseChips');
    host.innerHTML = '';
    const defs = [
      ['empty', '空车'],
      ['light', '三轻'],
      ['heavyMixed', '一重两轻'],
      ['mixed', '两重一轻'],
      ['heavy', '三重'],
      ['tool', '工具混装'],
    ];
    for (const [key, label] of defs) {
      const b = document.createElement('button');
      b.className = 'chip' + (key === loadout ? ' selected' : '');
      b.textContent = label;
      b.onclick = () => {
        startGame('practice', key, { paused: true, keep: true });
        toast('已重置到同一起点');
      };
      host.appendChild(b);
    }
  } else {
    block.classList.add('hidden');
  }
  el('reduceCheck').checked = reduced;
}

/* ---------------- 事件/提示 ---------------- */
function toast(text, ms = 1800) {
  const t = el('toast');
  t.textContent = text;
  t.classList.add('show');
  toastUntil = performance.now() + ms;
}

function processEvents() {
  if (!world) return;
  let strongestImpact = null;
  for (const e of world.events) {
    if (e.seq <= lastEventSeq) continue;
    lastEventSeq = e.seq;
    if (e.type === 'impact') {
      if (!strongestImpact || e.intensity > strongestImpact.intensity) strongestImpact = e;
    } else sound.handleEvent(e);
    const type = e.type;
    if (type === 'attach') toast(`已接挂 ${TYPES[e.cargoType] ? TYPES[e.cargoType].label : ''} · 挂点 ${e.slot + 1}`);
    else if (type === 'release' && e.why === 'manual') toast(`已释放挂点 ${e.slot + 1}`);
    else if (type === 'bank') toast(`入库 +¥${e.value}`);
    else if (type === 'wet') toast('货物潮湿：本局回收价值七五折');
    else if (type === 'fenceBreak') toast('轻围栏被撞开！捷径已通');
    else if (type === 'damage') toast('货物受损，价值下降');
    else if (type === 'destroyed') toast('货物报废');
    else if (type === 'crushed') toast('货物被清场吞没');
    else if (type === 'zoneEnter') toast('已进入回收区 · 单向收尾，拉齐货物即撤离', 2600);
  }
  if (strongestImpact) sound.handleEvent(strongestImpact);
  if (toastUntil && performance.now() > toastUntil) {
    el('toast').classList.remove('show');
    toastUntil = 0;
  }
}

function attachAction() {
  if (!world || world.status !== 'running') return { ok: false, reason: 'notPlaying' };
  const res = attachNearest(world);
  if (!res.ok) {
    const tips = {
      none: '附近没有可接的货物',
      noSlot: '三个挂点都满了',
      ended: '本局已结束',
    };
    toast(tips[res.reason] || '无法接挂');
  } else {
    toast(`已接挂 · 挂点 ${res.slot + 1}`);
  }
  obs = observe(world);
  return res;
}

function releaseAction(slot) {
  if (!world || world.status !== 'running') return { ok: false, reason: 'notPlaying' };
  const res = releaseCargo(world, slot);
  if (!res.ok) {
    if (res.reason === 'empty') toast(`挂点 ${slot + 1} 是空的`);
    return res;
  }
  toast(`已释放挂点 ${slot + 1}`);
  obs = observe(world);
  return res;
}

/* ---------------- 键盘 ---------------- */
const GAME_KEYS = new Set([
  'KeyW', 'KeyA', 'KeyS', 'KeyD',
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
  'Space', 'KeyE', 'Digit1', 'Digit2', 'Digit3', 'KeyR', 'KeyP', 'Escape',
]);

function onKeyDown(ev) {
  if (ev.target?.matches?.('input, select, textarea')) return;
  if (ev.target?.matches?.('[data-audio-toggle]') && (ev.code === 'Space' || ev.code === 'Enter')) return;
  if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
  if (GAME_KEYS.has(ev.code)) ev.preventDefault();
  if (ev.repeat) {
    if (['KeyE', 'Digit1', 'Digit2', 'Digit3', 'KeyR', 'Space', 'Escape', 'KeyP'].includes(ev.code)) return;
  }
  keys.add(ev.code);

  if (state === 'menu') {
    if (ev.code === 'Enter' || ev.code === 'Space') startGame(mode, loadout);
    return;
  }
  if (state === 'ended') {
    if (ev.code === 'KeyR' || ev.code === 'Space' || ev.code === 'Enter') restartCurrent();
    else if (ev.code === 'Escape') backToMenu();
    return;
  }
  if (ev.code === 'Space' || ev.code === 'Escape' || ev.code === 'KeyP') {
    if (state === 'playing') pauseGame();
    else if (state === 'paused') resumeGame();
    return;
  }
  if (state === 'paused') {
    if (ev.code === 'KeyR') restartCurrent();
    return;
  }
  if (state === 'playing') {
    if (ev.code === 'KeyR') restartCurrent();
    else if (ev.code === 'KeyE') attachAction();
    else if (ev.code === 'Digit1') releaseAction(0);
    else if (ev.code === 'Digit2') releaseAction(1);
    else if (ev.code === 'Digit3') releaseAction(2);
    else if (ev.code === 'Escape') pauseGame();
  }
}

function onKeyUp(ev) {
  keys.delete(ev.code);
}

/* ---------------- 菜单 UI ---------------- */
function syncStartUI() {
  document.querySelectorAll('.mode-card').forEach((c) => {
    c.classList.toggle('selected', c.dataset.mode === mode);
  });
  el('loadoutBlock').classList.toggle('hidden', mode !== 'practice');
  el('startBtn').textContent = mode === 'practice' ? '开始练习' : '开始撤离';
  document.querySelectorAll('#loadoutChips .chip').forEach((c) => {
    c.classList.toggle('selected', c.dataset.lo === loadout);
  });
  document.querySelectorAll('#mapChips .chip').forEach((c) => {
    c.classList.toggle('selected', c.dataset.map === mapChoice);
  });
  const hint = el('mapHint');
  if (mapChoice === 'random') {
    hint.textContent = '随机地图 + 随机布局；开局后再随机会避开刚玩过的布局。';
  } else {
    const map = MAPS[mapChoice];
    hint.textContent = `${map.name}：${map.tagline}。每局在该图的 3 组预设布局中抽一组。`;
    if (mapChoice === 'fjord') hint.textContent += ' 可涉水，货物入水后本局七五折。';
  }
}

function applyReduced(v) {
  reduced = !!v;
  safeSet(REDUCE_KEY, reduced ? '1' : '0');
  if (renderer) renderer.setReduced(reduced);
  el('reduceBtn').textContent = `减少动态效果：${reduced ? '开' : '关'}`;
  el('reduceCheck').checked = reduced;
}

function exportReplayFile() {
  if (!world) return;
  const data = exportReplay(world);
  const blob = new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `scrap-run-replay-${Date.now()}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
  toast(data.truncated ? '回放已导出（超长已截断，见文件标记）' : '回放 JSON 已导出', 2400);
}

/* ---------------- 初始化 ---------------- */
function boot() {
  const savedVolume = safeGet(VOLUME_KEY);
  const volume = savedVolume === null ? 0.45 : Number(savedVolume);
  sound.setVolume(Number.isFinite(volume) ? volume : 0.45);
  for (const button of document.querySelectorAll('[data-audio-toggle]')) {
    button.addEventListener('click', () => {
      toggleSound();
      button.blur();
    });
  }
  for (const slider of document.querySelectorAll('[data-audio-volume]')) {
    slider.addEventListener('input', () => {
      sound.setVolume(Number(slider.value) / 100);
      safeSet(VOLUME_KEY, String(sound.getState().volume));
    });
  }
  reduced = reducedPref();

  el('cardPractice').addEventListener('click', () => {
    mode = 'practice';
    syncStartUI();
  });
  el('cardEscape').addEventListener('click', () => {
    mode = 'escape';
    syncStartUI();
  });
  document.querySelectorAll('#mapChips .chip').forEach((c) => {
    c.addEventListener('click', () => {
      mapChoice = c.dataset.map === 'random' || MAPS[c.dataset.map] ? c.dataset.map : 'random';
      syncStartUI();
      if (state === 'menu') drawMenuPreview();
    });
  });
  document.querySelectorAll('#loadoutChips .chip').forEach((c) => {
    c.addEventListener('click', () => {
      loadout = c.dataset.lo;
      syncStartUI();
    });
  });
  el('startBtn').addEventListener('click', () => startGame(mode, loadout));
  el('reduceBtn').addEventListener('click', () => applyReduced(!reduced));
  el('reduceCheck').addEventListener('change', (e) => applyReduced(e.target.checked));
  el('resumeBtn').addEventListener('click', resumeGame);
  el('pauseRestartBtn').addEventListener('click', restartCurrent);
  el('pauseRandomBtn').addEventListener('click', () => randomizeGame({ paused: true }));
  el('pauseMenuBtn').addEventListener('click', backToMenu);
  el('pauseExportBtn').addEventListener('click', exportReplayFile);
  el('againBtn').addEventListener('click', restartCurrent);
  el('endRandomBtn').addEventListener('click', () => randomizeGame());
  el('endMenuBtn').addEventListener('click', backToMenu);
  el('endExportBtn').addEventListener('click', exportReplayFile);

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', () => {
    sound.setPlaying(false);
    clearKeys();
    if (state === 'playing') pauseGame();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      sound.setPlaying(false);
      clearKeys();
      if (state === 'playing') pauseGame();
    }
  });
  window.addEventListener('pagehide', () => sound.dispose());
  window.addEventListener('resize', () => {
    if (!renderer) return;
    renderer.resize(window.innerWidth, window.innerHeight, window.devicePixelRatio);
    if (world) {
      obs = observe(world);
      renderer.draw(world, obs);
    } else if (state === 'menu') {
      drawMenuPreview();
    }
  });

  const img = new Image();
  img.onload = () => {
    atlas = img;
    const land = new Image();
    land.onload = () => finishBoot(land);
    land.onerror = () => finishBoot(null);
    land.src = landscapeSrc();
  };
  img.onerror = () => {
    el('startBtn').disabled = true;
    el('startBtn').textContent = '图集缺失';
    const p = document.querySelector('.tagline');
    if (p) p.textContent = '素材加载失败：请通过 node build.mjs 生成 dist/index.html 后运行。';
  };
  img.src = atlasSrc();
}

function finishBoot(landImage) {
  landscape = landImage;
  renderer = createRenderer(canvas, atlas, SPRITES, landscape, LANDSCAPE_SPRITES);
  renderer.resize(window.innerWidth, window.innerHeight, window.devicePixelRatio);
  applyReduced(reduced);
  syncStartUI();
  drawMenuPreview();
  if (new URLSearchParams(window.location.search).get('qa') === '1') {
    installQA();
  }
}

/* ---------------- QA ---------------- */
function installQA() {
  window.gameQA = {
    feedbackState: () => renderer?.feedbackStats(),
    audioState: () => sound.getState(),
    audioLevel: () => sound.sampleLevel(),
    observe: () => (world ? observe(world) : null),
    restart: (options = {}) => {
      const m = options.mode === 'escape' ? 'escape' : options.mode === 'practice' ? 'practice' : mode;
      const lo = options.loadout || loadout;
      const explicit =
        options.mapId !== undefined || options.seed !== undefined || options.layoutId !== undefined;
      startGame(m, lo, {
        paused: true,
        keep: !explicit && !!world,
        mapId: options.mapId,
        seed: options.seed,
        layoutId: options.layoutId,
      });
      return true;
    },
    randomize: (options = {}) => {
      if (!renderer) return null;
      randomizeGame({ paused: options.paused !== false });
      return { mapId: world.mapId, layoutId: world.layoutId, seed: world.seed };
    },
    advance: (seconds, input) => {
      if (!world) return null;
      if (state === 'playing') pauseGame(false);
      return stepHeadless(seconds, input);
    },
    attach: () => attachAction(),
    release: (slot) => releaseAction(slot),
    pause: () => pauseGame(),
    resume: () => resumeGame(),
    start: (options = {}) => {
      startGame(options.mode === 'escape' ? 'escape' : 'practice', options.loadout || loadout, {
        mapId: options.mapId,
        seed: options.seed,
        layoutId: options.layoutId,
      });
      return true;
    },
    get state() {
      return state;
    },
    get mode() {
      return mode;
    },
    get loadout() {
      return loadout;
    },
    get mapId() {
      return world ? world.mapId : null;
    },
    get layoutId() {
      return world ? world.layoutId : null;
    },
    get seed() {
      return world ? world.seed : null;
    },
    get mapChoice() {
      return mapChoice;
    },
    setMapChoice: (v) => {
      mapChoice = v === 'random' || MAPS[v] ? v : 'random';
      syncStartUI();
      if (state === 'menu') drawMenuPreview();
      return mapChoice;
    },
    get landscapeLoaded() {
      return !!(landscape && LANDSCAPE_SPRITES && LANDSCAPE_SPRITES.mountain);
    },
    get landscapeSprites() {
      return Object.keys(LANDSCAPE_SPRITES || {});
    },
    get menuPreviewMap() {
      return MAPS[mapChoice] ? mapChoice : 'fjord';
    },
  };
  window.__scrapWorld = () => world;
  window.__scrapFind = () => (world ? findAttachable(world) : null);
  window.__scrapCFG = CFG;
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot);
} else {
  boot();
}
