// ---------------------------------------------------------------------------
// Sky system: gradient sky dome, day/night cycle, sun & moon, stars, and
// drifting voxel clouds. Everything follows the camera so the sky never gets
// "left behind". Time advances continuously (one full day = DAY_LENGTH s).
// ---------------------------------------------------------------------------

import * as THREE from 'three';

// Tiny deterministic PRNG so the cloud/star layout is the same every load.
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

export const DAY_LENGTH = 300; // seconds for a full day
const START_TIME = 0.3;        // morning

// Day / night color palettes.
const DAY_TOP = new THREE.Color(0x3f87cd);
const DAY_HORIZON = new THREE.Color(0xbfe0f2);
const NIGHT_TOP = new THREE.Color(0x0a0e2a);
const NIGHT_HORIZON = new THREE.Color(0x1c2444);
const SUNSET_TINT = new THREE.Color(0xf2a65e);
const SUN_DAY = new THREE.Color(0xffffff);
const SUN_SET = new THREE.Color(0xffa050);

export const SKY_TOP = 0x3f87cd;      // kept for reference
export const SKY_HORIZON = 0xbfe0f2;

function smoothstep(edge0, edge1, x) {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function glowSprite(inner, outer, size) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d');
  const grad = ctx.createRadialGradient(32, 32, 3, 32, 32, 32);
  grad.addColorStop(0, inner);
  grad.addColorStop(0.35, outer);
  grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
    map: new THREE.CanvasTexture(canvas),
    fog: false,
    depthWrite: false,
    transparent: true,
  }));
  sprite.scale.set(size, size, 1);
  return sprite;
}

