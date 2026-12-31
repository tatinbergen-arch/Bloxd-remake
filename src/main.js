import * as THREE from 'three';
import { World, CHUNK_SIZE, WORLD_HEIGHT, buildChunkGeometry, biomeAt, BIOME_PLAINS, BIOME_FOREST, BIOME_DESERT, gateSite } from './world.js';
import { Player } from './player.js';
import { raycastVoxel, BlockHighlight } from './raycast.js';
import { CrackOverlay, ParticleBurst } from './effects.js';
import { AIR, WATER, CHEST, RUNE_STONE, COAL_ORE, IRON_ORE, GOLD_ORE, getBlock, getHardness, isSolid, isPlant, placeableBlocks } from './blocks.js';
import { saveGame, loadSave } from './save.js';
import {
  loadWorldsIndex, saveWorldsIndex, getActiveWorld, findWorldBySeed,
  createWorldEntry, setActiveWorld, deleteWorldEntry, hashSeed,
  SHARED_WORLD_SEED, setPendingMultiplayer, takePendingMultiplayer,
} from './worlds.js';
import { createBlockTexture } from './textures.js';
import { createSky, SKY_HORIZON } from './sky.js';
import { createMenuDiorama } from './menudiorama.js';
import { createPlayerCharacter } from './playerskin.js';
import { settings, loadSettings, saveSettings } from './settings.js';
import { Network } from './network.js';
import { AudioEngine } from './audio.js';
import { Physics } from './physics.js';
import { Inventory, isCollectible, descName, maxStack, sameDesc } from './inventory.js';
import { ChestStore, resolveChestStores, makeChestView } from './chests.js';
import { DropManager } from './drops.js';
import { GoalTracker, TRACKS, MILESTONES } from './goals.js';
import { matchRecipe } from './recipes.js';
import { getItem, TIERS, ITEMS, itemIconSVG, armorIconSVG, ARMOR_SLOT_TYPES, ARMOR_SLOT_NAMES, BLOCK_TOOL_CATEGORY, BLOCK_MIN_TIER, TIER_SPEED, itemDamage, HAND_DAMAGE } from './items.js';
import { Health, MAX_HEALTH, MAX_BREATH } from './health.js';
import { MobManager } from './mobs.js';
import { KRAG_MELEE_DAMAGE } from './krags.js';
import { BOSS_MELEE_DAMAGE } from './boss.js';
// J3: Post-processing for bloom effect.
import { EffectComposer } from '../vendor/three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from '../vendor/three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from '../vendor/three/examples/jsm/postprocessing/UnrealBloomPass.js';

// NOTE: guns are SHELVED — src/guns.js (and the gun sounds in audio.js) stay
// on disk, dormant and unimported, so they can be rewired later.

// Load persisted settings first — the world setup below reads
// settings.renderDistance (Piece D), and the settings panel syncs from it.
loadSettings();

// Game state machine: 'menu' (title screen) → 'playing' ↔ 'paused'.
// `menuPanel` tracks which panel is open on the title screen:
// 'main' | 'create' | 'worldlist' | 'settings' | 'help'.
let state = 'menu';
let menuPanel = 'main';

// ---------------------------------------------------------------------------
// Renderer / scene / camera
// ---------------------------------------------------------------------------
const canvas = document.getElementById('game');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
// J1: ACES filmic tone mapping — highlights roll off like film instead of
// clipping, and midtones get a subtle contrast/saturation curve. Exposure
// compensates for ACES' midtone darkening (tuned against pixel measurements).
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.25;

const scene = new THREE.Scene();
scene.background = new THREE.Color(SKY_HORIZON);
// Fog scales with the render-distance setting (Piece D) so distant chunks
// fade in nicely at any distance. applyRenderDistance() keeps it in sync.
const fogReach = settings.renderDistance * CHUNK_SIZE;
scene.fog = new THREE.Fog(SKY_HORIZON, fogReach * 0.6, fogReach * 1.4); // matches the sky horizon

const camera = new THREE.PerspectiveCamera(
  75,
  window.innerWidth / window.innerHeight,
  0.1,
  300
);

// Lights (multiplied with baked vertex shading for a soft 3D look)
const hemi = new THREE.HemisphereLight(0xffffff, 0x88aaff, 0.9);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xffffff, 0.7);
sun.position.set(30, 60, 20);
scene.add(sun);

// J2: Sun shadow maps — PCF soft shadows, player-following ortho camera.
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.near = 0.5;
sun.shadow.camera.far = 300;
// Shadow camera covers a 80×80 block area around the player (larger to ensure coverage).
const SHADOW_EXTENT = 40;
sun.shadow.camera.left = -SHADOW_EXTENT;
sun.shadow.camera.right = SHADOW_EXTENT;
sun.shadow.camera.top = SHADOW_EXTENT;
sun.shadow.camera.bottom = -SHADOW_EXTENT;
sun.shadow.bias = -0.0005;
sun.shadow.normalBias = 0.05;
scene.add(sun.target);

// J2: Torch point-light pool (capped at 4, nearest to player, flickering).
const TORCH_LIGHT_COUNT = 4;
const torchLights = [];
for (let i = 0; i < TORCH_LIGHT_COUNT; i++) {
  const pl = new THREE.PointLight(0xffaa44, 0, 14, 1.5);
  pl.visible = false;
  scene.add(pl);
  torchLights.push(pl);
}

// Sky dome, sun/moon, stars and drifting clouds (follow the camera every
// frame and drive the day/night lighting).
const skySystem = createSky(scene, { hemi, sun });

// J3: Post-processing for bloom effect — makes bright lights (torches, sun)
// glow softly. Threshold controls which pixels bloom, strength controls
// intensity, radius controls the blur size.
const composer = new EffectComposer(renderer);
const renderPass = new RenderPass(scene, camera);
composer.addPass(renderPass);
const bloomPass = new UnrealBloomPass(
  new THREE.Vector2(window.innerWidth, window.innerHeight),
  0.5,  // strength — bloom intensity
  0.4,  // radius — blur radius
  0.85  // threshold — luminance threshold for bloom
);
composer.addPass(bloomPass);

// ---------------------------------------------------------------------------
// World — created from the active entry in the world registry (worlds.js).
// Each world has its own seed and game mode; the registry migrates the old
// single save into world #1 on first run.
// ---------------------------------------------------------------------------
const worldsIndex = loadWorldsIndex();
const activeWorld = getActiveWorld(worldsIndex);
const gameMode = activeWorld && activeWorld.mode === 'survival' ? 'survival' : 'creative';
const world = new World(activeWorld ? activeWorld.seed : SHARED_WORLD_SEED);
// Render distance comes from the settings panel (Piece D). The slider can
// change it live; applyRenderDistance() re-tunes the streaming radii + fog.
const RENDER_RADIUS = settings.renderDistance; // chunks in each direction
world.generateArea(RENDER_RADIUS); // terrain + trees for the initial area
world.enableLighting(); // compute skylight + torch light before any meshing
// Chunk streaming: keep a one-chunk buffer ring beyond the render radius and
// unload anything that drifts further away. Both radii follow the setting.
function applyRenderDistance() {
  world.streamRadius = settings.renderDistance + 1;
  world.disposeRadius = settings.renderDistance + 3;
  const reach = settings.renderDistance * CHUNK_SIZE;
  scene.fog.near = reach * 0.6;
  scene.fog.far = reach * 1.4;
}
applyRenderDistance();

const blockTexture = createBlockTexture();
const chunkMaterial = new THREE.MeshLambertMaterial({ vertexColors: true, map: blockTexture });
// J4: wind sway on leaves. The mesher tags leaf vertices with aSway=1; the
// vertex shader below bends them with two overlapping sine waves driven by a
// shared uTime uniform. Positions are world-space, so the sway is continuous
// across chunk borders. Non-leaf vertices (aSway=0) are untouched.
const windTime = { value: 0 };
chunkMaterial.onBeforeCompile = (shader) => {
  shader.uniforms.uTime = windTime;
  shader.vertexShader = 'uniform float uTime;\nattribute float aSway;\n' + shader.vertexShader.replace(
    '#include <begin_vertex>',
    `#include <begin_vertex>
    if (aSway > 0.5) {
      float sway = sin(uTime * 1.6 + position.x * 0.45 + position.z * 0.45) * 0.6
                 + sin(uTime * 2.4 + position.x * 0.30 - position.z * 0.20) * 0.4;
      transformed.x += sway * 0.06;
      transformed.z += sway * 0.04;
    }`
  );
};
const plantMaterial = new THREE.MeshLambertMaterial({
  vertexColors: true,
  side: THREE.DoubleSide,
  map: blockTexture,
  alphaTest: 0.5, // cut out the transparent background of plant tiles
});
const waterMaterial = new THREE.MeshLambertMaterial({
  vertexColors: true,
  map: blockTexture,
  transparent: true,
  opacity: 0.72,
  depthWrite: false,
  side: THREE.DoubleSide,
});
// Animated water: top faces (normal.y > 0.5) bob with two overlapping sine
// waves driven by a shared uTime uniform (advanced every frame in animate()).
// Positions are world-space, so waves stay continuous across chunk borders.
// J4: also adds a fresnel sky-reflection at grazing angles and a depth tint
// (deep water reads darker/more saturated) via the aDepth vertex attribute.
const waterTime = { value: 0 };
waterMaterial.onBeforeCompile = (shader) => {
  shader.uniforms.uTime = waterTime;
  // Vertex: declare the depth attribute + world-space varyings, keep the waves.
  shader.vertexShader = [
    'uniform float uTime;',
    'attribute float aDepth;',
    'varying vec3 vWorldPos;',
    'varying vec3 vWorldNormal;',
    'varying float vDepth;',
    '',
  ].join('\n') + shader.vertexShader.replace(
    '#include <begin_vertex>',
    `#include <begin_vertex>
    if (normal.y > 0.5) {
      float w = sin(position.x * 0.55 + uTime * 1.7) * 0.55
              + sin(position.z * 0.45 + uTime * 1.2) * 0.35
              + sin((position.x + position.z) * 0.30 + uTime * 0.8) * 0.25;
      transformed.y += w * 0.07;
    }
    vDepth = aDepth;
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    vWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`
  );
  // Fragment: declare the varyings, then shade fresnel + depth tint right
  // after outgoingLight is assembled (so fog + tone mapping still apply).
  shader.fragmentShader = [
    'varying vec3 vWorldPos;',
    'varying vec3 vWorldNormal;',
    'varying float vDepth;',
    '',
  ].join('\n') + shader.fragmentShader.replace(
    'vec3 outgoingLight = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + totalEmissiveRadiance;',
    `vec3 outgoingLight = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + totalEmissiveRadiance;
    // J4: water fresnel + depth tint.
    {
      vec3 viewDir = normalize(cameraPosition - vWorldPos);
      vec3 wNormal = normalize(vWorldNormal);
      if (!gl_FrontFacing) wNormal = -wNormal; // double-sided: face the viewer
      float ndv = clamp(dot(viewDir, wNormal), 0.0, 1.0);
      float fresnel = pow(1.0 - ndv, 3.0);
      // Depth tint: deeper water -> darker, more saturated blue.
      float depthFactor = clamp((vDepth - 1.0) / 7.0, 0.0, 1.0);
      outgoingLight = mix(outgoingLight, outgoingLight * vec3(0.30, 0.50, 0.80), depthFactor * 0.7);
      // Fresnel: grazing angles pick up a sky-ish reflection tint.
      vec3 fresnelColor = vec3(0.50, 0.65, 0.80);
      outgoingLight = mix(outgoingLight, fresnelColor, fresnel * 0.5);
    }`
  );
};

// Title-screen diorama: a randomly generated preview world orbiting behind
// the menu. Built a moment after load so the menu UI appears instantly and
// the world fades in. Shares the chunk/plant/water materials with the game.
const diorama = createMenuDiorama({
  chunk: chunkMaterial,
  plant: plantMaterial,
  water: waterMaterial,
});
setTimeout(() => diorama.build(), 60);

function swapMesh(chunk, slot, geometry, material) {
  const existing = chunk[slot];
  if (existing) {
    scene.remove(existing);
    existing.geometry.dispose();
    chunk[slot] = null;
  }
  if (geometry) {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = true;
    // J2: Shadows — opaque chunks cast + receive; plants/water don't cast
    // (alphaTest plants would shadow incorrectly; water is transparent).
    if (slot === 'mesh') {
      mesh.castShadow = true;
      mesh.receiveShadow = true;
    }
    scene.add(mesh);
    chunk[slot] = mesh;
  }
}

function buildMesh(chunk) {
  const { opaque, plants, water } = buildChunkGeometry(world, chunk);
  swapMesh(chunk, 'mesh', opaque, chunkMaterial);
  swapMesh(chunk, 'plantMesh', plants, plantMaterial);
  swapMesh(chunk, 'waterMesh', water, waterMaterial);
  chunk.dirty = false;
}

// Build all chunk meshes up front.
for (const chunk of world.chunks.values()) {
  buildMesh(chunk);
}

// ---------------------------------------------------------------------------
// Player
// ---------------------------------------------------------------------------
// Procedural audio (synthesized, no files). Created before the player so the
// player can trigger footstep/jump/land/splash sounds. Volume is re-synced
// after settings load (see below).
const audio = new AudioEngine(settings);
const player = new Player(camera, world, canvas, audio);
player.spawnAt(0.5, 0.5);

