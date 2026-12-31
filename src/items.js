// Items: the non-block things — materials, tools and armor.
//
// Tools are the heart of the tool-tier system: each tool has a type
// (pickaxe / axe / shovel / sword) and a tier (wood → stone → iron). Mining
// with the selected tool that matches a block's category is faster, and some
// ores can only be mined with a tool of a sufficient tier. Swords are pure
// weapons — they hit hardest but never match a mining category. Tools are
// real hotbar items (Piece K3) — no durability, permanent once crafted.
//
// Every tool also carries a per-hit damage value (Piece M2): the TOOL_DAMAGE
// table below. Melee pokes on mobs use it (see main.js heldItemDamage).
//
// Armor (Piece K4) comes in the same three tiers × four pieces (helmet,
// chestplate, leggings, boots). Equip pieces in the E-menu's armor slots to
// reduce incoming damage (see Health.armorReduction).
//
// Icons are generated procedurally as inline SVG (no external assets).

import { STONE, COAL_ORE, IRON_ORE, GOLD_ORE, WOOD, PLANKS, GRASS, DIRT, SAND } from './blocks.js';

// Tier names, indexed by tier number (0 = hand / bare hands).
export const TIERS = ['Hand', 'Wooden', 'Stone', 'Iron'];

// Mining-speed multiplier when the selected tool's type matches the block's
// category. Indexed by tier; bare hands are always 1.
export const TIER_SPEED = [1, 2, 4, 8];

// Per-hit damage by tool type and tier (Piece M2). Indexed by tier; index 0
// is unused (tier 0 = bare hands, see HAND_DAMAGE). The settled table:
//   sword 4/5/6 · axe 4/5/6 · pickaxe 3/4/5 · shovel 2/3/4 · hands 1.
// Swords deal the most damage but are never a mining category, so they can
// only be used to fight.
export const TOOL_DAMAGE = {
  sword:   [0, 4, 5, 6],
  axe:     [0, 4, 5, 6],
  pickaxe: [0, 3, 4, 5],
  shovel:  [0, 2, 3, 4],
};

// Damage of a bare-handed poke (nothing held, or a non-tool held).
export const HAND_DAMAGE = 1;

// Damage per hit for an item definition: tools use TOOL_DAMAGE, anything
// else (materials, armor, null/undefined) counts as bare hands.
export function itemDamage(def) {
  if (!def || def.kind !== 'tool') return HAND_DAMAGE;
  const table = TOOL_DAMAGE[def.type];
  return table ? table[def.tier] : HAND_DAMAGE;
}

// Tool-head colour per tier (hand grey, wood brown, stone grey, iron silver).
export const TIER_COLORS = [0x9a9a9a, 0xb8945f, 0x8d8d8d, 0xd8d8e0];

const HANDLE = '#7a5230'; // wooden handle colour for every tool

