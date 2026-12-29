# Continuation Notes — Bloxd Remake

Last updated: 2026-12-29 (Piece C complete + verified + committed).
This file is the handoff for picking the project back up. Read it top to bottom
before making changes — it contains the full state, the constraints, and the
exact next task.

> ## ✅ CURRENT STATE: Piece C (chunk streaming) is DONE and VERIFIED.
> The game loads cleanly, streams chunks as the player walks, unloads far
> chunks, and all regressions pass (60 fps, zero console errors). Last commit:
> see section 3 (Git). **Next task: Piece D** (section 4).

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

## 3. Current state of the game

### Completed & verified pieces
1. Chunked voxel world (16×16 chunks, WORLD_HEIGHT 48), FPS controls with
   collision, DDA raycast, break/place with crack animation, hotbar.
2. Trees, plants, water; day/night cycle; animated water; fog/sun/clouds/sky;
   ambient occlusion in the mesher; procedural pixel-art texture atlas.
3. Save/load (localStorage), multiplayer (movement relay, edit sync, chat,
   rigged player characters with name tags), server persistence to
   `world-data.json` (debounced 2s).
4. **Main Menu v3**: title screen with orbiting random-seed diorama
   (`src/menudiorama.js`), opt-in multiplayer, settings/help panels,
   persisted name.
5. Audio: `src/audio.js` AudioEngine, all sounds procedurally synthesized.
   Test hook: `renderOffline(name, seconds, arg)` works for ANY method name.
6. Lighting: TORCH = block id 13; skylight column scan + BFS, blocklight BFS,
   `getLight = max(sky, blk)`, per-face light baked into vertex colors
   (`LIGHT_FLOOR = 0.07`). **A world MUST call `enableLighting()` or it renders
   pitch black.** (Now per-chunk — see Piece C below.)
7. Physics: sand falls through non-solid blocks (recorded in mods), water
   source+level flood, only when disturbed via the `onBlockChanged` hook.
8. Inventory/crafting: creative-style unlimited placing; mining COLLECTS
   blocks; counts persist with save (cap 999,999). 3 recipes: 1 wood→4 planks,
   2 sand→1 glass, 1 wood→2 torches. `closeInventory()` saves immediately.
9. Health: hp 0–20 (10 hearts), breath 12s, drown 2 HP/s, regen +1 HP/4s,
   fall damage `floor(distance − 3)` negated in water, death overlay +
   respawn at (0.5, 0.5). Health persisted. `health.invulnerable` flag gates
   ALL damage in creative.
10. Mobs: passive "Blop" — day-only spawning (daylight > 0.45), cap 6, spawn
    16–32 blocks away, despawn > 48, MOB_HP 6, transient (NOT saved).
11. World depth: biomes (desert `temp>0.49 && hum<0.59`, forest `hum>0.62`,
    else plains), caves (`fbm3 > 0.68`), ores (coal/iron/gold by depth).
    `WORLD_GEN = 2` (do NOT bump — terrain generation is unchanged).
12. **Piece A — world customization (commit `31d1743`, fully verified):**
    - `src/worlds.js` world registry: multiple worlds, each with own
      seed/name/mode. Keys: `bloxd-remake-worlds-v1` (index) +
      `bloxd-remake-world-save-<id>` (per-world save). Legacy save
      (`bloxd-remake-save-v1`) auto-migrates into world #1 "Shared World"
      (seed 1337, creative); legacy key kept as read-only backup.
    - `hashSeed()`: blank → random; plain integer → used as-is; any text →
      djb2 hash (same text = same world, Minecraft-style).
    - Create World panel (New World button): name, seed, Creative/Survival
      toggle. Creating saves current world, sets new one active, **reloads**.
    - Game modes: **Creative** = unlimited placing + `health.invulnerable`;
      **Survival** = placing consumes inventory (toast + block when empty)
      + fall/drown damage active.
    - Multiplayer seed guard: clicking Multiplayer from a custom-seed world
      switches to shared world (seed 1337), reloads, auto-rejoins via
      `bloxd-remake-pending-multiplayer` flag.
    - World readout on title screen + pause menu (`#world-info`,
      `#pause-world-info`): "Name — seed N — Mode".
