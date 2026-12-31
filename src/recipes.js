// Shaped crafting recipes (Piece G2) — Minecraft-style 3×3 grid.
//
// Each recipe has:
//   - `pattern`: 1-3 rows of up to 3 characters (' ' = empty cell),
//   - `key`:     character → ingredient descriptor
//                ({ kind: 'block', id } or { kind: 'item', key }),
//   - `output`:  ingredient descriptor + `count`.
//
// matchRecipe(grid) returns the recipe whose pattern fits the 3×3 grid at any
// offset — like Minecraft, you may shift a recipe around inside the grid.
// The grid is a 9-element array (row-major); each cell is null or an
// ingredient descriptor of the same shape as the `key` values.

import { WOOD, PLANKS, SAND, GLASS, TORCH, STONE, COAL_ORE, IRON_ORE, CHEST } from './blocks.js';

const B = (id) => ({ kind: 'block', id });
const I = (key) => ({ kind: 'item', key });

export const RECIPES = [
  // --- Materials ---------------------------------------------------------
  { name: 'Planks',      pattern: ['W'],     key: { W: B(WOOD) },                          output: { ...B(PLANKS), count: 4 } },
  { name: 'Sticks',     pattern: ['P', 'P'], key: { P: B(PLANKS) },                        output: { ...I('stick'), count: 4 } },
  { name: 'Glass',      pattern: ['S', 'S'], key: { S: B(SAND) },                          output: { ...B(GLASS), count: 1 } },
  { name: 'Iron Ingot', pattern: ['I', 'C'], key: { I: B(IRON_ORE), C: B(COAL_ORE) },      output: { ...I('iron_ingot'), count: 1 } },
  { name: 'Torch',      pattern: ['C', 'S'], key: { C: B(COAL_ORE), S: I('stick') },       output: { ...B(TORCH), count: 4 } },
  { name: 'Chest',      pattern: ['PPP', 'P P', 'PPP'], key: { P: B(PLANKS) },             output: { ...B(CHEST), count: 1 } },

  // --- Pickaxes: 3 material across the top, 2 sticks down the middle ------
  { name: 'Wooden Pickaxe', pattern: ['MMM', ' S ', ' S '], key: { M: B(PLANKS),    S: I('stick') }, output: { ...I('wood_pickaxe'), count: 1 } },
  { name: 'Stone Pickaxe',  pattern: ['MMM', ' S ', ' S '], key: { M: B(STONE),     S: I('stick') }, output: { ...I('stone_pickaxe'), count: 1 } },
  { name: 'Iron Pickaxe',   pattern: ['MMM', ' S ', ' S '], key: { M: I('iron_ingot'), S: I('stick') }, output: { ...I('iron_pickaxe'), count: 1 } },

  // --- Axes: 2×2 material head + stick handle ------------------------------
  { name: 'Wooden Axe', pattern: ['MM', 'MS', ' S'], key: { M: B(PLANKS),    S: I('stick') }, output: { ...I('wood_axe'), count: 1 } },
  { name: 'Stone Axe',  pattern: ['MM', 'MS', ' S'], key: { M: B(STONE),     S: I('stick') }, output: { ...I('stone_axe'), count: 1 } },
  { name: 'Iron Axe',   pattern: ['MM', 'MS', ' S'], key: { M: I('iron_ingot'), S: I('stick') }, output: { ...I('iron_axe'), count: 1 } },

  // --- Shovels: material head + 2 sticks -----------------------------------
  { name: 'Wooden Shovel', pattern: ['M', 'S', 'S'], key: { M: B(PLANKS),    S: I('stick') }, output: { ...I('wood_shovel'), count: 1 } },
  { name: 'Stone Shovel',  pattern: ['M', 'S', 'S'], key: { M: B(STONE),     S: I('stick') }, output: { ...I('stone_shovel'), count: 1 } },
  { name: 'Iron Shovel',   pattern: ['M', 'S', 'S'], key: { M: I('iron_ingot'), S: I('stick') }, output: { ...I('iron_shovel'), count: 1 } },

  // --- Swords (Piece M2): 2 material stacked over 1 stick -------------------
  { name: 'Wooden Sword', pattern: ['M', 'M', 'S'], key: { M: B(PLANKS),      S: I('stick') }, output: { ...I('wood_sword'), count: 1 } },
  { name: 'Stone Sword',  pattern: ['M', 'M', 'S'], key: { M: B(STONE),       S: I('stick') }, output: { ...I('stone_sword'), count: 1 } },
  { name: 'Iron Sword',   pattern: ['M', 'M', 'S'], key: { M: I('iron_ingot'), S: I('stick') }, output: { ...I('iron_sword'), count: 1 } },

  // --- Armor (Piece K4): Minecraft shapes, three tiers ----------------------
  // Helmets: 3 across the top + 2 ear flaps. Chestplates: shoulders + full body.
  // Leggings: waistband + two legs. Boots: two rows of one material each.
  { name: 'Wooden Helmet',   pattern: ['MMM', 'M M'], key: { M: B(PLANKS) },      output: { ...I('wood_helmet'), count: 1 } },
  { name: 'Stone Helmet',    pattern: ['MMM', 'M M'], key: { M: B(STONE) },       output: { ...I('stone_helmet'), count: 1 } },
  { name: 'Iron Helmet',     pattern: ['MMM', 'M M'], key: { M: I('iron_ingot') },output: { ...I('iron_helmet'), count: 1 } },
  { name: 'Wooden Chestplate', pattern: ['M M', 'MMM', 'MMM'], key: { M: B(PLANKS) },      output: { ...I('wood_chestplate'), count: 1 } },
  { name: 'Stone Chestplate',  pattern: ['M M', 'MMM', 'MMM'], key: { M: B(STONE) },       output: { ...I('stone_chestplate'), count: 1 } },
  { name: 'Iron Chestplate',   pattern: ['M M', 'MMM', 'MMM'], key: { M: I('iron_ingot') },output: { ...I('iron_chestplate'), count: 1 } },
  { name: 'Wooden Leggings', pattern: ['MMM', 'M M', 'M M'], key: { M: B(PLANKS) },      output: { ...I('wood_leggings'), count: 1 } },
  { name: 'Stone Leggings',  pattern: ['MMM', 'M M', 'M M'], key: { M: B(STONE) },       output: { ...I('stone_leggings'), count: 1 } },
  { name: 'Iron Leggings',   pattern: ['MMM', 'M M', 'M M'], key: { M: I('iron_ingot') },output: { ...I('iron_leggings'), count: 1 } },
  { name: 'Wooden Boots',    pattern: ['M M', 'M M'], key: { M: B(PLANKS) },      output: { ...I('wood_boots'), count: 1 } },
  { name: 'Stone Boots',     pattern: ['M M', 'M M'], key: { M: B(STONE) },       output: { ...I('stone_boots'), count: 1 } },
  { name: 'Iron Boots',      pattern: ['M M', 'M M'], key: { M: I('iron_ingot') },output: { ...I('iron_boots'), count: 1 } },
];

