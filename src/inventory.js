// Inventory & crafting.
//
// The game stays creative-style (placing blocks is unlimited), but mining
// blocks collects them into inventory stacks, and crafting converts collected
// materials into other blocks. Counts give mining a purpose and crafting a
// reason to exist; they persist with the save.

import { AIR, WATER, WOOD, PLANKS, SAND, GLASS, TORCH, getBlock } from './blocks.js';
import { getItem } from './items.js';

// Recipes: consume `inputCount` of `input`, produce `outputCount` of `output`.
export const RECIPES = [
  { input: WOOD,  inputCount: 1, output: PLANKS, outputCount: 4 },
  { input: SAND,  inputCount: 2, output: GLASS,  outputCount: 1 },
  { input: WOOD,  inputCount: 1, output: TORCH,  outputCount: 2 },
];

// Blocks that can be collected by mining (everything except air/water;
// bedrock is unbreakable so it never reaches here).
export function isCollectible(id) {
  return id !== AIR && id !== WATER;
}

export class Inventory {
  constructor() {
    this.counts = new Map(); // blockId -> amount collected
    this.order = [];         // blockId -> grid slot position (player-arranged)
    this.items = new Map();  // itemKey -> amount (tools + materials; Piece G)
  }

  // --- Items (tools & materials) ------------------------------------------
  // Items live in their own map keyed by string ('stick', 'wood_pickaxe', …).
  // They have no slot order (the E-menu lists them in collection order) and
  // are never placed in the world — tools are selected on the tool belt.

  itemGet(key) {
    return this.items.get(key) || 0;
  }

  itemAdd(key, n = 1) {
    if (!getItem(key)) return; // unknown item — ignore
    this.items.set(key, this.itemGet(key) + n);
  }

  itemHas(key, n) {
    return this.itemGet(key) >= n;
  }

  itemRemove(key, n) {
    const left = this.itemGet(key) - n;
    if (left <= 0) this.items.delete(key);
    else this.items.set(key, left);
  }

  // Items the player actually owns (count > 0), in collection order.
  ownedItems() {
    return [...this.items.entries()]
      .filter(([, n]) => n > 0)
      .map(([key]) => key);
  }

  serializeItems() {
    return [...this.items.entries()].filter(([, n]) => n > 0);
  }

  static deserializeItems(entries) {
    const m = new Map();
    if (Array.isArray(entries)) {
      for (const [k, n] of entries) {
        const cnt = Number(n);
        if (getItem(k) && Number.isFinite(cnt) && cnt > 0) {
          m.set(k, Math.min(Math.floor(cnt), 999999));
        }
      }
    }
    return m;
  }

  get(id) {
    return this.counts.get(id) || 0;
  }

  add(id, n = 1) {
    if (!isCollectible(id)) return;
    this.counts.set(id, this.get(id) + n);
    this.ensureInOrder(id); // a newly collected type gets a slot at the end
  }

  // Make sure `id` has a grid slot; append at the end if it doesn't.
  ensureInOrder(id) {
    if (!this.order.includes(id)) this.order.push(id);
  }

  has(id, n) {
    return this.get(id) >= n;
  }

  remove(id, n) {
    const left = this.get(id) - n;
    if (left <= 0) this.counts.delete(id);
    else this.counts.set(id, left);
    // NOTE: the slot stays in `order` as an empty cell — mining the type
    // again puts it back where it was (position memory, like real slots).
  }

  // --- Slot order (slot-grid inventory UI) -------------------------------

  // Restore a saved order: keep valid, unique block ids; drop anything
  // unknown (air/water/removed ids); then append any collected types that
  // aren't listed (name-sorted, so pre-slot-grid saves migrate cleanly).
  setOrder(entries) {
    const seen = new Set();
    this.order = [];
    if (Array.isArray(entries)) {
      for (const e of entries) {
        const id = Number(e);
        if (!Number.isInteger(id) || seen.has(id)) continue;
        const def = getBlock(id);
        if (def.id !== id || id === AIR || id === WATER) continue;
        seen.add(id);
        this.order.push(id);
      }
    }
    this.normalizeOrder();
  }

  // Drop duplicate/invalid entries and append collected types missing
  // from the order.
  normalizeOrder() {
    const seen = new Set();
    this.order = this.order.filter((id) => {
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    });
    const missing = [...this.counts.keys()]
      .filter((id) => !seen.has(id))
      .sort((a, b) => getBlock(a).name.localeCompare(getBlock(b).name));
    this.order.push(...missing);
  }

  // Swap the grid positions of two block types (click-to-move in the UI).
  swapSlots(idA, idB) {
    const a = this.order.indexOf(idA);
    const b = this.order.indexOf(idB);
    if (a < 0 || b < 0 || a === b) return false;
    [this.order[a], this.order[b]] = [this.order[b], this.order[a]];
    return true;
  }

  // Tidy button: sort the grid alphabetically by block name.
  sortByName() {
    this.order.sort((a, b) => getBlock(a).name.localeCompare(getBlock(b).name));
  }

  // Grid entries in slot order: { id, count } for every type with a slot
  // (count 0 = empty cell the player kept a position for).
  orderedEntries() {
    return this.order.map((id) => ({ id, count: this.get(id) }));
  }

  serializeOrder() {
    return [...this.order];
  }

  // Try to craft a recipe. Returns true if it happened.
  craft(recipe) {
    if (!this.has(recipe.input, recipe.inputCount)) return false;
    this.remove(recipe.input, recipe.inputCount);
    this.add(recipe.output, recipe.outputCount);
    return true;
  }

  // Total number of distinct block types collected (for the UI header).
  distinctTypes() {
    let n = 0;
    for (const v of this.counts.values()) if (v > 0) n++;
    return n;
  }

  serialize() {
    return [...this.counts.entries()];
  }

  static deserialize(entries) {
    const inv = new Inventory();
    if (Array.isArray(entries)) {
      for (const [id, n] of entries) {
        const nid = Number(id), cnt = Number(n);
        if (Number.isInteger(nid) && Number.isFinite(cnt) && cnt > 0 && getBlock(nid).id === nid) {
          inv.counts.set(nid, Math.min(cnt, 999999));
        }
      }
    }
    return inv;
  }
}