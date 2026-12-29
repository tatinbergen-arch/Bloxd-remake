// Physics: falling sand + flowing water.
//
// Both simulations are event-driven and region-limited so they stay cheap:
//
// - Sand falls straight down. Any sand block with air/water below it is
//   queued; a timer steps queued blocks down one cell at a time.
//
// - Water uses a "source + flood" model. Every water block has a level
//   (1..8, where 8 = infinite source: terrain water and player-placed
//   water). When something water-relevant changes, the 3x3-chunk box around
//   the change is recomputed with a BFS from the sources: water always
//   falls down (keeping its level) and spreads sideways up to 7 blocks from
//   the source (level decays by 1 per step). Water blocks that can no longer
//   be reached from any source recede back to air, so digging up a source
//   drains the water it was feeding.
//
// Physics-driven water writes are NOT recorded in the save: water state is
// derived from sources + terrain, so it re-simulates identically on load.
// Sand falls ARE recorded (their resting place is a persistent edit).

import { AIR, SAND, WATER, isSolid } from './blocks.js';
import { CHUNK_SIZE, WORLD_HEIGHT } from './world.js';

const FALL_INTERVAL = 0.15;    // seconds between sand fall steps
const MAX_FALL_PER_STEP = 4;   // sand blocks moved per step
const WATER_INTERVAL = 0.3;    // seconds between water recomputes

const SOURCE_LEVEL = 8;

const key = (x, y, z) => x + ',' + y + ',' + z;

export class Physics {
  constructor(world) {
    this.world = world;
    this.fallingSand = new Set();   // "x,y,z" of sand that may fall
    this.waterLevels = new Map();   // "x,y,z" -> level 1..8 (8 = source)
    this._pendingWater = new Set(); // chunk keys "cx,cz" needing a water refresh
    this._sandAcc = 0;
    this._waterAcc = 0;
    this._inWaterRefresh = false;   // re-entrancy guard for the hook
    this._initialSettle = true;     // settle water around the player on first tick
    this._enabled = false;
  }

  // Called once after world generation + saved edits are applied.
  //
  // NOTE: we deliberately do NOT scan for unsupported sand here. Terrain
  // sand hovering over a cave stays put — exactly like Minecraft, where
  // generated sand only falls when it is updated. Scanning queued ~1000
  // blocks on every load, and the cascade re-queued itself about as fast
  // as it drained: minutes of continuous setBlock + mesh-rebuild +
  // light-refresh churn (the "laggy" bug). Sand now falls only when the
  // player disturbs it (see onBlockChanged below).
  enable() {
    this._enabled = true;
    this._registerTerrainWater();
  }

