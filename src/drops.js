// ---------------------------------------------------------------------------
// Dropped items (Piece M3 — the No Mercy death penalty).
//
// When a player dies in a No Mercy world, everything they carried scatters at
// the death spot as small billboarded item sprites. Walk over them to pick
// them back up. Each drop pops with a little impulse, settles on the ground,
// bobs gently, and despawns after DROP_LIFETIME seconds (or when the cap is
// exceeded — the oldest goes first).
//
// Drops are the player's lost property, so they persist with the world save
// (the `drops` pack in save.js) — unlike mobs, which are transient. Physics
// only runs while the drop's chunk is loaded: getBlock returns AIR for
// unloaded chunks, and an ungated drop would fall through the world and be
// lost. A drop caught mid-flight when the page reloads keeps its velocity in
// the save and lands correctly after the reload.
//
// Icons are procedural: blocks get a small isometric cube drawn from the
// block's colour (the same colour the inventory swatches use); items get
// their SVG icon rasterised onto a canvas (placeholder until it loads).
// ---------------------------------------------------------------------------

import * as THREE from 'three';
import { CHUNK_SIZE } from './world.js';
import { getBlock, isSolid } from './blocks.js';
import { itemIconSVG } from './items.js';

export const DROP_LIFETIME = 300;    // seconds before a drop despawns (5 min)
export const DROP_CAP = 48;          // max drops in the world at once
export const PICKUP_RADIUS = 1.4;    // pickup distance from the player's feet
export const PICKUP_DELAY = 0.6;     // seconds before a fresh drop can be picked up

const GRAVITY = 18;                  // blocks/s² — snappier than real gravity
const DRAG = 2.2;                    // horizontal damping per second
const SPRITE_SIZE = 0.34;
const REST_HEIGHT = 0.17;            // sprite centre above the resting point
const BOB_AMP = 0.045;
const BOB_SPEED = 2.2;
const VOID_Y = -16;                  // safety: anything below this is lost

// --- procedural icon textures -----------------------------------------------

// Mix a block colour toward white (f > 0) or black (f < 0) for face shading.
function shadeCss(colorNum, f) {
  const r = (colorNum >> 16) & 255;
  const g = (colorNum >> 8) & 255;
  const b = colorNum & 255;
  const target = f > 0 ? 255 : 0;
  const a = Math.min(1, Math.abs(f));
  const mix = (v) => Math.round(v + (target - v) * a);
  return `rgb(${mix(r)},${mix(g)},${mix(b)})`;
}

// A small isometric cube drawn from the block's colour, on a 64px grid.
function drawBlockIcon(ctx, size, colorNum) {
  const s = size / 64;
  const P = (x, y) => [x * s, y * s];
  const T = P(32, 4), R = P(58, 17), C = P(32, 30), L = P(6, 17);
  const Rp = P(58, 44), Cp = P(32, 57), Lp = P(6, 44);
  const poly = (pts, fill) => {
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.closePath();
    ctx.fill();
  };
  poly([T, R, C, L], shadeCss(colorNum, 0.3));      // top — lightest
  poly([L, C, Cp, Lp], shadeCss(colorNum, -0.15));  // left — mid
  poly([C, R, Rp, Cp], shadeCss(colorNum, -0.35));  // right — darkest
  // subtle dark outline around the whole silhouette
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.5)';
  ctx.lineWidth = Math.max(1, 2 * s);
  ctx.beginPath();
  ctx.moveTo(T[0], T[1]);
  ctx.lineTo(R[0], R[1]);
  ctx.lineTo(Rp[0], Rp[1]);
  ctx.lineTo(Cp[0], Cp[1]);
  ctx.lineTo(Lp[0], Lp[1]);
  ctx.lineTo(L[0], L[1]);
  ctx.closePath();
  ctx.stroke();
}

// Neutral placeholder shown until the item's SVG icon rasterises.
function drawPlaceholder(ctx, size) {
  ctx.fillStyle = 'rgba(255, 255, 255, 0.25)';
  const m = size * 0.18;
  ctx.fillRect(m, m, size - 2 * m, size - 2 * m);
}

