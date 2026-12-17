// Local Web Audio synthesis. The AudioContext is created only after an explicit sound toggle.
const clamp01 = value => Number.isFinite(Number(value)) ? Math.max(0, Math.min(1, Number(value))) : 0;

function noiseBuffer(context) {
  const buffer = context.createBuffer(1, context.sampleRate * 2, context.sampleRate);
  const data = buffer.getChannelData(0);
  let seed = 731;
  for (let index = 0; index < data.length; index++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    data[index] = seed / 2147483648 - 1;
  }
  return buffer;
}

// Each body contributes a resonance. Pair recipes stay symmetric and reuse these small profiles.
const MATERIAL_SOUNDS = {
  truck:     { hz: 83, tail: .15, ring: .14, noise: 650, grit: .09, weight: 1 },
  wall:      { hz: 118, tail: .09, ring: .065, noise: 1250, grit: .16, weight: 1 },
  container: { hz: 174, tail: .24, ring: .14, noise: 1400, grit: .10, weight: 1 },
  fence:     { hz: 340, tail: .19, ring: .10, noise: 1800, grit: .10, weight: .7 },
  rock:      { hz: 64, tail: .12, ring: .10, noise: 1000, grit: .20, weight: 1 },
  pine:      { hz: 142, tail: .08, ring: .12, noise: 750, grit: .12, weight: .85 },
  snowpine:  { hz: 132, tail: .075, ring: .11, noise: 700, grit: .12, weight: .85 },
  rubble:    { hz: 210, tail: .065, ring: .065, noise: 1900, grit: .18, weight: .8 },
  barrel:    { hz: 196, tail: .30, ring: .19, noise: 1000, grit: .075, weight: .65 },
  cone:      { hz: 260, tail: .055, ring: .06, noise: 600, grit: .06, weight: .3 },
  light:     { hz: 230, tail: .075, ring: .10, noise: 1100, grit: .12, weight: .55 },
  heavy:     { hz: 72, tail: .20, ring: .20, noise: 700, grit: .10, weight: 1 },
  scrap:     { hz: 390, tail: .13, ring: .12, noise: 1700, grit: .15, weight: .85 },
};

export function impactRecipe(sourceMaterial, targetMaterial, strength = .8) {
  const a = MATERIAL_SOUNDS[sourceMaterial] || MATERIAL_SOUNDS.truck;
  const b = MATERIAL_SOUNDS[targetMaterial] || MATERIAL_SOUNDS.wall;
  const energy = (.18 + .82 * clamp01(strength)) * Math.sqrt(a.weight * b.weight);
  const damp = Math.min(a.tail, b.tail) < .085 ? .72 : 1;
  return {
    notes: [a, b].map(p => [p.hz, 0, p.tail * damp, p.ring * energy, p.hz * .72]),
    noise: [Math.sqrt(a.noise * b.noise), 260, .08 + Math.max(a.tail, b.tail) * .25, (a.grit + b.grit) * .55 * energy]
  };
}

