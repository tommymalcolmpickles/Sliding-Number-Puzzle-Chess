// The open web: the static page (GitHub Pages, or `npm start`). Everything the game asks of
// its host, as the browser gives it. This is the only module that touches localStorage
// (with its partner js/platform/web-head.js, which runs before the page first draws).
//
// What the game keeps in this browser: the game in progress (so it can be resumed), the
// settings, past games, puzzle progress and a few flags such as "the first-run coach has
// been seen", each under a key starting "snpc.". This platform sends none of it anywhere. If the
// browser refuses storage (private modes, blocked cookies), everything still works; the
// game just isn't remembered.
import { definePlatform, deviceColorScheme, clipboardCopy } from './platform.js';

const PREFIX = 'snpc.';
const PAGE_URL = 'https://tommymalcolmpickles.github.io/Sliding-Number-Puzzle-Chess/';
const ISSUES_URL = 'https://github.com/tommymalcolmpickles/Sliding-Number-Puzzle-Chess/issues/new';

// The browser's storage, looked up at each use (a page may lose it, and the tests swap it)
function local() {
  try {
    const s = typeof window !== 'undefined' ? window.localStorage : null;
    return s && typeof s.getItem === 'function' ? s : null;
  } catch (e) {
    return null;
  }
}

/** The browser's localStorage, under the "snpc." prefix. */
export const webStorage = {
  get(key) {
    try { const s = local(); return s ? s.getItem(PREFIX + key) : null; } catch (e) { return null; }
  },
  set(key, value) {
    try { const s = local(); if (s) s.setItem(PREFIX + key, String(value)); } catch (e) { /* storage full or refused */ }
  },
  remove(key) {
    try { const s = local(); if (s) s.removeItem(PREFIX + key); } catch (e) { /* refused */ }
  },
  /** Every key the game has saved here, without the prefix. */
  keys() {
    try {
      const s = local();
      if (!s || typeof s.key !== 'function') return [];
      const out = [];
      for (let i = 0; i < s.length; i++) {
        const k = s.key(i);
        if (typeof k === 'string' && k.startsWith(PREFIX)) out.push(k.slice(PREFIX.length));
      }
      return out;
    } catch (e) {
      return [];
    }
  },
};

const here = () => (typeof location !== 'undefined' ? location : null);

/** The web platform. `assetBase` defaults to the folder holding index.html and assets/. */
export function createWebPlatform({ assetBase } = {}) {
  return definePlatform({
    id: 'web',
    storage: webStorage,
    assetBase,
    colorScheme: deviceColorScheme,
    links: {
      page: PAGE_URL,
      // A link that replays a game: this page, with the game after "#g="
      gameLink(code) {
        const loc = here() || { origin: '', pathname: '/' };
        return `${loc.origin}${loc.pathname}#g=${code}`;
      },
      issues: ISSUES_URL,
      footer: null, // the page's own footer, as written in index.html
    },
    // What the address asks for: a shared game (#g=...), the daily puzzle or the puzzles
    startLink() {
      const loc = here();
      const hash = loc ? loc.hash || '' : '';
      if (hash.startsWith('#g=')) return { game: decodeURIComponent(hash.slice(3)) };
      if (hash === '#daily') return { puzzles: 'daily' };
      if (hash === '#puzzles') return { puzzles: 'home' };
      return null;
    },
    // Leaves a shared game's link, so a reload doesn't open it again
    clearLink() {
      const loc = here();
      if (typeof history !== 'undefined' && loc && history.replaceState) history.replaceState(null, '', loc.pathname + loc.search);
    },
    // Opening a different shared game in the same tab
    onLink(fn) {
      if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return () => {};
      const listener = () => { const link = this.startLink(); if (link) fn(link); };
      window.addEventListener('hashchange', listener);
      return () => window.removeEventListener('hashchange', listener);
    },
    query(name) {
      const loc = here();
      return loc && loc.search ? new URLSearchParams(loc.search).get(name) : null;
    },
    openExternal(url) {
      if (typeof window !== 'undefined' && typeof window.open === 'function') window.open(url, '_blank', 'noopener');
    },
    interceptLinks: false, // links are ordinary links here
    copy: clipboardCopy,
    identity: null,
    online: null,
    share: null,
  });
}

export const webPlatform = createWebPlatform();
export default webPlatform;