// Rasterise the item's procedural SVG icon onto a canvas texture. The load is
// async — the placeholder shows until the icon arrives.
function makeItemIconTexture(key) {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  drawPlaceholder(ctx, size);
  const texture = new THREE.CanvasTexture(canvas);
  const svg = itemIconSVG(key);
  if (svg) {
    const img = new Image();
    img.onload = () => {
      ctx.clearRect(0, 0, size, size);
      ctx.drawImage(img, 0, 0, size, size);
      texture.needsUpdate = true;
    };
    // The icons are a 16×16 viewBox with no width/height — pin them so the
    // rasteriser has an intrinsic size.
    img.src = 'data:image/svg+xml;base64,' +
      btoa(unescape(encodeURIComponent(svg.replace('<svg ', '<svg width="64" height="64" '))));
  }
  return texture;
}

function makeDropSprite(desc) {
  let texture;
  if (desc.kind === 'block') {
    const def = getBlock(desc.id);
    const size = 64;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    drawBlockIcon(canvas.getContext('2d'), size, def && def.color != null ? def.color : 0x8d8d8d);
    texture = new THREE.CanvasTexture(canvas);
  } else {
    texture = makeItemIconTexture(desc.key);
  }
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
    map: texture,
    transparent: true,
  }));
  sprite.scale.set(SPRITE_SIZE, SPRITE_SIZE, 1);
  return sprite;
}

// --- the drop itself ----------------------------------------------------------

class DroppedItem {
  constructor(desc, count, x, y, z) {
    // Copy the desc so a later inventory mutation can't corrupt the drop.
    this.desc = desc.kind === 'block'
      ? { kind: 'block', id: desc.id }
      : { kind: 'item', key: desc.key };
    this.count = count;
    this.position = new THREE.Vector3(x, y, z);
    this.velocity = new THREE.Vector3(
      (Math.random() - 0.5) * 2.4,
      2.2 + Math.random() * 1.6,
      (Math.random() - 0.5) * 2.4,
    );
    this.age = 0;
    this.settled = false;
    this.phase = Math.random() * Math.PI * 2;
    this.sprite = makeDropSprite(desc);
    this.sprite.position.set(x, y + REST_HEIGHT, z);
  }

  update(dt, world) {
    this.age += dt;
    if (!this.settled) this._physics(dt, world);
    const bob = this.settled
      ? Math.sin(this.age * BOB_SPEED + this.phase) * BOB_AMP
      : 0;
    this.sprite.position.set(
      this.position.x,
      this.position.y + REST_HEIGHT + bob,
      this.position.z,
    );
  }

  _physics(dt, world) {
    // Gravity + horizontal drag.
    this.velocity.y -= GRAVITY * dt;
    const drag = Math.max(0, 1 - DRAG * dt);
    this.velocity.x *= drag;
    this.velocity.z *= drag;

    // Horizontal move, one axis at a time (a wall stops that axis).
    const footY = Math.floor(this.position.y);
    const nx = this.position.x + this.velocity.x * dt;
    const nz = this.position.z + this.velocity.z * dt;
    if (!isSolid(world.getBlock(Math.floor(nx), footY, Math.floor(this.position.z)))) {
      this.position.x = nx;
    } else {
      this.velocity.x = 0;
    }
    if (!isSolid(world.getBlock(Math.floor(this.position.x), footY, Math.floor(nz)))) {
      this.position.z = nz;
    } else {
      this.velocity.z = 0;
    }

    // Vertical move + ground snap.
    const ny = this.position.y + this.velocity.y * dt;
    if (this.velocity.y <= 0) {
      const fy = Math.floor(ny);
      if (isSolid(world.getBlock(Math.floor(this.position.x), fy, Math.floor(this.position.z)))) {
        this.position.y = fy + 1; // rest on top of the block
        this.velocity.set(0, 0, 0);
        this.settled = true;
      } else {
        this.position.y = ny;
      }
    } else {
      // Rising: stop at a ceiling.
      const headY = Math.floor(ny + 0.3);
      if (isSolid(world.getBlock(Math.floor(this.position.x), headY, Math.floor(this.position.z)))) {
        this.velocity.y = 0;
      } else {
        this.position.y = ny;
      }
    }
  }
}

