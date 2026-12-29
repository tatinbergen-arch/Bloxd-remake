// ---------------------------------------------------------------------------
// Mobs & creatures: the "Blop" — a small passive blocky creature that wanders
// the grassy surface during the day.
//
// Blops are harmless: they idle, wander, step up one block, and refuse to
// walk off cliffs. Players can poke them (LMB within 4 blocks) — three hits
// and they pop into particles. They spawn on natural ground near the player
// (daytime only, capped) and despawn when far away. Mobs are transient: they
// are NOT saved — the world repopulates as you play.
// ---------------------------------------------------------------------------

import * as THREE from 'three';
import { AIR, WATER, BEDROCK, isSolid, isPlant } from './blocks.js';
import { WORLD_HEIGHT } from './world.js';

const MAX_MOBS = 6;
const SPAWN_INTERVAL = 4;    // seconds between spawn attempts
const DESPAWN_RADIUS = 48;   // mobs farther than this are removed
const MOB_HP = 6;            // 3 hits x 2 damage
const GRAVITY = 24;

// --- procedural textures (same pixel-art style as the block atlas) ----------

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

function makeNoiseTexture(base, rnd, drawFace = false) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 16;
  const ctx = canvas.getContext('2d');
  const c = { h: base.h, s: base.s, l: base.l };
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      const dl = (rnd() - 0.5) * 0.08;
      ctx.fillStyle = `hsl(${c.h}, ${Math.round(c.s * 100)}%, ${Math.round((c.l + dl) * 100)}%)`;
      ctx.fillRect(x, y, 1, 1);
    }
  }
  if (drawFace) {
    // eyes: white sclera + dark pupil, and a tiny mouth
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(3, 6, 3, 3);
    ctx.fillRect(10, 6, 3, 3);
    ctx.fillStyle = '#2a2a33';
    ctx.fillRect(4, 7, 2, 2);
    ctx.fillRect(11, 7, 2, 2);
    ctx.fillStyle = `hsl(${c.h}, ${Math.round(c.s * 100)}%, ${Math.round((c.l - 0.25) * 100)}%)`;
    ctx.fillRect(6, 12, 4, 1);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// Natural Blop palettes — earthy, animal-inspired tones (fox, moss, teal,
// rose, cardinal, heather). Saturation is dialed back from neon so the colors
// read as believable creature pigments, while the hues stay spread around the
// wheel so Blops remain distinct against grass, sand, stone and water.
const BLOB_VARIANTS = [
  { h: 25,  s: 0.70, l: 0.52 }, // fox tawny
  { h: 90,  s: 0.52, l: 0.42 }, // deep moss (darker than grass, reads distinct)
  { h: 185, s: 0.50, l: 0.48 }, // dusty teal (greener + darker than water)
  { h: 345, s: 0.48, l: 0.56 }, // dusty rose
  { h: 6,   s: 0.62, l: 0.50 }, // cardinal red
  { h: 278, s: 0.45, l: 0.57 }, // heather
];

// --- ray vs AABB (slab method) ------------------------------------------------

function rayAABB(o, d, min, max) {
  let tmin = -Infinity, tmax = Infinity;
  const axes = ['x', 'y', 'z'];
  for (let i = 0; i < 3; i++) {
    const a = axes[i];
    if (Math.abs(d[a]) < 1e-8) {
      if (o[a] < min[a] || o[a] > max[a]) return null;
    } else {
      const inv = 1 / d[a];
      let t1 = (min[a] - o[a]) * inv;
      let t2 = (max[a] - o[a]) * inv;
      if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
      if (t1 > tmin) tmin = t1;
      if (t2 < tmax) tmax = t2;
      if (tmin > tmax) return null;
    }
  }
  if (tmax < 0) return null;
  return tmin < 0 ? 0 : tmin;
}

// --- the Blop ------------------------------------------------------------------

export class Mob {
  constructor(x, y, z, rnd) {
    this.position = new THREE.Vector3(x, y, z); // feet
    this.velocity = new THREE.Vector3();
    this.yaw = rnd() * Math.PI * 2;
    this.hp = MOB_HP;
    this.remove = false;

    // AI state
    this.state = 'idle';
    this.stateT = 1 + rnd() * 2;
    this.walkPhase = 0;
    this.swingAmp = 0;

    // Hit feedback
    this.knockbackT = 0;
    this.knockbackV = { x: 0, z: 0 };
    this.flashT = 0;

    // --- rig: body + head + 4 legs, origin at the feet -----------------------
    const v = BLOB_VARIANTS[Math.floor(rnd() * BLOB_VARIANTS.length)];
    this.colorHex = new THREE.Color().setHSL(v.h / 360, v.s, v.l).getHex();
    // Body uses the variant color; the head is a touch lighter (natural top
    // lighting + a cheerful face) and the legs a deeper shade, kept subtle so
    // the shading reads as natural creature coloring rather than flat candy.
    const bodyCol = { h: v.h, s: v.s, l: v.l };
    const headCol = { h: v.h, s: Math.min(1, v.s + 0.04), l: Math.min(0.85, v.l + 0.06) };
    const darkCol = { h: v.h, s: Math.min(1, v.s + 0.06), l: Math.max(0.28, v.l - 0.14) };

    const texBody = makeNoiseTexture(bodyCol, rnd);
    const texDark = makeNoiseTexture(darkCol, rnd);
    const texHead = makeNoiseTexture(headCol, rnd, true);
    const lambert = (map) => new THREE.MeshLambertMaterial({ map });
    const matBody = lambert(texBody);
    const matDark = lambert(texDark);
    const matHead = lambert(texHead);
    this.materials = [matBody, matDark, matHead];

    const group = new THREE.Group();

    // Legs pivot at the hip (top of each leg) so they swing naturally.
    const legGeo = new THREE.BoxGeometry(0.16, 0.35, 0.16);
    const mkLeg = (px, pz) => {
      const pivot = new THREE.Group();
      pivot.position.set(px, 0.35, pz);
      const mesh = new THREE.Mesh(legGeo, matDark);
      mesh.position.y = -0.175;
      pivot.add(mesh);
      group.add(pivot);
      return pivot;
    };
    this.legFL = mkLeg(0.18, -0.28);
    this.legFR = mkLeg(-0.18, -0.28);
    this.legBL = mkLeg(0.18, 0.28);
    this.legBR = mkLeg(-0.18, 0.28);

    const body = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.4, 0.8), matBody);
    body.position.y = 0.55;
    group.add(body);

    // Head at the front (-Z, matching the player's facing convention).
    const head = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.4, 0.4), matHead);
    head.position.set(0, 0.78, -0.5);
    group.add(head);

    this.group = group;
    group.position.copy(this.position);
  }

  // Attack hitbox (slightly generous so poking feels fair).
  aabbMin() { return { x: this.position.x - 0.32, y: this.position.y, z: this.position.z - 0.55 }; }
  aabbMax() { return { x: this.position.x + 0.32, y: this.position.y + 1.0, z: this.position.z + 0.45 }; }

  hurt(damage, dirX, dirZ) {
    if (this.remove) return;
    this.hp -= damage;
    this.knockbackT = 0.25;
    const len = Math.hypot(dirX, dirZ) || 1;
    this.knockbackV.x = (dirX / len) * 5;
    this.knockbackV.z = (dirZ / len) * 5;
    this.velocity.y = Math.max(this.velocity.y, 3.5);
    this.flashT = 0.3;
    if (this.hp <= 0) this.remove = true;
  }

  update(dt, world) {
    // --- AI -------------------------------------------------------------------
    if (this.knockbackT > 0) {
      this.knockbackT -= dt; // stunned: no steering, physics only
    } else {
      this.stateT -= dt;
      if (this.stateT <= 0) {
        if (this.state === 'idle') {
          this.state = 'walk';
          this.stateT = 2 + Math.random() * 3;
          this.yaw = Math.random() * Math.PI * 2;
        } else {
          this.state = 'idle';
          this.stateT = 1 + Math.random() * 3;
        }
      }
      if (this.state === 'walk') this._walk(dt, world);
    }

    this._physics(dt, world);
    this._animate(dt);

    // Fell out of the world?
    if (this.position.y < -5) this.remove = true;
  }

  _walk(dt, world) {
    const speed = 1.6;
    const fx = -Math.sin(this.yaw), fz = -Math.cos(this.yaw);
    const nx = this.position.x + fx * speed * dt;
    const nz = this.position.z + fz * speed * dt;
    const footY = Math.floor(this.position.y);
    const bx = Math.floor(nx), bz = Math.floor(nz);

    const ahead = world.getBlock(bx, footY, bz);
    if (isSolid(ahead)) {
      // Step up one block if there is headroom, otherwise turn around.
      const mid = world.getBlock(bx, footY + 1, bz);
      const top = world.getBlock(bx, footY + 2, bz);
      if (!isSolid(mid) && !isSolid(top)) {
        this.position.y = footY + 1;
        this.position.x = nx;
        this.position.z = nz;
      } else {
        this.yaw += Math.PI * (0.5 + Math.random());
      }
      return;
    }

    // Cliff check: no ground ahead-below -> mostly turn around.
    const below = world.getBlock(bx, footY - 1, bz);
    if (!isSolid(below) && below !== WATER && Math.random() < 0.5) {
      this.yaw += Math.PI * (0.5 + Math.random());
    }

    this.position.x = nx;
    this.position.z = nz;
  }

  _physics(dt, world) {
    this.velocity.y -= GRAVITY * dt;
    this.velocity.y = Math.max(this.velocity.y, -30);

    // Knockback (horizontal shove from being hit).
    if (this.knockbackT > 0) {
      this.position.x += this.knockbackV.x * dt;
      this.position.z += this.knockbackV.z * dt;
    }

    const ny = this.position.y + this.velocity.y * dt;
    // Ground check: sample the four corners of the foot box at the new height.
    const checkY = Math.floor(ny);
    const r = 0.22;
    let grounded = false;
    for (const [ox, oz] of [[r, r], [-r, r], [r, -r], [-r, -r]]) {
      const b = world.getBlock(
        Math.floor(this.position.x + ox), checkY, Math.floor(this.position.z + oz));
      if (isSolid(b)) { grounded = true; break; }
    }
    if (grounded && this.velocity.y < 0) {
      this.position.y = checkY + 1;
      this.velocity.y = 0;
    } else {
      this.position.y = ny;
    }
  }

  _animate(dt) {
    // Legs swing while walking, settle when idle.
    const target = this.state === 'walk' && this.knockbackT <= 0 ? 1 : 0;
    this.swingAmp += (target - this.swingAmp) * Math.min(1, dt * 8);
    this.walkPhase += dt * 9 * Math.max(this.swingAmp, 0.15);
    const swing = Math.sin(this.walkPhase) * 0.6 * this.swingAmp;
    this.legFL.rotation.x = swing;
    this.legBR.rotation.x = swing;
    this.legFR.rotation.x = -swing;
    this.legBL.rotation.x = -swing;

    // Smoothly face the walking direction.
    let d = this.yaw - this.group.rotation.y;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    this.group.rotation.y += d * Math.min(1, dt * 8);

    // Red hit-flash on every material, decaying over 0.3 s.
    if (this.flashT > 0) {
      this.flashT -= dt;
      const k = Math.max(0, this.flashT / 0.3) * 0.7;
      for (const m of this.materials) m.emissive.setRGB(k, 0, 0);
    }

    this.group.position.copy(this.position);
  }
}