export function createSky(scene, lights) {
  const rnd = mulberry32(90210);
  let time = START_TIME; // 0 = midnight, 0.25 = sunrise, 0.5 = noon, 0.75 = sunset

  // --- Gradient sky dome (rendered from the inside, ignores fog) ----------
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      topColor: { value: new THREE.Color(DAY_TOP) },
      horizonColor: { value: new THREE.Color(DAY_HORIZON) },
    },
    vertexShader: `
      varying vec3 vPos;
      void main() {
        vPos = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform vec3 topColor;
      uniform vec3 horizonColor;
      varying vec3 vPos;
      void main() {
        float h = clamp(normalize(vPos).y, 0.0, 1.0);
        gl_FragColor = vec4(mix(horizonColor, topColor, pow(h, 0.55)), 1.0);
        // J1: run the sky through the same tone mapping + output color space
        // conversion as every other material, so the dome matches the fogged
        // geometry exactly at the horizon (fog is mixed in output space too).
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(220, 24, 12), skyMat);
  sky.frustumCulled = false;
  scene.add(sky);

  // --- Sun & moon sprites --------------------------------------------------
  const sunSprite = glowSprite('rgba(255, 252, 235, 1)', 'rgba(255, 244, 190, 0.85)', 46);
  scene.add(sunSprite);
  const moonSprite = glowSprite('rgba(235, 240, 255, 1)', 'rgba(200, 215, 255, 0.55)', 30);
  scene.add(moonSprite);

  // --- Stars: fixed random points on a large sphere, faded in at night ----
  const starCount = 350;
  const starPos = new Float32Array(starCount * 3);
  for (let i = 0; i < starCount; i++) {
    // Random direction, biased away from the exact zenith for variety.
    const theta = rnd() * Math.PI * 2;
    const phi = Math.acos(2 * rnd() - 1);
    const r = 210;
    starPos[i * 3] = r * Math.sin(phi) * Math.cos(theta);
    starPos[i * 3 + 1] = r * Math.cos(phi);
    starPos[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
  }
  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
  const starMat = new THREE.PointsMaterial({
    color: 0xffffff,
    size: 1.8,
    sizeAttenuation: false, // pixel-sized stars
    transparent: true,
    opacity: 0,
    depthWrite: false,
    fog: false,
  });
  const stars = new THREE.Points(starGeo, starMat);
  stars.frustumCulled = false;
  scene.add(stars);

  // --- Clouds: clusters of flat white boxes drifting slowly ---------------
  const cloudMat = new THREE.MeshLambertMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.88,
    fog: false, // clouds stay crisp even at distance
  });
  const clouds = [];
  for (let i = 0; i < 12; i++) {
    const group = new THREE.Group();
    const puffs = 3 + Math.floor(rnd() * 3);
    for (let p = 0; p < puffs; p++) {
      const w = 6 + rnd() * 10;
      const d = 5 + rnd() * 8;
      const h = 1.5 + rnd() * 1.5;
      const box = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), cloudMat);
      box.position.set((rnd() - 0.5) * 14, (rnd() - 0.5) * 1.5, (rnd() - 0.5) * 10);
      group.add(box);
    }
    group.position.set((rnd() - 0.5) * 320, 62 + rnd() * 10, (rnd() - 0.5) * 320);
    group.userData.speed = 1.2 + rnd() * 1.4; // blocks per second
    scene.add(group);
    clouds.push(group);
  }

  const WRAP = 180; // clouds wrap around the camera within this radius
  const sunDir = new THREE.Vector3();
  const tmpColor = new THREE.Color();

  function applyTime() {
    // Sun path: rises in the "east" (+x), sets in the "west" (-x), with a
    // slight z tilt so it is never exactly overhead.
    const angle = (time - 0.25) * Math.PI * 2;
    const elevation = Math.sin(angle);
    sunDir.set(Math.cos(angle), elevation, 0.3).normalize();

    // Daylight factor: 0 at night, 1 in full day, with a soft dawn/dusk.
    const daylight = smoothstep(-0.12, 0.22, elevation);
    const night = 1 - daylight;
    // Sunset/sunrise tint peaks while the sun hugs the horizon.
    const sunset = Math.max(0, 1 - Math.abs(elevation) * 4);

    // Sky + fog + background colors.
    tmpColor.copy(NIGHT_TOP).lerp(DAY_TOP, daylight);
    skyMat.uniforms.topColor.value.copy(tmpColor);
    tmpColor.copy(NIGHT_HORIZON).lerp(DAY_HORIZON, daylight);
    tmpColor.lerp(SUNSET_TINT, sunset * 0.55);
    skyMat.uniforms.horizonColor.value.copy(tmpColor);
    if (scene.fog) scene.fog.color.copy(tmpColor);
    if (scene.background && scene.background.isColor) scene.background.copy(tmpColor);

    // Sun & moon placement + fade.
    const center = sky.position; // kept in sync with the camera by update()
    sunSprite.position.set(
      center.x + sunDir.x * 195,
      center.y + sunDir.y * 195,
      center.z + sunDir.z * 195
    );
    sunSprite.material.opacity = Math.min(1, Math.max(0, elevation * 3 + 0.3));
    moonSprite.position.set(
      center.x - sunDir.x * 195,
      center.y - sunDir.y * 195,
      center.z - sunDir.z * 195
    );
    moonSprite.material.opacity = night;

    // Stars fade in with night.
    starMat.opacity = night * 0.95;
    stars.visible = night > 0.02;

    // Lights: warm directional sun by day, faint cool moonlight by night.
    if (lights) {
      lights.sun.position.set(sunDir.x * 100, Math.max(sunDir.y, 0.05) * 100, sunDir.z * 100);
      lights.sun.intensity = 0.7 * daylight;
      tmpColor.copy(SUN_SET).lerp(SUN_DAY, smoothstep(0, 0.35, elevation));
      lights.sun.color.copy(tmpColor);
      lights.hemi.intensity = 0.22 + 0.68 * daylight;
    }

    // Clouds dim at night.
    cloudMat.color.setScalar(0.35 + 0.65 * daylight);

    return { daylight, night, sunset };
  }

  let lastState = applyTime();

  function update(dt, center) {
    time = (time + dt / DAY_LENGTH) % 1;
    sky.position.copy(center);
    stars.position.copy(center);
    lastState = applyTime();
    for (const c of clouds) {
      c.position.x += c.userData.speed * dt;
      if (c.position.x > center.x + WRAP) c.position.x -= WRAP * 2;
      if (c.position.x < center.x - WRAP) c.position.x += WRAP * 2;
    }
  }

  return {
    update,
    setTime: (t) => { time = ((t % 1) + 1) % 1; lastState = applyTime(); },
    get time() { return time; },
    get daylight() { return lastState.daylight; },
    sky, sunSprite, moonSprite, stars, clouds,
  };
}