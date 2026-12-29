// ---------------------------------------------------------------------------
// Save / load via localStorage.
//
// The world is deterministic (fixed seed), so we don't save the terrain —
// only the blocks the player changed (world.mods) plus player state.
// A fresh page load regenerates the identical world and re-applies the diff.
// ---------------------------------------------------------------------------

const SAVE_KEY = 'bloxd-remake-save-v1';
// Version 2: world generation v2 (biomes, caves, ores). Saves from the old
// generator are rejected by loadSave so terrain and saved edits stay compatible.
const SAVE_VERSION = 2;

export function saveGame(world, player, selectedIndex, inventory, health) {
  const data = {
    version: SAVE_VERSION,
    savedAt: Date.now(),
    seed: world.seed,
    mods: [...world.mods.entries()],
    player: {
      x: player.position.x,
      y: player.position.y,
      z: player.position.z,
      yaw: player.yaw,
      pitch: player.pitch,
    },
    selectedIndex,
    inventory: inventory ? inventory.serialize() : [],
    health: health ? health.serialize() : null,
  };
  localStorage.setItem(SAVE_KEY, JSON.stringify(data));
  return data;
}

// Returns the parsed save, or null if there is none / it is unreadable.
export function loadSave() {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (!data || data.version !== SAVE_VERSION) return null;
    return data;
  } catch {
    return null; // corrupted or unavailable storage — start a fresh world
  }
}

export function hasSave() {
  try {
    return localStorage.getItem(SAVE_KEY) !== null;
  } catch {
    return false;
  }
}

export function clearSave() {
  try {
    localStorage.removeItem(SAVE_KEY);
  } catch {
    // ignore
  }
}