// --- manager --------------------------------------------------------------------

export class MobManager {
  constructor(scene, world, particles, audio) {
    this.scene = scene;
    this.world = world;
    this.particles = particles;
    this.audio = audio;
    this.mobs = [];
    this.spawnT = 2; // first attempt comes quickly
    this._rnd = mulberry32(Date.now() & 0xffff);
  }

  get count() { return this.mobs.length; }

  update(dt, playerPos, daylight) {
    // Spawning: daytime only, capped, on a timer.
    this.spawnT -= dt;
    if (this.spawnT <= 0) {
      this.spawnT = SPAWN_INTERVAL;
      if (daylight > 0.45 && this.mobs.length < MAX_MOBS) this.spawnOne(playerPos);
    }

    for (const mob of [...this.mobs]) {
      mob.update(dt, this.world);
      const far = Math.hypot(
        mob.position.x - playerPos.x, mob.position.z - playerPos.z) > DESPAWN_RADIUS;
      if (mob.remove || far) {
        this.scene.remove(mob.group);
        this.mobs.splice(this.mobs.indexOf(mob), 1);
      }
    }
  }

  // Try to place one Blop on natural ground 16-32 blocks from the player.
  spawnOne(playerPos) {
    for (let attempt = 0; attempt < 24; attempt++) {
      const ang = this._rnd() * Math.PI * 2;
      const rad = 16 + this._rnd() * 16;
      const x = Math.floor(playerPos.x + Math.cos(ang) * rad);
      const z = Math.floor(playerPos.z + Math.sin(ang) * rad);

      // Topmost solid block in the column.
      let y = -1;
      for (let sy = WORLD_HEIGHT - 2; sy > 1; sy--) {
        if (isSolid(this.world.getBlock(x, sy, z))) { y = sy; break; }
      }
      if (y < 0) continue;
      const surface = this.world.getBlock(x, y, z);
      if (surface === BEDROCK || surface === WATER || isPlant(surface)) continue;
      // Needs two blocks of headroom.
      if (this.world.getBlock(x, y + 1, z) !== AIR || this.world.getBlock(x, y + 2, z) !== AIR) continue;

      const mob = new Mob(x + 0.5, y + 1, z + 0.5, this._rnd);
      this.scene.add(mob.group);
      this.mobs.push(mob);
      this.particles.burst(x + 0.5, y + 1.4, z + 0.5, mob.colorHex, 10);
      if (this.audio) this.audio.mobVoice();
      return mob;
    }
    return null;
  }

  // Raycast against mob hitboxes; returns the closest mob hit, or null.
  attackRay(origin, direction, maxDist = 4) {
    let best = null, bestT = Infinity;
    for (const mob of this.mobs) {
      const t = rayAABB(origin, direction, mob.aabbMin(), mob.aabbMax());
      if (t !== null && t < bestT && t <= maxDist) { bestT = t; best = mob; }
    }
    return best;
  }

  // Apply damage to a mob (called by main.js when the player hits one).
  hurt(mob, damage, dirX, dirZ) {
    mob.hurt(damage, dirX, dirZ);
    if (this.audio) this.audio.mobVoice(mob.remove);
    if (mob.remove) {
      this.particles.burst(
        mob.position.x, mob.position.y + 0.5, mob.position.z, mob.colorHex, 18);
      this.scene.remove(mob.group);
      const i = this.mobs.indexOf(mob);
      if (i >= 0) this.mobs.splice(i, 1);
    }
  }
}