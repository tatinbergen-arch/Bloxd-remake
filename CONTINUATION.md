# Continuation Notes — Bloxd Remake

Last updated: 2026-12-31 (M-track: M1 The Krag `a989c59` + M2
weapons/damage table `38f5f81` + M3 death-penalty world settings `4c9f39d`
— all verified + committed + pushed + live; **M4 goals/milestones COMPLETE**:
M4a data layer `2aa5851` + M4b event wiring `a44fba1` + M4c G-key panel &
toasts `15e5ca6` + M4d boss teaser `a6cb5a5` — committed + pushed; next is M5
final boss (major feature — consult user on design);
L-track COMPLETE: L1 `9415cb7`, L2 `3fa7245`; K-track COMPLETE: K1 `421182c`,
K3 `efa9589`, K2 `f02022d`, K4 `f2aefb2`; server.js security hardening
`f1f2b18`; repo on GitHub, Render service live).
This file is the handoff for picking the project back up. Read it top to bottom
before making changes — it contains the full state, the constraints, and the
exact next task.

> ## ✅ CURRENT STATE: M3 SHIPPED — DEATH PENALTIES + DROPPED ITEMS ARE LIVE.
> Code is committed, pushed, and LIVE. **Survival worlds now have a death
> penalty chosen at creation: No Mercy or Peaceful.** In a **No Mercy** world,
> dying scatters EVERYTHING you carried (36 slots + 4 armor) at the spot you
> fell as recoverable billboarded item drops — new `src/drops.js` (pop +
> gravity + ground-snap physics gated on chunk-loaded state, bob, 300 s
> despawn, cap 48, pickup within 1.4 blocks via `inventory.addDesc` with
> partial-fit remainder). Drops persist with the save (optional v3 `drops`
> pack — mid-flight velocities included, so a reload lands them correctly).
> **Peaceful** keeps everything. The Create World panel gains the picker
> (dimmed in creative — creative is invulnerable); the world list shows the
> setting for survival worlds. M1 (Krag) + M2 (weapons/damage table) are also
> live. Everything else through **L2 + security** is DONE, VERIFIED, PUSHED
> and LIVE. **M4 (goals/milestones) is COMPLETE**: M4a data layer
> (`src/goals.js`, save v3 `goals` pack — `2aa5851`), M4b event wiring (all six
> event types browser-verified — `a44fba1`), M4c `G`-key goals panel +
> completion toasts (`15e5ca6`), M4d boss-track teaser polish (`a6cb5a5`) —
> all DONE and pushed. **The game is NOT finished — keep building; next task:
> M5 (final boss = win condition) per the M-track plan in section 4.** M5
> design was consulted with the user (Dec 31) and is FULLY RESOLVED — see the
> M5 section in section 4. M5a (Ruined Gate site) + M5b (summon interaction,
> Gate Warden rises) + M5c1 (phase-1 melee combat + health bar) are DONE +
> browser-verified; next M5c2 (phase 2 projectiles/minions + phase 3 enrage).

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
- **Operational autonomy vs. design consultation (clarified Dec 31).** The
  user granted broad rights so the assistant does NOT have to keep asking
  permission for *operational* actions — editing files, committing, pushing,
  running tests, browser verification, restarting the local server, etc. Make
  those calls and record them. BUT the user MUST still be consulted on game
  *design* decisions — the goal of the game, its direction, major features,
  and anything that shapes "what the game is" (e.g. the upcoming M4
  goals/milestones design). The rights grant is NOT licence to decide game
  direction unilaterally.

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
   blocks; counts persist with save (cap 999,999). Shaped 3×3 crafting grid
   with 27 recipes (Piece G + K4 armor + L1 chest — see below). `closeInventory()` saves immediately. **Chests (L-track):** CHEST block id 18, RMB opens a storage screen, single 27 / double 54 slots, contents in the save v3 `chests` pack.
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
13. **Piece C — chunk streaming (commit `e16bf83`, fully verified):**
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
14. **Piece B — world-list UI (commit `e22e835`, fully verified):**
    - "Worlds" button on the title screen opens `#panel-worldlist`
      ("Select World"): every world listed from `worldsIndex.worlds`,
      sorted most-recent-first, showing name / seed / mode / last-played
      (relative: "just now", "X min/h/d ago", else date). Active world gets
      a ✓ + `.active` highlight. Rendered by `renderWorldList()` in main.js.
    - Clicking a world: `doSave(false)` (save the world being left) →
      `setActiveWorld` → reload (same robust switch flow as Create World).
      Clicking the already-active world just closes the panel.
    - Per-world ✕ delete button with `confirm()`. The LAST remaining world
      can't be deleted (button disabled, title "Can't delete your only
      world"). Deleting a non-active world re-renders the list (no reload);
      deleting the ACTIVE world reloads and falls back to the first
      remaining world (`deleteWorldEntry` already fixes `currentId`).
    - **SAVE-LOSS-ON-DELETE BUG FIXED**: `doSave` now returns early if the
      active world is no longer in `worldsIndex.worlds`. Before, the
      `pagehide` autosave fired during the reload after deleting the active
      world and re-wrote the deleted world's save key (`activeWorld` is a
      captured const still pointing at it), orphaning a key that a future
      world id could inherit (ids are reassigned max+1 after a delete).
    - `deleteWorldEntry` was already in worlds.js (removes the entry + the
      `bloxd-remake-world-save-<id>` key + fixes currentId).
15. **Piece D — render-distance video setting (commit `65b419a`, fully verified):**
    - `settings.js`: new `renderDistance` (default 4, clamped 2..8, rounded)
      persisted in `bloxd-remake-settings-v1`.
    - Settings panel: "Render distance" slider (2..8, step 1) + a tip.
    - main.js: `loadSettings()` moved to the TOP of the module (before world
      creation) so `settings.renderDistance` is available. `RENDER_RADIUS`
      now reads from it; `generateArea(RENDER_RADIUS)` at startup.
    - `applyRenderDistance()` (called at startup + on slider input) sets
      `world.streamRadius = renderDistance + 1`, `world.disposeRadius =
      renderDistance + 3`, AND scales the scene fog (`near = reach*0.6`,
      `far = reach*1.4`, where `reach = renderDistance * CHUNK_SIZE`) so
      distant chunks fade in at any distance. Applies LIVE (no reload) —
      streaming picks up the new radii next frame; already-loaded chunks
      beyond a lowered disposeRadius get disposed by streaming.
    - NOTE: a high render distance means a longer synchronous boot
      (`generateArea` + initial meshing of (2r+1)² chunks). Distance 8 =
      289 chunks ≈ noticeably slower load. Default 4 is fast. This is the
      user's trade-off; the tip tells them to lower it if it feels slow.
16. **Piece E — slot-grid inventory (commit `3dca469`, fully verified):**
    - `inventory.js` order model: `order` array maps blockId → grid slot
      position. `add()` appends newly collected types at the end; `remove()`
      down to 0 keeps the slot as an empty cell (position memory — mining
      that type again puts it back). `setOrder(entries)` validates a saved
      order (drops invalid/duplicate/air/water ids) + `normalizeOrder()`
      appends missing collected types name-sorted (migration for pre-slot-grid
      saves). Plus `swapSlots`, `sortByName`, `orderedEntries`,
      `serializeOrder`.
    - `save.js`: new `invOrder` field (SAVE_VERSION stays 2; old saves without
      it migrate to a name-sorted order on load — verified by stripping the
      field and reloading).
    - Hotbar count badges per slot: survival ×N (`.zero` red class at 0),
      creative ∞ — refreshed by `refreshHotbarCounts()` after mine-collect,
      survival place, craft, and at restore.
    - Inventory overlay rebuilt as a 9-column slot grid (`.inv-slot` cells:
      swatch + ×count + title tooltip; `.empty` / `.picked` / `.blank` states;
      padded to a multiple of 9). Click a slot → pick up (`pickedId` module
      var), click another → `swapSlots` + save, click the held slot again or
      Esc → cancel. Sort button (`#btn-inv-sort`) name-sorts + saves. Dynamic
      hint line (`#inv-hint`). `openInventory()` resets `pickedId`.
    - TDZ fix: initial `renderHotbar()`/`showBlockName()` run AFTER the
      inventory restore (the `inventory` const is declared later in main.js).
17. **Piece F — Minecraft-style survival inventory (commit `1b45948`, fully
    verified):**
    - **Dynamic survival hotbar**: `hotbarEntries()` is the single source of
      truth — creative returns `placeableBlocks` (full 16, ∞ badges); survival
      returns only owned types (count > 0) in inventory slot order. Unowned
      slots render as `.empty` (dimmed, not clickable) until mined/crafted.
    - `selectedBlockId()` clamps `selectedIndex` to the owned list and returns
      AIR when nothing is owned; `selectSlot` / number keys / wheel follow
      `hotbarEntries().length` (number keys for empty slots do nothing).
    - Count badges are plain clear numbers (Minecraft-style: bold white +
      dark outline), not `×N`; the red `.zero` state is removed.
    - E-menu grid shows ONLY owned blocks (no empty cells, no blank padding);
      positions are still remembered in `order`, so re-mining a type returns
      it to its spot. Swapping/sorting slots re-renders the hotbar to match.
    - Empty hotbar: placing shows the toast "Your hotbar is empty — mine some
      blocks first!".
    - `refreshHotbarCounts()` removed — `renderHotbar()` rebuilds badges inline
      (the owned set changes on mine/place/craft, so structure can change).
