// Past games: every finished game is kept in this browser (js/Archive.js), can be replayed
// from the Menu, downloaded as text records, and cleared.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGame, startPage, pressButton, cardButtons, clickSquare, FakeStorage } from './helpers/fake-page.mjs';
import { archive, MAX_GAMES } from '../js/Archive.js';
import { Match } from '../js/rules/match.js';
import { parseRecord, encodeGame } from '../js/rules/record.js';
import { fromFEN } from '../js/rules/fen.js';
import { actionCode } from '../js/rules/core.js';
import { readFileSync } from 'node:fs';

const puzzles = JSON.parse(readFileSync(new URL('../assets/puzzles.json', import.meta.url), 'utf8')).puzzles;

function resignAfterOneMove(game) {
  clickSquare(game, 'd2'); clickSquare(game, 'd4');
  game.resign();
  pressButton(game, 'Resign'); // Black resigns
}

test('a finished two-player game is kept once, named by colour, and shows in Past games', () => {
  const game = startPage();
  resignAfterOneMove(game);
  const list = archive.list();
  assert.equal(list.length, 1);
  assert.equal(list[0].white, 'White');
  assert.equal(list[0].mode, 'two players');
  assert.equal(list[0].result, '1-0');
  game.announceResult(); // shown again (the end card reopened): still one game
  assert.equal(archive.list().length, 1);
  game.showPastGames();
  const buttons = cardButtons(game);
  assert.match(buttons[0], /2 players · White won · 1 moves$/);
  assert.deepEqual(buttons.slice(1), ['Download all (1)', 'Clear history', 'Close']);
  // Tapping it replays it
  pressButton(game, buttons[0]);
  assert.ok(game.replay);
  assert.equal(game.replay.match.actions.length, 1);
});

test('a game against the computer names you and the computer, and says whether you won', () => {
  const game = createGame({});
  game.bot.sync = true; game.bot.ms = 30;
  game.start();
  pressButton(game, 'Play vs computer'); pressButton(game, 'Novice'); pressButton(game, 'White');
  clickSquare(game, 'd2'); clickSquare(game, 'd4');
  game.resign(); pressButton(game, 'Resign');
  const [g] = archive.list();
  assert.equal(g.white, 'You');
  assert.equal(g.black, 'Novice (computer)');
  assert.match(game.pastGameLabel(g), /vs Novice · You lost/);
  // The downloaded text is a record per game that reads back
  const text = archive.exportText();
  assert.match(text, /\[White "You"\]/);
  assert.match(text, /\[Black "Novice \(computer\)"\]/);
  const back = parseRecord(text);
  assert.equal(back.error, null);
  assert.equal(back.match.result.reason, 'resignation');
});

test('unfinished games are not kept; the same game is kept once; the newest are kept, up to a limit; clearing asks first', () => {
  const game = startPage();
  clickSquare(game, 'd2'); clickSquare(game, 'd4');
  assert.equal(archive.list().length, 0, 'not finished');
  // Many games: only the newest MAX_GAMES stay
  window.localStorage = new FakeStorage();
  for (let i = 0; i < MAX_GAMES + 5; i++) {
    const m = new Match({ gap: 'e3' });
    m.play(m.legal.find(a => a.type === 'move'));
    for (let k = 0; k < i % 7; k++) m.play(m.legal[k % m.legal.length]);
    m.resign(m.toMove);
    archive.add(m, { when: new Date(2026, 0, 1, 0, i) });
  }
  const list = archive.list();
  assert.ok(list.length <= MAX_GAMES);
  assert.ok(list.every((g, i) => !i || g.when <= list[i - 1].when), 'newest first');
  game.showPastGames();
  pressButton(game, 'Clear history');
  assert.equal(game.dialogManager.card.kind, 'confirm-clear');
  pressButton(game, 'Clear');
  assert.equal(archive.list().length, 0);
});

test('in a past game, step to any point and play on from there: two players, or the computer as either side', () => {
  const game = startPage();
  game.bot.sync = true; game.bot.ms = 30;
  clickSquare(game, 'd2'); clickSquare(game, 'd4');
  clickSquare(game, 'g8'); clickSquare(game, 'f6');
  game.resign(); pressButton(game, 'Resign');
  game.showPastGames();
  pressButton(game, cardButtons(game)[0]);
  assert.equal(game.elements.replayPlay.style.display, '', 'offered in a past game');
  // One step back: White's d4 played, Black to move
  game.replayGo(1);
  game.playFromHere();
  assert.deepEqual(cardButtons(game), ['Two players', 'Play vs computer', 'Back']);
  pressButton(game, 'Two players');
  assert.equal(game.replay, null);
  assert.equal(game.match.actions.length, 0, 'a new game');
  assert.equal(game.toMove, 'b', 'from the stepped position, Black to move');
  assert.equal(game.match.start.squares[35 + 0].t, 'p', 'the d4 pawn is there');
  // Again, against the computer: the player takes White, so the computer (Black) moves at once
  game.showPastGames();
  pressButton(game, cardButtons(game).find(l => / 2 players · /.test(l)));
  game.replayGo(1);
  game.playFromHere();
  pressButton(game, 'Play vs computer'); pressButton(game, 'Novice'); pressButton(game, 'White');
  assert.equal(game.bot.opponent.side, 'b');
  assert.equal(game.match.actions.length, 1, 'the computer, to move, has moved');
  assert.equal(game.toMove, 'w');
  assert.equal(game.renderer.flipped, false);
});

test('Play from here is not offered while looking back over the game in progress, nor at a finished position', () => {
  const game = startPage();
  clickSquare(game, 'd2'); clickSquare(game, 'd4');
  game.reviewAt(0);
  assert.ok(game.replay && game.replay.live);
  assert.equal(game.elements.replayPlay.style.display, 'none');
  // A checkmate (the first puzzle's answer), replayed at its end: nothing to play on from
  const p = puzzles.find(x => x.line.length === 1);
  const m = new Match({ position: fromFEN(p.fen) });
  m.play(m.legal.find(a => actionCode(a) === p.line[0]));
  assert.equal(m.result.reason, 'checkmate');
  game.openReplay(encodeGame(m));
  game.playFromHere();
  assert.notEqual(game.dialogManager.card && game.dialogManager.card.kind, 'play-from-here');
  // One step back, it can
  game.replayGo(0);
  game.playFromHere();
  assert.equal(game.dialogManager.card.kind, 'play-from-here');
});