export function createAudioGraph(context, { maxSpeed = 240, crusherDelay = 10 } = {}) {
  const master = context.createGain();
  master.gain.value = 0;
  const limiter = context.createDynamicsCompressor();
  limiter.threshold.value = -14;
  limiter.knee.value = 12;
  limiter.ratio.value = 12;
  limiter.attack.value = 0.003;
  limiter.release.value = 0.12;
  const analyser = context.createAnalyser();
  analyser.fftSize = 256;
  master.connect(limiter);
  limiter.connect(analyser);
  analyser.connect(context.destination);

  const engineGain = context.createGain();
  engineGain.gain.value = 0;
  const engineFilter = context.createBiquadFilter();
  engineFilter.type = 'lowpass';
  engineFilter.frequency.value = 280;
  engineFilter.Q.value = 0.45;
  engineFilter.connect(engineGain);
  engineGain.connect(master);
  const motor = context.createOscillator();
  motor.type = 'triangle';
  motor.frequency.value = 46;
  motor.connect(engineFilter);
  const sub = context.createOscillator();
  sub.type = 'triangle';
  sub.frequency.value = 23;
  const subGain = context.createGain();
  subGain.gain.value = 0.8;
  sub.connect(subGain);
  subGain.connect(engineFilter);
  motor.start();
  sub.start();
  // A quiet low-rate amplitude pulse suggests engine firing without adding a sharp buzz.
  const firing = context.createOscillator();
  firing.type = 'sine';
  firing.frequency.value = 13;
  const firingGain = context.createGain();
  firingGain.gain.value = .014;
  firing.connect(firingGain);
  firingGain.connect(engineGain.gain);
  firing.start();

  const noise = noiseBuffer(context);
  const texture = context.createBufferSource();
  texture.buffer = noise;
  texture.loop = true;
  const layers = {};
  for (const [name, type, frequency] of [
    ['road', 'bandpass', 650],
    ['water', 'lowpass', 1450],
    ['crusher', 'lowpass', 180]
  ]) {
    const filter = context.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = frequency;
    filter.Q.value = 0.55;
    const gain = context.createGain();
    gain.gain.value = 0;
    texture.connect(filter);
    filter.connect(gain);
    gain.connect(master);
    layers[name] = { filter, gain };
  }
  texture.start();

  function target(parameter, value, seconds = 0.06) {
    parameter.setTargetAtTime(value, context.currentTime, seconds);
  }

  function update(snapshot, input, playing) {
    const speed = clamp01((snapshot?.truck.speed || 0) / maxSpeed);
    const throttle = Math.max(clamp01(input?.throttle), clamp01(input?.brake) * (speed < .35 ? .6 : 0));
    const load = clamp01((snapshot?.loadMass || 0) / 9);
    const truckWater = clamp01(snapshot?.truck.waterFraction);
    const cargoWater = (snapshot?.cargo || []).filter(c => c.slot !== null && !c.banked && !c.crushed)
      .reduce((sum, c) => sum + clamp01(c.waterFraction) * Math.min(1, Math.hypot(c.vx || 0, c.vy || 0) / maxSpeed), 0);
    const water = Math.max(truckWater, clamp01(cargoWater * .4));
    const distance = snapshot ? snapshot.truck.x - snapshot.crusherX : Infinity;
    const clearing = playing && snapshot?.crusherActive && snapshot.time >= crusherDelay;
    const proximity = clearing ? clamp01(1 - distance / 650) : 0;
    const rpm = 46 + throttle * 20 + speed * 30 - load * 8;
    target(motor.frequency, rpm);
    target(firing.frequency, 12 + speed * 9 + throttle * 4);
    target(firingGain.gain, playing ? .012 + throttle * .008 : 0);
    target(sub.frequency, rpm * .5);
    target(engineFilter.frequency, 220 + throttle * 80 + speed * 90);
    target(engineGain.gain, playing ? 0.065 + throttle * 0.045 + speed * 0.025 : 0);
    target(layers.road.gain.gain, playing ? speed * (1 - truckWater) * 0.04 : 0);
    target(layers.water.gain.gain, playing ? water * (0.07 + speed * 0.30) : 0);
    target(layers.crusher.gain.gain, proximity * proximity * 0.2);
  }

  return {
    master, analyser, noise, update,
    setVolume(volume) { target(master.gain, clamp01(volume) * 0.6, 0.025); },
    stopLoops() {
      firingGain.gain.setValueAtTime(0, context.currentTime);
      engineGain.gain.setValueAtTime(0, context.currentTime);
      for (const layer of Object.values(layers)) layer.gain.gain.setValueAtTime(0, context.currentTime);
    }
  };
}