// Item registry. Keys are strings; `kind` is 'material', 'tool' or 'armor'.
export const ITEMS = {
  stick:         { key: 'stick',         name: 'Stick',         kind: 'material', color: 0x8a5a33 },
  iron_ingot:    { key: 'iron_ingot',    name: 'Iron Ingot',    kind: 'material', color: 0xd8d8e0 },
  // Krag drops (Piece M1): crafting materials from the hostile night beast.
  // Hide feeds gear recipes; claws feed the (later) boss summon.
  krag_hide:     { key: 'krag_hide',     name: 'Krag Hide',     kind: 'material', color: 0x4a4160 },
  krag_claw:     { key: 'krag_claw',     name: 'Krag Claw',     kind: 'material', color: 0x9a93a8 },
  wood_pickaxe:  { key: 'wood_pickaxe',  name: 'Wooden Pickaxe', kind: 'tool', type: 'pickaxe', tier: 1, color: TIER_COLORS[1] },
  stone_pickaxe: { key: 'stone_pickaxe', name: 'Stone Pickaxe',  kind: 'tool', type: 'pickaxe', tier: 2, color: TIER_COLORS[2] },
  iron_pickaxe:  { key: 'iron_pickaxe',  name: 'Iron Pickaxe',   kind: 'tool', type: 'pickaxe', tier: 3, color: TIER_COLORS[3] },
  wood_axe:      { key: 'wood_axe',      name: 'Wooden Axe',     kind: 'tool', type: 'axe', tier: 1, color: TIER_COLORS[1] },
  stone_axe:     { key: 'stone_axe',     name: 'Stone Axe',      kind: 'tool', type: 'axe', tier: 2, color: TIER_COLORS[2] },
  iron_axe:      { key: 'iron_axe',      name: 'Iron Axe',       kind: 'tool', type: 'axe', tier: 3, color: TIER_COLORS[3] },
  wood_shovel:   { key: 'wood_shovel',   name: 'Wooden Shovel',  kind: 'tool', type: 'shovel', tier: 1, color: TIER_COLORS[1] },
  stone_shovel:  { key: 'stone_shovel',  name: 'Stone Shovel',   kind: 'tool', type: 'shovel', tier: 2, color: TIER_COLORS[2] },
  iron_shovel:   { key: 'iron_shovel',   name: 'Iron Shovel',    kind: 'tool', type: 'shovel', tier: 3, color: TIER_COLORS[3] },
  // Swords (Piece M2): pure weapons — highest melee damage, never a mining
  // category (BLOCK_TOOL_CATEGORY has no 'sword' entry).
  wood_sword:    { key: 'wood_sword',    name: 'Wooden Sword',   kind: 'tool', type: 'sword', tier: 1, color: TIER_COLORS[1] },
  stone_sword:   { key: 'stone_sword',   name: 'Stone Sword',    kind: 'tool', type: 'sword', tier: 2, color: TIER_COLORS[2] },
  iron_sword:    { key: 'iron_sword',    name: 'Iron Sword',     kind: 'tool', type: 'sword', tier: 3, color: TIER_COLORS[3] },

  // --- Armor (Piece K4): helmet / chestplate / leggings / boots × 3 tiers ----
  // Armor points drive damage reduction (see Health.armorReduction): the
  // equipped total × 5% is subtracted from incoming damage, capped at 80%.
  //   helmet 1/2/3 · chestplate 2/3/4 · leggings 1/2/3 · boots 1/2/3
  //   (wood total 5 → 25% · stone 9 → 45% · iron 13 → 65%)
  wood_helmet:      { key: 'wood_helmet',      name: 'Wooden Helmet',      kind: 'armor', armorType: 'helmet',     tier: 1, armorPoints: 1, color: TIER_COLORS[1] },
  stone_helmet:     { key: 'stone_helmet',     name: 'Stone Helmet',     kind: 'armor', armorType: 'helmet',     tier: 2, armorPoints: 2, color: TIER_COLORS[2] },
  iron_helmet:      { key: 'iron_helmet',      name: 'Iron Helmet',      kind: 'armor', armorType: 'helmet',     tier: 3, armorPoints: 3, color: TIER_COLORS[3] },
  wood_chestplate:  { key: 'wood_chestplate',  name: 'Wooden Chestplate', kind: 'armor', armorType: 'chestplate', tier: 1, armorPoints: 2, color: TIER_COLORS[1] },
  stone_chestplate: { key: 'stone_chestplate', name: 'Stone Chestplate',  kind: 'armor', armorType: 'chestplate', tier: 2, armorPoints: 3, color: TIER_COLORS[2] },
  iron_chestplate:  { key: 'iron_chestplate',  name: 'Iron Chestplate',   kind: 'armor', armorType: 'chestplate', tier: 3, armorPoints: 4, color: TIER_COLORS[3] },
  wood_leggings:    { key: 'wood_leggings',    name: 'Wooden Leggings',    kind: 'armor', armorType: 'leggings',   tier: 1, armorPoints: 1, color: TIER_COLORS[1] },
  stone_leggings:   { key: 'stone_leggings',   name: 'Stone Leggings',   kind: 'armor', armorType: 'leggings',   tier: 2, armorPoints: 2, color: TIER_COLORS[2] },
  iron_leggings:    { key: 'iron_leggings',    name: 'Iron Leggings',    kind: 'armor', armorType: 'leggings',   tier: 3, armorPoints: 3, color: TIER_COLORS[3] },
  wood_boots:       { key: 'wood_boots',       name: 'Wooden Boots',       kind: 'armor', armorType: 'boots',      tier: 1, armorPoints: 1, color: TIER_COLORS[1] },
  stone_boots:      { key: 'stone_boots',      name: 'Stone Boots',      kind: 'armor', armorType: 'boots',      tier: 2, armorPoints: 2, color: TIER_COLORS[2] },
  iron_boots:       { key: 'iron_boots',       name: 'Iron Boots',       kind: 'armor', armorType: 'boots',      tier: 3, armorPoints: 3, color: TIER_COLORS[3] },
};

