// The page wiring: the real Game, InputHandler, Renderer and DialogManager driven by
// clicks on a stand-in page. These check that the rules reach the player: a ko refusal
// shows its message, every checkmate shows the result, and "Reset" after a win works.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startPage, setPosition, chooseGap, clickSquare, clickGap, clickBlock, showing } from './helpers/fake-page.mjs';
import { block } from './helpers/harness.mjs';

test('a move by clicks: select, move, turn passes, record updates', () => {
  const game = startPage({ gap: 'e5' });
  clickSquare(game, 'g1');
  clickSquare(game, 'f3');
  assert.equal(game.toMove, 'b');
  assert.equal(game.notation.plainMoves.join(' '), '1.Nf3');
});

test('a slide by clicks: tap the gap, then a block', () => {
  const game = startPage({ gap: 'e3' });
  clickGap(game);
  assert.equal(game.mode, 'slide');
  clickBlock(game, block('e5'));
  assert.deepEqual(game.board.gap, block('e5'));
  assert.equal(game.toMove, 'b');
  assert.equal(game.mode, 'move');
});

test('tapping the ko-forbidden slide shows the reason and does not slide', () => {
  const game = startPage({ gap: 'e3' });
  clickGap(game);
  clickBlock(game, block('e5'));            // White slides; the gap is now at e5
  clickGap(game);                           // Black enters slide mode
  clickBlock(game, block('e3'));            // ...and tries to push the block straight back
  assert.equal(showing(game.elements.illegalSlideDlg), true);
  assert.equal(game.elements.illegalSlideReason.textContent, "You can't undo your opponent's last slide this turn.");
  assert.deepEqual(game.board.gap, block('e5'), 'nothing moved');
  assert.equal(game.toMove, 'b');
});

test('the board marks the ko-forbidden slide with its own symbol', () => {
  const game = startPage({ gap: 'e3' });
  clickGap(game);
  clickBlock(game, block('e5'));
  clickGap(game);                           // slide mode for Black: indicators are drawn
  const symbols = game.elements.boardSvg.children
    .filter(ch => ch.classList.contains('slide-indicator') && ch.tagName === 'text')
    .map(ch => ch.textContent);
  assert.equal(symbols.filter(s => s === '⊘').length, 1, symbols.join(' '));
  assert.equal(symbols.length, 6);
});

test('tapping a slide that would expose your king shows why', () => {
  const game = startPage({ gap: 'e3' });
  setPosition(game, 'wK*e1 bR*e8 bK*a8', { gap: 'e3', toMove: 'w' });
  clickGap(game);
  clickBlock(game, block('c3'));
  assert.equal(showing(game.elements.illegalSlideDlg), true);
  assert.match(game.elements.illegalSlideReason.textContent, /would put your king in check/);
});

test('checkmate by a move shows the result, and Reset starts a playable new game', () => {
  const game = startPage({ gap: 'e3' });
  setPosition(game, 'wK*f6 wQ*g3 bK*h8', { gap: 'a1', toMove: 'w' });
  clickSquare(game, 'g3');
  clickSquare(game, 'g7');
  assert.equal(game.winner, 'w');
  assert.equal(showing(game.elements.winDlg), true);
  assert.equal(game.elements.winMessage.textContent, 'Checkmate: White wins!');

  game.elements.resetWin.dispatch('click');   // "Reset" inside the win dialog
  assert.equal(showing(game.elements.winDlg), false);
  assert.equal(showing(game.elements.handSelectionDlg), true, 'the new game starts by choosing the gap');
  chooseGap(game, 'e5');
  assert.equal(game.winner, null);
  clickSquare(game, 'e2');
  clickSquare(game, 'e4');
  assert.equal(game.toMove, 'b', 'the board responds again after a reset');
  assert.equal(game.notation.plainMoves.join(' '), '1.e4');
});