// Does `recipe`'s pattern match the grid when anchored at (ox, oy)?
function patternMatchesGrid(recipe, ox, oy, grid) {
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      const pr = r - oy;
      const pc = c - ox;
      // Figure out which pattern character (if any) sits at this grid cell.
      let expected = ' ';
      if (pr >= 0 && pr < recipe.pattern.length) {
        const row = recipe.pattern[pr];
        expected = pc >= 0 && pc < row.length ? row[pc] : ' ';
      }
      const cell = grid[r * 3 + c];
      if (expected === ' ') {
        if (cell !== null) return false; // grid has an item where the pattern is empty
      } else {
        const ing = recipe.key[expected];
        if (!ing) return false;          // unknown pattern character
        if (!cell) return false;         // pattern needs an item, grid cell is empty
        if (cell.kind !== ing.kind) return false;
        if (ing.kind === 'block') { if (cell.id !== ing.id) return false; }
        else if (cell.key !== ing.key) return false;
      }
    }
  }
  return true;
}

// Find the recipe matching the grid (first match wins), or null.
export function matchRecipe(grid) {
  for (const recipe of RECIPES) {
    const rows = recipe.pattern.length;
    const cols = Math.max(...recipe.pattern.map((r) => r.length));
    if (rows > 3 || cols > 3) continue; // safety: patterns must fit the grid
    for (let oy = 0; oy <= 3 - rows; oy++) {
      for (let ox = 0; ox <= 3 - cols; ox++) {
        if (patternMatchesGrid(recipe, ox, oy, grid)) return recipe;
      }
    }
  }
  return null;
}