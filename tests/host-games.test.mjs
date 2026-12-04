// What a host can run on the game's board (the Reddit app's daily puzzle and daily
// challenge): a puzzle judged by the host instead of its answer tree, and a game against the
// computer at an exact level, reported action by action and never saved as the device's own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createGame, cardButtons, pressButton, FakeStorage } from './helpers/fake-page.mjs';
import { Match } from '../js/rules/match.js';
import { actionCode, apply, blockFromName } from '../js/rules/core.js';
import { chooseAction, hash } from '../js/bot/engine.js';

const built = JSON.parse(readFileSync(new URL('../assets/puzzles.json', import.meta.url), 'utf8'));
const byId = id => built.puzzles.find(p => p.id === id);
const settle = () => new Promise(resolve => setImmediate(resolve));

function page(storage) {
  const game = createGame(storage ? { storage } : {});
  game.puzzles.data = built;
  game.puzzles.delay = 0;
  return game;
}

// A judge in the page, built from the puzzle's tree (the server does the same with its own
// copy): the puzzle handed to the game has no tree
function treeJudge(id, log = []) {
  const full = byId(id);
  const { tree, ...puzzle } = full;
  const judge = {
    scored: true,
    step(code, at) {
      log.push({ step: code, at });
      let node = tree;
      for (let i = 0; i < at.line.length; i += 2) node = node.ok[at.line[i]].next;
      const ok = node.ok[code];
      if (ok) return Promise.resolve(ok.mate ? { result: 'solved', played: code, mistake: false, note: 'Judged elsewhere.' } : { result: 'right', played: code, reply: ok.reply, mistake: false });
      const wrong = node.wrong[code] || {};
      return Promise.resolve({ result: 'retry', played: code, reply: wrong.reply, message: 'Not this one.', mistake: true });
    },
    hint(at) { log.push({ hint: at.level }); return Promise.resolve(at.level === 1 ? { text: 'A push.' } : { text: 'Look at block g5.', block: 'g5' }); },
    solution(at) { log.push({ solution: at }); return Promise.resolve(['@g5a5']); },
  };
  return { puzzle, judge, log };
}

test('a judged puzzle: the judge decides each action; a wrong try is refuted, and Try again goes back', async () => {
  const storage = new FakeStorage();
  const game = page(storage);
  const { puzzle, judge, log } = treeJudge('push-mate');
  game.puzzles.start(puzzle, { daily: 5, judge });
  game.playTyped('Qf5+');
  assert.equal(game.puzzles.busy, true, 'the board waits for the judge');
  await settle();
  assert.equal(game.puzzles.current.mistakes, 1);
  assert.equal(game.match.actions.length, 2, 'the try and the judge\'s reply');
  assert.equal(game.elements.status.textContent, 'Not this one.');
  assert.deepEqual(log[0].at, { line: [], off: [], mine: [log[0].step], level: 1 });
  game.puzzles.retry();
  assert.equal(game.match.actions.length, 0);
  game.playTyped('@g5-a5');
  await settle();
  assert.equal(game.puzzles.current.solved, true);
  await settle();
  assert.equal(game.dialogManager.card.message, 'Judged elsewhere.', 'the explanation comes from the judge');
  assert.equal(storage.getItem('snpc.puzzles'), null, 'the judge keeps the result, not this device');
});

test('a judged mate in 2: the judge\'s reply is played, and the line goes with the next action', async () => {
  const game = page();
  const { puzzle, judge, log } = treeJudge('elevator');
  game.puzzles.start(puzzle, { judge });
  game.playTyped('@c1-c7=Q');
  await settle();
  assert.equal(game.match.actions.length, 2);
  assert.equal(actionCode(game.match.actions[1]), 'g8g7');
  game.playTyped('Qg4');
  await settle();
  assert.deepEqual(log[1].at.line, ['@c1c7q', 'g8g7']);
  assert.deepEqual(log[1].at.mine, ['@c1c7q', log[1].step]);
  assert.equal(game.puzzles.current.solved, true);
});