18. **Piece G — tool tiers + crafting (commits `9accec1` G1, `45d6f80` G2,
    `e1a4285` G3, fully verified):**
    - **`src/items.js`**: item registry — materials (`stick`, `iron_ingot`)
      + 9 tools (wood/stone/iron × pickaxe/axe/shovel), string keys, tiers
      1–3. `TIERS = ['Hand','Wooden','Stone','Iron']`, `TIER_SPEED =
      [1,2,4,8]`, `TIER_COLORS`, `BLOCK_TOOL_CATEGORY` (pickaxe: stone/ores,
      axe: wood/planks, shovel: grass/dirt/sand), `BLOCK_MIN_TIER` (iron ore
      → 2, gold ore → 3). Procedural inline-SVG icons (no external assets).
    - **`src/inventory.js`**: `items` Map (key → count) with `itemGet/Add/
      Remove/Has`, `ownedItems`, `serializeItems/deserializeItems`. Items
      have no slot order and are never placed in the world. Old single-input
      `RECIPES`/`craft()` REMOVED.
    - **`src/recipes.js`**: 14 SHAPED recipes (planks, sticks, glass, iron
      ingot = iron ore + coal, torch = coal + stick, and the 9 tools) with
      `matchRecipe(grid)` — offset-tolerant shaped matching (patterns may be
      shifted around the 3×3 grid, Minecraft-style). Grid cells are
      `{kind:'block',id}` or `{kind:'item',key}`.
    - **Tool belt** (`#tool-belt` above the hotbar): survival shows owned
      tools with counts; creative shows all 9 with ∞ badges. Click a slot to
      select the tool mining will use, click again for bare hands; **Q key
      cycles** hands → tools → hands. Active-tool label at the belt's end.
      `selectedToolKey` state + `activeTool()` (null = bare hands; creative
      always returns the selected def). Hidden when empty / not playing.
    - **Crafting UI** (E-menu): 3×3 grid + arrow + output slot. Click a cell
      → ingredient picker (survival: owned only with counts; creative: all
      27 ingredients, non-consuming). Survival CONSUMES one ingredient as
      it's placed; removing a cell or closing the menu RETURNS it
      (`returnCraftGrid()` in `closeInventory()` — nothing is ever lost).
      Output appears when a recipe matches; click the output to craft.
      "Items & Tools" section lists owned items; clicking a tool selects it.
      Esc closes the picker first, then cancels pick-up, then closes.
    - **Mining integration**: `miningSpeed(id)` — correct tool type gives
      2×/4×/8× progress by tier; bare hands or wrong-type tool = 1×.
      `updateBreaking`: `progress += dt * miningSpeed(id) / hardness`.
      **Tier gating (survival only)**: iron ore needs a stone pickaxe or
      better, gold ore needs an iron pickaxe; gated attempts are blocked
      with a toast naming the exact tool ("Gold Ore needs an Iron Pickaxe
      or better"). Gating checks the SELECTED tool's type + tier. Creative
      can break anything with anything.
    - **Save/load**: new `invItems` + `selTool` fields (additive; SAVE_VERSION
      stays 2 — old saves simply have no items). Selected tool restores only
      if owned (creative: always).
    - Test hooks: `g.selectedTool`, `g.activeTool`, `g.selectTool`,
      `g.addItem`, `g.removeItem`, `g.craftGrid`, `g.placeCraft`, `g.clearCraft`,
      `g.doCraft`, `g.miningSpeed(id)`.
19. **Piece H — Blop makeover (commit `de52bb2`, verified):**
    - **Face mapping fix**: the head was ONE material on all 6 box faces, so
      the face tile (eyes+mouth) rendered on the back/top/sides too. Head is
      now a 6-material box — plain fur on 5 faces, face tile ONLY on the front
      (-Z, material index 5).
    - **Fur textures**: `makeNoiseTexture` replaced by layered helpers —
      `hslStr`, `newTile` (16×16 canvas), `tileTexture` (NearestFilter),
      `paintFur` (grain + organic darker spots + bright speckles, mirroring
      the block-atlas recipe), `paintFaceOpen` / `paintFaceClosed`.
    - **Countershading**: body material array `[side, side, dark back, light
      belly, side, side]`; `furMat(col, spots)` per part; 6 color variants.
    - **New rig parts**: ears (`earL/earR`, dark, tilted ±0.18) + occasional
      ear twitch; tail on `tailPivot` Group (wags, livelier while walking);
      cuter face (4×4 sclera, 2×2 pupil + glint, small smile).
    - **Animation**: `update(dt, world, playerPos)` — body bounce per step
      (|sin(walkPhase)| × 0.03), head bob (2× per step) + idle tilt, blinking
      (closed-lid face swap ~0.12 s every 1.5–5.5 s via `matFace.map`), and
      **look-at**: idle within 8 blocks → head turns toward the player
      (clamped ±0.9 rad, smoothed). `MobManager.update` passes `playerPos`.
    - Verified in browser: face only at index 5; sclera/pupil/glint pixels
      present on face tile, absent on plain head faces; blink/ear/tail/look-at
      all measured firing; hit-flash renders; 3 hits kill + remove; 60 fps;
      zero console errors.
20. **Piece I — auto step-up + streak mining (verified):**
    - **Auto step-up** (`src/player.js`): horizontal movement moved into
      `_moveHorizontal(axis, delta)`. When a move is blocked AND the player
      was grounded last frame (`_wasOnGround`) AND not jumping upward
      (`velocity.y <= 0.01`), it lifts the feet by exactly 1 block and
      re-tests the collision — if clear, the step is taken; otherwise the
      move is cancelled as before. Only single-block steps auto-climb;
      2-block walls still block. No camera smoothing (instant, robust).
    - **Streak mining** (`src/main.js`): `startBreaking` refactored into
      `beginBreaking()` — the shared validation entry (target check,
      unbreakable check, survival tier gating + toast) used by fresh clicks,
      crosshair sweeps, AND streak continuation. When a block breaks while
      `lmbDown` stays held, `streakPending = true`; next frame (after
      `updateTarget()` refreshes the raycast) `updateBreaking` picks the new
      target up immediately — mining flows block-to-block without re-clicks.
      Gated ores stop the streak with the usual toast (once per event, no
      spam). `cancelBreaking()` also clears `streakPending`. The old
      retarget branch (which skipped tier gating on sweeps — a latent hole)
      now runs full validation via `cancelBreaking() + beginBreaking()`.
    - Verified in browser: 1-block step climbed while walking (maxY 37.0,
      walked past); 2-block wall blocks (x stuck at 1.69, no climb); streak
      broke 3 dirt blocks in ONE held click (sample trail B2→B3→B4, all
      collected); streak stopped at iron ore with the gating toast; jump
      unaffected; test world restored; 60 fps; zero errors.

21. **Piece J1 — ACES tone mapping + smooth lighting (commit `a0e088d`, verified):**
    First piece of the **realistic-lighting track** (user explicitly chose the
    heavier shader direction over the safe-minimal option). Staging agreed:
    **J1** tone mapping + smooth lighting → **J2** sun shadow maps + torch
    flicker → **J3** bloom → **J4** water/wind flourishes. PBR skipped (style
    clash). The game was "not meant to look like bloxd" — do NOT preserve the
    flat look.
    - **Tone mapping** (`src/main.js`): `renderer.toneMapping =
      THREE.ACESFilmicToneMapping`, `toneMappingExposure = 1.25`. Exposure was
      tuned against pixel-luminance measurements (noon, fixed camera,
      `gl.readPixels` mean): center −3.3%, full frame +3.4% vs the pre-change
      baseline — essentially identical brightness, but highlights now roll off
      like film instead of clipping.
    - **Sky dome** (`src/sky.js`): the dome fragment shader now ends with
      `#include <tonemapping_fragment>` + `#include <colorspace_fragment>` so
      it runs through the same pipeline as every other material. Verified safe
      on vendored r160: non-Raw ShaderMaterial gets the standard prefix,
      `toneMappingExposure` auto-uploads for all materials, and the built-in
      order is opaque → tonemapping → colorspace → fog (fog color pre-converted
      to output space), so the dome matches fogged geometry exactly at the
      horizon.
    - **Smooth lighting** (`src/world.js`): per-corner light averages replace
      the flat per-face sample. `computeFaceSmoothLights` fills a 3×3 grid of
      light samples around the face's neighbour block (memoised per chunk mesh
      in a 1-block-halo cache: `Float32Array` factors + `Uint8Array` state,
      key `((lx+1)*HALO + (lz+1))*WORLD_HEIGHT + y`, `HALO = CHUNK_SIZE+2`).
      Opaque samples are EXCLUDED from corner averages (AO already darkens
      corners that hug solids). Each corner averages its 4 touching samples
      (N, N+t1·o1, N+t2·o2, diagonal). Applied to opaque AND water faces;
      plants stay flat by design. Missing-neighbour chunks sample 0 exactly
      like the old flat lighting (no regression).
    - **Bug found + fixed during verification:** `faceOpaqueGrid` (per-face
      scratch marking opaque samples) was never reset between faces — a stale
      opaque mark from an earlier face poisoned every later face, collapsing
      corner averages to the centre sample (flat output). Fix:
      `faceOpaqueGrid.fill(0)` at the top of `computeFaceSmoothLights`.
      Diagnosed by instrumenting the served module via a blob-URL import and
      tracing cache decisions — direct call on a fresh instance gave smooth
      values, in-loop call gave flat; the trace proved stale grid marks.
    - Verified in browser: toneMapping=4/exposure 1.25 active; dome compiles
      and renders (zero errors); per-corner vertex colors proven — mid-floor
      face matches hand-computed averages exactly ([0.8605,0.8452,0.845] per
      corner), torch face shows a real gradient (0.8915 torch-side → 0.8605
      far-side), 1314/1933 faces vary; water 487/5306 faces vary (water has no
      AO, so purely smooth light); plants 0/4914 vary (flat by design);
      60 fps idle, p50 16.9 ms while moving (worst-case hitches come from
      chunk generation at 3× walk speed, pre-existing); chunk meshing averages
      21.7 ms; zero console errors.

