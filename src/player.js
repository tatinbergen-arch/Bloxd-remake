import * as THREE from 'three';
import { isSolid, WATER } from './blocks.js';
import { WATER_LEVEL, WORLD_HEIGHT } from './world.js';
import { settings } from './settings.js';

const GRAVITY = 24;
const SENSITIVITY = 0.0024;

export class Player {
  constructor(camera, world, domElement, audio = null) {
    this.camera = camera;
    this.world = world;
    this.dom = domElement;
    this.audio = audio; // optional AudioEngine for footstep/jump/land/splash

    // position = feet of the player
    this.position = new THREE.Vector3(0.5, 40, 0.5);
    this.velocity = new THREE.Vector3();
    // External shoves (Piece M1: a Krag's claws). Added on top of movement
    // input in _applyInput and decayed each frame — movement input alone
    // overwrites velocity.x/z, so knockback needs its own channel.
    this.knockback = new THREE.Vector3();
    this.yaw = 0;
    this.pitch = 0;
    this.onGround = false;

    // Audio / state tracking for movement sounds.
    this._stepAccum = 0;      // horizontal distance walked since last step
    this._wasOnGround = true; // for landing detection
    this._inWater = false;    // for splash-on-entry detection
    this._fallApex = this.position.y; // highest point of the current fall

    // Set by main.js: (fallDistance, landedInWater) => void — used for
    // fall damage. fallDistance is in blocks, measured from the apex.
    this.onLanded = null;

    this.height = 1.8;
    this.eyeHeight = 1.62;
    this.radius = 0.3;
    this.speed = 5.2;
    this.jumpSpeed = 8.2;

    this.keys = {};
    this.locked = false;
    this.enabled = true; // main.js disables input while a menu is open

    this._bindEvents();
  }

