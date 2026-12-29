// Visual effects: block-breaking crack overlay and particle bursts.

import * as THREE from 'three';
import { createCrackTexture, CRACK_COLS, CRACK_ROWS } from './textures.js';

/**
 * Pixel-art crack overlay: a slightly-larger box wrapped in the 8-stage
 * crack atlas. As breaking progress grows, the UVs are remapped to the next
 * crack stage so the cracks visibly spread across every face.
 */
export class CrackOverlay {
  constructor(scene) {
    this.texture = createCrackTexture();
    this.mesh = new THREE.Mesh(
      new THREE.BoxGeometry(1.012, 1.012, 1.012),
      new THREE.MeshBasicMaterial({
        map: this.texture,
        transparent: true,
        depthWrite: false,
      })
    );
    // Remember the box's native UVs so each stage can remap them into its tile.
    this.baseUVs = Float32Array.from(this.mesh.geometry.getAttribute('uv').array);
    this.currentStage = -1;
    this.mesh.visible = false;
    this.mesh.renderOrder = 1; // draw after the block
    scene.add(this.mesh);
  }

  setStage(stage) {
    if (stage === this.currentStage) return;
    this.currentStage = stage;
    const uv = this.mesh.geometry.getAttribute('uv');
    const col = stage % CRACK_COLS;
    const row = Math.floor(stage / CRACK_COLS);
    for (let i = 0; i < uv.count; i++) {
      uv.setXY(
        i,
        (col + this.baseUVs[i * 2]) / CRACK_COLS,
        (row + this.baseUVs[i * 2 + 1]) / CRACK_ROWS
      );
    }
    uv.needsUpdate = true;
  }

  show(x, y, z, progress) {
    this.mesh.position.set(x + 0.5, y + 0.5, z + 0.5);
    this.mesh.visible = true;
    this.setStage(Math.min(7, Math.floor(progress * 8)));
  }

  hide() {
    this.mesh.visible = false;
  }
}

/**
 * Small colored cubes that fly out with gravity when a block breaks.
 */
export class ParticleBurst {
  constructor(scene) {
    this.scene = scene;
    this.particles = [];
    this.geometry = new THREE.BoxGeometry(0.09, 0.09, 0.09);
    this.lifetime = 0.7;
  }

  burst(x, y, z, colorHex, count = 14) {
    for (let i = 0; i < count; i++) {
      const material = new THREE.MeshBasicMaterial({ color: colorHex, transparent: true });
      const mesh = new THREE.Mesh(this.geometry, material);
      mesh.position.set(
        x + 0.5 + (Math.random() - 0.5) * 0.7,
        y + 0.5 + (Math.random() - 0.5) * 0.7,
        z + 0.5 + (Math.random() - 0.5) * 0.7
      );
      this.scene.add(mesh);
      this.particles.push({
        mesh,
        velocity: new THREE.Vector3(
          (Math.random() - 0.5) * 3.2,
          Math.random() * 3.5 + 1.2,
          (Math.random() - 0.5) * 3.2
        ),
        spin: new THREE.Vector3(Math.random() * 8, Math.random() * 8, Math.random() * 8),
        life: this.lifetime,
      });
    }
  }

  update(dt) {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.scene.remove(p.mesh);
        p.mesh.material.dispose();
        this.particles.splice(i, 1);
        continue;
      }
      p.velocity.y -= 9.8 * dt; // gravity
      p.mesh.position.addScaledVector(p.velocity, dt);
      p.mesh.rotation.x += p.spin.x * dt;
      p.mesh.rotation.y += p.spin.y * dt;
      p.mesh.material.opacity = Math.max(0, p.life / this.lifetime);
    }
  }
}