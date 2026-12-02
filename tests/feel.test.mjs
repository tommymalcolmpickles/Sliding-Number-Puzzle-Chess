// How the game feels to play (M3): the Move | Slide switch, the marks on the board, the
// preview and confirmation of slides, refusals that explain themselves, the slide trace,
// settings, takebacks, looking back over the move list, and the pieces themselves. Driven
// through the real page code on a stand-in page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGame, startPage, setPosition, withGap, pressButton, cardButtons, clickSquare, clickGap, clickBlock, FakeStorage } from './helpers/fake-page.mjs';
import { block } from './helpers/harness.mjs';
import { makePosition, attackers, movesIgnoringCheck, blockFromName, blockName, sqFromName as sq, sqName } from '../js/rules/core.js';
import { Match } from '../js/rules/match.js';
import { decodeGame } from '../js/rules/record.js';

const moves = game => game.notation.plainMoves.join(' ');
const toast = game => game.elements.toast.textContent;
const withClass = (layer, cls) => layer.children.filter(ch => ch.classList.contains(cls));
const press = el => el.dispatch('click');
// A page load sharing one browser storage (as a second visit would)
function visit(storage, options = {}) {
  storage.setItem('snpc.coachSeen', '1');
  const game = createGame({ storage, ...options });
  withGap('e3', () => game.start());
  return game;
}

// ---------- Move | Slide ----------

test('the Move | Slide switch and the gap do the same thing and stay in step', () => {
  const game = startPage({ gap: 'e3' });
  const { modeMove, modeSlide } = game.elements;
  assert.equal(modeMove.attrs['aria-pressed'], 'true');
  press(modeSlide);
  assert.equal(game.mode, 'slide');
  assert.equal(modeSlide.attrs['aria-pressed'], 'true');
  assert.equal(modeMove.attrs['aria-pressed'], 'false');
  assert.equal(game.elements.status.textContent, 'White · Slide');
  clickGap(game);
  assert.equal(game.mode, 'move');
  assert.equal(modeMove.attrs['aria-pressed'], 'true');
  assert.equal(game.elements.status.textContent, 'White to move');
  clickGap(game);
  press(modeMove);
  assert.equal(game.mode, 'move');
});

test('the switch is off when there is no game to play', () => {
  const game = startPage({ gap: 'e3' });
  game.resign(); pressButton(game, 'Resign'); pressButton(game, 'View board');
  assert.equal(game.elements.modeSlide.disabled, true);
  press(game.elements.modeSlide);
  assert.equal(game.mode, 'move');
});

test('in Slide mode, tapping one of your own pieces away from the six blocks selects it in one tap', () => {
  const game = startPage({ gap: 'e3' });
  press(game.elements.modeSlide);
  clickSquare(game, 'b1');                   // block a1 is not in line with the gap
  assert.equal(game.mode, 'move');
  assert.deepEqual(game.sel, { r: 7, c: 1 });
  assert.equal(game.selMoves.length, 2, 'the knight\'s two moves');
});

// ---------- Marks for moves ----------

test('legal moves are dots and captures are rings', () => {
  const game = startPage({ gap: 'e3' });
  setPosition(game, 'wK*e1 wR*a1 bP*a5 bK*h8', { gap: 'g1', toMove: 'w' });
  clickSquare(game, 'a1');
  const capture = game.selMoves.find(m => sqName(m.r * 8 + m.c) === 'a5');
  assert.equal(capture.capture, true);
  assert.equal(game.selMoves.filter(m => m.capture).length, 1);
  assert.equal(withClass(game.renderer.under, 'move-ring').length, 1);
  assert.equal(withClass(game.renderer.under, 'move-dot').length, game.selMoves.length - 1);
  assert.equal(withClass(game.renderer.under, 'selection').length, 1);
});

