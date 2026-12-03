// The computer opponent: the engine (js/bot/engine.js) and playing against it on the page
// (js/Bot.js). The proven puzzles are the engine's exam.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createGame, pressButton, cardButtons, clickSquare, FakeStorage } from './helpers/fake-page.mjs';
import { fromFEN } from '../js/rules/fen.js';
import { actionCode, startPosition, generate, positionKey } from '../js/rules/core.js';
import { chooseAction, LEVELS, setBook } from '../js/bot/engine.js';

const puzzles = JSON.parse(readFileSync(new URL('../assets/puzzles.json', import.meta.url), 'utf8')).puzzles;

// ---------- The engine ----------

test('Club solves every proven puzzle: mates by move, slide, push and promotion, and every defence', () => {
  for (const p of puzzles) {
    // Three times Club's second, so a busy machine (other tests running alongside) can't fail it;
    // a found mate ends the search at once, so this costs little
    const got = actionCode(chooseAction(fromFEN(p.fen), { level: 'club', ms: 3000 }).action);
    assert.ok(p.tree.ok[got], `${p.id}: played ${got}, wanted ${p.line[0]}`);
  }
});

test('Novice has a human blind spot: it forgets the opponent can slide', () => {
  // In "Step aside", chess's back-rank mate Rc8 looks like mate if you forget Black can slide
  const p = puzzles.find(x => x.id === 'step-aside');
  assert.equal(actionCode(chooseAction(fromFEN(p.fen), { level: 'novice', random: () => 0.5 }).action), 'c6c8');
});

test('the engine always plays a legal action, and keeps to its time', () => {
  const pos = startPosition('e3');
  const t = Date.now();
  const r = chooseAction(pos, { level: { ...LEVELS.club, ms: 200 } });
  assert.ok(Date.now() - t < 1500);
  assert.ok(generate(pos).some(a => actionCode(a) === actionCode(r.action)));
});

test('Strong plays from its opening book at once, varying among the near-best; the other levels search', () => {
  const pos = startPosition('e3');
  setBook({ rules: 'full-ko', positions: { [positionKey(pos)]: [['g1h3', 12], ['b1c3', 5], ['h2h4', -40]] } });
  try {
    const seen = new Set();
    for (const r of [0.1, 0.9]) {
      const got = chooseAction(pos, { level: 'strong', random: () => r });
      assert.equal(got.book, true);
      seen.add(actionCode(got.action));
    }
    assert.deepEqual([...seen].sort(), ['b1c3', 'g1h3'], 'both near-best book actions, never the poor one');
    assert.notEqual(chooseAction(pos, { level: { ...LEVELS.club, ms: 50 } }).book, true);
    // A book for other rules is ignored
    setBook({ rules: 'classic', positions: { [positionKey(pos)]: [['h2h4', 0]] } });
    assert.notEqual(chooseAction(pos, { level: { ...LEVELS.strong, ms: 50 } }).book, true);
  } finally { setBook(null); }
});

// ---------- Playing against it ----------

function botPage(storage) {
  const game = createGame(storage ? { storage } : {});
  game.bot.sync = true;
  game.bot.ms = 40;
  return game;
}

test('Play vs computer: choose a level and a colour; as Black the board turns and the computer moves first', () => {
  const game = botPage();
  game.start();
  pressButton(game, 'Play vs computer');
  assert.deepEqual(cardButtons(game), ['Novice: forgets you can slide', 'Casual: misses your long pushes', 'Club: sees everything', 'Strong: thinks deepest', 'Back']);
  pressButton(game, 'Club');
  assert.deepEqual(cardButtons(game), ['White', 'Black', 'Random', 'Back']);
  pressButton(game, 'Black');
  assert.equal(game.renderer.flipped, true, 'the player sits at the bottom');
  assert.equal(game.match.actions.length, 1, 'the computer, playing White, has moved');
  assert.equal(game.toMove, 'b');
  assert.equal(game.elements.phaseBelow.textContent, 'White · Club (computer)');
  assert.equal(game.elements.phaseAbove.textContent, 'Black · you');
  // The player moves; the computer answers at once
  const move = game.match.legal.find(a => a.type === 'move');
  game.commit(move);
  assert.equal(game.match.actions.length, 3);
  assert.equal(game.toMove, 'b');
});