// The four armor slot types, in slot order (0 = helmet … 3 = boots).
export const ARMOR_SLOT_TYPES = ['helmet', 'chestplate', 'leggings', 'boots'];
// Friendly names for toasts / titles.
export const ARMOR_SLOT_NAMES = ['Helmet', 'Chestplate', 'Leggings', 'Boots'];

// Every tool key, in registry order. (The tool belt is gone — tools are real
// hotbar items now, Piece K3 — but this registry list is still handy.)
export const TOOL_KEYS = Object.keys(ITEMS).filter((k) => ITEMS[k].kind === 'tool');

export function getItem(key) {
  return ITEMS[key] || null;
}

export function isToolKey(key) {
  const d = ITEMS[key];
  return !!d && d.kind === 'tool';
}

export function isArmorKey(key) {
  const d = ITEMS[key];
  return !!d && d.kind === 'armor';
}

// Which tool type is "correct" for a block. Blocks without an entry are
// fine to mine with bare hands (leaves, torches, glass, plants, …).
export const BLOCK_TOOL_CATEGORY = {
  [STONE]: 'pickaxe', [COAL_ORE]: 'pickaxe', [IRON_ORE]: 'pickaxe', [GOLD_ORE]: 'pickaxe',
  [WOOD]: 'axe', [PLANKS]: 'axe',
  [GRASS]: 'shovel', [DIRT]: 'shovel', [SAND]: 'shovel',
};

// Minimum tool tier required to collect a block (missing = 0, hands OK).
// Iron ore needs a stone pickaxe or better; gold ore needs an iron pickaxe.
export const BLOCK_MIN_TIER = {
  [IRON_ORE]: 2,
  [GOLD_ORE]: 3,
};

// --- Procedural icons (inline SVG) ----------------------------------------

function toolSVG(type, head) {
  let shape;
  if (type === 'pickaxe') {
    // Curved head band across the top + straight handle down the middle.
    shape = `<path d="M1 6 Q8 0 15 6 L13.5 7.5 Q8 2.5 2.5 7.5 Z" fill="${head}"/>`
      + `<rect x="7" y="4" width="2" height="11" rx="0.6" fill="${HANDLE}"/>`;
  } else if (type === 'axe') {
    // Blade blob on the upper left + slanted handle.
    shape = `<path d="M3 3 Q9 0 12 4 Q13 7.5 8.5 8.5 L5 6.5 Z" fill="${head}"/>`
      + `<polygon points="6.2,6 8.2,5 11,14.5 9,15" fill="${HANDLE}"/>`;
  } else if (type === 'shovel') {
    // Scoop on top + straight handle.
    shape = `<path d="M5.5 1 L10.5 1 L11.5 5 Q8 8.5 4.5 5 Z" fill="${head}"/>`
      + `<rect x="7" y="5" width="2" height="10" rx="0.6" fill="${HANDLE}"/>`;
  } else { // sword
    // Drawn upright (pointed tip up, guard, grip, pommel), then rotated 45°
    // clockwise so the tip points to the upper right — Minecraft-style.
    shape = `<g transform="rotate(45 8 8)">`
      + `<polygon points="8,0.5 9.2,2.5 9.2,8.8 6.8,8.8 6.8,2.5" fill="${head}"/>`
      + `<rect x="4.4" y="8.8" width="7.2" height="1.7" rx="0.85" fill="${HANDLE}"/>`
      + `<rect x="7" y="10.5" width="2" height="3.2" rx="0.7" fill="#5a3d22"/>`
      + `<rect x="6.5" y="13.7" width="3" height="1.8" rx="0.9" fill="${HANDLE}"/>`
      + `</g>`;
  }
  return `<svg viewBox="0 0 16 16" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">${shape}</svg>`;
}

