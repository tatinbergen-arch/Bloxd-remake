// ---------------------------------------------------------------------------
// ⚠ SHELVED / DORMANT — not imported by the game (see the note in main.js).
// Kept on disk so the rifle can be rewired later without rebuilding it.
//
// Guns: the original procedural "Rifle" — a blocky first-person viewmodel
// built entirely from boxes (no external assets), with walk bob, look sway,
// recoil, a full reload animation, muzzle flash, tracers and hitscan damage.
//
// The rifle is rendered in its OWN scene + camera (viewScene / viewCamera) in
// a second pass after the world, with the depth buffer cleared between passes.
// That's the classic FPS viewmodel trick: the gun lives at the origin of the
// view camera (which mirrors the player camera's orientation) so it can never
// clip into walls, and world fog/lighting never touches it.
// ---------------------------------------------------------------------------

import * as THREE from 'three';
import { raycastVoxel } from './raycast.js';

// Rifle stats — tuned for the Blop (6 HP): 3 damage = two shots to kill.
const RIFLE = {
  name: 'Rifle',
  magSize: 24,
  fireInterval: 0.11, // seconds between shots (full-auto)
  damage: 3,
  range: 60,
  reloadTime: 1.6,
  kickPitch: 0.0045, // camera climb per shot (radians), recovered over ~0.3 s
  spread: 0.006,     // radians of random cone per shot (a whisper of spread)
};

const PITCH_LIMIT = Math.PI / 2 - 0.01;

// Base pose of the rifle in view space (right side of the screen, angled in).
const BASE_POS = { x: 0.30, y: -0.30, z: -0.55 };
const BASE_ROT = { x: 0.02, y: 0.06, z: 0.02 };
const MAG_BASE_Y = -0.125;

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

const _shotDir = new THREE.Vector3();
const _tmpV = new THREE.Vector3();

