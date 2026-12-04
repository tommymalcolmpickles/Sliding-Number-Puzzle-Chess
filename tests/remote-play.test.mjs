// Online play as the page sees it: two real Games on two fake pages, each given a session to
// the same in-memory server (js/opponents/FakeSession.js), which referees with the real rules.
// The server is the truth: the board follows its snapshots, the player's own action shows at
// once and is taken back if refused, and nobody acts for the other side.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGame, pressButton, cardButtons, clickSquare, clickGap, clickBlock, showing } from './helpers/fake-page.mjs';
import { FakeServer } from '../js/opponents/FakeSession.js';
import { createMemoryPlatform, createMemoryStorage } from '../js/platform/memory.js';
import ClockView, { formatLive, formatDays, perMove } from '../js/ClockView.js';
import { makePosition } from '../js/rules/core.js';

// Lets every answer and message in flight arrive
const settle = async () => { for (let i = 0; i < 12; i++) await new Promise(r => setImmediate(r)); };

const page = () => createGame({ platform: createMemoryPlatform({ storage: createMemoryStorage({ coachSeen: '1' }) }) });

/** A server and the games of White, Black and (if asked) a spectator, all following it. */
function online(options = {}, { spectator = false } = {}) {
  const server = new FakeServer(options);
  const white = page(), black = page();
  white.startOnline(server.session('w'));
  black.startOnline(server.session('b'));
  const watcher = spectator ? page() : null;
  if (watcher) watcher.startOnline(server.session(null));
  return { server, white, black, watcher };
}

const status = g => g.elements.status.textContent;
// Clock texts keep each number with its word by a no-break space
const words = text => text.replace(/ /g, ' ');
const toast = g => g.elements.toast.textContent;
const codes = g => g.match.actions.length;
const BLOCK = { e1: { sr: 3, sc: 2 }, e3: { sr: 2, sc: 2 }, e5: { sr: 1, sc: 2 }, e7: { sr: 0, sc: 2 }, a7: { sr: 0, sc: 0 }, a5: { sr: 1, sc: 0 } };
const slide = (g, block) => { clickGap(g); clickBlock(g, BLOCK[block]); };
const move = (g, from, to) => { clickSquare(g, from); clickSquare(g, to); };
// The draw warning (a repeated position) is confirmed, as a player would
const confirmWarning = g => { if (showing(g.elements.warnDlg)) g.elements.warnConfirm.onclick(); };
const menu = g => { g.showMenu(); const b = cardButtons(g); g.dialogManager.closeCard(); return b; };
const choosePiece = (g, letter) => g.elements.promoChoices.children['qrbn'.indexOf(letter)].onclick();

test('two players online: names, ratings, whose move, the board turned for Black, and actions both ways', async () => {
  const { server, white, black } = online();
  await settle();
  assert.equal(white.elements.phaseBelow.textContent, 'alice');
  assert.equal(white.elements.phaseAbove.textContent, 'bob');
  assert.equal(white.elements.ratingWhite.textContent, '1200');
  assert.equal(white.elements.ratingBlack.textContent, '1250?', 'a provisional rating is marked');
  assert.equal(white.elements.ratingBlack.hidden, false);
  assert.equal(white.elements.modeLabel.textContent, 'Live · 5+5 · rated');
  assert.equal(status(white), 'Your move');
  assert.equal(status(black), 'alice to move');
  assert.equal(white.elements.app.classList.contains('flipped'), false);
  assert.equal(black.elements.app.classList.contains('flipped'), true, 'Black sits at the bottom');
  assert.equal(white.localSide, 'w');
  assert.equal(black.localSide, 'b');

  move(white, 'd2', 'd4');
  assert.equal(codes(white), 1, 'shown at once');
  await settle();
  assert.equal(codes(black), 1, 'played on the other device');
  assert.equal(server.match.actions.length, 1);
  assert.equal(black.elements.announce.textContent, 'alice played d4.');
  assert.equal(status(black), 'Your move');
  assert.equal(status(white), 'bob to move');

  // A slide by Black: e5 down into the gap at e3
  slide(black, 'e5');
  await settle();
  assert.equal(codes(white), 2);
  assert.equal(white.lastMoveSlide.sr, 1, 'the slide is marked on the other board too');
  assert.deepEqual(server.requests.map(r => [r.side, r.kind, r.args.join(' ')]), [['w', 'action', '0 d2d4'], ['b', 'action', '1 @e5e3']]);
  // No saving of an online game as this device's own
  assert.equal(white.storage.get('game'), null);
  // The record names the players and the game
  const record = white.notation.fullRecord();
  assert.match(record, /\[White "alice"\]/);
  assert.match(record, /\[Black "bob"\]/);
  assert.match(record, /\[Event "Rated live game \(5\+5\)"\]/);
});

