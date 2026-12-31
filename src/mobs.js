// ---------------------------------------------------------------------------
// Mobs & creatures: the passive "Blop" (a small blocky creature that wanders
// the grassy surface during the day) and — since Piece M1 — the hostile
// "Krag" (see krags.js: a darkness-hunting melee beast that spawns on the
// night surface and in unlit caves). This file owns the shared MobManager:
// spawning, the per-frame update loop, attack raycasts and damage.
//
// Each Blop is a rigged box creature: a spotted-fur body with countershading
// (dark back, light belly), a head with ears and a face drawn ONLY on its
// front (-Z) face, a wagging tail, and four swinging legs. It blinks, its
// ears twitch, its body bounces per step, and when idle it turns its head to
// look at a nearby player. Fur is procedural pixel art (grain + spots +
// speckles) in the same style as the block atlas; six natural color variants.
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
import { Boss } from './boss.js';
import {
  Krag, MAX_KRAG, KRAG_SPAWN_INTERVAL, KRAG_NIGHT_THRESHOLD, KRAG_ATTACK_CD,
} from './krags.js';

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

// HSL helper: clamp + format. All creature pigments go through this so the
// variants stay in a believable range.
function hslStr(c, dl = 0, ds = 0) {
  const s = Math.max(0, Math.min(1, c.s + ds));
  const l = Math.max(0.04, Math.min(0.96, c.l + dl));
  return `hsl(${c.h}, ${Math.round(s * 100)}%, ${Math.round(l * 100)}%)`;
}

function newTile() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 16;
  return canvas;
}

function tileTexture(canvas) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// Fur base: per-pixel grain + organic darker spots + bright speckles — the
// same layered recipe the block atlas uses, so creatures read as the same
// "family" of pixel art as the world instead of flat noise.
function paintFur(ctx, col, rnd, spots = 5) {
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      ctx.fillStyle = hslStr(col, (rnd() - 0.5) * 0.09);
      ctx.fillRect(x, y, 1, 1);
    }
  }
  const spotCol = { h: col.h, s: Math.min(1, col.s + 0.08), l: col.l - 0.09 };
  for (let i = 0; i < spots; i++) {
    const cx = (rnd() * 16) | 0, cy = (rnd() * 16) | 0;
    const n = 2 + ((rnd() * 4) | 0);
    for (let k = 0; k < n; k++) {
      const ox = cx + ((rnd() * 3) | 0) - 1;
      const oy = cy + ((rnd() * 3) | 0) - 1;
      ctx.fillStyle = hslStr(spotCol, (rnd() - 0.5) * 0.05);
      ctx.fillRect(((ox % 16) + 16) % 16, ((oy % 16) + 16) % 16, 1, 1);
    }
  }
  for (let i = 0; i < 5; i++) {
    ctx.fillStyle = hslStr(col, 0.1);
    ctx.fillRect((rnd() * 16) | 0, (rnd() * 16) | 0, 1, 1);
  }
}

// Face details drawn on top of a copy of the head-fur tile. Eyes: 4x4 white
// sclera, 2x2 dark pupil with a bright glint, plus a small smile. The closed
// variant swaps the eyes for content-shaped lids (used for blinking).
function paintFaceOpen(ctx) {
  ctx.fillStyle = '#f4f4f0';
  ctx.fillRect(3, 6, 4, 4);
  ctx.fillRect(9, 6, 4, 4);
  ctx.fillStyle = '#26262e';
  ctx.fillRect(4, 7, 2, 2);
  ctx.fillRect(10, 7, 2, 2);
  ctx.fillStyle = '#f4f4f0';
  ctx.fillRect(4, 7, 1, 1);
  ctx.fillRect(10, 7, 1, 1);
  ctx.fillStyle = '#26262e';
  ctx.fillRect(6, 12, 1, 1);
  ctx.fillRect(9, 12, 1, 1);
  ctx.fillRect(7, 13, 2, 1);
}

