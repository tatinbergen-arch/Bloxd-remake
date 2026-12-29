// ---------------------------------------------------------------------------
// Save / load via localStorage — one save per world (see worlds.js).
//
// Worlds are deterministic per seed, so we don't save the terrain — only the
// blocks the player changed (world.mods) plus player state. A fresh page load
// regenerates the identical world and re-applies the diff.
// ---------------------------------------------------------------------------

import { worldSaveKey } from './worlds.js';

// Version 2: world generation v2 (biomes, caves, ores). Saves from the old
// generator are rejected by loadSave so terrain and saved edits stay compatible.
const SAVE_VERSION = 2;

export function saveGame(world, player, selectedIndex, inventory, health, worldId, selTool) {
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
    // Slot-grid order (list of block ids, one per grid slot). Optional on
    // load: saves from before the slot grid existed migrate to name-sorted.
    invOrder: inventory && inventory.serializeOrder ? inventory.serializeOrder() : [],
    // Items (tools & materials) + the tool selected on the belt (Piece G).
    // Optional on load: saves from before tools existed simply have none.
    invItems: inventory && inventory.serializeItems ? inventory.serializeItems() : [],
    selTool: selTool || null,
    health: health ? health.serialize() : null,
  };
  localStorage.setItem(worldSaveKey(worldId), JSON.stringify(data));
  return data;
}

// Returns the parsed save for the given world, or null if there is none /
// it is unreadable / it belongs to a different generator version.
export function loadSave(worldId) {
  try {
    const raw = localStorage.getItem(worldSaveKey(worldId));
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (!data || data.version !== SAVE_VERSION) return null;
    return data;
  } catch {
    return null; // corrupted or unavailable storage — start a fresh world
  }
}