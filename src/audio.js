// ---------------------------------------------------------------------------
// Procedural audio engine. Every sound is synthesized on the fly with the
// Web Audio API (filtered noise bursts + oscillator sweeps) — no audio files,
// so the game stays fully self-contained.
//
// The AudioContext is created lazily and only "unlocked" (resumed) after a
// user gesture, per browser autoplay rules. Until then sounds are scheduled
// but silent. All public methods are safe to call before unlock / when audio
// is unavailable — they simply no-op.
// ---------------------------------------------------------------------------

import {
  GRASS, DIRT, STONE, SAND, WOOD, LEAVES, WATER, PLANKS,
  TALL_GRASS, FLOWER_RED, FLOWER_YELLOW, BEDROCK,
  GLASS, COAL_ORE, IRON_ORE, GOLD_ORE, TORCH,
} from './blocks.js';

// Block id -> sound material category.
const MAT_BY_ID = {
  [GRASS]: 'soft', [DIRT]: 'soft',
  [STONE]: 'stone', [BEDROCK]: 'stone',
  [COAL_ORE]: 'stone', [IRON_ORE]: 'stone', [GOLD_ORE]: 'stone',
  [SAND]: 'sand',
  [WOOD]: 'wood', [PLANKS]: 'wood', [TORCH]: 'wood',
  [LEAVES]: 'leaf', [TALL_GRASS]: 'leaf', [FLOWER_RED]: 'leaf', [FLOWER_YELLOW]: 'leaf',
  [WATER]: 'water',
  [GLASS]: 'glass',
};

// Per-material synthesis presets.
const MAT_PRESET = {
  soft:  { filter: 'lowpass',  freq: 700,  q: 0.7, dig: 0.22, brk: 0.40, tone: 180 },
  stone: { filter: 'bandpass', freq: 1400, q: 1.2, dig: 0.28, brk: 0.50, tone: 120 },
  wood:  { filter: 'bandpass', freq: 520,  q: 1.6, dig: 0.26, brk: 0.45, tone: 200 },
  sand:  { filter: 'lowpass',  freq: 520,  q: 0.5, dig: 0.18, brk: 0.34, tone: 150 },
  leaf:  { filter: 'highpass', freq: 1800, q: 0.7, dig: 0.14, brk: 0.26, tone: 300 },
  water: { filter: 'lowpass',  freq: 900,  q: 0.7, dig: 0.20, brk: 0.35, tone: 220 },
  glass: { filter: 'highpass', freq: 2600, q: 0.8, dig: 0.16, brk: 0.30, tone: 900 },
};

export class AudioEngine {
  constructor(settings) {
    this.settings = settings;      // { volume }
    this.ctx = null;                // live AudioContext (lazy)
    this.master = null;             // master gain -> destination
    this.noiseBuffer = null;        // shared 1s white-noise buffer
    this._unlocked = false;
  }

  // --- context / graph setup ------------------------------------------------
  _ensureCtx() {
    if (this.ctx) return this.ctx;
    const AC = (typeof window !== 'undefined') && (window.AudioContext || window.webkitAudioContext);
    if (!AC) return null;
    try {
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.settings.volume;
      this.master.connect(this.ctx.destination);
      this.noiseBuffer = this._makeNoise(this.ctx);
    } catch { return null; }
    return this.ctx;
  }

  _makeNoise(ctx) {
    const len = Math.floor(ctx.sampleRate * 1);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return buf;
  }

  // Call from a user gesture (click / keypress) to satisfy autoplay rules.
  unlock() {
    const ctx = this._ensureCtx();
    if (ctx && ctx.state === 'suspended') { try { ctx.resume(); } catch { /* ignore */ } }
    this._unlocked = true;
  }

  setVolume(v) {
    this.settings.volume = v;
    if (this.master) this.master.gain.value = v;
  }

  get unlocked() { return this._unlocked; }
  get state() { return this.ctx ? this.ctx.state : 'none'; }

  // --- low-level synthesis helpers -----------------------------------------
  _mat(id) { return MAT_BY_ID[id] || 'soft'; }
  _preset(id) { return MAT_PRESET[this._mat(id)] || MAT_PRESET.soft; }

  _noiseSource(ctx) {
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;
    return src;
  }

  // Percussive envelope: silence -> peak (attack) -> silence (exp decay).
  _env(ctx, t, attack, dur, peak) {
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    return g;
  }