test('a whole game to checkmate: both devices end it, keep it, and show the rating change', async () => {
  const position = makePosition({ pieces: 'wK*a1 wR*d1 bK*h8 bP*g7 bP*h7', gap: 'a5', toMove: 'w' });
  const { white, black } = online({ position });
  await settle();
  const sounds = { w: [], b: [] };
  white.audioManager.playEnd = o => sounds.w.push(o);
  black.audioManager.playEnd = o => sounds.b.push(o);
  move(white, 'd1', 'd8');
  await settle();
  for (const g of [white, black]) {
    assert.ok(g.over);
    assert.equal(g.dialogManager.card.kind, 'end');
    assert.equal(g.dialogManager.card.title, 'Checkmate: alice wins');
  }
  assert.deepEqual(sounds, { w: ['win'], b: ['loss'] }, 'each player hears their own outcome');
  assert.equal(status(black), 'Checkmate: alice wins');
  // Past games: kept on each device, with the opponent's name
  assert.equal(white.archive.list()[0].black, 'bob');
  assert.equal(white.archive.list()[0].mode, 'online');
  assert.equal(black.archive.list()[0].black, 'You');
  assert.equal(white.pastGameLabel(white.archive.list()[0]).includes('vs bob · You won'), true);
  // The rating change, under the end card's text
  const extras = white.elements.cardBody.children.find(c => c.className === 'end-extras');
  assert.ok(extras, 'the end card has the rating change');
  assert.equal(extras.children[0].textContent, 'Your rating: 1200 → 1208 (+8)');
  assert.ok(cardButtons(white).includes('Rematch'));
  assert.ok(!cardButtons(white).includes('Play from here'));
});

test('a promoting slide: the pawn\'s owner chooses on their own device, even on the other player\'s turn', async () => {
  const position = makePosition({ pieces: 'wK*a8 wP*a2 bP*e3 bK*h8', gap: 'e1', toMove: 'w' });
  const { server, white, black } = online({ position });
  await settle();
  slide(white, 'e3'); // Black's pawn rides down to e1
  assert.equal(showing(white.elements.promo), false, 'the slider is not asked');
  assert.ok(white.remote.pendingSlide);
  await settle();
  assert.equal(server.status, 'promo');
  assert.equal(status(white), 'bob is choosing a piece…');
  // White can do nothing meanwhile
  move(white, 'a2', 'a3');
  assert.equal(white.sel, null);
  assert.equal(white.playTyped('a3'), 'Finish the current choice first.');
  // Black is asked, though it is still White's turn on the board
  assert.equal(showing(black.elements.promo), true);
  assert.equal(black.elements.promoTitle.textContent, 'You choose: your pawn on e1 promotes.');
  assert.equal(status(black), 'Choose a piece for your pawn');
  choosePiece(black, 'n');
  assert.equal(codes(black), 1, 'the choice shows at once');
  await settle();
  assert.equal(server.status, 'active');
  assert.deepEqual(server.requests.map(r => [r.side, r.kind, r.args.join(' ')]), [['w', 'action', '0 @e3e1'], ['b', 'promo', '0 n']]);
  for (const g of [white, black]) {
    assert.equal(codes(g), 1);
    assert.equal(g.board.pieceAt({ r: 7, c: 4 }).t, 'n', 'a black knight on e1');
    assert.equal(g.pending, null);
    assert.match(g.notation.texts[0], /=e1N/);
  }
  assert.equal(status(black), 'Your move');
});