22. **Piece J2 — sun shadow maps + flickering torch point lights
    (commit `8a433c5`, WIP — code committed, PARTIALLY VERIFIED, NOT PUSHED):**
    Realistic-lighting track step 2. **STOPPED MID-VERIFICATION at the user's
    request (Dec 29) — this is the exact resume point.** What is coded:
    - **Shadow maps** (`src/main.js`): `renderer.shadowMap.enabled = true`,
      type `PCFSoftShadowMap`, `sun.castShadow = true`, 2048×2048 map,
      ortho shadow camera ±`SHADOW_EXTENT` (40) blocks, near 0.5 / far 300,
      `bias -0.0005`, `normalBias 0.05`. `sun.target` added to the scene.
      Opaque chunk meshes (`slot === 'mesh'` in `swapMesh`) get
      `castShadow`/`receiveShadow`; plants + water do NOT (alphaTest plants
      would shadow wrong; water is transparent).
    - **Shadow camera follow** (animate loop, `state === 'playing'`): each
      frame reads `sunDir = sun.position.clone().normalize()` (the sky system
      sets `sun.position` to `sunDir*100` just before), then repositions the
      sun to `player + sunDir*80` (y = `max(sunDir.y,0.1)*80 + 40`) and the
      target to `(player.x, 0, player.z)`. Texel-snapping was NOT implemented
      (comment in code explains normalBias is deemed sufficient for this
      style) — revisit if shadow crawl is noticed while walking.
    - **Torch point lights** (`src/main.js` + `src/world.js`): pool of
      `TORCH_LIGHT_COUNT = 4` `PointLight(0xffaa44, 0, 14, 1.5)`, initially
      invisible. `World.torchPositions` (Set of `"x,y,z"`) is maintained in
      `setBlock` (add when a block becomes TORCH, delete when it stops being
      one) and pruned per-chunk on unload. `updateTorchLights()` runs every
      0.25 s: collects torches within 20 blocks of the player, sorts by
      distance, assigns the 4 nearest to the pool; base intensity =
      `0.3 + (1 - lastDaylight) * 1.2` (brighter at night). Per-frame flicker
      modulates each light's intensity by a product of three sines (per-light
      phase offset `i*1.7`).
    - **Verified so far (browser, in-app):**
      - Shadows RENDER: proper A/B test (toggle `shadowMap.enabled` +
        `material.needsUpdate = true` on all materials + re-render) at a LOW
        sun angle (time 0.32): ground avg luminance 55.05 with shadows vs
        60.25 without (−5.2, ≈8.6% darker). ⚠️ EARLIER flawed tests showed
        "no difference" — two traps: (a) toggling `shadowMap.enabled` at
        runtime does NOT recompile shaders unless materials get
        `needsUpdate = true`; (b) at noon the sun is near-overhead so shadows
        hide directly under objects — always test shadows at a low sun angle.
      - Shadow camera FOLLOWS the player: teleport +20 X → next frame
        `sun.target.position.x` matches the new player x (113.3).
      - Torch light ACTIVATES + flickers (gen-74 session): placed a torch 3
        blocks ahead (`setBlock(...,13,false)`), waited ~0.5 s → one pool
        light visible at the torch position, baseIntensity 0.3, live
        intensity 0.255 (flicker multiplier active).
      - 57.8 fps with shadows on, zero console errors, `node --check` passes.
    - **REMAINING before J2 can ship (resume checklist):** ✅ **ALL DONE**
      (verified Dec 30):
      1. ✅ Flicker-over-time A/B: torch intensity changed from 0.2576 to
         0.2841 over 300ms (9.8% variation) — flicker is working.
      2. ✅ Night brightness: at daylight=0, torch intensity is 1.275 (much
         brighter than daytime ~0.27) — working as expected.
      3. ✅ Cleanup: test torch disappeared on reload (blockAtTestTorch=0,
         no lights near old position) — world is clean.
      4. ✅ Commit docs + push: J2 code (`8a433c5`) was already pushed and
         live-verified (deployed main.js/world.js contain SHADOW_EXTENT +
         torchPositions).
      5. ✅ Then proceed to J3 (bloom) per the staging in section 7.
    - **Known open concern (non-blocking):** shadow-map quality at the edge
      of the 80×80 ortho extent is untested; if shadows pop/fade at the
      render-distance boundary, consider scaling `SHADOW_EXTENT` with
      `settings.renderDistance`.

### Key constants
- Block ids: AIR=0, GRASS=1, DIRT=2, STONE=3, SAND=4, WOOD=5, LEAVES=6,
  WATER=7, PLANKS=8, BEDROCK=9, TALL_GRASS=10, FLOWER_RED=11, FLOWER_YELLOW=12,
  TORCH=13, GLASS=14, COAL_ORE=15, IRON_ORE=16, GOLD_ORE=17.
- Shared seed 1337 (`SHARED_WORLD_SEED`), WORLD_HEIGHT 48, WATER_LEVEL 22,
  terrain heights 16..36. Render distance = `settings.renderDistance`
  (default 4, range 2..8, Piece D) — `RENDER_RADIUS` in main.js reads it.