test('as White, the player moves first; Undo takes back the move and the reply', () => {
  const game = botPage();
  game.applySetting('takebacks', true);
  game.start();
  pressButton(game, 'Play vs computer');
  pressButton(game, 'Novice');
  pressButton(game, 'White');
  assert.equal(game.renderer.flipped, false);
  assert.equal(game.match.actions.length, 0, 'the player moves first');
  clickSquare(game, 'd2'); clickSquare(game, 'd4');
  assert.equal(game.match.actions.length, 2, 'the computer answered');
  game.takeBack();
  assert.equal(game.match.actions.length, 0, 'both came off');
  assert.equal(game.toMove, 'w');
});

test('the computer declines a draw unless it thinks it is worse, and resigns a hopeless game', () => {
  const game = botPage();
  game.start();
  pressButton(game, 'Play vs computer');
  pressButton(game, 'Club');
  pressButton(game, 'White');
  game.bot.lastScore = 0;
  game.offerDraw();
  assert.equal(game.over, false, 'declined');
  game.bot.lastScore = -400;
  game.offerDraw();
  assert.equal(game.draw, true, 'accepted when it is worse');
  // Resigning: three of its turns running judged hopeless
  const g2 = botPage();
  g2.start(); pressButton(g2, 'Play vs computer'); pressButton(g2, 'Club'); pressButton(g2, 'White');
  const wake = g2.bot.wake;
  g2.bot.wake = () => {}; // hold the reply, so it is the computer's turn
  clickSquare(g2, 'd2'); clickSquare(g2, 'd4');
  g2.bot.wake = wake;
  g2.bot.lowTurns = 2;
  g2.bot.thinking = true;
  g2.bot.play({ action: g2.match.legal[0], score: -5000 });
  assert.equal(g2.winner, 'w', 'Black (the computer) resigned');
});

test('in its Web Worker, the computer answers every turn, not just the first', async () => {
  // A stand-in for the browser's Worker: the real engine, answering later, as a worker does
  const { RULESETS } = await import('../js/rules/record.js');
  let workers = 0;
  globalThis.Worker = class {
    constructor() { workers++; }
    postMessage(m) {
      setTimeout(() => {
        const r = chooseAction(m.position, { level: { ...LEVELS[m.level], ms: 40 }, rules: RULESETS[m.rulesId], history: m.history });
        this.onmessage({ data: { id: m.id, action: r.action, score: r.score } });
      }, 5);
    }
  };
  try {
    const game = createGame({});
    game.bot.pace = [0, 0];
    game.start();
    pressButton(game, 'Play vs computer'); pressButton(game, 'Club'); pressButton(game, 'Black');
    const myTurn = () => new Promise((resolve, reject) => {
      const t = Date.now();
      const poll = () => (game.toMove === 'b' && !game.bot.thinking ? resolve() : Date.now() - t > 3000 ? reject(new Error('the computer never answered')) : setTimeout(poll, 5));
      poll();
    });
    for (let turn = 0; turn < 4; turn++) {
      await myTurn();
      game.commit(game.match.legal.find(a => a.type === 'move'));
    }
    await myTurn();
    assert.equal(game.match.actions.length, 9, 'five answers from the computer, four moves from the player');
    assert.equal(workers, 1, 'one worker for the whole game');
  } finally { delete globalThis.Worker; }
});

test('a saved game against the computer resumes against the same computer', () => {
  const storage = new FakeStorage();
  storage.setItem('snpc.coachSeen', '1');
  const game = botPage(storage);
  game.start();
  pressButton(game, 'Play vs computer'); pressButton(game, 'Casual'); pressButton(game, 'White');
  clickSquare(game, 'd2'); clickSquare(game, 'd4'); // legal whichever gap was drawn
  const later = botPage(storage);
  later.start();
  pressButton(later, 'Resume');
  assert.equal(later.bot.active, true);
  assert.equal(later.bot.opponent.level, 'casual');
  assert.equal(later.bot.opponent.side, 'b');
  // A new two-player game ends it
  later.showNewGameCard();
  pressButton(later, 'Start');
  assert.equal(later.bot.active, false);
});