  // A burst of filtered noise (the workhorse for digs / breaks / steps).
  _noiseHit(ctx, t, o) {
    const src = this._noiseSource(ctx);
    if (o.rate) src.playbackRate.value = o.rate;
    const filt = ctx.createBiquadFilter();
    filt.type = o.filterType;
    const f0 = o.freq * (0.92 + Math.random() * 0.16); // slight variation
    filt.frequency.setValueAtTime(f0, t);
    if (o.freqTo) filt.frequency.exponentialRampToValueAtTime(o.freqTo, t + o.dur);
    if (o.q) filt.Q.value = o.q;
    const g = this._env(ctx, t, Math.min(0.012, o.dur * 0.25), o.dur, o.peak);
    src.connect(filt); filt.connect(g); g.connect(this.master);
    src.start(t); src.stop(t + o.dur + 0.05);
  }

  // A pitched oscillator blip / sweep (thuds, blips, droplets).
  _toneHit(ctx, t, o) {
    const osc = ctx.createOscillator();
    osc.type = o.type;
    osc.frequency.setValueAtTime(o.freq, t);
    if (o.freqTo) osc.frequency.exponentialRampToValueAtTime(o.freqTo, t + o.dur);
    const g = this._env(ctx, t, Math.min(0.01, o.dur * 0.2), o.dur, o.peak);
    osc.connect(g); g.connect(this.master);
    osc.start(t); osc.stop(t + o.dur + 0.05);
  }

  // --- public sounds ---------------------------------------------------------
  // Short tick played repeatedly while a block is being broken.
  dig(id) {
    const ctx = this._ensureCtx(); if (!ctx) return;
    const p = this._preset(id), t = ctx.currentTime;
    this._noiseHit(ctx, t, { dur: 0.06, filterType: p.filter, freq: p.freq, q: p.q, peak: p.dig });
  }

  // The satisfying "pop" when a block finally breaks. Layered per material:
  //   1) a low body thud (the weight of the block coming apart),
  //   2) the material's signature noise crunch,
  //   3) a scatter of short delayed debris ticks so it reads as fragments
  //      flying, not a single swoosh. Glass adds bright shatter pings.
  breakBlock(id) {
    const ctx = this._ensureCtx(); if (!ctx) return;
    const mat = this._mat(id);
    const p = this._preset(id), t = ctx.currentTime;

    // 1) Body thud.
    this._toneHit(ctx, t, { dur: 0.16, type: 'sine', freq: p.tone * 1.2, freqTo: p.tone * 0.5, peak: p.brk * 0.55 });

    // 2) Main crunch — the material's character, with a little pitch variance
    //    so repeated breaks never sound identical.
    this._noiseHit(ctx, t, {
      dur: 0.16, filterType: p.filter,
      freq: p.freq * (0.9 + Math.random() * 0.2), freqTo: p.freq * 0.45,
      q: p.q, peak: p.brk,
    });

    // 3) Debris scatter — count, brightness and timing vary by material.
    const debris = {
      stone: { n: 4, type: 'bandpass', freq: 1800, peak: 0.15, spread: 0.10 },
      wood:  { n: 3, type: 'bandpass', freq: 700,  peak: 0.13, spread: 0.08 },
      soft:  { n: 2, type: 'lowpass',  freq: 500,  peak: 0.10, spread: 0.06 },
      sand:  { n: 4, type: 'lowpass',  freq: 700,  peak: 0.09, spread: 0.12 },
      leaf:  { n: 3, type: 'highpass', freq: 2400, peak: 0.07, spread: 0.09 },
      glass: { n: 5, type: 'highpass', freq: 3200, peak: 0.13, spread: 0.14 },
      water: { n: 2, type: 'bandpass', freq: 900,  peak: 0.10, spread: 0.07 },
    }[mat] || { n: 2, type: 'lowpass', freq: 800, peak: 0.10, spread: 0.08 };
    for (let i = 0; i < debris.n; i++) {
      const dt = 0.02 + Math.random() * debris.spread * 2;
      this._noiseHit(ctx, t + dt, {
        dur: 0.04 + Math.random() * 0.03,
        filterType: debris.type,
        freq: debris.freq * (0.8 + Math.random() * 0.5),
        q: 1.0,
        peak: debris.peak * (0.6 + Math.random() * 0.6),
      });
    }

    // Glass: bright shatter pings on top of the crunch.
    if (mat === 'glass') {
      this._toneHit(ctx, t, { dur: 0.10, type: 'triangle', freq: 2400, freqTo: 1800, peak: 0.09 });
      this._toneHit(ctx, t + 0.03, { dur: 0.08, type: 'triangle', freq: 3100, freqTo: 2200, peak: 0.06 });
    }
  }