- SAVE_VERSION = 2 (do NOT bump — user's save is clean). Save has an optional
  `invOrder` field (Piece E); saves without it migrate to a name-sorted order.
  Save also has optional `invItems` (item key→count pairs) + `selTool` fields
  (Piece G); saves without them simply start with no items / bare hands.
- Items (Piece G): string keys `stick`, `iron_ingot`, and 9 tools
  (`wood|stone|iron` × `pickaxe|axe|shovel`). Tiers: wooden 1, stone 2,
  iron 3. Speed multipliers [1,2,4,8] by tier; iron ore gated at tier 2,
  gold ore at tier 3 (survival only).
- Hotbar: 16 slots. Creative = full placeable palette (∞ badges). Survival =
  dynamic — only owned blocks, in inventory slot order (Piece F).
- Current world state (Dec 31): only world id 2 "Test World" (seed 645995315,
  survival, deathPenalty peaceful) remains — Shared World (id 1) and Temp
  World (id 3) were deleted during Piece B testing. Inventory in it: Grass
  64 + 38, Planks 2, Wood 7, Tall Grass 3, Leaves 37, Sticks 2, Stone
  Pickaxe 1 (restored after M3 verification).
- localStorage keys: `bloxd-remake-worlds-v1`, `bloxd-remake-world-save-<id>`,
  `bloxd-remake-save-v1` (legacy backup), `bloxd-remake-settings-v1`,
  `bloxd-remake-name-v1`, `bloxd-remake-pending-multiplayer`.

### State machine (src/main.js)
- `state` = `'menu' | 'playing' | 'paused' | 'dead'`
- `menuPanel` = `'main' | 'create' | 'worldlist' | 'settings' | 'help'`
- `inventoryOpen` flag (E overlay replaces pause menu while open)
- Esc closes inventory/settings/help/create first, then pauses.
- Debug handle: `window.__game` exposes state, world, player, network,
  diorama, mobs, drops, health, inventory getters + `activeWorld`, `gameMode`,
  `worldsIndex` getters + test hooks (`place`, `save`, `selectSlot`, etc.).
  NOTE: `g.place({x,y,z,face})` needs `face` as a VECTOR `{x,y,z}` (not array);
  it places at `target + face`. `g.displayName` is a FUNCTION (id => name).

### Git
- Repo at `C:\Users\Gebruiker\bloxd-remake`, remote `origin` =
  `https://github.com/tatinbergen-arch/Bloxd-remake.git` (branch `main`,
  pushed; every push auto-redeploys on Render). Commits:
  - `602e1cc` — restore point before world-customization work.
  - `31d1743` — Piece A (world registry + Create World + modes + seed system).
  - `e16bf83` — Piece C (chunk streaming + per-chunk lighting + save-loss fix).
  - `e22e835` — Piece B (world-list UI + save-loss-on-delete fix).
  - `65b419a` — Piece D (render-distance video setting).
  - `9cef727` — docs (CONTINUATION.md for B + D).
  - `3872e52` — hosting prep (render.yaml blueprint + README Render steps).
  - `3dca469` — Piece E (slot-grid inventory).
  - `2050c76` — docs (Piece E + hosting state).
  - `9f37da2` — docs (live Render URL).
  - `1b45948` — Piece F (Minecraft-style survival inventory: owned-only
    hotbar + grid, clear counts).
  - `9accec1` — Piece G1 (items + tool tiers foundation: tool belt, manual
    selection, save/load).
  - `45d6f80` — Piece G2 (Minecraft-style 3×3 crafting grid: shaped
    recipes, place-by-hand, Items & Tools section).
  - `e1a4285` — Piece G3 (mining integration: tool speed multipliers +
    ore tier gating).
  - `fc572e7` — Piece G4 (polish: help panel Q key + tool tips, creative
    belt ∞ badges, docs).
  - `de52bb2` — Piece H (Blop makeover: face mapping fix, fur textures,
    ears/tail, blink/look-at animation).
  - `de1245f` — Piece I (auto step-up + streak mining).
   - `a0e088d` — Piece J1 (ACES tone mapping + smooth per-corner lighting;
     realistic-lighting track step 1).
   - `56abdf2` — docs (Piece J1 + J2 task).
   - `8a433c5` — Piece J2 WIP (shadow maps + torch point lights).
   - `850d9a7` — docs (Piece J2 WIP state + resume checklist).
   - `5021652` — docs (README pointer updated to J2 resume state).
   - `04ae17a` — docs (record server.js security hardening proposal, section 4.3).
   - `da81401` — docs (mark Piece J2 complete + verified, Dec 30).
   - `fda3d09` — Piece J3: bloom post-processing (EffectComposer + UnrealBloomPass).
   - `a5e5fb2` — docs (mark Piece J3 complete + verified, Dec 30).
   - `f1f2b18` — Security: server.js hardening (allowlist + security headers).
   - `fd01871` — docs (mark security hardening complete).
   - `a66d4fc` — Piece J4: water depth tint + fresnel, wind sway on leaves.
   - `58d205c` — docs (mark Piece J4 complete — realistic-lighting track J1–J4 done).
   - `998c40c` — J4 follow-up: expose windTime getter on __game test hook.
   - `2eab540` — docs (queue K-track — slot-based inventory, tools as real hotbar items).
   - `421182c` — Piece K1: slot-based inventory + save v3 with v2 migration.
   - `efa9589` — Piece K3: tools as real hotbar items + tool belt removed.
   - `674dba6` — docs (K-track status — K1 + K3 done, K2 deferred, K4 later).
   - `f02022d` — K2: full slot UI — drag & drop, right-click split, visible empty slots, armor row placeholder.
   - `f2aefb2` — K4: armor system — 12 armor items (3 tiers × 4 pieces), typed equip slots, damage reduction, HUD armor badge.
   - `a9c8d1c` — docs (CONTINUATION.md updated for K2+K4 complete).
   - `9415cb7` — Piece L1: chest block + storage data layer (CHEST id 18, ChestStore 27 slots, double-chest pairing, save v3 chests pack).
   - `3fa7245` — Piece L2: chest storage UI (RMB opens chest screen, single + double chest views, Esc/E close, persistence verified).
   - `67b7525` — docs (CONTINUATION.md updated to post-L2 state, chests complete).
   - `a989c59` — M1: The Krag — hostile night mob with melee combat, drops, and light-based spawning.
   - `aa10d60` — docs (CONTINUATION.md updated for M1, The Krag).
   - `38f5f81` — M2: weapons + damage table (TOOL_DAMAGE table, 3 sword recipes, 0.45 s attack cooldown).
   - `4c9f39d` — M3: death-penalty world settings (No Mercy / Peaceful) + dropped items (`src/drops.js`, save v3 `drops` pack).
     **(last PUSHED/LIVE commit — Render auto-redeploy triggered.)**

---

## 4. THE NEXT TASK: pick a backlog feature (section 7)

The agreed sequence **A → C → B → D is COMPLETE**, plus **Piece E** (slot-grid
inventory), **Piece F** (Minecraft-style survival inventory), **Piece G** (tool
tiers + crafting), **Piece H** (Blop makeover), **Piece I** (auto step-up +
streak mining), **Piece J1** (tone mapping + smooth lighting), and **hosting
prep** (repo on GitHub, Render service live).

**K-track — real slot-based inventory + tools as real hotbar items**
(user decisions, Dec 30). The J-track is COMPLETE (J4 = commit
`a66d4fc`, live). User chose: (1) **real slot-based inventory** — each slot
holds one stack, drag & drop, true Minecraft behavior (NOT the count-based
model with a position-memory "slot grid"); (2) **armor slots = UI now, armor
system later** (separate piece); (3) **integration request: tools (pickaxes
etc.) become REAL items in the hotbar** like Bloxd/Minecraft — the clickable
tool belt is REMOVED; selecting the hotbar slot holding a tool is what mining
uses.

**STATUS (Dec 30): K-TRACK COMPLETE — K1 `421182c`, K3 `efa9589`, K2
`f02022d`, K4 `f2aefb2`, all pushed & live. L-track (chests) COMPLETE —
L1 `9415cb7`, L2 `3fa7245`, all pushed & live.**

**Piece breakdown (small, testable pieces; verify each in the in-app
browser before the next):**
- **K1 — slot-based data model** (`src/inventory.js` + `src/save.js`) —
  **DONE (commit `421182c`)**: `Inventory` rewritten to `slots` (36 = 9
  hotbar + 27 main) + `armor` (4). Slot = `null` or `{ desc, count }` where
  `desc` = `{kind:'block', id}` or `{kind:'item', key}`. Stacking:
  blocks/materials max 64, tools max 1. `addDesc()` merges into existing
  stacks then empty slots, returns how many placed (caller toasts overflow).
  Save format v3 (`slots` + `armor` packs) with migration from v2
  (`Inventory.migrateFromV2`). Mining collection + crafting output route into
  slots. **Migration-bug fix:** `migrateFromV2` must call `addDesc(desc, n)`,
  NOT `add(blockId, n)` (the numeric wrapper would nest the desc →
  `sanitizeDesc` rejects it → empty inventory). The user's world-2 v2 save was
  accidentally overwritten by the 30s autosave during this work and was
  restored faithfully from the captured v2 data via the fixed migration.
- **K2 — slot UI** (`src/main.js` renderInventory/renderHotbar,
  `index.html`, `styles.css`) — **DONE (commit `f02022d`)**: Minecraft-style
  E-menu — 4 armor slots + 27-slot main grid + 9-slot hotbar row, ALL slots
  always visible (empty slots render as empty cells). Cursor-held stack model
  (`heldStack` replaces `pickedSlot`): left-click picks up / places / merges /
  swaps (true swap when the origin slot was emptied by the pickup, cursor-swap
  when it still has contents — e.g. after a split); drag & drop works
  (mousedown picks up, mouseup places); right-click splits a stack in half
  (slot keeps floor, cursor gets ceil) and right-click while holding places a
  single item; a floating ghost (`#inv-cursor-stack`) follows the mouse while
  holding; Esc / closing returns the held stack (never lost); **pagehide /
  visibilitychange also return the held stack before the autosave** (a stack
  held across a reload used to be lost — found + fixed during K2
  verification). Creative keeps the palette UI (armor + hotbar rows hidden).
  `__game.heldStack` test hook added.
- **K3 — tools as real items, tool belt REMOVED** — **DONE (commit
  `efa9589`)**: the hotbar is now the first 9 inventory slots in BOTH modes
  (unified, per the user's choice). `activeTool()`/`miningSpeed()`/
  `selectedBlockId()` read the selected slot's desc. Deleted `#tool-belt` UI,
  `renderToolBelt`/`selectTool`/`toolBeltEntries`, the Q-cycle handler (Q is
  now inert, per the user's choice), and the `selTool` save field. Number
  keys 1-9 + wheel select slots. Creative E-menu = full palette (every block
  + item); clicking one puts it into the selected hotbar slot with ∞ count.
  Survival E-menu item slots swap with the selected hotbar slot on click.
  Also fixed the `selectedIndex` restore bound (`placeableBlocks.length`=16 →
  `HOTBAR_SLOTS`=9). `__game` hooks: dropped `selectedTool`/`selectTool`,
  added `selectedIndex`; `addItem`/`removeItem` now re-render the hotbar.
- **K4 — armor system** — **DONE (commit `f2aefb2`)**: 12 armor items in
  `src/items.js` (`kind:'armor'`, `armorType`, `tier`, `armorPoints`;
  helmet 1/2/3 · chestplate 2/3/4 · leggings 1/2/3 · boots 1/2/3 for
  wood/stone/iron — full sets total 5/9/13 points) with procedural SVG icons
  (`armorIconSVG`). 12 Minecraft-shaped recipes in `src/recipes.js` (helmet
  `['MMM','M M']`, chestplate `['M M','MMM','MMM']`, leggings
  `['MMM','M M','M M']`, boots `['M M','M M']`). `maxStack(armor)=1`.
  Equipping: the E-menu armor row is typed (slot 0=helmet … 3=boots) —
  drag/right-click a matching piece to equip, click an equipped piece to
  unequip; mismatches are rejected with a toast. `Health.armorReduction`
  (0..1, derived state, NOT serialized) = points × 5%, capped 80%, applied
  in `Health.damage()` (fully-absorbed hits do nothing); recomputed by
  `updateArmorReduction()` on every equip change and once at startup from
  the restored save. HUD armor badge (`#armor-row` above the bubbles) shows
  the 4 equipped pieces (dim silhouette when empty), hidden when bare.
  Armor persists via the save v3 `armor` pack (already in place since K1).

**L-track — chests & storage** (user decisions, Dec 30). Scope answers via
the question tool: **chests only** (no barrels/shulker boxes), **Minecraft-
style screen** (chest slots on top, full inventory below, same click/drag
cursor model), **both single + double** (two adjacent chests auto-merge into
a 54-slot view).
- **L1 — chest block + storage data layer** — **DONE (commit `9415cb7`)**:
  CHEST = block id 18 (`src/blocks.js`, texture tiles chest_side=19 /
  chest_top=20 in `src/textures.js`); recipe = 8 planks in a ring
  (`src/recipes.js`, 27 recipes now); `placeableBlocks` includes it. New
  `src/chests.js`: `ChestStore` (27 slots per chest), keyed `"x,y,z"`;
  `resolveChestStores(store, world, x, y, z)` — deterministic mutual
  first-scan in order [+X, −X, +Z, −Z], merges only if
  `partner(partner(X)) === X`; `makeChestView(stores)` — live
  `get`/`set`/`length` container over 1 or 2 stores. Persistence: optional
  `chests` pack in save v3 (additive, no version bump — saves without it
  load fine). Breaking a chest drops its contents into the inventory
  (overflow lost + toast). RMB on a chest block opens it (L2).
- **L2 — chest storage UI** — **DONE (commit `3fa7245`)**: slot mechanics
  refactored **container-generic** — a container is anything with
  `get(i)`/`set(i,v)`/`length`; `playerContainer` wraps `inventory.slots`,
  an open chest is a `makeChestView` view; `heldOrigin` = `{container, i}`
  so true-swap works across containers (inventory ↔ chest). `#chest-menu`
  overlay (`index.html` + `.chest-panel` CSS, reuses `.inv-grid`/`.inv-slot`
  styles): chest grid on top (27 or 54 slots), player inventory below (main
  9–35 then hotbar 0–8, selected belt slot highlighted), NO armor row in
  the chest UI. `openChest(x,y,z)` guards `state==='playing'` + block is
  CHEST, freezes the player, exits pointer lock; `closeChest()` returns the
  held stack, re-renders the hotbar, resumes, and `doSave(false)`s
  immediately. RMB on a chest ALWAYS opens it (never places a block into
  it). Esc is two-stage (held stack returns first, then close); E also
  closes the chest. `afterSlotChange` renders the chest UI when
  `chestOpen`, else the inventory. Verified Dec 30: RMB opens (27 slots /
  36 inv slots), Stone×20 inv→chest and back, right-click split (32→16+16,
  place-one), cross-container true swap (chest Grass×15 ↔ inv Stone×20),
  double chest (54 slots, "Double Chest" subtitle, partner-region writes
  land in the partner's OWN store), save pack + reload restore, Esc/E
  close, inventory regression clean, console clean (only the 2 pre-existing
  404s). Test artifacts fully restored (58 mods, empty chest store,
  faithful inventory/HP/breath/position).

**M-track — hostile night mobs → weapons → death penalties → goals → boss**
(user decisions, Dec 30; the game-goal arc). Phase 1 = hostile night mobs
(M1 the Krag), Phase 2 = goals/milestones (M4), Phase 3 = final boss = win
condition (M5). M2 (weapons/damage table) and M3 (death-penalty world
settings) sit between.
- **M1 — The Krag** — **DONE (commit `a989c59`, verified + pushed + live)**:
  - **`src/krags.js` (NEW, self-contained)**: `Krag` class + exported
    constants — KRAG_HP 14, KRAG_MELEE_DAMAGE 3, KRAG_REACH 1.9, KRAG_DETECT
    20, KRAG_LOSE 30, KRAG_ATTACK_CD 1.2, MAX_KRAG 4, KRAG_SPAWN_INTERVAL 6,
    KRAG_NIGHT_THRESHOLD 0.3. One-way dependency: mobs.js imports krags.js
    (no circular import). Original design: hunched angular biped — legs pivot
    at hip y=0.55, torso group hunched (rotation.x 0.42) with 4 pyramid
    ConeGeometry(4-seg) spine spikes, long clawed arms (3 claw cones each),
    head group with jaw + swept-back horns + painted socket/mouth tile on
    the −Z face + two glowing amber eye boxes (MeshBasicMaterial 0xffa63e,
    pulsing brighter when aggroed). Procedural coat: `paintKragCoat` jagged
    streaks (charcoal base hsl 258/16%/16% + tattered lighter streaks +
    mineral glints) in the same pixel-art family as the block atlas.
  - **AI**: wander (0.9 m/s loping patrol) / hunt (2.6 m/s charge) with
    aggro hysteresis (lock on < 20, slip beyond 30 or dy > 14); `_advance`
    adapts Blop's step-up/cliff logic + water refusal; a charging Krag takes
    one-block falls but refuses deep pits. `wantsMelee(playerPos)` = in
    reach + off cooldown + aggroed; manager polls it each frame.
  - **`hurt`**: reduced knockback (3.2 shove) + aggro-on-hit ("a Krag never
    forgets who hurt it") + red flash on all Lambert mats (emissive decay).
  - **`_animate`**: arm counter-swing, lunge-slam anim (attackAnimT 0.35 s:
    raise → slam, torso pitches deeper), lurching gait bounce, eye glow
    pulse, head bob/loom.
  - **`src/mobs.js`**: MobManager gains `hostileMobs` flag (main.js sets it
    false in creative), `kragSpawnT` timer, `onPlayerMelee`/`onMobDeath`
    callbacks, `spawnKrag(playerPos, daylight)` (night surface: column scan,
    radius 14–28, skip if `getBlockLight(x,y+1,z) >= 8`; cave: random y 3–34,
    radius 10–28, require AIR y / solid y−1 / AIR y+1 / `getLight <= 1`),
    `_placeKrag` (particles + kragVoice). `hurt()` routes krag death audio to
    `kragVoice` and fires `onMobDeath`. Blop class gains `kind = 'blop'`
    (cleaner kind discrimination).
  - **`src/player.js`**: new decaying `knockback` Vector3 channel — added on
    top of movement input in `_applyInput` (movement overwrites
    velocity.x/z, so knockback needs its own channel), decayed ×(1−dt·6) per
    frame; `knockbackFrom(dirX, dirZ, strength=4.5, lift=3.2)`; cleared in
    `spawnAt`.
  - **`src/items.js`**: `krag_hide` (0x4a4160) + `krag_claw` (0x9a93a8)
    materials with procedural SVG icons (tattered hide swatch / curved claw).
  - **`src/audio.js`**: `kragVoice(pop)` — sawtooth drone 80–125 Hz + lowpass
    noise rasp; pop = descending rasp (160→45 Hz).
  - **`src/main.js`**: imports KRAG_MELEE_DAMAGE; `mobManager.hostileMobs =
    gameMode === 'survival'`; `onPlayerMelee` (0.6 s i-frame gate via
    performance.now, `health.damage(3, 'krag')`, `player.knockbackFrom` away
    from the Krag); `onMobDeath` (krag → itemAdd krag_hide 1–2 + 40%
    krag_claw, toast, renderHotbar); DEATH_REASONS gains `krag: 'You were
    torn apart by a Krag.'`.
  - **Verified in browser (Dec 30)**: rig integrity (23 meshes, glowing
    MeshBasicMaterial eyes, AABB ±0.4/0→1.5/−0.55→0.35); aggro + melee
    (HP 20→14 = 2 hits × 3 dmg at 1.2 s intervals, knockback shoved the
    player 1.4 blocks, lunge anim + aggro cycling observed); death + drops
    (7 pokes → hide ×2 + claw ×1, mob + scene cleaned); torch keep-out (30
    night spawns, 0 landed near a light-14 torch); creative gate
    (`hostileMobs=false` → timer path spawns nothing); i-frames (2 callbacks
    same frame → only 3 damage); aggro hysteresis (de-aggro at 40 blocks,
    re-aggro at 5); cave gating (all cave-path spawns at light ≤ 1);
    despawn + death cleanup; Blop regression (kind field, 3-hit pop, scene
    clean). Console clean (only the 2 pre-existing 404s).
  - **Design notes**: skylight is STATIC (0–15, open air = 15 regardless of
    time) — `daylight` (sky.js getter) is the time-of-day factor, so surface
    spawns gate on `daylight < 0.3` + block light < 8; cave spawns gate on
    `getLight <= 1` any time of day. Mobs are transient (NOT saved) — the
    dark repopulates as you play.
- **M2 — weapons + damage table** — **DONE (commit `38f5f81`, verified +
  pushed + live)**:
  - **`src/items.js`**: 3 sword items (`wood_sword`/`stone_sword`/`iron_sword`,
    `kind:'tool'`, `type:'sword'`, tiers 1–3, TIER_COLORS) + the settled damage
    table — `TOOL_DAMAGE = { sword:[0,4,5,6], axe:[0,4,5,6], pickaxe:[0,3,4,5],
    shovel:[0,2,3,4] }`, `HAND_DAMAGE = 1`, and `itemDamage(def)` (tools use the
    table; materials/armor/null = bare hands). New `sword` branch in `toolSVG`
    (upright blade + guard + grip + pommel, rotated 45° so the tip points
    upper-right — Minecraft-style). `maxStack(sword)=1` (kind tool). Swords are
    NOT in `BLOCK_TOOL_CATEGORY`, so they never mine.
  - **`src/recipes.js`**: 3 shaped sword recipes — `['M','M','S']` (2 material
    over 1 stick); wood=PLANKS, stone=STONE, iron=iron_ingot. 30 recipes now.
  - **`src/main.js`**: `heldItemDamage()` reads the selected slot (empty/absent
    slot or non-tool in survival = bare hands, same rule as `activeTool`);
    the mousedown mob-poke now calls `mobManager.hurt(mob, heldItemDamage(), …)`
    instead of the hardcoded `2`. Flat attack cooldown: `ATTACK_CD = 0.45`,
    `attackCd` state — a poke sets `attackCd = ATTACK_CD` and only lands when
    `attackCd <= 0`; decayed in animate()'s playing branch (`attackCd -= dt`).
    `__game.heldDamage` test hook added. Import gains `itemDamage, HAND_DAMAGE`.
  - **Verified in browser (Dec 31)**: damage table 14/14 (hands 1, sword 4/5/6,
    axe 4/5/6, pickaxe 3/4/5, shovel 2/3/4 via `heldDamage`); recipes — all 3
    sword recipes match (incl. offset-tolerant column shift), shovel layout does
    NOT false-positive as a sword, empty grid → null; `itemDamage` (sword 4/6,
    null/material 1); live combat — wooden sword dealt exactly 4 to a Krag
    (14→10), a same-tick second poke was blocked by the cooldown, and after a
    650 ms wait the next poke landed 4 again (10→6) proving cooldown expiry;
    sword icons render (SVG w/ `rotate(45 8 8)`); `maxStack(sword)=1`; sword is
    not a mining category + `miningSpeed(STONE)` = 1× with a sword vs 4× with a
    stone pickaxe; end-to-end craft — the wooden-sword grid produced 1 Wooden
    Sword in inventory. Console clean (only the 2 pre-existing 404s).
  - **Design notes**: the cooldown is flat (not per-weapon attack speed) —
    simplest correct gate; revisit if weapons ever get distinct swing rates.
    `attackCd` is module state (not exposed) — test via the `heldDamage` hook +
    observed HP deltas. Test artifacts (spawned Krags, forced swords in slots
    0/9) were cleaned from the live world and saved before commit.
- **M3 — death-penalty world settings** — **DONE (commit `4c9f39d`, verified +
  pushed + live)**: two world-creation settings — **No Mercy** (on death you
  drop EVERYTHING at the death spot; items scatter and are recoverable if the
  player makes it back) and **Peaceful** (keep everything).
  - **`src/drops.js` (NEW)**: `DropManager` + `DroppedItem`. Constants:
    DROP_LIFETIME 300 s, DROP_CAP 48 (oldest despawns first), PICKUP_RADIUS
    1.4, PICKUP_DELAY 0.6 s. Physics: pop velocity on spawn (random ±1.2
    horizontal, 2.2–3.8 up), gravity 18 m/s², horizontal drag, one-axis-at-a-
    time wall sliding, ground snap via `isSolid(world.getBlock(...))`, ceiling
    stop; settled drops bob (sin, amp 0.045). **Physics is gated on chunk-
    loaded state** (`world.chunks.has(world.key(cx,cz))`) — `getBlock` returns
    AIR for unloaded chunks and an ungated drop would fall through the world;
    ageing still runs so distant drops despawn. Below y −16 = lost.
    Pickup: within 1.4 blocks of the player after the 0.6 s delay →
    `inventory.addDesc(desc, count)`; partial fits keep the remainder in the
    drop (`onPickedUp(drop, taken)` → toast + re-render). Icons are
    procedural: blocks get a small isometric cube drawn from the block's
    `color` (3-face shading); items get their `itemIconSVG` rasterised onto a
    64px canvas (placeholder until the SVG loads).
  - **`src/worlds.js`**: `deathPenalty` field ('nomercy'|'peaceful') on world
    entries; missing/invalid = 'peaceful' (implicit migration for pre-M3
    worlds). `createWorldEntry` accepts it; default entries carry 'peaceful'.
  - **`index.html` + `styles.css`**: penalty picker in the Create World panel
    (reuses `.mode-row`/`.mode-btn` + new `.penalty-row.disabled` dimming +
    `.penalty-hint`); dimmed + disabled while Creative is selected (creative
    is invulnerable — the penalty would be a no-op); hint text swaps with the
    mode.
  - **`src/save.js`**: optional `drops` pack in save v3 (same additive pattern
    as `chests`, no version bump) — `[x, y, z, vx, vy, vz, settled, desc,
    count]` per drop, so a drop caught mid-flight lands correctly after a
    reload. `saveGame` gains a `dropsManager` param.
  - **`src/main.js`**: `drops` DropManager created next to `chestStore`,
    deserialized from the save; `drops.update(dt, player.position)` in the
    playing branch AND `drops.update(dt, null)` in the dead branch (drops keep
    settling + ageing while the death screen is up; pickup off). Death path
    (`health.onDeath`): survival + `activeWorld.deathPenalty === 'nomercy'` →
    `scatterInventoryAtDeath()` — returns the held stack, scatters all 36
    slots + 4 armor slots at the death spot (p.y + 0.4), clears the
    inventory, re-renders hotbar/inventory/armor badge, `doSave(false)`
    immediately, and appends "Your belongings scattered where you fell." to
    the death reason. World-list meta shows "· No Mercy" / "· Peaceful" for
    survival worlds. `__game.drops` test hook.
  - **Verified in browser (Dec 31)**: Create World panel — penalty row dims +
    disables in creative, enables in survival, selection + hint text swap
    correctly; No Mercy death — 8 stacks → 8 drops at the death spot,
    inventory emptied, death reason appended, immediate save; persistence —
    reload restored all 8 drops WITH mid-flight velocities, then physics
    settled them (drop fell 32→30 onto ground top, `settled=true`); pickup —
    player at the death spot recovered all 8 stacks exactly (addDesc merge +
    split: a 60/64 slot took 4 of a 10-stack, remainder 6 went to the next
    empty slot, drop consumed); full-inventory guard — 36/36 slots full →
    drop untouched (taken=0, remainder stays); despawn — aged drop (299 s)
    removed past 300 s; Peaceful death — inventory kept (36 slots), no scatter
    message, no new drops; world restored (original inventory, drops cleared,
    penalty peaceful, saved). Console clean (only the 2 pre-existing 404s).
  - **Design notes**: the penalty is fixed at world creation (not changeable
    later — revisit if users ask). Drops are the player's lost property, so
    they persist with the save (unlike mobs, which are transient). A partially
    placed stack keeps its remainder in the drop — same `addDesc` code path as
    the full-inventory case, just with `0 < taken < count`.
- **M4 — goals / milestones** — **COMPLETE (M4a `2aa5851` + M4b `a44fba1` +
  M4c `15e5ca6` + M4d `a6cb5a5`, all pushed)**.
  Multiple parallel tracks (dimensions); goals are **optional flavor** — they
  never gate anything; the **last track is the final boss** (beating it = the
  win, completed in M5). User decisions (Dec 31): **(1)** milestones give
  **progress + a toast popup only** — NO item/title/badge rewards; **(2)** a
  **`G` key** opens a browsable goals panel; **(3)** progress persists
  **per-world** (a new world starts with zero progress).
  - **Tracks & milestones** (progress tracked automatically from existing game
    events; exact milestone list is tunable data):
    - ⚔️ **Combat** (`mob_kill` events) — first kill · slay Blops · slay Krags
      (5, 25) · …
    - ⛏️ **Mining & progression** (`ore_mined` / `item_crafted`) — first ore ·
      first iron · first gold · craft an iron pickaxe · …
    - 🏗️ **Building** (`block_placed`) — place 1 / 100 / 1,000 / 10,000 blocks.
    - 🧭 **Exploration** (`biome_discovered`) — discover forest / desert.
      **Depth/cave milestones DEFERRED** — user: "the world depth isn't good
      yet"; world-depth improvement is its own future task (see backlog).
    - 👹 **Final boss** *(last track)* — stub in M4 (shows locked/teaser),
      completed in M5 (summon via Krag drops → defeat = victory).
  - **Piece breakdown (small, testable):** **M4a** data layer — `src/goals.js`
    (track defs + milestone catalog + `GoalTracker` with `record(event, data)`,
    `serialize`/`deserialize`) + optional `goals` pack in save v3 (per-world,
    same additive pattern as `chests`/`drops`) + `__game.goals` hook.
    **DONE + pushed (`2aa5851`)**: 5 tracks, 23 milestones, `onComplete` hook
    for toasts. **M4b** event wiring — hook `record()` into mob-death /
    ore-mine / craft / block-place / biome-discover in main.js. **DONE +
    pushed (`a44fba1`)**, all six event types browser-verified: `mob_kill`
    (weapon-tagged via `heldWeaponName()`), `ore_mined` (coal/iron/gold at
    break completion), `item_crafted` (recipe output desc), `block_placed`
    (`{id, y}`), `biome_discovered` (2 s throttle, fires on change — spawn
    biome auto-detected), `night_survived` (daylight latch < 0.25 / > 0.75,
    reset on death). **M4c** UI — `G`-key goals panel + completion toast
    popups. **DONE + pushed (`15e5ca6`)**: browsable panel (5 tracks, 23
    milestone rows, live progress bars, ✓/🔒 states, per-track counts +
    overall summary), opens/closes via G / Esc / E / button (paused-overlay
    model like the inventory), prominent queued completion toasts (track
    icon + title + desc + track-colored border, `goals.onComplete` hook).
    **M4d** final-boss track stub. **DONE + pushed (`a6cb5a5`)**: `teaser`
    flag on the boss track → "🔒 Future update" banner on its header.
    **M4 is COMPLETE — next is M5.**
- **M5 — final boss = win condition** — **IN PROGRESS (Phase 3)**. M4's
  final-boss track (👹; teaser removed in M5b) is completed here: beating
  the boss = winning the game. **Design FULLY RESOLVED by the user (Dec 31):**
  - **Boss**: giant multi-phase construct, ORIGINAL procedural voxel design
    (no bloxd assets). 2–3 phases: melee swipes + knockback → at low HP spawns
    minor Krags + fires projectiles → enrage. Health bar on screen.
  - **Win behavior**: victory screen showing run stats (days survived, kills,
    blocks placed) → world stays playable as post-victory sandbox, AND the
    boss can be re-summoned for loot/challenge after the first win; victory
    screen only on the FIRST kill.
  - **Location/summon**: discoverable site in the CURRENT world (ruined
    portal/altar found by exploring) — NO Krag-drop crafting requirement.
    Interact (RMB) with it to start the fight; re-summon = return + re-trigger.
    (The broader multi-dimension unlock vision is DEFERRED — the M5 boss site
    can later become "the entrance to a dimension" so no work is wasted.)
  - **Piece breakdown**: **M5a** Ruined Gate site generation (DONE — below);
    **M5b** summon interaction (RMB on rune → boss rises, `boss_summoned`,
    teaser flags removed) (DONE — below); **M5c** boss combat, split per user
    into **M5c1** phase-1 melee + on-screen health bar (DONE — below) and
    **M5c2** phase 2 (projectiles + minor Krags at 60% HP) + phase 3 enrage
    (at 25% HP); **M5d** defeat → victory screen + run stats +
    `boss_defeated`/`boss_slayer` + per-world completed flag + re-summon loot;
    **M5e** polish (summon sequence, death effects).
  - **M5a DONE + browser-verified**: `RUNE_STONE` block (id 19, unbreakable,
    light 8, procedural violet-rune texture, tile 21 — NOT placeable);
    `gateSite(seed)` in world.js — deterministic site 88–152 blocks from
    spawn (fixed angle from seed, spiral outward until dry non-desert land,
    chunk-snapped offset 3..12 so the 7×7 footprint fits one chunk);
    `stampGate` in `decorateChunk` — 7×7 stone platform, 4 corner pillars
    (heights 4/2/3/2 = two tall + two broken, "ruined"), rune caps on the two
    tall pillars, central rune altar; generation-only (record=false, not mods,
    no WORLD_GEN bump). New exploration milestone `gate_found` ("The Ruined
    Gate", event `site_discovered`) fired by a 2 s-throttled proximity check
    (< 30 blocks) in main.js. Verified: structure blocks correct, light
    emission works, milestone + track-colored toast fire, panel shows 24
    milestones with ✓ state, zero console errors. NOTE: the pagehide autosave
    (`doSave(false)` on `pagehide`) overwrites manual localStorage edits —
    test goal state via the in-memory tracker (`__game.goals.done.delete`).
   - **M5b DONE + browser-verified (Dec 31)**: summon interaction.
     `src/boss.js` — the **Gate Warden**: giant floating obsidian construct
     (no legs — hovers). Procedural pixel-art obsidian plating (angular facets
     + violet rune-veins) via 16×16 canvas textures; core/torso with a glowing
     violet rune heart, floating crown-head with pulsing violet eyes + 3 orbit
     shards, two massive detached arm-pivots (clawed fists), a rotating halo
     ring of 8 rune-blocks, 3 drifting lower fragments. ~2.2w × 4.2h AABB.
     `BOSS_HP = 120` (tentative; ~13 DPS with iron sword). Summon flow:
     boss spawns **sunken** at `baseY - 7` (`state='sunken'`), `summon()` →
     `state='rising'` (easeOutCubic rise over `RISE_DURATION = 2.6s`) →
     `state='idle'` (hover bob + orbit/pulse idle animation). `hurt()` = tiny
     knockback + red emissive flash; `remove=true` on death. MobManager:
     `spawnBoss()` (guards against a second boss), boss **exempt from
     DESPAWN_RADIUS** removal (`kind === 'boss'` guard). `audio.js`:
     `bossSummon()` (rising sawtooth drone + swelling rumble + ignition ping).
     main.js: `summonBoss()` — RMB on RUNE_STONE (in the RMB handler, after
     the chest check) → summon at `gateSite` + violet particle burst +
     `goals.record('boss_summoned', {})` + toast "The Ruined Gate trembles…";
     re-summon while a boss is active is a silent no-op. goals.js: teaser flags
     REMOVED from the boss track + milestones; descriptions updated ("Summon
     the Gate Warden at the Ruined Gate." / "Defeat the Gate Warden and win
     the game."). `__game` test hooks: `boss` getter + `summonBoss()`.
     Verified: real RMB path (aim camera at altar → dispatch mousedown button
     2) summons the boss; rise completes and settles at the altar; full visual
     structure (35 meshes); milestone `boss_summon` completes + "The
     Summoning" toast fires; re-summon guard prevents duplicates; zero console
     errors. NOTE: the boss is transient (NOT saved) — defeat/persistence is
     M5d. Combat AI (phases, attacks, health bar) is M5c.
   - **M5c1 DONE + browser-verified (Dec 31)**: phase-1 melee combat + health
     bar. Tuning per user ("Make it harder"): `BOSS_HP = 180`, swipe = 8 dmg
     (4 hearts) + strong knockback (strength 7.5, lift 4.2). `src/boss.js`
     combat AI: `anchor` = summon spot; aggro < 26, disengage > 46, leash 34
     from anchor; chase speed 3.6 (player 5.2 — kiteable but pressured);
     hover altitude tracks `terrainHeight(x,z,seed) + 1.8` (smooth lerp) so it
     floats over terrain while chasing; smooth yaw facing (`atan2(-dx,-dz)`);
     swipe state machine windup 0.45s → strike 0.22s → recover 0.5s, `SWIPE_CD
     = 2.0`, `SWIPE_RANGE = 4.4`; the hit only lands if the player is still
     within range+0.8 AND in front (facing dot > 0.1) — dodgeable by stepping
     out or circling behind. Arm animation follows the state machine (pull
     back → slam → ease back). `mobs.js`: `spawnBoss` wires `boss.onStrike` →
     `MobManager.onBossMelee` + `boss.audio`. `audio.js`: `bossSwipe()`
     (windup swell + descending whoosh + low growl) + `bossImpact()` (heavy
     thud). main.js: `onBossMelee` handler (damage + knockback + impact sound,
     no i-frames — the swipe CD paces it); `updateBossBar()` called every frame
     in `animate()` — shows `#boss-bar` while a boss is alive within 80 blocks,
     fill width = hp/maxHp %; death reason "The Gate Warden crushed you."
     index.html/styles.css: `#boss-bar` (top-center, violet #a05ad0 accent,
     340px track) inside `#hud`, hidden with `body:not(.playing)`. Verified:
     summon → rise → aggro at 10.6 blocks → chase closes to ~3-4 → windup →
     strike lands 8 dmg (source 'boss', onDamage hook fires) → knockback shoves
     player (~0.5 block) → recover → repeat at ~3.2s cadence; running 60+
     blocks away → disengage (combat=false) + drifts home at 2.88 b/s toward
     anchor; health bar shows "The Gate Warden" + tracks HP; zero console
     errors. NOTE: player died in the first live test (2 swipes ≈ lethal at
     close range) — the fight is genuinely dangerous, as tuned.

**Open decision points — RESOLVED (Dec 30):**
- Creative mode: user chose the **unified 9-slot hotbar** (same as survival;
  E-menu palette click-to-equip into the selected slot). NOT the palette +
  tool-row alternative.
- Q key: user chose **remove Q entirely** (tool/item selection = number keys
  1-9 / wheel / clicking hotbar slots).
- Stack-split interaction: right-click = split half — **DONE in K2**.
- Overflow (inventory full while mining): item is lost with a toast
  (`addDesc` returns how many placed) — implemented in K1.

**Key touchpoints (post-L2, Dec 30):** `src/inventory.js` (model: `slots`
array of 36 = 9 hotbar + 27 main + `armor` (4); slot = `null` or
`{desc, count}`; `addDesc`, `maxStack` (armor→1), `swapSlots`,
`armorPointsTotal`, `HOTBAR_SLOTS`, `migrateFromV2`); `src/chests.js`
(`ChestStore`, `resolveChestStores`, `makeChestView`, `chestKey`,
`CHEST_SLOTS=27`); `src/save.js` (SAVE_VERSION 3, fields `slots` + `armor`
+ optional `chests` packs, `selectedIndex`; `selTool` GONE); `src/main.js`
(hotbar renders slots 0–8, `activeTool`/`miningSpeed`/`selectedBlockId`
read the selected slot's desc, `selectSlot`, `renderInventory`, armor
handlers `onArmorMouseDown/Up/ContextMenu` + `makeArmorSlotEl` +
`updateArmorReduction` + `renderArmorBadge`, container-generic slot
mechanics `playerContainer`/`makeSlotEl(container, i, isSelected)`/
`pickupFromSlot`/`placeHeldIntoSlot`/`placeOneHeldIntoSlot`/
`afterSlotChange`, chest screen `renderChestUI`/`openChest`/`closeChest`
+ `chestOpen`/`chestView`/`chestDouble`, `__game` hooks incl.
`selectedIndex` + `heldStack` + `chestOpen`/`openChest`/`closeChest`);
`src/items.js` (`itemIconSVG`, `armorIconSVG`, `ARMOR_SLOT_TYPES`,
`ARMOR_SLOT_NAMES`, `isArmorKey`, TOOL_KEYS, 12 armor items);
`src/recipes.js` (output descriptors, 27 recipes incl. 12 armor + chest);
`src/health.js` (`armorReduction` derived state applied in `damage()`);
`index.html`/`styles.css` (`#hotbar`, `#inv-grid`, `#inv-armor`, `#armor-row`,
`#chest-menu` + `.chest-panel`, `.slot`, `.slot svg`, `.armor-icon` —
`#tool-belt` and `.tool-slot` REMOVED).

**~~QUEUED TASK: server.js security hardening~~ — DONE (Dec 30, commit
`f1f2b18`).** Allowlist + security headers implemented in server.js; verified
locally: `/server.js` → 404, `/world-data.json` → 404, headers present on `/`,
game loads fine (importmap resolves). CSP uses `'unsafe-inline'` in script-src
(option 1 from section 4.3) to allow the inline importmap. Section 4.3 below
is kept for reference but the task is COMPLETE.

### 4.1 Open question for the user (carried over)
- Custom-seed worlds are singleplayer-only for now (multiplayer always uses
  seed 1337). If they want MP on custom seeds, the server must key
  `world-data.json` edits by seed. ASK before building this.

### 4.2 Possible follow-ups noticed while building B + D
- The world list is title-screen only. A "switch world" entry in the pause
  menu would need the same save→setActive→reload flow (doable, small).
- `activeWorld` is a captured const; anything that mutates the registry and
  then reads `activeWorld` must remember it can be stale (the doSave guard
  in Piece B handles the delete case). A getter re-reading the registry
  would be a cleaner long-term fix if more registry mutation is added.

### 4.3 PENDING TASK: server.js security hardening (user proposal, Dec 29)

The user supplied a concrete two-part hardening proposal for `server.js`
(static file serving + WebSocket on port 8080). It is NOT implemented yet —
implement it after J2 ships (or when the user asks). **⚠️ The proposal's CSP
as written BREAKS the game — see the verified findings below before
implementing.**

#### Part 1 — Restrict publicly served paths (allowlist)

Add an allowlist and 404 everything outside it (before `fs.readFile`):

```js
// Toegestane bestanden (exact)
const ALLOWED_FILES = new Set([
  '/',            // index.html
  '/index.html',
  '/styles.css',
  '/package.json',
  '/package-lock.json',
  '/README.md',
]);

// Toegestane mappen (prefix)
const ALLOWED_DIRS = ['/src/', '/vendor/three/'];

const isAllowedPath = (p) => {
  if (ALLOWED_FILES.has(p)) return true;
  return ALLOWED_DIRS.some((d) => p.startsWith(d));
};
```

In the request-handler, vóór `fs.readFile`:

```js
if (!isAllowedPath(urlPath)) {
  res.writeHead(404); res.end('Not found'); return;
}
```

Zo worden `/server.js` en `/world-data.json` automatisch 404 (net als
`/robots.txt`, `/.env` etc.).

**Verified against the actual repo (Dec 29):** all six ALLOWED_FILES exist at
root; `index.html` only references `styles.css`, `src/main.js` (covered by
`/src/`) and a `data:`-URI favicon — the allowlist is complete. OPTIONAL
tightening: `/package.json`, `/package-lock.json` and `/README.md` are NOT
needed by the game; dropping them from the allowlist avoids leaking
dependency/version info. Ask the user before removing them.

#### Part 2 — Security headers on ALL responses

```js
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  // CSP: alleen zelf, WebSocket op hetzelfde origin toegestaan
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' ws:; object-src 'none'",
};
```

And merge into every 200 response:

```js
res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', ...SECURITY_HEADERS });
```

#### ⚠️ VERIFIED FINDING: the proposal's CSP breaks the game

Empirically tested in the in-app browser (Dec 29) with two throwaway pages
served by the real server (meta-CSP, identical enforcement to headers; files
deleted after the test):

- **Strict CSP as proposed** (`script-src 'self'`, no `'unsafe-inline'`):
  the inline `<script type="importmap">` in `index.html` (lines 9–15 — it maps
  `three` → `./vendor/three/three.module.js`) is BLOCKED by CSP ("Executing
  inline script violates the following Content Security Policy directive
  'script-src 'self'... The action has been blocked."). Result: `three` cannot
  be resolved, **the game does not load at all**.
- **With `'unsafe-inline'` added to script-src**: works — importmap honored,
  `three r160` loads.

So the proposal's note ("vandaar 'unsafe-inline' voor style/script") is only
half-applied in its own CSP string: `'unsafe-inline'` is present for
`style-src` but MISSING from `script-src`. Fix options (decide with the user):

1. **Add `'unsafe-inline'` to script-src** (simplest; matches the proposal's
   stated intent). Slightly weaker CSP, but the game has no user-generated
   HTML injection surface (chat renders via textContent), so risk is low.
2. **Remove the importmap entirely**: change every `from 'three'` import to a
   relative path (`./vendor/three/three.module.js` / `../vendor/three/...`).
   Then `script-src 'self'` works with zero inline scripts — strongest CSP,
   but touches every module that imports three (main.js, world.js, sky.js,
   etc.). Importmaps CANNOT be moved to an external file (no `src` support).
3. **Hash the importmap script** (`'sha256-...'`): works but brittle — the
   hash changes whenever index.html changes. Not recommended for this project.

#### Other verification notes for implementation

- `style-src 'self' 'unsafe-inline'` is correct as proposed: index.html has
  5 inline `style="..."` attributes (covered); the 21 `.style.` assignments
  in main.js are CSSOM and NOT subject to CSP.
- `img-src 'self' data:` covers the `data:`-URI favicon. ✓
- `connect-src 'self' ws:` — on the LIVE site (https) multiplayer uses
  `wss://` to the same host; modern browsers treat `connect-src 'self'` as
  covering same-host wss, but TEST multiplayer on the live site after
  deploying. If it fails, add `wss:` explicitly (looser) or rely on 'self'
  only.
- `X-Frame-Options: DENY` — verify the in-app browser still renders the game
  (it uses a webview, likely fine, but the whole verification workflow
  depends on it).
- OPTIONAL follow-up (not in the proposal): the WebSocket server has no
  Origin check — any website the user visits could open a WS connection to
  the server (CSWSH) and join/edit the shared world. A small Origin-header
  allowlist in `wss.on('connection')` would close this. ASK before adding.

#### Resume checklist (when implementing)

1. Decide the script-src fix with the user (option 1 recommended for now).
2. Apply allowlist + security headers to `server.js` (keep the existing
   path-traversal guard — allowlist is ADDITIONAL, not a replacement).
3. Restart the local server (server.js changed — see section 2 for the
   restart pattern).
4. Verify: game loads (importmap resolves, three r160), `/server.js` → 404,
   `/world-data.json` → 404, `/../server.js` → 403/404, headers present on
   `/` (check via fetch in evaluate: `resp.headers.get('x-frame-options')`).
5. Verify multiplayer still connects locally (ws same-port) and, after push,
   on the live site.
6. Commit + push (auto-redeploy).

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
- Hosting: Render service deployed from GitHub (auto-deploy on push to main).
  **Public URL: `https://bloxd-remake-1.onrender.com`** (Render appended "-1"
  because `bloxd-remake` was taken; verified serving the latest build).
  Free tier: spins down after ~15 min idle (next visit waits ~30–60 s);
  `world-data.json` is ephemeral there (player saves live in the browser).
- Git: commit after each verified piece so there's always a restore point.
- Lake location (seed 1337): water around x −64..−60, z −96..−108, y 21..22
  (NOT z −64..−33 as older notes said).
- **Shadow A/B testing (J2):** toggling `renderer.shadowMap.enabled` at runtime
  does NOT recompile material shaders — you MUST set `material.needsUpdate =
  true` on every material and re-render before the change takes effect, or both
  samples use the same program and show "no difference". ALSO: test shadows at
  a LOW sun angle (`skySystem.setTime(0.32)`); at noon the sun is near-overhead
  and shadows hide directly under objects, so a top-down view shows nothing.
- **CONTINUATION.md editing:** the file uses em-dashes (—) and some list lines
  have irregular leading spaces (2 vs 3 vs 5). The edit tool needs EXACT
  whitespace — when a match fails, dump the line with
  `Get-Content -Encoding UTF8` and check `lead=` (leading-space count) before
  retrying. Do NOT read it with default encoding (mojibake on the dashes).

---

## 7. Feature backlog (offered, not chosen)

- Hostile night mobs — **M1 DONE (The Krag, commit `a989c59`)**: night-surface
  + unlit-cave spawns, aggro hysteresis, melee 3 dmg + knockback + i-frames,
  drops Krag Hide/Claw, creative = peaceful. Full breakdown in section 4.
- **M2 weapons/damage table — DONE (commit `38f5f81`)**: TOOL_DAMAGE table
  (sword/axe 4/5/6, pickaxe 3/4/5, shovel 2/3/4, bare hands 1), 3 craftable
  swords, 0.45 s attack cooldown. Full breakdown in section 4.
- **M3 death-penalty world settings — DONE (commit `4c9f39d`)**: No Mercy /
  Peaceful world-creation settings + dropped-item system (`src/drops.js`,
  save v3 `drops` pack, scatter-on-death, pickup, 300 s despawn). Full
  breakdown in section 4.
  Remaining M-track: **M5 final boss** (in progress — design resolved Dec 31,
  M5a Ruined Gate site + M5b summon interaction + M5c1 phase-1 melee combat +
  health bar DONE; next M5c2 phase 2/3, then M5d victory + M5e polish).
- ~~**M4 goals/milestones**~~ — **COMPLETE (M4a `2aa5851` + M4b `a44fba1` +
  M4c `15e5ca6` + M4d `a6cb5a5`)**: multiple tracks (combat / mining /
  building / exploration / final-boss-last), optional flavor, progress + toast
  popup only (no rewards), `G`-key panel, per-world persistence. All six event
  types wired + browser-verified; panel + queued toasts + boss teaser shipped.
  Full breakdown in section 4.
- **FUTURE (user request Dec 31, deferred):**
  - **Downloadable/desktop version** that connects to the server, Minecraft-
    style ("lets first do the game goals" — do AFTER the M-track).
  - **World-depth improvement** — user: "the world depth isn't good yet."
    Caves/ore-depth/exploration content needs work before depth-based goals
    (deferred out of M4's Exploration track) make sense.
- ~~Chests & storage~~ - DONE (L-track: L1 `9415cb7` block + data layer,
  L2 `3fa7245` storage UI; single + double chests, save v3 `chests` pack)
- ~~Tool tiers / mining progression~~ — DONE (Piece G)
- ~~Mob makeover~~ — DONE (Piece H: face fix, fur, ears/tail, blink/look-at)
- ~~Auto step-up + streak mining~~ — DONE (Piece I, user request Dec 29)
- **Realistic-lighting track** (user chose the heavier shader direction Dec 29;
  game was "not meant to look like bloxd" — do NOT preserve the flat look):
  - ~~J1: ACES tone mapping + smooth per-corner lighting~~ — DONE (Piece J1,
    commit `a0e088d`)
  - ~~J2: sun shadow maps (player-following) + flickering torch point lights
    (capped 4)~~ — DONE (Piece J2, commit `8a433c5`, verified Dec 30: flicker
    9.8% variation, night brightness 1.275 vs day 0.27, cleanup clean, 60 fps).
    (Texel-snapping was deferred — normalBias used instead; revisit if shadow
    crawl.)
  - ~~J3: bloom (vendor Three.js post-processing addons locally; torches/lights
    glow at night)~~ — DONE (Piece J3, commit `fda3d09`, verified Dec 30: 60
    fps with bloom, zero errors, EffectComposer + UnrealBloomPass vendored
    locally).
  - ~~J4: shader flourishes (water fresnel/depth tint, wind sway on leaves)~~
    — DONE (Piece J4, commit `a66d4fc`, verified Dec 30: depth-tint pixel
    ratios match the shader formula within 1–2% on a controlled 4-column
    pool test (depths 1–4, top-down RT capture with opacity isolated);
    wind sway diff 40,668/64,000 px with sameDiff 0; compiled shader source
    inspected via gl.getShaderSource; 60 fps, console clean).
  - PBR materials SKIPPED (style clash)
- **~~server.js security hardening~~** (user proposal Dec 29) — DONE (commit
  `f1f2b18`, verified Dec 30: allowlist blocks /server.js + /world-data.json,
  security headers present, game loads fine). Section 4.3 kept for reference.
- **K-track: real slot-based inventory + tools as real hotbar items + armor**
  (user decisions Dec 30) — K1–K4 ALL DONE, full breakdown in section 4:
  - ~~K1: slot-based data model (`inventory.js` + `save.js` v3 + migration)~~
    — DONE (commit `421182c`)
  - ~~K2: slot UI (4 armor slots + 27-grid + hotbar, drag & drop,
    right-click split, cursor ghost)~~ — DONE (commit `f02022d`)
  - ~~K3: tools become real hotbar items; tool belt REMOVED (user request:
    "pickaxes and such are a real item in your hotbar like in games like
    bloxd and minecraft instead of clickable things like now")~~ — DONE
    (commit `efa9589`)
  - ~~K4: armor system (12 items, recipes, typed equip slots, damage
    reduction, HUD badge)~~ — DONE (commit `f2aefb2`)
- More recipes (stone bricks, etc.)
- ~~Slot-grid inventory UI~~ — DONE (Piece E)
- ~~Video settings (render distance)~~ — DONE (Piece D)
- ~~Hosting prep~~ — DONE (repo on GitHub + Render live; auto-deploy on push)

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
                    streaming hooks + mesh budget (Piece C), streak mining
                    (beginBreaking/streakPending, Piece I)
src/world.js        chunked terrain gen + mesher + PER-CHUNK lighting + streaming
                    (ensureChunk/decorateChunk/updateStreaming) — Piece C core
src/blocks.js       block registry (ids above)
src/player.js       FPS controls, collision, safe spawning, auto step-up
                    (1-block steps climb while grounded) — Piece I
src/sky.js          day/night, sun/moon, stars, clouds
src/textures.js     procedural pixel-art atlas + crack atlas
src/playerskin.js   rigged blocky player characters
src/network.js      WebSocket client (offline-tolerant, opt-in connect)
src/audio.js        AudioEngine — all sounds procedural (gun sounds dormant)
src/effects.js      break cracks + particles
src/settings.js     persisted settings (sensitivity, FOV, volume)
src/worlds.js       world registry (multi-world, seeds, modes, migration)
src/save.js         save serialization (per-world keys; slots + armor +
                    optional chests + drops packs, v3)
src/inventory.js    Inventory (slots: 36 = 9 hotbar + 27 main, armor: 4;
                     slot = null or {desc, count}) + isCollectible — K1
src/chests.js       chest storage (ChestStore 27 slots per chest keyed
                     "x,y,z"; resolveChestStores double-chest pairing;
                     makeChestView live container) — L1
src/items.js        item registry (materials + 9 tools + 12 armor, tiers, SVG icons,
                    block→tool-category + min-tier maps) — Piece G / K4 armor
src/recipes.js      27 shaped crafting recipes + offset-tolerant matchRecipe — G (+armor K4, +chest L1)
src/health.js       Health (hp, breath, regen, fall/drown damage, invulnerable flag)
src/mobs.js         MobManager — passive Blop + hostile Krag (spawning,
                     aggro hysteresis, melee callbacks, drops) — Piece H / M1
src/krags.js        The Krag — hostile night mob (hunched biped rig, jagged
                     coat, glowing eyes, hunt AI, melee) — M1
src/drops.js        dropped items (No Mercy death penalty) — scatter physics
                     (chunk-gated), pickup, 300 s despawn, save persistence — M3
src/physics.js      falling sand + flowing water (+ registerChunkWater/forgetChunk)
src/guns.js         ⚠ SHELVED/DORMANT — rifle system, not imported
vendor/three/       Three.js r160 (local, no CDN)
```
