import * as THREE from 'three';
import { AIR, GRASS, DIRT, STONE, SAND, WATER, WOOD, LEAVES, TALL_GRASS, FLOWER_RED, FLOWER_YELLOW, TORCH, BEDROCK, COAL_ORE, IRON_ORE, GOLD_ORE, RUNE_STONE, getBlock, isTransparent, isSolid, getLightEmission } from './blocks.js';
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
const GATE_SALT = 6060;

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
// The Ruined Gate (Piece M5a) — the final-boss site.
//
// A deterministic structure location: one fixed angle from the seed, spiralling
// outward until dry, non-desert land is found 88-152 blocks from spawn. The
// spot is snapped INSIDE a chunk (offset 3..12) so the whole 7x7 footprint
// lives in one chunk and can be stamped in a single decorateChunk pass.
//
// The gate is generation-only decoration (like trees): it is NOT recorded in
// world.mods, regenerates identically from the seed, and player edits on top
// of it still win (mods replay after decoration). WORLD_GEN does not need a
// bump — the terrain itself is unchanged.
// ---------------------------------------------------------------------------
export function gateSite(seed) {
  const ang = hash2(3, 7, seed + GATE_SALT) * Math.PI * 2;
  for (let d = 88; d <= 152; d += 4) {
    const rx = Math.round(Math.cos(ang) * d);
    const rz = Math.round(Math.sin(ang) * d);
    const ccx = Math.floor(rx / CHUNK_SIZE), ccz = Math.floor(rz / CHUNK_SIZE);
    // Deterministic in-chunk offset keeping the ±3 footprint inside the chunk.
    const ox = 3 + Math.floor(hash2(ccx * 13 + 5, ccz * 17 + 3, seed + GATE_SALT + 1) * 10);
    const oz = 3 + Math.floor(hash2(ccx * 19 + 7, ccz * 23 + 11, seed + GATE_SALT + 2) * 10);
    const x = ccx * CHUNK_SIZE + ox;
    const z = ccz * CHUNK_SIZE + oz;
    const h = terrainHeight(x, z, seed);
    // Dry land above the water table, and not desert (avoids sand-physics
    // interactions with the platform clearing).
    if (h >= WATER_LEVEL + 1 && biomeAt(x, z, seed) !== BIOME_DESERT) {
      return { x, z, baseY: h };
    }
  }
  // Fallback (effectively unreachable): fixed spot, forced above water.
  const fx = 96, fz = 96;
  return { x: fx, z: fz, baseY: Math.max(terrainHeight(fx, fz, seed), WATER_LEVEL + 1) };
}

// ---------------------------------------------------------------------------
// Chunk
// ---------------------------------------------------------------------------
export class Chunk {
  constructor(cx, cz) {
    this.cx = cx;
    this.cz = cz;
    this.data = new Uint8Array(CHUNK_SIZE * CHUNK_SIZE * WORLD_HEIGHT);
    // Per-chunk light channels (0..15). Streaming-friendly: light lives and
    // dies with the chunk, and BFS spreads across chunk borders on demand.
    this.lightSky = new Uint8Array(CHUNK_SIZE * CHUNK_SIZE * WORLD_HEIGHT);
    this.lightBlock = new Uint8Array(CHUNK_SIZE * CHUNK_SIZE * WORLD_HEIGHT);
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
    // Lighting lives per-chunk (chunk.lightSky / chunk.lightBlock). _lightOn
    // gates dynamic refreshes so world generation doesn't trigger them.
    this._lightOn = false;
    // Chunk streaming: chunks within streamRadius of the player are kept
    // generated; chunks beyond disposeRadius are unloaded. 0 disables
    // streaming (finite world, generated once via generateArea).
    this.streamRadius = 0;
    this.disposeRadius = 0;
    // Hooks set by main.js: _onBlockChanged (physics), _onChunkReady (register
    // terrain water), _onChunkDisposed (dispose meshes + forget water state).
    this._onBlockChanged = null;
    this._onChunkReady = null;
    this._onChunkDisposed = null;
    // J2: Track torch positions for dynamic point lights. Key = "x,y,z".
    this.torchPositions = new Set();
  }

  key(cx, cz) {
    return cx + ',' + cz;
  }

  // Chunk containing a world position, or null if not generated.
  _chunkAt(x, z) {
    return this.chunks.get(this.key(Math.floor(x / CHUNK_SIZE), Math.floor(z / CHUNK_SIZE)));
  }