test('a promoting slide of the slider\'s own pawn: the slider chooses, and the action carries the piece', async () => {
  const position = makePosition({ pieces: 'wK*a1 wP*e6 bK*h3', gap: 'e7', toMove: 'w' });
  const { server, white, black } = online({ position });
  await settle();
  slide(white, 'e5');
  assert.equal(showing(white.elements.promo), true, 'White chooses for White\'s pawn');
  choosePiece(white, 'r');
  await settle();
  assert.deepEqual(server.requests.map(r => [r.kind, r.args.join(' ')]), [['action', '0 @e5e7r']]);
  assert.equal(showing(black.elements.promo), false);
  for (const g of [white, black]) assert.equal(g.board.pieceAt({ r: 0, c: 4 }).t, 'r');
});

test('a refused action is taken back, with the server\'s message', async () => {
  const { server, white, black } = online();
  await settle();
  const real = server.action.bind(server);
  server.action = (...args) => {
    server.action = real;
    throw Object.assign(new Error('The game is busy. Please try again.'), { status: 503, snapshot: server.snapshot() });
  };
  move(white, 'd2', 'd4');
  assert.equal(codes(white), 1, 'shown at once');
  await settle();
  assert.equal(codes(white), 0, 'taken back');
  assert.equal(toast(white), 'The game is busy. Please try again.');
  assert.equal(status(white), 'Your move');
  assert.equal(codes(black), 0);
  // And the next try goes through
  move(white, 'd2', 'd4');
  await settle();
  assert.equal(codes(black), 1);
});

test('old, repeated and out-of-order snapshots: the newest wins, and an action is played once', async () => {
  const { server, white, black, watcher } = online({}, { spectator: true });
  await settle();
  server.hold();
  move(white, 'd2', 'd4');
  await settle();                     // the answer reaches White; the messages are held
  server.action('b', 1, 'd7d5');      // Black's reply, straight to the server
  assert.equal(codes(watcher), 0);
  server.release({ order: 'reverse', repeat: true });
  await settle();
  for (const g of [white, black, watcher]) {
    assert.equal(codes(g), 2, 'two actions');
    assert.equal(g.remote.snap.v, server.v);
    assert.equal(g.notation.texts.length, 2);
  }
  // A snapshot from before the player's own request doesn't take the action back
  server.hold();
  server.draw('b', 'offer');          // the server moves on (v+1) without White's next action
  move(white, 'b1', 'c3');
  assert.equal(codes(white), 3);
  server.release();                    // the older news arrives first
  assert.equal(codes(white), 3, 'still shown');
  await settle();
  assert.equal(codes(white), 3);
  assert.equal(codes(black), 3);
});