test('a piece with no legal move says why: blocked, pinned, or the king is in check', () => {
  const game = startPage({ gap: 'e3' });
  clickSquare(game, 'a1');
  assert.equal(toast(game), 'Blocked: this piece has nowhere to go.');
  setPosition(game, 'wK*e1 wB*e2 bR*e8 bK*a8', { gap: 'a5', toMove: 'w' });
  clickSquare(game, 'e2');
  assert.equal(toast(game), 'Pinned: moving this piece would put your king in check.');
  setPosition(game, 'wK*e1 wN*a1 bR*e8 bK*a8', { gap: 'a5', toMove: 'w' });
  clickSquare(game, 'a1');
  assert.equal(toast(game), 'Your king is in check, and this piece can\'t help.');
});

test('tapping the other player\'s piece says whose turn it is', () => {
  const game = startPage({ gap: 'e3' });
  clickSquare(game, 'e7');
  assert.equal(game.elements.status.textContent, 'White to move · two players, one device');
  assert.match(game.elements.status.className, /nudge/);
  assert.equal(game.sel, null);
  clickSquare(game, 'g1'); clickSquare(game, 'h3');
  assert.equal(game.elements.status.textContent, 'Black to move', 'the note goes when the turn passes');
  assert.equal(game.elements.statusChip.className, 'status-chip chip-b');
});

test('check is announced in the status line', () => {
  const game = startPage({ gap: 'e3' });
  setPosition(game, 'wK*e1 wR*a2 bK*h8', { gap: 'c5', toMove: 'w' });
  clickSquare(game, 'a2'); clickSquare(game, 'a8');
  assert.equal(game.elements.status.textContent, 'Check · Black to move');
  assert.match(game.elements.status.className, /in-check/);
  assert.equal(withClass(game.renderer.under, 'check-glow').length, 1);
});

// ---------- The status line, the players' labels and the move list ----------

test('the players\' labels only name the players; the status line says whose turn it is', () => {
  const game = startPage({ gap: 'e3' });
  assert.equal(game.elements.phaseAbove.textContent, 'Black');
  assert.equal(game.elements.phaseBelow.textContent, 'White');
  assert.equal(game.elements.status.textContent, 'White to move');
  assert.equal(game.elements.statusChip.className, 'status-chip chip-w');
  clickSquare(game, 'd2'); clickSquare(game, 'd4');
  assert.equal(game.elements.phaseAbove.textContent, 'Black', 'unchanged when the turn passes');
  assert.equal(game.elements.status.textContent, 'Black to move');
});

test('the move list is folded away until Moves is pressed, which is remembered; Moves shows the count', () => {
  const storage = new FakeStorage();
  const game = visit(storage);
  pressButton(game, 'Start');
  const { movesBtn, movesBox, movesCount, app } = game.elements;
  assert.equal(movesBox.hidden, true, 'folded by default');
  assert.equal(movesBtn.attrs['aria-expanded'], 'false');
  assert.equal(movesCount.textContent, '');
  clickSquare(game, 'd2'); clickSquare(game, 'd4');
  clickSquare(game, 'd7'); clickSquare(game, 'd5');
  assert.equal(movesCount.textContent, '2');
  press(movesBtn);
  assert.equal(movesBox.hidden, false);
  assert.equal(movesBtn.attrs['aria-expanded'], 'true');
  assert.ok(app.classList.contains('moves-open'));
  const later = visit(storage);
  pressButton(later, 'Resume');
  assert.equal(later.elements.movesBox.hidden, false, 'still open on the next visit');
  press(later.elements.movesBtn);
  assert.equal(later.elements.movesBox.hidden, true);
  assert.ok(!later.elements.app.classList.contains('moves-open'));
});

// ---------- Previewing and confirming slides ----------

test('on a touch screen a multi-slide is previewed on the first tap and played on the second', () => {
  const game = startPage({ gap: 'e3', touch: true });
  clickGap(game);
  clickBlock(game, block('e7'));
  assert.deepEqual(game.slidePreview, { origin: blockFromName('e7'), gap: blockFromName('e3') });
  assert.deepEqual(game.board.gap, block('e3'), 'nothing has moved yet');
  const preview = withClass(game.renderer.over, 'slide-preview')[0];
  assert.equal(withClass(preview, 'ghost-piece').length, 4, 'the four pieces of block e7, shown where they would land');
  assert.equal(withClass(preview, 'preview-caption')[0].textContent, 'Tap again to slide');
  clickBlock(game, block('e7'));
  assert.deepEqual(game.board.gap, block('e7'));
  assert.equal(moves(game), '1. @e7-e3');
  assert.equal(game.slidePreview, null);
});

