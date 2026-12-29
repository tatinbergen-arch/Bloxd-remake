// ---------------------------------------------------------------------------
// Player characters: rigged blocky avatars with procedural pixel-art skins.
// Each remote player gets a unique palette derived from their network hue:
// shirt, pants, hair and skin tones, all drawn as 16x16 noise textures in
// the same style as the block atlas. Limbs pivot at hips/shoulders and swing
// with a walk cycle driven by movement speed.
// ---------------------------------------------------------------------------

import * as THREE from 'three';

// Deterministic PRNG so a given hue always yields the same skin.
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

// Palette derived from the player's hue (0..360).
function palettes(hue) {
  const h = ((hue % 360) + 360) % 360;
  return {
    shirt: { h, s: 0.62, l: 0.50 },
    shirtDark: { h, s: 0.62, l: 0.36 },
    pants: { h: (h + 30) % 360, s: 0.45, l: 0.30 },
    shoes: { h: 25, s: 0.30, l: 0.20 },
    skin: { h: 27, s: 0.45, l: 0.68 },
    hair: { h, s: 0.50, l: 0.20 },
  };
}

function css(c, dl = 0) {
  return `hsl(${c.h}, ${Math.round(c.s * 100)}%, ${Math.round((c.l + dl) * 100)}%)`;
}

// Draw a noisy 16x16 fill (the base texture look of every skin part).
function fillNoise(ctx, rnd, c, x0 = 0, y0 = 0, w = 16, h = 16, variance = 0.07) {
  for (let y = y0; y < y0 + h; y++) {
    for (let x = x0; x < x0 + w; x++) {
      ctx.fillStyle = css(c, (rnd() - 0.5) * variance);
      ctx.fillRect(x, y, 1, 1);
    }
  }
}

function makeTileTexture(draw) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 16;
  const ctx = canvas.getContext('2d');
  draw(ctx);
  const tex = new THREE.CanvasTexture(canvas);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// --- individual skin part drawings -----------------------------------------

function drawFace(ctx, rnd, pal) {
  fillNoise(ctx, rnd, pal.skin);
  // hair fringe across the top rows
  fillNoise(ctx, rnd, pal.hair, 0, 0, 16, 3, 0.05);
  // eyes: white sclera + dark pupil
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(3, 6, 3, 2);
  ctx.fillRect(10, 6, 3, 2);
  ctx.fillStyle = '#2a2a33';
  ctx.fillRect(4, 6, 1, 2);
  ctx.fillRect(11, 6, 1, 2);
  // mouth
  ctx.fillStyle = css({ h: 0, s: 0.4, l: 0.35 });
  ctx.fillRect(6, 11, 4, 1);
}

function drawHair(ctx, rnd, pal) {
  fillNoise(ctx, rnd, pal.hair, 0, 0, 16, 16, 0.05);
}

function drawShirt(ctx, rnd, pal) {
  fillNoise(ctx, rnd, pal.shirt);
  // belt along the bottom
  fillNoise(ctx, rnd, pal.shoes, 0, 14, 16, 2, 0.04);
}

function drawArm(ctx, rnd, pal) {
  fillNoise(ctx, rnd, pal.shirt, 0, 0, 16, 10); // sleeve
  fillNoise(ctx, rnd, pal.skin, 0, 10, 16, 6);  // hand
}

function drawLeg(ctx, rnd, pal) {
  fillNoise(ctx, rnd, pal.pants, 0, 0, 16, 12);
  fillNoise(ctx, rnd, pal.shoes, 0, 12, 16, 4); // shoe
}

// --- character rig ------------------------------------------------------------

// BoxGeometry material order: [+x, -x, +y, -y, +z, -z]. The character's
// front faces -Z (matching the player's yaw convention), so the face texture
// goes on the -Z slot (index 5).
function mats(sides, top, bottom, front) {
  return [sides, sides, top, bottom, sides, front];
}

export function createPlayerCharacter(hue) {
  const rnd = mulberry32(1000 + Math.round(hue * 7));
  const pal = palettes(hue);

  const texFace = makeTileTexture(c => drawFace(c, rnd, pal));
  const texHair = makeTileTexture(c => drawHair(c, rnd, pal));
  const texShirt = makeTileTexture(c => drawShirt(c, rnd, pal));
  const texArm = makeTileTexture(c => drawArm(c, rnd, pal));
  const texLeg = makeTileTexture(c => drawLeg(c, rnd, pal));

  const lambert = (map) => new THREE.MeshLambertMaterial({ map });
  const matHead = mats(
    lambert(texHair), lambert(texHair), lambert(texHair), lambert(texFace)
  );
  const matTorso = mats(
    lambert(texShirt), lambert(texShirt), lambert(texShirt), lambert(texShirt)
  );
  const matArm = mats(
    lambert(texArm), lambert(texArm), lambert(texArm), lambert(texArm)
  );
  const matLeg = mats(
    lambert(texLeg), lambert(texLeg), lambert(texLeg), lambert(texLeg)
  );

  const group = new THREE.Group(); // origin at the feet, total height ~1.9

  // Legs pivot at the hips (top of each leg) so they swing naturally.
  function limb(w, h, d, material, px, py) {
    const pivot = new THREE.Group();
    pivot.position.set(px, py, 0);
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
    mesh.position.y = -h / 2; // hangs from the pivot
    pivot.add(mesh);
    group.add(pivot);
    return pivot;
  }

  const legL = limb(0.22, 0.72, 0.22, matLeg, 0.11, 0.72);
  const legR = limb(0.22, 0.72, 0.22, matLeg, -0.11, 0.72);
  const armL = limb(0.20, 0.66, 0.20, matArm, 0.35, 1.38);
  const armR = limb(0.20, 0.66, 0.20, matArm, -0.35, 1.38);

  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.72, 0.26), matTorso);
  torso.position.y = 1.08;
  group.add(torso);

  const head = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.48, 0.48), matHead);
  head.position.y = 1.68;
  group.add(head);

  // --- animation state ------------------------------------------------------
  let walkPhase = 0;
  let currentYaw = 0;

  function update(dt, speed) {
    walkPhase += dt * (2 + speed * 3.2);
    const amp = Math.min(1, speed / 3.5) * 0.75;
    const swing = Math.sin(walkPhase) * amp;
    legL.rotation.x = swing;
    legR.rotation.x = -swing;
    armL.rotation.x = -swing * 0.85;
    armR.rotation.x = swing * 0.85;
  }

  // Smoothly turn toward a target yaw (shortest angular path).
  function faceTowards(yaw, dt) {
    let d = yaw - currentYaw;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    currentYaw += d * Math.min(1, dt * 10);
    group.rotation.y = currentYaw;
  }

  return { group, head, torso, legL, legR, armL, armR, update, faceTowards };
}