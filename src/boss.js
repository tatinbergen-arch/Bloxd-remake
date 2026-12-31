// ---------------------------------------------------------------------------
// The Gate Warden — the final boss (Piece M5).
//
// Original design: a giant floating construct of detached obsidian segments
// bound together by violet rune-energy. It has no legs — it hovers. A heavy
// angular core carries a glowing rune heart; a crown-head floats above it
// ringed by orbiting shards; two massive detached arm-assembly hang at its
// sides; a halo of small rune-blocks circles the core; tapered obsidian
// fragments drift beneath. It is the guardian of the Ruined Gate.
//
// M5c1 scope (this piece): phase-1 melee combat — the Warden guards the gate,
// aggos + chases + swipes at a nearby player (windup → slam → recover, with a
// leash so the fight stays at the gate), and gives up + drifts home when the
// player runs far. It hovers over the terrain while chasing. The on-screen
// health bar is driven by main.js. Phase 2 (projectiles + minor Krags) and
// phase 3 (enrage) land in M5c2. The boss is registered in MobManager.mobs so
// player pokes (attackRay + hurt) work unchanged, but MobManager must NOT
// despawn it when the player walks away (see the `kind === 'boss'` guard).
//
// The boss is transient like every other mob — it is NOT saved. Whether it has
// been defeated (and how many times it has been re-summoned) is persisted with
// the world save (M5d).
// ---------------------------------------------------------------------------

import * as THREE from 'three';
import { terrainHeight } from './world.js';

export const BOSS_HP = 180;              // "hard" tuning (user, Dec 31)
export const RISE_DURATION = 2.6;        // seconds for the summon rise
export const BOSS_MELEE_DAMAGE = 8;      // 4 hearts per swipe (hard)

// --- combat tuning (M5c1 — phase 1 melee) ----------------------------------
const BOSS_SPEED = 3.6;        // chase speed (player runs 5.2 — presses but is kiteable)
const AGGRO_RANGE = 26;        // the Warden notices the player within this
const DISENGAGE_RANGE = 46;    // ...and gives up / returns to the gate beyond this
const LEASH_RANGE = 34;        // never chases further than this from its anchor
const SWIPE_RANGE = 4.4;       // starts a swipe when the player is within this
const SWIPE_CD = 2.0;          // seconds between swipes
const HOVER_OFFSET = 1.8;      // feet hover this far above the ground in combat
const WINDUP_DUR = 0.45;       // telegraph — arms raise and pull back
const STRIKE_DUR = 0.22;       // the slam itself (the hit lands at its start)
const RECOVER_DUR = 0.5;       // arms return to the hanging pose

// --- procedural textures (same pixel-art family as the block atlas) ---------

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

function hsl(c, dl = 0) {
  const l = Math.max(0.02, Math.min(0.98, c.l + dl));
  return `hsl(${c.h}, ${Math.round(c.s * 100)}%, ${Math.round(l * 100)}%)`;
}

// Obsidian plating: near-black violet base with fine grain, angular darker
// facets, lighter worn edges, and a few faint violet rune-veins.
function paintObsidian(ctx, rnd, base, veinCol) {
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      ctx.fillStyle = hsl(base, (rnd() - 0.5) * 0.05);
      ctx.fillRect(x, y, 1, 1);
    }
  }
  // Angular darker facets (broken diagonal shards).
  for (let i = 0; i < 5; i++) {
    let x = (rnd() * 16) | 0;
    let y = (rnd() * 16) | 0;
    const dark = { h: base.h, s: base.s, l: Math.max(0.02, base.l - 0.07) };
    for (let s = 0; s < 5 + rnd() * 5; s++) {
      ctx.fillStyle = hsl(dark, (rnd() - 0.5) * 0.03);
      ctx.fillRect(x & 15, y & 15, 1, 1);
      if (rnd() < 0.5) x += rnd() < 0.5 ? -1 : 1;
      y += 1;
    }
  }
  // Faint violet rune-veins (a couple of jagged glowing lines).
  for (let i = 0; i < 2; i++) {
    let x = (rnd() * 16) | 0;
    for (let y = 0; y < 16; y++) {
      if (rnd() < 0.55) {
        ctx.fillStyle = veinCol;
        ctx.globalAlpha = 0.5 + rnd() * 0.3;
        ctx.fillRect(x & 15, y, 1, 1);
        ctx.globalAlpha = 1;
      }
      if (rnd() < 0.3) x = (((x + (rnd() < 0.5 ? -1 : 1)) % 16) + 16) % 16;
    }
  }
}

// --- the Gate Warden ---------------------------------------------------------