test('any other tap cancels a previewed slide', () => {
  const game = startPage({ gap: 'e3', touch: true });
  clickGap(game);
  clickBlock(game, block('e7'));
  clickSquare(game, 'a5');                   // an empty square away from the six blocks
  assert.equal(game.slidePreview, null);
  assert.deepEqual(game.board.gap, block('e3'));
  assert.equal(game.toMove, 'w');
  // Tapping a different arrow previews that one instead
  clickGap(game);
  clickBlock(game, block('e7'));
  clickBlock(game, block('a3'));
  assert.equal(game.slidePreview.origin, blockFromName('a3'));
});

test('single slides need one tap on touch; with a mouse, so do multi-slides; "All slides" asks every time', () => {
  const touch = startPage({ gap: 'e3', touch: true });
  clickGap(touch); clickBlock(touch, block('e5'));
  assert.equal(moves(touch), '1. @e5-e3');
  const mouse = startPage({ gap: 'e3' });
  clickGap(mouse); clickBlock(mouse, block('e7'));
  assert.equal(moves(mouse), '1. @e7-e3');
  const all = startPage({ gap: 'e3' });
  all.applySetting('confirmSlides', 'all');
  clickGap(all); clickBlock(all, block('e5'));
  assert.equal(moves(all), '', 'previewed, not played');
  clickBlock(all, block('e5'));
  assert.equal(moves(all), '1. @e5-e3');
});

// ---------- After a turn ----------

test('the last slide stays marked: each block that moved, where the gap was, and the way they went', () => {
  const game = startPage({ gap: 'e3' });
  clickGap(game); clickBlock(game, block('e7'));
  const under = game.renderer.under;
  assert.equal(withClass(under, 'trace-block').length, 2, 'two blocks moved');
  assert.equal(withClass(under, 'trace-gap').length, 1);
  assert.equal(withClass(under, 'trace-arrow').length, 1);
  clickSquare(game, 'b8'); clickSquare(game, 'c6');
  assert.equal(withClass(under, 'trace-block').length, 0, 'the next action replaces it');
  assert.equal(withClass(under, 'last-move').length, 2);
});

test('the trace is drawn from the record, so it is there again after Resume', () => {
  const storage = new FakeStorage();
  const game = visit(storage);
  pressButton(game, 'Start');
  clickGap(game); clickBlock(game, block('e5'));
  const later = visit(storage);
  pressButton(later, 'Resume');
  assert.equal(withClass(later.renderer.under, 'trace-block').length, 1);
});

test('a slide that gives check shows the line it opened, from the attacker to the king', () => {
  const game = startPage({ gap: 'e3' });
  setPosition(game, 'wK*a5 wQ*e1 bK*a3', { gap: 'a1', toMove: 'w' });
  let lines = null;
  game.renderer.flashLines = l => { lines = l; };
  clickGap(game); clickBlock(game, block('a5'));
  assert.deepEqual(lines, [{ from: sq('e1'), to: sq('a1') }]);
});

test('the first slide of a game explains ko, once', () => {
  const game = startPage({ gap: 'e3' });
  clickGap(game); clickBlock(game, block('e5'));
  assert.equal(toast(game), 'Ko: Black can\'t push those blocks straight back this turn.');
  game.elements.toast.textContent = '';
  clickSquare(game, 'b8'); clickSquare(game, 'c6');
  clickGap(game); clickBlock(game, block('e3'));
  assert.equal(toast(game), '', 'not again in the same game');
});

test('each action is put into words for screen readers', () => {
  const game = startPage({ gap: 'e3' });
  clickSquare(game, 'g1'); clickSquare(game, 'h3');
  assert.equal(game.elements.announce.textContent, 'White played Nh3.');
  clickGap(game); clickBlock(game, block('e5'));
  assert.equal(game.elements.announce.textContent, 'Black slid block e5 to e3.');
  setPosition(game, 'wK*f6 wQ*g3 bK*h8', { gap: 'a1', toMove: 'w' });
  clickSquare(game, 'g3'); clickSquare(game, 'g7');
  assert.equal(game.elements.announce.textContent, 'White played Qg7. Checkmate: White wins.');
});

