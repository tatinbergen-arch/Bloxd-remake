import * as THREE from 'three';
import { AIR, GRASS, DIRT, STONE, SAND, WATER, WOOD, LEAVES, TALL_GRASS, FLOWER_RED, FLOWER_YELLOW, TORCH, BEDROCK, COAL_ORE, IRON_ORE, GOLD_ORE, getBlock, isTransparent, isSolid, getLightEmission } from './blocks.js';
import { ATLAS_COLS, ATLAS_ROWS } from './textures.js';

export const CHUNK_SIZE = 16;
export const WORLD_HEIGHT = 48;
export const WATER_LEVEL = 22;

// Lighting model constants.
export const SKY_MAX = 15;        // skylight level in open air
const WATER_ATTN = 3;             // extra light lost when passing through water
const NEIGHBOR_OFFSETS = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];

// Skylight lost when passing vertically through a block during the column
// scan. Returns -1 to stop the column (fully opaque), or the amount lost
// (0 = passes through unattenuated, e.g. air / plants / torches).
function columnAttenuation(id) {
  if (id === AIR) return 0;
  if (id === WATER) return WATER_ATTN;
  if (id === LEAVES) return 2; // leaves filter light rather than block it
  const b = getBlock(id);
  if (b && b.transparent) return 0;
  return -1;
}

// Light lost when flood-spreading into a block. Returns -1 if the block fully
// blocks light (opaque), otherwise the amount lost.
function lightAttenuation(id) {
  if (id === AIR) return 1;
  if (id === WATER) return WATER_ATTN;
  if (id === LEAVES) return 2;
  const b = getBlock(id);
  if (b && b.transparent) return 1;
  return -1;
}

const TREE_SALT = 7717;
const PLANT_SALT = 4242;
const BIOME_SALT = 9111;
const CAVE_SALT = 5151;
const ORE_SALT = 3131;

// Generation version — bump when the generator changes so old saves /
// server-side edit histories are not replayed onto incompatible terrain.
export const WORLD_GEN = 2;

// ---------------------------------------------------------------------------
// Deterministic noise (value noise + fractal brownian motion)
// ---------------------------------------------------------------------------
function hash2(x, y, seed) {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296; // 0..1
}

