# Continuation Notes — Bloxd Remake

Last updated: 2026-12-28 (end of session).
This file is the handoff for picking the project back up. Read it top to bottom
before making changes — it contains the full state, the constraints, and the
exact next task.

---

## 1. What this project is

An **original** bloxd-style voxel sandbox game that runs in the browser.
It is a learning project built in small, testable pieces.

**Hard constraints (do not violate):**
- **Original assets only.** No bloxd.io assets/branding, no Minecraft assets.
  Everything is procedural: textures (pixel-art atlas in `src/textures.js`),
  sounds (synthesized in `src/audio.js`), geometry (boxes).
- **Never copy assets** from the TACZ DreadOverhaul modpack or vanilla
  Minecraft (`C:\Users\Gebruiker\curseforge\...`) — copyright/takedown risk.
- **Self-contained web app.** No CDN, no external requests at runtime.
  Three.js r160 is vendored at `vendor/three/three.module.js` via importmap.
- **No build step.** Plain ES modules served statically.
- **Multiplayer is opt-in.** The game must NEVER auto-connect on load
  (this was a deliberate user requirement — do not re-add auto-connect).
- **Guns are SHELVED.** `src/guns.js` and the gun sounds in `src/audio.js`
  stay on disk, dormant and unimported (marked with banners). Do NOT remove
  them, and do NOT rewire them without asking the user.
- The user does NOT want an edge-zone auto-turn feature — removed at their
  request; do not re-add without asking.
- The user declined launching apps on their machine without asking.
- The game is **not finished** — never describe it as "done". Keep building.

---

## 2. How to run

```powershell
# Windows PowerShell. Fresh shells have a stale PATH — prefix with:
$env:Path = [System.Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [System.Environment]::GetEnvironmentVariable('Path','User')

# Start the server (serves game + multiplayer WebSocket on port 8080):
node C:\Users\Gebruiker\bloxd-remake\server.js

# Restart pattern if a stale server is running:
Get-Process node | Stop-Process -Force
Start-Process -FilePath 'C:\Program Files\nodejs\node.exe' -ArgumentList 'C:\Users\Gebruiker\bloxd-remake\server.js' -WorkingDirectory 'C:\Users\Gebruiker\bloxd-remake' -WindowStyle Hidden
```

- Node v26.15.1 at `C:\Program Files\nodejs\node.exe`. No Python, no npx.
- PowerShell: `&&` is invalid — use `;`.
- **The server serves static files per request — NO restart needed after
  client code changes.** Only restart if `server.js` itself changes.
- Syntax-check client files with `node --check <file>` before browser tests.

---

## 3. Current state of the game (all verified working)

### Completed pieces
1. Chunked voxel world (16×16 chunks, WORLD_HEIGHT 48), FPS controls with
   collision, DDA raycast, break/place with crack animation, hotbar.
2. Trees, plants, water; day/night cycle; animated water; fog/sun/clouds/sky;
   ambient occlusion in the mesher; procedural pixel-art texture atlas.
3. Save/load (localStorage), multiplayer (movement relay, edit sync, chat,
   rigged player characters with name tags), server persistence to
   `world-data.json` (debounced 2s).
4. **Main Menu v3** (latest feature, fully verified):
   - Title screen with a **diorama**: a fresh random-seed preview world
     (`src/menudiorama.js`) slowly orbiting behind the menu. Own scene,
     lights, fog, frozen-morning sky. Build deferred ~60ms after load so the
     menu appears instantly (~0.4s build). Diorama stays alive across
     play/quit (never disposed).
   - **Multiplayer is opt-in**: "Play" = singleplayer offline; a separate
     "Multiplayer" button connects and auto-joins. Status line shows
     singleplayer / connecting / failed / online states.
   - Settings panel (sensitivity, FOV, volume — persisted), How to Play panel,
     name entry (persisted).
5. Audio: `src/audio.js` AudioEngine, all sounds procedurally synthesized.
   Test hook: `renderOffline(name, seconds, arg)` works for ANY method name.
6. Lighting: TORCH = block id 13, skylight column scan + BFS, blocklight BFS,
   `getLight = max(sky, blk)`, per-face light baked into vertex colors
   (`LIGHT_FLOOR = 0.07`), local recompute on block change via
   `refreshLight(x,y,z)`. **A world MUST call `enableLighting()` or it renders
   pitch black** (`getSkyLight` returns 0 when `lightSky` is null) — the
   diorama does this.
7. Physics: sand falls through non-solid blocks (recorded in mods), water
   source+level flood, only when disturbed via the `onBlockChanged` hook.
8. Inventory/crafting: creative-style unlimited placing kept; mining COLLECTS
   blocks; counts persist with save (cap 999,999). 3 recipes: 1 wood→4 planks,
   2 sand→1 glass, 1 wood→2 torches. `closeInventory()` saves immediately.
9. Health: hp 0–20 (10 hearts), breath 12s, drown 2 HP/s, regen +1 HP/4s,
   fall damage `floor(distance − 3)` negated in water, death overlay +
   respawn at (0.5, 0.5). Health persisted.