test('the gap says SLIDE until the first slide on this device', () => {
  const storage = new FakeStorage();
  const game = visit(storage);
  pressButton(game, 'Start');
  assert.equal(game.slideHint, true);
  assert.equal(withClass(game.renderer.squares, 'slide-hint').length, 1);
  clickGap(game); clickBlock(game, block('e5'));
  assert.equal(game.slideHint, false);
  assert.equal(storage.getItem('snpc.slid'), '1');
  assert.equal(withClass(game.renderer.squares, 'slide-hint').length, 0);
});

test('the count toward the 50-move rule shows once 40 quiet turns each have passed', () => {
  const game = startPage({ gap: 'e3' });
  assert.equal(game.elements.progressLine.textContent, '');
  game.match = new Match({ position: makePosition({ pieces: 'wK*e1 wR*a1 bK*e8 bR*h8', gap: 'a5', halfmove: 86 }) });
  game.redraw();
  assert.equal(game.elements.progressLine.textContent, 'Moves without progress: 43 / 50');
});

// ---------- The pieces ----------

test('pieces are drawn from the piece set, on the board and in the captured strips', () => {
  const game = startPage({ gap: 'e5' });
  const hrefs = withClass(game.renderer.pieces, 'piece').map(ch => ch.attrs.href);
  assert.equal(hrefs.length, 32);
  assert.equal(hrefs.filter(h => h === '#pc-standard-wP').length, 8);
  assert.ok(hrefs.includes('#pc-standard-bK'));
  clickSquare(game, 'e2'); clickSquare(game, 'e4');
  clickSquare(game, 'd7'); clickSquare(game, 'd5');
  clickSquare(game, 'e4'); clickSquare(game, 'd5');
  const strip = game.elements.capturedWhite.children;
  assert.equal(strip.length, 1, 'White has captured one piece');
  assert.equal(strip[0].children[0].attrs.href, '#pc-standard-bP');
  assert.equal(game.elements.capturedBlack.children.length, 0);
});

test('the board behind the New game card is full: the gap appears after Start', () => {
  const game = createGame();
  withGap('e3', () => game.start());
  assert.deepEqual(game.board.gap, { sr: -1, sc: -1 });
  assert.equal(withClass(game.renderer.pieces, 'piece').length, 32);
  pressButton(game, 'Start');
  assert.deepEqual(game.board.gap, block('e3'));
});

// ---------- Settings ----------

test('the Bold piece set is used everywhere pieces are drawn: board, captured strips and promotion', () => {
  const game = startPage({ gap: 'e5' });
  clickSquare(game, 'e2'); clickSquare(game, 'e4');
  clickSquare(game, 'd7'); clickSquare(game, 'd5');
  clickSquare(game, 'e4'); clickSquare(game, 'd5');
  game.showSettings();
  const select = game.elements.cardBody.children[0].children[0].children[1];
  assert.equal(select.value, 'standard');
  select.value = 'bold'; select.onchange();
  pressButton(game, 'Done');
  const hrefs = withClass(game.renderer.pieces, 'piece').map(ch => ch.attrs.href);
  assert.ok(hrefs.length > 0 && hrefs.every(h => h.startsWith('#pc-bold-')), 'the board');
  assert.equal(game.elements.capturedWhite.children[0].children[0].attrs.href, '#pc-bold-bP', 'the captured strip');
  setPosition(game, 'wK*a1 wP*b7 bK*h1', { gap: 'e3', toMove: 'w' });
  clickSquare(game, 'b7'); clickSquare(game, 'b8');
  assert.equal(game.elements.promoChoices.children[0].children[0].children[0].attrs.href, '#pc-bold-wQ', 'the promotion choices');
});

