// ---------------------------------------------------------------------------
// Menu diorama: a slowly orbiting flyover of a randomly generated world,
// rendered behind the title screen (like Minecraft's panorama, voxel style).
//
// The preview world is a REAL World instance with a fresh random seed every
// load — different terrain each time you open the game. It has its own scene,
// lights, sky and camera so it never interferes with the gameplay world.
// The heavy part (terrain generation + meshing) is deferred to build() so the
// menu UI appears instantly and the world fades in a moment later.
// ---------------------------------------------------------------------------

import * as THREE from 'three';
import { World, buildChunkGeometry } from './world.js';
import { createSky, SKY_HORIZON } from './sky.js';

const PREVIEW_RADIUS = 3;      // chunks in each direction (7x7 = 49 chunks)
const ORBIT_RADIUS = 18;       // camera distance from the diorama centre
const ORBIT_HEIGHT = 33;       // camera altitude
const LOOK_AT = new THREE.Vector3(8, 21, 8); // centre of the generated area
const ORBIT_SPEED = 0.055;     // radians per second — a slow, calm drift

export function createMenuDiorama(materials) {
  const seed = (Math.random() * 0x7fffffff) | 0;

  // --- Scene, fog, camera --------------------------------------------------
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(SKY_HORIZON);
  // Fog tuned so the edge of the preview world fades into the horizon haze.
  scene.fog = new THREE.Fog(SKY_HORIZON, 32, 76);

  const camera = new THREE.PerspectiveCamera(
    70, window.innerWidth / window.innerHeight, 0.1, 400);

  // --- Lights (the chunk material is Lambert — it needs them) ----------------
  const hemi = new THREE.HemisphereLight(0xffffff, 0x88aaff, 0.9);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xffffff, 0.7);
  sun.position.set(30, 60, 20);
  scene.add(sun);

  // --- Sky: own instance, frozen at a pleasant morning ----------------------
  const sky = createSky(scene, { hemi, sun });
  sky.setTime(0.32);

  // --- World (generated lazily by build()) ----------------------------------
  let world = null;
  let built = false;
  let angle = 0.9; // start angle, arbitrary but fixed per session

  function build() {
    if (built) return;
    built = true;
    world = new World(seed);
    world.generateArea(PREVIEW_RADIUS); // terrain + trees (full ensureChunk pipeline)
    world.enableLighting(); // baked light — otherwise the preview is pitch black

    for (const chunk of world.chunks.values()) {
      const { opaque, plants, water } = buildChunkGeometry(world, chunk);
      if (opaque) {
        const m = new THREE.Mesh(opaque, materials.chunk);
        m.frustumCulled = true;
        scene.add(m);
      }
      if (plants) {
        const m = new THREE.Mesh(plants, materials.plant);
        m.frustumCulled = true;
        scene.add(m);
      }
      if (water) {
        const m = new THREE.Mesh(water, materials.water);
        m.frustumCulled = true;
        scene.add(m);
      }
    }
  }

  function update(dt) {
    angle += dt * ORBIT_SPEED;
    camera.position.set(
      LOOK_AT.x + Math.cos(angle) * ORBIT_RADIUS,
      ORBIT_HEIGHT,
      LOOK_AT.z + Math.sin(angle) * ORBIT_RADIUS);
    camera.lookAt(LOOK_AT);
    sky.update(dt, camera.position);
  }

  function setAspect(aspect) {
    camera.aspect = aspect;
    camera.updateProjectionMatrix();
  }

  // Start the camera at its first position so the very first frame is framed.
  update(0);

  return {
    seed,
    scene,
    camera,
    get built() { return built; },
    get world() { return world; },
    build,
    update,
    setAspect,
  };
}