function valueNoise(x, y, seed) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const a = hash2(xi, yi, seed);
  const b = hash2(xi + 1, yi, seed);
  const c = hash2(xi, yi + 1, seed);
  const d = hash2(xi + 1, yi + 1, seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

function fbm(x, y, seed, octaves = 4) {
  let amp = 1, freq = 1, sum = 0, norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoise(x * freq, y * freq, seed + i * 101);
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return sum / norm; // 0..1
}

export function terrainHeight(x, z, seed) {
  const n = fbm(x * 0.02, z * 0.02, seed, 4);
  const h = Math.floor(16 + n * 20); // 16..36
  return Math.min(h, WORLD_HEIGHT - 2);
}

// ---------------------------------------------------------------------------
// 3D value noise (for caves and ore veins)
// ---------------------------------------------------------------------------
function hash3(x, y, z, seed) {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(z, 2246822519) + Math.imul(seed, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296; // 0..1
}

function valueNoise3(x, y, z, seed) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const xf = x - xi, yf = y - yi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const w = zf * zf * (3 - 2 * zf);
  // Trilinear interpolation across the 8 lattice corners.
  const n000 = hash3(xi, yi, zi, seed);
  const n100 = hash3(xi + 1, yi, zi, seed);
  const n010 = hash3(xi, yi + 1, zi, seed);
  const n110 = hash3(xi + 1, yi + 1, zi, seed);
  const n001 = hash3(xi, yi, zi + 1, seed);
  const n101 = hash3(xi + 1, yi, zi + 1, seed);
  const n011 = hash3(xi, yi + 1, zi + 1, seed);
  const n111 = hash3(xi + 1, yi + 1, zi + 1, seed);
  const nx00 = n000 + (n100 - n000) * u;
  const nx10 = n010 + (n110 - n010) * u;
  const nx01 = n001 + (n101 - n001) * u;
  const nx11 = n011 + (n111 - n011) * u;
  const nxy0 = nx00 + (nx10 - nx00) * v;
  const nxy1 = nx01 + (nx11 - nx01) * v;
  return nxy0 + (nxy1 - nxy0) * w;
}

function fbm3(x, y, z, seed, octaves = 3) {
  let amp = 1, freq = 1, sum = 0, norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoise3(x * freq, y * freq, z * freq, seed + i * 131);
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return sum / norm; // 0..1
}

// ---------------------------------------------------------------------------
// Biomes: slow temperature + humidity noise picks the surface flavor.
// ---------------------------------------------------------------------------
export const BIOME_PLAINS = 0;
export const BIOME_FOREST = 1;
export const BIOME_DESERT = 2;

export function biomeAt(x, z, seed) {
  const temp = fbm(x * 0.007, z * 0.007, seed + BIOME_SALT, 3);
  const hum = fbm(x * 0.007, z * 0.007, seed + BIOME_SALT + 77, 3);
  // Thresholds calibrated against the seed-1337 noise distribution:
  // temp spans ~0.23..0.62 (median 0.46), hum ~0.47..0.77 (median 0.60).
  if (temp > 0.49 && hum < 0.59) return BIOME_DESERT; // hot & dry (~12%)
  if (hum > 0.62) return BIOME_FOREST;                // wet → dense trees (~32%)
  return BIOME_PLAINS;
}

// Tuning helper: raw biome noise values at a point (for threshold calibration).
export function biomeValues(x, z, seed) {
  return {
    temp: fbm(x * 0.007, z * 0.007, seed + BIOME_SALT, 3),
    hum: fbm(x * 0.007, z * 0.007, seed + BIOME_SALT + 77, 3),
  };
}

// ---------------------------------------------------------------------------
// Caves & ores (deterministic 3D noise)
// ---------------------------------------------------------------------------
// Cave pockets: carved only well below the surface so the crust stays intact.
function caveAt(x, y, z, seed) {
  return fbm3(x * 0.08, y * 0.10, z * 0.08, seed + CAVE_SALT, 3) > 0.68;
}

// Ore veins replace stone inside depth bands. Coal is common and shallow,
// iron is pickier, gold is rare and deep.
export function oreAt(x, y, z, seed) {
  if (y >= 6 && y <= 34 && fbm3(x * 0.14, y * 0.14, z * 0.14, seed + ORE_SALT, 2) > 0.75) return COAL_ORE;
  if (y >= 3 && y <= 26 && fbm3(x * 0.14, y * 0.14, z * 0.14, seed + ORE_SALT + 17, 2) > 0.79) return IRON_ORE;
  if (y >= 2 && y <= 14 && fbm3(x * 0.14, y * 0.14, z * 0.14, seed + ORE_SALT + 34, 2) > 0.83) return GOLD_ORE;
  return STONE;
}

// ---------------------------------------------------------------------------
// Trees (deterministic: one candidate tree per 4x4 cell, decided by hash)
// ---------------------------------------------------------------------------
// Returns { x, z, height } for the tree anchored in this 4x4 cell, or null.
// Tree density follows the biome: none in deserts, dense in forests.
export function treeInCell(cx4, cz4, seed) {
  const hx = hash2(cx4 * 7 + 1, cz4 * 7 + 3, seed + TREE_SALT + 1);
  const hz = hash2(cx4 * 5 + 2, cz4 * 11 + 5, seed + TREE_SALT + 2);
  const x = cx4 * 4 + Math.floor(hx * 4);
  const z = cz4 * 4 + Math.floor(hz * 4);
  const biome = biomeAt(x, z, seed);
  if (biome === BIOME_DESERT) return null; // deserts stay bare
  const roll = hash2(cx4, cz4, seed + TREE_SALT);
  const chance = biome === BIOME_FOREST ? 0.32 : 0.10;
  if (roll >= chance) return null;
  const hh = hash2(x * 13 + 7, z * 17 + 11, seed + TREE_SALT + 3);
  const height = 4 + Math.floor(hh * 3); // trunk 4..6 blocks
  return { x, z, height };
}

// Which plant (if any) grows on this grass column.
export function plantAt(x, z, seed) {
  const r = hash2(x * 3 + 11, z * 3 + 17, seed + PLANT_SALT);
  if (r < 0.08) return TALL_GRASS;
  if (r < 0.095) return FLOWER_RED;
  if (r < 0.11) return FLOWER_YELLOW;
  return AIR;
}

// ---------------------------------------------------------------------------
// Chunk
// ---------------------------------------------------------------------------
export class Chunk {
  constructor(cx, cz) {
    this.cx = cx;
    this.cz = cz;
    this.data = new Uint8Array(CHUNK_SIZE * CHUNK_SIZE * WORLD_HEIGHT);
    this.mesh = null;
    this.plantMesh = null;
    this.waterMesh = null;
    this.dirty = true;
  }

  index(x, y, z) {
    return (y * CHUNK_SIZE + z) * CHUNK_SIZE + x;
  }

  get(x, y, z) {
    if (y < 0 || y >= WORLD_HEIGHT) return AIR;
    return this.data[this.index(x, y, z)];
  }

  set(x, y, z, id) {
    this.data[this.index(x, y, z)] = id;
    this.dirty = true;
  }
}

// ---------------------------------------------------------------------------
// World
// ---------------------------------------------------------------------------
export class World {
  constructor(seed = 1337) {
    this.seed = seed;
    this.chunks = new Map();
    // Player edits only ("x,y,z" -> block id). Terrain is deterministic
    // from the seed, so saving this diff is all we need to restore a world.
    this.mods = new Map();
    // Lighting: global flat arrays indexed by world position (built lazily by
    // _buildGlobalIndices). blockIndex mirrors block ids for fast BFS lookups;
    // lightSky / lightBlock hold 0..15 light levels. _lightOn gates dynamic
    // refreshes so world generation doesn't trigger them.
    this.blockIndex = null;
    this.lightSky = null;
    this.lightBlock = null;
    this._lightOn = false;
    this._lminX = 0; this._lminZ = 0; this._lwx = 0; this._lwz = 0;
  }

  key(cx, cz) {
    return cx + ',' + cz;
  }

  getChunk(cx, cz) {
    const k = this.key(cx, cz);
    let chunk = this.chunks.get(k);
    if (!chunk) {
      chunk = new Chunk(cx, cz);
      this.generateChunk(chunk);
      this.chunks.set(k, chunk);
    }
    return chunk;
  }

  // Global block lookup in world coordinates.
  getBlock(x, y, z) {
    const cx = Math.floor(x / CHUNK_SIZE);
    const cz = Math.floor(z / CHUNK_SIZE);
    const chunk = this.chunks.get(this.key(cx, cz));
    if (!chunk) return AIR;
    return chunk.get(x - cx * CHUNK_SIZE, y, z - cz * CHUNK_SIZE);
  }

  // record=true marks this edit as a player change (saved with the game).
  // Tree stamps and save re-application use the default (no recording).
  setBlock(x, y, z, id, record = false) {
    const cx = Math.floor(x / CHUNK_SIZE);
    const cz = Math.floor(z / CHUNK_SIZE);
    const chunk = this.chunks.get(this.key(cx, cz));
    if (!chunk) return;
    const lx = x - cx * CHUNK_SIZE;
    const lz = z - cz * CHUNK_SIZE;
    const oldId = chunk.get(lx, y, lz);
    chunk.set(lx, y, lz, id);
    if (record) this.mods.set(x + ',' + y + ',' + z, id);
    // Keep the global block index in sync so lighting BFS sees the change.
    if (this.blockIndex && this._inLightBounds(x, y, z)) {
      this.blockIndex[this._lidx(x, y, z)] = id;
    }
    this.markDirtyAround(cx, cz);
    if (this._lightOn) this.refreshLight(x, y, z);
    // Physics hook (falling sand / flowing water). Set by main.js.
    if (this._onBlockChanged && oldId !== id) {
      this._onBlockChanged(x, y, z, oldId, id);
    }
  }

  // Re-apply a saved diff on a freshly generated world.
  // mods: iterable of ["x,y,z", blockId] pairs.
  // Lighting refreshes are suspended during the batch, then one global
  // recompute runs at the end (much cheaper than N local refreshes).
  applyMods(mods) {
    const wasOn = this._lightOn;
    this._lightOn = false;
    for (const [k, id] of mods) {
      const [x, y, z] = k.split(',').map(Number);
      this.setBlock(x, y, z, id); // no re-recording: already part of the save
    }
    this._lightOn = wasOn;
    if (wasOn) this.computeAllLight();
  }

  markDirtyAround(cx, cz) {
    // Mark this chunk and any bordering chunk dirty (faces may change).
    const coords = [[cx, cz], [cx + 1, cz], [cx - 1, cz], [cx, cz + 1], [cx, cz - 1]];
    for (const [x, z] of coords) {
      const c = this.chunks.get(this.key(x, z));
      if (c) c.dirty = true;
    }
  }

  // ---------------------------------------------------------------------------
  // Lighting
  // ---------------------------------------------------------------------------
  // Two light channels stored in flat global arrays: skylight (from the sun,
  // computed as vertical columns + flood spread) and block light (torches).
  // The mesher samples max(sky, block) per face. Day/night dimming is handled
  // separately by the scene lights, so baked light is a static "shelter" factor.

  // Flat index for a world position within the light arrays.
  _lidx(x, y, z) {
    return ((y * this._lwz) + (z - this._lminZ)) * this._lwx + (x - this._lminX);
  }

  _inLightBounds(x, y, z) {
    return x >= this._lminX && x < this._lminX + this._lwx &&
           z >= this._lminZ && z < this._lminZ + this._lwz &&
           y >= 0 && y < WORLD_HEIGHT;
  }

  // Allocate the global light/block arrays once, sized to the generated world,
  // and fill blockIndex from the chunk data.
  _buildGlobalIndices() {
    if (this.blockIndex) return;
    let minCX = Infinity, maxCX = -Infinity, minCZ = Infinity, maxCZ = -Infinity;
    for (const c of this.chunks.values()) {
      if (c.cx < minCX) minCX = c.cx;
      if (c.cx > maxCX) maxCX = c.cx;
      if (c.cz < minCZ) minCZ = c.cz;
      if (c.cz > maxCZ) maxCZ = c.cz;
    }
    if (!Number.isFinite(minCX)) return; // no chunks yet
    this._lminX = minCX * CHUNK_SIZE;
    this._lminZ = minCZ * CHUNK_SIZE;
    this._lwx = (maxCX - minCX + 1) * CHUNK_SIZE;
    this._lwz = (maxCZ - minCZ + 1) * CHUNK_SIZE;
    const n = this._lwx * this._lwz * WORLD_HEIGHT;
    this.blockIndex = new Uint8Array(n);
    this.lightSky = new Uint8Array(n);
    this.lightBlock = new Uint8Array(n);
    for (const c of this.chunks.values()) {
      for (let lz = 0; lz < CHUNK_SIZE; lz++) {
        for (let lx = 0; lx < CHUNK_SIZE; lx++) {
          const x = c.cx * CHUNK_SIZE + lx;
          const z = c.cz * CHUNK_SIZE + lz;
          for (let y = 0; y < WORLD_HEIGHT; y++) {
            this.blockIndex[this._lidx(x, y, z)] = c.data[c.index(lx, y, lz)];
          }
        }
      }
    }
  }

  getSkyLight(x, y, z) {
    if (!this.lightSky || !this._inLightBounds(x, y, z)) return 0;
    return this.lightSky[this._lidx(x, y, z)];
  }

  getBlockLight(x, y, z) {
    if (!this.lightBlock || !this._inLightBounds(x, y, z)) return 0;
    return this.lightBlock[this._lidx(x, y, z)];
  }

  getLight(x, y, z) {
    return Math.max(this.getSkyLight(x, y, z), this.getBlockLight(x, y, z));
  }

  // Turn lighting on and compute it for the whole world. Called once after
  // terrain generation + decoration + any saved/server edits are applied.
  enableLighting() {
    this._buildGlobalIndices();
    this._lightOn = true;
    this.computeAllLight();
  }

  // Flood-spread one light channel. `queue` is a flat [x,y,z, x,y,z, ...] list
  // of seeds. `region` (optional) restricts writes to a box (used for local
  // refreshes); reads are unrestricted so light can bleed in from outside.
  _spreadLight(queue, lightArr, region) {
    let head = 0;
    while (head < queue.length) {
      const x = queue[head], y = queue[head + 1], z = queue[head + 2];
      head += 3;
      const L = lightArr[this._lidx(x, y, z)];
      if (L <= 1) continue;
      for (let d = 0; d < 6; d++) {
        const nx = x + NEIGHBOR_OFFSETS[d][0];
        const ny = y + NEIGHBOR_OFFSETS[d][1];
        const nz = z + NEIGHBOR_OFFSETS[d][2];
        if (ny < 0 || ny >= WORLD_HEIGHT) continue;
        if (!this._inLightBounds(nx, ny, nz)) continue;
        const nid = this.blockIndex[this._lidx(nx, ny, nz)];
        const att = lightAttenuation(nid);
        if (att < 0) continue; // opaque blocks stop light
        const nl = L - att;
        if (nl <= 0) continue;
        if (region && (nx < region.minX || nx > region.maxX || nz < region.minZ || nz > region.maxZ)) continue;
        const nli = this._lidx(nx, ny, nz);
        if (lightArr[nli] < nl) {
          lightArr[nli] = nl;
          queue.push(nx, ny, nz);
        }
      }
    }
  }

  // Full-world recompute of both light channels.
  computeAllLight() {
    this._buildGlobalIndices();
    if (!this.lightSky) return;
    this.lightSky.fill(0);
    this.lightBlock.fill(0);
    const skyQ = [], blockQ = [];
    // 1. Skylight: scan each column from the top until an opaque block.
    for (const c of this.chunks.values()) {
      for (let lz = 0; lz < CHUNK_SIZE; lz++) {
        for (let lx = 0; lx < CHUNK_SIZE; lx++) {
          const x = c.cx * CHUNK_SIZE + lx;
          const z = c.cz * CHUNK_SIZE + lz;
          let level = SKY_MAX;
          for (let y = WORLD_HEIGHT - 1; y >= 0; y--) {
            const id = c.data[c.index(lx, y, lz)];
            const att = columnAttenuation(id);
            if (att < 0) break;
            level -= att;
            if (level <= 0) break;
            const li = this._lidx(x, y, z);
            if (this.lightSky[li] < level) {
              this.lightSky[li] = level;
              skyQ.push(x, y, z);
            }
          }
        }
      }
    }
    // 2. Block light: seed every emissive block (torches).
    for (const c of this.chunks.values()) {
      for (let lz = 0; lz < CHUNK_SIZE; lz++) {
        for (let lx = 0; lx < CHUNK_SIZE; lx++) {
          const x = c.cx * CHUNK_SIZE + lx;
          const z = c.cz * CHUNK_SIZE + lz;
          for (let y = 0; y < WORLD_HEIGHT; y++) {
            const em = getLightEmission(c.data[c.index(lx, y, lz)]);
            if (em > 0) {
              const li = this._lidx(x, y, z);
              if (this.lightBlock[li] < em) {
                this.lightBlock[li] = em;
                blockQ.push(x, y, z);
              }
            }
          }
        }
      }
    }
    this._spreadLight(skyQ, this.lightSky, null);
    this._spreadLight(blockQ, this.lightBlock, null);
  }

  // Local recompute around a single edited block: refreshes a 3x3-chunk box
  // (torches reach ~14 blocks, well inside the 24-block half-width). Light
  // bleeds in across the box edges from the surrounding (still-correct) light.
  refreshLight(x, y, z) {
    if (!this.lightSky) return;
    const ecx = Math.floor(x / CHUNK_SIZE), ecz = Math.floor(z / CHUNK_SIZE);
    const minX = (ecx - 1) * CHUNK_SIZE, minZ = (ecz - 1) * CHUNK_SIZE;
    const maxX = minX + 3 * CHUNK_SIZE - 1, maxZ = minZ + 3 * CHUNK_SIZE - 1;
    const region = { minX, maxX, minZ, maxZ };
    // 1. Clear the box.
    for (let yy = 0; yy < WORLD_HEIGHT; yy++) {
      for (let zz = minZ; zz <= maxZ; zz++) {
        for (let xx = minX; xx <= maxX; xx++) {
          if (!this._inLightBounds(xx, yy, zz)) continue;
          const li = this._lidx(xx, yy, zz);
          this.lightSky[li] = 0;
          this.lightBlock[li] = 0;
        }
      }
    }
    const skyQ = [], blockQ = [];
    // 2. Re-seed skylight columns inside the box.
    for (let zz = minZ; zz <= maxZ; zz++) {
      for (let xx = minX; xx <= maxX; xx++) {
        if (!this._inLightBounds(xx, 0, zz)) continue;
        let level = SKY_MAX;
        for (let y = WORLD_HEIGHT - 1; y >= 0; y--) {
          const li = this._lidx(xx, y, zz);
          const id = this.blockIndex[li];
          const att = columnAttenuation(id);
          if (att < 0) break;
          level -= att;
          if (level <= 0) break;
          if (this.lightSky[li] < level) { this.lightSky[li] = level; skyQ.push(xx, y, zz); }
        }
      }
    }
    // 3. Re-seed emissive blocks inside the box.
    for (let yy = 0; yy < WORLD_HEIGHT; yy++) {
      for (let zz = minZ; zz <= maxZ; zz++) {
        for (let xx = minX; xx <= maxX; xx++) {
          if (!this._inLightBounds(xx, yy, zz)) continue;
          const li = this._lidx(xx, yy, zz);
          const em = getLightEmission(this.blockIndex[li]);
          if (em > 0 && this.lightBlock[li] < em) {
            this.lightBlock[li] = em;
            blockQ.push(xx, yy, zz);
          }
        }
      }
    }
    // 4. Edge bleed: seed the box border from light just outside it.
    this._seedLightEdges(region, skyQ, blockQ);
    // 5. Spread (writes confined to the box).
    this._spreadLight(skyQ, this.lightSky, region);
    this._spreadLight(blockQ, this.lightBlock, region);
  }

  // Seed light from outside the refresh box into its border blocks.
  _seedLightEdges(region, skyQ, blockQ) {
    const { minX, maxX, minZ, maxZ } = region;
    const seedFrom = (bx, by, bz) => {
      if (!this._inLightBounds(bx, by, bz)) return;
      const bli = this._lidx(bx, by, bz);
      for (let d = 0; d < 6; d++) {
        const nx = bx + NEIGHBOR_OFFSETS[d][0];
        const ny = by + NEIGHBOR_OFFSETS[d][1];
        const nz = bz + NEIGHBOR_OFFSETS[d][2];
        // Only consider neighbours outside the box (inside is handled by spread).
        const outside = nx < minX || nx > maxX || nz < minZ || nz > maxZ;
        if (!outside || !this._inLightBounds(nx, ny, nz)) continue;
        const nli = this._lidx(nx, ny, nz);
        const outSky = this.lightSky[nli];
        if (outSky > 1 && outSky - 1 > this.lightSky[bli]) {
          this.lightSky[bli] = outSky - 1;
          skyQ.push(bx, by, bz);
        }
        const outBlk = this.lightBlock[nli];
        if (outBlk > 1 && outBlk - 1 > this.lightBlock[bli]) {
          this.lightBlock[bli] = outBlk - 1;
          blockQ.push(bx, by, bz);
        }
      }
    };
    for (let yy = 0; yy < WORLD_HEIGHT; yy++) {
      for (let t = minX; t <= maxX; t++) { seedFrom(t, yy, minZ); seedFrom(t, yy, maxZ); }
      for (let t = minZ; t <= maxZ; t++) { seedFrom(minX, yy, t); seedFrom(maxX, yy, t); }
    }
  }

  generateChunk(chunk) {
    const seed = this.seed;
    for (let lx = 0; lx < CHUNK_SIZE; lx++) {
      for (let lz = 0; lz < CHUNK_SIZE; lz++) {
        const x = chunk.cx * CHUNK_SIZE + lx;
        const z = chunk.cz * CHUNK_SIZE + lz;
        const h = terrainHeight(x, z, seed);
        const desert = biomeAt(x, z, seed) === BIOME_DESERT;
        for (let y = 0; y < WORLD_HEIGHT; y++) {
          let id = AIR;
          if (y === 0) {
            id = BEDROCK; // unbreakable world floor
          } else if (y <= h) {
            if (y === h) {
              id = (h < WATER_LEVEL || desert) ? SAND : GRASS;
            } else if (y > h - 4) {
              id = desert ? SAND : DIRT; // deserts are sand all the way down
            } else {
              id = STONE;
            }
            if (id !== AIR) {
              // Caves carve pockets well below the surface (crust stays intact).
              if (y >= 2 && y <= h - 4 && caveAt(x, y, z, seed)) {
                id = AIR;
              } else if (id === STONE) {
                id = oreAt(x, y, z, seed); // ore veins replace stone
              }
            }
          } else if (y <= WATER_LEVEL) {
            id = WATER;
          }
          if (id !== AIR) chunk.set(lx, y, lz, id);
        }
        // Surface plants (tall grass / flowers) on grass above water level.
        // Deserts are bare.
        if (!desert && h >= WATER_LEVEL && h + 1 < WORLD_HEIGHT) {
          const plant = plantAt(x, z, seed);
          if (plant !== AIR) chunk.set(lx, h + 1, lz, plant);
        }
      }
    }
  }

  // Stamp one tree if the spot is valid (grass surface, room overhead).
  stampTree(x, z, height) {
    const h = terrainHeight(x, z, this.seed);
    if (h < WATER_LEVEL) return; // no trees on beaches / underwater
    if (this.getBlock(x, h, z) !== GRASS) return;
    const top = h + height; // y of the highest trunk block
    if (top + 1 >= WORLD_HEIGHT) return;

    // Trunk
    for (let y = h + 1; y <= top; y++) {
      this.setBlock(x, y, z, WOOD);
    }
    // Canopy: two 5x5 layers (corners trimmed) + two 3x3 layers
    for (let dy = -2; dy <= 1; dy++) {
      const y = top + dy;
      const r = dy <= -1 ? 2 : 1;
      for (let dx = -r; dx <= r; dx++) {
        for (let dz = -r; dz <= r; dz++) {
          if (dy >= 0 && Math.abs(dx) === r && Math.abs(dz) === r) continue; // trim top corners
          if (dx === 0 && dz === 0 && dy <= 0) continue; // keep the trunk
          const bx = x + dx, bz = z + dz;
          if (this.getBlock(bx, y, bz) === AIR) {
            this.setBlock(bx, y, bz, LEAVES);
          }
        }
      }
    }
  }

  // Generate a square of chunks around the origin.
  generateArea(radiusChunks) {
    for (let cx = -radiusChunks; cx <= radiusChunks; cx++) {
      for (let cz = -radiusChunks; cz <= radiusChunks; cz++) {
        this.getChunk(cx, cz);
      }
    }
  }

  // Second pass: stamp trees. Runs after generateArea so all chunks exist.
  // Trees whose canopy would spill outside the generated area are skipped.
  decorateArea(radiusChunks) {
    const R = radiusChunks * CHUNK_SIZE;
    const cells = radiusChunks * (CHUNK_SIZE / 4); // 4x4-block cells per axis
    for (let cx4 = -cells; cx4 < cells; cx4++) {
      for (let cz4 = -cells; cz4 < cells; cz4++) {
        const tree = treeInCell(cx4, cz4, this.seed);
        if (!tree) continue;
        const { x, z, height } = tree;
        if (x - 2 < -R || x + 2 >= R || z - 2 < -R || z + 2 >= R) continue;
        this.stampTree(x, z, height);
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Meshing (face culling + baked per-face shading via vertex colors + atlas UVs)
// ---------------------------------------------------------------------------
// Each face: outward direction, 4 corners (CCW from outside), shade multiplier,
// and per-corner UVs in tile space (u right, v down — v=0 is the tile top).
const FACES = [
  { dir: [ 1, 0, 0], corners: [[1,0,0],[1,1,0],[1,1,1],[1,0,1]], shade: 0.80, uvs: [[0,1],[0,0],[1,0],[1,1]] }, // +X
  { dir: [-1, 0, 0], corners: [[0,0,0],[0,0,1],[0,1,1],[0,1,0]], shade: 0.80, uvs: [[0,1],[1,1],[1,0],[0,0]] }, // -X
  { dir: [ 0, 1, 0], corners: [[0,1,0],[0,1,1],[1,1,1],[1,1,0]], shade: 1.00, uvs: [[0,0],[0,1],[1,1],[1,0]] }, // +Y (top)
  { dir: [ 0,-1, 0], corners: [[0,0,0],[1,0,0],[1,0,1],[0,0,1]], shade: 0.50, uvs: [[0,0],[1,0],[1,1],[0,1]] }, // -Y (bottom)
  { dir: [ 0, 0, 1], corners: [[0,0,1],[1,0,1],[1,1,1],[0,1,1]], shade: 0.70, uvs: [[0,1],[1,1],[1,0],[0,0]] }, // +Z
  { dir: [ 0, 0,-1], corners: [[0,0,0],[0,1,0],[1,1,0],[1,0,0]], shade: 0.70, uvs: [[0,1],[0,0],[1,0],[1,1]] }, // -Z
];

// UVs for the crossed plant quads (bottom-left, bottom-right, top-right, top-left).
const PLANT_UVS = [[0, 1], [1, 1], [1, 0], [0, 0]];

// ---------------------------------------------------------------------------
// Ambient occlusion (Minecraft-style vertex AO)
// ---------------------------------------------------------------------------
// Each face corner checks the 3 blocks that touch it on the outside of the
// face: two edge neighbors + one diagonal corner. Two solid edge neighbors
// mean the corner is fully occluded; otherwise darkness scales with the
// number of solid neighbors.
const AO_LEVELS = [0.55, 0.72, 0.86, 1.0]; // level 0 (darkest) .. 3 (bright)

// Lighting: convert sky/block light levels (0..15) into per-channel RGB
// multipliers. Skylight is neutral; torch (block) light gets a warm tint.
// LIGHT_FLOOR keeps unlit areas from going pitch black.
const LIGHT_FLOOR = 0.07;
function lightFactor(sky, blk) {
  const sf = LIGHT_FLOOR + (1 - LIGHT_FLOOR) * (sky / SKY_MAX);
  const bf = LIGHT_FLOOR + (1 - LIGHT_FLOOR) * (blk / SKY_MAX);
  return [Math.max(sf, bf), Math.max(sf, bf * 0.93), Math.max(sf, bf * 0.84)];
}

function vertexAO(world, wx, wy, wz, face, corner) {
  const [nx, ny, nz] = face.dir;
  // The two axes that lie in the face plane.
  const tangents = [];
  for (let a = 0; a < 3; a++) if (face.dir[a] === 0) tangents.push(a);
  const [t1, t2] = tangents;
  const o1 = corner[t1] * 2 - 1; // -1 or +1 along tangent 1
  const o2 = corner[t2] * 2 - 1; // -1 or +1 along tangent 2

  const bx = wx + nx, by = wy + ny, bz = wz + nz;
  const p1 = [bx, by, bz]; p1[t1] += o1;
  const p2 = [bx, by, bz]; p2[t2] += o2;
  const p3 = [bx, by, bz]; p3[t1] += o1; p3[t2] += o2;

  const s1 = isSolid(world.getBlock(p1[0], p1[1], p1[2])) ? 1 : 0;
  const s2 = isSolid(world.getBlock(p2[0], p2[1], p2[2])) ? 1 : 0;
  const sc = isSolid(world.getBlock(p3[0], p3[1], p3[2])) ? 1 : 0;
  const level = s1 && s2 ? 0 : 3 - (s1 + s2 + sc);
  return AO_LEVELS[level];
}

// Which atlas tile a block face uses.
function tileForFace(block, faceIdx) {
  const t = block.tiles;
  if (typeof t === 'number') return t;
  if (faceIdx === 2) return t.top; // +Y
  if (faceIdx === 3) return t.bottom !== undefined ? t.bottom : t.side; // -Y
  return t.side;
}

// Map a tile-space UV (0..1) into atlas space.
function atlasUV(tile, u, v) {
  return [(tile % ATLAS_COLS + u) / ATLAS_COLS, (Math.floor(tile / ATLAS_COLS) + v) / ATLAS_ROWS];
}

function shouldRenderFace(blockId, neighborId) {
  if (neighborId === AIR) return true;
  const neighbor = getBlock(neighborId);
  if (isTransparent(neighborId)) {
    return neighborId !== blockId; // skip shared faces between same transparent blocks
  }
  return false;
}

// Crossed quads for plant blocks (tall grass / flowers). Rendered double-sided.
const PLANT_T = 0.15; // inset so the X doesn't touch cell edges
const PLANT_QUADS = [
  { corners: [[PLANT_T, 0, PLANT_T], [1 - PLANT_T, 0, 1 - PLANT_T], [1 - PLANT_T, 1, 1 - PLANT_T], [PLANT_T, 1, PLANT_T]] },
  { corners: [[1 - PLANT_T, 0, PLANT_T], [PLANT_T, 0, 1 - PLANT_T], [PLANT_T, 1, 1 - PLANT_T], [1 - PLANT_T, 1, PLANT_T]] },
];

/**
 * Build all geometry for a chunk.
 * Returns { opaque, plants, water } — each a BufferGeometry or null.
 */
export function buildChunkGeometry(world, chunk) {
  const opaque = { positions: [], normals: [], colors: [], uvs: [], indices: [] };
  const plants = { positions: [], normals: [], colors: [], uvs: [], indices: [] };
  const water = { positions: [], normals: [], colors: [], uvs: [], indices: [] };

  function emit(target, corners, nx, ny, nz, colArr, uvArr) {
    const base = target.positions.length / 3;
    for (let i = 0; i < 4; i++) {
      target.positions.push(corners[i][0], corners[i][1], corners[i][2]);
      target.normals.push(nx, ny, nz);
      target.colors.push(colArr[i * 3], colArr[i * 3 + 1], colArr[i * 3 + 2]);
      target.uvs.push(uvArr[i][0], uvArr[i][1]);
    }
    target.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  for (let y = 0; y < WORLD_HEIGHT; y++) {
    for (let lz = 0; lz < CHUNK_SIZE; lz++) {
      for (let lx = 0; lx < CHUNK_SIZE; lx++) {
        const id = chunk.data[chunk.index(lx, y, lz)];
        if (id === AIR) continue;
        const block = getBlock(id);
        const wx = chunk.cx * CHUNK_SIZE + lx;
        const wz = chunk.cz * CHUNK_SIZE + lz;

        if (block.plant) {
          // Plants: two crossed quads using an alpha-cutout tile. Vertex color
          // is white × light at the plant's position — the texture provides
          // stem/petal colors. Torches glow warm because they emit block light.
          const tile = block.tiles;
          const uvs = PLANT_UVS.map(([u, v]) => atlasUV(tile, u, v));
          const [lr, lg, lb] = lightFactor(world.getSkyLight(wx, y, wz), world.getBlockLight(wx, y, wz));
          const pc = [0.9 * lr, 0.9 * lg, 0.9 * lb];
          const pcols = [...pc, ...pc, ...pc, ...pc];
          for (const quad of PLANT_QUADS) {
            const worldCorners = quad.corners.map(c => [wx + c[0], y + c[1], wz + c[2]]);
            emit(plants, worldCorners, 0, 1, 0, pcols, uvs);
          }
          continue;
        }

        if (id === WATER) {
          // Water: only faces touching air (separate transparent pass).
          for (let fi = 0; fi < FACES.length; fi++) {
            const face = FACES[fi];
            const [dx, dy, dz] = face.dir;
            const neighbor = world.getBlock(wx + dx, y + dy, wz + dz);
            if (neighbor !== AIR) continue;
            const corners = face.corners.map(c => [wx + c[0], y + c[1], wz + c[2]]);
            const s = face.shade;
            const [lr, lg, lb] = lightFactor(
              world.getSkyLight(wx + dx, y + dy, wz + dz),
              world.getBlockLight(wx + dx, y + dy, wz + dz));
            const uvs = face.uvs.map(([u, v]) => atlasUV(tileForFace(block, fi), u, v));
            emit(water, corners, dx, dy, dz, [s*lr, s*lg, s*lb, s*lr, s*lg, s*lb, s*lr, s*lg, s*lb, s*lr, s*lg, s*lb], uvs);
          }
          continue;
        }

        // Opaque blocks: standard face culling. Vertex color is the baked
        // face shade × ambient occlusion × light — the atlas texture provides color.
        for (let fi = 0; fi < FACES.length; fi++) {
          const face = FACES[fi];
          const [dx, dy, dz] = face.dir;
          const neighbor = world.getBlock(wx + dx, y + dy, wz + dz);
          if (!shouldRenderFace(id, neighbor)) continue;
          const corners = face.corners.map(c => [wx + c[0], y + c[1], wz + c[2]]);
          const uvs = face.uvs.map(([u, v]) => atlasUV(tileForFace(block, fi), u, v));
          const [lr, lg, lb] = lightFactor(
            world.getSkyLight(wx + dx, y + dy, wz + dz),
            world.getBlockLight(wx + dx, y + dy, wz + dz));
          const cols = [];
          for (let i = 0; i < 4; i++) {
            const s = face.shade * vertexAO(world, wx, y, wz, face, face.corners[i]);
            cols.push(s * lr, s * lg, s * lb);
          }
          emit(opaque, corners, dx, dy, dz, cols, uvs);
        }
      }
    }
  }

  function finalize(t) {
    if (t.positions.length === 0) return null;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(t.positions, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(t.normals, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(t.colors, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(t.uvs, 2));
    geometry.setIndex(t.indices);
    return geometry;
  }

  return { opaque: finalize(opaque), plants: finalize(plants), water: finalize(water) };
}