  // Full generation pipeline for one chunk: terrain -> trees -> saved edits.
  // Idempotent: returns the existing chunk if it's already generated.
  ensureChunk(cx, cz) {
    const k = this.key(cx, cz);
    let chunk = this.chunks.get(k);
    if (chunk) return chunk;
    chunk = new Chunk(cx, cz);
    this.generateChunk(chunk);
    this.chunks.set(k, chunk);
    this.decorateChunk(chunk);      // trees (trunks in this chunk + canopy fills)
    this.applyModsToChunk(chunk);   // replay saved edits that fall in this chunk
    this.markDirtyAround(cx, cz);   // neighbours assumed air here — re-mesh them
    if (this._onChunkReady) this._onChunkReady(chunk);
    return chunk;
  }

  getChunk(cx, cz) {
    return this.ensureChunk(cx, cz);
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
    // J2: Track torch positions for dynamic point lights.
    const key = x + ',' + y + ',' + z;
    if (id === TORCH && oldId !== TORCH) this.torchPositions.add(key);
    else if (id !== TORCH && oldId === TORCH) this.torchPositions.delete(key);
    this.markDirtyAround(cx, cz);
    if (this._lightOn) this.refreshLight(x, y, z);
    // Physics hook (falling sand / flowing water). Set by main.js.
    if (this._onBlockChanged && oldId !== id) {
      this._onBlockChanged(x, y, z, oldId, id);
    }
  }

  // Re-apply a saved diff on a freshly generated world.
  // mods: iterable of ["x,y,z", blockId] pairs.
  // Every replayed edit is RE-RECORDED into this.mods: the save file is
  // rewritten from world.mods on every autosave, so without this the edits
  // from previous sessions would be wiped by the first save after a reload.
  // Lighting refreshes are suspended during the batch, then one global
  // recompute runs at the end (much cheaper than N local refreshes).
  applyMods(mods) {
    const wasOn = this._lightOn;
    this._lightOn = false;
    for (const [k, id] of mods) {
      const [x, y, z] = k.split(',').map(Number);
      this.setBlock(x, y, z, id, true);
    }
    this._lightOn = wasOn;
    if (wasOn) this.computeAllLight();
  }