// --- the manager ----------------------------------------------------------------

export class DropManager {
  constructor(world, scene, inventory) {
    this.world = world;
    this.scene = scene;
    this.inventory = inventory; // null-safe: pickup is skipped without it
    this.list = [];
    this.onPickedUp = null; // (drop, taken) => void — main.js toasts + re-renders
  }

  get count() { return this.list.length; }

  // Scatter one stack at (x, y, z) with a small pop. Returns the drop.
  spawn(desc, count, x, y, z) {
    if (!desc || !(count > 0)) return null;
    // Cap: the oldest drops go first so the world never fills up with them.
    while (this.list.length >= DROP_CAP) this.remove(this.list[0]);
    const drop = new DroppedItem(desc, count, x, y, z);
    this.list.push(drop);
    this.scene.add(drop.sprite);
    return drop;
  }

  remove(drop) {
    const i = this.list.indexOf(drop);
    if (i >= 0) this.list.splice(i, 1);
    this.scene.remove(drop.sprite);
    const mat = drop.sprite.material;
    if (mat.map) mat.map.dispose();
    mat.dispose();
  }

  clear() {
    for (const drop of [...this.list]) this.remove(drop);
  }

  // True if the chunk containing (x, z) is loaded — physics only runs then.
  _chunkLoaded(x, z) {
    const cx = Math.floor(x / CHUNK_SIZE);
    const cz = Math.floor(z / CHUNK_SIZE);
    return this.world.chunks.has(this.world.key(cx, cz));
  }

  update(dt, playerPos) {
    for (const drop of [...this.list]) {
      if (this._chunkLoaded(drop.position.x, drop.position.z)) {
        drop.update(dt, this.world);
      } else {
        drop.age += dt; // ageing still runs so distant drops eventually despawn
      }
      if (drop.position.y < VOID_Y) { this.remove(drop); continue; }
      if (drop.age > DROP_LIFETIME) { this.remove(drop); continue; }
      // Pickup: walk over a drop to collect it (partial fits keep the rest).
      if (drop.age >= PICKUP_DELAY && this.inventory && playerPos) {
        const dx = drop.position.x - playerPos.x;
        const dy = drop.position.y - playerPos.y;
        const dz = drop.position.z - playerPos.z;
        if (dx * dx + dy * dy + dz * dz <= PICKUP_RADIUS * PICKUP_RADIUS) {
          const taken = this.inventory.addDesc(drop.desc, drop.count);
          if (taken > 0) {
            drop.count -= taken;
            if (this.onPickedUp) this.onPickedUp(drop, taken);
            if (drop.count <= 0) this.remove(drop);
          }
        }
      }
    }
  }

  // [x, y, z, vx, vy, vz, settled, desc, count] per drop — the physics state
  // is saved so a drop caught mid-flight lands correctly after a reload.
  serialize() {
    return this.list.map((d) => [
      +d.position.x.toFixed(3), +d.position.y.toFixed(3), +d.position.z.toFixed(3),
      +d.velocity.x.toFixed(3), +d.velocity.y.toFixed(3), +d.velocity.z.toFixed(3),
      d.settled ? 1 : 0,
      d.desc,
      d.count,
    ]);
  }

  deserialize(pack) {
    this.clear();
    if (!Array.isArray(pack)) return;
    for (const row of pack) {
      if (!Array.isArray(row) || row.length < 9) continue;
      const [x, y, z, vx, vy, vz, settled, desc, count] = row;
      if (![x, y, z, vx, vy, vz, count].every(Number.isFinite)) continue;
      if (!(count > 0)) continue;
      if (!desc || (desc.kind !== 'block' && desc.kind !== 'item')) continue;
      if (desc.kind === 'block' && !Number.isInteger(desc.id)) continue;
      if (desc.kind === 'item' && typeof desc.key !== 'string') continue;
      const drop = this.spawn(desc, Math.min(Math.floor(count), 999999), x, y, z);
      if (!drop) continue;
      drop.velocity.set(vx, vy, vz);
      drop.settled = !!settled;
      if (drop.settled) drop.velocity.set(0, 0, 0);
    }
  }
}