13. **Piece C — chunk streaming (commit pending→see Git, fully verified):**
    - **Per-chunk lighting**: each Chunk owns `lightSky`/`lightBlock`
      Uint8Arrays (16×16×48). The old global flat arrays (`blockIndex`,
      `lightSky`, `lightBlock`, `_buildGlobalIndices`, `_lidx`,
      `_inLightBounds`) are GONE. Light lives and dies with the chunk.
    - **Lighting algorithms** (all in `src/world.js`):
      - `_seedChunkLight(chunk, skyQ, blockQ)` — clear + column scan +
        emissive seeds.
      - `_seedLightFromNeighbours(chunk, skyQ, blockQ)` — border bleed from
        existing neighbours (neighbour light − 1).
      - `_spreadLight(queue, channel, box)` — flood BFS; `channel` is
        `'lightSky'`/`'lightBlock'`; `box` (chunk coords) restricts WRITES;
        missing chunks impassable.
      - `computeAllLight()` — seed all chunks, spread both channels.
      - `_lightChunk(chunk)` — single fresh chunk: seed + neighbour bleed +
        spread (also corrects neighbours' edge cells).
      - `refreshLight(x,y,z)` — 3×3-chunk box re-seed +
        `_seedLightFromOutside(box,...)` edge bleed + box-confined spread.
      - `enableLighting()` — just `_lightOn = true; computeAllLight();`.
    - **`ensureChunk(cx, cz)`** — idempotent full pipeline: generateChunk →
      chunks.set → decorateChunk (trees) → applyModsToChunk (saved edits) →
      markDirtyAround → `_onChunkReady` hook. `getChunk` = `ensureChunk`.
    - **Trees at chunk borders** (`decorateChunk` + `stampTree(x,z,h,opts)`):
      trunks inside the chunk → full stamp; trunks in an EXISTING neighbour
      chunk whose canopy overlaps → `stampTree(..., {fillOnly:true,
      onlyChunk:chunk})` (canopy-only fill, never writes trunks). No
      `stampedTrees` set needed: "trunk chunk exists" ⟹ "stamped".
    - **`updateStreaming(px, pz, budgetMs=5)`** — called every frame from
      animate() while playing: generates missing chunks within `streamRadius`
      nearest-first under a time budget (light suspended during generation,
      then `_lightChunk` each), and disposes chunks beyond `disposeRadius`
      (via `_onChunkDisposed` hook).
    - **Radii**: `streamRadius = RENDER_RADIUS + 1` (5), `disposeRadius =
      RENDER_RADIUS + 3` (7). Hysteresis band prevents flicker; mobs despawn
      at 48 blocks so no mob is ever in a disposing chunk.
    - **Mesh budget**: animate() rebuilds at most **2 dirty chunks/frame**
      (`meshBudget`), so a generation burst can't stall a frame.
    - **physics.js**: `_read` simplified to `world.getBlock` (blockIndex gone);
      `registerChunkWater(chunk)` + `forgetChunk(cx,cz)` added; wired via
      `world._onChunkReady` / `world._onChunkDisposed` in main.js.
    - **main.js**: startup sets streaming radii; `_onChunkDisposed` disposes
      the 3 meshes + forgets water; save-restore position clamp REMOVED
      (`WORLD_MIN`/`WORLD_MAX` deleted — the world is infinite now);
      `world.updateStreaming(...)` in the playing branch of animate().
    - **menudiorama.js**: `decorateArea` call removed (generateArea now
      includes trees via ensureChunk).
    - **SAVE-LOSS BUG FIXED**: `applyMods` now replays edits with
      `record=true` so `world.mods` is re-populated after load. Before, the
      first autosave after a reload wiped all edits from previous sessions.

### Key constants
- Block ids: AIR=0, GRASS=1, DIRT=2, STONE=3, SAND=4, WOOD=5, LEAVES=6,
  WATER=7, PLANKS=8, BEDROCK=9, TALL_GRASS=10, FLOWER_RED=11, FLOWER_YELLOW=12,
  TORCH=13, GLASS=14, COAL_ORE=15, IRON_ORE=16, GOLD_ORE=17.
- Shared seed 1337 (`SHARED_WORLD_SEED`), WORLD_HEIGHT 48, WATER_LEVEL 22,
  terrain heights 16..36, `RENDER_RADIUS = 4` (main.js).
- SAVE_VERSION = 2 (do NOT bump — user's save is clean).
- Hotbar: 16 placeable slots.
- localStorage keys: `bloxd-remake-worlds-v1`, `bloxd-remake-world-save-<id>`,
  `bloxd-remake-save-v1` (legacy backup), `bloxd-remake-settings-v1`,
  `bloxd-remake-name-v1`, `bloxd-remake-pending-multiplayer`.

### State machine (src/main.js)
- `state` = `'menu' | 'playing' | 'paused' | 'dead'`
- `menuPanel` = `'main' | 'create' | 'settings' | 'help'`
- `inventoryOpen` flag (E overlay replaces pause menu while open)
- Esc closes inventory/settings/help/create first, then pauses.
- Debug handle: `window.__game` exposes state, world, player, network,
  diorama, mobs, health, inventory getters + `activeWorld`, `gameMode`,
  `worldsIndex` getters + test hooks (`place`, `save`, `selectSlot`, etc.).
  NOTE: `g.place({x,y,z,face})` needs `face` as a VECTOR `{x,y,z}` (not array);
  it places at `target + face`. `g.displayName` is a FUNCTION (id => name).

### Git
- Repo at `C:\Users\Gebruiker\bloxd-remake`. Commits:
  - `602e1cc` — restore point before world-customization work.
  - `31d1743` — Piece A (world registry + Create World + modes + seed system).
  - Piece C commit — see `git log` (chunk streaming + per-chunk lighting +
    save-loss fix). Nothing pushed.

---

## 4. THE NEXT TASK: Piece D — menu polish + world list

**Order after C was: B (world-list UI) → D (polish).** The "B" piece (world
list + render-distance setting) is what's next.

### 4.1 World-list UI
- On the title screen (and/or pause menu), list all worlds from
  `worldsIndex.worlds`: name, seed, mode, lastPlayed.
- Click a world to switch to it: same flow as New World — save the current
  world (`doSave(false)`), set `worldsIndex.currentId`, **reload**.
- Delete button per world with a confirm() — deletes the world's save key
  (`bloxd-remake-world-save-<id>`) and removes it from the index. Guard:
  cannot delete the last world (or auto-create/fallback to Shared World).
- Reuse the existing `.mode-row`/`.world-info` styles where possible.
- DOM: add a `#panel-worldlist` (or extend the main menu) in index.html +
  styles in styles.css. Wire in main.js near the existing Create World panel
  code (search for `btn-new-world`, `panel-create`).

### 4.2 Render-distance video setting
- Add a slider to the settings panel (`#panel-settings`): render distance
  2..8 chunks (default 4 = current RENDER_RADIUS).
- Persist in `bloxd-remake-settings-v1` (see `src/settings.js`).
- Apply: `RENDER_RADIUS` is a const in main.js — make it read from settings
  at startup (const → let, or compute once). Then:
  `world.streamRadius = RENDER_RADIUS + 1; world.disposeRadius = RENDER_RADIUS + 3;`
  (already set at startup — just make sure the radii use the new value).
- Note: changing it mid-session would need a reload (chunks already generated
  stay); simplest is "applies on next launch" or force a reload on change.

### 4.3 Open question for the user (from Piece B)
- Custom-seed worlds are singleplayer-only for now (multiplayer always uses
  seed 1337). If they want MP on custom seeds, the server must key
  `world-data.json` edits by seed. ASK before building this.

### 4.4 After Piece D — backlog (section 7)
Hostile night mobs, chests & storage, tool tiers, more recipes, slot-grid
inventory UI, hosting prep.

---

## 5. Testing workflow (how we verify every piece)

The assistant verifies programmatically in the **in-app browser** via
`evaluate` (screenshots cannot be viewed by the model).

- Tab: use `tools.browser.tabs.list` / `tabs.open({ url: 'http://localhost:8080/' })`
  — old tab ids go stale. `evaluate` takes `{ tabID, script }`.
- **`location.reload()` inside an evaluate invalidates the following
  `browser.wait` call** (`document_changed` error) — the reload still
  happens; just call `tabs.list` + `wait` again in a fresh execute.
- **Pointer lock is impossible in the embedded tab** — do not retry. Use test
  hooks: `g.place({x,y,z,face})` (face = `{x,y,z}` vector), direct
  `g.world.setBlock(...)`, dispatched KeyboardEvent/MouseEvent/WheelEvent.
- Use **unique variable names per evaluate script** (they share a context).
- No `setTimeout` inside Code Mode `execute` itself (fine inside page-context
  expressions); use `await tools.browser.wait({ tabID, delayMs })` between steps.
- Console errors: `tools.browser.console({ tabID, level: 'error' })` —
  timestamps are ms epochs; filter by age for new errors.
- FPS caveat: heavy synchronous work inside the same evaluate contaminates
  FPS measurement; measure in a separate evaluate. Clean runs = 60 fps.
- Syntax check with `node --check` before every browser reload.
- When switching worlds in tests, mutate the SAME index object the game
  module holds (`g.worldsIndex`), not a fresh `loadWorldsIndex()` parse —
  the pagehide autosave writes the module's index back.
- To import game modules in a test: `await import('/src/world.js')` gives the
  SAME module instance the page uses (ES module cache) — safe for reading
  `treeInCell`, `terrainHeight`, etc.

---

## 6. Known gotchas

- Embedded tab: no pointer lock; menu pause handles both paths.
- `world.setBlock(x,y,z,id)` without the record flag = remote/tree edit
  (not saved). WITH `true` = player edit (saved in world.mods).
- Sand falls ARE recorded in mods; water flood is NOT (derived state).
- `physics.tick` runs every frame; `world._onBlockChanged` wires physics.
- The diorama (`src/menudiorama.js`) uses the SAME World class from
  `src/world.js` (generateArea + enableLighting) in its own scene. It does
  NOT use streaming (streamRadius stays 0). It MUST call `enableLighting()`.
- `sky.js` `createSky(scene, lights)` — lights optional (guarded).
- Guns: dormant but intact. Do NOT remove or rewire without asking.
- Hosting: Render selected (free, native WebSocket, reads `render.yaml`).
  Hosting prep is PAUSED — game isn't finished.
- Git: commit after each verified piece so there's always a restore point.
- Lake location (seed 1337): water around x −64..−60, z −96..−108, y 21..22
  (NOT z −64..−33 as older notes said).

---

## 7. Feature backlog (offered, not chosen)

- Hostile night mobs (assistant's earlier recommendation)
- Chests & storage
- Tool tiers / mining progression
- More recipes (stone bricks, etc.)
- Slot-grid inventory UI (classic 36-slot look)
- Video settings (render distance) — folds into Piece D
- Hosting prep (when the game is closer to finished)

---

## 8. File map

```
index.html          page shell, HUD, menus (main/create/settings/help panels), importmap
styles.css          menu + HUD styling (mode toggle, world-info included)
server.js           static server + multiplayer WebSocket + persistence (port 8080)
render.yaml         Render.com hosting config
serve.ps1           helper script
world-data.json     server-side edit persistence (multiplayer world, seed 1337)
src/main.js         game loop, state machine, menus, multiplayer wiring, save/load,
                    streaming hooks + mesh budget (Piece C)
src/world.js        chunked terrain gen + mesher + PER-CHUNK lighting + streaming
                    (ensureChunk/decorateChunk/updateStreaming) — Piece C core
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
src/health.js       Health (hp, breath, regen, fall/drown damage, invulnerable flag)
src/mobs.js         MobManager — passive Blop mobs
src/physics.js      falling sand + flowing water (+ registerChunkWater/forgetChunk)
src/raycast.js      DDA voxel raycast
src/menudiorama.js  title-screen random-world orbiting diorama
src/guns.js         ⚠ SHELVED/DORMANT — rifle system, not imported
vendor/three/       Three.js r160 (local, no CDN)
```