  // Replay the saved edits that fall inside one chunk (used when a chunk is
  // generated on the fly by the streaming system).
  applyModsToChunk(chunk) {
    if (this.mods.size === 0) return;
    const minX = chunk.cx * CHUNK_SIZE, minZ = chunk.cz * CHUNK_SIZE;
    for (const [k, id] of this.mods) {
      const [x, y, z] = k.split(',').map(Number);
      if (x >= minX && x < minX + CHUNK_SIZE && z >= minZ && z < minZ + CHUNK_SIZE) {
        this.setBlock(x, y, z, id); // already recorded — don't re-record
      }
    }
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
  // Two light channels stored per-chunk (chunk.lightSky / chunk.lightBlock):
  // skylight (from the sun, computed as vertical columns + flood spread) and
  // block light (torches). The mesher samples max(sky, block) per face.
  // Day/night dimming is handled separately by the scene lights, so baked
  // light is a static "shelter" factor.
  //
  // Because light lives on the chunks, it follows chunk streaming: a freshly
  // generated chunk seeds its own columns, bleeds light in from existing
  // neighbours and flood-spreads; unloading a chunk drops its light with it.

  // Clear one chunk's light arrays and re-seed it from its own data:
  // vertical skylight columns + emissive blocks. Seeds are pushed as flat
  // [x,y,z, ...] entries onto the caller's queues.
  _seedChunkLight(chunk, skyQ, blockQ) {
    chunk.lightSky.fill(0);
    chunk.lightBlock.fill(0);
    const baseX = chunk.cx * CHUNK_SIZE, baseZ = chunk.cz * CHUNK_SIZE;
    for (let lz = 0; lz < CHUNK_SIZE; lz++) {
      for (let lx = 0; lx < CHUNK_SIZE; lx++) {
        const x = baseX + lx, z = baseZ + lz;
        // 1. Skylight: scan the column from the top until an opaque block.
        let level = SKY_MAX;
        for (let y = WORLD_HEIGHT - 1; y >= 0; y--) {
          const li = chunk.index(lx, y, lz);
          const att = columnAttenuation(chunk.data[li]);
          if (att < 0) break;
          level -= att;
          if (level <= 0) break;
          if (chunk.lightSky[li] < level) {
            chunk.lightSky[li] = level;
            skyQ.push(x, y, z);
          }
        }
        // 2. Block light: seed every emissive block (torches).
        for (let y = 0; y < WORLD_HEIGHT; y++) {
          const li = chunk.index(lx, y, lz);
          const em = getLightEmission(chunk.data[li]);
          if (em > 0 && chunk.lightBlock[li] < em) {
            chunk.lightBlock[li] = em;
            blockQ.push(x, y, z);
          }
        }
      }
    }
  }

  // Bleed light in from neighbouring chunks across one chunk's borders:
  // every border cell adjacent to an existing neighbour is seeded with
  // (neighbour light - 1). Used when a chunk is generated next to existing
  // ones so its edges match the surrounding light immediately.
  _seedLightFromNeighbours(chunk, skyQ, blockQ) {
    const minX = chunk.cx * CHUNK_SIZE, minZ = chunk.cz * CHUNK_SIZE;
    const seedFrom = (bx, by, bz) => {
      if (by < 0 || by >= WORLD_HEIGHT) return;
      const cli = chunk.index(bx - minX, by, bz - minZ);
      for (let d = 0; d < 6; d++) {
        const nx = bx + NEIGHBOR_OFFSETS[d][0];
        const ny = by + NEIGHBOR_OFFSETS[d][1];
        const nz = bz + NEIGHBOR_OFFSETS[d][2];
        if (ny < 0 || ny >= WORLD_HEIGHT) continue;
        const ncx = Math.floor(nx / CHUNK_SIZE), ncz = Math.floor(nz / CHUNK_SIZE);
        if (ncx === chunk.cx && ncz === chunk.cz) continue; // inside — spread handles it
        const nc = this.chunks.get(this.key(ncx, ncz));
        if (!nc) continue;
        const nli = nc.index(nx - ncx * CHUNK_SIZE, ny, nz - ncz * CHUNK_SIZE);
        const outSky = nc.lightSky[nli];
        if (outSky > 1 && outSky - 1 > chunk.lightSky[cli]) {
          chunk.lightSky[cli] = outSky - 1;
          skyQ.push(bx, by, bz);
        }
        const outBlk = nc.lightBlock[nli];
        if (outBlk > 1 && outBlk - 1 > chunk.lightBlock[cli]) {
          chunk.lightBlock[cli] = outBlk - 1;
          blockQ.push(bx, by, bz);
        }
      }
    };
    for (let yy = 0; yy < WORLD_HEIGHT; yy++) {
      for (let t = 0; t < CHUNK_SIZE; t++) {
        seedFrom(minX, yy, minZ + t);
        seedFrom(minX + CHUNK_SIZE - 1, yy, minZ + t);
        seedFrom(minX + t, yy, minZ);
        seedFrom(minX + t, yy, minZ + CHUNK_SIZE - 1);
      }
    }
  }

  getSkyLight(x, y, z) {
    if (y < 0 || y >= WORLD_HEIGHT) return 0;
    const c = this._chunkAt(x, z);
    if (!c) return 0;
    return c.lightSky[c.index(x - c.cx * CHUNK_SIZE, y, z - c.cz * CHUNK_SIZE)];
  }

  getBlockLight(x, y, z) {
    if (y < 0 || y >= WORLD_HEIGHT) return 0;
    const c = this._chunkAt(x, z);
    if (!c) return 0;
    return c.lightBlock[c.index(x - c.cx * CHUNK_SIZE, y, z - c.cz * CHUNK_SIZE)];
  }

  getLight(x, y, z) {
    return Math.max(this.getSkyLight(x, y, z), this.getBlockLight(x, y, z));
  }

  // Turn lighting on and compute it for the whole world. Called once after
  // terrain generation + decoration + any saved/server edits are applied.
  enableLighting() {
    this._lightOn = true;
    this.computeAllLight();
  }

  // Flood-spread one light channel. `queue` is a flat [x,y,z, x,y,z, ...]
  // list of seeds. `channel` is 'lightSky' or 'lightBlock' (property access
  // on chunks). `box` (optional, chunk coords {minCX,maxCX,minCZ,maxCZ})
  // restricts WRITES; reads are unrestricted so light bleeds in from outside.
  // Missing neighbour chunks are impassable (skipped).
  _spreadLight(queue, channel, box) {
    let head = 0;
    while (head < queue.length) {
      const x = queue[head], y = queue[head + 1], z = queue[head + 2];
      head += 3;
      const src = this._chunkAt(x, z);
      if (!src) continue;
      const sli = src.index(x - src.cx * CHUNK_SIZE, y, z - src.cz * CHUNK_SIZE);
      const L = src[channel][sli];
      if (L <= 1) continue;
      for (let d = 0; d < 6; d++) {
        const nx = x + NEIGHBOR_OFFSETS[d][0];
        const ny = y + NEIGHBOR_OFFSETS[d][1];
        const nz = z + NEIGHBOR_OFFSETS[d][2];
        if (ny < 0 || ny >= WORLD_HEIGHT) continue;
        const ncx = Math.floor(nx / CHUNK_SIZE), ncz = Math.floor(nz / CHUNK_SIZE);
        if (box && (ncx < box.minCX || ncx > box.maxCX || ncz < box.minCZ || ncz > box.maxCZ)) continue;
        const dst = this.chunks.get(this.key(ncx, ncz));
        if (!dst) continue;
        const dli = dst.index(nx - ncx * CHUNK_SIZE, ny, nz - ncz * CHUNK_SIZE);
        const att = lightAttenuation(dst.data[dli]);
        if (att < 0) continue; // opaque blocks stop light
        const nl = L - att;
        if (nl <= 0) continue;
        if (dst[channel][dli] < nl) {
          dst[channel][dli] = nl;
          queue.push(nx, ny, nz);
        }
      }
    }
  }

  // Full-world recompute of both light channels (load + batch edits).
  // Two passes: seed every chunk from its own data, then spread everything
  // together so light crosses chunk borders.
  computeAllLight() {
    const skyQ = [], blockQ = [];
    for (const c of this.chunks.values()) {
      this._seedChunkLight(c, skyQ, blockQ);
    }
    this._spreadLight(skyQ, 'lightSky', null);
    this._spreadLight(blockQ, 'lightBlock', null);
  }

  // Local recompute around a single edited block: refreshes the 3x3-chunk
  // box around it (torches reach ~14 blocks, well inside the 24-block
  // half-width). Light bleeds in across the box edges from the surrounding
  // (still-correct) light.
  refreshLight(x, y, z) {
    const ecx = Math.floor(x / CHUNK_SIZE), ecz = Math.floor(z / CHUNK_SIZE);
    const box = { minCX: ecx - 1, maxCX: ecx + 1, minCZ: ecz - 1, maxCZ: ecz + 1 };
    const chunks = [];
    for (let cx = box.minCX; cx <= box.maxCX; cx++) {
      for (let cz = box.minCZ; cz <= box.maxCZ; cz++) {
        const c = this.chunks.get(this.key(cx, cz));
        if (c) chunks.push(c);
      }
    }
    if (chunks.length === 0) return;
    const skyQ = [], blockQ = [];
    // 1+2. Clear the box and re-seed from its own data.
    for (const c of chunks) this._seedChunkLight(c, skyQ, blockQ);
    // 3. Edge bleed: seed the box border from light just outside it.
    this._seedLightFromOutside(box, skyQ, blockQ);
    // 4. Spread (writes confined to the box).
    this._spreadLight(skyQ, 'lightSky', box);
    this._spreadLight(blockQ, 'lightBlock', box);
  }

  // Seed light from outside the refresh box into its border blocks.
  // `box` is in CHUNK coordinates {minCX, maxCX, minCZ, maxCZ}.
  _seedLightFromOutside(box, skyQ, blockQ) {
    const minX = box.minCX * CHUNK_SIZE, maxX = (box.maxCX + 1) * CHUNK_SIZE - 1;
    const minZ = box.minCZ * CHUNK_SIZE, maxZ = (box.maxCZ + 1) * CHUNK_SIZE - 1;
    const seedFrom = (bx, by, bz) => {
      if (by < 0 || by >= WORLD_HEIGHT) return;
      const bc = this._chunkAt(bx, bz);
      if (!bc) return;
      const bli = bc.index(bx - bc.cx * CHUNK_SIZE, by, bz - bc.cz * CHUNK_SIZE);
      for (let d = 0; d < 6; d++) {
        const nx = bx + NEIGHBOR_OFFSETS[d][0];
        const ny = by + NEIGHBOR_OFFSETS[d][1];
        const nz = bz + NEIGHBOR_OFFSETS[d][2];
        if (ny < 0 || ny >= WORLD_HEIGHT) continue;
        const ncx = Math.floor(nx / CHUNK_SIZE), ncz = Math.floor(nz / CHUNK_SIZE);
        // Only consider neighbours outside the box (inside is handled by spread).
        if (ncx >= box.minCX && ncx <= box.maxCX && ncz >= box.minCZ && ncz <= box.maxCZ) continue;
        const nc = this.chunks.get(this.key(ncx, ncz));
        if (!nc) continue;
        const nli = nc.index(nx - ncx * CHUNK_SIZE, ny, nz - ncz * CHUNK_SIZE);
        const outSky = nc.lightSky[nli];
        if (outSky > 1 && outSky - 1 > bc.lightSky[bli]) {
          bc.lightSky[bli] = outSky - 1;
          skyQ.push(bx, by, bz);
        }
        const outBlk = nc.lightBlock[nli];
        if (outBlk > 1 && outBlk - 1 > bc.lightBlock[bli]) {
          bc.lightBlock[bli] = outBlk - 1;
          blockQ.push(bx, by, bz);
        }
      }
    };
    for (let yy = 0; yy < WORLD_HEIGHT; yy++) {
      for (let t = minX; t <= maxX; t++) { seedFrom(t, yy, minZ); seedFrom(t, yy, maxZ); }
      for (let t = minZ; t <= maxZ; t++) { seedFrom(minX, yy, t); seedFrom(maxX, yy, t); }
    }
  }

  // Light one freshly generated chunk: seed it from its own data, bleed
  // light in from existing neighbours, then spread (writes may cross
  // borders, so this also corrects the neighbours' edge cells).
  _lightChunk(chunk) {
    const skyQ = [], blockQ = [];
    this._seedChunkLight(chunk, skyQ, blockQ);
    this._seedLightFromNeighbours(chunk, skyQ, blockQ);
    this._spreadLight(skyQ, 'lightSky', null);
    this._spreadLight(blockQ, 'lightBlock', null);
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
  // opts.fillOnly: skip trunk placement (the trunk lives in another chunk
  // and was stamped there) but still validate the trunk spot — this prevents
  // floating leaves if the trunk was never stamped (e.g. it grew on sand).
  // opts.onlyChunk: restrict canopy writes to this chunk only.
  stampTree(x, z, height, opts = {}) {
    const { fillOnly = false, onlyChunk = null } = opts;
    const h = terrainHeight(x, z, this.seed);
    if (h < WATER_LEVEL) return; // no trees on beaches / underwater
    if (this.getBlock(x, h, z) !== GRASS) return;
    const top = h + height; // y of the highest trunk block
    if (top + 1 >= WORLD_HEIGHT) return;

    if (!fillOnly) {
      // Trunk
      for (let y = h + 1; y <= top; y++) {
        this.setBlock(x, y, z, WOOD);
      }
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
          if (onlyChunk) {
            const cx = Math.floor(bx / CHUNK_SIZE), cz = Math.floor(bz / CHUNK_SIZE);
            if (cx !== onlyChunk.cx || cz !== onlyChunk.cz) continue;
          }
          if (this.getBlock(bx, y, bz) === AIR) {
            this.setBlock(bx, y, bz, LEAVES);
          }
        }
      }
    }
  }

