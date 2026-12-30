// Inventory — slot-based (Piece K1).
//
// 36 slots: 0–8 = hotbar, 9–35 = main grid. Plus 4 armor slots (Piece K4):
// typed helmet / chestplate / leggings / boots — equipped pieces reduce
// incoming damage (see Health.armorReduction). Each slot is `null` or
// `{ desc, count }` where `desc` is either
// `{ kind: 'block', id }` or `{ kind: 'item', key }`.
//
// Stacking: blocks and materials stack to 64; tools and armor do not
// stack (max 1). `add()` merges into existing stacks first, then fills
// empty slots, and returns how many it actually placed — the caller toasts
// the overflow.
//
// Saves are version 3 (`slots` + `armor` packs). v2 saves (the old count
// model) migrate via `Inventory.migrateFromV2`.

import { AIR, WATER, getBlock } from './blocks.js';
import { getItem } from './items.js';

export const SLOT_COUNT = 36;
export const HOTBAR_SLOTS = 9;      // slots 0..8 are the hotbar
export const ARMOR_COUNT = 4;
export const MAX_STACK = 64;
export const TOOL_STACK = 1;

// Blocks that can be collected by mining (everything except air/water;
// bedrock is unbreakable so it never reaches here).
export function isCollectible(id) {
  return id !== AIR && id !== WATER;
}

// Max stack size for a descriptor: tools and armor 1, everything else 64.
export function maxStack(desc) {
  if (desc && desc.kind === 'item') {
    const def = getItem(desc.key);
    return def && (def.kind === 'tool' || def.kind === 'armor') ? TOOL_STACK : MAX_STACK;
  }
  return MAX_STACK;
}

// Two descriptors refer to the same stackable thing?
export function sameDesc(a, b) {
  if (!a || !b || a.kind !== b.kind) return false;
  return a.kind === 'block' ? a.id === b.id : a.key === b.key;
}

// Validate + normalize a descriptor coming from a save / migration. Returns
// a fresh `{kind,…}` desc or null if it is not a real, placeable thing.
export function sanitizeDesc(desc) {
  if (!desc || typeof desc !== 'object') return null;
  if (desc.kind === 'block') {
    const id = Number(desc.id);
    if (!Number.isInteger(id)) return null;
    const def = getBlock(id);
    if (def.id !== id || id === AIR || id === WATER) return null;
    return { kind: 'block', id };
  }
  if (desc.kind === 'item') {
    const def = getItem(desc.key);
    if (!def) return null;
    return { kind: 'item', key: desc.key };
  }
  return null;
}

// Display name of a descriptor (for the sort button + toasts).
export function descName(desc) {
  return desc.kind === 'block' ? getBlock(desc.id).name : getItem(desc.key).name;
}

export class Inventory {
  constructor() {
    this.slots = new Array(SLOT_COUNT).fill(null);
    this.armor = new Array(ARMOR_COUNT).fill(null);
  }

  // --- Generic slot operations (descriptor-based) ---------------------------

  // Add n of `desc`: merge into existing stacks (up to max) first, then fill
  // empty slots. Returns how many were actually placed (the rest is lost —
  // the caller toasts).
  addDesc(desc, n = 1) {
    let left = n;
    const max = maxStack(desc);
    for (let i = 0; i < SLOT_COUNT && left > 0; i++) {
      const s = this.slots[i];
      if (s && s.count < max && sameDesc(s.desc, desc)) {
        const take = Math.min(left, max - s.count);
        s.count += take;
        left -= take;
      }
    }
    for (let i = 0; i < SLOT_COUNT && left > 0; i++) {
      if (!this.slots[i]) {
        const take = Math.min(left, max);
        this.slots[i] = { desc: { ...desc }, count: take };
        left -= take;
      }
    }
    return n - left;
  }

  // Total of `desc` across all slots.
  countDesc(desc) {
    let total = 0;
    for (const s of this.slots) {
      if (s && sameDesc(s.desc, desc)) total += s.count;
    }
    return total;
  }

  // Remove n of `desc` from stacks. Returns how many were actually removed.
  removeDesc(desc, n) {
    let left = n;
    for (let i = 0; i < SLOT_COUNT && left > 0; i++) {
      const s = this.slots[i];
      if (s && sameDesc(s.desc, desc)) {
        const take = Math.min(left, s.count);
        s.count -= take;
        left -= take;
        if (s.count <= 0) this.slots[i] = null;
      }
    }
    return n - left;
  }

  // --- Block wrappers (keep the old `add/get/has/remove(id, n)` call sites) --

  add(id, n = 1) { return this.addDesc({ kind: 'block', id }, n); }
  get(id) { return this.countDesc({ kind: 'block', id }); }
  has(id, n) { return this.get(id) >= n; }
  remove(id, n) { return this.removeDesc({ kind: 'block', id }, n); }

  // --- Item wrappers --------------------------------------------------------

  itemAdd(key, n = 1) { return this.addDesc({ kind: 'item', key }, n); }
  itemGet(key) { return this.countDesc({ kind: 'item', key }); }
  itemHas(key, n) { return this.itemGet(key) >= n; }
  itemRemove(key, n) { return this.removeDesc({ kind: 'item', key }, n); }

  // --- Armor (Piece K4) -------------------------------------------------------

  // Total armor points of the currently equipped pieces (0 when bare).
  // main.js turns this into Health.armorReduction (points × 5%, capped 80%).
  armorPointsTotal() {
    let total = 0;
    for (const s of this.armor) {
      if (!s || s.desc.kind !== 'item') continue;
      const def = getItem(s.desc.key);
      if (def && def.kind === 'armor') total += def.armorPoints || 0;
    }
    return total;
  }