// Debug handle (used for testing; harmless in production)
window.__game = { player, world, camera, scene, renderer, blockTexture, skySystem, audio,
  get physics() { return physics; },
  get activeWorld() { return activeWorld; },
  get gameMode() { return gameMode; },
  get worldsIndex() { return worldsIndex; },
  get inventory() { return inventory; },
  get chestStore() { return chestStore; },
  get chestOpen() { return chestOpen; },
  get openChest() { return openChest; },
  get closeChest() { return closeChest; },
  get heldStack() { return heldStack; },
  get health() { return health; },
  get openInventory() { return openInventory; },
  get closeInventory() { return closeInventory; },
  get target() { return target; },
  get selectedBlock() { return selectedBlockId(); },
  get breaking() { return breaking; },
  get particles() { return particles; },
  get mobs() { return mobManager; },
  get drops() { return drops; }, // Piece M3 test hook: dropped-item manager
  get goals() { return goals; }, // Piece M4 test hook: goal tracker (data layer)
  get gateSite() { return gateSite(world.seed); }, // Piece M5a test hook: boss-site location
  get boss() { // Piece M5b test hook: the active Gate Warden (or null)
    for (const m of mobManager.mobs) if (m.kind === 'boss') return m;
    return null;
  },
  summonBoss: () => summonBoss(), // Piece M5b test hook: trigger the summon
  get goalsOpen() { return goalsOpen; }, // Piece M4c test hook: goals panel state
  openGoals: () => openGoals(), // Piece M4c test hook
  closeGoals: () => closeGoals(), // Piece M4c test hook
  get diorama() { return diorama; },
  selectSlot,
  get selectedIndex() { return selectedIndex; },
  get activeTool() { return activeTool(); },
  get heldDamage() { return heldItemDamage(); }, // Piece M2 test hook
  addItem: (key, n) => { inventory.itemAdd(key, n || 1); renderHotbar(); },
  removeItem: (key, n) => { inventory.itemRemove(key, n || 1); renderHotbar(); },
  // Crafting-grid test hooks (Piece G2): inspect/place/clear cells, craft.
  get craftGrid() { return craftGrid.map((c) => (c ? { ...c } : null)); },
  placeCraft: (i, desc) => { craftGrid[i] = { ...desc }; renderInventory(); },
  clearCraft: () => { craftGrid.fill(null); renderInventory(); },
  doCraft,
  // Mining test hook (Piece G3): speed multiplier a block would get right now.
  miningSpeed: (id) => miningSpeed(id),
  get crack() { return crack; },
  get restoredFromSave() { return restoredFromSave; },
  get network() { return network; },
  get remotePlayers() { return remotePlayers; },
  get playerNames() { return playerNames; },
  get displayName() { return displayName; },
  get waterTime() { return waterTime.value; },
  get windTime() { return windTime.value; },
  get state() { return state; },
  place: (t) => placeBlock(t), // test hook: place at an explicit target
  save: doSave,
  // Test hook: render the scene twice with different water times into an
  // offscreen buffer and report how many pixels differ. sameDiff must be 0
  // (identical inputs → identical frames); diff > 0 proves the waves move
  // water geometry.
  waterWaveCheck: (t0, t1, w = 320, h = 200) => {
    const rt = new THREE.WebGLRenderTarget(w, h);
    const buf = new Uint8Array(w * h * 4);
    const grab = () => {
      renderer.setRenderTarget(rt);
      renderer.render(scene, camera);
      renderer.readRenderTargetPixels(rt, 0, 0, w, h, buf);
      renderer.setRenderTarget(null);
      return buf.slice();
    };
    const saved = waterTime.value;
    waterTime.value = t0; const a = grab();
    waterTime.value = t0; const a2 = grab(); // control: same time → identical
    waterTime.value = t1; const b = grab();
    waterTime.value = saved;
    rt.dispose();
    let sameDiff = 0, diff = 0;
    for (let i = 0; i < buf.length; i++) {
      if (a[i] !== a2[i]) sameDiff++;
      if (a[i] !== b[i]) diff++;
    }
    return { sameDiff, diff, pixels: w * h };
  },
  // Test hook (J4): same idea as waterWaveCheck but for the leaf wind sway.
  // Freezes waterTime (so water is still) and varies windTime; any pixel diff
  // comes from aSway>0 geometry (leaves) moving. sameDiff must be 0.
  windWaveCheck: (t0, t1, w = 320, h = 200) => {
    const rt = new THREE.WebGLRenderTarget(w, h);
    const buf = new Uint8Array(w * h * 4);
    const grab = () => {
      renderer.setRenderTarget(rt);
      renderer.render(scene, camera);
      renderer.readRenderTargetPixels(rt, 0, 0, w, h, buf);
      renderer.setRenderTarget(null);
      return buf.slice();
    };
    const savedWind = windTime.value;
    const savedWater = waterTime.value;
    waterTime.value = 123.4; // freeze water so it can't contribute to the diff
    windTime.value = t0; const a = grab();
    windTime.value = t0; const a2 = grab(); // control: same time -> identical
    windTime.value = t1; const b = grab();
    windTime.value = savedWind;
    waterTime.value = savedWater;
    rt.dispose();
    let sameDiff = 0, diff = 0;
    for (let i = 0; i < buf.length; i++) {
      if (a[i] !== a2[i]) sameDiff++;
      if (a[i] !== b[i]) diff++;
    }
    return { sameDiff, diff, pixels: w * h };
  } };

// ---------------------------------------------------------------------------
// Block targeting + hotbar
// ---------------------------------------------------------------------------
const highlight = new BlockHighlight(scene);
let target = null; // { x, y, z, face } of block under crosshair

// Hotbar UI
let selectedIndex = 0;
const hotbarEl = document.getElementById('hotbar');
const blockNameEl = document.getElementById('blockname');
let blockNameTimeout = null;

// The hotbar is the first 9 inventory slots (Piece K3) — blocks and tools
// share it, Minecraft-style. Selecting a slot = holding what's in it: a
// block places, a tool mines, an empty slot = bare hands. Both game modes
// use the same 9 slots; creative fills them from its E-menu palette.
function selectedSlot() {
  return inventory.slots[selectedIndex] || null;
}

// The block the selected hotbar slot would place — AIR if the slot holds a
// tool, a material, or nothing (nothing to place).
function selectedBlockId() {
  const s = selectedSlot();
  if (!s || s.desc.kind !== 'block') return AIR;
  return s.desc.id;
}

const HOTBAR_SLOTS = 9; // inventory slots 0-8 (mirrors inventory.js)

function renderHotbar() {
  hotbarEl.innerHTML = '';
  for (let i = 0; i < HOTBAR_SLOTS; i++) {
    const s = inventory.slots[i];
    const slot = document.createElement('div');
    slot.className = 'slot' + (s ? '' : ' empty') + (i === selectedIndex ? ' selected' : '');
    const num = document.createElement('span');
    num.className = 'num';
    num.textContent = String(i + 1);
    slot.appendChild(num);
    if (s) {
      if (s.desc.kind === 'block') {
        const b = getBlock(s.desc.id);
        slot.title = b.name;
        const swatch = document.createElement('span');
        swatch.className = 'swatch';
        swatch.style.background = '#' + b.color.toString(16).padStart(6, '0');
        slot.appendChild(swatch);
      } else {
        // Tools & materials render with their item icon.
        slot.title = getItem(s.desc.key).name;
        slot.insertAdjacentHTML('beforeend', itemIconSVG(s.desc.key));
      }
      const count = document.createElement('span');
      count.className = 'count'; // plain number (survival) / ∞ (creative)
      count.textContent = gameMode === 'creative' ? '∞' : String(s.count);
      slot.appendChild(count);
    }
    slot.addEventListener('click', () => selectSlot(i));
    hotbarEl.appendChild(slot);
  }
}

function showBlockName() {
  const s = selectedSlot();
  const name = s
    ? (s.desc.kind === 'block' ? getBlock(s.desc.id).name : getItem(s.desc.key).name)
    : null;
  if (!name) { // empty slot (bare hands): nothing to name
    blockNameEl.style.opacity = 0;
    return;
  }
  blockNameEl.textContent = name;
  blockNameEl.style.opacity = 1;
  clearTimeout(blockNameTimeout);
  blockNameTimeout = setTimeout(() => { blockNameEl.style.opacity = 0; }, 1200);
}

function selectSlot(i) {
  selectedIndex = ((i % HOTBAR_SLOTS) + HOTBAR_SLOTS) % HOTBAR_SLOTS;
  renderHotbar();
  showBlockName();
}

// ---------------------------------------------------------------------------
// Active tool (Piece K3): tools are real inventory items — the tool mining
// uses is whatever sits in the selected hotbar slot. No belt, no Q cycling:
// select the slot (1-9 / wheel / click) and that's what you hold.
// ---------------------------------------------------------------------------

// The tool mining actually uses right now: the item in the selected hotbar
// slot, if it's a tool. null = bare hands (a block, a material, or nothing).
function activeTool() {
  const s = selectedSlot();
  if (!s || s.desc.kind !== 'item') return null;
  const def = getItem(s.desc.key);
  if (!def || def.kind !== 'tool') return null;
  if (gameMode === 'creative') return def;
  return s.count > 0 ? def : null;
}

// Damage the currently held item deals per hit (Piece M2 damage table):
// sword 4/5/6 · axe 4/5/6 · pickaxe 3/4/5 · shovel 2/3/4 · bare hands 1.
// An empty (or absent) slot in survival counts as bare hands — same rule
// activeTool uses for mining.
function heldItemDamage() {
  const s = selectedSlot();
  if (!s || s.desc.kind !== 'item') return HAND_DAMAGE;
  const def = getItem(s.desc.key);
  if (!def || def.kind !== 'tool') return HAND_DAMAGE;
  if (gameMode !== 'creative' && s.count <= 0) return HAND_DAMAGE;
  return itemDamage(def);
}

// M4b: what the player is holding RIGHT NOW, for the mob_kill goal event —
// 'hands' or the tool type ('sword'/'axe'/'pickaxe'/'shovel'). Same empty/
// absent-slot rule as heldItemDamage.
function heldWeaponName() {
  const s = selectedSlot();
  if (!s || s.desc.kind !== 'item') return 'hands';
  const def = getItem(s.desc.key);
  if (!def || def.kind !== 'tool') return 'hands';
  if (gameMode !== 'creative' && s.count <= 0) return 'hands';
  return def.type;
}

// ---------------------------------------------------------------------------
// Restore a previous save (if any): block edits + player state.
// Chunks marked dirty by the edits are rebuilt automatically in the main loop.
// ---------------------------------------------------------------------------
const save = loadSave(activeWorld ? activeWorld.id : 1);
let restoredFromSave = false;
if (save && save.seed === world.seed) {
  world.applyMods(save.mods || []);
  if (save.player) {
    const { x, y, z, yaw, pitch } = save.player;
    // The world is infinite now (chunk streaming) — no position clamping.
    if ([x, y, z, yaw, pitch].every(Number.isFinite) &&
        y >= 0 && y < WORLD_HEIGHT) {
      player.position.set(x, y, z);
      player.velocity.set(0, 0, 0);
      player.resetFall(); // don't carry a stale fall apex into the restored spot
      player.yaw = yaw;
      player.pitch = pitch;
      restoredFromSave = true;
    }
  }
  if (Number.isInteger(save.selectedIndex) &&
      save.selectedIndex >= 0 && save.selectedIndex < HOTBAR_SLOTS) {
    selectedIndex = save.selectedIndex; // hotbar renders below, after inventory restore
  }
}

// ---------------------------------------------------------------------------
// Inventory: blocks collected by mining, persisted with the save.
// ---------------------------------------------------------------------------
const inventory = new Inventory();
// Slot-based inventory (Piece K1). loadSave migrates v2 saves to the v3 slot
// format, so `save.slots` / `save.armor` are present for a matching seed.
if (save && save.seed === world.seed) {
  const restored = Inventory.deserialize(save);
  inventory.slots = restored.slots;
  inventory.armor = restored.armor;
}
// (The tool belt is gone in K3 — tools are hotbar items now, so there is no
// selTool to restore. Old saves that carry the field simply ignore it.)

// ---------------------------------------------------------------------------
// Chest storage (Piece L): one 27-slot container per placed chest, keyed by
// position. Persisted with the save as an optional `chests` pack — saves
// without it simply start with no stored items.
// ---------------------------------------------------------------------------
const chestStore = new ChestStore();
if (save && save.seed === world.seed && save.chests) {
  chestStore.deserialize(save.chests);
}

// ---------------------------------------------------------------------------
// Dropped items (Piece M3 — No Mercy): everything a player dies with in a
// No Mercy world scatters here as recoverable drops. Persisted with the save
// (`drops` pack) — they are the player's lost property, not transient mobs.
// ---------------------------------------------------------------------------
const drops = new DropManager(world, scene, inventory);
if (save && save.seed === world.seed && Array.isArray(save.drops)) {
  drops.deserialize(save.drops);
}
drops.onPickedUp = (drop, taken) => {
  showToast(`Picked up ${taken}× ${descName(drop.desc)}`);
  renderHotbar();
  if (inventoryOpen) renderInventory();
};

// ---------------------------------------------------------------------------
// Goals / milestones (Piece M4): parallel tracks, optional flavor, progress +
// toast popups only. Per-world progress persisted with the save (`goals`
// pack — a new world starts with zero progress). Event wiring (M4b) and the
// G-key panel (M4c) come next; this is the data layer + persistence.
// ---------------------------------------------------------------------------
const goals = new GoalTracker();
if (save && save.seed === world.seed && save.goals) {
  goals.deserialize(save.goals);
}

// ---------------------------------------------------------------------------
// Goals panel (Piece M4c): the G key opens a browsable panel showing every
// track and milestone with live progress. Milestone completions pop a
// prominent toast (queued so simultaneous completions don't overlap). The
// panel is a paused-state overlay, same model as the inventory/chest screens.
// ---------------------------------------------------------------------------
let goalsOpen = false;
const goalsEl = document.getElementById('goals-menu');
const goalsTracksEl = document.getElementById('goals-tracks');
const goalsSummaryEl = document.getElementById('goals-summary');

function renderGoals() {
  // Overall summary across every track.
  let totalDone = 0;
  for (const m of MILESTONES) if (goals.done.has(m.id)) totalDone++;
  goalsSummaryEl.textContent = `${totalDone} / ${MILESTONES.length} complete`;
  goalsTracksEl.innerHTML = '';
  for (const track of TRACKS) {
    const sum = goals.trackSummary(track.id);
    const section = document.createElement('div');
    section.className = 'goals-track';

    const head = document.createElement('div');
    head.className = 'goals-track-head';
    const icon = document.createElement('span');
    icon.className = 'goals-track-icon';
    icon.textContent = track.icon;
    const name = document.createElement('span');
    name.className = 'goals-track-name';
    name.style.color = track.color;
    name.textContent = track.name;
    head.appendChild(icon);
    head.appendChild(name);
    // Teaser tracks (the final boss) get a "future update" banner so the
    // locked culminating goal reads clearly at the track level (M4d).
    if (track.teaser) {
      const lock = document.createElement('span');
      lock.className = 'goals-track-lock';
      lock.textContent = '🔒 Future update';
      head.appendChild(lock);
    }
    const count = document.createElement('span');
    count.className = 'goals-track-count';
    count.textContent = `${sum.done}/${sum.total}`;
    head.appendChild(count);
    section.appendChild(head);

    const list = document.createElement('div');
    list.className = 'goals-list';
    for (const m of MILESTONES) {
      if (m.track !== track.id) continue;
      list.appendChild(renderGoalRow(m, track));
    }
    section.appendChild(list);
    goalsTracksEl.appendChild(section);
  }
}

function renderGoalRow(m, track) {
  const p = goals.progressOf(m.id);
  const row = document.createElement('div');
  row.className = 'goal-row';
  if (p.done) row.classList.add('done');
  if (m.teaser) row.classList.add('teaser');

  const status = document.createElement('div');
  status.className = 'goal-status';
  status.textContent = p.done ? '✓' : (m.teaser ? '🔒' : '○');
  row.appendChild(status);

  const body = document.createElement('div');
  body.className = 'goal-body';
  const title = document.createElement('div');
  title.className = 'goal-title';
  title.textContent = m.title;
  body.appendChild(title);
  const desc = document.createElement('div');
  desc.className = 'goal-desc';
  desc.textContent = m.desc;
  body.appendChild(desc);

  // Count milestones show a live progress bar until they complete.
  if (m.type === 'count' && !p.done) {
    const progRow = document.createElement('div');
    progRow.className = 'goal-prog-row';
    const bar = document.createElement('div');
    bar.className = 'goal-bar';
    const fill = document.createElement('div');
    fill.className = 'goal-bar-fill';
    fill.style.width = `${Math.round((100 * p.current) / p.target)}%`;
    fill.style.background = track.color;
    bar.appendChild(fill);
    const num = document.createElement('div');
    num.className = 'goal-progress';
    num.textContent = `${p.current} / ${p.target}`;
    progRow.appendChild(bar);
    progRow.appendChild(num);
    body.appendChild(progRow);
  }

  row.appendChild(body);
  return row;
}

