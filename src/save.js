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
// Piece L added an optional `chests` pack (chest contents) within v3 —
// saves without it load fine and simply start with no stored items.
// Piece M4 added an optional `goals` pack (per-world milestone progress).
const SAVE_VERSION = 3;

export function saveGame(world, player, selectedIndex, inventory, health, worldId, chestStore, dropsManager, goalsTracker) {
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
    // Tools are real hotbar items (K3) — there is no separate selTool field.
    slots: invData.slots,
    armor: invData.armor,
    health: health ? health.serialize() : null,
    // Chest contents (Piece L): only non-empty chests are packed, as
    // [key, [[slotIndex, desc, count], …]]. Optional — saves without it
    // simply start with no stored items (same pattern as `health`).
    chests: chestStore ? chestStore.serialize() : [],
    // Dropped items (Piece M3 — No Mercy): [x, y, z, vx, vy, vz, settled,
    // desc, count] per drop. Optional — saves without it start with none.
    drops: dropsManager ? dropsManager.serialize() : [],
    // Goal progress (Piece M4): { done: [ids], counters: {id: n} }. Optional —
    // saves without it start with zero progress (per-world, by design).
    goals: goalsTracker ? goalsTracker.serialize() : null,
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
// dropped too (K3 removed the tool belt — tools are hotbar items now).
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