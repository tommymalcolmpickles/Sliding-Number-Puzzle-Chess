// Starting the game on its page: the part every host shares. The static site calls it from
// js/main.js with the web platform; another host (the Reddit app) calls it with its own
// platform (js/platform/README.md) and, if it opens an online game itself, start: false.
//
// The page is index.html's: the elements listed in js/Elements.js, the How to Play dialog
// with its pictures, and the footer.
import Game from './Game.js';
import { STRINGS } from './Strings.js';
import { VERSION } from './Constants.js';
import { ELEMENT_IDS } from './Elements.js';

/**
 * Builds the Game on the page and wires the page around it.
 *   platform  the host (default: the open web)
 *   start     false to leave the opening to the host (game.start() opens a shared game's
 *             link, the saved game or the New game card)
 * Returns the Game, or null if the page has no board.
 */
export function bootGame({ platform, start = true } = {}) {
  const elements = {};
  for (const [key, id] of Object.entries(ELEMENT_IDS)) elements[key] = document.getElementById(id);
  if (!elements.boardSvg) {
    if (elements.phaseAbove) elements.phaseAbove.textContent = STRINGS.ERROR_REQUIRED_DOM_ELEMENTS_MISSING;
    return null;
  }
  const game = new Game(elements, platform ? { platform } : undefined);
  const p = game.platform;

  const howToPlayBtn = document.getElementById('howToPlayBtn');
  if (howToPlayBtn) howToPlayBtn.addEventListener('click', () => game.dialogManager.showHowToPlayDialog());
  rebasePictures(elements.howToPlayDlg, p);

  // Browsers only allow audio after a tap or click. Load the sounds on the first one,
  // so they are ready before the first move.
  document.addEventListener('pointerdown', () => { game.audioManager.initialize(); }, { once: true });

  const versionEl = document.getElementById('version');
  if (versionEl) versionEl.textContent = 'v' + VERSION;
  applyFooter(p);

  // Escape closes a card that a tap outside it would close
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') game.dialogManager.dismissCard();
  });

  // Opening a different shared game in the same tab (on the web: a new #g= address)
  p.onLink(link => { if (link && link.game) game.openReplay(link.game); });

  // A host that can't follow ordinary links out of the page (the Reddit app's webview)
  // opens them its own way
  if (p.interceptLinks) {
    document.addEventListener('click', (event) => {
      if (event.defaultPrevented) return;
      const a = event.target && typeof event.target.closest === 'function' ? event.target.closest('a[href]') : null;
      if (!a || !/^https?:/.test(a.href)) return;
      event.preventDefault();
      p.openExternal(a.href);
    });
  }

  if (start) game.start();
  return game;
}

/** Runs fn once the page's elements are there. */
export function whenReady(fn) {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fn);
  else fn();
}

// How to Play's pictures are written as paths from the page ("assets/guide/board.svg"). A host
// whose files live elsewhere (platform.assetBase) gets them from there. They load lazily, so
// nothing is fetched twice.
function rebasePictures(dialog, p) {
  if (!dialog || typeof dialog.querySelectorAll !== 'function') return;
  for (const img of dialog.querySelectorAll('img[src^="assets/"]')) {
    const url = p.asset(img.getAttribute('src'));
    if (url !== img.src) img.src = url;
  }
}

// The footer's links: the page's own (index.html), or the host's list ([{ label, href }]),
// followed by "Report a rules bug" (where the host takes bug reports) and the version
function applyFooter(p) {
  const line = document.querySelector('.page-footer p');
  if (!line) return;
  const bug = document.getElementById('bugLink'), version = document.getElementById('version');
  if (Array.isArray(p.links.footer)) {
    const parts = p.links.footer.map(({ label, href }) => {
      const a = document.createElement('a');
      a.href = href;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.textContent = label;
      return a;
    });
    if (bug && p.links.issues) parts.push(bug);
    if (version) parts.push(version);
    line.replaceChildren(...parts.flatMap((el, i) => (i ? [' · ', el] : [el])));
  } else if (bug && !p.links.issues) {
    const before = bug.previousSibling;
    if (before && before.nodeType === 3) before.remove(); // the " · " before it
    bug.remove();
  }
}