  // --- Slot accessors for the UI --------------------------------------------

  hotbarSlots() { return this.slots.slice(0, HOTBAR_SLOTS); }
  gridSlots() { return this.slots.slice(HOTBAR_SLOTS); }

  // Swap the contents of two slots (click-to-move in the UI).
  swapSlots(a, b) {
    if (a === b || a < 0 || b < 0 || a >= SLOT_COUNT || b >= SLOT_COUNT) return false;
    [this.slots[a], this.slots[b]] = [this.slots[b], this.slots[a]];
    return true;
  }

  // Tidy button: compact filled slots toward the front, sorted by name.
  sortByName() {
    const filled = this.slots.filter((s) => s !== null);
    filled.sort((a, b) => descName(a.desc).localeCompare(descName(b.desc)));
    this.slots = [...filled, ...new Array(SLOT_COUNT - filled.length).fill(null)];
  }

  // Unique block ids you own (count > 0), in slot order — the survival
  // hotbar lists one entry per block type.
  ownedBlockIds() {
    const seen = new Set();
    const out = [];
    for (const s of this.slots) {
      if (s && s.desc.kind === 'block' && !seen.has(s.desc.id)) {
        seen.add(s.desc.id);
        out.push(s.desc.id);
      }
    }
    return out;
  }

  // Unique descriptors you own (count > 0), in slot order — the crafting
  // ingredient picker offers these.
  ownedDescs() {
    const seen = new Set();
    const out = [];
    for (const s of this.slots) {
      if (!s) continue;
      const k = s.desc.kind === 'block' ? `b${s.desc.id}` : `i${s.desc.key}`;
      if (!seen.has(k)) { seen.add(k); out.push({ ...s.desc }); }
    }
    return out;
  }

  // --- Summary stats (E-menu header) ----------------------------------------

  distinctTypes() {
    const seen = new Set();
    for (const s of this.slots) {
      if (s) seen.add(s.desc.kind === 'block' ? `b${s.desc.id}` : `i${s.desc.key}`);
    }
    return seen.size;
  }

  totalBlocks() {
    let total = 0;
    for (const s of this.slots) {
      if (s && s.desc.kind === 'block') total += s.count;
    }
    return total;
  }

  // --- Serialization (save version 3) ---------------------------------------

  // Compact pack: only non-null slots, as [index, desc, count].
  serialize() {
    const pack = (arr) => {
      const out = [];
      arr.forEach((s, i) => { if (s) out.push([i, s.desc, s.count]); });
      return out;
    };
    return { slots: pack(this.slots), armor: pack(this.armor) };
  }

  // Rebuild an Inventory from a `{ slots, armor }` pack (or a raw save object
  // carrying those fields). Invalid entries are skipped.
  static deserialize(data) {
    const inv = new Inventory();
    const restore = (arr, target) => {
      if (!Array.isArray(arr)) return;
      for (const e of arr) {
        if (!Array.isArray(e) || e.length < 3) continue;
        const [i, desc, count] = e;
        if (!Number.isInteger(i) || i < 0 || i >= target.length) continue;
        const d = sanitizeDesc(desc);
        const c = Number(count);
        if (!d || !Number.isFinite(c) || c <= 0) continue;
        target[i] = { desc: d, count: Math.min(Math.floor(c), maxStack(d)) };
      }
    };
    restore(data && data.slots, inv.slots);
    restore(data && data.armor, inv.armor);
    return inv;
  }

  // --- Migration from save version 2 (the old count model) -------------------

  // v2 stored `inventory` ([[blockId, n],…]), `invOrder` ([blockId,…]) and
  // `invItems` ([[itemKey, n],…]). Rebuild slots: blocks first (following the
  // saved order, then any stragglers name-sorted), then items — tools get one
  // slot per copy (stack 1), materials stack to 64. Overflow past 36 slots is
  // dropped (the v2 model had no limit, so this is a corner case).
  static migrateFromV2(counts, order, items) {
    const inv = new Inventory();

    // Collect valid block ids: saved order first, then any extra counts.
    const blockIds = [];
    const pushId = (id) => {
      if (!Number.isInteger(id)) return;
      const def = getBlock(id);
      if (def.id !== id || id === AIR || id === WATER) return;
      if (!blockIds.includes(id)) blockIds.push(id);
    };
    if (Array.isArray(order)) for (const e of order) pushId(Number(e));
    if (Array.isArray(counts)) for (const e of counts) if (Array.isArray(e)) pushId(Number(e[0]));

    // Block counts.
    const countMap = new Map();
    if (Array.isArray(counts)) {
      for (const e of counts) {
        if (!Array.isArray(e)) continue;
        const id = Number(e[0]), n = Number(e[1]);
        if (Number.isInteger(id) && Number.isFinite(n) && n > 0) {
          countMap.set(id, Math.min(Math.floor(n), 999999));
        }
      }
    }
    for (const id of blockIds) {
      const n = countMap.get(id);
      if (n) inv.addDesc({ kind: 'block', id }, n);
    }

    // Items: tools → one slot per copy; materials → stacked.
    if (Array.isArray(items)) {
      for (const e of items) {
        if (!Array.isArray(e)) continue;
        const key = e[0], n = Number(e[1]);
        const def = getItem(key);
        if (!def || !Number.isFinite(n) || n <= 0) continue;
        inv.addDesc({ kind: 'item', key }, Math.min(Math.floor(n), 999999));
      }
    }
    return inv;
  }
}