10. Mobs: passive "Blop" — day-only spawning (daylight > 0.45), cap 6, spawn
    16–32 blocks away, despawn > 48, MOB_HP 6, transient (NOT saved).
    Gravity + wander AI + knockback. `MobManager.attackRay(origin, dir, maxDist)`.
11. World depth: biomes (desert `temp>0.49 && hum<0.59`, forest `hum>0.62`,
    else plains), caves (`fbm3 > 0.68`), ores (coal/iron/gold by depth).
    `WORLD_GEN = 2`.
12. Realistic colored textures + mob colors ("more realistic colored" pass).

### Key constants
- Block ids: AIR=0, GRASS=1, DIRT=2, STONE=3, SAND=4, WOOD=5, LEAVES=6,
  WATER=7, PLANKS=8, BEDROCK=9, TALL_GRASS=10, FLOWER_RED=11, FLOWER_YELLOW=12,
  TORCH=13, GLASS=14, COAL_ORE=15, IRON_ORE=16, GOLD_ORE=17.
- `WORLD_SEED = 1337` (multiplayer determinism), `WORLD_HEIGHT = 48`,
  `WATER_LEVEL = 22`, terrain heights 16..36, `RENDER_RADIUS = 4`.
- Lake: chunks x −16..15, z −64..−33 (water surface y=23).
- Spawn separation: golden angle by id, radius `4 + (id % 6) * 2.5`.
- SAVE_VERSION = 2 (do NOT bump — user's save is clean).
- Hotbar: 16 placeable slots (gun slot removed when guns were shelved).
- localStorage keys: `bloxd-remake-save-v1`, `bloxd-remake-settings-v1`,
  `bloxd-remake-name-v1`.

### State machine (src/main.js)
- `state` = `'menu' | 'playing' | 'paused' | 'dead'`
- `menuPanel` = `'main' | 'settings' | 'help'`
- `inventoryOpen` flag (E overlay replaces pause menu while open)
- Esc closes inventory/settings/help first, then pauses.
- Debug handle: `window.__game` exposes state, world, player, network,
  diorama, mobs, health, inventory getters + test hooks (`place`,
  `selectSlot`, `openInventory`, `closeInventory`, etc.).

---

## 4. THE NEXT TASK (in progress when we stopped)

**User request (verbatim):** *"make a minecraft menu with most possible
features and by that i mean a fully customizable world with multiple modusses
like survival creative and a world seed system and that you can go further
than the initially loaded world"*

Broken into pieces (build + verify each in the in-app browser):

### Piece A — Create World screen (world customization) ✅ DONE & VERIFIED (2026-12-29)
- ✅ `src/worlds.js` — world registry: multiple worlds, each with its own
  seed/name/mode. Keys: `bloxd-remake-worlds-v1` (index) +
  `bloxd-remake-world-save-<id>` (per-world save). Legacy save
  (`bloxd-remake-save-v1`) auto-migrates into world #1 "Shared World"
  (seed 1337, creative); the legacy key is kept as a read-only backup.
- ✅ `hashSeed()`: blank → random; plain integer → used as-is; any text →
  djb2 hash (same text = same world, Minecraft-style).
- ✅ Create World panel (New World button): name, seed, Creative/Survival
  toggle. Creating saves the current world, sets the new one active, and
  **reloads the page** (the whole game rebuilds around the new seed — the
  robust way to switch worlds).
- ✅ Game modes: **Creative** = unlimited placing + `health.invulnerable`
  (no damage at all); **Survival** = placing consumes inventory counts
  (toast + block when empty) + fall/drown damage active.
- ✅ Multiplayer seed guard: the server always generates seed 1337, so
  clicking Multiplayer from a custom-seed world switches to the shared
  world (creating it if needed), reloads, and auto-rejoins via the
  `bloxd-remake-pending-multiplayer` flag.
- ✅ World readout on the title screen + pause menu (`#world-info`,
  `#pause-world-info`): "Name — seed N — Mode".
- Verified: migration, world creation with text seed (deterministic hash),
  survival consumption (3→1 after two placements, blocked when empty),
  survival fall damage (14-block fall: 20→11 HP), creative invulnerability
  (20→20) + unlimited placing, world switching, multiplayer auto-switch +
  rejoin, 60 fps, zero console errors.

### Piece B — Multi-world save slots ✅ MOSTLY DONE via Piece A
- The registry + per-world saves already exist. What's left:
- **World list UI** (select/switch/delete worlds from the title screen) —
  folded into Piece D below.
- **Open question for the user**: custom-seed worlds are singleplayer-only
  for now (multiplayer always uses the shared seed-1337 world). If they want
  multiplayer on custom seeds, the server must key `world-data.json` edits
  by seed — a server change.

### Piece C — Chunk streaming (go further than the initially loaded world)
- Currently: only chunks within RENDER_RADIUS=4 generate at startup; the
  world is finite (no chunk streaming). `getBlock` returns AIR for
  ungenerated chunks.
- Needed: generate chunks lazily as the player moves (queue, budget per
  frame to avoid hitches), keep a cap on loaded chunks, dispose far ones
  (geometry + light data), and make `generateArea`/`decorateArea` work
  incrementally. Trees/water decor must not double-place at chunk borders.
- Lighting must follow: skylight/blocklight for newly generated chunks.
- This is the biggest piece — do it next, and test with long walks.

### Piece D — Menu polish (Minecraft-style)
- World list UI: list worlds (name, seed, mode, last played), click to
  switch (same save+reload flow as New World), delete with confirm.
- Seed readout, video settings (render distance — folds into Piece C).

**Status: A done. Next: C (chunk streaming), then D (world list UI).**

---

## 5. Testing workflow (how we verify every piece)

The assistant verifies programmatically in the **in-app browser** via
`evaluate` (screenshots cannot be viewed by the model).

- Tab: use `tools.browser.tabs.list` / `tabs.open({ url: 'http://localhost:8080/' })`
  — old tab ids go stale. `evaluate` takes `{ tabID, script }`.
- **Pointer lock is impossible in the embedded tab** — do not retry. Use test
  hooks: `g.place({x,y,z,face})`, direct `g.world.setBlock(...)`, dispatched
  KeyboardEvent/MouseEvent/WheelEvent.
- Use **unique variable names per evaluate script** (they share a context).
- No `setTimeout` inside Code Mode `execute` itself (fine inside page-context
  expressions); use `await tools.browser.wait({ tabID, delayMs })` between steps.
- Console errors: `tools.browser.console({ tabID, level: 'error' })` —
  timestamps are ms epochs; filter by age for new errors.
- FPS caveat: heavy synchronous work inside the same evaluate contaminates
  FPS measurement; measure in a separate evaluate. Clean runs = 60 fps.
- Attack/mob tests: freeze mobs with `mob.update = () => {}`, carve a clear
  lane with `world.setBlock(..., 0, false)`, re-aim before each shot.
- Syntax check with `node --check` before every browser reload.

---

## 6. Known gotchas

- Embedded tab: no pointer lock; menu pause handles both paths.
- `world.setBlock(x,y,z,id)` without the record flag = remote edits (used by
  the diorama and network sync).
- Sand falls ARE recorded in mods; water flood is recorded.
- `physics.tick` runs every frame; `world._onBlockChanged` wires physics.
- The diorama world MUST call `enableLighting()` (it does).
- `sky.js` `createSky(scene, lights)` — lights optional (guarded).
- Guns: dormant but intact. If the user ever asks to remove them for real,
  the revert is already done (see git-less history in this file's session);
  re-adding = restore import + slot + input wiring (~15 min).
- Hosting: Render selected (free, native WebSocket, reads `render.yaml`).
  Hosting prep is PAUSED — game isn't finished. `render.yaml` exists.
- Git: `bloxd-remake` IS a git repo now (initialized 2026-12-29). Commit
  after each verified piece so there's always a restore point.

---

## 7. Feature backlog (offered, not chosen)

- Hostile night mobs (assistant's earlier recommendation)
- Chests & storage
- Tool tiers / mining progression
- More recipes (stone bricks, etc.)
- Survival-style placing toggle (folds into Piece A above)
- Slot-grid inventory UI (classic 36-slot look)
- Video settings (render distance) — folds nicely into Piece C
- Hosting prep (when the game is closer to finished)

---

## 8. File map

```
index.html          page shell, HUD, menus (main/settings/help panels), importmap
styles.css          menu + HUD styling
server.js           static server + multiplayer WebSocket + persistence (port 8080)
render.yaml         Render.com hosting config
serve.ps1           helper script
world-data.json     server-side edit persistence (multiplayer world, seed 1337)
src/main.js         game loop, state machine, menus, multiplayer wiring, save/load
src/world.js        chunked terrain gen + mesher (AO, UVs, baked light)
src/blocks.js       block registry (ids above)
src/player.js       FPS controls, collision, safe spawning
src/sky.js          day/night, sun/moon, stars, clouds
src/textures.js     procedural pixel-art atlas + crack atlas
src/playerskin.js   rigged blocky player characters
src/network.js      WebSocket client (offline-tolerant, opt-in connect)
src/audio.js        AudioEngine — all sounds procedural (gun sounds dormant)
src/effects.js      break cracks + particles
src/settings.js     persisted settings (sensitivity, FOV, volume)
src/worlds.js       world registry (multi-world, seeds, modes, migration)
src/save.js         save serialization (per-world keys)
src/inventory.js    Inventory + RECIPES + isCollectible
src/health.js       Health (hp, breath, regen, fall/drown damage)
src/mobs.js         MobManager — passive Blop mobs
src/physics.js      falling sand + flowing water
src/raycast.js      DDA voxel raycast
src/menudiorama.js  title-screen random-world orbiting diorama
src/guns.js         ⚠ SHELVED/DORMANT — rifle system, not imported
vendor/three/       Three.js r160 (local, no CDN)
```