function openGoals() {
  if (state !== 'playing') return;
  goalsOpen = true;
  renderGoals();
  setState('paused');
  audio.uiClick();
  if (document.pointerLockElement) document.exitPointerLock(); // let clicks reach the button
}

function closeGoals() {
  if (!goalsOpen) return;
  goalsOpen = false;
  setState('playing');
  player.requestLock(); // best effort; no-drag mouse look works without it
  audio.uiClick();
  doSave(false); // persist goal progress immediately (same as closing the inventory)
}

document.getElementById('btn-goals-close').addEventListener('click', closeGoals);

// --- Milestone completion toasts (queued) -----------------------------------
// A single event can complete several milestones at once (e.g. a first kill
// completes both First Blood and Bare Fisted), so toasts are queued and shown
// one at a time rather than overlapping.
const goalToastEl = document.getElementById('goal-toast');
const goalToastQueue = [];
let goalToastShowing = false;
let goalToastTimeout = null;

function showGoalToast(m) {
  goalToastQueue.push(m);
  if (!goalToastShowing) nextGoalToast();
}

function nextGoalToast() {
  const m = goalToastQueue.shift();
  if (!m) { goalToastShowing = false; return; }
  goalToastShowing = true;
  const track = TRACKS.find((t) => t.id === m.track);
  goalToastEl.querySelector('.goal-toast-icon').textContent = track ? track.icon : '🏆';
  goalToastEl.style.borderLeftColor = track ? track.color : '#ffffff';
  goalToastEl.querySelector('.goal-toast-title').textContent = m.title;
  goalToastEl.querySelector('.goal-toast-desc').textContent = m.desc;
  goalToastEl.classList.add('show');
  goalToastTimeout = setTimeout(() => {
    goalToastEl.classList.remove('show');
    setTimeout(nextGoalToast, 300); // wait for the fade-out before the next one
  }, 3500);
}

// Every milestone completion pops a toast (M4 spec: progress + popup only).
goals.onComplete = showGoalToast;

// First hotbar render — now that the slots are restored from the save, the
// icons and count badges show the right state immediately.
renderHotbar();
showBlockName();

// ---------------------------------------------------------------------------
// Health & survival: hit points, drowning, fall damage, slow regen.
// ---------------------------------------------------------------------------
const health = Health.deserialize(save && save.seed === world.seed ? save.health : null);
// Creative worlds are peaceful: no damage source can hurt the player.
health.invulnerable = gameMode !== 'survival';
const SPAWN_POINT = { x: 0.5, z: 0.5 };

// Fall damage: landing more than 3 blocks down hurts (water breaks the fall).
player.onLanded = (fallDistance, landedInWater) => {
  if (landedInWater) return;
  const dmg = Math.floor(fallDistance - 3);
  if (dmg > 0) health.damage(dmg, 'fall');
};

// ---------------------------------------------------------------------------
// Physics (falling sand + flowing water). Enabled after the save is restored
// so terrain water and re-applied edits are registered as water sources.
// ---------------------------------------------------------------------------
const physics = new Physics(world);
world._onBlockChanged = (x, y, z, oldId, newId) => physics.onBlockChanged(x, y, z, oldId, newId);
physics.enable();

// Streaming hooks: register terrain water for chunks generated on the fly,
// and clean up meshes + water state when chunks are unloaded.
world._onChunkReady = (chunk) => physics.registerChunkWater(chunk);
world._onChunkDisposed = (chunk) => {
  swapMesh(chunk, 'mesh', null, null);
  swapMesh(chunk, 'plantMesh', null, null);
  swapMesh(chunk, 'waterMesh', null, null);
  physics.forgetChunk(chunk.cx, chunk.cz);
};

// ---------------------------------------------------------------------------
// Multiplayer
// ---------------------------------------------------------------------------
const network = new Network();
// Title-screen connection state: 'idle' (never connected / connected),
// 'connecting' (Multiplayer clicked, waiting), 'failed' (server unreachable).
let menuNetState = 'idle';
const remotePlayers = new Map(); // id -> { char, nameSprite, target, hasTarget, yawTarget }
const playerNames = new Map();   // id -> chosen name (from roster / named events)
const displayName = (id) => playerNames.get(id) || `Player ${id}`;

// Floating name tag rendered on a canvas texture (sprites always face camera).
function makeNameSprite(text) {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  ctx.font = 'bold 30px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.85)'; // dark outline for readability
  ctx.lineWidth = 6;
  ctx.strokeText(text, 128, 32);
  ctx.fillStyle = '#ffffff';
  ctx.fillText(text, 128, 32);
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
    map: new THREE.CanvasTexture(canvas),
    transparent: true,
    depthTest: false, // always visible, like real nametags
  }));
  sprite.scale.set(2.4, 0.6, 1);
  return sprite;
}

function addRemotePlayer(id, hue) {
  if (remotePlayers.has(id)) return;
  const char = createPlayerCharacter(hue);
  char.group.position.set(0, -100, 0); // hidden until the first move update arrives
  const nameSprite = makeNameSprite(displayName(id));
  nameSprite.position.set(0, 0.62, 0); // child of the head: moves with it automatically
  char.head.add(nameSprite);
  scene.add(char.group);
  remotePlayers.set(id, { char, nameSprite, target: new THREE.Vector3(), hasTarget: false, yawTarget: 0 });
}

// Update a remote player's label when they (re)choose a name.
function setRemoteName(id, name) {
  playerNames.set(id, name);
  const p = remotePlayers.get(id);
  if (!p) return;
  const fresh = makeNameSprite(name);
  fresh.position.copy(p.nameSprite.position);
  p.char.head.remove(p.nameSprite);
  p.nameSprite.material.map.dispose();
  p.nameSprite.material.dispose();
  p.char.head.add(fresh);
  p.nameSprite = fresh;
}

function removeRemotePlayer(id) {
  const p = remotePlayers.get(id);
  if (!p) return;
  scene.remove(p.char.group);
  p.char.group.traverse((o) => {
    if (o.isMesh || o.isSprite) {
      if (o.geometry) o.geometry.dispose();
      const list = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of list) {
        if (m.map) m.map.dispose();
        m.dispose();
      }
    }
  });
  remotePlayers.delete(id);
}

network.onWelcome = ({ mods: serverMods, roster: others }) => {
  // The server world is truth: apply its edit diff on top of the terrain.
  world.applyMods(serverMods);
  for (const p of others) {
    if (p.id !== network.id) {
      if (p.name) playerNames.set(p.id, p.name);
      addRemotePlayer(p.id, p.hue);
    }
  }
  // Spawn separation: every client gets its own deterministic spot (golden
  // angle by id) so two players never materialize inside each other.
  if (network.id) {
    const a = network.id * 2.39996;
    const r = 4 + (network.id % 6) * 2.5;
    player.spawnAt(0.5 + Math.cos(a) * r, 0.5 + Math.sin(a) * r);
  }
  sendMyName();
  showToast('Connected to server');
  updateMenuStatus();
};
network.onJoin = ({ id, hue }) => {
  addRemotePlayer(id, hue);
  showToast(`${displayName(id)} joined`);
  updateMenuStatus();
};
network.onNamed = ({ id, name }) => {
  setRemoteName(id, name);
};
network.onLeave = (id) => {
  removeRemotePlayer(id);
  showToast(`${displayName(id)} left`);
  playerNames.delete(id);
  updateMenuStatus();
};
network.onStatus = (connected) => {
  if (connected) {
    menuNetState = 'idle';
    // Auto-join: if we're still sitting on the title screen, go straight in.
    if (state === 'menu') startGame();
  } else {
    if (menuNetState === 'connecting') menuNetState = 'failed';
    updateMenuStatus();
    if (state === 'playing') showToast('Disconnected from server');
  }
};
network.onMove = (m) => {
  const p = remotePlayers.get(m.id);
  if (!p) return;
  p.target.set(m.x, m.y, m.z); // group origin sits at the feet already
  p.yawTarget = m.yaw;
  p.hasTarget = true;
};
network.onEdit = ({ x, y, z, id: blockId }) => {
  world.setBlock(x, y, z, blockId); // remote edit — server already recorded it
};

// Multiplayer is OPT-IN: the game never connects on load. The "Multiplayer"
// button on the title screen calls network.connect(); "Play" stays offline.

// Broadcast our position ~10x/second and smoothly move remote players.
let moveTimer = 0;
function updateMultiplayer(dt) {
  if (network.connected && state === 'playing') {
    moveTimer += dt;
    if (moveTimer >= 0.1) {
      moveTimer = 0;
      const p = player.position;
      network.sendMove(p.x, p.y, p.z, player.yaw, player.pitch);
    }
  }
  for (const p of remotePlayers.values()) {
    if (!p.hasTarget) continue;
    // Measure how far the body actually moved this frame to drive the walk cycle.
    const prevX = p.char.group.position.x;
    const prevZ = p.char.group.position.z;
    p.char.group.position.lerp(p.target, Math.min(1, dt * 12));
    const moved = Math.hypot(
      p.char.group.position.x - prevX,
      p.char.group.position.z - prevZ
    );
    const speed = dt > 0 ? moved / dt : 0;
    p.char.update(dt, speed);
    p.char.faceTowards(p.yawTarget, dt);
  }
}

// ---------------------------------------------------------------------------
// Chat (press T to type, Enter sends, Esc cancels)
// ---------------------------------------------------------------------------
const chatInput = document.getElementById('chat-input');
const chatLog = document.getElementById('chat-log');
let chatOpen = false;
let chatLogTimeout = null;

function openChat() {
  if (chatOpen) return;
  chatOpen = true;
  chatInput.value = '';
  chatInput.style.display = 'block';
  chatInput.focus();
}

function closeChat() {
  chatOpen = false;
  chatInput.style.display = 'none';
  chatInput.blur();
}

function addChatLine(id, text, name) {
  const line = document.createElement('div');
  line.className = 'chat-line';
  const who = id === network.id ? 'You' : (name || displayName(id));
  line.textContent = who + ': ' + text;
  chatLog.appendChild(line);
  while (chatLog.children.length > 6) chatLog.removeChild(chatLog.firstChild);
  chatLog.style.opacity = 1;
  clearTimeout(chatLogTimeout);
  chatLogTimeout = setTimeout(() => { chatLog.style.opacity = 0; }, 8000);
}

chatInput.addEventListener('keydown', (e) => {
  // Keep typing out of the game: no WASD walking, no hotbar switching.
  e.stopPropagation();
  if (e.key === 'Enter') {
    const text = chatInput.value.trim();
    if (text) network.send({ t: 'chat', text });
    closeChat();
  } else if (e.key === 'Escape') {
    closeChat();
  }
});
chatInput.addEventListener('blur', () => { if (chatOpen) closeChat(); });

network.onChat = (m) => addChatLine(m.id, m.text, m.name);

window.addEventListener('keydown', (e) => {
  if (e.key.toLowerCase() !== 't' || e.ctrlKey || e.metaKey) return;
  if (state !== 'playing') return;
  if (document.activeElement === chatInput) return;
  e.preventDefault();
  openChat();
});

document.addEventListener('keydown', (e) => {
  if (state !== 'playing') return;
  const n = parseInt(e.key, 10);
  if (Number.isNaN(n) || n < 1 || n > 9) return; // keys 1-9 select hotbar slots 1-9
  selectSlot(n - 1);
});

canvas.addEventListener('wheel', (e) => {
  if (state !== 'playing') return;
  selectSlot(selectedIndex + (e.deltaY > 0 ? 1 : -1));
}, { passive: true });

// ---------------------------------------------------------------------------
// Breaking & placing
// ---------------------------------------------------------------------------
const crack = new CrackOverlay(scene);
const particles = new ParticleBurst(scene);

// ---------------------------------------------------------------------------
// Mobs: passive "Blop" creatures that wander the surface by day.
// ---------------------------------------------------------------------------
const mobManager = new MobManager(scene, world, particles, audio);
let lastDaylight = 1; // refreshed each frame from the sky system

// M4b: goal-tracking state. Biome discovery is throttled (every 2 s) and only
// fires when the biome CHANGES — the first check records the spawn biome.
// Night survival: nightActive latches when daylight drops below 0.25 and
// clears (with a `night_survived` event) when daylight climbs back above
// 0.75 — only while playing, and reset on death (a night you died in wasn't
// survived).
const BIOME_NAMES = { [BIOME_PLAINS]: 'plains', [BIOME_FOREST]: 'forest', [BIOME_DESERT]: 'desert' };
let biomeCheckT = 0;
let lastBiome = -1;
let nightActive = false;
// M5a: The Ruined Gate — discovery check timer (same 2 s throttle as biomes).
let siteCheckT = 0;

// --- Hostile mobs (Piece M1): the Krag ---------------------------------------
// Creative worlds are peaceful: no Krags spawn at all.
mobManager.hostileMobs = gameMode === 'survival';

// Krag melee: damage the player + shove them away, with brief i-frames so a
// pack can't burst you down in a single frame. health.damage() already drives
// the hurt sound, red flash and hearts (health.onDamage below).
let lastKragHitT = -10;
mobManager.onPlayerMelee = (krag) => {
  const now = performance.now() * 0.001;
  if (now - lastKragHitT < 0.6) return; // i-frames
  lastKragHitT = now;
  health.damage(KRAG_MELEE_DAMAGE, 'krag');
  const dx = player.position.x - krag.position.x;
  const dz = player.position.z - krag.position.z;
  const len = Math.hypot(dx, dz) || 1;
  player.knockbackFrom(dx / len, dz / len);
};

// The Gate Warden's swipe (Piece M5c1): heavy damage + a strong knockback that
// hurls the player away. The swipe's own cooldown paces the attacks; the
// health.onDamage hook drives the hurt sound, red flash and hearts.
mobManager.onBossMelee = (boss) => {
  health.damage(BOSS_MELEE_DAMAGE, 'boss');
  const dx = player.position.x - boss.position.x;
  const dz = player.position.z - boss.position.z;
  const len = Math.hypot(dx, dz) || 1;
  player.knockbackFrom(dx / len, dz / len, 7.5, 4.2); // strong shove + lift
  if (mobManager.audio) mobManager.audio.bossImpact();
};

// Krag drops: hide (1-2, always) + claw (40%). Straight into the inventory —
// there are no world item entities; mining and kills alike feed the slots.
mobManager.onMobDeath = (mob) => {
  // M4b: combat goals — every kill (Blop or Krag) counts, tagged with the
  // weapon held at the moment of death.
  goals.record('mob_kill', { kind: mob.kind, weapon: heldWeaponName() });
  if (mob.kind !== 'krag') return;
  const wants = 1 + (Math.random() < 0.5 ? 1 : 0);
  const got = inventory.itemAdd('krag_hide', wants);
  let msg = got > 0 ? `+${got} Krag Hide` : 'Inventory full — Krag hide lost';
  if (Math.random() < 0.4 && inventory.itemAdd('krag_claw', 1) > 0) {
    msg += ' · +1 Krag Claw';
  }
  showToast(msg);
  renderHotbar();
};

