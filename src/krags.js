// ---------------------------------------------------------------------------
// The Krag — a hostile, darkness-hunting beast (Piece M1).
//
// Original design: a hunched, angular biped wrapped in a dark jagged coat
// (procedural pixel art — charcoal base with tattered lighter streaks and
// mineral glints), pyramid spikes cresting its spine and skull, long clawed
// arms, and two glowing amber eyes that burn in the dark. It is a physical
// melee beast with no gimmicks: it finds you in the darkness, charges, and
// hits hard.
//
// Spawning (see MobManager.spawnKrag in mobs.js):
//   - night surface (daylight below KRAG_NIGHT_THRESHOLD), never on a
//     torch-lit spot (block light >= 8 blocks the spawn)
//   - unlit cave pockets (getLight <= 1), any time of day
// Torches and shelter are the keep-out: light blocks cave spawns, and night
// is what puts them on the surface at all.
//
// Drops (rolled by main.js via MobManager.onMobDeath): Krag Hide (1-2,
// always) + Krag Claw (40%) — crafting materials for gear and, later, the
// boss summon.
//
// Mobs are transient: the Krag is NOT saved — the dark repopulates as you play.
// ---------------------------------------------------------------------------

import * as THREE from 'three';
import { WATER, isSolid } from './blocks.js';

export const KRAG_HP = 14;               // tanky: 7 bare-hand pokes (2 dmg each)
export const KRAG_MELEE_DAMAGE = 3;      // 1.5 hearts per hit
export const KRAG_REACH = 1.9;           // melee range (horizontal)
export const KRAG_DETECT = 20;           // starts hunting within this range
export const KRAG_LOSE = 30;             // gives up (de-aggros) beyond this
export const KRAG_ATTACK_CD = 1.2;       // seconds between melee hits
export const MAX_KRAG = 4;               // cap on simultaneous Krags
export const KRAG_SPAWN_INTERVAL = 6;    // seconds between spawn attempts
export const KRAG_NIGHT_THRESHOLD = 0.3; // daylight below this counts as night

const GRAVITY = 24;
const HUNT_SPEED = 2.6;   // charging (faster than a Blop's 1.6 wander)
const WANDER_SPEED = 0.9; // slow, loping patrol when nothing is aggroed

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

// Jagged coat: dark grain base + tattered vertical streaks that drift and
// jag as they fall + a few bright mineral glints. A coat, not fur — the
// streaks are angular and broken, matching the Krag's spiked silhouette.
function paintKragCoat(ctx, rnd, base, streakCol, glintCol) {
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      ctx.fillStyle = hsl(base, (rnd() - 0.5) * 0.045);
      ctx.fillRect(x, y, 1, 1);
    }
  }
  for (let i = 0; i < 6; i++) {
    let x = (rnd() * 16) | 0;
    const col = rnd() < 0.6
      ? streakCol
      : { h: base.h, s: base.s, l: Math.max(0.02, base.l - 0.06) };
    for (let y = 0; y < 16; y++) {
      if (rnd() < 0.72) {
        ctx.fillStyle = hsl(col, (rnd() - 0.5) * 0.04);
        ctx.fillRect(x, y, 1, 1);
      }
      if (rnd() < 0.3) x = (((x + (rnd() < 0.5 ? -1 : 1)) % 16) + 16) % 16;
    }
  }
  for (let i = 0; i < 4; i++) {
    ctx.fillStyle = glintCol;
    ctx.fillRect((rnd() * 16) | 0, (rnd() * 16) | 0, 1, 1);
  }
}

// Head front tile: coat + two dark sunken sockets (the glowing eye meshes sit
// just in front of them) + a jagged mouth line.
function paintKragFace(ctx, rnd, base, streakCol, glintCol) {
  paintKragCoat(ctx, rnd, base, streakCol, glintCol);
  ctx.fillStyle = 'hsl(258, 30%, 4%)';
  ctx.fillRect(3, 6, 4, 3);
  ctx.fillRect(9, 6, 4, 3);
  ctx.fillStyle = 'hsl(258, 25%, 6%)';
  ctx.fillRect(5, 12, 1, 1);
  ctx.fillRect(6, 13, 1, 1);
  ctx.fillRect(7, 12, 1, 1);
  ctx.fillRect(8, 13, 1, 1);
  ctx.fillRect(9, 12, 1, 1);
}

// --- the Krag -----------------------------------------------------------------

