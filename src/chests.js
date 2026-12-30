// ---------------------------------------------------------------------------
// Chest storage (Piece L).
//
// Every placed chest block owns a 27-slot container, keyed by its position
// ("x,y,z"). Two chests placed side by side (horizontally adjacent) merge
// into a "double chest" view of 54 slots — the merge is computed when the
// chest is opened, never stored, so breaking or adding a neighbor just works.
//
// Pairing rule (deterministic + symmetric): a chest's partner is the first
// adjacent chest found scanning +X, -X, +Z, -Z. A view only merges when the
// pairing is mutual (A picks B and B picks A). A chest with two neighbors
// (a row of 3+) may end up single — its contents are never lost either way,
// they just don't merge.
//
// Contents live in the ChestStore and are saved with the world (save.js
// writes a `chests` pack). The store is local to each player — like the
// inventory, chest contents are not synced over multiplayer.
// ---------------------------------------------------------------------------

import { sanitizeDesc, maxStack } from './inventory.js';
import { CHEST as CHEST_ID } from './blocks.js';

export const CHEST_SLOTS = 27;

export function chestKey(x, y, z) {
  return `${x},${y},${z}`;
}

// One chest's contents: a plain array of CHEST_SLOTS slots (null or
// { desc, count } — the same slot shape as the player inventory).
export function makeChestSlots() {
  return new Array(CHEST_SLOTS).fill(null);
}

export class ChestStore {
  constructor() {
    this.chests = new Map(); // key -> { slots }
  }

  has(x, y, z) {
    return this.chests.has(chestKey(x, y, z));
  }

  // The store for a position, creating an empty one if needed.
  getOrCreate(x, y, z) {
    const key = chestKey(x, y, z);
    let store = this.chests.get(key);
    if (!store) {
      store = { slots: makeChestSlots() };
      this.chests.set(key, store);
    }
    return store;
  }

  get(x, y, z) {
    return this.chests.get(chestKey(x, y, z)) || null;
  }

  remove(x, y, z) {
    this.chests.delete(chestKey(x, y, z));
  }

  // Compact pack: only non-empty chests, as [key, [[slotIndex, desc, count], …]].
  serialize() {
    const out = [];
    for (const [key, store] of this.chests) {
      const slots = [];
      store.slots.forEach((s, i) => {
        if (s) slots.push([i, s.desc, s.count]);
      });
      if (slots.length > 0) out.push([key, slots]);
    }
    return out;
  }

  // Rebuild from a saved pack. Invalid entries are skipped (same rules as
  // Inventory.deserialize). Empty chests are not recreated — there is no
  // state worth keeping for them.
  deserialize(pack) {
    if (!Array.isArray(pack)) return;
    for (const entry of pack) {
      if (!Array.isArray(entry) || entry.length < 2) continue;
      const [key, slots] = entry;
      if (typeof key !== 'string' || !/^-?\d+,-?\d+,-?\d+$/.test(key)) continue;
      if (!Array.isArray(slots)) continue;
      const store = { slots: makeChestSlots() };
      let any = false;
      for (const e of slots) {
        if (!Array.isArray(e) || e.length < 3) continue;
        const [i, desc, count] = e;
        if (!Number.isInteger(i) || i < 0 || i >= CHEST_SLOTS) continue;
        const d = sanitizeDesc(desc);
        const c = Number(count);
        if (!d || !Number.isFinite(c) || c <= 0) continue;
        store.slots[i] = { desc: d, count: Math.min(Math.floor(c), maxStack(d)) };
        any = true;
      }
      if (any) this.chests.set(key, store);
    }
  }
}

// Horizontal neighbor offsets in the deterministic scan order used for
// pairing: +X, -X, +Z, -Z.
const NEIGHBOR_OFFSETS = [
  [1, 0], [-1, 0], [0, 1], [0, -1],
];

// First adjacent chest position (in scan order), or null. Only the block in
// the world matters — a chest with no stored items still pairs.
function neighborChestAt(world, x, y, z) {
  for (const [dx, dz] of NEIGHBOR_OFFSETS) {
    const nx = x + dx;
    const nz = z + dz;
    if (world.getBlock(nx, y, nz) === CHEST_ID) return [nx, y, nz];
  }
  return null;
}

// Resolve the stores behind a chest at (x,y,z): one store (single chest) or
// two (double chest, merged view). The pairing must be mutual to merge —
// see the header comment.
export function resolveChestStores(store, world, x, y, z) {
  const own = store.getOrCreate(x, y, z);
  const partnerPos = neighborChestAt(world, x, y, z);
  if (partnerPos) {
    const [px, py, pz] = partnerPos;
    const back = neighborChestAt(world, px, py, pz);
    if (back && back[0] === x && back[1] === y && back[2] === z) {
      return [own, store.getOrCreate(px, py, pz)];
    }
  }
  return [own];
}

// A live view over one or two chest stores, presented as a single slot
// container with `get(i)` / `set(i, v)` / `length`. Slot operations in
// main.js go through this interface, so moving items in a double chest
// writes straight into the underlying stores — no copy-back needed.
export function makeChestView(stores) {
  const ranges = [];
  let offset = 0;
  for (const st of stores) {
    ranges.push({ start: offset, len: st.slots.length, store: st });
    offset += st.slots.length;
  }
  const length = offset;
  const locate = (i) => {
    for (const r of ranges) {
      if (i >= r.start && i < r.start + r.len) return r;
    }
    return null;
  };
  return {
    length,
    get(i) {
      const r = locate(i);
      return r ? r.store.slots[i - r.start] : null;
    },
    set(i, v) {
      const r = locate(i);
      if (r) r.store.slots[i - r.start] = v;
    },
  };
}