  // ---------------------------------------------------------------------------
  // Hook from World.setBlock
  // ---------------------------------------------------------------------------
  onBlockChanged(x, y, z, oldId, newId) {
    if (!this._enabled) return;

    // --- Sand ---
    if (newId === SAND) this._considerSand(x, y, z);
    // A cell turning non-solid may have been supporting sand above it.
    if (oldId !== AIR && !isSolid(newId)) this._considerSand(x, y + 1, z);

    // --- Water ---
    if (this._inWaterRefresh) return; // the refresh itself keeps water consistent
    if (newId === WATER) {
      const k = key(x, y, z);
      if (!this.waterLevels.has(k)) this.waterLevels.set(k, SOURCE_LEVEL);
      this._queueWaterRefresh(x, z);
    }
    if (oldId === WATER) {
      this.waterLevels.delete(key(x, y, z));
      this._queueWaterRefresh(x, z);
    }
    // Dam/channel changes: a non-air block appeared or vanished next to water.
    if (oldId !== AIR || newId !== AIR) {
      for (const [dx, dy, dz] of [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]]) {
        if (this._read(x + dx, y + dy, z + dz) === WATER) {
          this._queueWaterRefresh(x + dx, z + dz);
        }
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Sand
  // ---------------------------------------------------------------------------
  _considerSand(x, y, z) {
    if (this.world.getBlock(x, y, z) !== SAND) return;
    const below = this.world.getBlock(x, y - 1, z);
    if (!isSolid(below)) this.fallingSand.add(key(x, y, z));
  }

  _stepSand() {
    if (this.fallingSand.size === 0) return;
    let moved = 0;
    for (const k of [...this.fallingSand]) {
      if (moved >= MAX_FALL_PER_STEP) break;
      const [x, y, z] = k.split(',').map(Number);
      if (this.world.getBlock(x, y, z) !== SAND) { this.fallingSand.delete(k); continue; }
      if (y <= 0) { this.fallingSand.delete(k); continue; } // world floor
      const below = this.world.getBlock(x, y - 1, z);
      if (!isSolid(below)) {
        moved++;
        // setBlock re-triggers the hook, which re-queues the moved block and
        // any sand that was resting on top of it.
        this.world.setBlock(x, y, z, AIR, true);
        this.world.setBlock(x, y - 1, z, SAND, true);
        this.fallingSand.delete(k);
      } else {
        this.fallingSand.delete(k); // landed on something solid
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Water
  // ---------------------------------------------------------------------------
  // Fast block read (world.getBlock is a chunk-map lookup — cheap enough).
  _read(x, y, z) {
    return this.world.getBlock(x, y, z);
  }

  // Register every terrain water cell of one chunk as a source. Called for
  // chunks generated up front (enable) and by the streaming system for
  // chunks generated on the fly (world._onChunkReady).
  registerChunkWater(chunk) {
    for (let lz = 0; lz < CHUNK_SIZE; lz++) {
      for (let lx = 0; lx < CHUNK_SIZE; lx++) {
        for (let y = 0; y < WORLD_HEIGHT; y++) {
          if (chunk.data[chunk.index(lx, y, lz)] === WATER) {
            this.waterLevels.set(
              key(chunk.cx * CHUNK_SIZE + lx, y, chunk.cz * CHUNK_SIZE + lz), SOURCE_LEVEL);
          }
        }
      }
    }
  }

  _registerTerrainWater() {
    for (const c of this.world.chunks.values()) this.registerChunkWater(c);
  }

  // Drop water state for a chunk that was unloaded (keeps waterLevels from
  // leaking as the player walks). Deleting from a Map while iterating its
  // keys is safe in JS.
  forgetChunk(cx, cz) {
    if (this.waterLevels.size === 0) return;
    const minX = cx * CHUNK_SIZE, minZ = cz * CHUNK_SIZE;
    const maxX = minX + CHUNK_SIZE - 1, maxZ = minZ + CHUNK_SIZE - 1;
    for (const k of this.waterLevels.keys()) {
      const [x, , z] = k.split(',').map(Number);
      if (x >= minX && x <= maxX && z >= minZ && z <= maxZ) this.waterLevels.delete(k);
    }
  }

  _queueWaterRefresh(x, z) {
    this._pendingWater.add(Math.floor(x / CHUNK_SIZE) + ',' + Math.floor(z / CHUNK_SIZE));
  }

  _processWaterBatch() {
    if (this._pendingWater.size === 0) return;
    const boxes = [...this._pendingWater];
    this._pendingWater.clear();
    const done = new Set();
    const followUps = new Set(); // chunk keys touched by writes at a box border
    for (const b of boxes) {
      if (done.has(b)) continue;
      done.add(b);
      const [ecx, ecz] = b.split(',').map(Number);
      this._refreshWaterBox(ecx, ecz, followUps);
    }
    // Water that reached a box border continues into the neighbouring box.
    for (const f of followUps) this._pendingWater.add(f);
  }

  _refreshWaterBox(ecx, ecz, followUps) {
    const w = this.world;
    const minX = (ecx - 1) * CHUNK_SIZE, minZ = (ecz - 1) * CHUNK_SIZE;
    const maxX = minX + 3 * CHUNK_SIZE - 1, maxZ = minZ + 3 * CHUNK_SIZE - 1;
    const inBox = (x, z) => x >= minX && x <= maxX && z >= minZ && z <= maxZ;

    this._inWaterRefresh = true;
    try {
      // 1. Seed the BFS from source water inside the box, plus any water just
      //    outside the box border (so flow can bleed in across chunk edges).
      const reach = new Map(); // "x,y,z" -> highest level reached
      const queue = [];        // [x, y, z, level, ...]
      const seed = (x, y, z, lvl) => {
        const k = key(x, y, z);
        if (!reach.has(k) || reach.get(k) < lvl) {
          reach.set(k, lvl);
          queue.push(x, y, z, lvl);
        }
      };
      for (let x = minX; x <= maxX; x++) {
        for (let z = minZ; z <= maxZ; z++) {
          for (let y = 0; y < WORLD_HEIGHT; y++) {
            if (this._read(x, y, z) !== WATER) continue;
            const lvl = this.waterLevels.get(key(x, y, z)) || SOURCE_LEVEL;
            if (lvl >= SOURCE_LEVEL) seed(x, y, z, lvl); // only sources seed
          }
        }
      }
      // Border shell (one cell outside the box): seed from water there.
      for (let x = minX - 1; x <= maxX + 1; x++) {
        for (let z = minZ - 1; z <= maxZ + 1; z++) {
          const onRing = x === minX - 1 || x === maxX + 1 || z === minZ - 1 || z === maxZ + 1;
          if (!onRing) continue;
          for (let y = 0; y < WORLD_HEIGHT; y++) {
            if (this._read(x, y, z) !== WATER) continue;
            const lvl = this.waterLevels.get(key(x, y, z)) || SOURCE_LEVEL;
            seed(x, y, z, lvl);
          }
        }
      }

      // 2. Flood. Two rules:
      //    - Through existing water: connectivity — any water cell connected
      //      to a source (through water or air) is "reached" and keeps its
      //      level, so pools and streams stay put.
      //    - Into air: water falls down keeping its level, and spreads
      //      sideways with level - 1 (down to level 1 = 7 blocks from the
      //      source). Water never flows up into air.
      let head = 0;
      while (head < queue.length) {
        const x = queue[head], y = queue[head + 1], z = queue[head + 2], L = queue[head + 3];
        head += 4;
        if (reach.get(key(x, y, z)) !== L) continue; // stale queue entry
        for (const [dx, dy, dz] of [[1,0,0],[-1,0,0],[0,1,0],[0,-1,0],[0,0,1],[0,0,-1]]) {
          const nx = x + dx, ny = y + dy, nz = z + dz;
          if (ny < 0 || ny >= WORLD_HEIGHT) continue;
          const b = this._read(nx, ny, nz);
          if (b === WATER) {
            // Connected water: reached. Keep the cell's OWN level (not the
            // incoming one) so levels decay correctly along a water body.
            const own = this.waterLevels.get(key(nx, ny, nz)) || SOURCE_LEVEL;
            seed(nx, ny, nz, own);
          } else if (b === AIR) {
            if (dy === 1) continue;          // water does not flow up
            if (dy === 0 && L <= 1) continue; // sideways spread decays to 1
            seed(nx, ny, nz, dy === -1 ? L : L - 1);
          }
        }
      }

      // 3. Apply: air cells reached by the flood become water.
      for (const [k, lvl] of reach) {
        const [x, y, z] = k.split(',').map(Number);
        if (!inBox(x, z) || y < 0 || y >= WORLD_HEIGHT) continue;
        if (this._read(x, y, z) !== AIR) continue;
        this.waterLevels.set(k, lvl);
        w.setBlock(x, y, z, WATER, false); // derived state: not recorded
        this._queueFollowUp(x, z, minX, maxX, minZ, maxZ, followUps);
      }

      // 4. Recede: water in the box that the flood no longer reaches drains.
      for (let x = minX; x <= maxX; x++) {
        for (let z = minZ; z <= maxZ; z++) {
          for (let y = 0; y < WORLD_HEIGHT; y++) {
            if (this._read(x, y, z) !== WATER) continue;
            const k = key(x, y, z);
            if (reach.has(k)) continue;
            this.waterLevels.delete(k);
            w.setBlock(x, y, z, AIR, false);
            this._queueFollowUp(x, z, minX, maxX, minZ, maxZ, followUps);
          }
        }
      }
    } finally {
      this._inWaterRefresh = false;
    }
  }

  // If a write happened on the box border, queue the neighbouring chunk so the
  // flow continues across the chunk boundary on the next batch.
  _queueFollowUp(x, z, minX, maxX, minZ, maxZ, followUps) {
    const cx = Math.floor(x / CHUNK_SIZE), cz = Math.floor(z / CHUNK_SIZE);
    if (x === minX) followUps.add((cx - 1) + ',' + cz);
    if (x === maxX) followUps.add((cx + 1) + ',' + cz);
    if (z === minZ) followUps.add(cx + ',' + (cz - 1));
    if (z === maxZ) followUps.add(cx + ',' + (cz + 1));
  }

  // ---------------------------------------------------------------------------
  // Tick
  // ---------------------------------------------------------------------------
  tick(dt, playerPos) {
    if (!this._enabled) return;
    if (this._initialSettle && playerPos) {
      this._initialSettle = false;
      this._queueWaterRefresh(playerPos.x, playerPos.z);
    }
    this._sandAcc += dt;
    while (this._sandAcc >= FALL_INTERVAL) {
      this._sandAcc -= FALL_INTERVAL;
      this._stepSand();
    }
    this._waterAcc += dt;
    if (this._waterAcc >= WATER_INTERVAL) {
      this._waterAcc = 0;
      this._processWaterBatch();
    }
  }
}