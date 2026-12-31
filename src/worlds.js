// ---------------------------------------------------------------------------
// World registry: the game supports multiple worlds, each with its own seed,
// name and game mode. Everything lives in localStorage:
//
//   bloxd-remake-worlds-v1        the index: { version, worlds: [...], currentId }
//   bloxd-remake-world-save-<id>  per-world save data (see save.js)
//
// Each world entry: { id, name, seed, mode ('creative'|'survival'),
//                     deathPenalty ('nomercy'|'peaceful'),
//                     createdAt, lastPlayed }
//
// deathPenalty (Piece M3) only means something in survival worlds: 'nomercy'
// scatters everything you carried at the spot you died (recoverable for 5
// minutes), 'peaceful' keeps it. Missing/invalid = 'peaceful', so existing
// worlds migrate implicitly.
//
// Migration: the old single save (bloxd-remake-save-v1) becomes world #1
// ("Shared World", seed 1337). The legacy key is kept as a read-only backup.
// ---------------------------------------------------------------------------

const WORLDS_KEY = 'bloxd-remake-worlds-v1';
const LEGACY_SAVE_KEY = 'bloxd-remake-save-v1';
const PER_WORLD_KEY_PREFIX = 'bloxd-remake-world-save-';

// The multiplayer server always generates seed 1337 — worlds with any other
// seed are singleplayer-only (joining multiplayer switches to the shared world).
export const SHARED_WORLD_SEED = 1337;

export function worldSaveKey(worldId) {
  return PER_WORLD_KEY_PREFIX + worldId;
}

// Turn whatever the player typed into a world seed into a positive integer:
//   - blank            → random seed
//   - plain integer    → used as-is (wrapped into int32 range)
//   - any other text   → djb2 hash (Minecraft-style: same text = same world)
export function hashSeed(text) {
  const t = String(text == null ? '' : text).trim();
  if (!t) return Math.floor(Math.random() * 0x7fffffff);
  if (/^-?\d+$/.test(t)) {
    const n = Number(t);
    if (Number.isFinite(n)) return Math.abs(Math.trunc(n)) % 0x7fffffff;
  }
  // djb2 hash → positive 31-bit integer
  let h = 5381;
  for (let i = 0; i < t.length; i++) {
    h = ((h << 5) + h + t.charCodeAt(i)) | 0;
  }
  return Math.abs(h) % 0x7fffffff;
}

function readIndex() {
  try {
    const raw = localStorage.getItem(WORLDS_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (!data || !Array.isArray(data.worlds)) return null;
    return data;
  } catch {
    return null;
  }
}

// Load the registry, migrating the legacy single save on first run.
export function loadWorldsIndex() {
  let index = readIndex();
  if (index) return index;

  index = { version: 1, worlds: [], currentId: null };

  // Migration: fold the old single save into world #1.
  try {
    const legacy = localStorage.getItem(LEGACY_SAVE_KEY);
    if (legacy) {
      const data = JSON.parse(legacy);
      if (data && data.version === 2) {
        const entry = {
          id: 1,
          name: 'Shared World',
          seed: Number.isInteger(data.seed) ? data.seed : SHARED_WORLD_SEED,
          mode: 'creative',
          deathPenalty: 'peaceful',
          createdAt: data.savedAt || Date.now(),
          lastPlayed: data.savedAt || Date.now(),
        };
        index.worlds.push(entry);
        index.currentId = entry.id;
        // Copy the save data to the per-world key. The legacy key is kept
        // untouched as a read-only backup.
        localStorage.setItem(worldSaveKey(entry.id), legacy);
      }
    }
  } catch {
    // corrupted legacy data — start with no worlds
  }

  // No legacy save either: offer one default creative world on the shared
  // seed so a fresh player can hit Play immediately.
  if (index.worlds.length === 0) {
    index.worlds.push({
      id: 1,
      name: 'Shared World',
      seed: SHARED_WORLD_SEED,
      mode: 'creative',
      deathPenalty: 'peaceful',
      createdAt: Date.now(),
      lastPlayed: Date.now(),
    });
    index.currentId = 1;
  }

  saveWorldsIndex(index);
  return index;
}

export function saveWorldsIndex(index) {
  try {
    localStorage.setItem(WORLDS_KEY, JSON.stringify(index));
  } catch {
    // storage unavailable — the session still works, nothing persists
  }
}

export function getActiveWorld(index) {
  return index.worlds.find((w) => w.id === index.currentId) || index.worlds[0] || null;
}

export function findWorldBySeed(index, seed) {
  return index.worlds.find((w) => w.seed === seed) || null;
}

let nextId = 0;
export function createWorldEntry(index, { name, seed, mode, deathPenalty }) {
  // Ids only need to be unique within this registry.
  let id = 1;
  for (const w of index.worlds) id = Math.max(id, w.id + 1);
  const entry = {
    id,
    name: String(name || 'New World').slice(0, 32),
    seed: hashSeed(seed),
    mode: mode === 'survival' ? 'survival' : 'creative',
    deathPenalty: deathPenalty === 'nomercy' ? 'nomercy' : 'peaceful',
    createdAt: Date.now(),
    lastPlayed: Date.now(),
  };
  index.worlds.push(entry);
  saveWorldsIndex(index);
  return entry;
}

export function setActiveWorld(index, id) {
  index.currentId = id;
  const w = index.worlds.find((x) => x.id === id);
  if (w) w.lastPlayed = Date.now();
  saveWorldsIndex(index);
}

export function deleteWorldEntry(index, id) {
  index.worlds = index.worlds.filter((w) => w.id !== id);
  try {
    localStorage.removeItem(worldSaveKey(id));
  } catch {
    // ignore
  }
  if (index.currentId === id) {
    index.currentId = index.worlds.length ? index.worlds[0].id : null;
  }
  saveWorldsIndex(index);
}

// Flag used to auto-rejoin multiplayer right after a world switch triggered
// by the Multiplayer button (the switch itself reloads the page).
const PENDING_MP_KEY = 'bloxd-remake-pending-multiplayer';

export function setPendingMultiplayer(on) {
  try {
    if (on) localStorage.setItem(PENDING_MP_KEY, '1');
    else localStorage.removeItem(PENDING_MP_KEY);
  } catch {
    // ignore
  }
}

export function takePendingMultiplayer() {
  try {
    const v = localStorage.getItem(PENDING_MP_KEY);
    if (v) localStorage.removeItem(PENDING_MP_KEY);
    return !!v;
  } catch {
    return false;
  }
}