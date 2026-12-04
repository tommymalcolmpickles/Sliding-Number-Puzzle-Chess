// The game's flow around the board: the New game card and gap reveal, the first-run coach,
// autosave and Resume, the menu, resigning, draw offers, the end card, game links and the
// replay view, and typed moves. Driven through the real page code on a stand-in page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGame, startPage, setPosition, withGap, pressButton, cardButtons, clickSquare, clickGap, clickBlock, showing, FakeStorage } from './helpers/fake-page.mjs';
import { block } from './helpers/harness.mjs';
import { decodeGame } from '../js/rules/record.js';
import { actionCode } from '../js/rules/core.js';

const cardTitle = game => (game.dialogManager.cardOpen ? game.elements.cardTitle.textContent : null);
// All the text in the card's body, including nested elements
const textOf = el => [el.textContent, ...el.children.map(textOf)].filter(Boolean).join(' ');
const cardText = game => textOf(game.elements.cardBody);
const moves = game => game.notation.plainMoves.join(' ');
const typed = (game, text) => { game.elements.typeInput.value = text; game.elements.typeForm.dispatch('submit', { preventDefault() {} }); return game.elements.typeMessage.textContent; };

// A page load with a given address (for links), sharing one browser storage
function loadPage({ hash = '', storage = new FakeStorage(), coachSeen = true, gap = 'e3' } = {}) {
  globalThis.location = { hash, origin: 'https://example.test', pathname: '/snpc/', search: '' };
  globalThis.history = { replaceState(_s, _t, url) { globalThis.location.hash = ''; this.last = url; } };
  if (coachSeen) storage.setItem('snpc.coachSeen', '1');
  const game = createGame({ storage });
  withGap(gap, () => game.start());
  return game;
}

test.afterEach(() => { delete globalThis.location; delete globalThis.history; });

// ---------- Starting ----------

