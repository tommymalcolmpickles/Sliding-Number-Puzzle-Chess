// What the game keeps in this browser: the game in progress (so it can be resumed) and a
// few flags such as "the first-run coach has been seen". Nothing is ever sent anywhere.
// If the browser refuses storage (private modes, blocked cookies), everything still works;
// the game just isn't remembered.
const PREFIX = 'snpc.';

function store() {
  try {
    const s = typeof window !== 'undefined' ? window.localStorage : null;
    return s && typeof s.getItem === 'function' ? s : null;
  } catch (e) {
    return null;
  }
}

export const storage = {
  get(key) {
    try { const s = store(); return s ? s.getItem(PREFIX + key) : null; } catch (e) { return null; }
  },
  set(key, value) {
    try { const s = store(); if (s) s.setItem(PREFIX + key, String(value)); } catch (e) { /* storage full or refused */ }
  },
  remove(key) {
    try { const s = store(); if (s) s.removeItem(PREFIX + key); } catch (e) { /* refused */ }
  },
};
