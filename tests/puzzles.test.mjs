// Puzzles: the proving tool (tools/puzzles.mjs), the file it builds, and solving one on the
// real page: the reply, a refuted try, hints on request, the turned board, the daily puzzle.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createGame, clickSquare, clickBlock, cardButtons, pressButton, startPage, FakeStorage } from './helpers/fake-page.mjs';
import { buildPuzzles, prove } from '../tools/puzzles.mjs';
import { fromFEN } from '../js/rules/fen.js';
import { generate, apply, actionCode, blockFromName } from '../js/rules/core.js';
import { isMate } from '../js/rules/solve.js';

const source = JSON.parse(readFileSync(new URL('../puzzles/source.json', import.meta.url), 'utf8'));
const built = JSON.parse(readFileSync(new URL('../assets/puzzles.json', import.meta.url), 'utf8'));

// ---------- The tool and the file ----------

test('assets/puzzles.json is the one the tool builds from puzzles/source.json (run npm run puzzles if not)', () => {
  assert.deepEqual(buildPuzzles(source), built);
});

test('every puzzle has exactly one first answer, and every accepted line ends as promised', () => {
  for (const p of built.puzzles) {
    const pos = fromFEN(p.fen);
    // One first answer; a slide that promotes the opponent's pawn is listed once per piece
    // they might choose (one decision), with their choice marked
    const answers = Object.keys(p.tree.ok);
    const decision = new Set(answers.map(c => c.replace(/[qrbn]+$/, '')));
    assert.equal(decision.size, 1, `${p.id}: one first answer`);
    if (answers.length > 1) assert.equal(answers.filter(c => p.tree.ok[c].pick).length, 1, `${p.id}: the opponent's choice is marked`);
    // Walk every accepted line to its end
    const walk = (pos, node) => {
      for (const [code, next] of Object.entries(node.ok)) {
        const a = generate(pos).find(x => actionCode(x) === code);
        assert.ok(a, `${p.id}: ${code} is legal`);
        const after = apply(pos, a);
        if (next.mate) { assert.ok(isMate(after), `${p.id}: ${code} mates`); continue; }
        if (next.safe) continue;
        const r = generate(after).find(x => actionCode(x) === next.reply);
        assert.ok(r, `${p.id}: the reply ${next.reply} is legal`);
        walk(apply(after, r), next.next);
      }
      // Every other legal action is answered
      for (const a of generate(pos)) assert.ok(node.ok[actionCode(a)] || node.wrong[actionCode(a)], `${p.id}: ${actionCode(a)} is covered`);
    };
    walk(pos, p.tree);
  }
});

test('the tool refuses a puzzle with two answers, or none', () => {
  // Queen and rook against a cornered king: four different mates
  const twoAnswers = prove({ position: 'bK*a1 wK*g2 wQ*e2 wR*c3', gap: 'c1', goal: 'mate 1' });
  assert.match(twoAnswers.problems.join(), /first actions work/);
  const none = prove({ position: 'wK*a1 wN*b1 bK*h8', gap: 'e3', goal: 'mate 1' });
  assert.match(none.problems.join(), /no forced mate/);
  // One way forward at every step: here the second move can be any of three pushes
  const twoFinishes = prove({ fen: '**5k/**6/3K2P1/8/8/8/8/8 w - - - - 0 1', goal: 'mate 2' });
  assert.match(twoFinishes.problems.join(), /at move 2, 3 actions mate/);
});

test('puzzles are tagged with what makes them this variant\'s own', () => {
  const tags = id => built.puzzles.find(p => p.id === id).tags;
  assert.deepEqual(tags('push-mate'), ['kidnap', 'ko-lock', 'mate-by-slide', 'push']);
  assert.ok(tags('elevator').includes('elevator'));
});

// ---------- Solving on the page ----------

function puzzlePage(data = built, { storage } = {}) {
  const game = createGame(storage ? { storage } : {});
  game.puzzles.data = data;
  game.puzzles.delay = 0; // the game replies at once
  return game;
}
const byId = id => built.puzzles.find(p => p.id === id);