  place(id) {
    const ctx = this._ensureCtx(); if (!ctx) return;
    const p = this._preset(id), t = ctx.currentTime;
    this._noiseHit(ctx, t, { dur: 0.08, filterType: p.filter, freq: p.freq * 1.1, q: p.q, peak: p.dig * 1.3 });
    this._toneHit(ctx, t, { dur: 0.07, type: 'triangle', freq: p.tone * 1.6, freqTo: p.tone, peak: p.dig * 0.6 });
  }

  step(id) {
    const ctx = this._ensureCtx(); if (!ctx) return;
    const t = ctx.currentTime;
    this._noiseHit(ctx, t, { dur: 0.05, filterType: 'lowpass', freq: 900 * (0.9 + Math.random() * 0.2), q: 0.6, peak: 0.32 });
  }

  jump() {
    const ctx = this._ensureCtx(); if (!ctx) return;
    const t = ctx.currentTime;
    this._noiseHit(ctx, t, { dur: 0.16, filterType: 'bandpass', freq: 320, freqTo: 1000, q: 1.0, peak: 0.30 });
  }

  // intensity 0..1 (how hard we landed).
  land(intensity = 0.5) {
    const ctx = this._ensureCtx(); if (!ctx) return;
    const k = 0.18 + 0.4 * Math.max(0, Math.min(1, intensity)), t = ctx.currentTime;
    this._noiseHit(ctx, t, { dur: 0.12, filterType: 'lowpass', freq: 420, freqTo: 180, q: 0.7, peak: k });
    this._toneHit(ctx, t, { dur: 0.12, type: 'sine', freq: 130, freqTo: 55, peak: k * 0.7 });
  }

  splash() {
    const ctx = this._ensureCtx(); if (!ctx) return;
    const t = ctx.currentTime;
    this._noiseHit(ctx, t, { dur: 0.30, filterType: 'bandpass', freq: 1400, freqTo: 320, q: 0.8, peak: 0.30 });
    // a couple of droplets
    this._toneHit(ctx, t + 0.03, { dur: 0.06, type: 'sine', freq: 900, freqTo: 500, peak: 0.10 });
    this._toneHit(ctx, t + 0.10, { dur: 0.06, type: 'sine', freq: 700, freqTo: 380, peak: 0.08 });
  }

  uiClick() {
    const ctx = this._ensureCtx(); if (!ctx) return;
    const t = ctx.currentTime;
    this._toneHit(ctx, t, { dur: 0.06, type: 'triangle', freq: 720, freqTo: 520, peak: 0.12 });
  }

  // Creature voice: a small chirpy blip. `pop` = the death squeak (higher,
  // shorter, two quick notes).
  mobVoice(pop = false) {
    const ctx = this._ensureCtx(); if (!ctx) return;
    const t = ctx.currentTime;
    if (pop) {
      this._toneHit(ctx, t, { dur: 0.07, type: 'square', freq: 880, freqTo: 1320, peak: 0.10 });
      this._toneHit(ctx, t + 0.07, { dur: 0.09, type: 'square', freq: 1320, freqTo: 660, peak: 0.10 });
    } else {
      const f = 520 + Math.random() * 240;
      this._toneHit(ctx, t, { dur: 0.08, type: 'triangle', freq: f, freqTo: f * 1.4, peak: 0.09 });
      this._toneHit(ctx, t + 0.09, { dur: 0.06, type: 'triangle', freq: f * 1.2, freqTo: f * 0.9, peak: 0.06 });
    }
  }

  // Krag voice (Piece M1): a low, ragged growl — a detuned sawtooth drone
  // under a filtered-noise rasp. `pop` = the death rasp (short, descending).
  kragVoice(pop = false) {
    const ctx = this._ensureCtx(); if (!ctx) return;
    const t = ctx.currentTime;
    if (pop) {
      this._toneHit(ctx, t, { dur: 0.16, type: 'sawtooth', freq: 160, freqTo: 45, peak: 0.16 });
      this._noiseHit(ctx, t, { dur: 0.22, filterType: 'lowpass', freq: 500, freqTo: 100, q: 0.7, peak: 0.13 });
    } else {
      const f = 80 + Math.random() * 45;
      this._toneHit(ctx, t, { dur: 0.3, type: 'sawtooth', freq: f, freqTo: f * 0.65, peak: 0.11 });
      this._noiseHit(ctx, t + 0.06, { dur: 0.24, filterType: 'lowpass', freq: 340, freqTo: 140, q: 0.9, peak: 0.09 });
    }
  }

