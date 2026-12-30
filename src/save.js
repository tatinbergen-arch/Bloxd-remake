// ---------------------------------------------------------------------------
// Save / load via localStorage — one save per world (see worlds.js).
//
// Worlds are deterministic per seed, so we don't save the terrain — only the
// blocks the player changed (world.mods) plus player state. A fresh page load
// regenerates the identical world and re-applies the diff.
// ---------------------------------------------------------------------------

import { worldSaveKey } from './worlds.js';
import { Inventory } from './inventory.js';

// Version 3: slot-based inventory (Piece K1) — the save carries `slots` +
// `armor` packs instead of the old count/order/items model. Version 2 saves
// (world generation v2: biomes, caves, ores) are migrated on load by
// migrateV2ToV3 so existing worlds keep their inventory. Older generator
// versions are still rejected so terrain and saved edits stay compatible.
const SAVE_VERSION = 3;

export function saveGame(world, player, selectedIndex, inventory, health, worldId, selTool) {
  const invData = inventory ? inventory.serialize() : { slots: [], armor: [] };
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
    // Slot-based inventory (Piece K1): each non-null slot is [index, desc,
    // count]. `armor` is reserved for the armor system (K4) — empty for now.
    slots: invData.slots,
    armor: invData.armor,
    // The tool selected on the belt (Piece G). Kept through K1 (the belt
    // still exists); K3 removes the belt and this field.
    selTool: selTool || null,
    health: health ? health.serialize() : null,
  };
  localStorage.setItem(worldSaveKey(worldId), JSON.stringify(data));
  return data;
}

// Returns the parsed save for the given world, or null if there is none /
// it is unreadable / it belongs to an incompatible generator version. v2
// saves are migrated to v3 in memory (the stored save is upgraded on the
// next saveGame).
export function loadSave(worldId) {
  try {
    const raw = localStorage.getItem(worldSaveKey(worldId));
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (!data) return null;
    if (data.version === 2) return migrateV2ToV3(data);
    if (data.version !== SAVE_VERSION) return null;
    return data;
  } catch {
    return null; // corrupted or unavailable storage — start a fresh world
  }
}

// v2 (count model: `inventory` + `invOrder` + `invItems`) → v3 (slot model).
// Rebuild the inventory into slots and drop the v2-only fields. selTool is
// kept (the tool belt still exists in K1).
function migrateV2ToV3(data) {
  const inv = Inventory.migrateFromV2(data.inventory, data.invOrder, data.invItems);
  const pack = inv.serialize();
  return {
    ...data,
    version: SAVE_VERSION,
    slots: pack.slots,
    armor: pack.armor,
  };
}