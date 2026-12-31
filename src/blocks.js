// Block registry. Each block type is an integer id.
// `color` is a base hex color used for particles / hotbar swatches.
// `tiles` maps the block to its texture atlas tile(s): either one tile for
// all faces, or { top, side, bottom } per face group.

import { TILES } from './textures.js';

export const AIR = 0;
export const GRASS = 1;
export const DIRT = 2;
export const STONE = 3;
export const SAND = 4;
export const WOOD = 5;
export const LEAVES = 6;
export const WATER = 7;
export const PLANKS = 8;
export const BEDROCK = 9;
export const TALL_GRASS = 10;
export const FLOWER_RED = 11;
export const FLOWER_YELLOW = 12;
export const TORCH = 13;
export const GLASS = 14;
export const COAL_ORE = 15;
export const IRON_ORE = 16;
export const GOLD_ORE = 17;
export const CHEST = 18;

// Rune stone (Piece M5a): the unbreakable, faintly glowing stone of the
// Ruined Gate — the final-boss site. Generation-only: not placeable, cannot
// be mined, emits light 8 so the gate is findable (and readable) at night.
export const RUNE_STONE = 19;

export const blocks = {
  [AIR]:    { id: AIR,    name: 'Air',    color: 0x000000, solid: false, transparent: true },
  [GRASS]:  { id: GRASS,  name: 'Grass',  color: 0x5cbf4a, solid: true,  transparent: false, hardness: 0.25, tiles: { top: TILES.grass_top, side: TILES.grass_side, bottom: TILES.dirt } },
  [DIRT]:   { id: DIRT,   name: 'Dirt',   color: 0x8a5a33, solid: true,  transparent: false, hardness: 0.30, tiles: TILES.dirt },
  [STONE]:  { id: STONE,  name: 'Stone',  color: 0x8d8d8d, solid: true,  transparent: false, hardness: 0.70, tiles: TILES.stone },
  [SAND]:   { id: SAND,   name: 'Sand',   color: 0xe0d29a, solid: true,  transparent: false, hardness: 0.25, tiles: TILES.sand },
  [WOOD]:   { id: WOOD,   name: 'Wood',   color: 0x6b4a2b, solid: true,  transparent: false, hardness: 0.50, tiles: { top: TILES.log_top, side: TILES.log_side, bottom: TILES.log_top } },
  [LEAVES]: { id: LEAVES, name: 'Leaves', color: 0x3e7d32, solid: true,  transparent: false, hardness: 0.15, tiles: TILES.leaves },
  [WATER]:  { id: WATER,  name: 'Water',  color: 0x3a6fd8, solid: false, transparent: true, tiles: TILES.water },
  [PLANKS]: { id: PLANKS, name: 'Planks', color: 0xb8945f, solid: true,  transparent: false, hardness: 0.50, tiles: TILES.planks },
  [BEDROCK]: { id: BEDROCK, name: 'Bedrock', color: 0x2e2e2e, solid: true,  transparent: false, unbreakable: true, tiles: TILES.bedrock },
  // Plants: non-solid, rendered as crossed quads with an alpha-cutout tile.
  [TALL_GRASS]:   { id: TALL_GRASS,   name: 'Tall Grass',   color: 0x4fa03a, solid: false, transparent: true, plant: true, hardness: 0.05, tiles: TILES.tall_grass },
  [FLOWER_RED]:   { id: FLOWER_RED,   name: 'Red Flower',   color: 0xd83a2a, solid: false, transparent: true, plant: true, hardness: 0.05, tiles: TILES.flower_red },
  [FLOWER_YELLOW]: { id: FLOWER_YELLOW, name: 'Yellow Flower', color: 0xf0c030, solid: false, transparent: true, plant: true, hardness: 0.05, tiles: TILES.flower_yellow },
  // Torch: non-solid crossed-quad prop that emits light (level 14).
  [TORCH]: { id: TORCH, name: 'Torch', color: 0xffc468, solid: false, transparent: true, plant: true, light: 14, hardness: 0.05, tiles: TILES.torch },
  // Glass: solid but see-through rendering (faces culled against other glass).
  // Crafted from sand — see inventory.js recipes.
  [GLASS]: { id: GLASS, name: 'Glass', color: 0xa8d0e8, solid: true, transparent: true, hardness: 0.30, tiles: TILES.glass },
  // Ores: mined from deep underground (see world.js oreAt). Slightly tougher
  // than stone; collected like any other block.
  [COAL_ORE]: { id: COAL_ORE, name: 'Coal Ore', color: 0x3a3a40, solid: true, transparent: false, hardness: 0.90, tiles: TILES.coal_ore },
  [IRON_ORE]: { id: IRON_ORE, name: 'Iron Ore', color: 0xc49a76, solid: true, transparent: false, hardness: 1.10, tiles: TILES.iron_ore },
  [GOLD_ORE]: { id: GOLD_ORE, name: 'Gold Ore', color: 0xf4cc42, solid: true, transparent: false, hardness: 1.30, tiles: TILES.gold_ore },
  // Chest: solid storage block (Piece L). Right-click opens its 27-slot
  // contents; two side-by-side chests merge into a 54-slot double chest.
  // Breaking it drops the stored items into your inventory.
  [CHEST]:  { id: CHEST,  name: 'Chest',  color: 0x9a6f38, solid: true, transparent: false, hardness: 0.50, tiles: { top: TILES.chest_top, side: TILES.chest_side, bottom: TILES.chest_side } },
  // Rune stone (Piece M5a): generation-only boss-site stone. Unbreakable (like
  // bedrock) and emits light 8 — the Ruined Gate's summoning stone. Right-click
  // it to summon the final boss (M5b). Not in placeableBlocks.
  [RUNE_STONE]: { id: RUNE_STONE, name: 'Rune Stone', color: 0x6a4a8a, solid: true, transparent: false, unbreakable: true, light: 8, tiles: TILES.rune_stone },
};

// Blocks the player can place (hotbar order).
export const placeableBlocks = [GRASS, DIRT, STONE, SAND, WOOD, PLANKS, LEAVES, TALL_GRASS, FLOWER_RED, FLOWER_YELLOW, TORCH, WATER, GLASS, COAL_ORE, IRON_ORE, GOLD_ORE, CHEST];

export function isSolid(id) {
  return blocks[id] ? blocks[id].solid : false;
}

export function isTransparent(id) {
  return blocks[id] ? blocks[id].transparent : true;
}

export function isPlant(id) {
  return blocks[id] ? !!blocks[id].plant : false;
}

// Seconds of continuous breaking needed for a block.
export function getHardness(id) {
  const b = blocks[id];
  return b && b.hardness !== undefined ? b.hardness : 0.4;
}

export function getBlock(id) {
  return blocks[id] || blocks[AIR];
}

// Light a block emits (0 for non-emitters). Torches emit 14.
export function getLightEmission(id) {
  const b = blocks[id];
  return b && b.light ? b.light : 0;
}