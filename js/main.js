import Game from './Game.js';
import { STRINGS } from './Strings.js';
import { VERSION } from './Constants.js';
import { ELEMENT_IDS } from './Elements.js';


function startGame() {
  const elements = {};
  for (const [key, id] of Object.entries(ELEMENT_IDS)) elements[key] = document.getElementById(id);

  if (!elements.boardSvg) {
    if (elements.phaseAbove) elements.phaseAbove.textContent = STRINGS.ERROR_REQUIRED_DOM_ELEMENTS_MISSING;
    return;
  }
  const game = new Game(elements);

  const howToPlayBtn = document.getElementById('howToPlayBtn');
  if (howToPlayBtn) howToPlayBtn.addEventListener('click', () => game.dialogManager.showHowToPlayDialog());

  // Browsers only allow audio after a tap or click. Load the sounds on the first one,
  // so they are ready before the first move.
  document.addEventListener('pointerdown', () => { game.audioManager.initialize(); }, { once: true });

  const versionEl = document.getElementById('version');
  if (versionEl) versionEl.textContent = 'v' + VERSION;

  // Escape closes a card that a tap outside it would close
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') game.dialogManager.dismissCard();
  });

  // Opening a different shared game in the same tab
  window.addEventListener('hashchange', () => {
    if (location.hash.startsWith('#g=')) game.openReplay(decodeURIComponent(location.hash.slice(3)));
  });

  game.start();
  window.game = game; // handy for debugging in the browser console
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', startGame);
} else {
  startGame();
}