export function scheduleCue(context, destination, kind, options = {}) {
  const intensity = 0.2 + 0.8 * clamp01(options.strength ?? 0.8);
  let notes = [];
  let noise = null;
  switch (kind) {
    case 'ready': notes = [[660, 0, 0.09, 0.12], [880, 0.06, 0.12, 0.09]]; break;
    case 'attach': notes = [[760, 0, 0.08, 0.2], [1180, 0.015, 0.1, 0.08]]; break;
    case 'release': notes = [[500, 0, 0.1, 0.15], [280, 0.035, 0.08, 0.1]]; break;
    case 'bank': notes = [[440, 0, 0.13, 0.16], [660, 0.08, 0.15, 0.12]]; break;
    case 'success': notes = [[440, 0, 0.14, 0.15], [660, 0.1, 0.14, 0.12], [880, 0.2, 0.2, 0.1]]; break;
    case 'caught': notes = [[180, 0, 0.2, 0.13], [110, 0.15, 0.3, 0.14]]; break;
    case 'alert': notes = [[780, 0, 0.08, 0.1], [780, 0.12, 0.08, 0.07]]; break;
    case 'wet': noise = [1500, 320, 0.38, 0.34 * intensity]; break;
    case 'destroyed': noise = [2600, 500, 0.28, 0.24]; notes = [[150, 0, 0.13, 0.1]]; break;
    case 'fenceBreak': noise = [1800, 350, 0.23, 0.2]; notes = [[220, 0, 0.13, 0.13]]; break;
    case 'impact': {
      const recipe = impactRecipe(options.sourceMaterial || 'truck', options.targetMaterial || options.material, options.strength);
      notes = recipe.notes;
      noise = recipe.noise;
      break;
    }
    default: return null;
  }

  const sources = [];
  const nodes = [];
  let ended = 0;
  let closed = false;
  const voice = {
    onEnded: null,
    stop() {
      if (closed) return;
      closed = true;
      for (const source of sources) {
        try { source.stop(); } catch {}
      }
      for (const node of nodes) node.disconnect();
      voice.onEnded?.();
    }
  };
  function register(source, gain, duration, delay = 0) {
    const start = context.currentTime + delay;
    const amplitude = gain.gain.value;
    gain.gain.setValueAtTime(0.00001, start);
    gain.gain.linearRampToValueAtTime(amplitude, start + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    source.onended = () => {
      ended++;
      if (ended === sources.length) voice.stop();
    };
    sources.push(source);
    nodes.push(source, gain);
    source.start(start);
    source.stop(start + duration + 0.015);
  }

  for (const [frequency, delay, duration, amplitude, endFrequency] of notes) {
    const oscillator = context.createOscillator();
    oscillator.type = 'triangle';
    oscillator.frequency.setValueAtTime(frequency, context.currentTime + delay);
    if (endFrequency) oscillator.frequency.exponentialRampToValueAtTime(endFrequency, context.currentTime + delay + duration);
    const gain = context.createGain();
    gain.gain.value = amplitude * (options.gain ?? 1);
    oscillator.connect(gain);
    gain.connect(destination);
    register(oscillator, gain, duration, delay);
  }
  if (noise) {
    const [frequency, endFrequency, duration, amplitude] = noise;
    const source = context.createBufferSource();
    source.buffer = options.noise || noiseBuffer(context);
    const filter = context.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(frequency, context.currentTime);
    filter.frequency.exponentialRampToValueAtTime(endFrequency, context.currentTime + duration);
    const gain = context.createGain();
    gain.gain.value = amplitude * (options.gain ?? 1);
    source.connect(filter);
    filter.connect(gain);
    gain.connect(destination);
    nodes.push(filter);
    register(source, gain, duration);
  }
  return voice;
}

export function createGameAudio({ onStateChange = () => {}, maxSpeed = 240, crusherDelay = 10 } = {}) {
  let context = null;
  let graph = null;
  let enabled = false;
  let playing = false;
  let volume = 0.45;
  let suspendTimer = null;
  let generation = 0;
  let lastAlert = -Infinity;
  let lastSnapshot = null;
  let lastInput = null;
  let error = '';
  const voices = new Set();
  const cooldowns = new Map();
  const counts = {};
  let lastImpact = null;
  const sample = new Float32Array(256);

  function notify() { onStateChange(); }
  function cancelSuspension() {
    if (suspendTimer !== null) clearTimeout(suspendTimer);
    suspendTimer = null;
  }
  function clearVoices() {
    for (const voice of [...voices]) voice.stop();
    voices.clear();
  }
  function suspendLater(delay, token) {
    suspendTimer = setTimeout(() => {
      suspendTimer = null;
      if (token !== generation || playing) return;
      context?.suspend().catch(() => {});
    }, delay);
  }
  function play(kind, options = {}, allowStopped = false) {
    if (!enabled || !context || context.state !== 'running' || (!playing && !allowStopped)) return false;
    const now = context.currentTime;
    const gap = kind === 'wet' ? 0.25 : kind === 'impact' ? 0.07 : 0.06;
    if (now - (cooldowns.get(kind) ?? -Infinity) < gap || voices.size >= 6) return false;
    const voice = scheduleCue(context, graph.master, kind, { ...options, noise: graph.noise });
    if (!voice) return false;
    cooldowns.set(kind, now);
    counts[kind] = (counts[kind] || 0) + 1;
    voices.add(voice);
    voice.onEnded = () => voices.delete(voice);
    return true;
  }

  async function setEnabled(next) {
    const token = ++generation;
    enabled = !!next;
    error = '';
    cancelSuspension();
    if (!enabled) {
      clearVoices();
      graph?.stopLoops();
      if (graph) graph.master.gain.setValueAtTime(0, context.currentTime);
      if (context) {
        await context.suspend().catch(failure => {
          if (token === generation) error = failure.message;
        });
      }
      notify();
      return false;
    }
    try {
      if (!context || context.state === 'closed') {
        clearVoices();
        const Audio = globalThis.AudioContext || globalThis.webkitAudioContext;
        if (!Audio) throw new Error('当前浏览器不支持音频');
        context = new Audio();
        graph = createAudioGraph(context, { maxSpeed, crusherDelay });
        context.onstatechange = notify;
      }
      await context.resume();
      if (token !== generation || !enabled) return enabled;
      if (context.state !== 'running') throw new Error('声音尚未启动，请再次点击');
      graph.setVolume(volume);
      graph.update(lastSnapshot, lastInput, playing);
      play('ready', {}, true);
      if (!playing) suspendLater(300, token);
    } catch (failure) {
      if (token !== generation) return enabled;
      enabled = false;
      error = failure.message || '声音启动失败';
      if (graph) graph.master.gain.setValueAtTime(0, context.currentTime);
    }
    notify();
    return enabled;
  }

  function setPlaying(next) {
    const token = ++generation;
    playing = !!next;
    cancelSuspension();
    if (!context) { notify(); return; }
    if (!playing || !enabled) {
      clearVoices();
      graph.stopLoops();
      graph.master.gain.setValueAtTime(0, context.currentTime);
      context.suspend().catch(() => {});
    } else {
      context.resume().then(() => {
        if (token !== generation || !enabled || !playing) return;
        graph.setVolume(volume);
        graph.update(lastSnapshot, lastInput, true);
        notify();
      }).catch(failure => {
        if (token !== generation) return;
        error = failure.message;
        notify();
      });
    }
    notify();
  }

  function update(snapshot, input) {
    lastSnapshot = snapshot;
    lastInput = input;
    if (!graph || !enabled || !playing) return;
    graph.update(snapshot, input, true);
    if (snapshot.crusherActive && snapshot.time >= crusherDelay &&
        snapshot.truck.x - snapshot.crusherX < 180 && context.currentTime - lastAlert > 2.5) {
      if (play('alert')) lastAlert = context.currentTime;
    }
  }

  function reset() {
    generation++;
    cancelSuspension();
    clearVoices();
    cooldowns.clear();
    lastAlert = -Infinity;
    lastSnapshot = null;
    lastInput = null;
    graph?.stopLoops();
  }

  function finish(status) {
    const token = ++generation;
    playing = false;
    cancelSuspension();
    clearVoices();
    graph?.stopLoops();
    if (enabled && context?.state === 'running') {
      graph.setVolume(volume);
      play(status === 'escaped' ? 'success' : 'caught', {}, true);
      suspendLater(700, token);
    }
    notify();
  }

  return {
    setEnabled, setPlaying, update, reset, finish,
    handleEvent(event) {
      // Wet is a value-state change; waterEnter owns the splash, including repeat entries.
      if (event.type === 'wet') return false;
      const distance = lastSnapshot && Number.isFinite(event.x) ? Math.hypot(event.x - lastSnapshot.truck.x, event.y - lastSnapshot.truck.y) : 0;
      if (distance > 850) return false;
      const gain = Math.max(.08, 1 - distance / 900);
      const result = play(event.type === 'waterEnter' ? 'wet' : event.type, {
        strength: event.intensity, material: event.material, sourceMaterial: event.sourceMaterial,
        targetMaterial: event.targetMaterial, gain
      });
      if (result && event.type === 'impact') lastImpact = { source: event.sourceMaterial, target: event.targetMaterial, strength: event.intensity };
      return result;
    },
    setVolume(value) {
      volume = clamp01(value);
      if (enabled && context?.state === 'running') graph.setVolume(volume);
      notify();
    },
    getState() {
      return {
        enabled, playing, volume, error,
        contextState: context?.state || 'uninitialized',
        voices: voices.size, maxVoices: 6, effectCounts: { ...counts }, lastImpact
      };
    },
    sampleLevel() {
      if (!graph || context.state !== 'running') return 0;
      graph.analyser.getFloatTimeDomainData(sample);
      let sum = 0;
      for (const value of sample) sum += value * value;
      return Math.sqrt(sum / sample.length);
    },
    dispose() {
      generation++;
      cancelSuspension();
      clearVoices();
      graph?.stopLoops();
      context?.close().catch(() => {});
      context = null;
      graph = null;
      enabled = false;
      playing = false;
      notify();
    }
  };
}
