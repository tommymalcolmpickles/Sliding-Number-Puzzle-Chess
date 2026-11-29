import Game from './Game.js';
import { STRINGS } from './Strings.js';
import { VERSION } from './Constants.js';

function startGame() {
  const elements = {
    boardSvg: document.getElementById('board'),
    phaseAbove: document.getElementById('phase-above'),
    phaseBelow: document.getElementById('phase-below'),
    capturedBlack: document.getElementById('captured-black'),
    capturedWhite: document.getElementById('captured-white'),
    reset: document.getElementById('reset'),
    copyLog: document.getElementById('copyLog'),
    soundToggle: document.getElementById('soundToggle'),
    claimDraw: document.getElementById('claimDraw'),
    movesContainer: document.getElementById('movesContainer'),
    movesTable: document.getElementById('movesTable'),
    movesTableBody: document.getElementById('movesTableBody'),
    movesText: document.getElementById('movesText'),
    handSelectionDlg: document.getElementById('handSelectionDlg'),
    leftHandBtn: document.getElementById('leftHandBtn'),
    rightHandBtn: document.getElementById('rightHandBtn'),
    gapResultDlg: document.getElementById('gapResultDlg'),
    gapResultPawn: document.getElementById('gapResultPawn'),
    gapResultMessage: document.getElementById('gapResultMessage'),
    confirmGapBtn: document.getElementById('confirmGapBtn'),
    drawDlg: document.getElementById('drawDlg'),
    drawReasons: document.getElementById('drawReasons'),
    confirmDraw: document.getElementById('confirmDraw'),
    winDlg: document.getElementById('winDlg'),
    winMessage: document.getElementById('winMessage'),
    closeWin: document.getElementById('closeWin'),
    resetWin: document.getElementById('resetWin'),
    illegalSlideDlg: document.getElementById('illegalSlideDlg'),
    illegalSlideReason: document.getElementById('illegalSlideReason'),
    closeIllegalSlide: document.getElementById('closeIllegalSlide'),
    warnDlg: document.getElementById('warnDlg'),
    warnMessage: document.getElementById('warnMessage'),
    warnConfirm: document.getElementById('warnConfirm'),
    warnCancel: document.getElementById('warnCancel'),
    howToPlayDlg: document.getElementById('howToPlayDlg'),
    closeHowToPlay: document.getElementById('closeHowToPlay'),
    promo: document.getElementById('promo'),
    promoTitle: document.getElementById('promoTitle'),
    promoChoices: document.getElementById('promoChoices'),
    promoHint: document.getElementById('promoBoardHint'),
  };

  if (!elements.boardSvg) {
    if (elements.phaseAbove) elements.phaseAbove.textContent = STRINGS.ERROR_REQUIRED_DOM_ELEMENTS_MISSING;
    return;
  }
  const game = new Game(elements);

  // Set up How to Play button
  const howToPlayBtn = document.getElementById('howToPlayBtn');
  if (howToPlayBtn) {
    howToPlayBtn.addEventListener('click', () => {
      game.dialogManager.showHowToPlayDialog();
    });
  }

  // Browsers only allow audio after a tap or click. Load the sounds on the first one,
  // so they are ready before the first move.
  document.addEventListener('pointerdown', () => { game.audioManager.initialize(); }, { once: true });

  const versionEl = document.getElementById('version');
  if (versionEl) versionEl.textContent = 'v' + VERSION;

  game.start();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', startGame);
} else {
  startGame();
}