test('the first visit shows the New game card: who plays, the drawn gap, and Start', () => {
  const game = loadPage({ gap: 'e5' });
  assert.equal(cardTitle(game), 'Two players, one device');
  assert.match(cardText(game), /Playing alone\? You control both sides\./);
  assert.match(cardText(game), /Starting gap: e5 \(Black's side\), drawn at random/);
  assert.deepEqual(cardButtons(game), ['Start: White moves first', 'Play vs computer', 'Puzzles']);
  assert.equal(game.playing, false, 'the board waits for Start');
  pressButton(game, 'Start');
  assert.equal(game.playing, true);
  assert.deepEqual(game.board.gap, block('e5'));
  assert.equal(game.elements.status.textContent, 'White to move');
});

test('the gap is drawn at random, 50/50', () => {
  const game = createGame();
  const seen = new Set();
  for (const r of [0.1, 0.49, 0.5, 0.9]) { const real = Math.random; Math.random = () => r; seen.add(game.drawGap()); Math.random = real; }
  assert.deepEqual([...seen].sort(), ['e3', 'e5']);
});

test('the first-run coach shows three tips and a choice of layout once, and never again on this device', async () => {
  const storage = new FakeStorage();
  const game = loadPage({ storage, coachSeen: false });
  pressButton(game, 'Start');
  assert.equal(cardTitle(game), '1 of 4');
  assert.match(cardText(game), /Two players, one device/);
  pressButton(game, 'Next');
  assert.match(cardText(game), /gap blocks lines/);
  pressButton(game, 'Next');
  assert.match(cardText(game), /can't be pushed back/);
  pressButton(game, 'Next');
  // The last card offers the layouts; choosing one puts it into effect and remembers it
  assert.equal(game.dialogManager.card.kind, 'coach-layout');
  assert.match(cardText(game), /Choose a look/);
  game.chooseLayout('studio');
  await new Promise(r => setTimeout(r, 0));
  assert.equal(game.layout.id, 'studio');
  assert.equal(JSON.parse(storage.getItem('snpc.settings')).layout, 'studio');
  pressButton(game, 'Play');
  assert.equal(cardTitle(game), null);
  const again = loadPage({ storage, coachSeen: false });
  pressButton(again, 'Start');
  assert.equal(cardTitle(again), null, 'no coach the second time');
});

// ---------- Saving and resuming ----------

test('an unfinished game is saved after every turn and offered back on the next visit', () => {
  const storage = new FakeStorage();
  const game = loadPage({ storage, gap: 'e5' });
  pressButton(game, 'Start');
  clickSquare(game, 'e2'); clickSquare(game, 'e4');
  clickSquare(game, 'd7'); clickSquare(game, 'd5');
  clickSquare(game, 'e4'); clickSquare(game, 'd5');   // a capture, so the captured pieces must come back too
  const later = loadPage({ storage });
  assert.equal(cardTitle(later), 'Resume game?');
  assert.match(cardText(later), /3 actions played/);
  pressButton(later, 'Resume');
  assert.equal(moves(later), moves(game));
  assert.deepEqual(later.capturedPieces.w, [{ t: 'p', c: 'b' }]);
  assert.deepEqual(later.lastMove, game.lastMove, 'the last action is highlighted again');
  assert.equal(later.toMove, 'b');
  clickSquare(later, 'd8'); clickSquare(later, 'd5');
  assert.match(moves(later), /Qxd5$/, 'play goes on');
});

test('Resume can be declined, and a finished game is never offered', () => {
  const storage = new FakeStorage();
  const game = loadPage({ storage });
  pressButton(game, 'Start');
  clickSquare(game, 'd2'); clickSquare(game, 'd4');
  const declined = loadPage({ storage });
  pressButton(declined, 'New game');
  assert.equal(cardTitle(declined), 'Two players, one device');
  // A game that ended is not offered again
  const finished = loadPage({ storage });
  pressButton(finished, 'Resume');
  finished.resign();
  pressButton(finished, 'Resign');
  assert.equal(loadPage({ storage }).dialogManager.card.kind, 'new-game');
});

test('a game with no moves yet is not offered for resuming', () => {
  const storage = new FakeStorage();
  pressButton(loadPage({ storage }), 'Start');
  assert.equal(loadPage({ storage }).dialogManager.card.kind, 'new-game');
});

// ---------- The menu ----------

test('the menu offers what fits the moment', () => {
  const game = startPage({ gap: 'e3' });
  game.showMenu();
  assert.deepEqual(cardButtons(game), ['New game', 'Puzzles', 'Past games', 'Resign', 'Offer draw', 'Copy game link', 'Copy as text', 'Describe board', 'How to Play', 'Layout', 'Settings', 'Close']);
  pressButton(game, 'Close');
  assert.equal(cardTitle(game), null);
});

test('New game asks first once a move has been made', () => {
  const game = startPage({ gap: 'e3' });
  game.showMenu();
  pressButton(game, 'New game');
  assert.equal(cardTitle(game), 'Two players, one device', 'no question before the first move');
  pressButton(game, 'Start');
  clickSquare(game, 'd2'); clickSquare(game, 'd4');
  game.showMenu();
  pressButton(game, 'New game');
  assert.equal(cardTitle(game), 'Abandon this game?');
  pressButton(game, 'Cancel');
  assert.equal(moves(game), '1. d4', 'the game is untouched');
  game.showMenu();
  pressButton(game, 'New game');
  pressButton(game, 'New game');
  assert.equal(cardTitle(game), 'Two players, one device');
});

// ---------- Resigning and draw offers ----------

test('resigning: confirm, then the end card names the result; the loser\'s king is toppled', () => {
  const game = startPage({ gap: 'e3' });
  clickSquare(game, 'd2'); clickSquare(game, 'd4');
  game.showMenu();
  pressButton(game, 'Resign');
  assert.equal(cardTitle(game), 'Resign as Black?');
  pressButton(game, 'Cancel');
  assert.equal(game.over, false);
  game.resign();
  pressButton(game, 'Resign');
  assert.equal(cardTitle(game), 'Black resigned: White wins');
  assert.match(game.notation.fullRecord(), /\[Termination "Resignation"\]/);
  assert.match(moves(game), /1-0$/);
  const king = game.renderer.pieces.children.find(ch => ch.attrs.href === '#pc-standard-bK');
  assert.ok(king.attrs.transform && king.attrs.transform.startsWith('rotate'), 'Black\'s king lies on its side');
  assert.equal(game.elements.status.textContent, 'Black resigned: White wins', 'the result stays in the status line');
  assert.equal(game.elements.statusChip.className, 'status-chip chip-w');
});

test('a draw offer is put to the other player: accepted, it ends the game; declined, play goes on', () => {
  const game = startPage({ gap: 'e3' });
  game.offerDraw();
  assert.equal(cardTitle(game), 'White offers a draw');
  assert.match(cardText(game), /Black: do you accept\?/);
  pressButton(game, 'Decline');
  assert.equal(game.over, false);
  assert.match(game.elements.toast.textContent, /Black declined the draw/);
  game.offerDraw();
  pressButton(game, 'Accept');
  assert.equal(cardTitle(game), 'Draw: agreed');
  assert.match(game.notation.fullRecord(), /\[Termination "Agreed draw"\]/);
});

// ---------- The end card ----------

test('after "View board", tapping the board brings the end card back', () => {
  const game = startPage({ gap: 'e3' });
  setPosition(game, 'wK*f6 wQ*g3 bK*h8', { gap: 'a1', toMove: 'w' });
  clickSquare(game, 'g3'); clickSquare(game, 'g7');
  pressButton(game, 'View board');
  assert.equal(cardTitle(game), null);
  clickSquare(game, 'a8');
  assert.equal(cardTitle(game), 'Checkmate: White wins');
});

// ---------- Links and replays ----------

test('Copy game link gives a link that replays the game (copied by hand if the clipboard is refused)', async () => {
  const game = loadPage({ gap: 'e5' });
  pressButton(game, 'Start');
  clickSquare(game, 'e2'); clickSquare(game, 'e4');
  clickGap(game); clickBlock(game, block('e7'));
  await game.copyGameLink();
  assert.equal(cardTitle(game), 'Game link: copy it by hand');
  const link = game.elements.cardBody.children[1].value;
  assert.match(link, /^https:\/\/example\.test\/snpc\/#g=1\.full-ko\.e5\./);
  const { match } = decodeGame(link.split('#g=')[1]);
  assert.deepEqual(match.actions.map(actionCode), ['e2e4', '@e7e5']);
});

test('opening a link shows the game in the replay view, with step controls', () => {
  const source = startPage({ gap: 'e3' });
  clickSquare(source, 'd2'); clickSquare(source, 'd4');
  clickSquare(source, 'd7'); clickSquare(source, 'd5');
  clickGap(source); clickBlock(source, block('e5'));
  const link = source.gameLink().split('#')[1];

  const storage = new FakeStorage();
  const game = loadPage({ hash: '#' + link, storage });
  assert.equal(cardTitle(game), null, 'no New game card over a replay');
  assert.ok(game.replay);
  assert.equal(game.elements.replayBar.style.display, '');
  assert.equal(game.elements.replayStatus.textContent, 'Action 3 of 3');
  assert.equal(game.elements.status.textContent, 'Replay', 'no turn in a replay');
  assert.equal(game.elements.replayExit.textContent, 'New game');
  assert.equal(moves(game), '1. d4 d5 2. @e5-e3');
  assert.deepEqual(game.board.gap, block('e5'));

  game.elements.replayStart.dispatch('click');
  assert.equal(game.elements.replayStatus.textContent, 'Action 0 of 3');
  assert.deepEqual(game.board.gap, block('e3'));
  game.elements.replayForward.dispatch('click');
  assert.equal(game.board.pieceAt({ r: 4, c: 3 }).t, 'p', 'd4 is on the board');
  game.elements.replayBack.dispatch('click');
  game.elements.replayBack.dispatch('click');
  assert.equal(game.elements.replayStatus.textContent, 'Action 0 of 3', 'never before the start');
  game.elements.replayEnd.dispatch('click');
  assert.equal(game.elements.replayStatus.textContent, 'Action 3 of 3');

  clickSquare(game, 'e7'); clickSquare(game, 'e5');
  assert.equal(game.match.actions.length, 3, 'a replay is watched, not played');
  assert.equal(storage.getItem('snpc.game'), null, 'a replay is never saved over your own game');

  game.elements.replayExit.dispatch('click');
  assert.equal(game.replay, null);
  assert.equal(cardTitle(game), 'Two players, one device');
  assert.equal(globalThis.location.hash, '', 'the link is cleared from the address');
});

test('a damaged link shows the game up to the damage, and says so', () => {
  const source = startPage({ gap: 'e3' });
  clickSquare(source, 'd2'); clickSquare(source, 'd4');
  clickSquare(source, 'd7'); clickSquare(source, 'd5');
  const link = source.gameLink().split('#')[1];
  const game = loadPage({ hash: '#' + link.slice(0, -2) + 'zz' });
  assert.equal(game.replay.match.actions.length, 1);
  assert.match(game.elements.toast.textContent, /damaged after move 1\. Showing the game up to there\./);
  const broken = loadPage({ hash: '#g=1.house.e3.' });
  assert.equal(cardTitle(broken), 'This link can\'t be opened');
});

// ---------- Typed moves ----------

test('typed moves and slides are played like taps; mistakes are explained', () => {
  const game = startPage({ gap: 'e3' });
  assert.equal(typed(game, 'Nc3'), '');
  assert.equal(typed(game, '@e5-e3'), '');
  assert.equal(moves(game), '1. Nc3 @e5-e3');
  assert.equal(game.elements.typeInput.value, '', 'the box clears after a move');
  assert.match(typed(game, 'Qh5'), /isn't a legal move or slide here/);
  assert.equal(game.elements.typeInput.value, 'Qh5', 'a refused entry stays for correcting');
  assert.equal(typed(game, 'nc3'), '"nc3" isn\'t a legal move or slide here.', 'piece letters are capitals, as in chess');
});

test('a typed promotion without its piece asks for the piece', () => {
  const game = startPage({ gap: 'e3' });
  setPosition(game, 'wK*a1 wP*d7 bK*h3', { gap: 'g5', toMove: 'w' });
  assert.equal(typed(game, 'd8'), '');
  assert.equal(showing(game.elements.promo), true);
  game.elements.promoChoices.children[1].onclick();   // the rook
  assert.equal(moves(game), '1. d8=R');
});

test('typing is refused politely when there is no game to type into', () => {
  const game = loadPage();
  assert.equal(typed(game, 'e4'), 'Start a game first.');
});

// ---------- Promotion by slide (Rule B) ----------

test('the promotion prompt sits on the owner\'s side: Black\'s at the top, White\'s at the bottom', () => {
  const game = startPage({ gap: 'e3' });
  setPosition(game, 'wK*a8 wP*a2 bP*e3 bK*h8', { gap: 'e1', toMove: 'w' });
  clickGap(game); clickBlock(game, block('e3'));
  assert.equal(game.elements.promoTitle.textContent, 'Black chooses: your pawn on e1 promotes.');
  assert.equal(game.elements.promo.style.alignItems, 'flex-start');
});