export class Boss {
  constructor(x, y, z, rnd) {
    this.kind = 'boss';
    this.position = new THREE.Vector3(x, y - 7, z); // feet — starts sunken below the altar
    this.velocity = new THREE.Vector3();
    this.yaw = 0;
    this.hp = BOSS_HP;
    this.maxHp = BOSS_HP;
    this.remove = false;

    // Summon state: 'sunken' (below the altar) -> 'rising' -> 'idle'.
    this.state = 'sunken';
    this.riseT = 0;          // 0..RISE_DURATION while rising
    this.targetY = y;        // where it settles once risen (the altar surface)

    // Idle animation state.
    this.bobPhase = rnd() * Math.PI * 2;
    this.haloAngle = rnd() * Math.PI * 2;
    this.eyePulse = rnd() * 6;
    this.corePulse = rnd() * 6;
    this.driftPhase = rnd() * Math.PI * 2;

    // Hit feedback.
    this.flashT = 0;
    this.knockbackT = 0;
    this.knockbackV = { x: 0, z: 0 };

    // Combat state (M5c1 — phase 1 melee). `anchor` is where it was summoned
    // (the gate altar): the Warden guards it and never chases past the leash.
    this.anchor = { x, z };
    this.combat = false;       // true while actively hunting the player
    this.facingYaw = 0;        // smoothed yaw — the construct faces the player
    this.attackPhase = null;   // null | 'windup' | 'strike' | 'recover'
    this.attackT = 0;
    this.attackCd = 0;         // swipe cooldown
    this.onStrike = null;      // (boss) => void — set by MobManager (hurts player)
    this.audio = null;         // set by MobManager (swipe whoosh)

    // --- palette: obsidian + violet rune-energy ------------------------------
    const base = { h: 255, s: 0.16, l: 0.17 };
    const vein = 'hsl(276, 70%, 55%)';
    this.colorHex = new THREE.Color().setHSL(276 / 360, 0.65, 0.55).getHex();

    const lambert = (map) => new THREE.MeshLambertMaterial({ map });
    const obsMat = (dl) => {
      const cv = newTile();
      paintObsidian(cv.getContext('2d'), rnd,
        { h: base.h, s: base.s, l: base.l + dl }, vein);
      return lambert(tileTexture(cv));
    };

    this.matObs = obsMat(0);
    this.matDark = obsMat(-0.05);
    this.matLight = obsMat(0.06);
    // Glowing rune materials (MeshBasic = unlit = reads as emissive).
    this.matRune = new THREE.MeshBasicMaterial({ color: 0xac62e0 });
    this.matEye = new THREE.MeshBasicMaterial({ color: 0xd08cff });

    // Materials that flash red when hit.
    this.flashMats = [this.matObs, this.matDark, this.matLight];

    const group = new THREE.Group();

    // --- Core (torso): heavy angular obsidian block with a rune heart --------
    this.core = new THREE.Group();
    this.core.position.set(0, 2.1, 0);
    const body = new THREE.Mesh(
      new THREE.BoxGeometry(1.3, 1.5, 0.9),
      [this.matObs, this.matObs, this.matDark, this.matObs, this.matObs, this.matObs]
    );
    this.core.add(body);
    // Shoulder plates (angular wedges top-left/top-right).
    const plateGeo = new THREE.BoxGeometry(0.5, 0.3, 0.7);
    const plateL = new THREE.Mesh(plateGeo, this.matLight);
    plateL.position.set(0.72, 0.62, 0);
    plateL.rotation.z = -0.35;
    const plateR = plateL.clone();
    plateR.position.x = -0.72;
    plateR.rotation.z = 0.35;
    this.core.add(plateL, plateR);
    // Rune heart: a glowing violet block inset in the chest front (-Z face).
    this.runeCore = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.46, 0.12), this.matRune);
    this.runeCore.position.set(0, 0.05, -0.48);
    this.core.add(this.runeCore);
    group.add(this.core);

    // --- Crown (head): floats above the core with a visible gap --------------
    this.crown = new THREE.Group();
    this.crown.position.set(0, 3.5, 0);
    const head = new THREE.Mesh(
      new THREE.BoxGeometry(0.85, 0.62, 0.72),
      [this.matObs, this.matObs, this.matLight, this.matDark, this.matObs, this.matObs]
    );
    this.crown.add(head);
    // Glowing eyes on the front (-Z) face.
    const eyeGeo = new THREE.BoxGeometry(0.16, 0.1, 0.06);
    this.eyeL = new THREE.Mesh(eyeGeo, this.matEye);
    this.eyeL.position.set(0.2, 0.05, -0.38);
    this.eyeR = new THREE.Mesh(eyeGeo, this.matEye);
    this.eyeR.position.set(-0.2, 0.05, -0.38);
    this.crown.add(this.eyeL, this.eyeR);
    // Three crown shards floating above the head (they bob independently).
    this.shards = [];
    const shardGeo = new THREE.BoxGeometry(0.16, 0.3, 0.16);
    for (let i = 0; i < 3; i++) {
      const shard = new THREE.Mesh(shardGeo, this.matRune);
      const a = (i / 3) * Math.PI * 2;
      shard.position.set(Math.cos(a) * 0.3, 0.62, Math.sin(a) * 0.3);
      shard.rotation.y = a;
      this.crown.add(shard);
      this.shards.push(shard);
    }
    group.add(this.crown);

    // --- Arms: massive detached assemblies hanging at the sides --------------
    // Each arm is a pivot group at the shoulder so M5c can swing it for melee.
    const mkArm = (side) => {
      const pivot = new THREE.Group();
      pivot.position.set(side * 1.05, 2.5, 0);
      const shoulder = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.42, 0.5), this.matLight);
      pivot.add(shoulder);
      const upper = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.62, 0.38), this.matObs);
      upper.position.y = -0.5;
      pivot.add(upper);
      const forearm = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.55, 0.44), this.matDark);
      forearm.position.y = -1.05;
      pivot.add(forearm);
      // Clawed fist: a block + three downward claw cones.
      const fist = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.3, 0.48), this.matObs);
      fist.position.y = -1.45;
      pivot.add(fist);
      const clawGeo = new THREE.ConeGeometry(0.07, 0.24, 4);
      for (let c = -1; c <= 1; c++) {
        const claw = new THREE.Mesh(clawGeo, this.matLight);
        claw.position.set(c * 0.13, -1.66, -0.1);
        claw.rotation.x = Math.PI;
        pivot.add(claw);
      }
      group.add(pivot);
      return pivot;
    };
    this.armL = mkArm(1);
    this.armR = mkArm(-1);

    // --- Halo: a ring of small rune-blocks orbiting the core -----------------
    this.halo = new THREE.Group();
    this.halo.position.set(0, 2.1, 0);
    const runeBlockGeo = new THREE.BoxGeometry(0.14, 0.14, 0.14);
    this.haloBlocks = [];
    for (let i = 0; i < 8; i++) {
      const b = new THREE.Mesh(runeBlockGeo, this.matRune);
      const a = (i / 8) * Math.PI * 2;
      b.position.set(Math.cos(a) * 1.15, 0, Math.sin(a) * 1.15);
      this.halo.add(b);
      this.haloBlocks.push(b);
    }
    group.add(this.halo);

    // --- Lower fragments: tapered obsidian pieces drifting beneath -----------
    this.fragments = [];
    const fragGeo = new THREE.BoxGeometry(0.5, 0.5, 0.5);
    for (let i = 0; i < 3; i++) {
      const frag = new THREE.Mesh(fragGeo, i === 1 ? this.matLight : this.matDark);
      const a = (i / 3) * Math.PI * 2 + 0.5;
      frag.position.set(Math.cos(a) * 0.5, 0.7 + i * 0.12, Math.sin(a) * 0.5);
      frag.rotation.set(0.3, a, 0.2);
      frag.scale.setScalar(1 - i * 0.22);
      group.add(frag);
      this.fragments.push(frag);
    }

    this.group = group;
    // Start sunken: the whole construct sits below the altar until summoned.
    group.position.set(x, y - 7, z);
  }

  // Attack hitbox — a tall column covering the whole construct.
  aabbMin() {
    return { x: this.position.x - 1.1, y: this.position.y, z: this.position.z - 1.1 };
  }
  aabbMax() {
    return { x: this.position.x + 1.1, y: this.position.y + 4.2, z: this.position.z + 1.1 };
  }

  // Begin the summon rise (called by main.js when the player triggers the gate).
  summon() {
    if (this.state !== 'sunken') return;
    this.state = 'rising';
    this.riseT = 0;
  }

  hurt(damage, dirX, dirZ) {
    if (this.remove) return;
    this.hp -= damage;
    // A giant construct barely flinches: tiny knockback, brief flash.
    this.knockbackT = 0.12;
    const len = Math.hypot(dirX, dirZ) || 1;
    this.knockbackV.x = (dirX / len) * 0.6;
    this.knockbackV.z = (dirZ / len) * 0.6;
    this.flashT = 0.2;
    if (this.hp <= 0) this.remove = true;
  }

  update(dt, world, playerPos) {
    if (this.state === 'rising') {
      this.riseT += dt;
      const t = Math.min(1, this.riseT / RISE_DURATION);
      // easeOutCubic — fast rise that settles gently.
      const e = 1 - Math.pow(1 - t, 3);
      this.position.y = (this.targetY - 7) + e * 7;
      if (t >= 1) {
        this.state = 'idle';
        this.position.y = this.targetY;
      }
    } else if (this.state === 'idle') {
      this._combatAI(dt, world, playerPos);
    }

    // Knockback shove (horizontal).
    if (this.knockbackT > 0) {
      this.knockbackT -= dt;
      this.position.x += this.knockbackV.x * dt;
      this.position.z += this.knockbackV.z * dt;
    }

    this._animate(dt);
    this.group.position.copy(this.position);
    this.group.rotation.y = this.facingYaw;
  }

  // Phase-1 melee AI (M5c1): guard the anchor, aggro + chase + swipe when the
  // player is close, give up and drift home when they run far. Hover altitude
  // tracks the terrain so the construct floats over whatever it crosses.
  _combatAI(dt, world, playerPos) {
    const dx = playerPos.x - this.position.x;
    const dz = playerPos.z - this.position.z;
    const dist = Math.hypot(dx, dz);

    // Aggro / disengage.
    if (!this.combat && dist < AGGRO_RANGE) {
      this.combat = true;
      this.attackCd = 0.6; // a beat before the first swipe lands
    } else if (this.combat && dist > DISENGAGE_RANGE) {
      this.combat = false;
      this.attackPhase = null;
      this.attackCd = 0;
    }

    // Face the player (smooth yaw). The construct's front is -Z.
    const targetYaw = Math.atan2(-dx, -dz);
    this.facingYaw = this._lerpAngle(this.facingYaw, targetYaw, dt * 4);

    // Movement.
    let moveX = 0, moveZ = 0;
    if (this.combat) {
      // Chase — but leash to the anchor so the fight stays at the gate.
      if (dist > SWIPE_RANGE * 0.7) {
        const nx = dx / (dist || 1), nz = dz / (dist || 1);
        const npx = this.position.x + nx * BOSS_SPEED * dt;
        const npz = this.position.z + nz * BOSS_SPEED * dt;
        const dAnchor = Math.hypot(npx - this.anchor.x, npz - this.anchor.z);
        if (dAnchor <= LEASH_RANGE) { moveX = nx * BOSS_SPEED; moveZ = nz * BOSS_SPEED; }
      }
      if (this.attackPhase) { moveX *= 0.3; moveZ *= 0.3; } // committed to a swing
    } else {
      // Guard: drift back toward the anchor if it wandered off.
      const ax = this.anchor.x - this.position.x;
      const az = this.anchor.z - this.position.z;
      const aDist = Math.hypot(ax, az);
      if (aDist > 1.5) {
        moveX = (ax / aDist) * BOSS_SPEED * 0.8;
        moveZ = (az / aDist) * BOSS_SPEED * 0.8;
      }
    }
    this.position.x += moveX * dt;
    this.position.z += moveZ * dt;

    // Hover altitude: feet hover above the terrain (smoothly). At the gate the
    // terrain equals baseY, so this blends seamlessly with the rise.
    const groundY = terrainHeight(
      Math.floor(this.position.x), Math.floor(this.position.z), world.seed);
    this.bobPhase += dt * 1.4;
    const hoverY = groundY + HOVER_OFFSET + Math.sin(this.bobPhase) * 0.12;
    this.position.y += (hoverY - this.position.y) * Math.min(1, dt * 3);

    // Attack timing.
    if (this.attackCd > 0) this.attackCd -= dt;
    if (this.attackPhase === null) {
      if (this.combat && this.attackCd <= 0 && dist < SWIPE_RANGE) {
        this.attackPhase = 'windup';
        this.attackT = 0;
        if (this.audio) this.audio.bossSwipe(); // telegraph whoosh
      }
    } else {
      this.attackT += dt;
      if (this.attackPhase === 'windup' && this.attackT >= WINDUP_DUR) {
        this.attackPhase = 'strike';
        this.attackT = 0;
        this._tryStrike(dx, dz, dist);
      } else if (this.attackPhase === 'strike' && this.attackT >= STRIKE_DUR) {
        this.attackPhase = 'recover';
        this.attackT = 0;
      } else if (this.attackPhase === 'recover' && this.attackT >= RECOVER_DUR) {
        this.attackPhase = null;
        this.attackT = 0;
        this.attackCd = SWIPE_CD;
      }
    }
  }

  // The moment of the slam: hit only if the player is still close AND in front.
  _tryStrike(dx, dz, dist) {
    if (dist > SWIPE_RANGE + 0.8) return; // they stepped out of range
    const fx = -Math.sin(this.facingYaw), fz = -Math.cos(this.facingYaw);
    const len = Math.hypot(dx, dz) || 1;
    if ((fx * dx + fz * dz) / len < 0.1) return; // player is behind the Warden
    if (this.onStrike) this.onStrike(this);
  }

  // Shortest-path angle lerp (wraps at ±π).
  _lerpAngle(a, b, t) {
    let d = b - a;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    return a + d * Math.min(1, t);
  }

  _animate(dt) {
    this.haloAngle += dt * 0.7;
    this.eyePulse += dt * 3;
    this.corePulse += dt * 2;
    this.driftPhase += dt;

    // Halo ring rotates; its blocks also bob slightly out of phase.
    this.halo.rotation.y = this.haloAngle;
    for (let i = 0; i < this.haloBlocks.length; i++) {
      const b = this.haloBlocks[i];
      b.position.y = Math.sin(this.driftPhase * 1.5 + i) * 0.12;
    }

    // Crown shards orbit + bob above the head.
    for (let i = 0; i < this.shards.length; i++) {
      const s = this.shards[i];
      const a = (i / 3) * Math.PI * 2 + this.driftPhase * 0.8;
      s.position.x = Math.cos(a) * 0.3;
      s.position.z = Math.sin(a) * 0.3;
      s.position.y = 0.62 + Math.sin(this.driftPhase * 2 + i * 2) * 0.08;
      s.rotation.y = a;
    }

    // Lower fragments drift in a slow counter-rotation.
    for (let i = 0; i < this.fragments.length; i++) {
      const f = this.fragments[i];
      const a = (i / 3) * Math.PI * 2 + 0.5 - this.driftPhase * 0.4;
      f.position.x = Math.cos(a) * 0.5;
      f.position.z = Math.sin(a) * 0.5;
      f.rotation.y = a + this.driftPhase * 0.3;
    }

    // Eye + rune-core pulse (scale the glow).
    const eyeScale = 1 + Math.sin(this.eyePulse) * 0.15;
    this.eyeL.scale.setScalar(eyeScale);
    this.eyeR.scale.setScalar(eyeScale);
    const coreScale = 1 + Math.sin(this.corePulse) * 0.1;
    this.runeCore.scale.setScalar(coreScale);

    // Arms: idle sway, or the swipe windup → slam → recover (M5c1). The arm
    // pivots hang at the shoulders; rotation.x swings them back (-) / forward (+).
    if (this.attackPhase === 'windup') {
      const k = Math.min(1, this.attackT / WINDUP_DUR);
      const a = -1.0 * k; // pull back
      this.armL.rotation.x = a; this.armR.rotation.x = a;
      this.armL.rotation.z = -0.08 - 0.25 * k;
      this.armR.rotation.z = 0.08 + 0.25 * k;
    } else if (this.attackPhase === 'strike') {
      const k = Math.min(1, this.attackT / STRIKE_DUR);
      const a = -1.0 + 2.4 * k; // -1.0 → +1.4: the forward slam
      this.armL.rotation.x = a; this.armR.rotation.x = a;
      this.armL.rotation.z = -0.33 + 0.25 * k;
      this.armR.rotation.z = 0.33 - 0.25 * k;
    } else if (this.attackPhase === 'recover') {
      const k = Math.min(1, this.attackT / RECOVER_DUR);
      const a = 1.4 * (1 - k); // ease back to the hanging pose
      this.armL.rotation.x = a; this.armR.rotation.x = a;
      this.armL.rotation.z = -0.08; this.armR.rotation.z = 0.08;
    } else {
      const sway = Math.sin(this.driftPhase * 1.1) * 0.06;
      this.armL.rotation.z = -0.08 + sway;
      this.armR.rotation.z = 0.08 - sway;
      this.armL.rotation.x = Math.sin(this.driftPhase * 0.9) * 0.05;
      this.armR.rotation.x = Math.sin(this.driftPhase * 0.9 + 1) * 0.05;
    }

    // Hit flash: lerp the obsidian materials toward red, then back.
    if (this.flashT > 0) {
      this.flashT -= dt;
      const k = Math.max(0, this.flashT / 0.2);
      for (const m of this.flashMats) {
        m.emissive = m.emissive || new THREE.Color();
        m.emissive.setRGB(k * 0.6, 0, 0);
      }
    } else {
      for (const m of this.flashMats) {
        if (m.emissive) m.emissive.setRGB(0, 0, 0);
      }
    }
  }
}