function materialSVG(key) {
  if (key === 'stick') {
    return '<svg viewBox="0 0 16 16" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">'
      + '<polygon points="4.5,13.5 6.5,14.5 11.5,2.5 9.5,1.5" fill="#8a5a33"/></svg>';
  }
  if (key === 'krag_hide') {
    // Tattered hide: a jagged-edged dark violet swatch with lighter streaks.
    return '<svg viewBox="0 0 16 16" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">'
      + '<path d="M3 2 L6 3.5 L8 2 L10.5 3.5 L13 2 L12.5 6 L13.5 8 L12.5 10 L13 14 L10 12.5 L8 14 L5.5 12.5 L3 14 L3.5 10 L2.5 8 L3.5 6 Z" fill="#4a4160"/>'
      + '<path d="M6 4 L6.8 4 L6.4 12 L5.6 12 Z" fill="#6a5f85"/>'
      + '<path d="M9.5 4.5 L10.3 4.5 L10 11.5 L9.2 11.5 Z" fill="#6a5f85"/>'
      + '</svg>';
  }
  if (key === 'krag_claw') {
    // Curved claw: a tapered pale hook with a bright edge.
    return '<svg viewBox="0 0 16 16" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">'
      + '<path d="M4 13 Q3 7 8 3 Q10 1.8 12 2.5 Q9 4 7.5 7 Q6.5 9.5 7 12.5 Q5.5 13.5 4 13 Z" fill="#9a93a8"/>'
      + '<path d="M8 3 Q10 1.8 12 2.5 Q10.5 3.2 9.3 4.6 Z" fill="#c5bfd2"/>'
      + '</svg>';
  }
  // iron_ingot: two-tone trapezoid (top face lighter).
  return '<svg viewBox="0 0 16 16" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">'
    + '<path d="M3.5 11 L5.5 6 L10.5 6 L12.5 11 Z" fill="#c8c8d0"/>'
    + '<path d="M5.5 6 L10.5 6 L11.5 8 L4.5 8 Z" fill="#ececf2"/></svg>';
}

// Procedural armor icons: one simple silhouette per piece type, tinted with
// the tier colour. Same 16×16 viewBox as the tool icons.
export function armorIconSVG(armorType, color) {
  const c = '#' + color.toString(16).padStart(6, '0');
  let shape;
  if (armorType === 'helmet') {
    // Dome + two side flaps (Minecraft-ish helm silhouette).
    shape = `<path d="M3 9 Q3 2.5 8 2.5 Q13 2.5 13 9 L13 11 L10.5 11 L10.5 8 Q8 6 5.5 8 L5.5 11 L3 11 Z" fill="${c}"/>`
      + `<rect x="3" y="11" width="2.5" height="2.5" fill="${c}"/>`
      + `<rect x="10.5" y="11" width="2.5" height="2.5" fill="${c}"/>`
      + `<rect x="5" y="3.5" width="2" height="1.2" rx="0.6" fill="rgba(255,255,255,0.35)"/>`;
  } else if (armorType === 'chestplate') {
    // Torso: shoulders, sleeves stubs, body.
    shape = `<path d="M4.5 2 L7 3.5 L9 3.5 L11.5 2 L14 4.5 L12 6.5 L12 14 L4 14 L4 6.5 L2 4.5 Z" fill="${c}"/>`
      + `<rect x="6.8" y="5" width="2.4" height="9" fill="rgba(0,0,0,0.18)"/>`;
  } else if (armorType === 'leggings') {
    // Waistband + two legs.
    shape = `<rect x="4" y="2" width="8" height="3.5" fill="${c}"/>`
      + `<rect x="4.5" y="5.5" width="3" height="8.5" fill="${c}"/>`
      + `<rect x="8.5" y="5.5" width="3" height="8.5" fill="${c}"/>`
      + `<rect x="4" y="2" width="8" height="1.1" fill="rgba(255,255,255,0.25)"/>`;
  } else { // boots
    // Two L-shaped boots, toes pointing outward.
    shape = `<path d="M3.5 4 H6.5 V10.5 L8 12 V13.5 H3.5 Z" fill="${c}"/>`
      + `<path d="M9.5 4 H12.5 V13.5 H8 V12 L9.5 10.5 Z" fill="${c}"/>`
      + `<rect x="3.5" y="4" width="3" height="1.1" fill="rgba(255,255,255,0.25)"/>`
      + `<rect x="9.5" y="4" width="3" height="1.1" fill="rgba(255,255,255,0.25)"/>`;
  }
  return `<svg viewBox="0 0 16 16" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">${shape}</svg>`;
}

// SVG markup for an item icon (tool, material or armor). '' for unknown keys.
export function itemIconSVG(key) {
  const def = ITEMS[key];
  if (!def) return '';
  if (def.kind === 'tool') {
    return toolSVG(def.type, '#' + def.color.toString(16).padStart(6, '0'));
  }
  if (def.kind === 'armor') {
    return armorIconSVG(def.armorType, def.color);
  }
  return materialSVG(key);
}