export class GunSystem {
  constructor({ scene, camera, world, player, mobManager, particles, audio }) {
    this.scene = scene;
    this.camera = camera;
    this.world = world;
    this.player = player;
    this.mobManager = mobManager;
    this.particles = particles;
    this.audio = audio;

    this.mag = RIFLE.magSize;
    this.reserve = 96;
    this.reloading = false;
    this.reloadT = 0;
    this.fireCooldown = 0;
    this.enabled = false; // only fires while the gun slot is selected

    // Animation state.
    this.recoil = 0;        // 0..1, decays — drives camera kick + viewmodel kick
    this.kickPitch = 0;     // pending camera climb (radians), eased in update()
    this.appliedClimb = 0;  // climb already applied to the camera, eases back down
    this.bobPhase = 0;      // walk cycle phase (from player horizontal speed)
    this.swayX = 0;         // smoothed look delta (viewmodel lags behind)
    this.swayY = 0;
    this.lastYaw = player.yaw;
    this.lastPitch = player.pitch;
    this.flashT = 0;        // muzzle flash lifetime

    this._buildViewmodel();

    // --- View scene / camera (second render pass) --------------------------
    this.viewScene = new THREE.Scene();
    // A little ambient + a key light so the rifle reads well at any time of day.
    this.viewScene.add(new THREE.HemisphereLight(0xffffff, 0x8a8f99, 1.15));
    const key = new THREE.DirectionalLight(0xffffff, 1.4);
    key.position.set(0.6, 1, 0.8);
    this.viewScene.add(key);
    this.viewCamera = new THREE.PerspectiveCamera(
      62, camera.aspect, 0.01, 10
    );
    this.viewCamera.position.set(0, 0, 0);
    this.viewScene.add(this.rifleGroup);

    // Muzzle flash: a small additive plane right at the barrel tip + a point
    // light that lights the world for a few milliseconds.
    this.flashLight = new THREE.PointLight(0xffc27a, 0, 9, 2);
    this.scene.add(this.flashLight);
    const flashMat = new THREE.MeshBasicMaterial({
      color: 0xffd9a0, transparent: true, opacity: 0,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    });
    this.flashMesh = new THREE.Mesh(new THREE.PlaneGeometry(0.16, 0.16), flashMat);
    this.flashMesh.position.set(0, 0.035, -0.98); // just past the muzzle
    this.rifleGroup.add(this.flashMesh);

    // Tracer pool: thin additive lines from muzzle to impact point.
    this.tracers = [];
    for (let i = 0; i < 6; i++) {
      const geo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(), new THREE.Vector3(),
      ]);
      const mat = new THREE.LineBasicMaterial({
        color: 0xffe9b0, transparent: true, opacity: 0,
        blending: THREE.AdditiveBlending, depthWrite: false,
      });
      const line = new THREE.Line(geo, mat);
      line.visible = false;
      line.frustumCulled = false;
      this.scene.add(line);
      this.tracers.push({ line, life: 0 });
    }
  }

  // -------------------------------------------------------------------------
  // Viewmodel: an original box-built rifle (receiver, barrel, stock, mag,
  // grip, sights). All boxes, flat-ish colors with slight variation — same
  // voxel language as the rest of the game.
  // -------------------------------------------------------------------------
  _buildViewmodel() {
    this.rifleGroup = new THREE.Group();

    const mat = (color, rough = 0.8) =>
      new THREE.MeshLambertMaterial({ color });
    const dark = mat(0x2b2e33);
    const darker = mat(0x22242a);
    const wood = mat(0x6e4a2f);
    const steel = mat(0x3a3f46);

    const box = (w, h, d, m, x, y, z, rx = 0, ry = 0, rz = 0) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
      mesh.position.set(x, y, z);
      mesh.rotation.set(rx, ry, rz);
      this.rifleGroup.add(mesh);
      return mesh;
    };

    // Receiver (main body).
    box(0.09, 0.11, 0.42, dark, 0, 0, -0.32);
    // Barrel + gas tube, angled slightly up.
    box(0.045, 0.045, 0.5, steel, 0, 0.035, -0.78);
    box(0.03, 0.03, 0.34, darker, 0, -0.015, -0.72);
    // Front sight post + rear sight notch.
    box(0.02, 0.05, 0.02, darker, 0, 0.075, -0.98);
    box(0.05, 0.03, 0.03, darker, 0, 0.075, -0.3);
    // Stock (wood), sloping down-back.
    box(0.08, 0.13, 0.3, wood, 0, -0.045, 0.02, 0.18);
    // Pistol grip (wood), raked back.
    box(0.055, 0.14, 0.06, wood, 0, -0.11, -0.16, -0.35);
    // Trigger guard + trigger.
    box(0.02, 0.02, 0.09, darker, 0, -0.085, -0.24);
    box(0.015, 0.04, 0.015, darker, 0, -0.075, -0.22, 0.3);
    // Magazine — separate mesh so the reload can drop/insert it.
    this.magMesh = box(0.06, 0.16, 0.09, darker, 0, MAG_BASE_Y, -0.42, 0.12);
    // Handguard (wood) under the barrel.
    box(0.07, 0.06, 0.26, wood, 0, -0.02, -0.62);

    // Base pose.
    this.rifleGroup.position.set(BASE_POS.x, BASE_POS.y, BASE_POS.z);
    this.rifleGroup.rotation.set(BASE_ROT.x, BASE_ROT.y, BASE_ROT.z);
  }

  // -------------------------------------------------------------------------
  // Per-frame update. `dt` seconds. Handles: sway/bob/recoil animation,
  // reload timer, fire cooldown, muzzle flash + tracer lifetimes, camera kick.
  // -------------------------------------------------------------------------
  update(dt) {
    const p = this.player;

    // --- Camera kick from recoil --------------------------------------------
    // kickPitch = climb still pending to apply (added on fire, eased in here).
    // appliedClimb = total climb already pushed into the camera; it eases back
    // down afterwards so the aim recovers instead of drifting up forever.
    if (this.kickPitch > 0) {
      const step = this.kickPitch * Math.min(1, dt * 12);
      this.kickPitch -= step;
      this.appliedClimb += step;
      p.pitch = clamp(p.pitch + step, -PITCH_LIMIT, PITCH_LIMIT);
    }
    if (this.appliedClimb > 0) {
      const rec = Math.min(this.appliedClimb, this.appliedClimb * dt * 4 + dt * 0.004);
      this.appliedClimb -= rec;
      p.pitch = clamp(p.pitch - rec, -PITCH_LIMIT, PITCH_LIMIT);
    }
    this.recoil = Math.max(0, this.recoil - dt * 5.5);

    // --- Look sway: viewmodel lags behind mouse movement --------------------
    const dyaw = p.yaw - this.lastYaw;
    const dpitch = p.pitch - this.lastPitch;
    this.lastYaw = p.yaw;
    this.lastPitch = p.pitch;
    // Smooth toward the target sway, and always decay toward rest.
    this.swayX += (clamp(-dyaw * 2.2, -0.05, 0.05) - this.swayX) * Math.min(1, dt * 10);
    this.swayY += (clamp(dpitch * 2.2, -0.05, 0.05) - this.swayY) * Math.min(1, dt * 10);
    this.swayX *= Math.max(0, 1 - dt * 6);
    this.swayY *= Math.max(0, 1 - dt * 6);

    // --- Walk bob from horizontal speed ------------------------------------
    const speed = Math.hypot(p.velocity.x, p.velocity.z);
    if (p.onGround && speed > 0.5) {
      this.bobPhase += dt * speed * 1.9;
    } else {
      // Settle back to a neutral phase when idle.
      this.bobPhase += (Math.round(this.bobPhase / Math.PI) * Math.PI - this.bobPhase) * Math.min(1, dt * 4);
    }
    const bobX = Math.sin(this.bobPhase) * 0.008 * Math.min(1, speed / 4);
    const bobY = Math.abs(Math.cos(this.bobPhase)) * 0.006 * Math.min(1, speed / 4);

    // --- Reload animation ---------------------------------------------------
    let reloadDip = 0, reloadTilt = 0, magY = MAG_BASE_Y, magRot = 0;
    if (this.reloading) {
      this.reloadT += dt;
      const t = this.reloadT / RIFLE.reloadTime; // 0..1
      if (t >= 1) {
        // Finish: transfer ammo.
        const need = RIFLE.magSize - this.mag;
        const take = Math.min(need, this.reserve);
        this.mag += take;
        this.reserve -= take;
        this.reloading = false;
        this.reloadT = 0;
        this.audio?.gunReloadEnd();
        this.onAmmoChange?.();
      } else {
        // Dip the rifle down/away; mag drops out at ~35% and a fresh one
        // slams in at ~75%.
        const dip = Math.sin(Math.min(1, t * 1.15) * Math.PI); // up then down
        reloadDip = dip * 0.16;
        reloadTilt = dip * 0.5;
        if (t < 0.35) {
          // Mag falling out.
          const f = t / 0.35;
          magY = MAG_BASE_Y - f * f * 0.5;
          magRot = f * 1.2;
        } else if (t < 0.55) {
          magY = -0.7; // gone
        } else if (t < 0.75) {
          // Fresh mag rising into place.
          const f = (t - 0.55) / 0.2;
          magY = -0.5 + f * (MAG_BASE_Y + 0.5);
        }
        if (t >= 0.75 && !this._magSlammed) {
          this._magSlammed = true;
          this.audio?.gunReloadMag();
        }
        if (t < 0.35 && !this._magOutPlayed) {
          this._magOutPlayed = true;
          this.audio?.gunReloadOut();
        }
      }
    } else {
      this._magSlammed = false;
      this._magOutPlayed = false;
    }

    // --- Compose the viewmodel transform ------------------------------------
    const g = this.rifleGroup;
    const kick = this.recoil; // 0..1 right after a shot
    g.position.set(
      BASE_POS.x + this.swayX + bobX,
      BASE_POS.y + this.swayY + bobY - reloadDip - kick * 0.02,
      BASE_POS.z + kick * 0.07
    );
    g.rotation.set(
      BASE_ROT.x + this.swayY * 1.4 + reloadTilt * 0.6 - kick * 0.14,
      BASE_ROT.y - this.swayX * 2.2 - reloadTilt * 0.35,
      BASE_ROT.z + reloadTilt * 0.25 + kick * 0.05
    );
    this.magMesh.position.y = magY;
    this.magMesh.rotation.x = 0.12 + magRot;

    // --- Muzzle flash decay ---------------------------------------------------
    if (this.flashT > 0) {
      this.flashT -= dt;
      const f = Math.max(0, this.flashT / 0.05);
      this.flashMesh.material.opacity = f * 0.95;
      this.flashMesh.rotation.z += dt * 40;
      this.flashMesh.scale.setScalar(0.7 + f * 0.6);
      this.flashLight.intensity = f * 14;
      if (this.flashT <= 0) {
        this.flashMesh.material.opacity = 0;
        this.flashLight.intensity = 0;
      }
    }

    // --- Fire cooldown -------------------------------------------------------
    if (this.fireCooldown > 0) this.fireCooldown -= dt;

    // --- Tracer decay ---------------------------------------------------------
    for (const tr of this.tracers) {
      if (tr.life > 0) {
        tr.life -= dt;
        tr.line.material.opacity = Math.max(0, tr.life / 0.07) * 0.85;
        if (tr.life <= 0) tr.line.visible = false;
      }
    }
  }

  // -------------------------------------------------------------------------
  // Try to fire one shot. Returns true if a shot went out. Called every frame
  // while LMB is held (full-auto) — the cooldown gate lives here.
  // -------------------------------------------------------------------------
  tryFire() {
    if (!this.enabled || this.reloading || this.fireCooldown > 0) return false;
    if (this.mag <= 0) {
      this.audio?.gunDry();
      this.fireCooldown = 0.25;
      this.onAmmoChange?.();
      return false;
    }

    this.mag--;
    this.fireCooldown = RIFLE.fireInterval;
    this.onAmmoChange?.();

    // Aim direction: camera forward + a whisper of spread + recoil climb.
    this.camera.getWorldDirection(_shotDir);
    _shotDir.x += (Math.random() - 0.5) * RIFLE.spread * 2;
    _shotDir.y += (Math.random() - 0.5) * RIFLE.spread * 2 + this.kickPitch * 0.5;
    _shotDir.z += (Math.random() - 0.5) * RIFLE.spread * 2;
    _shotDir.normalize();

    const origin = this.camera.position;

    // 1) Mobs first (hitscan vs AABBs), up to rifle range. attackRay returns
    //    the closest mob whose hitbox the ray crosses, or null.
    const mobHit = this.mobManager
      ? this.mobManager.attackRay(origin, _shotDir, RIFLE.range)
      : null;

    // 2) World impact point (for the tracer end + particles).
    const worldHit = raycastVoxel(this.world, origin, _shotDir, RIFLE.range);

    // Distance along the ray to the mob's center (project onto the ray) —
    // used to decide whether the mob or a block is closer.
    let mobDist = Infinity;
    if (mobHit) {
      mobDist = Math.max(0,
        (mobHit.position.x - origin.x) * _shotDir.x +
        (mobHit.position.y + 0.5 - origin.y) * _shotDir.y +
        (mobHit.position.z - origin.z) * _shotDir.z
      );
    }

    // Same projection for the hit block's center (raycastVoxel returns the
    // block + face, not a distance).
    let worldDist = Infinity;
    if (worldHit) {
      worldDist = Math.max(0,
        (worldHit.x + 0.5 - origin.x) * _shotDir.x +
        (worldHit.y + 0.5 - origin.y) * _shotDir.y +
        (worldHit.z + 0.5 - origin.z) * _shotDir.z
      );
    }

    let endX, endY, endZ;
    if (mobHit && (!worldHit || mobDist < worldDist)) {
      endX = origin.x + _shotDir.x * mobDist;
      endY = origin.y + _shotDir.y * mobDist;
      endZ = origin.z + _shotDir.z * mobDist;
      // Knockback along the shot direction. (mobManager.hurt also handles
      // death particles + removal when hp reaches 0.)
      this.mobManager.hurt(mobHit, RIFLE.damage, _shotDir.x, _shotDir.z);
      if (!mobHit.remove) {
        // Hit puff in the mob's own palette color (skipped on death — the
        // death burst already covers it).
        this.particles?.burst(endX, endY, endZ, mobHit.colorHex, 8);
      }
    } else if (worldHit) {
      endX = worldHit.x + 0.5;
      endY = worldHit.y + 0.5;
      endZ = worldHit.z + 0.5;
      // Pull the impact point slightly out of the face so particles don't
      // spawn inside the block.
      const n = worldHit.face;
      endX += n.x * 0.06; endY += n.y * 0.06; endZ += n.z * 0.06;
      const blockId = this.world.getBlock(worldHit.x, worldHit.y, worldHit.z);
      this.particles?.burst(endX, endY, endZ, this._blockColor(blockId), 8);
    } else {
      // Sky: tracer flies off into the distance.
      endX = origin.x + _shotDir.x * RIFLE.range;
      endY = origin.y + _shotDir.y * RIFLE.range;
      endZ = origin.z + _shotDir.z * RIFLE.range;
    }

    // Tracer from the world-space muzzle position to the impact point.
    _tmpV.set(0, 0.035, -0.98);
    this.rifleGroup.localToWorld(_tmpV);
    this._spawnTracer(_tmpV.x, _tmpV.y, _tmpV.z, endX, endY, endZ);

    // Muzzle flash + light + recoil + sound.
    this.flashT = 0.05;
    this.flashLight.position.copy(_tmpV);
    this.recoil = 1;
    this.kickPitch += RIFLE.kickPitch;
    this.audio?.gunShot();

    return true;
  }

  _spawnTracer(x1, y1, z1, x2, y2, z2) {
    // Reuse the oldest tracer.
    let tr = this.tracers[0];
    for (const t of this.tracers) if (t.life < tr.life) tr = t;
    const pos = tr.line.geometry.attributes.position;
    pos.setXYZ(0, x1, y1, z1);
    pos.setXYZ(1, x2, y2, z2);
    pos.needsUpdate = true;
    tr.line.visible = true;
    tr.life = 0.07;
    tr.line.material.opacity = 0.85;
  }

  _blockColor(id) {
    // A few representative impact colors; anything else gets stone gray.
    switch (id) {
      case 1: return 0x6fa64e;  // grass
      case 2: return 0x7a5a3a;  // dirt
      case 4: return 0xd9c98a;  // sand
      case 5: return 0x6b4a2e;  // wood
      case 6: return 0x4f8f3e;  // leaves
      case 8: return 0xb08a52;  // planks
      case 13: return 0xffc26e; // torch
      case 14: return 0xbfe3ea; // glass
      default: return 0x8d8d8d;
    }
  }

  // -------------------------------------------------------------------------
  // Reload: starts the animation + sound. Returns false if already reloading
  // or the mag is full / no reserve.
  // -------------------------------------------------------------------------
  startReload() {
    if (!this.enabled || this.reloading) return false;
    if (this.mag >= RIFLE.magSize || this.reserve <= 0) return false;
    this.reloading = true;
    this.reloadT = 0;
    this.audio?.gunReloadOut();
    this._magOutPlayed = true;
    this.onAmmoChange?.();
    return true;
  }

  // Render the viewmodel pass. Called by main.js right after the world render.
  renderView(renderer) {
    this.viewCamera.fov = this.camera.fov;
    this.viewCamera.aspect = this.camera.aspect;
    this.viewCamera.updateProjectionMatrix();
    this.viewCamera.quaternion.copy(this.camera.quaternion);
    renderer.autoClear = false;
    renderer.clearDepth();
    renderer.render(this.viewScene, this.viewCamera);
    renderer.autoClear = true;
  }

  // Freeze/resume with game state (called from main.js setState).
  setEnabled(on) {
    this.enabled = on;
    if (!on) {
      // Cancel any in-flight firing state so nothing fires on resume.
      this.fireCooldown = 0;
    }
  }

  get ammoText() {
    return `${this.mag} / ${this.reserve}`;
  }

  get rifleName() {
    return RIFLE.name;
  }
}