  // Stamp The Ruined Gate (Piece M5a) — the final-boss site. A 7x7 stone
  // platform with four corner pillars (two tall, two broken — "ruined"), a
  // central rune-stone summoning altar, and rune caps on the two tall pillars.
  // The site is chunk-snapped (see gateSite), so the whole structure fits this
  // chunk. Generation-only: blocks are written with record=false (not mods).
  stampGate(site) {
    const { x: cx, z: cz, baseY } = site;
    // 1. Clear the airspace above the platform (trees, leaves, plants).
    for (let dx = -3; dx <= 3; dx++) {
      for (let dz = -3; dz <= 3; dz++) {
        for (let y = baseY; y < WORLD_HEIGHT; y++) {
          this.setBlock(cx + dx, y, cz + dz, AIR);
        }
      }
    }
    // 2. Platform floor + foundation fill down to the natural terrain.
    //    Floor at baseY-1 → the walkable surface is baseY.
    for (let dx = -3; dx <= 3; dx++) {
      for (let dz = -3; dz <= 3; dz++) {
        const x = cx + dx, z = cz + dz;
        this.setBlock(x, baseY - 1, z, STONE);
        const h = terrainHeight(x, z, this.seed);
        for (let y = h + 1; y <= baseY - 2; y++) {
          this.setBlock(x, y, z, STONE); // foundation under low columns
        }
      }
    }
    // 3. Corner pillars — two tall (4, 3 blocks), two broken (2): ruined look.
    const heights = [4, 2, 3, 2];
    const corners = [[3, 3], [3, -3], [-3, 3], [-3, -3]];
    for (let i = 0; i < 4; i++) {
      const [dx, dz] = corners[i];
      for (let y = baseY; y < baseY + heights[i]; y++) {
        this.setBlock(cx + dx, y, cz + dz, STONE);
      }
    }
    // 4. Rune stones: the central summoning altar + caps on the two tall
    //    pillars (unbreakable, light 8 — the gate reads from a distance).
    this.setBlock(cx, baseY, cz, RUNE_STONE);
    this.setBlock(cx + 3, baseY + 4, cz + 3, RUNE_STONE); // cap: tall pillar
    this.setBlock(cx - 3, baseY + 3, cz + 3, RUNE_STONE); // cap: mid pillar
  }