  // The Gate Warden rises (Piece M5b): a deep rising drone (low sawtooth
  // climbing) over a swelling filtered-noise rumble, capped with a bright
  // violet "ignition" ping as the construct locks into place.
  bossSummon() {
    const ctx = this._ensureCtx(); if (!ctx) return;
    const t = ctx.currentTime;
    // Rising drone: sawtooth climbing from a sub rumble up to a menacing mid.
    this._toneHit(ctx, t, { dur: 2.2, type: 'sawtooth', freq: 40, freqTo: 110, peak: 0.16 });
    this._toneHit(ctx, t + 0.1, { dur: 2.0, type: 'sawtooth', freq: 41, freqTo: 112, peak: 0.10 });
    // Swelling rumble: lowpass noise that grows then fades.
    this._noiseHit(ctx, t, { dur: 2.4, filterType: 'lowpass', freq: 90, freqTo: 220, q: 0.8, peak: 0.20 });
    // Ignition ping as it settles: a bright upward violet blip.
    this._toneHit(ctx, t + 2.1, { dur: 0.3, type: 'triangle', freq: 660, freqTo: 1320, peak: 0.14 });
    this._toneHit(ctx, t + 2.15, { dur: 0.25, type: 'sine', freq: 990, freqTo: 1980, peak: 0.08 });
  }

  // The Warden's swipe (M5c1): an upward "inhale" noise swell (the windup),
  // then a descending whoosh as the arms slam, over a brief low growl.
  bossSwipe() {
    const ctx = this._ensureCtx(); if (!ctx) return;
    const t = ctx.currentTime;
    this._noiseHit(ctx, t, { dur: 0.3, filterType: 'bandpass', freq: 300, freqTo: 900, q: 1.2, peak: 0.10 });
    this._noiseHit(ctx, t + 0.32, { dur: 0.28, filterType: 'bandpass', freq: 1200, freqTo: 200, q: 1.0, peak: 0.16 });
    this._toneHit(ctx, t + 0.3, { dur: 0.35, type: 'sawtooth', freq: 70, freqTo: 45, peak: 0.10 });
  }

  // The Warden's swipe lands (M5c1): a heavy impact — low thud + noise burst.
  bossImpact() {
    const ctx = this._ensureCtx(); if (!ctx) return;
    const t = ctx.currentTime;
    this._toneHit(ctx, t, { dur: 0.25, type: 'sine', freq: 90, freqTo: 35, peak: 0.22 });
    this._noiseHit(ctx, t, { dur: 0.2, filterType: 'lowpass', freq: 800, freqTo: 150, q: 0.7, peak: 0.18 });
  }

  // Taking damage: a low thud with a short grunt-like blip on top.
  hurt() {
    const ctx = this._ensureCtx(); if (!ctx) return;
    const t = ctx.currentTime;
    this._toneHit(ctx, t, { dur: 0.15, type: 'square', freq: 220, freqTo: 110, peak: 0.20 });
    this._noiseHit(ctx, t, { dur: 0.10, filterType: 'lowpass', freq: 600, freqTo: 200, q: 0.8, peak: 0.24 });
  }

  // Death: a descending three-note fall.
  death() {
    const ctx = this._ensureCtx(); if (!ctx) return;
    const t = ctx.currentTime;
    this._toneHit(ctx, t, { dur: 0.22, type: 'triangle', freq: 392, freqTo: 370, peak: 0.18 });
    this._toneHit(ctx, t + 0.18, { dur: 0.22, type: 'triangle', freq: 311, freqTo: 294, peak: 0.18 });
    this._toneHit(ctx, t + 0.36, { dur: 0.40, type: 'triangle', freq: 233, freqTo: 110, peak: 0.20 });
  }

  // --- gun sounds (DORMANT — shelved with the rifle; kept for a future re-add) ---
  // Rifle shot: three layers —
  //   1) the crack: a very short bright noise burst (the supersonic snap),
  //   2) the boom: a low sine sweep (the powder gas + body of the report),
  //   3) the tail: a quiet delayed filtered-noise echo rolling away.
  gunShot() {
    const ctx = this._ensureCtx(); if (!ctx) return;
    const t = ctx.currentTime;
    // 1) Crack.
    this._noiseHit(ctx, t, {
      dur: 0.05, filterType: 'highpass', freq: 2600, freqTo: 1400, q: 0.8, peak: 0.5,
    });
    // 2) Boom.
    this._toneHit(ctx, t, { dur: 0.14, type: 'sine', freq: 160, freqTo: 48, peak: 0.55 });
    this._noiseHit(ctx, t, {
      dur: 0.12, filterType: 'lowpass', freq: 500, freqTo: 140, q: 0.7, peak: 0.35,
    });
    // 3) Tail echo (slightly randomized so full-auto never sounds robotic).
    const dt = 0.09 + Math.random() * 0.05;
    this._noiseHit(ctx, t + dt, {
      dur: 0.22, filterType: 'bandpass', freq: 900, freqTo: 260, q: 0.9,
      peak: 0.12 + Math.random() * 0.04,
    });
  }

