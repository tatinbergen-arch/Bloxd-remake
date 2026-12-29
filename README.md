# Bloxd-Remake

An original bloxd-style voxel sandbox that runs in the browser — a learning
project. Blocky terrain, first-person controls, block breaking/placing, a
day/night cycle, animated water, lighting, health, mobs, inventory &
crafting, and opt-in real-time multiplayer. The title screen shows a slowly
orbiting diorama of a randomly generated world. No build step: plain ES
modules + Three.js (vendored locally, no CDN).

> **Picking this project back up?** Read `CONTINUATION.md` first - it has the
> full state, constraints, and the exact next task. Current state: Piece J2
> (sun shadow maps + flickering torch lights) is coded and partially verified,
> committed as `8a433c5`, pushed and live - but mid-verification. Resume with
> the "REMAINING before J2 can ship" checklist in entry 22 of
> `CONTINUATION.md`.

## Run it locally

```
npm install        # one time (installs the ws dependency)
npm start          # serves http://localhost:8080 (game + multiplayer)
```

Or directly: `node server.js`. The server does one job: serve the static
files **and** the multiplayer WebSocket on the same port.

Set a different port with `PORT=3000 node server.js`.

## How it works (short version)

- **Multiplayer is opt-in**: "Play" on the title screen is singleplayer
  (offline); the "Multiplayer" button connects to the server and joins the
  shared world. The game never connects automatically.
- **Terrain is deterministic** (seed 1337): every client generates the same
  world on its own, so the server never sends terrain data.
- **The server is the source of truth** for block edits: it keeps an
  authoritative diff (`mods`), relays edits/movement/chat between players,
  and persists edits to `world-data.json` (debounced, survives restarts).
- **Players** get rigged blocky characters with name tags, walk animation,
  and chat. Names are typed on the title screen, persisted in localStorage,
  and sanitized server-side (max 16 chars).
- **Offline-tolerant**: if the server is unreachable the game still runs
  single-player; all network sends become no-ops.

## Deploying as a website

### Render (recommended — config is already in the repo)

`render.yaml` in this repo is a Render blueprint: a Node web service running
`server.js` (game + multiplayer WebSocket on one port). Steps:

1. Push this repo to GitHub (any name; private or public both work).
2. On [render.com](https://render.com): **New → Blueprint** → connect the
   repo. Render reads `render.yaml` and deploys automatically.
3. You get a public URL like `https://bloxd-remake.onrender.com`.
4. Every `git push` to the default branch redeploys automatically.

Free-tier notes: the service spins down after ~15 minutes without visitors
(the next visit waits ~30–60 s to wake it), and `world-data.json` (server-side
multiplayer edit history) does not survive restarts — player saves live in
each player's browser, so nothing important is lost.

### Anything else

The app is a single Node process — anything that runs Node works:

1. Upload the project folder (everything except `node_modules`).
2. `npm install` on the host (or commit `node_modules` — it's just `ws`).
3. Start it with `npm start`. The server reads `PORT` from the environment,
   which is what hosts (Render, Railway, Fly.io, a VPS with Caddy, …) expect.
4. Point your domain at it. The client connects its WebSocket to
   `location.host` automatically — no configuration needed, HTTPS/WSS works
   out of the box behind any proxy that forwards WebSockets.

Notes:

- `world-data.json` (player edits) is written next to `server.js`. On hosts
  with an ephemeral filesystem it won't survive restarts/deploys — attach a
  persistent disk or volume if you care about world persistence.
- Three.js is vendored at `vendor/three/three.module.js` (r160), so the game
  has zero external runtime dependencies.

## Controls

- **WASD** move, **Space** jump, mouse look
- **Hold left click** break (progress + crack animation), **right click** place
- **1–9 / 0** pick hotbar slot, **mouse wheel** cycles slots
- **E** inventory & crafting, **T** chat (Enter sends, Esc closes)
- **Ctrl+S** save, **Esc** pause / resume (also closes panels)

The corner readout (FPS, position, online status) is always visible.

## Project layout

```
index.html          page shell, HUD, menus, importmap
styles.css          menu + HUD styling
server.js           static server + multiplayer WebSocket + persistence
CONTINUATION.md     full project state + next-task handoff (read this)
src/main.js         game loop, state machine, menus, multiplayer wiring
src/world.js        chunked terrain generation + mesher (AO, UVs, baked light)
src/blocks.js       block registry
src/player.js       FPS controls, collision, safe spawning
src/sky.js          day/night cycle, sun/moon, stars, clouds
src/textures.js     procedural pixel-art atlas + crack overlay atlas
src/playerskin.js   rigged blocky player characters
src/network.js      WebSocket client (offline-tolerant, opt-in)
src/audio.js        procedural audio engine (all sounds synthesized)
src/effects.js      break cracks + particles
src/settings.js     persisted settings (sensitivity, FOV, volume)
src/save.js         save serialization
src/inventory.js    inventory counts + crafting recipes
src/health.js       health, breath, fall/drown damage, regen
src/mobs.js         passive "Blop" mobs (day-only spawning)
src/physics.js      falling sand + flowing water
src/raycast.js      DDA voxel raycast
src/menudiorama.js  title-screen random-world orbiting diorama
src/guns.js         SHELVED/DORMANT — rifle system, not imported
vendor/three/       Three.js r160 (local, no CDN)
```