  _bindEvents() {
    document.addEventListener('keydown', (e) => { this.keys[e.code] = true; });
    document.addEventListener('keyup', (e) => { this.keys[e.code] = false; });

    // --- Mouse look ---
    // Pointer lock (when available) gives the classic FPS feel. When it is
    // not available (e.g. embedded browsers), simply moving the mouse over
    // the canvas turns the camera — no button holding or dragging needed.

    // Click tries to engage pointer lock (best experience).
    this.dom.addEventListener('click', () => {
      if (!this.enabled) return;
      this.requestLock();
    });

    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === this.dom;
      this._updateHint();
    });

    // Listen on the canvas so moving over the HUD (hotbar) never spins
    // the camera. Works both locked (events target the locked element)
    // and unlocked (events fire while the cursor is over the canvas).
    this.dom.addEventListener('mousemove', (e) => {
      if (!this.enabled) return;
      this._look(e.movementX || 0, e.movementY || 0);
    });

    this.dom.addEventListener('mousedown', (e) => {
      if (!this.locked) e.preventDefault(); // avoid text-selection artifacts
    });
    this.dom.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  // Engage pointer lock when the browser allows it. Fails silently in
  // embedded browsers — the no-drag mouse look keeps working either way.
  requestLock() {
    if (this.locked || !this.dom.requestPointerLock) return;
    try {
      const result = this.dom.requestPointerLock();
      if (result && result.catch) result.catch(() => {});
    } catch (err) { /* not supported — no-drag look still works */ }
  }

  _look(dx, dy) {
    // Clamp per-event deltas: the first mousemove after pointer lock can
    // carry a huge spike (Chromium on Windows), which would snap the view.
    const MAX_DELTA = 150;
    dx = Math.max(-MAX_DELTA, Math.min(MAX_DELTA, dx));
    dy = Math.max(-MAX_DELTA, Math.min(MAX_DELTA, dy));
    this.yaw -= dx * SENSITIVITY * settings.sensitivity;
    this.pitch -= dy * SENSITIVITY * settings.sensitivity;
    const limit = Math.PI / 2 - 0.01;
    this.pitch = Math.max(-limit, Math.min(limit, this.pitch));
  }

  _updateHint() {
    const hint = document.getElementById('hint');
    if (!hint) return;
    if (this.locked) {
      hint.classList.add('hidden');
    } else {
      hint.classList.remove('hidden');
      hint.textContent = 'Move mouse to look · WASD move · Space jump · Hold LMB break · RMB place · 1-0 select · Ctrl+S save · T chat · Esc pause';
    }
  }

  // Find a safe standing spot for one column: topmost solid block, preferring
  // dry land above the water line. Returns { x, y, z, dry } or null when the
  // column is unusable (no headroom — e.g. a structure built above the world).
  _columnSpawn(bx, bz) {
    let y = -1;
    let fallback = -1;
    for (let sy = WORLD_HEIGHT - 1; sy > 0; sy--) {
      if (isSolid(this.world.getBlock(bx, sy, bz))) {
        if (sy >= WATER_LEVEL) { y = sy; break; }
        if (fallback < 0) fallback = sy;
      }
    }
    const dry = y >= 0;
    if (!dry) y = Math.max(fallback, 1);
    if (dry) {
      // Headroom: feet and head must be free — never spawn inside a block.
      if (isSolid(this.world.getBlock(bx, y + 1, bz))) return null;
      if (isSolid(this.world.getBlock(bx, y + 2, bz))) return null;
    }
    return { x: bx, y, z: bz, dry };
  }

  // Place the player on top of the terrain near (x, z). Prefers dry land:
  // spirals outward (up to 20 blocks) until a dry, headroom-safe column is
  // found, so you never spawn embedded in the ground. Lakes can be wide, so
  // the search keeps expanding; only if no dry land exists at all does it
  // fall back to the lake floor.
  spawnAt(x, z) {
    const cx = Math.floor(x), cz = Math.floor(z);
    let best = null;
    let wetFallback = null;
    for (let r = 0; r <= 20 && !best; r++) {
      for (let dx = -r; dx <= r && !best; dx++) {
        for (let dz = -r; dz <= r && !best; dz++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue; // ring only
          const spot = this._columnSpawn(cx + dx, cz + dz);
          if (!spot) continue;
          if (spot.dry) best = spot;
          else if (!wetFallback) wetFallback = spot;
        }
      }
    }
    best = best || wetFallback || { x: cx, y: WATER_LEVEL + 2, z: cz };
    this.position.set(best.x + 0.5, best.y + 1, best.z + 0.5);
    this.velocity.set(0, 0, 0);
    this.knockback.set(0, 0, 0);
    this.resetFall();
    return best;
  }

  // External shove (Piece M1: a Krag's claws). Adds a decaying horizontal
  // impulse on top of movement input, plus a small vertical pop. dirX/dirZ
  // point AWAY from the attacker.
  knockbackFrom(dirX, dirZ, strength = 4.5, lift = 3.2) {
    this.knockback.x += dirX * strength;
    this.knockback.z += dirZ * strength;
    this.velocity.y = Math.max(this.velocity.y, lift);
  }

  // Reset fall tracking (after teleporting / restoring a saved position) so a
  // stale apex never produces phantom fall damage.
  resetFall() {
    this._fallApex = this.position.y;
    this._wasOnGround = true;
  }

  update(dt) {
    this._applyInput(dt);
    this._integrate(dt);
    this._updateCamera();
  }

  _applyInput(dt) {
    const forward = new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    const right = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));

    let moveZ = 0, moveX = 0;
    if (this.keys['KeyW']) moveZ += 1;
    if (this.keys['KeyS']) moveZ -= 1;
    if (this.keys['KeyD']) moveX += 1;
    if (this.keys['KeyA']) moveX -= 1;

    const wish = new THREE.Vector3();
    wish.addScaledVector(forward, moveZ);
    wish.addScaledVector(right, moveX);
    if (wish.lengthSq() > 0) wish.normalize();

    this.velocity.x = wish.x * this.speed + this.knockback.x;
    this.velocity.z = wish.z * this.speed + this.knockback.z;
    // Decay external shoves (Piece M1) so a Krag hit nudges you, not drags you.
    const kbDecay = Math.max(0, 1 - dt * 6);
    this.knockback.x *= kbDecay;
    this.knockback.z *= kbDecay;
    if (Math.abs(this.knockback.x) < 0.01) this.knockback.x = 0;
    if (Math.abs(this.knockback.z) < 0.01) this.knockback.z = 0;

    // Gravity + jump
    this.velocity.y -= GRAVITY * dt;
    if (this.keys['Space'] && this.onGround) {
      this.velocity.y = this.jumpSpeed;
      this.onGround = false;
      if (this.audio) this.audio.jump();
    }
  }

  _integrate(dt) {
    this.onGround = false;
    const beforeX = this.position.x, beforeZ = this.position.z;
    const vyBefore = this.velocity.y;

    // Horizontal movement, one axis at a time. Walking into a 1-block step
    // while grounded climbs it automatically (Minecraft-style auto-step).
    this._moveHorizontal('x', this.velocity.x * dt);
    this._moveHorizontal('z', this.velocity.z * dt);

    // Y
    this.position.y += this.velocity.y * dt;
    if (this._collides()) {
      this.position.y -= this.velocity.y * dt;
      if (this.velocity.y < 0) this.onGround = true;
      this.velocity.y = 0;
    }

    // Fall tracking: remember the highest point while airborne; on landing,
    // report the distance fallen (main.js turns that into fall damage).
    if (this.onGround) {
      if (!this._wasOnGround && this.onLanded) {
        const fallDistance = this._fallApex - this.position.y;
        if (fallDistance > 0) {
          const feetInWater = this.world.getBlock(
            Math.floor(this.position.x), Math.floor(this.position.y + 0.4), Math.floor(this.position.z)) === WATER;
          this.onLanded(fallDistance, feetInWater);
        }
      }
      this._fallApex = this.position.y;
    } else {
      this._fallApex = Math.max(this._fallApex, this.position.y);
    }

    if (this.audio) this._movementSounds(beforeX, beforeZ, vyBefore);

    // Safety: if the player falls through the world, respawn.
    if (this.position.y < -20) this.spawnAt(this.position.x, this.position.z);
  }

  // Footsteps, landing thud, and water splash — all driven by physics state.
  _movementSounds(beforeX, beforeZ, vyBefore) {
    const a = this.audio;
    // Landing: just touched ground after being airborne with real speed.
    if (!this._wasOnGround && this.onGround && vyBefore < -2) {
      a.land(Math.max(0, Math.min(1, -vyBefore / 14)));
    }
    this._wasOnGround = this.onGround;

    // Footsteps: bank horizontal distance while grounded, step every ~2.2 blocks.
    if (this.onGround) {
      this._stepAccum += Math.hypot(this.position.x - beforeX, this.position.z - beforeZ);
      if (this._stepAccum >= 2.2) {
        this._stepAccum = 0;
        const below = this.world.getBlock(
          Math.floor(this.position.x), Math.floor(this.position.y - 0.2), Math.floor(this.position.z));
        a.step(below);
      }
    } else {
      this._stepAccum = 0; // don't bank steps while airborne
    }

    // Splash: falling into water from the air.
    const inWater = this.world.getBlock(
      Math.floor(this.position.x), Math.floor(this.position.y + 0.4), Math.floor(this.position.z)) === WATER;
    if (inWater && !this._inWater && vyBefore < -1) a.splash();
    this._inWater = inWater;
  }

  // Move along one horizontal axis. If the move is blocked and the player was
  // grounded last frame (and is not jumping upward), try climbing a 1-block
  // step: lift the feet by one block and re-test the collision. If the raised
  // position is clear the step is taken; otherwise the move is cancelled as
  // usual. Taller walls still block — only single-block steps auto-climb.
  _moveHorizontal(axis, delta) {
    if (delta === 0) return;
    const prev = this.position[axis];
    this.position[axis] += delta;
    if (!this._collides()) return;

    if (this._wasOnGround && this.velocity.y <= 0.01) {
      const yBefore = this.position.y;
      this.position.y = yBefore + 1;
      if (!this._collides()) return; // climbed the step
      this.position.y = yBefore;
    }
    this.position[axis] = prev;
    this.velocity[axis] = 0;
  }

  _collides() {
    const minX = Math.floor(this.position.x - this.radius);
    const maxX = Math.floor(this.position.x + this.radius);
    const minY = Math.floor(this.position.y);
    const maxY = Math.floor(this.position.y + this.height);
    const minZ = Math.floor(this.position.z - this.radius);
    const maxZ = Math.floor(this.position.z + this.radius);

    for (let x = minX; x <= maxX; x++) {
      for (let y = minY; y <= maxY; y++) {
        for (let z = minZ; z <= maxZ; z++) {
          if (isSolid(this.world.getBlock(x, y, z))) return true;
        }
      }
    }
    return false;
  }

  _updateCamera() {
    this.camera.position.set(
      this.position.x,
      this.position.y + this.eyeHeight,
      this.position.z
    );
    this.camera.rotation.order = 'YXZ';
    this.camera.rotation.y = this.yaw;
    this.camera.rotation.x = this.pitch;
    this.camera.rotation.z = 0;
  }
}