  // Empty-mag click: a dry, bright tick with a tiny mechanical double-tap.
  gunDry() {
    const ctx = this._ensureCtx(); if (!ctx) return;
    const t = ctx.currentTime;
    this._toneHit(ctx, t, { dur: 0.03, type: 'square', freq: 1900, freqTo: 1200, peak: 0.10 });
    this._noiseHit(ctx, t + 0.02, { dur: 0.03, filterType: 'highpass', freq: 3000, q: 1.2, peak: 0.08 });
  }

  // Mag release: the catch clicks open and the (empty) mag drops away.
  gunReloadOut() {
    const ctx = this._ensureCtx(); if (!ctx) return;
    const t = ctx.currentTime;
    this._toneHit(ctx, t, { dur: 0.04, type: 'square', freq: 1400, freqTo: 900, peak: 0.11 });
    this._noiseHit(ctx, t + 0.05, { dur: 0.06, filterType: 'bandpass', freq: 700, freqTo: 350, q: 1.0, peak: 0.10 });
    // mag hitting the ground / holster, a soft thud
    this._toneHit(ctx, t + 0.16, { dur: 0.07, type: 'sine', freq: 220, freqTo: 120, peak: 0.10 });
  }

  // Fresh mag slam + bolt slap: a solid thunk with a metallic rack on top.
  gunReloadMag() {
    const ctx = this._ensureCtx(); if (!ctx) return;
    const t = ctx.currentTime;
    this._toneHit(ctx, t, { dur: 0.06, type: 'sine', freq: 300, freqTo: 150, peak: 0.22 });
    this._noiseHit(ctx, t, { dur: 0.05, filterType: 'lowpass', freq: 800, freqTo: 300, q: 0.8, peak: 0.16 });
    // bolt slams forward
    this._noiseHit(ctx, t + 0.09, { dur: 0.04, filterType: 'highpass', freq: 2400, q: 1.1, peak: 0.12 });
    this._toneHit(ctx, t + 0.09, { dur: 0.04, type: 'square', freq: 1700, freqTo: 1100, peak: 0.08 });
  }

  // Bolt release / charge handle: one crisp metallic clack to end the reload.
  gunReloadEnd() {
    const ctx = this._ensureCtx(); if (!ctx) return;
    const t = ctx.currentTime;
    this._noiseHit(ctx, t, { dur: 0.04, filterType: 'highpass', freq: 2800, q: 1.2, peak: 0.13 });
    this._toneHit(ctx, t, { dur: 0.05, type: 'square', freq: 2100, freqTo: 1400, peak: 0.09 });
    this._toneHit(ctx, t + 0.03, { dur: 0.04, type: 'square', freq: 1500, freqTo: 1000, peak: 0.06 });
  }

  // --- test hook -------------------------------------------------------------
  // Render a sound through an OfflineAudioContext and report its energy, so we
  // can prove sounds actually produce audio (not just run without throwing).
  // `arg` is forwarded to the sound method (e.g. a block id, or land intensity).
  async renderOffline(name, seconds = 0.5, arg) {
    const OAC = (typeof window !== 'undefined') && (window.OfflineAudioContext || window.webkitOfflineAudioContext);
    if (!OAC || typeof this[name] !== 'function') return null;
    const rate = 44100;
    const octx = new OAC(1, Math.ceil(rate * seconds), rate);
    const saved = { ctx: this.ctx, master: this.master, noise: this.noiseBuffer };
    this.ctx = octx;
    this.master = octx.createGain();
    this.master.gain.value = 1;
    this.master.connect(octx.destination);
    this.noiseBuffer = this._makeNoise(octx);
    try {
      this[name](arg);
      const buf = await octx.startRendering();
      const d = buf.getChannelData(0);
      let peak = 0, sum = 0;
      for (let i = 0; i < d.length; i++) { const a = Math.abs(d[i]); if (a > peak) peak = a; sum += d[i] * d[i]; }
      return { peak: +peak.toFixed(4), rms: +Math.sqrt(sum / d.length).toFixed(4) };
    } finally {
      this.ctx = saved.ctx; this.master = saved.master; this.noiseBuffer = saved.noise;
    }
  }
}