test('checkmate by a slide shows the result too', () => {
  const game = startPage({ gap: 'e3' });
  setPosition(game, 'wK*a5 wQ*e1 bK*a3', { gap: 'a1', toMove: 'w' });
  clickGap(game);
  clickBlock(game, block('a5'));
  assert.equal(game.winner, 'w');
  assert.equal(showing(game.elements.winDlg), true);
  assert.equal(game.elements.winMessage.textContent, 'Checkmate by slide: White wins!');
  assert.match(game.notation.plainMoves.join(' '), /# 1-0$/);
});

test("a slide that promotes the opponent's pawn asks the owner by colour", () => {
  const game = startPage({ gap: 'e3' });
  setPosition(game, 'wK*a8 wP*a2 bP*e3 bK*h8', { gap: 'e1', toMove: 'w' });
  clickGap(game);
  clickBlock(game, block('e3'));
  assert.equal(showing(game.elements.promo), true);
  assert.equal(game.elements.promoTitle.textContent, 'Black chooses: your pawn on e1 promotes');
  game.elements.promoChoices.children[3].onclick();   // the fourth button is the knight
  assert.equal(game.board.pieceAt({ r: 7, c: 4 }).t, 'n');
  assert.equal(game.board.pieceAt({ r: 7, c: 4 }).c, 'b');
  assert.equal(game.toMove, 'b');
});

test('stalemate shows the draw dialog', () => {
  const game = startPage({ gap: 'e3' });
  setPosition(game, 'wK*e5 wQ*f5 wR*a8 bK*h6', { gap: 'g7', toMove: 'w' });
  clickSquare(game, 'a8');
  clickSquare(game, 'f8');
  // First the warning, because stalemate ends the game in a draw
  assert.equal(showing(game.elements.warnDlg), true);
  assert.match(game.elements.warnMessage.textContent, /stalemate/);
  game.elements.warnConfirm.onclick();       // "Play it anyway"
  assert.equal(game.draw, true);
  assert.equal(showing(game.elements.drawDlg), true);
  assert.match(game.elements.drawReasons.innerHTML, /Stalemate/);
});

test('"Claim draw" appears only when a draw can be claimed, and claiming ends the game', () => {
  const game = startPage({ gap: 'e5' });
  const button = game.elements.claimDraw;
  assert.equal(button.style.display, 'none');
  const shuffle = [['g1', 'f3'], ['g8', 'h6'], ['f3', 'g1'], ['h6', 'g8']];
  for (let i = 0; i < 8; i++) { clickSquare(game, shuffle[i % 4][0]); clickSquare(game, shuffle[i % 4][1]); }
  // The 8th move brings the start back a third time, so the player is warned first
  assert.equal(showing(game.elements.warnDlg), true);
  assert.equal(game.elements.warnMessage.textContent, 'This repeats the position for the third time. White could then claim a draw.');
  game.elements.warnConfirm.onclick();
  assert.notEqual(button.style.display, 'none', 'the start has now appeared three times');
  assert.equal(button.textContent, 'Claim draw: threefold repetition');
  assert.equal(game.over, false, 'nothing happens unless a player claims');
  button.dispatch('click');
  assert.equal(game.draw, true);
  assert.equal(showing(game.elements.drawDlg), true);
  assert.match(game.elements.drawReasons.innerHTML, /appeared three times/);
  assert.equal(button.style.display, 'none');
});

test('a capture that leaves too little material to mate shows the draw', () => {
  const game = startPage({ gap: 'e3' });
  setPosition(game, 'wK*c2 wN*h1 bK*a8 bN*c1', { gap: 'g5', toMove: 'w' });
  clickSquare(game, 'c2');
  clickSquare(game, 'c1');                   // king takes knight: one knight is all that is left
  assert.match(game.elements.warnMessage.textContent, /enough pieces left/);
  game.elements.warnConfirm.onclick();
  assert.equal(game.draw, true);
  assert.equal(showing(game.elements.drawDlg), true);
  assert.match(game.elements.drawReasons.innerHTML, /enough pieces/);
  assert.match(game.notation.fullRecord(), /\[Termination "Insufficient material"\]/);
});

// ---------- Warnings before a drawing action ----------

test('choosing another move after a draw warning leaves the game as it was', () => {
  const game = startPage({ gap: 'e5' });
  const shuffle = [['g1', 'f3'], ['g8', 'h6'], ['f3', 'g1'], ['h6', 'g8']];
  for (let i = 0; i < 8; i++) { clickSquare(game, shuffle[i % 4][0]); clickSquare(game, shuffle[i % 4][1]); }
  assert.equal(showing(game.elements.warnDlg), true);
  const before = game.notation.plainMoves.join(' ');
  game.elements.warnCancel.onclick();        // "Choose another"
  assert.equal(showing(game.elements.warnDlg), false);
  assert.equal(game.notation.plainMoves.join(' '), before, 'the move was not played');
  assert.equal(game.toMove, 'b');
  assert.equal(game.sel, null);
  clickSquare(game, 'b8'); clickSquare(game, 'c6');   // a different move goes through without a warning
  assert.equal(showing(game.elements.warnDlg), false);
  assert.equal(game.toMove, 'w');
});

test('no warning for an ordinary move or for checkmate', () => {
  const game = startPage({ gap: 'e3' });
  clickSquare(game, 'd2'); clickSquare(game, 'd4');
  assert.equal(showing(game.elements.warnDlg), false);
  setPosition(game, 'wK*f6 wQ*g3 bK*h8', { gap: 'a1', toMove: 'w' });
  clickSquare(game, 'g3'); clickSquare(game, 'g7');
  assert.equal(showing(game.elements.warnDlg), false);
  assert.equal(game.winner, 'w');
});

test('a slide that would draw is warned about before it animates', () => {
  // Rotating three empty blocks brings the position after ply 1 back a third time at ply 9
  const game = startPage({ gap: 'e3' });
  const cycle = ['e5', 'c5', 'c3', 'e3'].map(block);
  for (let ply = 0; ply < 8; ply++) { clickGap(game); clickBlock(game, cycle[ply % 4]); }
  assert.equal(showing(game.elements.warnDlg), false);
  let animated = false;
  const real = game.renderer.animateMultiSlide;
  game.renderer.animateMultiSlide = (chain, cb) => { animated = true; real(chain, cb); };
  clickGap(game); clickBlock(game, cycle[0]);
  assert.equal(showing(game.elements.warnDlg), true);
  assert.equal(animated, false, 'nothing moves until the player decides');
  assert.match(game.elements.warnMessage.textContent, /third time/);
  game.elements.warnConfirm.onclick();
  assert.equal(animated, true);
  assert.deepEqual(game.match.claims(), ['threefold repetition']);
});