// --- The Ruined Gate: summoning the final boss (Piece M5b) -------------------
// Right-clicking a rune stone (RUNE_STONE) at the gate summons the Gate
// Warden. The boss spawns sunken below the altar and rises (boss.summon()).
// If a boss is already active the gate is silent. Defeat → victory + re-summon
// loot is M5d.
function summonBoss() {
  // Already fighting? The gate is silent.
  for (const m of mobManager.mobs) if (m.kind === 'boss') return;
  const site = gateSite(world.seed);
  const boss = mobManager.spawnBoss(site.x + 0.5, site.baseY, site.z + 0.5);
  if (!boss) return;
  boss.summon();
  // A violet particle burst erupts from the altar as the Warden rises.
  particles.burst(site.x + 0.5, site.baseY + 1.5, site.z + 0.5, 0xac62e0, 36);
  // M5: the summoning milestone (completes "The Summoning").
  goals.record('boss_summoned', {});
  showToast('The Ruined Gate trembles…');
}

let breaking = null; // { x, y, z, progress } while LMB is held on a block
let lmbDown = false;
let streakPending = false; // a block broke while LMB stayed held — pick up the
                           // next target as soon as the raycast refreshes

// Attack cooldown (Piece M2): mob pokes are gated by a short timer so
// spam-clicking can't out-damage a properly timed swing. Damage per hit
// comes from the held item (heldItemDamage); the cooldown is flat.
const ATTACK_CD = 0.45;
let attackCd = 0;

// Validate the current crosshair target and start breaking it. Shared by
// fresh clicks (mousedown), crosshair sweeps onto a new block, and streak
// continuation after a block breaks while LMB stays held.
function beginBreaking() {
  if (!target) return;
  const id = world.getBlock(target.x, target.y, target.z);
  if (getBlock(id).unbreakable) return;
  // Tier gating (survival): some ores only yield to a tool of sufficient
  // tier — and of the right type. Creative can break anything with anything.
  const minTier = BLOCK_MIN_TIER[id];
  if (minTier && gameMode === 'survival') {
    const tool = activeTool();
    const enough = tool && BLOCK_TOOL_CATEGORY[id] === tool.type && tool.tier >= minTier;
    if (!enough) {
      const need = tierToolName(id, minTier);
      showToast(`${getBlock(id).name} needs ${articleFor(need)} ${need} or better`);
      return;
    }
  }
  breaking = { x: target.x, y: target.y, z: target.z, progress: 0, stage: -1 };
}

// The tool a block's minimum tier implies, e.g. "Stone Pickaxe" — used in
// the gating toast so the player knows exactly what to craft.
function tierToolName(id, tier) {
  const cat = BLOCK_TOOL_CATEGORY[id] || 'pickaxe';
  const name = cat.charAt(0).toUpperCase() + cat.slice(1);
  return `${TIERS[tier]} ${name}`;
}

// "a" / "an" for the gating toast ("needs a Stone Pickaxe" / "an Iron Pickaxe").
function articleFor(word) {
  return /^[AEIOU]/i.test(word) ? 'an' : 'a';
}

// Speed multiplier for mining `id` with the currently selected tool:
// correct tool type → 2× / 4× / 8× by tier; bare hands or a wrong-type
// tool → 1× (base hardness).
function miningSpeed(id) {
  const tool = activeTool();
  if (!tool) return 1;
  if (BLOCK_TOOL_CATEGORY[id] !== tool.type) return 1;
  return TIER_SPEED[tool.tier];
}

function cancelBreaking() {
  breaking = null;
  streakPending = false;
  crack.hide();
}

function updateBreaking(dt) {
  // Streak mining: a block just broke while the mouse stayed held. The
  // raycast refreshed this frame (updateTarget runs before this) — pick the
  // next target up immediately so mining flows block-to-block without
  // re-clicking. Gated ores still stop the streak (with the usual toast).
  if (streakPending) {
    streakPending = false;
    if (lmbDown && !breaking) beginBreaking();
  }
  if (!lmbDown || !breaking) {
    if (breaking) cancelBreaking();
    return;
  }
  // Crosshair moved onto a different block? Restart progress on the new one
  // (full validation — a sweep onto gated ore stops with the same toast a
  // fresh click would show).
  if (!target || target.x !== breaking.x || target.y !== breaking.y || target.z !== breaking.z) {
    cancelBreaking();
    beginBreaking();
    return;
  }
  const id = world.getBlock(breaking.x, breaking.y, breaking.z);
  breaking.progress += (dt * miningSpeed(id)) / getHardness(id);
  if (breaking.progress >= 1) {
    world.setBlock(breaking.x, breaking.y, breaking.z, AIR, true); // record: player edit
    network.sendEdit(breaking.x, breaking.y, breaking.z, AIR);
    // M4b: mining goals — ores count the moment the block breaks.
    if (id === COAL_ORE) goals.record('ore_mined', { ore: 'coal' });
    else if (id === IRON_ORE) goals.record('ore_mined', { ore: 'iron' });
    else if (id === GOLD_ORE) goals.record('ore_mined', { ore: 'gold' });
    if (isCollectible(id)) {
      // Mining collects the block into a slot. If the inventory is completely
      // full the item is lost (with a toast) — Piece K1 decision.
      const added = inventory.add(id);
      if (added < 1) showToast(`Inventory full — ${getBlock(id).name} lost`);
      renderHotbar();
    }
    if (id === CHEST) {
      // Breaking a chest drops its stored items into the inventory. Overflow
      // is lost with a toast — same rule as a full inventory (Piece L).
      const store = chestStore.get(breaking.x, breaking.y, breaking.z);
      if (store) {
        let lost = 0;
        for (const s of store.slots) {
          if (!s) continue;
          const added = inventory.addDesc(s.desc, s.count);
          if (added < s.count) lost += s.count - added;
        }
        if (lost > 0) showToast(`Chest overflow — lost ${lost} item${lost === 1 ? '' : 's'}`);
        chestStore.remove(breaking.x, breaking.y, breaking.z);
      }
    }
    particles.burst(breaking.x, breaking.y, breaking.z, getBlock(id).color);
    audio.breakBlock(id);
    cancelBreaking();
    // Streak mining: mouse still held → continue onto the next block under
    // the crosshair (picked up next frame, once the raycast refreshes).
    if (lmbDown) streakPending = true;
  } else {
    // Dig tick synced to the 8-stage crack animation.
    const stage = Math.min(7, Math.floor(breaking.progress * 8));
    if (stage > breaking.stage) { breaking.stage = stage; audio.dig(id); }
    crack.show(breaking.x, breaking.y, breaking.z, breaking.progress);
  }
}

function placeBlock(t = target) {
  if (!t) return;
  const px = t.x + t.face.x;
  const py = t.y + t.face.y;
  const pz = t.z + t.face.z;
  if (py < 0 || py >= WORLD_HEIGHT) return;

  // Can only place into air or water
  const existing = world.getBlock(px, py, pz);
  if (existing !== AIR && existing !== WATER) return;

  // Plants need solid ground below them
  const selId = selectedBlockId();
  if (isPlant(selId) && !isSolid(world.getBlock(px, py - 1, pz))) return;

  // Don't place inside the player
  const p = player.position;
  const r = player.radius;
  const overlapX = px + 1 > p.x - r && px < p.x + r;
  const overlapZ = pz + 1 > p.z - r && pz < p.z + r;
  const overlapY = py + 1 > p.y && py < p.y + player.height;
  if (overlapX && overlapY && overlapZ) return;

  // Survival: placing consumes one block from the inventory. Creative is
  // unlimited (the counts still exist from mining, they just aren't spent).
  if (gameMode === 'survival') {
    if (selId === AIR) { // dynamic hotbar: nothing owned yet
      showToast('Your hotbar is empty — mine some blocks first!');
      return;
    }
    if (!inventory.has(selId, 1)) {
      showToast(`Out of ${getBlock(selId).name} — mine or craft more`);
      return;
    }
  }

  world.setBlock(px, py, pz, selId, true); // record: player edit
  goals.record('block_placed', { id: selId, y: py }); // M4b: building goals
  if (gameMode === 'survival') { inventory.remove(selId, 1); renderHotbar(); }
  network.sendEdit(px, py, pz, selId);
  audio.place(selId);
}

// Mouse buttons: hold LMB to break (progress + crack animation), RMB places.
canvas.addEventListener('mousedown', (e) => {
  if (state !== 'playing') return;
  if (e.button === 0) {
    // Poke a mob first if the crosshair is on one within reach — hitting
    // a mob never starts block breaking. Damage comes from the held item
    // (Piece M2 damage table); a short cooldown gates repeat pokes.
    camera.getWorldDirection(_dir);
    const mob = mobManager.attackRay(camera.position, _dir, 4);
    if (mob) {
      if (attackCd <= 0) {
        attackCd = ATTACK_CD;
        mobManager.hurt(mob, heldItemDamage(), _dir.x, _dir.z);
      }
      return;
    }
    lmbDown = true;
    beginBreaking();
  } else if (e.button === 2) {
    // Right-click a chest opens it instead of placing a block (Piece L2).
    if (target && world.getBlock(target.x, target.y, target.z) === CHEST) {
      openChest(target.x, target.y, target.z);
    } else if (target && world.getBlock(target.x, target.y, target.z) === RUNE_STONE) {
      // Right-click the rune altar summons the final boss (Piece M5b).
      summonBoss();
    } else {
      placeBlock();
    }
  }
});

// Release anywhere (including outside the canvas) stops breaking.
window.addEventListener('mouseup', (e) => {
  if (e.button === 0) {
    lmbDown = false;
    cancelBreaking();
  }
});

const _dir = new THREE.Vector3();
const crosshairEl = document.getElementById('crosshair');

function updateTarget() {
  camera.getWorldDirection(_dir);
  target = raycastVoxel(world, camera.position, _dir);
  if (target) {
    highlight.show(target.x, target.y, target.z);
    crosshairEl.classList.add('on-target');
  } else {
    highlight.hide();
    crosshairEl.classList.remove('on-target');
  }
}

// ---------------------------------------------------------------------------
// HUD
// ---------------------------------------------------------------------------
const fpsEl = document.getElementById('fps');
const posEl = document.getElementById('pos');
let frames = 0;
let fpsTime = 0;

// ---------------------------------------------------------------------------
// Save / load
// ---------------------------------------------------------------------------
const toastEl = document.getElementById('toast');
let toastTimeout = null;

function showToast(text) {
  toastEl.textContent = text;
  toastEl.classList.add('show');
  clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => toastEl.classList.remove('show'), 1600);
}

function doSave(manual = false) {
  // If the active world was deleted from the registry (world list), don't
  // re-save it: the pagehide autosave fires during the reload that follows a
  // delete, and `activeWorld` is still the captured (now deleted) entry —
  // saving would orphan a save key a future world could inherit.
  if (!worldsIndex.worlds.some((w) => w.id === activeWorld.id)) return;
  try {
    saveGame(world, player, selectedIndex, inventory, health, activeWorld.id, chestStore, drops, goals);
    activeWorld.lastPlayed = Date.now();
    saveWorldsIndex(worldsIndex);
    if (manual) showToast('Game saved');
  } catch (err) {
    // Storage full / unavailable — never crash the game over a save.
    console.warn('Save failed:', err);
    if (manual) showToast('Save failed');
  }
}

// Manual save: Ctrl+S (also Cmd+S on Mac keyboards).
window.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
    e.preventDefault();
    doSave(true);
  }
});

// Autosave every 30 s, and whenever the page gets hidden or unloaded. A stack
// held on the cursor is returned to the inventory first, so reloading the page
// with a stack "in hand" never loses it.
setInterval(() => doSave(false), 30000);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') { returnHeldStack(); doSave(false); }
});
window.addEventListener('pagehide', () => { returnHeldStack(); doSave(false); });

// ---------------------------------------------------------------------------
// Menus: title screen (state 'menu') and pause overlay (state 'paused')
// ---------------------------------------------------------------------------
const menuEl = document.getElementById('menu');
const pauseEl = document.getElementById('pause-menu');
const invEl = document.getElementById('inventory-menu');
const menuStatusEl = document.getElementById('menu-status');
const panelMain = document.getElementById('panel-main');
const panelSettings = document.getElementById('panel-settings');
const panelHelp = document.getElementById('panel-help');
let inventoryOpen = false;

function updateMenuStatus() {
  if (!menuStatusEl) return;
  if (network.connected) {
    const n = remotePlayers.size + 1;
    menuStatusEl.textContent = `Multiplayer — ${n} player${n === 1 ? '' : 's'} online`;
    menuStatusEl.classList.add('online');
  } else if (menuNetState === 'connecting') {
    menuStatusEl.textContent = 'Connecting to server…';
    menuStatusEl.classList.remove('online');
  } else if (menuNetState === 'failed') {
    menuStatusEl.textContent = "Couldn't reach the server — is it running?";
    menuStatusEl.classList.remove('online');
  } else {
    menuStatusEl.textContent = 'Singleplayer — no server connection';
    menuStatusEl.classList.remove('online');
  }
}

// Switch which panel is visible on the title screen
// ('main' | 'create' | 'worldlist' | 'settings' | 'help').
const panelCreate = document.getElementById('panel-create');
const panelWorldlist = document.getElementById('panel-worldlist');
function showPanel(name) {
  menuPanel = name;
  audio.uiClick();
  panelMain.style.display = name === 'main' ? 'flex' : 'none';
  panelCreate.style.display = name === 'create' ? 'flex' : 'none';
  panelWorldlist.style.display = name === 'worldlist' ? 'flex' : 'none';
  panelSettings.style.display = name === 'settings' ? 'flex' : 'none';
  panelHelp.style.display = name === 'help' ? 'flex' : 'none';
  const focusTarget = {
    main: 'btn-play', create: 'btn-create-world', worldlist: 'btn-worldlist-back',
    settings: 'btn-settings-back', help: 'btn-help-back',
  }[name];
  if (focusTarget) document.getElementById(focusTarget).focus();
  if (name === 'worldlist') renderWorldList();
}

// Active-world readout on the title screen + pause menu.
const worldInfoEl = document.getElementById('world-info');
const pauseWorldInfoEl = document.getElementById('pause-world-info');
function renderWorldInfo() {
  const text = `${activeWorld.name} — seed ${activeWorld.seed} — ${activeWorld.mode === 'survival' ? 'Survival' : 'Creative'}`;
  if (worldInfoEl) worldInfoEl.textContent = text;
  if (pauseWorldInfoEl) pauseWorldInfoEl.textContent = text;
}
renderWorldInfo();

// --- World list (Select World panel) ---------------------------------------
// Lists every world in the registry, most recently played first. Clicking a
// world saves the current one, makes the clicked world active and reloads —
// the same robust switch flow as Create World. Deleting the active world
// also reloads (the page re-initializes around the new active world); the
// last remaining world can never be deleted.
const worldListEl = document.getElementById('world-list');