test('on the other player\'s turn, and when watching, nothing can be played', async () => {
  const { server, white, black, watcher } = online({}, { spectator: true });
  await settle();
  for (const g of [black, watcher]) {
    // Board taps: a piece isn't selected; the status line says whose turn it is
    clickSquare(g, 'd2');
    assert.equal(g.sel, null);
    clickSquare(g, 'd7');
    assert.equal(g.sel, null);
    // The Move | Slide switch
    assert.equal(g.elements.modeSlide.disabled, true);
    clickGap(g);
    g.setMode('slide');
    assert.equal(g.mode, 'move');
    // Typed moves
    assert.notEqual(g.playTyped('d4'), '');
    assert.equal(codes(g), 0);
  }
  assert.equal(black.bannerNote, 'alice to move. You play Black.');
  assert.equal(black.playTyped('d5'), 'It\'s not your turn.');
  assert.equal(watcher.bannerNote, 'You\'re watching this game.');
  assert.equal(watcher.playTyped('d4'), 'You\'re watching this game.');
  assert.equal(server.requests.length, 0, 'nothing was sent');
  // The Menu: a player may resign on either turn; a spectator has nothing to do with the game
  assert.ok(menu(black).includes('Resign'));
  assert.ok(menu(black).includes('Offer draw'));
  assert.ok(!menu(watcher).includes('Resign'));
  assert.ok(!menu(watcher).includes('Offer draw'));
  assert.ok(!menu(white).includes('Past games'), 'no puzzles or past games in the middle of an online game');
  // Take back doesn't exist online
  white.settings.set('takebacks', true);
  white.redraw();
  assert.equal(white.elements.takeBack.style.display, 'none');
  // The spectator's status and label (once the note about watching has gone)
  watcher.bannerNote = null;
  watcher.redraw();
  assert.equal(status(watcher), 'alice to move');
  assert.match(watcher.elements.modeLabel.textContent, /^Watching · /);
  assert.equal(watcher.elements.app.classList.contains('flipped'), false);
});

test('a draw claim is offered only to the player to move, and the server ends the game', async () => {
  const { server, white, black } = online();
  await settle();
  const knights = [[white, 'b1', 'c3'], [black, 'b8', 'c6'], [white, 'c3', 'b1'], [black, 'c6', 'b8']];
  for (let round = 0; round < 2; round++) {
    for (const [g, from, to] of knights) { move(g, from, to); confirmWarning(g); await settle(); }
  }
  assert.equal(codes(white), 8);
  assert.deepEqual(white.claims, ['threefold repetition']);
  assert.equal(white.elements.claimDraw.style.display, '');
  assert.deepEqual(black.claims, [], 'not Black\'s turn');
  assert.equal(black.elements.claimDraw.style.display, 'none');
  black.claimDraw();
  await settle();
  assert.equal(server.status, 'active', 'nothing sent for Black');
  white.claimDraw();
  await settle();
  assert.deepEqual(server.requests.at(-1).args, ['claim', 'threefold']);
  for (const g of [white, black]) assert.equal(g.dialogManager.card.title, 'Draw: threefold repetition claimed');
});

test('draw offers both ways: declined, then accepted', async () => {
  const { white, black } = online();
  await settle();
  move(white, 'd2', 'd4');
  await settle();
  // White offers on Black's turn
  pressMenu(white, 'Offer draw');
  await settle();
  assert.equal(status(white), 'bob to move · Draw offered');
  assert.equal(black.dialogManager.card.kind, 'online-draw-offer');
  assert.equal(black.dialogManager.card.title, 'alice offers a draw');
  assert.deepEqual(cardButtons(black), ['Accept', 'Decline']);
  black.dialogManager.closeCard();
  // Closed, the offer is still in the Menu
  pressMenu(black, 'Answer alice\'s draw offer');
  pressButton(black, 'Decline');
  await settle();
  assert.equal(toast(white), 'bob declined the draw.');
  assert.equal(status(white), 'bob to move');
  // Black offers; White accepts
  pressMenu(black, 'Offer draw');
  await settle();
  assert.equal(white.dialogManager.card.title, 'bob offers a draw');
  pressButton(white, 'Accept');
  await settle();
  for (const g of [white, black]) {
    assert.ok(g.over);
    assert.equal(g.dialogManager.card.title, 'Draw: agreed');
  }
});

function pressMenu(g, label) {
  g.showMenu();
  pressButton(g, label);
}

