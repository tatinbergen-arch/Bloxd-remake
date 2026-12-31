// ---------------------------------------------------------------------------
// Goals / milestones (Piece M4) — data layer.
//
// Multiple parallel tracks (dimensions): Combat, Mining & Progression,
// Building, Exploration, and — last — the Final Boss (completed in M5).
// Goals are OPTIONAL FLAVOR: they never gate anything. Milestones give
// progress + a toast popup only — no item/title/badge rewards (user
// decision, Dec 31). Progress persists PER-WORLD (optional `goals` pack
// in save v3 — a new world starts with zero progress).
//
// This module is pure data + logic (no DOM, no Three.js): tracks, the
// milestone catalog, and the GoalTracker that evaluates recorded game
// events. Event wiring (main.js) and the G-key panel come in M4b/M4c.
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Tracks (dimensions). Order matters — the boss track is last.
// ---------------------------------------------------------------------------
export const TRACKS = [
  { id: 'combat', name: 'Combat', icon: '⚔️', color: '#e05545' },
  { id: 'mining', name: 'Mining & Progression', icon: '⛏️', color: '#8a9bb0' },
  { id: 'building', name: 'Building', icon: '🏗️', color: '#c98a4b' },
  { id: 'exploration', name: 'Exploration', icon: '🧭', color: '#5aa86e' },
  { id: 'boss', name: 'The Final Boss', icon: '👹', color: '#a05ad0', teaser: true },
];

// ---------------------------------------------------------------------------
// Milestone catalog (tunable data).
//
// Two kinds:
//   type: 'flag'  — completes the first time a matching event fires.
//   type: 'count' — accumulates matching events; completes at `target`.
//
// `event` is the event name (see below); `when(data)` optionally filters
// the event payload. Events the game records (M4b wiring):
//   mob_kill          { kind: 'blop'|'krag', weapon: 'hands'|'sword'|… }
//   ore_mined         { ore: 'coal'|'iron'|'gold' }
//   item_crafted      { kind: 'item'|'block', key?, id? }  (recipe output)
//   block_placed      { id, y }
//   biome_discovered  { biome: 'plains'|'forest'|'desert' }
//   night_survived    {}
//   boss_summoned     {}   (M5)
//   boss_defeated     {}   (M5)
// ---------------------------------------------------------------------------

const TOOL_SUFFIXES = ['_pickaxe', '_sword', '_axe', '_shovel'];
function isToolKey(key) {
  return typeof key === 'string' && TOOL_SUFFIXES.some((s) => key.endsWith(s));
}

export const MILESTONES = [
  // --- ⚔️ Combat -----------------------------------------------------------
  { id: 'first_blood', track: 'combat', title: 'First Blood',
    desc: 'Slay your first creature.', type: 'flag', event: 'mob_kill' },
  { id: 'bare_fisted', track: 'combat', title: 'Bare Fisted',
    desc: 'Slay a creature with your bare hands.', type: 'flag', event: 'mob_kill',
    when: (d) => d.weapon === 'hands' },
  { id: 'blop_5', track: 'combat', title: 'Blop Buster',
    desc: 'Slay 5 Blops.', type: 'count', event: 'mob_kill',
    when: (d) => d.kind === 'blop', target: 5 },
  { id: 'krag_slayer', track: 'combat', title: 'Krag Slayer',
    desc: 'Slay a Krag.', type: 'flag', event: 'mob_kill',
    when: (d) => d.kind === 'krag' },
  { id: 'krag_10', track: 'combat', title: 'Krag Culler',
    desc: 'Slay 10 Krags.', type: 'count', event: 'mob_kill',
    when: (d) => d.kind === 'krag', target: 10 },
  { id: 'krag_25', track: 'combat', title: 'Krag Reaper',
    desc: 'Slay 25 Krags.', type: 'count', event: 'mob_kill',
    when: (d) => d.kind === 'krag', target: 25 },
  { id: 'night_survivor', track: 'combat', title: 'Night Survivor',
    desc: 'Survive a full night.', type: 'flag', event: 'night_survived' },

  // --- ⛏️ Mining & progression ----------------------------------------------
  { id: 'first_ore', track: 'mining', title: 'First Ore',
    desc: 'Mine your first ore.', type: 'flag', event: 'ore_mined' },
  { id: 'coal_10', track: 'mining', title: 'Coal Miner',
    desc: 'Mine 10 coal ore.', type: 'count', event: 'ore_mined',
    when: (d) => d.ore === 'coal', target: 10 },
  { id: 'iron_5', track: 'mining', title: 'Iron Vein',
    desc: 'Mine 5 iron ore.', type: 'count', event: 'ore_mined',
    when: (d) => d.ore === 'iron', target: 5 },
  { id: 'gold_3', track: 'mining', title: 'Gold Rush',
    desc: 'Mine 3 gold ore.', type: 'count', event: 'ore_mined',
    when: (d) => d.ore === 'gold', target: 3 },
  { id: 'first_tool', track: 'mining', title: 'Toolmaker',
    desc: 'Craft your first tool.', type: 'flag', event: 'item_crafted',
    when: (d) => d.kind === 'item' && isToolKey(d.key) },
  { id: 'iron_age', track: 'mining', title: 'Iron Age',
    desc: 'Craft an iron pickaxe.', type: 'flag', event: 'item_crafted',
    when: (d) => d.kind === 'item' && d.key === 'iron_pickaxe' },

  // --- 🏗️ Building -----------------------------------------------------------
  { id: 'first_block', track: 'building', title: 'First Placement',
    desc: 'Place your first block.', type: 'count', event: 'block_placed',
    target: 1 },
  { id: 'builder_100', track: 'building', title: 'Builder',
    desc: 'Place 100 blocks.', type: 'count', event: 'block_placed',
    target: 100 },
  { id: 'builder_1000', track: 'building', title: 'Architect',
    desc: 'Place 1,000 blocks.', type: 'count', event: 'block_placed',
    target: 1000 },
  { id: 'builder_10000', track: 'building', title: 'Master Builder',
    desc: 'Place 10,000 blocks.', type: 'count', event: 'block_placed',
    target: 10000 },
  { id: 'sky_high', track: 'building', title: "Sky's the Limit",
    desc: 'Place a block at altitude 40 or higher.', type: 'flag',
    event: 'block_placed', when: (d) => d.y >= 40 },

  // --- 🧭 Exploration (depth milestones deferred — world depth isn't ready) ---
  { id: 'plains_roamer', track: 'exploration', title: 'Plains Roamer',
    desc: 'Set foot in the plains.', type: 'flag', event: 'biome_discovered',
    when: (d) => d.biome === 'plains' },
  { id: 'forest_walker', track: 'exploration', title: 'Forest Walker',
    desc: 'Discover a forest.', type: 'flag', event: 'biome_discovered',
    when: (d) => d.biome === 'forest' },
  { id: 'desert_trekker', track: 'exploration', title: 'Desert Trekker',
    desc: 'Discover a desert.', type: 'flag', event: 'biome_discovered',
    when: (d) => d.biome === 'desert' },
  { id: 'gate_found', track: 'exploration', title: 'The Ruined Gate',
    desc: 'Find the ruined gate hidden in the wilds.', type: 'flag',
    event: 'site_discovered' },

  // --- 👹 The Final Boss (last track — completed in M5) -----------------------
  { id: 'boss_summon', track: 'boss', title: 'The Summoning',
    desc: 'Summon the final boss. (Future update)', type: 'flag',
    event: 'boss_summoned', teaser: true },
  { id: 'boss_slayer', track: 'boss', title: 'Worldsaver',
    desc: 'Defeat the final boss and win the game. (Future update)',
    type: 'flag', event: 'boss_defeated', teaser: true },
];

