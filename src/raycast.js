// Voxel raycasting (Amanatides & Woo DDA) + block highlight wireframe.

import * as THREE from 'three';
import { getBlock, isSolid, isPlant, AIR } from './blocks.js';

const MAX_DIST = 6; // reach in blocks

/**
 * Raycast through the voxel grid from origin along direction.
 * Returns { x, y, z, face } for the first solid block hit, or null.
 * face is the normal of the hit face: { x, y, z } in world axes.
 */
export function raycastVoxel(world, origin, direction, maxDist = MAX_DIST) {
  let x = Math.floor(origin.x);
  let y = Math.floor(origin.y);
  let z = Math.floor(origin.z);

  const stepX = direction.x > 0 ? 1 : -1;
  const stepY = direction.y > 0 ? 1 : -1;
  const stepZ = direction.z > 0 ? 1 : -1;

  const tDeltaX = direction.x !== 0 ? Math.abs(1 / direction.x) : Infinity;
  const tDeltaY = direction.y !== 0 ? Math.abs(1 / direction.y) : Infinity;
  const tDeltaZ = direction.z !== 0 ? Math.abs(1 / direction.z) : Infinity;

  // t at which the ray crosses the next voxel boundary per axis
  let tMaxX = direction.x !== 0
    ? ((direction.x > 0 ? x + 1 - origin.x : origin.x - x) * tDeltaX)
    : Infinity;
  let tMaxY = direction.y !== 0
    ? ((direction.y > 0 ? y + 1 - origin.y : origin.y - y) * tDeltaY)
    : Infinity;
  let tMaxZ = direction.z !== 0
    ? ((direction.z > 0 ? z + 1 - origin.z : origin.z - z) * tDeltaZ)
    : Infinity;

  let face = { x: 0, y: 0, z: 0 };
  let t = 0;

  while (t <= maxDist) {
    const id = world.getBlock(x, y, z);
    // Solid blocks and plants are both targetable.
    if (id !== AIR && (isSolid(id) || isPlant(id))) {
      return { x, y, z, face };
    }

    // Step to the next voxel boundary (smallest tMax wins)
    if (tMaxX <= tMaxY && tMaxX <= tMaxZ) {
      x += stepX;
      t = tMaxX;
      tMaxX += tDeltaX;
      face = { x: -stepX, y: 0, z: 0 };
    } else if (tMaxY <= tMaxZ) {
      y += stepY;
      t = tMaxY;
      tMaxY += tDeltaY;
      face = { x: 0, y: -stepY, z: 0 };
    } else {
      z += stepZ;
      t = tMaxZ;
      tMaxZ += tDeltaZ;
      face = { x: 0, y: 0, z: -stepZ };
    }
  }
  return null;
}

/**
 * Black wireframe box around the targeted block.
 */
export class BlockHighlight {
  constructor(scene) {
    const geo = new THREE.BoxGeometry(1.002, 1.002, 1.002);
    const edges = new THREE.EdgesGeometry(geo);
    const mat = new THREE.LineBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.6 });
    this.mesh = new THREE.LineSegments(edges, mat);
    this.mesh.visible = false;
    scene.add(this.mesh);
  }

  show(x, y, z) {
    this.mesh.position.set(x + 0.5, y + 0.5, z + 0.5);
    this.mesh.visible = true;
  }

  hide() {
    this.mesh.visible = false;
  }
}