test('a puzzle puts its position on the board; the status line says what to find', () => {
  const game = puzzlePage();
  game.puzzles.start(byId('elevator'));
  assert.equal(game.elements.status.textContent, 'White to play · Mate in 2');
  assert.equal(game.elements.puzzleBar.hidden, false);
  assert.equal(game.elements.puzzleTitle.textContent, 'The elevator');
  assert.equal(game.elements.puzzleHint.hidden, false, 'a hint is on offer, never shown unasked');
  assert.equal(game.elements.puzzleSolution.hidden, true, 'no solution before three misses');
});

test('a puzzle opened from the New game card shows its gap and takes actions at once', () => {
  const game = puzzlePage();
  game.start(); // the New game card, with the gap held back until Start
  pressButton(game, 'Puzzles');
  game.dialogManager.closeCard();
  game.puzzles.start(byId('push-mate'));
  assert.equal(game.revealing, false, 'the gap is drawn');
  assert.equal(game.isLocked(), false);
  assert.equal(game.playTyped('@g5-a5'), '');
  assert.equal(game.puzzles.current.solved, true);
});

test('the right first action is answered by the game, then the mate solves the puzzle', () => {
  const storage = new FakeStorage();
  const game = puzzlePage(built, { storage });
  game.puzzles.start(byId('elevator'));
  game.playTyped('@c1-c7=Q');
  // The game replied with its longest defence: ko forbids pushing the column back, so the king runs
  assert.equal(game.match.actions.length, 2);
  assert.equal(actionCode(game.match.actions[1]), 'g8g7');
  assert.equal(game.elements.status.textContent, 'White to play · Mate in 2');
  game.playTyped('Qg4');
  assert.equal(game.puzzles.current.solved, true);
  assert.equal(game.elements.status.textContent, 'Solved!');
  assert.deepEqual(cardButtons(game), ['Next puzzle', 'Play it again', 'All puzzles', 'View board']);
  assert.ok(JSON.parse(storage.getItem('snpc.puzzles')).solved.elevator, 'remembered as solved');
  assert.equal(storage.getItem('snpc.game'), null, 'a puzzle never takes the place of a saved game');
});

test('a wrong try is refuted on the board, and stays until the player presses Try again', () => {
  const game = puzzlePage();
  game.puzzles.start(byId('push-mate'));
  game.playTyped('Qf5+'); // not mate: the pawn takes
  assert.equal(game.puzzles.current.mistakes, 1);
  assert.equal(game.match.actions.length, 2, 'the try and its refutation stay on the board');
  assert.equal(game.elements.status.textContent, 'Black answers gxf5, and escapes.');
  assert.equal(game.elements.puzzleRetry.hidden, false);
  assert.equal(game.elements.puzzleHint.hidden, true, 'no hint while the refutation is on show');
  game.puzzles.retry();
  assert.equal(game.match.actions.length, 0, 'back to the puzzle\'s position');
  assert.equal(game.elements.status.textContent, 'White to play · Mate in 1');
  assert.equal(game.elements.puzzleRetry.hidden, true);
  game.playTyped('@g5-a5');
  assert.equal(game.puzzles.current.solved, true);
});

test('a slower win is welcomed as a solution, not counted as a miss, then the faster one is asked for', () => {
  const game = puzzlePage();
  game.puzzles.start(byId('step-aside'));
  let said = '';
  const say = game.puzzles.say.bind(game.puzzles);
  game.puzzles.say = text => { said = text; say(text); };
  game.playTyped('Rc8+'); // chess's back-rank mate: here Black slides out, but it still wins in 3
  assert.equal(said, 'Black slid 3 blocks down (@a7-a1), taking its king out of the line, from a8 to a6. Your move does win, just not in one move. Well found! The mate in 1 is somewhere else.');
  assert.equal(game.puzzles.current.mistakes, 0, 'not a miss');
  assert.equal(game.elements.status.textContent, said, 'the message stays until the player acts');
  game.playTyped('@a7-a1'); // typing is trying again: the position comes back, then the answer
  assert.equal(game.match.actions.length, 1);
  assert.equal(game.puzzles.current.solved, true);
});

