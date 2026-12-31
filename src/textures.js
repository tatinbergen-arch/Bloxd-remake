// ---------------------------------------------------------------------------
// Procedural pixel-art texture atlas.
// 16x16 pixel tiles laid out in an 8x4 grid (128x64 canvas), generated at
// runtime with a fixed seed — no external image assets. Tiles are sampled
// with Nearest filtering so pixels stay crisp and atlas edges never bleed.
// ---------------------------------------------------------------------------

import * as THREE from 'three';

export const TILES = {
  grass_top: 0,
  grass_side: 1,
  dirt: 2,
  stone: 3,
  sand: 4,
  log_side: 5,
  log_top: 6,
  leaves: 7,
  water: 8,
  planks: 9,
  bedrock: 10,
  tall_grass: 11,
  flower_red: 12,
  flower_yellow: 13,
  torch: 14,
  glass: 15,
  coal_ore: 16,
  iron_ore: 17,
  gold_ore: 18,
  chest_side: 19,
  chest_top: 20,
  rune_stone: 21,
};

export const ATLAS_COLS = 8;
export const ATLAS_ROWS = 4;
const TILE = 16;

// Deterministic PRNG (mulberry32) so the atlas looks identical everywhere.
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------------------
// Block-breaking crack atlas: 8 stages in a 4x2 grid of 16px tiles.
// Each stage reveals more of the same jagged crack paths, so the progression
// reads as cracks spreading rather than a fade.
// ---------------------------------------------------------------------------
export const CRACK_COLS = 4;
export const CRACK_ROWS = 2;

export function createCrackTexture() {
  const TILE = 16;
  const canvas = document.createElement('canvas');
  canvas.width = CRACK_COLS * TILE;
  canvas.height = CRACK_ROWS * TILE;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(canvas.width, canvas.height);
  const rnd = mulberry32(424242);

  const px = (tile, x, y, r, g, b, a) => {
    if (x < 0 || y < 0 || x >= TILE || y >= TILE) return;
    const ox = (tile % CRACK_COLS) * TILE + x;
    const oy = Math.floor(tile / CRACK_COLS) * TILE + y;
    const i = (oy * canvas.width + ox) * 4;
    img.data[i] = r;
    img.data[i + 1] = g;
    img.data[i + 2] = b;
    img.data[i + 3] = a;
  };

  // Master crack paths: 7 jagged lines radiating from near the tile center.
  const PATHS = 7;
  const paths = [];
  for (let p = 0; p < PATHS; p++) {
    const angle = (p / PATHS) * Math.PI * 2 + (rnd() - 0.5) * 0.6;
    let x = 7 + Math.floor(rnd() * 3) - 1;
    let y = 7 + Math.floor(rnd() * 3) - 1;
    const pts = [[x, y]];
    const len = 9 + Math.floor(rnd() * 6); // 9..14 steps
    const jitter = (rnd() - 0.5) * 0.3; // per-path speed bias (monotonic per stage)
    for (let i = 0; i < len; i++) {
      const a = angle + (rnd() - 0.5) * 1.1;
      x = Math.max(0, Math.min(15, x + Math.round(Math.cos(a))));
      y = Math.max(0, Math.min(15, y + Math.round(Math.sin(a))));
      const last = pts[pts.length - 1];
      if (last[0] !== x || last[1] !== y) pts.push([x, y]);
    }
    paths.push({ pts, jitter });
  }

  // Render the 8 stages.
  for (let s = 0; s < 8; s++) {
    const frac = (s + 1) / 8; // 0.125 .. 1.0 — grows monotonically
    for (const path of paths) {
      const pFrac = Math.min(1, Math.max(0, frac * (1 + path.jitter)));
      const count = Math.max(1, Math.floor(path.pts.length * pFrac));
      for (let i = 0; i < count; i++) {
        const [x, y] = path.pts[i];
        px(s, x, y, 24, 24, 28, 235); // dark crack core
        if (s >= 3 && i % 2 === 0) px(s, x + 1, y, 95, 95, 100, 140); // lighter edge
      }
    }
    if (s >= 5) {
      // scattered chips flying off in the late stages
      for (let i = 0; i < (s - 3) * 4; i++) {
        px(s, Math.floor(rnd() * 16), Math.floor(rnd() * 16), 40, 40, 44, 160);
      }
    }
  }

  ctx.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(canvas);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.flipY = false;
  return tex;
}

