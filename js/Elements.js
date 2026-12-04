// The page elements the game uses, by the name the code knows them by and their id.
export const ELEMENT_IDS = {
  boardSvg: 'board', phaseAbove: 'phase-above', phaseBelow: 'phase-below',
  capturedBlack: 'captured-black', capturedWhite: 'captured-white',
  avatarBlack: 'avatar-black', avatarWhite: 'avatar-white', ratingBlack: 'rating-black', ratingWhite: 'rating-white',
  clockBlack: 'clock-black', clockWhite: 'clock-white',
  status: 'status', modeLabel: 'modeLabel', statusChip: 'statusChip', app: 'app', movesBtn: 'movesBtn', movesCount: 'movesCount', movesBox: 'movesBox',
  progressLine: 'progressLine', claimDraw: 'claimDraw', announce: 'announce', describeBtn: 'describeBtn', bugLink: 'bugLink',
  modeMove: 'modeMove', modeSlide: 'modeSlide', takeBack: 'takeBack', newGameBtn: 'newGameBtn', menuBtn: 'menuBtn',
  movesContainer: 'movesContainer', movesTable: 'movesTable', movesTableBody: 'movesTableBody', movesText: 'movesText',
  typeForm: 'typeForm', typeInput: 'typeInput', typeMessage: 'typeMessage',
  replayBar: 'replayBar', replayStart: 'replayStart', replayBack: 'replayBack', replayForward: 'replayForward',
  replayEnd: 'replayEnd', replayExit: 'replayExit', replayPlay: 'replayPlay', replayStatus: 'replayStatus',
  puzzleBar: 'puzzleBar', puzzleTitle: 'puzzleTitle', puzzleHint: 'puzzleHint', puzzleSolution: 'puzzleSolution', puzzleRetry: 'puzzleRetry', puzzleRestart: 'puzzleRestart', puzzleExit: 'puzzleExit',
  cardDlg: 'cardDlg', cardTitle: 'cardTitle', cardBody: 'cardBody', cardButtons: 'cardButtons', toast: 'toast',
  warnDlg: 'warnDlg', warnMessage: 'warnMessage', warnConfirm: 'warnConfirm', warnCancel: 'warnCancel',
  howToPlayDlg: 'howToPlayDlg', closeHowToPlay: 'closeHowToPlay',
  promo: 'promo', promoTitle: 'promoTitle', promoChoices: 'promoChoices', promoHint: 'promoBoardHint',
};

/**
 * Elements that start hidden carry data-start-hidden in the page (chess.css hides them), not
 * an inline style: hosts that forbid inline styles (the Reddit app) would ignore those. The
 * code shows and hides them with style.display (and the fades in chess.css key on it), so
 * here, before anything is drawn, each one is given display: none from script instead.
 */
export function applyStartState(elements) {
  for (const el of Object.values(elements)) {
    if (!el || typeof el.hasAttribute !== 'function' || !el.hasAttribute('data-start-hidden')) continue;
    el.style.display = 'none';
    el.removeAttribute('data-start-hidden');
  }
}
