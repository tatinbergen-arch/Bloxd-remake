// ---------------------------------------------------------------------------
// Multiplayer server: serves the game (static files) AND the WebSocket on
// the same port (default 8080). Run with:  npm start   (or: node server.js)
//
// The world is deterministic (WORLD_SEED): every client generates identical
// terrain on its own, so the server never sends terrain. It only tracks:
//   - the roster of connected players
//   - the authoritative list of player block edits ("mods" diff)
//   - relaying movement + block edits between players
// ---------------------------------------------------------------------------
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT ? Number(process.env.PORT) : 8080;
const WORLD_SEED = 1337; // must match the seed used by the client

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

// Security: restrict publicly served paths (allowlist).
const ALLOWED_FILES = new Set([
  '/',            // index.html
  '/index.html',
  '/styles.css',
  '/package.json',
  '/package-lock.json',
  '/README.md',
]);

const ALLOWED_DIRS = ['/src/', '/vendor/three/'];

const isAllowedPath = (p) => {
  if (ALLOWED_FILES.has(p)) return true;
  return ALLOWED_DIRS.some((d) => p.startsWith(d));
};

// Security headers applied to all responses.
const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  // CSP: allow self + inline for importmap (game has no HTML injection surface).
  'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' ws: wss:; object-src 'none'",
};

// --- Static file serving (replaces serve.ps1) ------------------------------
const server = http.createServer((req, res) => {
  let urlPath;
  try {
    urlPath = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  } catch {
    res.writeHead(400); res.end('Bad request'); return;
  }
  const filePath = path.normalize(path.join(ROOT, urlPath === '/' ? 'index.html' : urlPath));
  // Path-traversal guard: must stay inside the project folder.
  if (filePath !== ROOT && !filePath.startsWith(ROOT + path.sep)) {
    res.writeHead(403); res.end('Forbidden'); return;
  }
  // Security: allowlist check — 404 anything not explicitly allowed.
  if (!isAllowedPath(urlPath)) {
    res.writeHead(404); res.end('Not found'); return;
  }
  fs.readFile(filePath, (err, data) => {
    if (err) { res.writeHead(404); res.end('Not found'); return; }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', ...SECURITY_HEADERS });
    res.end(data);
  });
});

// --- Multiplayer ------------------------------------------------------------
const wss = new WebSocketServer({ server });

const players = new Map(); // id -> { ws, hue, name }
let nextId = 1;
const mods = new Map();    // "x,y,z" -> block id (authoritative world diff)

// --- World persistence: edits survive server restarts -----------------------
const DATA_FILE = path.join(ROOT, 'world-data.json');
const WORLD_GEN = 2; // must match the client's generator version

if (fs.existsSync(DATA_FILE)) {
  try {
    const saved = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    if (saved && saved.seed === WORLD_SEED && saved.gen === WORLD_GEN && Array.isArray(saved.mods)) {
      for (const [k, id] of saved.mods) mods.set(k, id);
      console.log(`loaded ${mods.size} saved block edits from world-data.json`);
    } else if (saved) {
      console.log('world-data.json is from an older world generation — starting fresh');
    }
  } catch (err) {
    console.warn('Could not load world-data.json:', err.message);
  }
}

// Debounced write: edits arrive in bursts; flush at most every 2 s.
let saveTimer = null;
function saveWorld() {
  try {
    fs.writeFileSync(DATA_FILE, JSON.stringify({
      seed: WORLD_SEED,
      gen: WORLD_GEN,
      savedAt: Date.now(),
      mods: [...mods.entries()],
    }));
  } catch (err) {
    console.warn('Could not save world:', err.message);
  }
}
function scheduleSave() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => { saveTimer = null; saveWorld(); }, 2000);
}
process.on('SIGINT', () => { saveWorld(); process.exit(0); });
process.on('SIGTERM', () => { saveWorld(); process.exit(0); });

// Golden-angle hue spread: every id gets a visually distinct color.
const colorForId = (id) => (id * 137.508) % 360;

function broadcast(obj, exceptId = null) {
  const msg = JSON.stringify(obj);
  for (const [id, p] of players) {
    if (id !== exceptId && p.ws.readyState === 1) p.ws.send(msg);
  }
}

const roster = () => [...players.entries()].map(([id, p]) => ({ id, hue: p.hue, name: p.name }));

// Sanitize a player-chosen name: trim, cap length, drop control characters.
function cleanName(raw) {
  return String(raw || '')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim()
    .slice(0, 16);
}

wss.on('connection', (ws) => {
  const id = nextId++;
  const hue = colorForId(id);
  players.set(id, { ws, hue, name: null });

  // Tell the newcomer who they are, what the world seed is, and the current
  // state they need to catch up: everyone online + all block edits so far.
  ws.send(JSON.stringify({
    t: 'welcome',
    id,
    seed: WORLD_SEED,
    mods: [...mods.entries()],
    roster: roster(),
  }));
  broadcast({ t: 'join', id, hue }, id);
  console.log(`player ${id} joined (${players.size} online)`);

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }

    if (msg.t === 'name') {
      // Client tells us its chosen name; relay it so others can label them.
      const name = cleanName(msg.name);
      players.get(id).name = name || null;
      broadcast({ t: 'named', id, name: name || `Player ${id}` }, id);
    } else if (msg.t === 'move') {
      // Relay movement to everyone else (server does not simulate).
      if ([msg.x, msg.y, msg.z, msg.yaw, msg.pitch].every(Number.isFinite)) {
        broadcast({ t: 'move', id, x: msg.x, y: msg.y, z: msg.z, yaw: msg.yaw, pitch: msg.pitch }, id);
      }
    } else if (msg.t === 'edit') {
      const { x, y, z, id: blockId } = msg;
      if (![x, y, z, blockId].every(Number.isFinite)) return;
      mods.set(`${x},${y},${z}`, blockId); // server is the source of truth
      scheduleSave();
      broadcast({ t: 'edit', x, y, z, id: blockId }, id);
    } else if (msg.t === 'chat') {
      const text = String(msg.text || '').trim().slice(0, 200);
      const name = players.get(id).name || `Player ${id}`;
      if (text) broadcast({ t: 'chat', id, name, text }); // relay to everyone, sender included
    }
  });

  ws.on('close', () => {
    players.delete(id);
    broadcast({ t: 'leave', id });
    console.log(`player ${id} left (${players.size} online)`);
  });
});

server.listen(PORT, () => {
  console.log(`bloxd-remake server running at http://localhost:${PORT}/ (WebSocket on same port)`);
});