test('a judged puzzle\'s hints come from the judge, with the block marked', async () => {
  const game = page();
  const { puzzle, judge } = treeJudge('push-mate');
  game.puzzles.start(puzzle, { judge });
  game.puzzles.hint();
  await settle();
  assert.equal(game.elements.status.textContent, 'A push.');
  game.puzzles.hint();
  await settle();
  assert.equal(game.elements.status.textContent, 'Look at block g5.');
  assert.deepEqual(game.puzzles.current.hintMark, { block: blockFromName('g5') });
  assert.equal(game.puzzles.current.hints, 2);
});

test('an action the judge can\'t answer is taken back, with its message', async () => {
  const game = page();
  const { puzzle, judge } = treeJudge('push-mate');
  judge.step = () => Promise.reject(new Error('No connection. Check your network and try again.'));
  game.puzzles.start(puzzle, { judge });
  game.playTyped('@g5-a5');
  await settle();
  assert.equal(game.match.actions.length, 0);
  assert.equal(game.puzzles.busy, false);
  assert.equal(game.elements.status.textContent, 'No connection. Check your network and try again.');
});

test('after three misses a judged puzzle\'s solution comes from the judge and plays itself', async () => {
  const game = page();
  const { puzzle, judge, log } = treeJudge('push-mate');
  game.puzzles.start(puzzle, { judge });
  for (let i = 0; i < 3; i++) { game.puzzles.retry(); game.playTyped('Kb2'); await settle(); }
  assert.equal(game.puzzles.solutionAvailable, true);
  game.puzzles.showSolution();
  for (let i = 0; i < 4; i++) await settle();
  assert.equal(game.puzzles.current.solved, true);
  assert.equal(game.elements.status.textContent, 'The solution');
  assert.equal(log.filter(e => e.step).length, 3, 'the solution\'s own actions aren\'t judged');
});

test('a judged attempt carries on where it was left', () => {
  const game = page();
  const { puzzle, judge } = treeJudge('elevator');
  game.puzzles.start(puzzle, { judge, resume: { line: ['@c1c7q', 'g8g7'], off: [], mistakes: 1, hints: 1 } });
  assert.equal(game.match.actions.length, 2);
  assert.equal(game.puzzles.current.mistakes, 1);
  assert.equal(game.puzzles.current.hints, 1);
  game.puzzles.restart();
  assert.equal(game.match.actions.length, 2, 'while it counts, Restart keeps the line the judge accepted');
});

test('the website\'s daily puzzle waits for its start date', () => {
  const at = from => { const game = page(); game.puzzles.data = { ...built, daily: { from } }; return game.puzzles.dailyOn; };
  assert.equal(at('2999-01-01'), false);
  assert.equal(at('2020-01-01'), true);
  assert.equal(built.daily.from, '2027-01-01', 'the site starts with the Reddit app');
});

// ---------- A game the host runs ----------

const EXACT_LEVEL = { name: 'Daily', depth: 2, ms: 1e12, theirSlides: 'all', noise: 0 };

test('a game the host runs: the computer plays an exact level, every action is reported, nothing is kept for Resume', () => {
  const storage = new FakeStorage();
  const game = createGame({ storage });
  game.bot.sync = true;
  const seen = [];
  game.startHosted({ match: new Match({ gap: 'e3' }), side: 'b', level: EXACT_LEVEL, onAction: m => seen.push(m.actions.length) });
  assert.equal(game.opponent.kind, 'bot');
  assert.equal(game.opponent.canTakeBack, false);
  const move = game.match.legal.find(a => a.type === 'move');
  game.commit(move);
  assert.deepEqual(seen, [1, 2], 'the player\'s action, then the computer\'s');
  // The computer's reply is the one the exact level gives, with no clock and no chance
  const m = game.match, before = apply(m.start, m.actions[0], m.rules);
  const expected = chooseAction(before, { level: EXACT_LEVEL, rules: m.rules, history: [hash(m.start), hash(before)], now: () => 0, random: () => 0 });
  assert.equal(actionCode(m.actions[1]), actionCode(expected.action));
  assert.equal(storage.getItem('snpc.game'), null, 'not this device\'s saved game');
  assert.equal(storage.getItem('snpc.bot'), null);
  assert.equal(game.bot.answerDraw(), false, 'never takes a draw');
  game.resign();
  pressButton(game, 'Resign');
  assert.ok(game.over);
  assert.ok(!cardButtons(game).includes('Rematch'), 'no rematch of the host\'s game');
  game.showNewGameCard();
  assert.equal(game.hosted, null, 'a new game leaves it');
});