test('Settings lists the preferences, and a change is applied at once and kept for the next visit', () => {
  const storage = new FakeStorage();
  const game = visit(storage);
  pressButton(game, 'Start');
  game.showMenu(); pressButton(game, 'Settings');
  assert.equal(game.elements.cardTitle.textContent, 'Settings');
  assert.deepEqual(cardButtons(game), ['Done', 'Clear saved data']);
  const rows = game.elements.cardBody.children[0].children;
  assert.deepEqual(rows.slice(0, 9).map(r => r.children[0].textContent), ['Piece set', 'Sound', 'Animation', 'Confirm slides', 'Show block names',
    'Show castling and double-step rights', 'Show block seams', 'High-contrast highlights', 'Allow takebacks']);
  assert.equal(rows[9].textContent, 'Your game and settings are saved in this browser.');
  // Sound off
  const sound = rows[1].children[1];
  assert.equal(sound.checked, true);
  sound.checked = false; sound.onchange();
  assert.equal(game.audioManager.getSoundEnabled(), false);
  // Block names and seams on
  const names = rows[4].children[1];
  names.checked = true; names.onchange();
  assert.equal(withClass(game.renderer.squares, 'block-name').length, 15, 'every block but the gap');
  game.applySetting('seams', true);
  assert.equal(withClass(game.renderer.squares, 'seam').length, 6);
  game.applySetting('rights', true);
  assert.equal(withClass(game.renderer.pieces, 'right-mark').length, 22, '16 pawns, 2 kings and 4 rooks');
  pressButton(game, 'Done');

  const later = visit(storage);
  assert.equal(later.settings.get('sound'), false);
  assert.equal(later.audioManager.getSoundEnabled(), false);
  assert.equal(later.settings.get('blockNames'), true);
});

test('defaults that depend on the device: slides are confirmed on touch only', () => {
  assert.equal(createGame({ touch: true }).settings.get('confirmSlides'), 'multi');
  assert.equal(createGame().settings.get('confirmSlides'), 'off');
  assert.equal(createGame().settings.get('animation'), 'normal');
  assert.equal(createGame().settings.get('takebacks'), false);
});

test('Clear saved data removes the saved game and the settings, after asking', () => {
  const storage = new FakeStorage();
  const game = visit(storage);
  pressButton(game, 'Start');
  clickSquare(game, 'd2'); clickSquare(game, 'd4');
  game.applySetting('seams', true);
  assert.ok(storage.getItem('snpc.game'));
  game.showSettings(); pressButton(game, 'Clear saved data');
  assert.equal(game.elements.cardTitle.textContent, 'Clear saved data?');
  pressButton(game, 'Clear');
  assert.equal(storage.getItem('snpc.game'), null);
  assert.equal(storage.getItem('snpc.settings'), null);
  assert.equal(game.settings.get('seams'), false);
  assert.equal(toast(game), 'Saved data cleared.');
});

// ---------- Takebacks ----------

test('Take back is hidden unless takebacks are allowed', () => {
  const game = startPage({ gap: 'e3' });
  assert.equal(game.elements.takeBack.style.display, 'none');
  clickSquare(game, 'd2'); clickSquare(game, 'd4');
  game.takeBack();
  assert.equal(moves(game), '1. d4', 'nothing happens while the setting is off');
  game.applySetting('takebacks', true);
  assert.equal(game.elements.takeBack.style.display, '');
});

test('Take back removes the last turn from the game, the record and the save', () => {
  const storage = new FakeStorage();
  const game = visit(storage);
  pressButton(game, 'Start');
  game.applySetting('takebacks', true);
  clickSquare(game, 'd2'); clickSquare(game, 'd3');
  clickSquare(game, 'd7'); clickSquare(game, 'd5');
  press(game.elements.takeBack);
  assert.equal(moves(game), '1. d3');
  assert.equal(game.toMove, 'b');
  assert.equal(game.board.pieceAt({ r: 1, c: 3 }).t, 'p', 'the pawn is back on d7');
  assert.equal(decodeGame(storage.getItem('snpc.game')).match.actions.length, 1);
  assert.equal(toast(game), 'Took back the last turn.');
  clickSquare(game, 'd7'); clickSquare(game, 'd6');
  assert.equal(moves(game), '1. d3 d6', 'play goes on');
});