function formatLastPlayed(ts) {
  if (!ts) return 'never played';
  const mins = Math.floor((Date.now() - ts) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days} d ago`;
  return new Date(ts).toLocaleDateString();
}

function renderWorldList() {
  worldListEl.textContent = '';
  const sorted = [...worldsIndex.worlds]
    .sort((a, b) => (b.lastPlayed || 0) - (a.lastPlayed || 0));
  if (!sorted.length) {
    const empty = document.createElement('div');
    empty.className = 'world-list-empty';
    empty.textContent = 'No worlds yet — create one!';
    worldListEl.appendChild(empty);
    return;
  }
  for (const w of sorted) {
    const isActive = w.id === worldsIndex.currentId;
    const row = document.createElement('div');
    row.className = 'world-row' + (isActive ? ' active' : '');

    const info = document.createElement('div');
    info.className = 'world-row-info';
    const nameEl = document.createElement('div');
    nameEl.className = 'world-row-name';
    nameEl.textContent = isActive ? `${w.name} ✓` : w.name;
    const metaEl = document.createElement('div');
    metaEl.className = 'world-row-meta';
    // M3: survival worlds show their death-penalty setting.
    const modeName = w.mode === 'survival' ? 'Survival' : 'Creative';
    const penaltyName = w.mode === 'survival'
      ? (w.deathPenalty === 'nomercy' ? ' · No Mercy' : ' · Peaceful')
      : '';
    metaEl.textContent =
      `seed ${w.seed} · ${modeName}${penaltyName} · ${formatLastPlayed(w.lastPlayed)}`;
    info.appendChild(nameEl);
    info.appendChild(metaEl);

    const delBtn = document.createElement('button');
    delBtn.className = 'world-row-delete';
    delBtn.textContent = '✕';
    const isLast = worldsIndex.worlds.length <= 1;
    delBtn.disabled = isLast;
    delBtn.title = isLast ? "Can't delete your only world" : `Delete "${w.name}"`;
    delBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (isLast) return;
      if (!confirm(`Delete "${w.name}" (seed ${w.seed})?\nThis deletes its save and cannot be undone.`)) return;
      const wasActive = isActive;
      deleteWorldEntry(worldsIndex, w.id);
      audio.uiClick();
      if (wasActive) {
        // The active world is gone — reload so everything re-initializes
        // around the new active world.
        menuStatusEl.textContent = 'World deleted — reloading…';
        setTimeout(() => location.reload(), 500);
      } else {
        renderWorldList();
      }
    });

    row.appendChild(info);
    row.appendChild(delBtn);
    row.addEventListener('click', () => {
      if (isActive) { showPanel('main'); return; } // already playing this one
      doSave(false); // don't lose progress on the world we're leaving
      setActiveWorld(worldsIndex, w.id);
      menuStatusEl.textContent = `Loading "${w.name}"…`;
      setTimeout(() => location.reload(), 500);
    });

    worldListEl.appendChild(row);
  }
}

document.getElementById('btn-worlds').addEventListener('click', () => showPanel('worldlist'));
document.getElementById('btn-worldlist-back').addEventListener('click', () => showPanel('main'));
document.getElementById('btn-worldlist-new').addEventListener('click', () => showPanel('create'));

// Name entry: persisted locally, sent to the server on connect and on change.
const nameInput = document.getElementById('player-name');
const NAME_KEY = 'bloxd-remake-name-v1';
nameInput.value = localStorage.getItem(NAME_KEY) || '';
let sentName = '';

function currentName() {
  return nameInput.value.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 16);
}

function sendMyName() {
  const n = currentName();
  if (n && network.connected && n !== sentName) {
    sentName = n;
    network.sendName(n);
  }
}

nameInput.addEventListener('change', () => {
  localStorage.setItem(NAME_KEY, currentName());
  sendMyName();
});

// Settings panel: sliders live-update the game and persist on change.
const sensSlider = document.getElementById('set-sensitivity');
const fovSlider = document.getElementById('set-fov');
const volSlider = document.getElementById('set-volume');
const rdSlider = document.getElementById('set-render-distance');
const sensValue = document.getElementById('set-sensitivity-value');
const fovValue = document.getElementById('set-fov-value');
const volValue = document.getElementById('set-volume-value');
const rdValue = document.getElementById('set-render-distance-value');

function applyFov() {
  camera.fov = settings.fov;
  camera.updateProjectionMatrix();
}

function syncSettingsUi() {
  sensSlider.value = String(settings.sensitivity);
  fovSlider.value = String(settings.fov);
  volSlider.value = String(settings.volume);
  rdSlider.value = String(settings.renderDistance);
  sensValue.textContent = `${Math.round(settings.sensitivity * 100)}%`;
  fovValue.textContent = `${settings.fov}°`;
  volValue.textContent = `${Math.round(settings.volume * 100)}%`;
  rdValue.textContent = `${settings.renderDistance} chunks`;
}

sensSlider.addEventListener('input', () => {
  settings.sensitivity = Number(sensSlider.value);
  sensValue.textContent = `${Math.round(settings.sensitivity * 100)}%`;
  saveSettings();
});
fovSlider.addEventListener('input', () => {
  settings.fov = Number(fovSlider.value);
  fovValue.textContent = `${settings.fov}°`;
  applyFov();
  saveSettings();
});
volSlider.addEventListener('input', () => {
  settings.volume = Number(volSlider.value);
  volValue.textContent = `${Math.round(settings.volume * 100)}%`;
  audio.setVolume(settings.volume);
  saveSettings();
});
rdSlider.addEventListener('input', () => {
  settings.renderDistance = Number(rdSlider.value);
  rdValue.textContent = `${settings.renderDistance} chunks`;
  applyRenderDistance(); // re-tunes streaming radii + fog live
  saveSettings();
});

document.getElementById('btn-settings').addEventListener('click', () => showPanel('settings'));
document.getElementById('btn-help').addEventListener('click', () => showPanel('help'));
document.getElementById('btn-settings-back').addEventListener('click', () => showPanel('main'));
document.getElementById('btn-help-back').addEventListener('click', () => showPanel('main'));

// --- Create World panel: name + seed + game mode --------------------------
// Creating a world saves the current one, makes the new world active, and
// reloads the page — the whole game (terrain, physics, mobs…) is rebuilt
// around the new seed from scratch, which is the robust way to switch.
const newWorldNameInput = document.getElementById('new-world-name');
const newWorldSeedInput = document.getElementById('new-world-seed');
const modeCreativeBtn = document.getElementById('mode-creative');
const modeSurvivalBtn = document.getElementById('mode-survival');
// M3: death-penalty picker (survival worlds only).
const penaltyRowEl = document.getElementById('penalty-row');
const penaltyPeacefulBtn = document.getElementById('penalty-peaceful');
const penaltyNoMercyBtn = document.getElementById('penalty-nomercy');
const penaltyHintEl = document.getElementById('penalty-hint');
let newWorldMode = 'creative';
let newWorldDeathPenalty = 'peaceful';

// Sync the mode + penalty pickers to the current selections. The penalty row
// dims out while Creative is selected — creative is peaceful (the player
// can't die), so a death penalty would be a no-op.
function syncCreatePanelUI() {
  modeCreativeBtn.classList.toggle('selected', newWorldMode === 'creative');
  modeSurvivalBtn.classList.toggle('selected', newWorldMode === 'survival');
  const survival = newWorldMode === 'survival';
  penaltyRowEl.classList.toggle('disabled', !survival);
  penaltyPeacefulBtn.disabled = !survival;
  penaltyNoMercyBtn.disabled = !survival;
  penaltyPeacefulBtn.classList.toggle('selected', newWorldDeathPenalty === 'peaceful');
  penaltyNoMercyBtn.classList.toggle('selected', newWorldDeathPenalty === 'nomercy');
  penaltyHintEl.textContent = survival
    ? 'What happens to your items when you die.'
    : 'Death penalties only apply to Survival worlds.';
}

function setNewWorldMode(mode) {
  newWorldMode = mode === 'survival' ? 'survival' : 'creative';
  syncCreatePanelUI();
  audio.uiClick();
}
function setNewWorldDeathPenalty(penalty) {
  newWorldDeathPenalty = penalty === 'nomercy' ? 'nomercy' : 'peaceful';
  syncCreatePanelUI();
  audio.uiClick();
}
modeCreativeBtn.addEventListener('click', () => setNewWorldMode('creative'));
modeSurvivalBtn.addEventListener('click', () => setNewWorldMode('survival'));
penaltyPeacefulBtn.addEventListener('click', () => setNewWorldDeathPenalty('peaceful'));
penaltyNoMercyBtn.addEventListener('click', () => setNewWorldDeathPenalty('nomercy'));
syncCreatePanelUI(); // initial state: creative selected → penalty picker dimmed

document.getElementById('btn-new-world').addEventListener('click', () => showPanel('create'));
document.getElementById('btn-create-back').addEventListener('click', () => showPanel('main'));
document.getElementById('btn-create-world').addEventListener('click', () => {
  const name = newWorldNameInput.value.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 32)
    || 'New World';
  const entry = createWorldEntry(worldsIndex, {
    name,
    seed: newWorldSeedInput.value, // blank → random; text → hashed
    mode: newWorldMode,
    deathPenalty: newWorldDeathPenalty,
  });
  doSave(false); // don't lose progress on the world we're leaving
  setActiveWorld(worldsIndex, entry.id);
  menuStatusEl.textContent = `Creating "${entry.name}"…`;
  setTimeout(() => location.reload(), 500);
});

// Multiplayer is opt-in: connect on demand. If the connection opens while we
// are still on the title screen, onStatus auto-joins (starts the game).
// The server always generates seed 1337, so joining from a custom-seed world
// switches to the shared world first (page reload), then auto-rejoins.
document.getElementById('btn-multiplayer').addEventListener('click', () => {
  audio.unlock();
  audio.uiClick();
  if (activeWorld.seed !== SHARED_WORLD_SEED) {
    let shared = findWorldBySeed(worldsIndex, SHARED_WORLD_SEED);
    if (!shared) {
      shared = createWorldEntry(worldsIndex, {
        name: 'Shared World', seed: SHARED_WORLD_SEED, mode: 'creative',
      });
    }
    doSave(false); // never lose progress on the current world
    setActiveWorld(worldsIndex, shared.id);
    setPendingMultiplayer(true);
    menuStatusEl.textContent = 'Switching to the shared world for multiplayer…';
    setTimeout(() => location.reload(), 700);
    return;
  }
  if (network.connected) { startGame(); return; } // already connected — just join
  menuNetState = 'connecting';
  updateMenuStatus();
  network.connect();
});

function setState(next) {
  state = next;
  // Any transition away from the inventory/chest/goals overlay hides it (e.g.
  // quit to title). openInventory()/openChest()/openGoals() set the flag before
  // calling setState('paused').
  if (next !== 'paused' && inventoryOpen) inventoryOpen = false;
  if (next !== 'paused' && chestOpen) chestOpen = false;
  if (next !== 'paused' && goalsOpen) goalsOpen = false;
  document.body.classList.toggle('playing', next === 'playing');
  menuEl.style.display = next === 'menu' ? 'flex' : 'none';
  pauseEl.style.display = next === 'paused' && !inventoryOpen && !chestOpen && !goalsOpen ? 'flex' : 'none';
  invEl.style.display = inventoryOpen ? 'flex' : 'none';
  chestEl.style.display = chestOpen ? 'flex' : 'none';
  goalsEl.style.display = goalsOpen ? 'flex' : 'none';
  deathEl.style.display = next === 'dead' ? 'flex' : 'none';
  player.enabled = next === 'playing';
  if (next !== 'playing') {
    // Freeze anything in flight so nothing keeps running behind a menu.
    lmbDown = false;
    cancelBreaking();
    highlight.hide();
    crosshairEl.classList.remove('on-target');
  }
  if (next === 'menu') showPanel('main');
  if (next === 'paused') {
    document.getElementById(inventoryOpen ? 'btn-inv-close' : chestOpen ? 'btn-chest-close' : goalsOpen ? 'btn-goals-close' : 'btn-resume').focus();
  }
}

function pauseGame() {
  if (state !== 'playing') return;
  setState('paused');
}

function resumeGame() {
  if (state !== 'paused') return;
  setState('playing');
  player.requestLock(); // best effort; no-drag mouse look works without it
}

function startGame() {
  if (state !== 'menu') return;
  audio.unlock();      // user gesture — safe to start audio now
  audio.uiClick();
  sendMyName(); // pick up any name typed since connecting
  setState('playing');
  player.requestLock();
}

// Unlock audio on the very first user gesture anywhere (click or key), so
// sounds work even if the player's first interaction is with the canvas.
const unlockAudioOnce = () => { audio.unlock(); };
window.addEventListener('pointerdown', unlockAudioOnce, { once: true });
window.addEventListener('keydown', unlockAudioOnce, { once: true });

document.getElementById('btn-play').addEventListener('click', startGame);
document.getElementById('btn-resume').addEventListener('click', resumeGame);
document.getElementById('btn-pause-save').addEventListener('click', () => doSave(true));
document.getElementById('btn-quit').addEventListener('click', () => setState('menu'));

// ---------------------------------------------------------------------------
// Inventory & crafting overlay (E)
// ---------------------------------------------------------------------------
const invGridEl = document.getElementById('inv-grid');
const invArmorEl = document.getElementById('inv-armor');
const invHotbarEl = document.getElementById('inv-hotbar');
const invArmorSectionEl = document.getElementById('inv-armor-section');
const invHotbarSectionEl = document.getElementById('inv-hotbar-section');
const invGridSubtitleEl = document.getElementById('inv-grid-subtitle');
const invSummaryEl = document.getElementById('inv-summary');
const invHintEl = document.getElementById('inv-hint');
const craftGridEl = document.getElementById('craft-grid');
const craftOutputEl = document.getElementById('craft-output');
const craftHintEl = document.getElementById('craft-hint');
const craftPickerEl = document.getElementById('craft-picker');

// --- Held-stack mechanics ---------------------------------------------------
//
// Every slot operation goes through a "container" — anything with
// `get(i)` / `set(i, v)` / `length`. The player inventory is wrapped in
// `playerContainer`; an open chest is a `makeChestView` view over one or two
// ChestStores. The same pick up / place / merge / swap / split logic therefore
// serves both, and moving items in a (double) chest writes straight into the
// underlying stores — no copy-back needed.
//
// The stack currently "held" on the cursor (`heldStack`) remembers where it
// came from (`heldOrigin`) and whether that slot ended up empty
// (`heldOriginEmptied`) — used to decide true-swap vs cursor-swap when
// dropping onto a different item. Esc / closing the menu returns the held
// stack to the inventory — nothing is ever lost.
let heldStack = null;   // { desc, count } | null
let heldOrigin = null;  // { container, i } the held stack was picked up from (null = unknown)
let heldOriginEmptied = false; // true if that origin slot ended up empty (whole-stack pickup)
let pressState = null;  // { originSlot, originContainer, pickedUp } | null — the current mouse press
let lastMouseX = 0, lastMouseY = 0;
const invCursorEl = document.getElementById('inv-cursor-stack');

// The player's 36 slots as a container (the chest view has the same shape).
const playerContainer = {
  get length() { return inventory.slots.length; },
  get(i) { return inventory.slots[i]; },
  set(i, v) { inventory.slots[i] = v; },
};

function swatchFor(def) {
  const sw = document.createElement('div');
  sw.className = 'swatch';
  sw.style.background = '#' + def.color.toString(16).padStart(6, '0');
  return sw;
}

// Pick up from container slot i (half = right-click: take half the stack).
function pickupFromSlot(container, i, half) {
  const s = container.get(i);
  if (!s) return;
  const take = half ? Math.ceil(s.count / 2) : s.count;
  heldStack = { desc: { ...s.desc }, count: take };
  s.count -= take;
  heldOrigin = { container, i };
  heldOriginEmptied = s.count <= 0;
  if (s.count <= 0) container.set(i, null);
  afterSlotChange();
}

// Place / merge / swap the held stack into container slot i.
function placeHeldIntoSlot(container, i) {
  if (!heldStack) return;
  const s = container.get(i);
  if (!s) {
    container.set(i, heldStack);
    heldStack = null;
  } else if (sameDesc(s.desc, heldStack.desc)) {
    const max = maxStack(s.desc);
    const take = Math.min(heldStack.count, max - s.count);
    s.count += take;
    heldStack.count -= take;
    if (heldStack.count <= 0) heldStack = null;
  } else if (heldOrigin && heldOriginEmptied &&
             !(heldOrigin.container === container && heldOrigin.i === i)) {
    // True swap: the held stack came from a slot that is now empty (the whole
    // stack was picked up), so drop it there and bring the target's stack to
    // the cursor — the intuitive "swap two slots" drag & drop. Works across
    // containers too (inventory ↔ chest).
    heldOrigin.container.set(heldOrigin.i, s);
    container.set(i, heldStack);
    heldStack = s;
  } else {
    // Cursor swap: the origin slot still has contents (e.g. a split stack),
    // so it keeps them and the target's stack goes to the cursor.
    container.set(i, heldStack);
    heldStack = s;
  }
  heldOrigin = null;
  heldOriginEmptied = false;
  afterSlotChange();
}

// Right-click while holding: place a single item from the held stack.
function placeOneHeldIntoSlot(container, i) {
  if (!heldStack) return;
  const s = container.get(i);
  if (!s) {
    container.set(i, { desc: { ...heldStack.desc }, count: 1 });
    heldStack.count -= 1;
    if (heldStack.count <= 0) heldStack = null;
    afterSlotChange();
  } else if (sameDesc(s.desc, heldStack.desc) && s.count < maxStack(s.desc)) {
    s.count += 1;
    heldStack.count -= 1;
    if (heldStack.count <= 0) heldStack = null;
    afterSlotChange();
  }
}

// Return the held stack to the inventory (on close / Esc) — never lose items.
function returnHeldStack() {
  if (!heldStack) return;
  const placed = inventory.addDesc(heldStack.desc, heldStack.count);
  if (placed < heldStack.count) {
    showToast(`Inventory full — lost ${heldStack.count - placed}× ${descName(heldStack.desc)}`);
  }
  heldStack = null;
  heldOrigin = null;
  heldOriginEmptied = false;
}

// Common follow-up for any slot change: sound, save, re-render. While the
// chest screen is showing it is the one that gets refreshed; the (hidden)
// inventory re-renders itself when it is opened next.
function afterSlotChange() {
  audio.uiClick();
  doSave(false);
  renderHotbar(); // the survival hotbar follows the inventory's slot order
  if (chestOpen) renderChestUI();
  else renderInventory();
}

// --- Cursor ghost -------------------------------------------------------------

// Render the floating "stack on the cursor" ghost (icon + count).
function updateCursorGhost() {
  if (!heldStack || (!inventoryOpen && !chestOpen)) {
    invCursorEl.style.display = 'none';
    return;
  }
  invCursorEl.style.display = 'flex';
  invCursorEl.style.left = lastMouseX + 'px';
  invCursorEl.style.top = lastMouseY + 'px';
  invCursorEl.innerHTML = '';
  if (heldStack.desc.kind === 'block') {
    invCursorEl.appendChild(swatchFor(getBlock(heldStack.desc.id)));
  } else {
    invCursorEl.insertAdjacentHTML('beforeend', itemIconSVG(heldStack.desc.key));
  }
  const c = document.createElement('div');
  c.className = 'count';
  c.textContent = String(heldStack.count);
  invCursorEl.appendChild(c);
}

// The ghost follows the mouse while a stack is held.
document.addEventListener('mousemove', (e) => {
  lastMouseX = e.clientX;
  lastMouseY = e.clientY;
  if (heldStack && (inventoryOpen || chestOpen)) {
    invCursorEl.style.left = e.clientX + 'px';
    invCursorEl.style.top = e.clientY + 'px';
  }
});

// --- Slot event wiring ---------------------------------------------------------
// All three handlers are container-generic: `container` is the player
// inventory wrapper or the open chest's view (see makeSlotEl below).

// Left-press on a slot: pick up if the cursor is empty.
function onSlotMouseDown(container, i) {
  const pickedUp = !heldStack && !!container.get(i);
  if (pickedUp) pickupFromSlot(container, i, false);
  pressState = { originSlot: i, originContainer: container, pickedUp };
}

// Left-release on a slot: place the held stack — unless it was just
// picked up on this same press (that's click-to-hold, not a drop).
function onSlotMouseUp(container, i) {
  if (!pressState) return;
  const justPickedUp = pressState.pickedUp && i === pressState.originSlot &&
                       pressState.originContainer === container;
  if (heldStack && !justPickedUp) {
    placeHeldIntoSlot(container, i);
  }
  pressState = null;
}

// Right-click on a slot: split in half (empty cursor) or place one.
function onSlotContextMenu(container, i) {
  if (!heldStack && container.get(i)) {
    pickupFromSlot(container, i, true); // pick up half the stack
  } else if (heldStack) {
    placeOneHeldIntoSlot(container, i); // place a single item
  }
}

// Release outside any slot: the stack stays on the cursor (Minecraft behavior).
document.addEventListener('mouseup', () => { pressState = null; });

// Right-click anywhere in the inventory / chest menu must not open the browser menu.
document.getElementById('inventory-menu').addEventListener('contextmenu', (e) => e.preventDefault());
document.getElementById('chest-menu').addEventListener('contextmenu', (e) => e.preventDefault());

// --- Armor slot interaction (Piece K4) ----------------------------------------

// Does armor slot `a` (0=helmet … 3=boots) accept this descriptor?
// Only the matching armor piece fits — like Minecraft.
function armorAccepts(a, desc) {
  if (!desc || desc.kind !== 'item') return false;
  const def = getItem(desc.key);
  return !!def && def.kind === 'armor' && def.armorType === ARMOR_SLOT_TYPES[a];
}

// Common follow-up for any armor change: recompute the damage reduction,
// refresh the HUD badge, persist, re-render.
function afterArmorChange() {
  audio.uiClick();
  updateArmorReduction();
  doSave(false);
  renderInventory();
}

// Left-press on an armor slot: pick up the equipped piece if the cursor is
// empty. A held piece is placed on release (onArmorMouseUp), so a simple
// click never double-acts.
function onArmorMouseDown(a) {
  if (heldStack) { pressState = { originSlot: 'armor' + a, pickedUp: false }; return; }
  const s = inventory.armor[a];
  pressState = { originSlot: 'armor' + a, pickedUp: false };
  if (!s) return;
  heldStack = { desc: { ...s.desc }, count: 1 };
  inventory.armor[a] = null;
  pressState.pickedUp = true;
  afterArmorChange();
}

// Left-release on an armor slot: place the held piece if it fits the slot.
function onArmorMouseUp(a) {
  if (!pressState) return;
  const justPickedUp = pressState.pickedUp && pressState.originSlot === 'armor' + a;
  pressState = null;
  if (!heldStack || justPickedUp) return;
  if (!armorAccepts(a, heldStack.desc)) {
    showToast(`Armor slots only accept ${ARMOR_SLOT_NAMES[a].toLowerCase()}s`);
    return;
  }
  const s = inventory.armor[a];
  inventory.armor[a] = heldStack;
  heldStack = s; // null if the slot was empty; otherwise the old piece goes to the cursor
  afterArmorChange();
}

// Right-click on an armor slot: pick up (empty cursor) or place/swap (held).
function onArmorContextMenu(a) {
  if (!heldStack && inventory.armor[a]) {
    heldStack = { desc: { ...inventory.armor[a].desc }, count: 1 };
    inventory.armor[a] = null;
    afterArmorChange();
  } else if (heldStack) {
    if (!armorAccepts(a, heldStack.desc)) {
      showToast(`Armor slots only accept ${ARMOR_SLOT_NAMES[a].toLowerCase()}s`);
      return;
    }
    const s = inventory.armor[a];
    inventory.armor[a] = heldStack;
    heldStack = s;
    afterArmorChange();
  }
}

// Recompute Health.armorReduction from the equipped armor (points × 5%,
// capped at 80%) and refresh the HUD badge. Derived state — never serialized;
// recomputed on equip/unequip and once at startup from the restored save.
function updateArmorReduction() {
  const pts = inventory.armorPointsTotal();
  health.armorReduction = Math.min(0.8, pts * 0.05);
  renderArmorBadge();
}

// Build one armor-slot cell (a = 0..3) with the equip/unequip wiring.
function makeArmorSlotEl(a) {
  const s = inventory.armor[a];
  const slot = document.createElement('div');
  slot.className = 'inv-slot armor-slot';
  if (s && s.desc.kind === 'item') {
    const def = getItem(s.desc.key);
    slot.title = `${def.name} (+${def.armorPoints} armor) — click to unequip`;
    slot.insertAdjacentHTML('beforeend', armorIconSVG(def.armorType, def.color));
  } else {
    slot.title = `${ARMOR_SLOT_NAMES[a]} slot — drop a ${ARMOR_SLOT_NAMES[a].toLowerCase()} here to equip it`;
  }
  slot.addEventListener('mousedown', (e) => {
    if (e.button === 0) { e.preventDefault(); onArmorMouseDown(a); }
  });
  slot.addEventListener('mouseup', (e) => { if (e.button === 0) onArmorMouseUp(a); });
  slot.addEventListener('contextmenu', (e) => { e.preventDefault(); onArmorContextMenu(a); });
  return slot;
}

// Build one slot cell from any container (player inventory or an open chest)
// with icon, count and the drag & drop / split wiring. Empty slots render as
// empty cells.
function makeSlotEl(container, i, isSelected = false) {
  const s = container.get(i);
  const slot = document.createElement('div');
  slot.className = 'inv-slot' + (isSelected ? ' hotbar-selected' : '');
  if (s) {
    let name;
    if (s.desc.kind === 'block') {
      const b = getBlock(s.desc.id);
      name = b.name;
      slot.appendChild(swatchFor(b));
    } else {
      name = getItem(s.desc.key).name;
      slot.insertAdjacentHTML('beforeend', itemIconSVG(s.desc.key));
    }
    slot.title = `${name}: ${s.count}`;
    const countEl = document.createElement('div');
    countEl.className = 'count';
    countEl.textContent = String(s.count);
    slot.appendChild(countEl);
  } else {
    slot.title = 'Empty slot';
  }
  slot.addEventListener('mousedown', (e) => {
    if (e.button === 0) { e.preventDefault(); onSlotMouseDown(container, i); }
  });
  slot.addEventListener('mouseup', (e) => { if (e.button === 0) onSlotMouseUp(container, i); });
  slot.addEventListener('contextmenu', (e) => { e.preventDefault(); onSlotContextMenu(container, i); });
  return slot;
}

// ---------------------------------------------------------------------------
// Crafting grid (Piece G2): Minecraft-style 3×3 shaped crafting. Click a cell,
// pick an ingredient from the picker, and when the pattern matches a recipe
// the output appears — click the output to craft. Survival consumes one of
// each ingredient as it's placed (removing it / closing the menu returns it);
// creative places everything for free and the grid is just a template.
// ---------------------------------------------------------------------------
const craftGrid = new Array(9).fill(null); // cell: null | {kind:'block',id} | {kind:'item',key}
let craftPickerCell = null; // grid cell the ingredient picker is open for; null = closed

function ingredientName(desc) {
  return desc.kind === 'block' ? getBlock(desc.id).name : getItem(desc.key).name;
}

// A small DOM element showing an ingredient (block swatch or item icon).
function ingredientEl(desc) {
  const el = document.createElement('div');
  el.className = 'craft-ingredient';
  if (desc.kind === 'block') el.appendChild(swatchFor(getBlock(desc.id)));
  else el.insertAdjacentHTML('beforeend', itemIconSVG(desc.key));
  return el;
}

// Ingredients the picker offers: survival = what you own (count > 0),
// creative = the full palette (every placeable block + every item).
function craftPickerIngredients() {
  const list = [];
  if (gameMode === 'creative') {
    for (const id of placeableBlocks) list.push({ kind: 'block', id });
    for (const key of Object.keys(ITEMS)) list.push({ kind: 'item', key });
  } else {
    // Survival: what you own (unique descs, in slot order).
    for (const desc of inventory.ownedDescs()) list.push(desc);
  }
  return list;
}

function closeCraftPicker() {
  craftPickerCell = null;
  craftPickerEl.style.display = 'none';
  craftPickerEl.innerHTML = '';
}

function renderCraftPicker() {
  if (craftPickerCell === null) {
    craftPickerEl.style.display = 'none';
    return;
  }
  craftPickerEl.style.display = '';
  craftPickerEl.innerHTML = '';
  const title = document.createElement('div');
  title.className = 'craft-picker-title';
  title.textContent = 'Pick an ingredient (click a cell again to remove it):';
  craftPickerEl.appendChild(title);
  const grid = document.createElement('div');
  grid.className = 'craft-picker-grid';
  for (const ing of craftPickerIngredients()) {
    const btn = document.createElement('button');
    btn.className = 'craft-picker-item';
    btn.type = 'button';
    let name, count;
    if (ing.kind === 'block') {
      const def = getBlock(ing.id);
      name = def.name;
      count = inventory.get(ing.id);
      btn.appendChild(swatchFor(def));
    } else {
      name = getItem(ing.key).name;
      count = inventory.itemGet(ing.key);
      btn.insertAdjacentHTML('beforeend', itemIconSVG(ing.key));
    }
    const span = document.createElement('span');
    span.textContent = gameMode === 'creative' ? name : `${name} ×${count}`;
    btn.appendChild(span);
    if (gameMode !== 'creative' && count <= 0) btn.disabled = true; // all placed on the grid
    btn.addEventListener('click', () => placeCraftIngredient(ing));
    grid.appendChild(btn);
  }
  craftPickerEl.appendChild(grid);
  const cancel = document.createElement('button');
  cancel.className = 'craft-picker-cancel';
  cancel.type = 'button';
  cancel.textContent = 'Cancel';
  cancel.addEventListener('click', () => { closeCraftPicker(); renderInventory(); });
  craftPickerEl.appendChild(cancel);
}

function placeCraftIngredient(ing) {
  const i = craftPickerCell;
  if (i === null || craftGrid[i] !== null) return;
  if (gameMode !== 'creative') {
    // Consume one from the inventory as it goes onto the grid.
    if (ing.kind === 'block') {
      if (!inventory.has(ing.id, 1)) return;
      inventory.remove(ing.id, 1);
    } else {
      if (!inventory.itemHas(ing.key, 1)) return;
      inventory.itemRemove(ing.key, 1);
    }
  }
  craftGrid[i] = { ...ing };
  audio.uiClick();
  closeCraftPicker();
  renderInventory();
}

function onCraftCellClick(i) {
  if (craftPickerCell !== null) { closeCraftPicker(); renderInventory(); return; }
  if (craftGrid[i] !== null) {
    // Remove: the ingredient goes back to the inventory (survival only —
    // creative never consumed it).
    const cell = craftGrid[i];
    if (gameMode !== 'creative') {
      if (cell.kind === 'block') inventory.add(cell.id, 1);
      else inventory.itemAdd(cell.key, 1);
    }
    craftGrid[i] = null;
    audio.uiClick();
    renderInventory();
    return;
  }
  craftPickerCell = i; // empty cell: open the ingredient picker for it
  audio.uiClick();
  renderInventory();
}

// Give every grid cell's ingredient back (survival) and clear the grid.
// Called when the inventory closes — nothing may be lost by closing the menu.
function returnCraftGrid() {
  for (let i = 0; i < 9; i++) {
    const cell = craftGrid[i];
    if (!cell) continue;
    if (gameMode !== 'creative') {
      if (cell.kind === 'block') inventory.add(cell.id, 1);
      else inventory.itemAdd(cell.key, 1);
    }
    craftGrid[i] = null;
  }
}

function doCraft() {
  const recipe = matchRecipe(craftGrid);
  if (!recipe) return;
  const out = recipe.output;
  if (out.kind === 'block') inventory.add(out.id, out.count);
  else inventory.itemAdd(out.key, out.count);
  // M4b: crafting goals (tool-tier milestones read the output desc).
  goals.record('item_crafted', out);
  // Survival ingredients were consumed when placed, so crafting just clears
  // the grid; creative's grid was never consumed either.
  craftGrid.fill(null);
  audio.uiClick();
  showToast(`Crafted ${out.count}× ${ingredientName(out)}`);
  renderHotbar();   // inputs consumed / output added (a crafted tool lands in a slot)
  renderInventory();
}

function renderCrafting() {
  // The 3×3 grid of placeable cells.
  craftGridEl.innerHTML = '';
  for (let i = 0; i < 9; i++) {
    const cell = document.createElement('div');
    cell.className = 'craft-cell' + (craftPickerCell === i ? ' picking' : '');
    if (craftGrid[i]) cell.appendChild(ingredientEl(craftGrid[i]));
    cell.title = craftGrid[i] ? `${ingredientName(craftGrid[i])} — click to remove` : 'Click to place an ingredient';
    cell.addEventListener('click', () => onCraftCellClick(i));
    craftGridEl.appendChild(cell);
  }

  // Output slot: shows the matching recipe's result; click it to craft.
  const recipe = matchRecipe(craftGrid);
  craftOutputEl.innerHTML = '';
  craftOutputEl.classList.toggle('ready', !!recipe);
  if (recipe) {
    craftOutputEl.appendChild(ingredientEl(recipe.output));
    if (recipe.output.count > 1) {
      const c = document.createElement('span');
      c.className = 'count';
      c.textContent = String(recipe.output.count);
      craftOutputEl.appendChild(c);
    }
    craftOutputEl.title = `${recipe.output.count}× ${ingredientName(recipe.output)} — click to craft!`;
  } else {
    const q = document.createElement('span');
    q.className = 'craft-output-question';
    q.textContent = '?';
    craftOutputEl.appendChild(q);
    craftOutputEl.title = 'No recipe matches the grid yet';
  }

  const filled = craftGrid.filter((c) => c !== null).length;
  craftHintEl.textContent = recipe
    ? `${ingredientName(recipe.output)} — click the output to craft!`
    : filled === 0
      ? 'Place ingredients in the grid — a matching recipe appears here.'
      : 'No recipe matches yet. Keep placing ingredients…';

  renderCraftPicker();
}

// Creative E-menu (Piece K3): the full palette — every placeable block and
// every item. Clicking one puts it into the currently selected hotbar slot.
// The armor + hotbar slot rows are survival-only (Piece K2), so hide them.
function renderCreativeInventory() {
  invSummaryEl.textContent = `Creative — hotbar slot ${selectedIndex + 1} selected`;
  invHintEl.textContent = 'Click any block or item to put it into your selected hotbar slot.';
  invArmorSectionEl.style.display = 'none';
  invHotbarSectionEl.style.display = 'none';
  invGridSubtitleEl.textContent = 'Creative Palette';
  invGridEl.innerHTML = '';
  for (const ing of craftPickerIngredients()) {
    const slot = document.createElement('div');
    slot.className = 'inv-slot';
    let name;
    if (ing.kind === 'block') {
      const def = getBlock(ing.id);
      name = def.name;
      slot.appendChild(swatchFor(def));
    } else {
      name = getItem(ing.key).name;
      slot.insertAdjacentHTML('beforeend', itemIconSVG(ing.key));
    }
    slot.title = `${name} — put in hotbar slot ${selectedIndex + 1}`;
    const countEl = document.createElement('div');
    countEl.className = 'count';
    countEl.textContent = '∞';
    slot.appendChild(countEl);
    slot.addEventListener('click', () => {
      const desc = { ...ing };
      inventory.slots[selectedIndex] = { desc, count: maxStack(desc) };
      audio.uiClick();
      renderHotbar();
      renderInventory();
    });
    invGridEl.appendChild(slot);
  }
  updateCursorGhost();
  renderCrafting();
}

function renderInventory() {
  if (gameMode === 'creative') { renderCreativeInventory(); return; }
  // Summary line: distinct types + total blocks collected.
  invSummaryEl.textContent = `${inventory.distinctTypes()} types · ${inventory.totalBlocks()} blocks`;

  // Survival shows the full slot layout (Piece K2): armor row (inert until
  // K4), the 27-slot main grid, and the 9-slot hotbar row. Every slot is
  // always visible — empty slots render as empty cells.
  invArmorSectionEl.style.display = '';
  invHotbarSectionEl.style.display = '';
  invGridSubtitleEl.textContent = 'Inventory';

  // Armor row (Piece K4): 4 typed slots — helmet, chestplate, leggings,
  // boots. Drag a matching piece here (or right-click it) to equip it;
  // equipped pieces reduce incoming damage (shown as a badge above the
  // hearts in the HUD).
  invArmorEl.innerHTML = '';
  for (let a = 0; a < inventory.armor.length; a++) {
    invArmorEl.appendChild(makeArmorSlotEl(a));
  }

  // Main grid: slots 9–35 (27 cells), in slot order.
  invGridEl.innerHTML = '';
  for (let i = HOTBAR_SLOTS; i < inventory.slots.length; i++) {
    invGridEl.appendChild(makeSlotEl(playerContainer, i));
  }

  // Hotbar row: slots 0–8. The currently selected belt slot is highlighted.
  invHotbarEl.innerHTML = '';
  for (let i = 0; i < HOTBAR_SLOTS; i++) {
    invHotbarEl.appendChild(makeSlotEl(playerContainer, i, i === selectedIndex));
  }

  // Hint line: tells the player what a click will do right now.
  const heldDef = heldStack && heldStack.desc.kind === 'item' ? getItem(heldStack.desc.key) : null;
  invHintEl.textContent = heldStack
    ? (heldDef && heldDef.kind === 'armor'
        ? `Holding ${descName(heldStack.desc)} — drop it on the matching armor slot to equip it, Esc to put it back`
        : `Holding ${heldStack.count}× ${descName(heldStack.desc)} — click a slot to place it, right-click to place one, Esc to put it back`)
    : 'Click a slot to pick up a stack, click another to place or swap. Drag & drop works too. Right-click splits a stack in half — drag armor to the top row to equip it.';

  updateCursorGhost();

  // The 3×3 crafting grid + output + hint (see renderCrafting above).
  renderCrafting();
}

function openInventory() {
  if (state !== 'playing') return;
  inventoryOpen = true;
  pressState = null; // never reopen mid-press
  closeCraftPicker(); // never reopen with the ingredient picker open
  renderInventory();
  setState('paused');
  audio.uiClick();
  if (document.pointerLockElement) document.exitPointerLock(); // let clicks reach the buttons
}

function closeInventory() {
  if (!inventoryOpen) return;
  inventoryOpen = false;
  returnCraftGrid(); // nothing may be lost by closing the menu
  returnHeldStack(); // the stack on the cursor goes back into the inventory
  renderHotbar();    // a returned stack may have changed the belt
  closeCraftPicker();
  setState('playing');
  player.requestLock(); // best effort; no-drag mouse look works without it
  audio.uiClick();
  doSave(false); // persist collected/crafted counts immediately
}

document.getElementById('btn-inv-close').addEventListener('click', closeInventory);

// Clicking the crafting output crafts the matched recipe.
craftOutputEl.addEventListener('click', () => {
  if (matchRecipe(craftGrid)) doCraft();
});

// Tidy button: sort the slot grid alphabetically by block name.
document.getElementById('btn-inv-sort').addEventListener('click', () => {
  inventory.sortByName();
  pressState = null;
  audio.uiClick();
  doSave(false); // persist the new arrangement
  renderHotbar(); // the survival hotbar follows the inventory's slot order
  renderInventory();
});

// ---------------------------------------------------------------------------
// Chest storage screen (Piece L2): right-click a chest block to open it.
// Chest slots render on top (27, or 54 for a double chest), the player
// inventory below — the same click/drag cursor model as the inventory. All
// slot operations go through the shared container-generic handlers, so moving
// items writes straight into the chest's store(s).
// ---------------------------------------------------------------------------
const chestEl = document.getElementById('chest-menu');
const chestGridEl = document.getElementById('chest-grid');
const chestInvEl = document.getElementById('chest-inv');
const chestGridSubtitleEl = document.getElementById('chest-grid-subtitle');
const chestSummaryEl = document.getElementById('chest-summary');
const chestHintEl = document.getElementById('chest-hint');

let chestOpen = false;   // is the chest screen showing?
let chestView = null;    // live container over the open chest's store(s)
let chestDouble = false; // two adjacent chests merged (54 slots)

function renderChestUI() {
  if (!chestOpen || !chestView) return;

  // Chest slots on top: 27 for a single chest, 54 for a double chest.
  chestGridEl.innerHTML = '';
  let used = 0;
  for (let i = 0; i < chestView.length; i++) {
    if (chestView.get(i)) used++;
    chestGridEl.appendChild(makeSlotEl(chestView, i));
  }

  // Player inventory below: main slots 9–35, then the hotbar row 0–8 (the
  // selected belt slot is highlighted, same as the E-menu).
  chestInvEl.innerHTML = '';
  for (let i = HOTBAR_SLOTS; i < inventory.slots.length; i++) {
    chestInvEl.appendChild(makeSlotEl(playerContainer, i));
  }
  for (let i = 0; i < HOTBAR_SLOTS; i++) {
    chestInvEl.appendChild(makeSlotEl(playerContainer, i, i === selectedIndex));
  }

  chestGridSubtitleEl.textContent = chestDouble ? 'Double Chest' : 'Chest';
  chestSummaryEl.textContent = `${used} / ${chestView.length} slots used`;
  chestHintEl.textContent = heldStack
    ? `Holding ${heldStack.count}× ${descName(heldStack.desc)} — click a slot to place it, right-click to place one, Esc to put it back`
    : 'Click a slot to pick up a stack, click another to place or swap. Drag & drop works too. Right-click splits a stack in half.';

  updateCursorGhost();
}

function openChest(x, y, z) {
  if (state !== 'playing') return;
  if (world.getBlock(x, y, z) !== CHEST) return;
  const stores = resolveChestStores(chestStore, world, x, y, z);
  chestView = makeChestView(stores);
  chestDouble = stores.length === 2;
  chestOpen = true;
  pressState = null; // never reopen mid-press
  renderChestUI();
  setState('paused');
  audio.uiClick();
  if (document.pointerLockElement) document.exitPointerLock(); // let clicks reach the buttons
}

function closeChest() {
  if (!chestOpen) return;
  chestOpen = false;
  returnHeldStack(); // the stack on the cursor goes back into the inventory
  chestView = null;
  chestDouble = false;
  renderHotbar();    // a returned stack may have changed the belt
  setState('playing');
  player.requestLock(); // best effort; no-drag mouse look works without it
  audio.uiClick();
  doSave(false); // persist moved items immediately
}

document.getElementById('btn-chest-close').addEventListener('click', closeChest);

// E toggles the inventory (while playing / while it is open). It also closes
// an open chest screen (Piece L2) or goals panel (Piece M4c).
window.addEventListener('keydown', (e) => {
  if (e.key.toLowerCase() !== 'e' || e.ctrlKey || e.metaKey) return;
  if (document.activeElement === chatInput) return;
  if (state === 'playing') openInventory();
  else if (state === 'paused' && inventoryOpen) closeInventory();
  else if (state === 'paused' && chestOpen) closeChest();
  else if (state === 'paused' && goalsOpen) closeGoals();
});

// G toggles the goals panel (Piece M4c): opens while playing, closes while it
// is open. Same guard pattern as the E/T handlers.
window.addEventListener('keydown', (e) => {
  if (e.key.toLowerCase() !== 'g' || e.ctrlKey || e.metaKey) return;
  if (document.activeElement === chatInput) return;
  if (state === 'playing') openGoals();
  else if (state === 'paused' && goalsOpen) closeGoals();
});

// ---------------------------------------------------------------------------
// Health HUD: hearts, breath bubbles, damage flash, death screen.
// ---------------------------------------------------------------------------
const heartsEl = document.getElementById('hearts');
const bubblesEl = document.getElementById('bubbles');
const flashEl = document.getElementById('damage-flash');
const deathEl = document.getElementById('death-screen');
const deathReasonEl = document.getElementById('death-reason');
const bossBarEl = document.getElementById('boss-bar');       // M5c: boss health bar
const bossHpFillEl = document.getElementById('boss-hp-fill');

// HUD armor badge (Piece K4): declared here (null until assigned below) so
// the early startup call to updateArmorReduction() can't hit a TDZ error —
// renderArmorBadge() simply no-ops while it is null.
let armorRowEl = null;

function renderArmorBadge() {
  if (!armorRowEl) return;
  const pts = inventory.armorPointsTotal();
  armorRowEl.classList.toggle('hidden', pts <= 0);
  if (pts <= 0) { armorRowEl.innerHTML = ''; return; }
  armorRowEl.innerHTML = '';
  for (let a = 0; a < ARMOR_SLOT_TYPES.length; a++) {
    const s = inventory.armor[a];
    const icon = document.createElement('div');
    if (s && s.desc.kind === 'item' && getItem(s.desc.key)) {
      const def = getItem(s.desc.key);
      icon.className = 'armor-icon';
      icon.innerHTML = armorIconSVG(def.armorType, def.color);
      icon.title = `${def.name} (+${def.armorPoints} armor)`;
    } else {
      icon.className = 'armor-icon empty';
      icon.innerHTML = armorIconSVG(ARMOR_SLOT_TYPES[a], 0x555555);
      icon.title = `No ${ARMOR_SLOT_NAMES[a].toLowerCase()} equipped`;
    }
    armorRowEl.appendChild(icon);
  }
}

// Apply the armor reduction from the restored save and render the badge.
// Runs once at startup, after every declaration it depends on exists.
armorRowEl = document.getElementById('armor-row');
updateArmorReduction();

const HEART_COUNT = MAX_HEALTH / 2; // 10 hearts, 2 HP each

function renderHearts() {
  heartsEl.innerHTML = '';
  const full = Math.floor(health.hp / 2);
  const half = health.hp % 2 === 1;
  for (let i = 0; i < HEART_COUNT; i++) {
    const h = document.createElement('div');
    h.className = 'heart ' + (i < full ? 'full' : (i === full && half ? 'half' : 'empty'));
    heartsEl.appendChild(h);
  }
  heartsEl.classList.toggle('critical', health.hp <= 6 && !health.dead);
}

let lastBubbleFill = -1;
function renderBubbles() {
  const show = health.breath < MAX_BREATH - 0.01;
  bubblesEl.classList.toggle('hidden', !show);
  if (!show) { bubblesEl.innerHTML = ''; lastBubbleFill = -1; return; }
  const filled = Math.ceil((health.breath / MAX_BREATH) * 10);
  if (filled === lastBubbleFill) return; // only rebuild when it changes
  lastBubbleFill = filled;
  bubblesEl.innerHTML = '';
  for (let i = 0; i < 10; i++) {
    const b = document.createElement('div');
    b.className = 'bubble' + (i < filled ? '' : ' spent');
    bubblesEl.appendChild(b);
  }
}

// Boss health bar (Piece M5c): shown while the Gate Warden is alive and not
// too far away. The fill width tracks hp/maxHp; the bar hides otherwise.
let lastBossHpPct = -1;
function updateBossBar() {
  const boss = mobManager.mobs.find((m) => m.kind === 'boss');
  const show = !!boss && Math.hypot(
    player.position.x - boss.position.x,
    player.position.z - boss.position.z) < 80;
  bossBarEl.classList.toggle('hidden', !show);
  if (!show) { lastBossHpPct = -1; return; }
  const pct = Math.max(0, Math.ceil((boss.hp / boss.maxHp) * 100));
  if (pct !== lastBossHpPct) {
    lastBossHpPct = pct;
    bossHpFillEl.style.width = pct + '%';
  }
}

let flashTimeout = null;
function flashDamage() {
  flashEl.classList.add('show');
  clearTimeout(flashTimeout);
  flashTimeout = setTimeout(() => flashEl.classList.remove('show'), 120);
}

const DEATH_REASONS = {
  fall: 'You hit the ground too hard.',
  drown: 'You drowned.',
  krag: 'You were torn apart by a Krag.',
  boss: 'The Gate Warden crushed you.',
  generic: 'You died.',
};

health.onDamage = () => {
  audio.hurt();
  flashDamage();
  renderHearts();
};

health.onHeal = renderHearts;

health.onDeath = (source) => {
  audio.death();
  renderHearts();
  nightActive = false; // M4b: a night you died in wasn't survived
  let reason = DEATH_REASONS[source] || DEATH_REASONS.generic;
  // M3 No Mercy: everything you carried scatters at the spot you died —
  // go get it back before it despawns (5 minutes). Peaceful worlds keep it.
  if (gameMode === 'survival' && activeWorld.deathPenalty === 'nomercy') {
    const n = scatterInventoryAtDeath();
    if (n > 0) reason += ' Your belongings scattered where you fell.';
  }
  deathReasonEl.textContent = reason;
  setState('dead');
  if (document.pointerLockElement) document.exitPointerLock();
};

// M3 No Mercy: drop everything the player carried (36 slots + 4 armor slots)
// at the death spot as recoverable drops. Returns how many stacks scattered.
// Saves immediately — a reload (or the pagehide autosave) can follow at any
// moment, and the scatter must not be lost.
function scatterInventoryAtDeath() {
  if (heldStack) returnHeldStack(); // never lose a stack held on the cursor
  const p = player.position;
  let n = 0;
  for (let i = 0; i < inventory.slots.length; i++) {
    const s = inventory.slots[i];
    if (!s) continue;
    drops.spawn(s.desc, s.count, p.x, p.y + 0.4, p.z);
    inventory.slots[i] = null;
    n++;
  }
  for (let i = 0; i < inventory.armor.length; i++) {
    const s = inventory.armor[i];
    if (!s) continue;
    drops.spawn(s.desc, s.count, p.x, p.y + 0.4, p.z);
    inventory.armor[i] = null;
    n++;
  }
  renderHotbar();
  renderInventory();
  updateArmorReduction();
  renderArmorBadge();
  doSave(false);
  return n;
}

function respawn() {
  health.reset();
  player.spawnAt(SPAWN_POINT.x, SPAWN_POINT.z);
  renderHearts();
  renderBubbles();
  setState('playing');
  player.requestLock(); // best effort
  audio.uiClick();
}

document.getElementById('btn-respawn').addEventListener('click', respawn);

// Esc pauses / resumes. While a settings/help panel is open it closes that
// panel first, while the inventory is open it puts a held stack back first,
// then closes the inventory, while the chest screen is open it does the
// same with the chest, and while the goals panel is open it closes that.
// (While the chat input is open it swallows Esc itself.)
window.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (state === 'playing') pauseGame();
  else if (state === 'paused') {
    if (inventoryOpen) {
      if (craftPickerCell !== null) closeCraftPicker(); // cancel ingredient picking
      else if (heldStack !== null) { returnHeldStack(); renderHotbar(); renderInventory(); } // put the held stack back
      else closeInventory();
    } else if (chestOpen) {
      if (heldStack !== null) { returnHeldStack(); renderHotbar(); renderChestUI(); } // put the held stack back
      else closeChest();
    } else if (goalsOpen) {
      closeGoals();
    } else resumeGame();
  }
  else if (state === 'menu' && menuPanel !== 'main') showPanel('main');
});

// Real browsers also release pointer lock on Esc — pause when that happens.
let hadLock = false;
document.addEventListener('pointerlockchange', () => {
  const locked = document.pointerLockElement === canvas;
  if (hadLock && !locked && state === 'playing') pauseGame();
  hadLock = locked;
});

// Initial menu state: player input off, Play focused so Enter starts the
// game. (Settings were already loaded at the top of the module so the world
// setup could read settings.renderDistance.)
audio.setVolume(settings.volume); // apply saved volume (master gain is lazy)
syncSettingsUi();
applyFov();
player.enabled = false;
renderHearts(); // initial heart row (full health, or whatever the save holds)
renderBubbles();
document.getElementById('btn-play').focus();
updateMenuStatus();

// If the Multiplayer button switched us to the shared world and reloaded,
// finish the job: connect now (this IS user-initiated — they clicked it).
if (takePendingMultiplayer() && activeWorld.seed === SHARED_WORLD_SEED) {
  menuNetState = 'connecting';
  updateMenuStatus();
  network.connect();
}

// ---------------------------------------------------------------------------
// J2: Torch point-light management
// ---------------------------------------------------------------------------
let torchFlickerTime = 0;

function updateTorchLights() {
  const pp = player.position;
  const maxDist = 20; // only consider torches within 20 blocks
  const candidates = [];
  for (const key of world.torchPositions) {
    const [x, y, z] = key.split(',').map(Number);
    const dx = x + 0.5 - pp.x;
    const dy = y + 0.5 - pp.y;
    const dz = z + 0.5 - pp.z;
    const dist = dx * dx + dy * dy + dz * dz;
    if (dist < maxDist * maxDist) {
      candidates.push({ x: x + 0.5, y: y + 0.5, z: z + 0.5, dist });
    }
  }
  // Sort by distance, take the 4 nearest.
  candidates.sort((a, b) => a.dist - b.dist);
  // Base intensity scales with how dark it is (more visible at night).
  const darkness = 1 - lastDaylight;
  const baseIntensity = 0.3 + darkness * 1.2; // 0.3 at noon, 1.5 at midnight
  for (let i = 0; i < TORCH_LIGHT_COUNT; i++) {
    const pl = torchLights[i];
    if (i < candidates.length) {
      const c = candidates[i];
      pl.position.set(c.x, c.y, c.z);
      pl.visible = true;
      pl.userData.baseIntensity = baseIntensity;
      pl.intensity = baseIntensity;
    } else {
      pl.visible = false;
      pl.intensity = 0;
    }
  }
}

// ---------------------------------------------------------------------------
// Main loop
// ---------------------------------------------------------------------------
const clock = new THREE.Clock();

function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.05); // clamp to avoid physics jumps

  if (state === 'playing') {
    if (attackCd > 0) attackCd -= dt; // Piece M2: attack cooldown decay
    player.update(dt);
    updateTarget();
    updateBreaking(dt);
    // Health: drowning + slow regen tick. Eyes-in-water drives the breath.
    const pp = player.position;
    const eyesInWater = world.getBlock(
      Math.floor(pp.x), Math.floor(pp.y + player.eyeHeight), Math.floor(pp.z)) === WATER;
    health.update(dt, eyesInWater);
    renderBubbles();
    mobManager.update(dt, player.position, lastDaylight);
    updateBossBar(); // M5c: keep the boss health bar in sync
    drops.update(dt, player.position); // M3: dropped-item physics + pickup
    // M4b: biome discovery — throttled to every 2 s; records only on change.
    biomeCheckT -= dt;
    if (biomeCheckT <= 0) {
      biomeCheckT = 2;
      const b = biomeAt(Math.floor(player.position.x), Math.floor(player.position.z), world.seed);
      if (b !== lastBiome) {
        lastBiome = b;
        goals.record('biome_discovered', { biome: BIOME_NAMES[b] });
      }
    }
    // M5a: The Ruined Gate — discovery fires once the player comes within 30
    // blocks of the gate site (flag milestone; the tracker dedupes repeats).
    siteCheckT -= dt;
    if (siteCheckT <= 0) {
      siteCheckT = 2;
      const site = gateSite(world.seed);
      const gd = Math.hypot(player.position.x - site.x, player.position.z - site.z);
      if (gd < 30) goals.record('site_discovered', {});
    }
    // M4b: night-survival goal (see the state-var comment above).
    if (lastDaylight < 0.25) nightActive = true;
    else if (nightActive && lastDaylight > 0.75) {
      nightActive = false;
      goals.record('night_survived', {});
    }
    // Stream chunks in/out around the player (time-budgeted, no hitches).
    world.updateStreaming(player.position.x, player.position.z, 5);
  } else if (state === 'dead') {
    // M3: drops keep settling + ageing while the death screen is up, but
    // pickup is off (playerPos null) so nothing flies back mid-death.
    drops.update(dt, null);
  } else if (state === 'menu') {
    diorama.update(dt); // slow orbit of the random preview world
  }

  particles.update(dt);
  updateMultiplayer(dt);
  skySystem.update(dt, camera.position);
  lastDaylight = skySystem.daylight; // getter — update() stores state internally
  waterTime.value += dt; // drives the water surface waves
  windTime.value += dt;  // J4: drives the leaf wind sway
  physics.tick(dt, player.position); // falling sand + flowing water

  // J2: Shadow camera follows the player (texel-snapped to avoid shimmer).
  // The shadow camera is orthographic, centered on the player's XZ position,
  // looking in the sun's direction. We snap the camera position to the shadow
  // map texel grid so the shadow doesn't crawl as the player moves.
  if (state === 'playing') {
    const px = player.position.x;
    const pz = player.position.z;
    // Sun direction (from sky.js applyTime — sun.position is set there).
    const sunDir = sun.position.clone().normalize();
    // Place the shadow camera at the player, offset along the sun direction.
    sun.position.set(px + sunDir.x * 80, Math.max(sunDir.y, 0.1) * 80 + 40, pz + sunDir.z * 80);
    sun.target.position.set(px, 0, pz);
    sun.target.updateMatrixWorld();
    // Texel-snap: quantize the shadow camera position to the shadow map grid.
    // With a 2048×2048 map covering 60×60 blocks, each texel = 60/2048 ≈ 0.029 blocks.
    const texelSize = (SHADOW_EXTENT * 2) / 2048;
    sun.shadow.camera.updateMatrixWorld();
    // We don't actually snap the camera position (that would fight the sun
    // direction), but we can snap the shadow map lookup in the shader via
    // bias. The normalBias already helps. For true texel snapping we'd need
    // a custom shader chunk — the normalBias approach is sufficient for this
    // game's style.
  }

  // J2: Update torch point lights — find the 4 nearest torches, assign them
  // to the pool, add flickering. Throttled to every 0.25s to avoid per-frame
  // scanning cost.
  torchFlickerTime += dt;
  if (state === 'playing' && torchFlickerTime >= 0.25) {
    torchFlickerTime = 0;
    updateTorchLights();
  }
  // Flicker animation runs every frame (cheap — just intensity modulation).
  const flickerT = performance.now() * 0.001;
  for (let i = 0; i < torchLights.length; i++) {
    const pl = torchLights[i];
    if (!pl.visible) continue;
    // Each light gets a slightly different flicker pattern.
    const phase = i * 1.7;
    const flicker = 0.85 + 0.15 * Math.sin(flickerT * 8.3 + phase)
                  * Math.sin(flickerT * 5.1 + phase * 2.3)
                  * Math.sin(flickerT * 13.7 + phase * 0.7);
    pl.intensity = pl.userData.baseIntensity * flicker;
  }

  // Rebuild chunks flagged dirty (block changes, streaming, tree fills).
  // Budgeted so a burst of dirty chunks can't stall a frame.
  let meshBudget = 2;
  for (const chunk of world.chunks.values()) {
    if (chunk.dirty && meshBudget-- > 0) buildMesh(chunk);
  }

  // Title screen renders the diorama; everything else renders the game world.
  if (state === 'menu') {
    renderer.render(diorama.scene, diorama.camera);
  } else {
    composer.render(); // J3: use EffectComposer for bloom post-processing
  }

  // FPS + position readout
  frames++;
  fpsTime += dt;
  if (fpsTime >= 0.5) {
    fpsEl.textContent = Math.round(frames / fpsTime) + ' fps';
    frames = 0;
    fpsTime = 0;
    const p = player.position;
    posEl.textContent = `${p.x.toFixed(1)}, ${p.y.toFixed(1)}, ${p.z.toFixed(1)}`;
  }
}
animate();

// ---------------------------------------------------------------------------
// Resize
// ---------------------------------------------------------------------------
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  diorama.setAspect(window.innerWidth / window.innerHeight);
  renderer.setSize(window.innerWidth, window.innerHeight);
  composer.setSize(window.innerWidth, window.innerHeight); // J3: keep bloom in sync
});