  // Generate a square of chunks around the origin (initial world load).
  // Each chunk goes through the full ensureChunk pipeline (terrain + trees
  // + mods), so no separate decoration pass is needed.
  generateArea(radiusChunks) {
    for (let cx = -radiusChunks; cx <= radiusChunks; cx++) {
      for (let cz = -radiusChunks; cz <= radiusChunks; cz++) {
        this.ensureChunk(cx, cz);
      }
    }
  }

  // Stamp trees for one chunk (called by ensureChunk right after terrain):
  //  1. every 4x4 cell whose trunk falls inside this chunk gets a full
  //     stamp (trunk + canopy; canopy may write into existing neighbours),
  //  2. trees whose trunk is in an already-generated neighbouring chunk and
  //     whose canopy overlaps this chunk get a canopy-only fill, so borders
  //     never lose leaves no matter which chunk was generated first.
  decorateChunk(chunk) {
    const minX = chunk.cx * CHUNK_SIZE, minZ = chunk.cz * CHUNK_SIZE;
    const maxX = minX + CHUNK_SIZE - 1, maxZ = minZ + CHUNK_SIZE - 1;
    // Cells whose trunk could land inside this chunk (generous range; the
    // explicit inside-check below makes it exact).
    for (let cx4 = Math.floor((minX - 4) / 4); cx4 <= Math.floor((maxX + 4) / 4); cx4++) {
      for (let cz4 = Math.floor((minZ - 4) / 4); cz4 <= Math.floor((maxZ + 4) / 4); cz4++) {
        const tree = treeInCell(cx4, cz4, this.seed);
        if (!tree) continue;
        const { x, z, height } = tree;
        const inside = x >= minX && x <= maxX && z >= minZ && z <= maxZ;
        if (inside) {
          this.stampTree(x, z, height);
          continue;
        }
        // Canopy reach is ±2 from the trunk: does it overlap this chunk?
        if (x + 2 < minX || x - 2 > maxX || z + 2 < minZ || z - 2 > maxZ) continue;
        // Only fill if the trunk's chunk exists (it stamped the trunk already).
        if (!this._chunkAt(x, z)) continue;
        this.stampTree(x, z, height, { fillOnly: true, onlyChunk: chunk });
      }
    }
    // Piece M5a: The Ruined Gate — stamp it when (and only when) the chunk
    // containing the site is generated. The site is chunk-snapped, so the
    // whole 7x7 footprint lives inside this chunk.
    const site = gateSite(this.seed);
    if (site.x >= minX && site.x <= maxX && site.z >= minZ && site.z <= maxZ) {
      this.stampGate(site);
    }
  }