test('off the line, the player plays all their moves, the game defends, and the verdict comes at the end', () => {
  const game = puzzlePage();
  game.puzzles.start(byId('elevator'));
  game.playTyped('@c3-c7=Q'); // lifts the pawn too, but leaves the gap on c3
  assert.equal(game.puzzles.current.waiting, false, 'no verdict yet: one move left');
  assert.equal(actionCode(game.match.actions[1]), 'g8g7', 'Black defends');
  assert.equal(game.elements.status.textContent, 'White to play · your last move');
  assert.equal(game.elements.puzzleRetry.hidden, false, 'Try again is there all along');
  assert.equal(game.elements.puzzleHint.hidden, true, 'hints belong to the puzzle\'s line');
  game.playTyped('Qg4+');
  assert.equal(actionCode(game.match.actions[3]), '@g3c3', 'Black slides the queen\'s block away');
  assert.equal(game.puzzles.current.waiting, true);
  assert.equal(game.elements.status.textContent, 'Black slid 2 blocks left (@g3-c3), taking your queen with it, from g4 to e4. Your line does win, just not in 2 moves. Well found! The mate in 2 is somewhere else.');
  assert.equal(game.puzzles.current.mistakes, 0, 'a slower win is not a miss');
  game.puzzles.retry();
  assert.equal(game.match.actions.length, 0);
  game.playTyped('@c1-c7=Q'); game.playTyped('Qg4');
  assert.equal(game.puzzles.current.solved, true);
});

test('an escape by slide is explained by what it did: king carried off, attacker carried off, or the gap in the way', async () => {
  const { generate, apply, actionCode } = await import('../js/rules/core.js');
  const game = puzzlePage();
  const after = (id, code) => { const pos = fromFEN(byId(id).fen); return apply(pos, generate(pos).find(a => actionCode(a) === code)); };
  // Black is checked by the rook and slides its own king out of the line
  assert.equal(game.puzzles.explain(after('step-aside', 'c6c8'), '@a7a1', 'answers'), 'Black slid 3 blocks down (@a7-a1), taking its king out of the line, from a8 to a6');
  // White is checked by the queen and slides the gap onto f2, between the queen and its king
  assert.equal(game.puzzles.explain(after('kidnapped', 'f3e3'), '@e1c1', 'answers'), 'White slid the e1 block left (@e1-c1), moving the gap between your queen and its king: nothing attacks through the gap');
  // A move is simply named
  assert.equal(game.puzzles.explain(after('push-mate', 'f4f5'), 'g6f5', 'answers'), 'Black answers gxf5');
});

test('when the player\'s slide promotes the opponent\'s pawn, the game chooses the piece for them', () => {
  const game = puzzlePage();
  game.puzzles.start(byId('a-gift-on-a1'));
  let asked = false;
  game.promotionManager.ask = () => { asked = true; };
  game.setMode('slide');
  clickBlock(game, { sr: 2, sc: 0 }); // the a3 block, pushed down into the gap at a1
  if (!game.match.actions.length) clickBlock(game, { sr: 2, sc: 0 }); // a touch screen confirms
  assert.equal(asked, false, 'the player is not asked to choose for Black');
  assert.equal(actionCode(game.match.actions[0]), '@a3a1q', 'Black\'s choice, from the answer tree');
  assert.equal(actionCode(game.match.actions[1]), 'b2a2', 'and Black\'s only move');
  game.playTyped('Qxa1');
  assert.equal(game.puzzles.current.solved, true);
});

test('Restart puts the puzzle back at its first position, at any time, even once solved', () => {
  const game = puzzlePage();
  game.puzzles.start(byId('elevator'));
  assert.equal(game.elements.puzzleRestart.hidden, true, 'nothing to restart yet');
  game.playTyped('@c1-c7=Q');
  assert.equal(game.elements.puzzleRestart.hidden, false);
  game.puzzles.restart();
  assert.equal(game.match.actions.length, 0);
  assert.equal(game.elements.status.textContent, 'White to play · Mate in 2');
  game.playTyped('@c1-c7=Q'); game.playTyped('Qg4');
  assert.equal(game.puzzles.current.solved, true);
  pressButton(game, 'Play it again');
  assert.equal(game.puzzles.current.solved, false);
  assert.equal(game.match.actions.length, 0);
});

