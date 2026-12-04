// Layouts: whole looks for the game, chosen from the Menu (and once, at the first visit).
// A layout is a stylesheet of its own (assets/layouts/<id>.css: arrangement, colours, type,
// how panels and dialogs appear, its own motion), the board's colours, and a sound set
// (assets/sounds/<id>/). The game itself is the same in every layout: the same elements,
// the same rules, every feature. Classic is the original look and needs nothing extra.
//
// The chosen layout's stylesheet is linked by a small script in the page's head
// (js/platform/web-head.js) before the page first draws, so it never flashes the Classic
// look; switching later cross-fades.
//
// A new player's layout follows the device (firstLayout below): Studio for a light screen,
// Midnight glass for a dark one. It is worked out once, at the first visit, and saved; a
// player who visited before the layouts followed the device keeps Classic until they choose.
//
// Each layout is described in js/layouts/<id>.js: its name and one line about it, the browser
// bar colour, the picker's swatch, the board's colours and its sound set.
import { setBoardColours } from './Renderer.js';
import classic from './layouts/classic.js';
import studio from './layouts/studio.js';
import wood from './layouts/wood.js';
import midnight from './layouts/midnight.js';
import broadcast from './layouts/broadcast.js';
import focus from './layouts/focus.js';

export const LAYOUTS = [classic, studio, wood, midnight, broadcast, focus];

export const layoutById = id => LAYOUTS.find(l => l.id === id) || LAYOUTS[0];

/**
 * The layout a new player starts with, from the device's preference ('light', 'dark', or
 * null when it can't be read). js/platform/web-head.js makes the same choice before the
 * page first draws: change both together (a test checks they agree).
 */
export function firstLayout(colorScheme) {
  return colorScheme === 'dark' ? 'midnight' : colorScheme === 'light' ? 'studio' : 'classic';
}

// The stylesheet link for a layout; resolves once it has loaded (fonts follow as needed).
// asset: the host's address for a file (js/platform/).
function loadSheet(layout, asset = path => path) {
  if (typeof document === 'undefined' || !document.head || !layout.id || layout.id === 'classic') return Promise.resolve(null);
  const href = asset(`assets/layouts/${layout.id}.css`);
  const existing = typeof document.querySelector === 'function' ? document.querySelector(`link[data-layout-sheet="${layout.id}"]`) : null;
  if (existing && existing.sheet !== undefined) return Promise.resolve(existing);
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = href;
  if (link.setAttribute) link.setAttribute('data-layout-sheet', layout.id);
  return new Promise(resolve => {
    link.onload = () => resolve(link);
    link.onerror = () => resolve(link);
    document.head.appendChild(link);
    // A fake page (the tests) never loads it
    if (typeof window === 'undefined' || !window.requestAnimationFrame) resolve(link);
  });
}

// Removes every layout stylesheet except the one in use
function dropOtherSheets(keep) {
  if (typeof document === 'undefined' || typeof document.querySelectorAll !== 'function') return;
  for (const link of document.querySelectorAll('link[data-layout-sheet]')) {
    if (link.getAttribute && link.getAttribute('data-layout-sheet') !== keep && link.remove) link.remove();
  }
}

/**
 * Puts a layout into effect: its stylesheet, board colours and sounds. With `animate`, the
 * old look cross-fades into the new one (where the browser can; otherwise it just changes).
 */
export async function applyLayout(game, id, { animate = false } = {}) {
  const layout = layoutById(id);
  setBoardColours(layout.board || {});
  if (game.audioManager && game.audioManager.setSoundSet) game.audioManager.setSoundSet(layout.sounds || '', layout.volume || 1);
  await loadSheet(layout, game.platform ? game.platform.asset : undefined);
  const swap = () => {
    const root = typeof document !== 'undefined' ? document.documentElement : null;
    if (root) {
      if (root.dataset) root.dataset.layout = layout.id; else if (root.setAttribute) root.setAttribute('data-layout', layout.id);
    }
    dropOtherSheets(layout.id);
    if (typeof document !== 'undefined' && typeof document.querySelector === 'function') {
      const meta = document.querySelector('meta[name="theme-color"]');
      if (meta && meta.setAttribute) meta.setAttribute('content', layout.themeColor);
    }
    game.layout = layout;
    if (game.redraw) game.redraw();
    if (game.updateLayoutExtras) game.updateLayoutExtras();
  };
  const canFade = animate && typeof document !== 'undefined' && typeof document.startViewTransition === 'function' && game.settings && game.settings.speed > 0;
  if (canFade) await document.startViewTransition(swap).finished.catch(() => {});
  else swap();
  return layout;
}