test('taking back restores what depends on history: here, the ko restriction', () => {
  const game = startPage({ gap: 'e3' });
  game.applySetting('takebacks', true);
  clickGap(game); clickBlock(game, block('e5'));   // White slides: Black is under ko
  clickSquare(game, 'b8'); clickSquare(game, 'c6');
  game.takeBack();
  assert.equal(game.toMove, 'b');
  clickGap(game);
  assert.deepEqual(game.renderer.marks.filter(m => m.status === 'ko').map(m => blockName(m.origin)).sort(), ['e1', 'e3']);
  clickBlock(game, block('e3'));
  assert.deepEqual(game.board.gap, block('e5'), 'the push back is still refused');
});

// ---------- Looking back over the move list ----------

test('tapping an action in the move list shows the board after it; Back to game returns', () => {
  const storage = new FakeStorage();
  const game = visit(storage);
  pressButton(game, 'Start');
  clickSquare(game, 'd2'); clickSquare(game, 'd4');
  clickSquare(game, 'd7'); clickSquare(game, 'd5');
  clickSquare(game, 'b1'); clickSquare(game, 'c3');
  const saved = storage.getItem('snpc.game');
  const row = n => game.elements.movesTableBody.children[n].children;
  row(0)[1].onclick();                       // 1. d4
  assert.equal(game.replay.live, true);
  assert.equal(game.replay.index, 1);
  assert.equal(game.board.pieceAt({ r: 4, c: 3 }).t, 'p', 'the pawn is on d4');
  assert.equal(game.board.pieceAt({ r: 1, c: 3 }).t, 'p', 'Black\'s pawn is still on d7');
  assert.deepEqual(game.lastMove.to, { r: 4, c: 3 }, 'that action is marked');
  assert.match(row(0)[1].className, /current/);
  assert.equal(game.elements.replayBar.style.display, '');
  assert.equal(game.elements.replayExit.textContent, 'Back to game');
  assert.equal(game.elements.replayStatus.textContent, 'Action 1 of 3');
  clickSquare(game, 'e7'); clickSquare(game, 'e5');
  assert.equal(game.match.actions.length, 3, 'the board can\'t be played while looking back');
  row(0)[2].onclick();                       // 1... d5
  assert.equal(game.replay.index, 2);
  game.elements.replayExit.dispatch('click');
  assert.equal(game.replay, null);
  assert.equal(game.playing, true);
  assert.equal(game.board.pieceAt({ r: 5, c: 2 }).t, 'n', 'back at the current position');
  assert.equal(storage.getItem('snpc.game'), saved, 'the saved game was never touched');
  clickSquare(game, 'e7'); clickSquare(game, 'e5');
  assert.equal(moves(game), '1. d4 d5 2. Nc3 e5');
});

test('New game while looking back returns to the game first, then asks as usual', () => {
  const game = startPage({ gap: 'e3' });
  clickSquare(game, 'd2'); clickSquare(game, 'd4');
  game.reviewAt(0);
  assert.ok(game.replay);
  press(game.elements.newGameBtn);
  assert.equal(game.replay, null);
  assert.equal(game.elements.cardTitle.textContent, 'Abandon this game?');
  pressButton(game, 'Cancel');
  assert.equal(moves(game), '1. d4');
});

// ---------- Describe board ----------