test('every wrong try has an answer: a refutation, stalemate, or a slower win', () => {
  for (const p of built.puzzles) {
    const walk = node => {
      for (const [code, w] of Object.entries(node.wrong)) assert.ok(w.reply || w.stalemate || w.wins, `${p.id}: ${code}`);
      for (const ok of Object.values(node.ok)) if (ok.next) walk(ok.next);
    };
    walk(p.tree);
  }
});

test('a defence: a wrong try is met by the mate it allowed; the one escape solves it', () => {
  const game = puzzlePage();
  const p = byId('build-a-wall');
  game.puzzles.start(p);
  assert.equal(game.elements.status.textContent, 'White to play · Escape the mate');
  let said = '';
  const say = game.puzzles.say.bind(game.puzzles);
  game.puzzles.say = text => { said = text; say(text); };
  game.playTyped(Object.keys(p.tree.wrong)[0]);
  assert.match(said, /^Black answers .+: mate\.$/);
  game.puzzles.retry();
  assert.equal(game.match.actions.length, 0, 'back to the puzzle\'s position');
  game.playTyped('@g3-a3');
  assert.equal(game.puzzles.current.solved, true);
});

test('hints come only when asked: first what kind of action, then where', () => {
  const game = puzzlePage();
  game.puzzles.start(byId('push-mate'));
  game.puzzles.hint();
  assert.match(game.elements.status.textContent, /push/);
  game.puzzles.hint();
  assert.equal(game.elements.status.textContent, 'Look at block g5.');
  assert.deepEqual(game.puzzles.current.hintMark, { block: blockFromName('g5') });
  game.redraw();
  assert.equal(game.elements.puzzleHint.hidden, true, 'no more hints');
});

test('a tap on the board after a wrong try is Try again; other notes last until the next tap', () => {
  const game = puzzlePage();
  game.puzzles.start(byId('push-mate'));
  game.playTyped('Qf5+');
  clickSquare(game, 'a1');
  assert.equal(game.puzzles.current.waiting, false);
  assert.equal(game.match.actions.length, 0);
  clickSquare(game, 'e4'); // Black's knight: not this player's piece
  assert.equal(game.elements.status.textContent, 'You\'re playing White in this puzzle.');
  clickSquare(game, 'a1');
  assert.equal(game.elements.status.textContent, 'White to play · Mate in 1', 'cleared by the next tap, not a timer');
});

test('after three misses the solution is offered, and plays itself', () => {
  const game = puzzlePage();
  game.puzzles.start(byId('push-mate'));
  for (let i = 0; i < 3; i++) game.playTyped('Kb2');
  game.redraw();
  assert.equal(game.elements.puzzleSolution.hidden, false);
  game.puzzles.showSolution();
  assert.equal(game.puzzles.current.solved, true);
  assert.equal(game.elements.status.textContent, 'The solution');
});

test('a puzzle with Black to play turns the board round, and taps follow it', () => {
  // The push mate with the colours swapped: Black pushes the row and mates
  const mirrored = buildPuzzles({ collections: source.collections, daily: source.daily, puzzles: [
    { id: 'push-mate-black', collection: 'board-attack', title: 'Push mate, Black', position: 'bK*c8 bN*e7 bQ*f5 wN*e5 wP*g3 wK*h4', gap: 'a3', toMove: 'b', goal: 'mate 1' },
  ] });
  const game = puzzlePage(mirrored);
  game.puzzles.start(mirrored.puzzles[0]);
  assert.equal(game.renderer.flipped, true);
  assert.ok(game.elements.app.classList.contains('flipped'), 'the players\' labels swap places');
  assert.equal(game.elements.status.textContent, 'Black to play · Mate in 1');
  game.setMode('slide');
  clickBlock(game, { sr: 2, sc: 3 }); // the block at g3: a tap on the turned board
  if (!game.puzzles.current.solved) clickBlock(game, { sr: 2, sc: 3 }); // a touch screen confirms
  assert.equal(game.puzzles.current.solved, true);
  // Leaving puzzles turns the board back
  game.showNewGameCard();
  assert.equal(game.renderer.flipped, false);
  assert.ok(!game.elements.app.classList.contains('flipped'));
});