export class Krag {
  constructor(x, y, z, rnd) {
    this.kind = 'krag';
    this.position = new THREE.Vector3(x, y, z); // feet
    this.velocity = new THREE.Vector3();
    this.yaw = rnd() * Math.PI * 2;
    this.hp = KRAG_HP;
    this.remove = false;

    // AI state
    this.state = 'wander';
    this.aggro = false;      // locked onto the player
    this.stateT = 1 + rnd() * 2;
    this.attackT = 0;        // melee cooldown
    this.attackAnimT = 0;    // lunge animation timer
    this.walkPhase = 0;
    this.swingAmp = 0;
    this._moving = false;

    // Hit feedback
    this.knockbackT = 0;
    this.knockbackV = { x: 0, z: 0 };
    this.flashT = 0;

    // --- palette: charcoal coat with a violet tinge, amber eyes --------------
    const base = { h: 258, s: 0.16, l: 0.16 };
    const streak = { h: 252, s: 0.14, l: 0.30 };
    const glint = 'hsl(45, 30%, 55%)';
    this.colorHex = new THREE.Color().setHSL(base.h / 360, base.s, base.l + 0.08).getHex();

    const lambert = (map) => new THREE.MeshLambertMaterial({ map });
    const coatMat = (dl) => {
      const cv = newTile();
      paintKragCoat(cv.getContext('2d'), rnd,
        { h: base.h, s: base.s, l: base.l + dl }, streak, glint);
      return lambert(tileTexture(cv));
    };

    this.matCoat = coatMat(0);
    this.matDark = coatMat(-0.05); // limbs, spikes, jaw
    this.matClaw = new THREE.MeshLambertMaterial({ color: 0x9a93a8 });
    this.matEye = new THREE.MeshBasicMaterial({ color: 0xffa63e }); // unlit = glows

    // Head front tile (sockets + mouth) — only on the -Z face (material index 5).
    const faceCv = newTile();
    paintKragFace(faceCv.getContext('2d'), rnd, base, streak, glint);
    this.matFace = lambert(tileTexture(faceCv));

    // Materials that flash red when hit (all Lambert, all have emissive).
    this.flashMats = [this.matCoat, this.matDark, this.matFace, this.matClaw];

    const group = new THREE.Group();

    // Legs: pivot at the hip, thick angular shins with a clawed foot wedge.
    const legGeo = new THREE.BoxGeometry(0.17, 0.55, 0.24);
    const mkLeg = (px) => {
      const pivot = new THREE.Group();
      pivot.position.set(px, 0.55, 0);
      const mesh = new THREE.Mesh(legGeo, this.matDark);
      mesh.position.y = -0.275;
      pivot.add(mesh);
      const foot = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.08, 0.1), this.matClaw);
      foot.position.set(0, -0.55, -0.14);
      pivot.add(foot);
      group.add(pivot);
      return pivot;
    };
    this.legL = mkLeg(0.16);
    this.legR = mkLeg(-0.16);

    // Torso: hunched forward, spikes cresting the spine from neck to mid-back.
    this.torso = new THREE.Group();
    this.torso.position.set(0, 0.82, -0.06);
    this.torso.rotation.x = 0.42; // the hunch
    const body = new THREE.Mesh(
      new THREE.BoxGeometry(0.52, 0.62, 0.44),
      [this.matCoat, this.matCoat, this.matDark, this.matCoat, this.matCoat, this.matCoat]
    );
    this.torso.add(body);
    const spikeGeo = new THREE.ConeGeometry(0.07, 0.16, 4);
    for (let i = 0; i < 4; i++) {
      const spike = new THREE.Mesh(spikeGeo, this.matDark);
      const t = i / 3;
      spike.position.set(0, 0.28 - t * 0.1, 0.16 + t * 0.1);
      spike.rotation.x = -0.5 - t * 0.3; // angled backward along the hunch
      spike.rotation.y = Math.PI / 4;    // diamond orientation
      const s = 1 - t * 0.35;
      spike.scale.set(s, s, s);
      this.torso.add(spike);
    }
    group.add(this.torso);

    // Arms: long and clawed, pivoting at the shoulders.
    const armGeo = new THREE.BoxGeometry(0.14, 0.62, 0.16);
    const mkArm = (px) => {
      const pivot = new THREE.Group();
      pivot.position.set(px, 1.12, -0.1);
      const mesh = new THREE.Mesh(armGeo, this.matDark);
      mesh.position.y = -0.31;
      pivot.add(mesh);
      for (let c = -1; c <= 1; c++) {
        const claw = new THREE.Mesh(new THREE.ConeGeometry(0.03, 0.1, 4), this.matClaw);
        claw.position.set(c * 0.045, -0.66, -0.02);
        claw.rotation.x = Math.PI; // point down
        pivot.add(claw);
      }
      group.add(pivot);
      return pivot;
    };
    this.armL = mkArm(0.33);
    this.armR = mkArm(-0.33);

    // Head: low and forward, angular jaw, swept-back horns, glowing eyes.
    this.head = new THREE.Group();
    this.head.position.set(0, 1.22, -0.3);
    this.head.rotation.x = 0.25; // looking slightly down — always looms
    const skull = new THREE.Mesh(
      new THREE.BoxGeometry(0.4, 0.36, 0.4),
      [this.matCoat, this.matCoat, this.matCoat, this.matCoat, this.matCoat, this.matFace]
    );
    this.head.add(skull);
    const jaw = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.14, 0.2), this.matDark);
    jaw.position.set(0, -0.16, -0.24);
    this.head.add(jaw);
    const hornGeo = new THREE.ConeGeometry(0.05, 0.18, 4);
    const hornL = new THREE.Mesh(hornGeo, this.matDark);
    hornL.position.set(0.13, 0.24, 0.05);
    hornL.rotation.x = -0.6;
    hornL.rotation.y = Math.PI / 4;
    const hornR = hornL.clone();
    hornR.position.x = -0.13;
    this.head.add(hornL, hornR);
    // Eyes: glowing amber boxes sitting just in front of the painted sockets.
    const eyeGeo = new THREE.BoxGeometry(0.08, 0.06, 0.03);
    this.eyeL = new THREE.Mesh(eyeGeo, this.matEye);
    this.eyeL.position.set(0.08, 0.02, -0.21);
    this.eyeR = new THREE.Mesh(eyeGeo, this.matEye);
    this.eyeR.position.set(-0.08, 0.02, -0.21);
    this.head.add(this.eyeL, this.eyeR);
    group.add(this.head);

    this.eyePulse = rnd() * 6;

    this.group = group;
    group.position.copy(this.position);
  }

  // Attack hitbox (generous — a 1.5-block beast should be easy to land pokes on).
  aabbMin() { return { x: this.position.x - 0.4, y: this.position.y, z: this.position.z - 0.55 }; }
  aabbMax() { return { x: this.position.x + 0.4, y: this.position.y + 1.5, z: this.position.z + 0.35 }; }

  hurt(damage, dirX, dirZ) {
    if (this.remove) return;
    this.hp -= damage;
    // Tanky: less knockback shove than a Blop takes.
    this.knockbackT = 0.2;
    const len = Math.hypot(dirX, dirZ) || 1;
    this.knockbackV.x = (dirX / len) * 3.2;
    this.knockbackV.z = (dirZ / len) * 3.2;
    this.velocity.y = Math.max(this.velocity.y, 2.5);
    this.flashT = 0.25;
    // Being hit locks on: a Krag never forgets who hurt it.
    this.aggro = true;
    if (this.hp <= 0) this.remove = true;
  }

  // True when the Krag is in melee range, off cooldown and aggroed. The
  // manager polls this each frame and fires the player-damage callback.
  wantsMelee(playerPos) {
    if (this.remove || this.knockbackT > 0 || this.attackT > 0 || !this.aggro) return false;
    const dx = playerPos.x - this.position.x;
    const dz = playerPos.z - this.position.z;
    const dy = Math.abs(playerPos.y - this.position.y);
    return Math.hypot(dx, dz) < KRAG_REACH && dy < 2.2;
  }

  update(dt, world, playerPos) {
    this._moving = false;
    if (this.knockbackT > 0) {
      this.knockbackT -= dt; // stunned: no steering, physics only
    } else {
      this.attackT = Math.max(0, this.attackT - dt);
      const dx = playerPos.x - this.position.x;
      const dz = playerPos.z - this.position.z;
      const dist = Math.hypot(dx, dz);
      const dy = Math.abs(playerPos.y - this.position.y);

      // Aggro hysteresis: lock on within KRAG_DETECT, slip it beyond KRAG_LOSE.
      if (!this.aggro && dist < KRAG_DETECT && dy < 10) this.aggro = true;
      else if (this.aggro && (dist > KRAG_LOSE || dy > 14)) this.aggro = false;

      if (this.aggro) {
        this.state = 'hunt';
        this.yaw = Math.atan2(-dx, -dz); // face the player (yaw 0 = -Z)
        // Close the distance, but hold just outside reach to stand and slam
        // instead of walking through the player.
        if (dist > KRAG_REACH * 0.85) {
          this._moving = true;
          this._advance(dt, world, HUNT_SPEED, true);
        }
      } else {
        this.state = 'wander';
        this.stateT -= dt;
        if (this.stateT <= 0) {
          this.stateT = 2 + Math.random() * 3;
          this.yaw = Math.random() * Math.PI * 2;
        }
        this._moving = true;
        this._advance(dt, world, WANDER_SPEED, false);
      }
    }

    this._physics(dt, world);
    this._animate(dt);

    // Fell out of the world?
    if (this.position.y < -5) this.remove = true;
  }

  // Directional advance: step up one block when blocked, refuse water, and
  // (while hunting) only refuse genuinely deep drops — a charging Krag will
  // take a one-block fall after you.
  _advance(dt, world, speed, hunting) {
    const fx = -Math.sin(this.yaw), fz = -Math.cos(this.yaw);
    const nx = this.position.x + fx * speed * dt;
    const nz = this.position.z + fz * speed * dt;
    const footY = Math.floor(this.position.y);
    const bx = Math.floor(nx), bz = Math.floor(nz);

    const ahead = world.getBlock(bx, footY, bz);
    if (ahead === WATER) {
      this.yaw += Math.PI * (0.6 + Math.random() * 0.8); // won't swim
      return;
    }
    if (isSolid(ahead)) {
      const mid = world.getBlock(bx, footY + 1, bz);
      const top = world.getBlock(bx, footY + 2, bz);
      if (!isSolid(mid) && !isSolid(top)) {
        this.position.y = footY + 1;
        this.position.x = nx;
        this.position.z = nz;
      } else {
        // Blocked: sidestep rather than fully turn around — keeps the
        // hunting pressure on.
        this.yaw += (Math.random() < 0.5 ? -1 : 1) * Math.PI * (0.35 + Math.random() * 0.4);
      }
      return;
    }

    // Cliff / pit check.
    const below = world.getBlock(bx, footY - 1, bz);
    if (!isSolid(below) && below !== WATER) {
      if (hunting) {
        // Only refuse deep drops (two empty blocks down).
        const below2 = world.getBlock(bx, footY - 2, bz);
        if (!isSolid(below2) && below2 !== WATER) {
          this.yaw += Math.PI * (0.5 + Math.random());
          return;
        }
      } else if (Math.random() < 0.5) {
        this.yaw += Math.PI * (0.5 + Math.random());
        return;
      }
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
    const r = 0.24;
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
    // Legs + arms swing while moving, settle when standing.
    const target = this._moving && this.knockbackT <= 0 ? 1 : 0;
    this.swingAmp += (target - this.swingAmp) * Math.min(1, dt * 8);
    this.walkPhase += dt * 8 * Math.max(this.swingAmp, 0.1);
    const swing = Math.sin(this.walkPhase) * 0.7 * this.swingAmp;
    this.legL.rotation.x = swing;
    this.legR.rotation.x = -swing;

    // Arms counter-swing; during a lunge they raise, then slam down.
    let armSwing = -swing;
    if (this.attackAnimT > 0) {
      this.attackAnimT = Math.max(0, this.attackAnimT - dt);
      const t = 1 - this.attackAnimT / 0.35; // 0..1 through the lunge
      const raise = t < 0.4
        ? -2.4 * (t / 0.4)
        : -2.4 + ((t - 0.4) / 0.6) * 2.9;
      armSwing = raise;
      // Torso pitches deeper into the slam, then recovers.
      this.torso.rotation.x = 0.42 + (t < 0.4 ? 0.15 * (t / 0.4) : 0.15 - 0.35 * ((t - 0.4) / 0.6));
    } else {
      this.torso.rotation.x += (0.42 - this.torso.rotation.x) * Math.min(1, dt * 6);
      this.torso.rotation.z = Math.sin(this.walkPhase * 0.5) * 0.02; // breathing sway
    }
    this.armL.rotation.x = armSwing;
    this.armR.rotation.x = armSwing * 0.9;

    // Smoothly face the walking direction.
    let d = this.yaw - this.group.rotation.y;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    this.group.rotation.y += d * Math.min(1, dt * 7);

    // Lurching gait: the whole body rises and falls per step.
    this.group.position.copy(this.position);
    this.group.position.y += Math.abs(Math.sin(this.walkPhase)) * 0.04 * this.swingAmp;

    // Head bobs while moving; when hunting it holds steady and looms.
    this.head.position.y = 1.22 + Math.sin(this.walkPhase * 2) * 0.02 * this.swingAmp;

    // Eye glow pulse — amber breathing, brighter while aggroed.
    this.eyePulse += dt * 3;
    const glow = 0.55 + 0.18 * Math.sin(this.eyePulse) + (this.aggro ? 0.15 : 0);
    this.matEye.color.setHSL(0.075, 1, Math.min(0.75, glow));

    // Red hit-flash on every Lambert material, decaying over 0.25 s.
    if (this.flashT > 0) {
      this.flashT -= dt;
      const k = Math.max(0, this.flashT / 0.25) * 0.7;
      for (const m of this.flashMats) m.emissive.setRGB(k, 0, 0);
    }
  }
}