  // ---------------------------------------------------------------------------
  // Chunk streaming
  // ---------------------------------------------------------------------------
  // Called every frame with the player position. Keeps chunks within
  // streamRadius generated (nearest first, time-budgeted so a frame never
  // hitches) and unloads chunks beyond disposeRadius.
  updateStreaming(px, pz, budgetMs = 5) {
    if (this.streamRadius <= 0) return;
    const pcx = Math.floor(px / CHUNK_SIZE), pcz = Math.floor(pz / CHUNK_SIZE);
    const R = this.streamRadius;

    // Collect the missing chunks inside the radius, nearest first.
    const missing = [];
    for (let cx = pcx - R; cx <= pcx + R; cx++) {
      for (let cz = pcz - R; cz <= pcz + R; cz++) {
        if (!this.chunks.has(this.key(cx, cz))) {
          missing.push([cx, cz, (cx - pcx) * (cx - pcx) + (cz - pcz) * (cz - pcz)]);
        }
      }
    }
    missing.sort((a, b) => a[2] - b[2]);

    if (missing.length > 0) {
      const t0 = performance.now();
      const wasOn = this._lightOn;
      this._lightOn = false; // generation replays mods + stamps trees; no light refreshes mid-flight
      let generated = 0;
      for (const [cx, cz] of missing) {
        if (performance.now() - t0 >= budgetMs) break;
        this.ensureChunk(cx, cz);
        generated++;
      }
      this._lightOn = wasOn;
      // Light the new chunks now that terrain, trees and edits are in place.
      if (wasOn) {
        for (let i = 0; i < generated; i++) {
          const c = this.chunks.get(this.key(missing[i][0], missing[i][1]));
          if (c) this._lightChunk(c);
        }
      }
    }

    // Unload chunks that drifted beyond the dispose radius.
    const D = this.disposeRadius;
    if (D > 0) {
      for (const [k, c] of this.chunks) {
        if (Math.abs(c.cx - pcx) > D || Math.abs(c.cz - pcz) > D) {
          // J2: Remove torch positions in this chunk from the tracking set.
          const minX = c.cx * CHUNK_SIZE, minZ = c.cz * CHUNK_SIZE;
          for (const tk of this.torchPositions) {
            const [tx, , tz] = tk.split(',').map(Number);
            if (tx >= minX && tx < minX + CHUNK_SIZE && tz >= minZ && tz < minZ + CHUNK_SIZE) {
              this.torchPositions.delete(tk);
            }
          }
          this.chunks.delete(k);
          if (this._onChunkDisposed) this._onChunkDisposed(c);
        }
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

// ---------------------------------------------------------------------------
// Smooth lighting (J1): instead of one flat light sample per face, average
// the light around each face corner. For every corner we sample the four
// blocks that touch it on the neighbour side of the face (the neighbour
// itself, its two edge neighbours, and the diagonal). Opaque blocks are
// excluded from the average — AO already darkens corners that hug solids.
// Result: soft per-corner gradients — torchlight falls off smoothly and
// cave/overhang edges blend instead of stepping block-by-block.
//
// Samples are memoised per chunk mesh in a 1-block-halo grid (chunk-local
// coords), so the ~9 samples a face needs are mostly cache hits.
// ---------------------------------------------------------------------------
const HALO = CHUNK_SIZE + 2;
// key = ((lx + 1) * HALO + (lz + 1)) * WORLD_HEIGHT + y  (lx/lz in -1..CHUNK_SIZE)
const smoothLightCache = new Float32Array(HALO * HALO * WORLD_HEIGHT * 3);
const smoothLightState = new Uint8Array(HALO * HALO * WORLD_HEIGHT); // 0 fresh, 1 opaque, 2 cached
// Per-face scratch: 3x3 grid of light factors around the face's neighbour block.
const faceLightGrid = new Float32Array(9 * 3);
const faceOpaqueGrid = new Uint8Array(9);
const cornerLightRGB = new Float32Array(12); // output: 4 corners × (r, g, b)

function computeFaceSmoothLights(world, chunk, wx, y, wz, face) {
  const [nx, ny, nz] = face.dir;
  const tangents = [];
  for (let a = 0; a < 3; a++) if (face.dir[a] === 0) tangents.push(a);
  const [t1, t2] = tangents;
  const bx = wx + nx, by = y + ny, bz = wz + nz;
  const minX = chunk.cx * CHUNK_SIZE, minZ = chunk.cz * CHUNK_SIZE;
  faceOpaqueGrid.fill(0); // per-face scratch — stale opaque marks would poison later faces

  // Fill the 3x3 sample grid around the neighbour block (bx, by, bz).
  for (let a = -1; a <= 1; a++) {
    for (let b = -1; b <= 1; b++) {
      const gi = (a + 1) * 3 + (b + 1);
      let px = bx, py = by, pz = bz;
      if (a !== 0) { if (t1 === 0) px += a; else if (t1 === 1) py += a; else pz += a; }
      if (b !== 0) { if (t2 === 0) px += b; else if (t2 === 1) py += b; else pz += b; }

      const lx = px - minX, lz = pz - minZ;
      if (lx >= -1 && lx <= CHUNK_SIZE && lz >= -1 && lz <= CHUNK_SIZE && py >= 0 && py < WORLD_HEIGHT) {
        const key = ((lx + 1) * HALO + (lz + 1)) * WORLD_HEIGHT + py;
        const st = smoothLightState[key];
        if (st === 1) { faceOpaqueGrid[gi] = 1; continue; }
        if (st === 2) {
          faceLightGrid[gi * 3] = smoothLightCache[key * 3];
          faceLightGrid[gi * 3 + 1] = smoothLightCache[key * 3 + 1];
          faceLightGrid[gi * 3 + 2] = smoothLightCache[key * 3 + 2];
          continue;
        }
        // Not cached yet — compute and memoise.
        if (lightAttenuation(world.getBlock(px, py, pz)) < 0) {
          smoothLightState[key] = 1;
          faceOpaqueGrid[gi] = 1;
          continue;
        }
        const f = lightFactor(world.getSkyLight(px, py, pz), world.getBlockLight(px, py, pz));
        smoothLightCache[key * 3] = f[0];
        smoothLightCache[key * 3 + 1] = f[1];
        smoothLightCache[key * 3 + 2] = f[2];
        smoothLightState[key] = 2;
        faceLightGrid[gi * 3] = f[0];
        faceLightGrid[gi * 3 + 1] = f[1];
        faceLightGrid[gi * 3 + 2] = f[2];
      } else {
        // Outside the halo (never happens for face sampling; kept safe):
        // direct sample, treated as a light source.
        const f = lightFactor(world.getSkyLight(px, py, pz), world.getBlockLight(px, py, pz));
        faceLightGrid[gi * 3] = f[0];
        faceLightGrid[gi * 3 + 1] = f[1];
        faceLightGrid[gi * 3 + 2] = f[2];
      }
    }
  }

  // Average the samples touching each corner into cornerLightRGB.
  for (let i = 0; i < 4; i++) {
    const c = face.corners[i];
    const o1 = c[t1] * 2 - 1, o2 = c[t2] * 2 - 1;
    let r = 0, g = 0, b = 0, n = 0;
    for (let k = 0; k < 4; k++) {
      const a = (k === 1 || k === 3) ? o1 : 0;
      const bb = k >= 2 ? o2 : 0;
      const gi = (a + 1) * 3 + (bb + 1);
      if (faceOpaqueGrid[gi]) continue;
      r += faceLightGrid[gi * 3];
      g += faceLightGrid[gi * 3 + 1];
      b += faceLightGrid[gi * 3 + 2];
      n++;
    }
    if (n === 0) { r = g = b = LIGHT_FLOOR; } else { r /= n; g /= n; b /= n; }
    cornerLightRGB[i * 3] = r;
    cornerLightRGB[i * 3 + 1] = g;
    cornerLightRGB[i * 3 + 2] = b;
  }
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

// J4: water depth tint — count contiguous water blocks from (x,y,z) downward
// (inclusive), capped at 12. Stored as a per-vertex attribute so the water
// shader can darken/deepen the color of deep water.
function waterDepthBelow(world, x, y, z) {
  let d = 1;
  for (let yy = y - 1; yy >= 0 && d < 12; yy--) {
    if (world.getBlock(x, yy, z) !== WATER) break;
    d++;
  }
  return d;
}

/**
 * Build all geometry for a chunk.
 * Returns { opaque, plants, water } — each a BufferGeometry or null.
 */
export function buildChunkGeometry(world, chunk) {
  const opaque = { positions: [], normals: [], colors: [], uvs: [], indices: [], sway: [] };
  const plants = { positions: [], normals: [], colors: [], uvs: [], indices: [] };
  const water = { positions: [], normals: [], colors: [], uvs: [], indices: [], depth: [] };
  smoothLightState.fill(0); // fresh smooth-lighting sample cache for this chunk

  function emit(target, corners, nx, ny, nz, colArr, uvArr, extraArr, extraVal) {
    const base = target.positions.length / 3;
    for (let i = 0; i < 4; i++) {
      target.positions.push(corners[i][0], corners[i][1], corners[i][2]);
      target.normals.push(nx, ny, nz);
      target.colors.push(colArr[i * 3], colArr[i * 3 + 1], colArr[i * 3 + 2]);
      target.uvs.push(uvArr[i][0], uvArr[i][1]);
      if (extraArr) extraArr.push(extraVal);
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
          // J4: depth tint — how deep this water column is (drives the shader).
          const depthVal = waterDepthBelow(world, wx, y, wz);
          for (let fi = 0; fi < FACES.length; fi++) {
            const face = FACES[fi];
            const [dx, dy, dz] = face.dir;
            const neighbor = world.getBlock(wx + dx, y + dy, wz + dz);
            if (neighbor !== AIR) continue;
            const corners = face.corners.map(c => [wx + c[0], y + c[1], wz + c[2]]);
            const s = face.shade;
            computeFaceSmoothLights(world, chunk, wx, y, wz, face);
            const uvs = face.uvs.map(([u, v]) => atlasUV(tileForFace(block, fi), u, v));
            emit(water, corners, dx, dy, dz, [
              s * cornerLightRGB[0], s * cornerLightRGB[1], s * cornerLightRGB[2],
              s * cornerLightRGB[3], s * cornerLightRGB[4], s * cornerLightRGB[5],
              s * cornerLightRGB[6], s * cornerLightRGB[7], s * cornerLightRGB[8],
              s * cornerLightRGB[9], s * cornerLightRGB[10], s * cornerLightRGB[11]
            ], uvs, water.depth, depthVal);
          }
          continue;
        }

        // Opaque blocks: standard face culling. Vertex color is the baked
        // face shade × ambient occlusion × light — the atlas texture provides color.
        // J4: leaves get sway=1 so the wind shader can bend them; everything else 0.
        const swayVal = (id === LEAVES) ? 1 : 0;
        for (let fi = 0; fi < FACES.length; fi++) {
          const face = FACES[fi];
          const [dx, dy, dz] = face.dir;
          const neighbor = world.getBlock(wx + dx, y + dy, wz + dz);
          if (!shouldRenderFace(id, neighbor)) continue;
          const corners = face.corners.map(c => [wx + c[0], y + c[1], wz + c[2]]);
          const uvs = face.uvs.map(([u, v]) => atlasUV(tileForFace(block, fi), u, v));
          // Smooth lighting (J1): per-corner light averages instead of one
          // flat sample — soft gradients at torch/cave edges.
          computeFaceSmoothLights(world, chunk, wx, y, wz, face);
          const cols = [];
          for (let i = 0; i < 4; i++) {
            const s = face.shade * vertexAO(world, wx, y, wz, face, face.corners[i]);
            cols.push(s * cornerLightRGB[i * 3], s * cornerLightRGB[i * 3 + 1], s * cornerLightRGB[i * 3 + 2]);
          }
          emit(opaque, corners, dx, dy, dz, cols, uvs, opaque.sway, swayVal);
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
    // J4: optional per-vertex attributes — aSway (leaves wind) / aDepth (water tint).
    if (t.sway && t.sway.length === t.positions.length / 3) {
      geometry.setAttribute('aSway', new THREE.Float32BufferAttribute(t.sway, 1));
    }
    if (t.depth && t.depth.length === t.positions.length / 3) {
      geometry.setAttribute('aDepth', new THREE.Float32BufferAttribute(t.depth, 1));
    }
    geometry.setIndex(t.indices);
    return geometry;
  }

  return { opaque: finalize(opaque), plants: finalize(plants), water: finalize(water) };
}