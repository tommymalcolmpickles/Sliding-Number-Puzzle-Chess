// What the game asks of the place it runs: where it keeps things, where its files are, how
// links and sharing work, and what else the host can do. The static page uses the web
// platform (js/platform/web.js); another host (the Reddit app) passes its own to
// `new Game(elements, { platform })`. js/platform/README.md describes every member.
//
// definePlatform() fills in what a host leaves out with safe defaults, so a host only
// writes what differs. Storage is the one thing it must give: a game that silently fell
// back to the browser's own storage on a host that wipes it would lose a player's data.

/** The device's light or dark preference: 'light', 'dark', or null if it can't be read. */
export function deviceColorScheme() {
  try {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return null;
    if (window.matchMedia('(prefers-color-scheme: dark)').matches) return 'dark';
    if (window.matchMedia('(prefers-color-scheme: light)').matches) return 'light';
  } catch (e) { /* no media queries here */ }
  return null;
}

/** Copies text with the browser's clipboard. Resolves true if it was copied. */
export async function clipboardCopy(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (e) {
    return false; // refused or unavailable: the game shows the text to copy by hand
  }
}

// Where this file's folder's grandparent is: the folder that holds assets/
const HERE = new URL('../../', import.meta.url).href;

/**
 * A complete platform from a host's description. Required: `storage`. Everything else has a
 * default (see README.md). Calling it on a platform it already made changes nothing.
 */
export function definePlatform(p = {}) {
  if (!p.storage || typeof p.storage.get !== 'function' || typeof p.storage.set !== 'function' || typeof p.storage.remove !== 'function') {
    throw new Error('A platform needs storage with get, set and remove.');
  }
  if (p.defined) return p;
  const assetBase = p.assetBase || HERE;
  const storage = p.storage;
  const links = { page: '', gameLink: null, issues: null, footer: null, ...(p.links || {}) };
  return {
    id: p.id || 'custom',
    defined: true,
    storage: {
      get: k => storage.get(k),
      set: (k, v) => storage.set(k, v),
      remove: k => storage.remove(k),
      keys: () => (typeof storage.keys === 'function' ? storage.keys() : []),
    },
    assetBase,
    asset: p.asset || (path => new URL(path, assetBase).href),
    colorScheme: p.colorScheme || deviceColorScheme,
    links,
    startLink: p.startLink || (() => null),
    clearLink: p.clearLink || (() => {}),
    onLink: p.onLink || (() => () => {}),
    query: p.query || (() => null),
    openExternal: p.openExternal || (() => {}),
    interceptLinks: !!p.interceptLinks,
    copy: p.copy || clipboardCopy,
    identity: p.identity || null,
    online: p.online || null,
    share: p.share || null,
  };
}