test('resigning on the other player\'s turn, then a rematch through the server', async () => {
  const { server, white, black } = online();
  await settle();
  move(white, 'd2', 'd4');
  await settle();
  move(black, 'd7', 'd5');
  await settle();
  // White's turn: Black resigns
  pressMenu(black, 'Resign');
  assert.equal(black.dialogManager.card.title, 'Resign this game?');
  pressButton(black, 'Resign');
  await settle();
  for (const g of [white, black]) assert.equal(g.dialogManager.card.title, 'bob resigned: alice wins');
  assert.equal(server.match.result.reason, 'resignation');
  // Rematch: offered from the end card, accepted on the other device; the host opens the new game
  const opened = [];
  white.on('rematch', e => opened.push(['w', e.id]));
  black.on('rematch', e => opened.push(['b', e.id]));
  pressButton(white, 'Rematch');
  await settle();
  assert.equal(black.dialogManager.card.kind, 'rematch-offer');
  assert.equal(black.dialogManager.card.title, 'alice wants a rematch');
  pressButton(black, 'Accept');
  await settle();
  assert.deepEqual(opened.sort(), [['b', 'game1r'], ['w', 'game1r']]);
});

test('abort before both have moved: no result, no rating change, nothing kept', async () => {
  const { white, black } = online();
  await settle();
  assert.ok(menu(white).includes('Abort game'));
  move(white, 'd2', 'd4');
  await settle();
  pressMenu(black, 'Abort game');
  pressButton(black, 'Abort');
  await settle();
  for (const g of [white, black]) {
    assert.equal(g.dialogManager.card.title, 'Game aborted');
    assert.equal(g.archive.list().length, 0);
    assert.ok(!cardButtons(g).includes('Rematch'));
  }
  assert.match(white.dialogManager.card.message, /no rating change/);
});

test('time: clocks in the players\' rows, a loss on time, and a timeout drawn because the other side can\'t mate', async () => {
  let now = 1_000_000;
  const { server, white, black } = online({ now: () => now });
  await settle();
  // Live clocks start after each side's first move
  assert.equal(white.elements.clockWhite.hidden, false);
  assert.equal(white.elements.clockWhite.textContent, '5:00');
  assert.equal(white.elements.clockWhite.classList.contains('running'), false);
  move(white, 'd2', 'd4'); await settle();
  move(black, 'd7', 'd5'); await settle();
  assert.equal(white.elements.clockWhite.classList.contains('running'), true);
  move(white, 'b1', 'c3'); await settle();
  assert.equal(black.elements.clockWhite.textContent, '5:05', 'the increment');
  assert.equal(black.elements.clockBlack.classList.contains('running'), true);
  now += 6 * 60 * 1000;
  server.expire();
  await settle();
  for (const g of [white, black]) assert.equal(g.dialogManager.card.title, 'bob ran out of time: alice wins');
  assert.equal(white.elements.clockBlack.textContent, '0:00');
  assert.equal(white.elements.clockBlack.classList.contains('running'), false);

  // Correspondence: days per move; a lone king can't mate, so running out is a draw
  const position = makePosition({ pieces: 'wK*a1 wQ*d1 bK*h8', gap: 'a5', toMove: 'w' });
  const corr = online({ id: 'corr1', mode: 'corr', position, now: () => now });
  await settle();
  assert.equal(corr.white.elements.modeLabel.textContent, '3 days a move · rated');
  assert.equal(words(corr.black.elements.clockWhite.textContent), '3 days');
  assert.equal(words(corr.black.elements.clockBlack.textContent), '3 days a move');
  now += 3 * 24 * 3600 * 1000 + 1;
  corr.server.expire();
  await settle();
  assert.equal(corr.black.dialogManager.card.title, 'Draw: alice ran out of time');
  assert.equal(corr.black.dialogManager.card.message, 'bob doesn\'t have the pieces left to give checkmate, so it\'s a draw.');
  // Clocks only online
  const local = page();
  local.redraw();
  assert.equal(local.elements.clockWhite.hidden, undefined, 'untouched in a local game (hidden by the page)');
});