test('the daily puzzle is off until its start date is set; ?dev=daily previews it in one browser', () => {
  const storage = new FakeStorage();
  const game = puzzlePage({ ...built, daily: { from: null } }, { storage });
  assert.equal(game.puzzles.dailyOn, false);
  storage.setItem('snpc.devDaily', '1'); // what ?dev=daily leaves behind
  assert.equal(game.puzzles.dailyOn, true);
  assert.equal(game.puzzles.dailyNumber(), 1, 'a preview counts from today');
  assert.equal(puzzlePage({ ...built, daily: { from: '2026-12-01' } }).puzzles.dailyOn, true, 'a start date switches it on for everyone');
});

test('the daily puzzle is the same for everyone on a day, numbered from the first day', () => {
  const game = puzzlePage({ ...built, daily: { from: '2026-12-01' } });
  const p = game.puzzles;
  assert.equal(p.dailyNumber(new Date(2026, 11, 1, 9)), 1);
  assert.equal(p.dailyNumber(new Date(2026, 11, 3, 23)), 3);
  assert.equal(p.dailyPuzzle(new Date(2026, 11, 3)).puzzle.id, p.dailyPuzzle(new Date(2026, 11, 3, 22)).puzzle.id);
  const { number, puzzle } = p.dailyPuzzle(new Date(2026, 11, 3));
  p.start(puzzle, { daily: number });
  p.current.mistakes = 2;
  assert.equal(p.resultText(), `Sliding Number Puzzle Chess · Daily puzzle #3\n${puzzle.title}\n🟥🟥🟩\nhttps://tommymalcolmpickles.github.io/Sliding-Number-Puzzle-Chess/#daily`);
});

test('daily puzzles of their own are played in order, and stay out of the collections', () => {
  // The shipped daily list starts on day 1 with its first puzzle
  const shipped = built.puzzles.filter(p => p.collection === 'daily');
  assert.ok(shipped.length >= 30);
  assert.equal(puzzlePage({ ...built, daily: { from: '2026-12-01' } }).puzzles.dailyPuzzle(new Date(2026, 11, 1)).puzzle.id, shipped[0].id);
  // Three collection puzzles as the whole daily list
  const ids = built.puzzles.filter(p => p.collection !== 'daily').slice(0, 3).map(p => p.id);
  const data = { ...built, daily: { from: '2026-12-01' }, puzzles: built.puzzles.filter(p => p.collection !== 'daily').map(p => (ids.includes(p.id) ? { ...p, collection: 'daily' } : p)) };
  const p = puzzlePage(data).puzzles;
  assert.deepEqual([1, 2, 3, 4].map(d => p.dailyPuzzle(new Date(2026, 11, d)).puzzle.id), [...ids, ids[0]], 'in order, then round again');
  // Adding another at the end changes no past day
  const more = { ...data, puzzles: [...data.puzzles, { ...built.puzzles[5], id: 'extra', collection: 'daily' }] };
  assert.deepEqual([1, 2, 3, 4].map(d => puzzlePage(more).puzzles.dailyPuzzle(new Date(2026, 11, d)).puzzle.id), [...ids, 'extra']);
  // Not listed among the collections, nor offered as the next puzzle
  p.showHome();
  assert.ok(!cardButtons(p.game).some(l => /daily/i.test(l) && !/Daily puzzle/.test(l)));
  p.start(data.puzzles.find(x => x.collection !== 'daily'));
  const listed = new Set(data.collections.map(c => c.id));
  for (let i = 0; i < 40; i++) { const next = p.nextPuzzle(); if (!next) break; assert.ok(listed.has(next.collection)); p.current.puzzle = next; }
  // The builder accepts the daily list
  assert.equal(buildPuzzles({ collections: source.collections, daily: source.daily, puzzles: [{ ...source.puzzles[0], collection: 'daily' }] }).puzzles[0].collection, 'daily');
});

test('Puzzles is offered on the New game card and in the menu', () => {
  const game = startPage({ gap: 'e3' });
  game.showMenu();
  assert.ok(cardButtons(game).includes('Puzzles'));
  pressButton(game, 'Close');
  game.puzzles.data = built;
  game.puzzles.delay = 0;
  game.puzzles.start(byId('push-mate'));
  game.showMenu();
  assert.deepEqual(cardButtons(game), ['All puzzles', 'New game', 'Describe board', 'How to Play', 'Layout', 'Settings', 'Close']);
});