// ---------------------------------------------------------------------------
// GoalTracker — evaluates recorded events, keeps per-world progress.
// ---------------------------------------------------------------------------
export class GoalTracker {
  constructor() {
    this.counters = new Map(); // milestoneId -> accumulated count
    this.done = new Set();     // completed milestone ids
    this.onComplete = null;    // (milestone) => void — toast/panel hook (M4c)
  }

  // Record a game event. Returns the array of milestones completed by this
  // event (usually 0 or 1). Unknown events are a no-op.
  record(event, data = {}) {
    const completed = [];
    for (const m of MILESTONES) {
      if (this.done.has(m.id)) continue;
      if (m.event !== event) continue;
      if (m.when && !m.when(data)) continue;
      if (m.type === 'flag') {
        this._complete(m, completed);
      } else {
        const n = (this.counters.get(m.id) || 0) + 1;
        this.counters.set(m.id, n);
        if (n >= m.target) this._complete(m, completed);
      }
    }
    return completed;
  }

  _complete(m, out) {
    this.done.add(m.id);
    out.push(m);
    if (this.onComplete) this.onComplete(m);
  }

  isDone(id) {
    return this.done.has(id);
  }

  // Progress for the panel: { current, target, done }. Count milestones keep
  // counting past their target (capped for display); flags are 0/1.
  progressOf(id) {
    const m = MILESTONES.find((x) => x.id === id);
    if (!m) return null;
    const done = this.done.has(id);
    if (m.type === 'flag') return { current: done ? 1 : 0, target: 1, done };
    const current = Math.min(this.counters.get(id) || 0, m.target);
    return { current, target: m.target, done };
  }

  // Per-track summary: { total, done } — used by the panel header.
  trackSummary(trackId) {
    const ms = MILESTONES.filter((m) => m.track === trackId);
    let done = 0;
    for (const m of ms) if (this.done.has(m.id)) done++;
    return { total: ms.length, done };
  }

  // --- Persistence (optional `goals` pack in save v3) ------------------------
  serialize() {
    const counters = {};
    for (const [id, n] of this.counters) if (n > 0) counters[id] = n;
    return { done: [...this.done], counters };
  }

  deserialize(pack) {
    if (!pack) return;
    this.done = new Set(Array.isArray(pack.done) ? pack.done : []);
    this.counters = new Map();
    if (pack.counters && typeof pack.counters === 'object') {
      for (const [id, n] of Object.entries(pack.counters)) {
        if (typeof n === 'number' && n > 0) this.counters.set(id, n);
      }
    }
  }
}