test('the clocks count from the server\'s snapshot, corrected by its time, and write only what changes', () => {
  const writes = { w: 0, b: 0 };
  const el = side => {
    let text = '';
    return { hidden: true, classList: { toggle() {} }, get textContent() { return text; }, set textContent(v) { writes[side]++; text = v; } };
  };
  const white = el('w'), black = el('b');
  let device = 50_000; // this device's clock is 1 000 000 ms behind the server's
  const view = new ClockView({ white, black }, { now: () => device });
  const snap = { status: 'active', mode: 'live', tc: '5+5', clock: { w: 300_000, b: 290_000 }, clockAt: 1_000_000, running: 'w', now: 1_060_000 };
  view.show(snap);
  assert.equal(white.hidden, false);
  assert.equal(white.textContent, '4:00', '60 s have run since clockAt');
  assert.equal(black.textContent, '4:50');
  for (let i = 0; i < 9; i++) { device += 100; view.render(); }
  assert.deepEqual(writes, { w: 1, b: 1 }, 'nothing rewritten within the same second');
  device += 200;
  view.render();
  assert.equal(white.textContent, '3:59');
  assert.deepEqual(writes, { w: 2, b: 1 });
  view.stop();
  // The faces
  assert.equal(formatLive(9_440), '9.4');
  assert.equal(formatLive(65_000), '1:05');
  assert.equal(formatLive(3_725_000), '1:02:05');
  assert.equal(formatLive(-5), '0:00');
  assert.equal(words(formatDays((2 * 24 + 4) * 3600_000 + 5)), '2 days 4 hours');
  assert.equal(formatDays(5 * 3600_000 + 12 * 60_000), '5 hours 12 minutes', 'wraps only between the parts');
  assert.equal(words(formatDays(35 * 60_000)), '35 minutes');
  assert.equal(words(formatDays(30_000)), 'under a minute');
  assert.equal(words(perMove('d1')), '1 day a move');
  // Low time
  view.show({ ...snap, clock: { w: 15_000, b: 290_000 }, clockAt: 1_060_000 });
  assert.equal(view.face('w').low, true);
  assert.equal(view.face('b').low, false);
  view.hide();
  assert.equal(white.hidden, true);
});

test('a lost connection: "Reconnecting…", requests wait, and the game catches up', async () => {
  const { server, white, black } = online();
  await settle();
  const session = white.remote.session;
  session.disconnect();
  assert.equal(status(white), 'Your move · Reconnecting…');
  move(white, 'd2', 'd4');
  await settle();
  assert.equal(server.match.actions.length, 0, 'waiting');
  session.reconnect();
  await settle();
  assert.equal(status(white), 'bob to move');
  assert.equal(codes(black), 1);
  assert.equal(codes(white), 1);
});

test('looking back over the moves is only looking: news from the server brings the board back', async () => {
  const { white, black } = online();
  await settle();
  move(white, 'd2', 'd4'); await settle();
  move(black, 'd7', 'd5'); await settle();
  black.reviewAt(0);
  assert.ok(black.replay && black.replay.live);
  move(black, 'c8', 'f5'); // taps on a replay do nothing
  assert.equal(codes(black), 2);
  move(white, 'b1', 'c3'); await settle();
  assert.equal(black.replay, null, 'snapped back to the game');
  assert.equal(codes(black), 3);
  assert.equal(status(black), 'Your move');
});

test('leaving: New game asks the host first, or confirms and leaves the game', async () => {
  const { white, black } = online();
  await settle();
  move(white, 'd2', 'd4'); await settle();
  const asked = [];
  const off = white.on('new-game-request', e => asked.push(e.snapshot.id));
  white.askNewGame();
  assert.deepEqual(asked, ['game1'], 'the host decides');
  assert.ok(white.remote, 'still online');
  off();
  white.askNewGame();
  assert.equal(white.dialogManager.card.kind, 'confirm-leave');
  const left = [];
  white.on('left', () => left.push(true));
  pressButton(white, 'Leave');
  assert.equal(white.remote, null);
  assert.equal(left.length, 1);
  assert.equal(white.dialogManager.card.kind, 'new-game');
  assert.equal(white.elements.clockWhite.hidden, true, 'the clocks go with the game');
  assert.equal(white.elements.ratingWhite.hidden, true);
  // The game left behind goes on for the other player
  assert.ok(black.remote);
});
