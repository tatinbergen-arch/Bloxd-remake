// ---------------------------------------------------------------------------
// Multiplayer client: WebSocket connection to the game server.
//
// The server is the source of truth for block edits and the player roster.
// This module owns the connection; main.js wires its events into the game.
// If the server is unreachable the game keeps working offline (all sends
// become no-ops) — no crashes, just no other players.
// ---------------------------------------------------------------------------

export class Network {
  constructor() {
    this.ws = null;
    this.id = null;
    this.connected = false;
    // Callbacks (set by main.js):
    this.onWelcome = null; // ({ id, seed, mods, roster })
    this.onJoin = null;    // ({ id, hue })
    this.onLeave = null;   // (id)
    this.onNamed = null;   // ({ id, name })
    this.onMove = null;    // ({ id, x, y, z, yaw, pitch })
    this.onEdit = null;    // ({ x, y, z, id })
    this.onChat = null;    // ({ id, name, text })
    this.onStatus = null;  // (connected: boolean)
  }

  connect() {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    this.ws = new WebSocket(`${proto}://${location.host}`);

    this.ws.onopen = () => {
      this.connected = true;
      this.onStatus?.(true);
    };
    this.ws.onclose = () => {
      this.connected = false;
      this.onStatus?.(false);
    };
    this.ws.onerror = () => { /* onclose always follows — nothing to do */ };
    this.ws.onmessage = (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      this._handle(msg);
    };
  }

  _handle(msg) {
    switch (msg.t) {
      case 'welcome':
        this.id = msg.id;
        this.onWelcome?.(msg);
        break;
      case 'join':
        this.onJoin?.(msg);
        break;
      case 'leave':
        this.onLeave?.(msg.id);
        break;
      case 'named':
        this.onNamed?.(msg);
        break;
      case 'move':
        this.onMove?.(msg);
        break;
      case 'edit':
        this.onEdit?.(msg);
        break;
      case 'chat':
        this.onChat?.(msg);
        break;
    }
  }

  send(obj) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(obj));
    }
  }

  sendMove(x, y, z, yaw, pitch) {
    this.send({ t: 'move', x, y, z, yaw, pitch });
  }

  sendName(name) {
    this.send({ t: 'name', name });
  }

  sendEdit(x, y, z, id) {
    this.send({ t: 'edit', x, y, z, id });
  }
}