test('Describe board says the position in words: the turn, the gap, ko, the last action and every block', () => {
  const game = startPage({ gap: 'e3' });
  clickSquare(game, 'g1'); clickSquare(game, 'h3');
  clickGap(game); clickBlock(game, block('e5'));      // Black slides: White is under ko
  const lines = game.describeBoard();
  assert.equal(lines[0], 'White to move.');
  assert.equal(lines[1], 'The gap is block e5.');
  assert.match(lines[2], /^Ko: White can't slide blocks (e3, e1|e1, e3) this turn\.$/);
  assert.equal(lines[3], 'Last action: @e5-e3.');
  // Then the 16 blocks, from Black's side, left to right; each block's top row first
  assert.equal(lines[4], 'Block a7: Black rook a8, Black knight b8, Black pawn a7, Black pawn b7.');
  assert.ok(lines.includes('Block e5: the gap.'));
  assert.ok(lines.includes('Block e3: empty.'), 'the empty block Black slid down');
  assert.ok(lines.includes('Block g3: White knight h3.'));
  assert.ok(lines.includes('Block e1: White pawn e2, White pawn f2, White king e1, White bishop f1.'));
  assert.equal(lines.length, 4 + 16);
});

test('Describe board is in the Menu and behind a button for keyboard players, and opens a card', () => {
  const game = startPage({ gap: 'e3' });
  game.showMenu(); pressButton(game, 'Describe board');
  assert.equal(game.elements.cardTitle.textContent, 'The board');
  assert.match(game.elements.cardBody.children[0].children[0].textContent, /^White to move\.$/);
  pressButton(game, 'Close');
  press(game.elements.describeBtn);
  assert.equal(game.elements.cardTitle.textContent, 'The board');
});

test('Describe board names check and the result', () => {
  const game = startPage({ gap: 'e3' });
  setPosition(game, 'wK*e1 wR*a2 bK*h8', { gap: 'c5', toMove: 'w' });
  clickSquare(game, 'a2'); clickSquare(game, 'a8');
  assert.equal(game.describeBoard()[0], 'Black to move, in check.');
  game.resign(); pressButton(game, 'Resign');
  assert.equal(game.describeBoard()[0], 'Black resigned: White wins.');
});

// ---------- Bug reports ----------

test('the bug report opens a new issue with the game\'s link and record filled in', () => {
  const game = startPage({ gap: 'e3' });
  clickSquare(game, 'd2'); clickSquare(game, 'd4');
  const url = new URL(game.bugReportURL());
  assert.equal(url.origin + url.pathname, 'https://github.com/tommymalcolmpickles/Sliding-Number-Puzzle-Chess/issues/new');
  assert.equal(url.searchParams.get('title'), 'Rules bug: ');
  const body = url.searchParams.get('body');
  assert.match(body, /\*\*What happened\?\*\*/);
  assert.match(body, /Game \(open to replay it\): .*#g=1\./);
  assert.match(body, /\[GapStart "e3"\]/);
  assert.match(body, /1\. d4/);
  assert.match(body, /Version: v\d+\.\d+\.\d+/);
  // The footer link is given the report's address when it's clicked
  game.elements.bugLink.dispatch('click');
  assert.equal(game.elements.bugLink.href, game.bugReportURL());
});

test('a very long game sends the link without the record, to keep the address short', () => {
  const game = startPage({ gap: 'e5' });
  clickSquare(game, 'd2'); clickSquare(game, 'd4');
  assert.match(decodeURIComponent(game.bugReportURL()), /Game record/, 'a short game sends its record');
  game.notation.fullRecord = () => '1. d4 '.repeat(1500);   // the record of a very long game
  const url = game.bugReportURL();
  assert.ok(url.length <= 7500, 'short enough for browsers: ' + url.length);
  assert.match(decodeURIComponent(url), /#g=1\./);
  assert.doesNotMatch(decodeURIComponent(url), /Game record/, 'the record is left out');
});

// ---------- Helpers in the rules core that the page uses ----------

test('attackers() names the pieces that attack a square, stopping lines at pieces and at the gap', () => {
  const pos = makePosition({ pieces: 'wKe1 bRe8 bBa5 bNd3 bKh8 bQe5', gap: 'g5' });
  assert.deepEqual(attackers(pos, sq('e1'), 'b').map(sqName).sort(), ['a5', 'd3', 'e5'], 'the queen blocks the rook behind it');
  const gapped = makePosition({ pieces: 'wKe1 bRe8 bKh8', gap: 'e3' });
  assert.deepEqual(attackers(gapped, sq('e1'), 'b'), [], 'the gap blocks the file');
});

test('movesIgnoringCheck() lists where a piece could go if the king\'s safety didn\'t matter', () => {
  const pos = makePosition({ pieces: 'wKe1 wBe2 bRe8 bKa8', gap: 'a5' });
  assert.ok(movesIgnoringCheck(pos, sq('e2')).length > 0, 'the pinned bishop has moves of its own');
  assert.equal(movesIgnoringCheck(makePosition({ pieces: 'wKe1 wRa1 wPa2 wNb1 bKh8', gap: 'e3' }), sq('a1')).length, 0);
});
