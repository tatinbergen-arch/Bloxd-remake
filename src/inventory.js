// Inventory & crafting.
//
// The game stays creative-style (placing blocks is unlimited), but mining
// blocks collects them into inventory stacks, and crafting converts collected
// materials into other blocks. Counts give mining a purpose and crafting a
// reason to exist; they persist with the save.

import { AIR, WATER, WOOD, PLANKS, SAND, GLASS, TORCH, getBlock } from './blocks.js';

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
  }

  get(id) {
    return this.counts.get(id) || 0;
  }

  add(id, n = 1) {
    if (!isCollectible(id)) return;
    this.counts.set(id, this.get(id) + n);
  }

  has(id, n) {
    return this.get(id) >= n;
  }

  remove(id, n) {
    const left = this.get(id) - n;
    if (left <= 0) this.counts.delete(id);
    else this.counts.set(id, left);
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