export function createBlockTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = ATLAS_COLS * TILE;
  canvas.height = ATLAS_ROWS * TILE;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(canvas.width, canvas.height);
  const rnd = mulberry32(20261228);

  // Write one pixel into the tile's slot in the atlas.
  const px = (tile, x, y, r, g, b, a = 255) => {
    if (x < 0 || y < 0 || x >= TILE || y >= TILE) return;
    const ox = (tile % ATLAS_COLS) * TILE + x;
    const oy = Math.floor(tile / ATLAS_COLS) * TILE + y;
    const i = (oy * canvas.width + ox) * 4;
    img.data[i] = r;
    img.data[i + 1] = g;
    img.data[i + 2] = b;
    img.data[i + 3] = a;
  };

  // Fill a tile with a base color + fine per-pixel grain.
  const fill = (tile, base, vary, a = 255) => {
    for (let y = 0; y < TILE; y++) {
      for (let x = 0; x < TILE; x++) {
        const d = (rnd() * 2 - 1) * vary;
        px(tile, x, y, base[0] + d, base[1] + d, base[2] + d, a);
      }
    }
  };

  // Scatter small organic patches of a second tone (mottling). Each patch is a
  // loose cluster of 2-6 pixels with its own jitter, so surfaces read as
  // natural material rather than a flat fill.
  const patch = (tile, color, count, maxSize = 4) => {
    for (let i = 0; i < count; i++) {
      const cx = (rnd() * 16) | 0, cy = (rnd() * 16) | 0;
      const n = 2 + ((rnd() * maxSize) | 0);
      for (let k = 0; k < n; k++) {
        const ox = cx + ((rnd() * 3) | 0) - 1;
        const oy = cy + ((rnd() * 3) | 0) - 1;
        const d = (rnd() * 2 - 1) * 9;
        px(tile, ox, oy, color[0] + d, color[1] + d, color[2] + d);
      }
    }
  };

  // Single-pixel accent flecks (grit, mineral specks, highlights).
  const speck = (tile, color, count) => {
    for (let i = 0; i < count; i++) {
      px(tile, (rnd() * 16) | 0, (rnd() * 16) | 0, color[0], color[1], color[2]);
    }
  };

  // Grass top: layered greens — deep base, shadow/moss patches, sunlit blades.
  fill(TILES.grass_top, [104, 162, 76], 12);
  patch(TILES.grass_top, [86, 140, 60], 7, 4);   // mossy shadow
  patch(TILES.grass_top, [124, 184, 92], 6, 3);  // sunlit tufts
  speck(TILES.grass_top, [148, 194, 84], 8);     // yellow-green blade tips
  speck(TILES.grass_top, [72, 122, 50], 8);      // deep gaps between blades

  // Dirt: earthy brown with clumps, dry patches and small stones.
  fill(TILES.dirt, [132, 94, 58], 11);
  patch(TILES.dirt, [112, 78, 46], 6, 4);        // darker clumps
  patch(TILES.dirt, [150, 112, 72], 5, 3);       // lighter dry soil
  speck(TILES.dirt, [96, 66, 40], 10);           // dark grit
  speck(TILES.dirt, [122, 112, 100], 5);         // tiny pebbles

  // Grass side: dirt body with a jagged, dripping grass cap on top.
  fill(TILES.grass_side, [132, 94, 58], 11);
  patch(TILES.grass_side, [112, 78, 46], 4, 3);
  for (let x = 0; x < TILE; x++) {
    const depth = 3 + ((rnd() * 3) | 0); // 3..5 pixels of grass
    for (let y = 0; y < depth; y++) {
      const d = (rnd() * 2 - 1) * 12;
      px(TILES.grass_side, x, y, 104 + d, 162 + d, 76 + d);
    }
    if (rnd() < 0.45) px(TILES.grass_side, x, depth, 86, 140, 60); // blade dangling over the edge
  }

  // Stone: cool gray base with mottled patches, short cracks and bright chips.
  fill(TILES.stone, [136, 136, 141], 9);
  patch(TILES.stone, [118, 118, 124], 6, 4);   // cooler shadow patches
  patch(TILES.stone, [154, 154, 158], 5, 3);   // warmer worn patches
  for (let i = 0; i < 3; i++) {                // a few short hairline cracks
    let cx = 1 + ((rnd() * 14) | 0), cy = 1 + ((rnd() * 14) | 0);
    const horiz = rnd() < 0.5;
    const len = 3 + ((rnd() * 5) | 0);
    for (let k = 0; k < len; k++) {
      px(TILES.stone, cx, cy, 106, 106, 112);
      if (horiz) { if (rnd() < 0.7) cx++; } else { if (rnd() < 0.7) cy++; }
    }
  }
  speck(TILES.stone, [168, 168, 172], 7);      // fresh bright chips
  speck(TILES.stone, [100, 100, 106], 7);      // dark pits

  // Sand: warm pale grain with darker drifts and bright shell flecks.
  fill(TILES.sand, [222, 206, 156], 8);
  patch(TILES.sand, [206, 188, 138], 5, 3);
  speck(TILES.sand, [190, 172, 124], 8);       // darker grains
  speck(TILES.sand, [238, 226, 176], 8);       // bright grains / shell

  // Log side: vertical bark grain (wavy streaks) with a couple of dark knots.
  for (let x = 0; x < TILE; x++) {
    const streak = Math.sin(x * 1.7) * 9 + (rnd() * 2 - 1) * 6;
    for (let y = 0; y < TILE; y++) {
      const d = (rnd() * 2 - 1) * 5;
      px(TILES.log_side, x, y, 102 + streak + d, 74 + streak * 0.7 + d, 46 + streak * 0.5 + d);
    }
  }
  patch(TILES.log_side, [78, 54, 32], 2, 2);   // knots

  // Log top: concentric growth rings, warmer tones, dark pith at the center.
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      const d = Math.max(Math.abs(x - 7.5), Math.abs(y - 7.5));
      const base = Math.floor(d) % 2 === 0 ? [170, 132, 84] : [140, 106, 64];
      const n = (rnd() * 2 - 1) * 6;
      px(TILES.log_top, x, y, base[0] + n, base[1] + n, base[2] + n);
    }
  }
  px(TILES.log_top, 7, 7, 96, 70, 42);
  px(TILES.log_top, 8, 8, 96, 70, 42);

  // Leaves: layered foliage — deep base, shadow/sunlit clusters, bright tips.
  fill(TILES.leaves, [56, 116, 46], 16);
  patch(TILES.leaves, [40, 90, 34], 8, 4);    // deep shadow between leaves
  patch(TILES.leaves, [82, 146, 62], 7, 3);   // sunlit clusters
  speck(TILES.leaves, [110, 164, 66], 6);     // yellow-green highlights
  speck(TILES.leaves, [30, 72, 28], 6);       // dark gaps

  // Water: natural blue with depth patches, light streaks and sparkles.
  fill(TILES.water, [54, 106, 198], 7);
  patch(TILES.water, [44, 92, 178], 5, 4);    // deeper water
  for (let i = 0; i < 8; i++) {
    const y = (rnd() * 16) | 0;
    const x = (rnd() * 13) | 0;
    for (let k = 0; k < 2 + ((rnd() * 3) | 0); k++) px(TILES.water, x + k, y, 88, 148, 232);
  }
  speck(TILES.water, [120, 176, 240], 5);     // surface sparkle

  // Planks: four horizontal boards with wood grain, dark seams + nail heads.
  for (let y = 0; y < TILE; y++) {
    for (let x = 0; x < TILE; x++) {
      const seam = y % 4 === 3;
      const grain = Math.sin((y % 4) * 2.2 + x * 0.4) * 6; // grain within each board
      const d = (rnd() * 2 - 1) * 5;
      const base = seam ? [116, 90, 54] : [178, 142, 90];
      px(TILES.planks, x, y, base[0] + grain + d, base[1] + grain * 0.8 + d, base[2] + grain * 0.6 + d);
    }
  }
  px(TILES.planks, 2, 1, 88, 68, 42);
  px(TILES.planks, 13, 5, 88, 68, 42);
  px(TILES.planks, 5, 9, 88, 68, 42);
  px(TILES.planks, 11, 13, 88, 68, 42);

  // Bedrock: chaotic 2x2 patches of dark gray with a faint cool tint.
  for (let y = 0; y < TILE; y += 2) {
    for (let x = 0; x < TILE; x += 2) {
      const g = 28 + ((rnd() * 56) | 0);
      for (let dy = 0; dy < 2; dy++) {
        for (let dx = 0; dx < 2; dx++) px(TILES.bedrock, x + dx, y + dy, g, g, g + 4);
      }
    }
  }

  // Tall grass: transparent background, a few swaying blades.
  for (let b = 0; b < 6; b++) {
    const x0 = 1 + ((rnd() * 14) | 0);
    const h = 6 + ((rnd() * 8) | 0);
    const lean = rnd() < 0.5 ? -1 : 1;
    for (let y = 0; y < h; y++) {
      const x = x0 + Math.round((y / h) * lean * 2);
      const g = 150 + ((rnd() * 40) | 0);
      px(TILES.tall_grass, x, 15 - y, 60 + ((rnd() * 30) | 0), g, 48);
      if (y % 3 === 0) px(TILES.tall_grass, x + lean, 15 - y, 60, g - 20, 48);
    }
  }

  // Flowers: green stem with a leaf, plus a round petal blob on top.
  const flower = (tile, petal, center) => {
    for (let y = 6; y < 16; y++) {
      px(tile, 7, y, 62, 125, 50);
      px(tile, 8, y, 52, 110, 44);
    }
    px(tile, 6, 11, 62, 125, 50);
    px(tile, 9, 9, 62, 125, 50);
    for (let y = 2; y <= 8; y++) {
      for (let x = 4; x <= 11; x++) {
        if (Math.hypot(x - 7.5, y - 5) <= 3) px(tile, x, y, petal[0], petal[1], petal[2]);
      }
    }
    px(tile, 7, 5, center[0], center[1], center[2]);
    px(tile, 8, 5, center[0], center[1], center[2]);
    px(tile, 7, 4, center[0], center[1], center[2]);
    px(tile, 8, 6, center[0], center[1], center[2]);
  };
  flower(TILES.flower_red, [216, 58, 42], [250, 210, 80]);
  flower(TILES.flower_yellow, [240, 192, 48], [150, 90, 30]);

  // Torch: transparent background, wooden post with a glowing flame on top.
  for (let y = 6; y < 16; y++) {
    px(TILES.torch, 7, y, 128, 92, 50);
    px(TILES.torch, 8, y, 104, 74, 40);
  }
  px(TILES.torch, 7, 5, 255, 190, 60);
  px(TILES.torch, 8, 5, 250, 170, 45);
  px(TILES.torch, 6, 5, 240, 150, 35);
  px(TILES.torch, 9, 5, 240, 150, 35);
  px(TILES.torch, 7, 4, 255, 215, 90);
  px(TILES.torch, 8, 4, 255, 200, 70);
  px(TILES.torch, 7, 3, 255, 240, 140);
  px(TILES.torch, 8, 3, 255, 235, 130);
  px(TILES.torch, 7, 2, 255, 250, 200);

  // Glass: pale blue pane with a light frame and diagonal shine streaks.
  // Fully opaque (the opaque pass has no alpha blending) — it reads as a
  // "window" block rather than true transparency.
  fill(TILES.glass, [168, 208, 232], 6);
  for (let i = 0; i < TILE; i++) {
    px(TILES.glass, i, 0, 222, 234, 244);
    px(TILES.glass, i, 15, 222, 234, 244);
    px(TILES.glass, 0, i, 222, 234, 244);
    px(TILES.glass, 15, i, 222, 234, 244);
  }
  for (let i = 3; i < 10; i++) {
    px(TILES.glass, i, i - 2, 235, 245, 250);
    px(TILES.glass, i + 1, i - 2, 210, 230, 242);
  }
  for (let i = 8; i < 13; i++) px(TILES.glass, i, i - 6, 235, 245, 250);

  // Ores: stone base with chunky colored mineral blobs. Each blob is a small
  // irregular cluster so veins read as nuggets, not paint splotches.
  const ore = (tile, blob, blobDark) => {
    fill(tile, [136, 136, 141], 9); // same base as stone
    patch(tile, [118, 118, 124], 4, 3);
    speck(tile, [100, 100, 106], 6);
    const blobs = 4 + ((rnd() * 2) | 0);
    for (let b = 0; b < blobs; b++) {
      const cx = 2 + ((rnd() * 12) | 0);
      const cy = 2 + ((rnd() * 12) | 0);
      const n = 3 + ((rnd() * 4) | 0);
      for (let k = 0; k < n; k++) {
        const ox = cx + ((rnd() * 3) | 0) - 1;
        const oy = cy + ((rnd() * 3) | 0) - 1;
        px(tile, ox, oy, blob[0], blob[1], blob[2]);
        if (rnd() < 0.5) px(tile, ox, oy + 1, blobDark[0], blobDark[1], blobDark[2]); // shaded underside
      }
    }
  };
  ore(TILES.coal_ore, [42, 42, 48], [28, 28, 32]);    // charcoal chunks
  ore(TILES.iron_ore, [196, 154, 118], [150, 112, 82]); // rusty tan
  ore(TILES.gold_ore, [244, 204, 66], [196, 152, 36]);  // bright gold

  // Chest side (Piece L): warm wooden body with a dark frame, the lid seam
  // across the upper third and a metal latch with a keyhole. The latch is
  // drawn on every side so the block reads as a chest from any angle.
  fill(TILES.chest_side, [154, 112, 62], 8);
  patch(TILES.chest_side, [134, 96, 52], 4, 3);      // darker grain patches
  for (let i = 0; i < TILE; i++) {                   // dark frame
    px(TILES.chest_side, i, 0, 96, 68, 36);
    px(TILES.chest_side, i, 15, 96, 68, 36);
    px(TILES.chest_side, 0, i, 96, 68, 36);
    px(TILES.chest_side, 15, i, 96, 68, 36);
  }
  for (let x = 1; x < 15; x++) {                     // lid seam + highlight
    px(TILES.chest_side, x, 5, 104, 74, 38);
    px(TILES.chest_side, x, 6, 132, 96, 52);
  }
  for (let y = 3; y <= 8; y++) {                     // metal latch plate
    for (let x = 6; x <= 9; x++) {
      const d = (rnd() * 2 - 1) * 10;
      px(TILES.chest_side, x, y, 148 + d, 148 + d, 154 + d);
    }
  }
  px(TILES.chest_side, 7, 5, 58, 58, 64);            // keyhole
  px(TILES.chest_side, 8, 5, 58, 58, 64);
  px(TILES.chest_side, 7, 6, 58, 58, 64);
  px(TILES.chest_side, 6, 3, 190, 190, 196);         // latch highlight
  px(TILES.chest_side, 9, 8, 96, 96, 102);           // latch shadow

  // Chest top (Piece L): the lid — lighter planks, dark frame, plank seams
  // and two metal bands wrapping it.
  fill(TILES.chest_top, [172, 128, 74], 8);
  patch(TILES.chest_top, [150, 110, 62], 4, 3);
  for (let i = 0; i < TILE; i++) {                   // dark frame
    px(TILES.chest_top, i, 0, 96, 68, 36);
    px(TILES.chest_top, i, 15, 96, 68, 36);
    px(TILES.chest_top, 0, i, 96, 68, 36);
    px(TILES.chest_top, 15, i, 96, 68, 36);
  }
  for (let x = 1; x < 15; x++) {                     // plank seams
    px(TILES.chest_top, x, 5, 122, 88, 48);
    px(TILES.chest_top, x, 10, 122, 88, 48);
  }
  for (let y = 1; y < 15; y++) {                     // metal bands
    const d = (rnd() * 2 - 1) * 8;
    px(TILES.chest_top, 3, y, 140 + d, 140 + d, 146 + d);
    px(TILES.chest_top, 12, y, 140 + d, 140 + d, 146 + d);
  }
  speck(TILES.chest_top, [196, 156, 100], 5);        // sun-bleached grain

  // Rune stone (Piece M5a): near-black obsidian base with a glowing violet
  // rune etched into it — the stone of the Ruined Gate (the final-boss site).
  fill(TILES.rune_stone, [42, 38, 54], 7);
  patch(TILES.rune_stone, [34, 30, 44], 4, 3);       // darker facets
  patch(TILES.rune_stone, [54, 48, 68], 3, 3);       // lighter worn facets
  // The rune: a jagged angular glyph — vertical stem with angled branches.
  const RUNE_PATH = [
    [7, 2], [7, 3], [7, 4], [7, 5], [7, 6], [7, 7], [7, 8], [7, 9], [7, 10], [7, 11], [7, 12],
    [6, 4], [5, 3], [4, 2],                            // upper-left branch
    [8, 7], [9, 6], [10, 5],                           // mid-right branch
    [6, 10], [5, 11], [4, 12],                         // lower-left flick
    [8, 10], [9, 11],                                  // lower-right flick
  ];
  for (const [x, y] of RUNE_PATH) {
    px(TILES.rune_stone, x, y, 172, 98, 224);          // glyph core
    if (rnd() < 0.5) px(TILES.rune_stone, x + 1, y, 120, 66, 168); // glow bleed
  }
  speck(TILES.rune_stone, [204, 148, 255], 6);         // stray glow motes
  speck(TILES.rune_stone, [26, 24, 34], 6);            // dark pits

  ctx.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(canvas);
  tex.magFilter = THREE.NearestFilter; // crisp pixels up close
  tex.minFilter = THREE.NearestFilter; // no mipmaps → no atlas bleeding
  tex.generateMipmaps = false;
  tex.flipY = false; // v=0 samples the top row of the canvas, as drawn
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}