function paintFaceClosed(ctx) {
  ctx.fillStyle = '#26262e';
  ctx.fillRect(3, 8, 1, 1); ctx.fillRect(5, 8, 1, 1); ctx.fillRect(4, 9, 1, 1);
  ctx.fillRect(9, 8, 1, 1); ctx.fillRect(11, 8, 1, 1); ctx.fillRect(10, 9, 1, 1);
  ctx.fillRect(6, 12, 1, 1);
  ctx.fillRect(9, 12, 1, 1);
  ctx.fillRect(7, 13, 2, 1);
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
    this.kind = 'blop';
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

    // --- rig: body + head (with ears) + tail + 4 legs, origin at the feet ---
    const v = BLOB_VARIANTS[Math.floor(rnd() * BLOB_VARIANTS.length)];
    this.colorHex = new THREE.Color().setHSL(v.h / 360, v.s, v.l).getHex();
    // Countershading: darker back on top, light belly below, mid-tone spotted
    // fur on the sides — the classic prey-animal shading that makes a blocky
    // body read as a creature instead of a painted box.
    const bodyCol = { h: v.h, s: v.s, l: v.l };
    const headCol = { h: v.h, s: Math.min(1, v.s + 0.04), l: Math.min(0.85, v.l + 0.06) };
    const darkCol = { h: v.h, s: Math.min(1, v.s + 0.06), l: Math.max(0.28, v.l - 0.14) };
    const backCol = { h: v.h, s: Math.min(1, v.s + 0.05), l: Math.max(0.2, v.l - 0.10) };
    const bellyCol = { h: v.h, s: Math.max(0, v.s - 0.12), l: Math.min(0.9, v.l + 0.16) };

    const lambert = (map) => new THREE.MeshLambertMaterial({ map });
    const furMat = (col, spots) => {
      const cv = newTile();
      paintFur(cv.getContext('2d'), col, rnd, spots);
      return lambert(tileTexture(cv));
    };

    const matSide = furMat(bodyCol, 5);
    const matBack = furMat(backCol, 3);
    const matBelly = furMat(bellyCol, 1);
    const matDark = furMat(darkCol, 2); // legs, ears, tail

    // Head: plain fur on every face EXCEPT the front (-Z, material index 5),
    // which gets the face tile — no more eyes on the back of the head. The
    // face is drawn on a copy of the head-fur tile so it blends in.
    const headFurCv = newTile();
    paintFur(headFurCv.getContext('2d'), headCol, rnd, 3);
    const matHeadPlain = lambert(tileTexture(headFurCv));
    const faceOpenCv = newTile();
    faceOpenCv.getContext('2d').drawImage(headFurCv, 0, 0);
    paintFaceOpen(faceOpenCv.getContext('2d'));
    const faceClosedCv = newTile();
    faceClosedCv.getContext('2d').drawImage(headFurCv, 0, 0);
    paintFaceClosed(faceClosedCv.getContext('2d'));
    this.texFaceOpen = tileTexture(faceOpenCv);
    this.texFaceClosed = tileTexture(faceClosedCv);
    const matFace = lambert(this.texFaceOpen);
    this.matFace = matFace;

    this.materials = [matSide, matBack, matBelly, matDark, matHeadPlain, matFace];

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

    // Body: [right, left, top, bottom, back, chest] — spotted fur on the
    // sides, dark back on top, light belly underneath.
    const body = new THREE.Mesh(
      new THREE.BoxGeometry(0.55, 0.4, 0.8),
      [matSide, matSide, matBack, matBelly, matSide, matSide]
    );
    body.position.y = 0.55;
    group.add(body);

    // Head at the front (-Z, matching the player's facing convention). The
    // face tile only goes on the -Z face (material index 5).
    const head = new THREE.Mesh(
      new THREE.BoxGeometry(0.42, 0.42, 0.42),
      [matHeadPlain, matHeadPlain, matHeadPlain, matHeadPlain, matHeadPlain, matFace]
    );
    head.position.set(0, 0.8, -0.5);
    group.add(head);
    this.head = head;

    // Ears: small dark wedges on top of the head, tilted outward.
    const earGeo = new THREE.BoxGeometry(0.1, 0.16, 0.08);
    const earL = new THREE.Mesh(earGeo, matDark);
    earL.position.set(0.13, 1.06, -0.5);
    earL.rotation.z = -0.18;
    const earR = new THREE.Mesh(earGeo, matDark);
    earR.position.set(-0.13, 1.06, -0.5);
    earR.rotation.z = 0.18;
    group.add(earL, earR);
    this.earL = earL;
    this.earR = earR;

    // Tail: short blocky tail on a pivot at the rear of the body (wags).
    this.tailPivot = new THREE.Group();
    this.tailPivot.position.set(0, 0.62, 0.4);
    const tail = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.09, 0.24), matDark);
    tail.position.z = 0.12;
    this.tailPivot.add(tail);
    group.add(this.tailPivot);
    this.tailPhase = rnd() * 6;

    // Blink / ear-twitch / look-at state.
    this.blinkT = 1.5 + rnd() * 4;
    this.blinking = false;
    this.earT = 2 + rnd() * 5;
    this.earFlick = 0;
    this.headYaw = 0;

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

  update(dt, world, playerPos) {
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
    this._animate(dt, playerPos);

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

  _animate(dt, playerPos) {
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

    // Body bounce: a small hop per step while walking, so the gait reads as
    // bouncy rather than a smooth slide.
    this.group.position.copy(this.position);
    this.group.position.y += Math.abs(Math.sin(this.walkPhase)) * 0.03 * this.swingAmp;

    // Head: bobs twice per step while walking; tilts curiously when idle.
    this.head.position.y = 0.8 + Math.sin(this.walkPhase * 2) * 0.02 * this.swingAmp;
    this.head.rotation.z = this.state === 'idle' && this.knockbackT <= 0
      ? Math.sin(this.walkPhase * 0.5) * 0.08
      : 0;

    // Look-at: when idle and the player is close, the head turns toward them
    // (clamped to a natural neck range) so Blops feel aware of you.
    let lookYaw = 0;
    if (playerPos && this.state === 'idle' && this.knockbackT <= 0) {
      const dx = playerPos.x - this.position.x;
      const dz = playerPos.z - this.position.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 0.5 && dist < 8) {
        // World-space angle to the player, relative to where the body faces.
        const worldAngle = Math.atan2(-dx, -dz);
        let rel = worldAngle - this.yaw;
        while (rel > Math.PI) rel -= Math.PI * 2;
        while (rel < -Math.PI) rel += Math.PI * 2;
        lookYaw = Math.max(-0.9, Math.min(0.9, rel));
      }
    }
    this.headYaw += (lookYaw - this.headYaw) * Math.min(1, dt * 6);
    this.head.rotation.y = this.headYaw;

    // Tail wag: gentle at rest, livelier on the move.
    this.tailPhase += dt * (this.state === 'walk' ? 10 : 4);
    this.tailPivot.rotation.x = -0.5 + Math.sin(this.tailPhase) * (0.15 + 0.25 * this.swingAmp);
    this.tailPivot.rotation.y = Math.sin(this.tailPhase * 0.7) * 0.3 * this.swingAmp;

    // Blinking: swap the face tile to the closed-lid variant for ~0.12 s.
    this.blinkT -= dt;
    if (this.blinking) {
      if (this.blinkT <= 0) {
        this.blinking = false;
        this.blinkT = 1.5 + Math.random() * 4;
        this.matFace.map = this.texFaceOpen;
      }
    } else if (this.blinkT <= 0) {
      this.blinking = true;
      this.blinkT = 0.12;
      this.matFace.map = this.texFaceClosed;
    }

    // Ear twitch: an occasional quick flick of one ear.
    this.earT -= dt;
    if (this.earT <= 0) {
      this.earT = 2 + Math.random() * 5;
      this.earFlick = 0.3;
      this._flickEar = Math.random() < 0.5 ? this.earL : this.earR;
      this._flickBase = this._flickEar.rotation.z;
    }
    if (this.earFlick > 0 && this._flickEar) {
      this.earFlick -= dt;
      const k = Math.max(0, this.earFlick / 0.3);
      this._flickEar.rotation.z = this._flickBase + Math.sin(this.earFlick * 40) * 0.3 * k;
    }

    // Red hit-flash on every material, decaying over 0.3 s.
    if (this.flashT > 0) {
      this.flashT -= dt;
      const k = Math.max(0, this.flashT / 0.3) * 0.7;
      for (const m of this.materials) m.emissive.setRGB(k, 0, 0);
    }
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

    // Hostile mobs (Piece M1): the Krag. main.js sets `hostileMobs = false`
    // in creative worlds (creative is peaceful — no Krags at all).
    this.hostileMobs = true;
    this.kragSpawnT = 4; // first Krag attempt comes a little after start
    // Callbacks (set by main.js):
    this.onPlayerMelee = null; // (krag) => void — damage + knock back the player
    this.onBossMelee = null;   // (boss) => void — the Gate Warden's swipe lands
    this.onMobDeath = null;    // (mob) => void — roll drops (Krag hide/claw)
  }

  get count() { return this.mobs.length; }

  update(dt, playerPos, daylight) {
    // Spawning: daytime only, capped, on a timer.
    this.spawnT -= dt;
    if (this.spawnT <= 0) {
      this.spawnT = SPAWN_INTERVAL;
      if (daylight > 0.45 && this.mobs.length < MAX_MOBS) this.spawnOne(playerPos);
    }

    // Krag spawning (Piece M1): night surface + unlit caves, capped separately.
    if (this.hostileMobs) {
      this.kragSpawnT -= dt;
      if (this.kragSpawnT <= 0) {
        this.kragSpawnT = KRAG_SPAWN_INTERVAL;
        let krags = 0;
        for (const m of this.mobs) if (m.kind === 'krag') krags++;
        if (krags < MAX_KRAG) this.spawnKrag(playerPos, daylight);
      }
    }

    for (const mob of [...this.mobs]) {
      mob.update(dt, this.world, playerPos);
      // Krag melee: in reach + off cooldown + aggroed -> hit the player.
      if (mob.kind === 'krag' && mob.wantsMelee(playerPos)) {
        mob.attackT = KRAG_ATTACK_CD;
        mob.attackAnimT = 0.35;
        if (this.onPlayerMelee) this.onPlayerMelee(mob);
      }
      // The boss never despawns by distance — the player fights it at the
      // Ruined Gate, and walking away mid-fight must not delete it. Other mobs
      // despawn when the player is far.
      const far = mob.kind !== 'boss' && Math.hypot(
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

  // Try to place one Krag near the player (Piece M1). Two routes:
  //   1) night surface — natural ground 14-28 blocks out, never on a
  //      torch-lit spot (block light >= 8 blocks the spawn);
  //   2) unlit cave pocket — any time of day, truly dark air pocket
  //      (getLight <= 1: no skylight, no torch light).
  spawnKrag(playerPos, daylight) {
    if (daylight < KRAG_NIGHT_THRESHOLD) {
      for (let attempt = 0; attempt < 24; attempt++) {
        const ang = this._rnd() * Math.PI * 2;
        const rad = 14 + this._rnd() * 14;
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
        // Torch-lit spot: no spawn (light is the keep-out).
        if (this.world.getBlockLight(x, y + 1, z) >= 8) continue;

        return this._placeKrag(x + 0.5, y + 1, z + 0.5);
      }
    }
    // Unlit cave pocket: sample dark air pockets with a solid floor.
    for (let attempt = 0; attempt < 40; attempt++) {
      const ang = this._rnd() * Math.PI * 2;
      const rad = 10 + this._rnd() * 18;
      const x = Math.floor(playerPos.x + Math.cos(ang) * rad);
      const z = Math.floor(playerPos.z + Math.sin(ang) * rad);
      const y = 3 + Math.floor(this._rnd() * 30); // cave band
      if (this.world.getBlock(x, y, z) !== AIR) continue;
      if (!isSolid(this.world.getBlock(x, y - 1, z))) continue;
      if (this.world.getBlock(x, y + 1, z) !== AIR) continue;
      if (this.world.getLight(x, y, z) > 1) continue; // must be unlit
      return this._placeKrag(x + 0.5, y + 1, z + 0.5);
    }
    return null;
  }

  _placeKrag(x, y, z) {
    const krag = new Krag(x, y, z, this._rnd);
    this.scene.add(krag.group);
    this.mobs.push(krag);
    this.particles.burst(x, y + 0.8, z, krag.colorHex, 12);
    if (this.audio) this.audio.kragVoice();
    return krag;
  }

  // Spawn the final boss (Piece M5b) at the Ruined Gate altar. The boss starts
  // sunken below the altar; main.js calls boss.summon() to begin the rise.
  // Returns the Boss instance (or null if one is already active).
  spawnBoss(x, y, z) {
    for (const m of this.mobs) if (m.kind === 'boss') return null;
    const boss = new Boss(x, y, z, this._rnd);
    // Wire the Warden's swipe back to main.js (damages + knocks back the
    // player) and give it the audio engine for the telegraph whoosh.
    boss.onStrike = () => { if (this.onBossMelee) this.onBossMelee(boss); };
    boss.audio = this.audio || null;
    this.scene.add(boss.group);
    this.mobs.push(boss);
    if (this.audio) this.audio.bossSummon();
    return boss;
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
    if (this.audio) {
      if (mob.kind === 'krag') this.audio.kragVoice(mob.remove);
      else this.audio.mobVoice(mob.remove);
    }
    if (mob.remove) {
      this.particles.burst(
        mob.position.x, mob.position.y + 0.5, mob.position.z, mob.colorHex, 18);
      this.scene.remove(mob.group);
      const i = this.mobs.indexOf(mob);
      if (i >= 0) this.mobs.splice(i, 1);
      if (this.onMobDeath) this.onMobDeath(mob);
    }
  }
}