// ---------------------------------------------------------------------------
// Player settings: persisted in localStorage, applied by player.js (mouse
// sensitivity) and main.js (field of view). Defaults are used on first run
// or when the stored value is missing/corrupt.
// ---------------------------------------------------------------------------

const KEY = 'bloxd-remake-settings-v1';

export const settings = {
  sensitivity: 1, // multiplier on mouse-look speed
  fov: 75,        // camera field of view in degrees
  volume: 0.7,    // master audio volume, 0..1
  renderDistance: 4, // chunks loaded in each direction (2..8)
};

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

export function loadSettings() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY));
    if (s && typeof s === 'object') {
      if (Number.isFinite(s.sensitivity)) settings.sensitivity = clamp(s.sensitivity, 0.2, 3);
      if (Number.isFinite(s.fov)) settings.fov = clamp(Math.round(s.fov), 60, 110);
      if (Number.isFinite(s.volume)) settings.volume = clamp(s.volume, 0, 1);
      if (Number.isFinite(s.renderDistance)) settings.renderDistance = clamp(Math.round(s.renderDistance), 2, 8);
    }
  } catch { /* first run / corrupt save — defaults are fine */ }
}

export function saveSettings() {
  try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* private mode etc. */ }
}