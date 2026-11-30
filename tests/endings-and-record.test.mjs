// How games end, what counts as a repeated position, and what the record says.
// Covers the Reddit-reported missed checkmate, audit issues TECH-02 and TECH-05 (every mate
// was logged as "+", with no result), CHESS-R04 (repetition used hidden tile identities)
// and NOTE-01 (no piece letters, every castle written O-O-O).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeGame, move, slide, record, boardText, keyOf } from './helpers/harness.mjs';

// ---------- Checkmate and stalemate ----------

test('the Reddit regression: Qg7 is checkmate, the game ends and the record says so', () => {
  const g = makeGame({ pieces: 'wK*f6 wQ*g3 bK*h8', gap: 'a1' });
  assert.equal(move(g, 'g3', 'g7').ok, true);
  assert.equal(g.winner, 'w', boardText(g));
  assert.equal(g.wonBySlide, false);
  assert.equal(record(g), '1. Qg7# 1-0');
  assert.equal(move(g, 'h8', 'g8').why, 'game over');
});

test('a check that a slide can answer is not mate', () => {
  // Black is in check on the back rank with no king move, but can slide the gap into the
  // rook's line.
  const g = makeGame({ pieces: 'wK*a1 wR*a7 bK*h8 bP*g7 bP*h7', gap: 'e5' });
  assert.equal(move(g, 'a7', 'a8').ok, true);
  assert.equal(g.moveGenerator.isKingInCheck('b'), true);
  assert.equal(g.winner, null, boardText(g));
  assert.equal(record(g), '1. Ra8+');
});

test('stalemate: no legal move and no legal slide, and not in check', () => {
  // Found by search in the audit: after Ra8-f8 Black has no move and all six slides are illegal.
  const g = makeGame({ pieces: 'wK*e5 wQ*f5 wR*a8 bK*h6', gap: 'g7' });
  assert.equal(move(g, 'a8', 'f8').ok, true);
  assert.equal(g.winner, null);
  assert.equal(g.draw, true, boardText(g));
  assert.equal(g.drawReason, 'stalemate');
  assert.ok(record(g).endsWith('1/2-1/2'), record(g));
});

test('the copied record starts with a header that makes it replayable', () => {
  const g = makeGame({ gap: 'e5' });
  move(g, 'e2', 'e4');
  const unfinished = g.notation.fullRecord();
  assert.match(unfinished, /\[Variant "Sliding Number Puzzle Chess"\]/);
  assert.match(unfinished, /\[Rules "line-ko"\]/);
  assert.match(unfinished, /\[GapStart "e5"\]/);
  assert.match(unfinished, /\[Build "v\d+\.\d+\.\d+"\]/);
  assert.match(unfinished, /\[Result "\*"\]/);
  assert.match(unfinished, /\[Termination "Unfinished"\]/);
  assert.ok(unfinished.trimEnd().endsWith('1. e4 *'), unfinished);

  const mate = makeGame({ pieces: 'wK*a5 wQ*e1 bK*a3', gap: 'a1' });
  slide(mate, 'a5');
  const finished = mate.notation.fullRecord();
  assert.match(finished, /\[Result "1-0"\]/);
  assert.match(finished, /\[Termination "Checkmate by slide"\]/);
  // A game from a set-up position records that position (with the gap where it started)
  assert.ok(finished.includes('[FEN "8/8/8/K7/8/k7/**6/**2Q3 w - - - - 0 1"]'), finished);
  assert.ok(finished.trimEnd().endsWith('# 1-0'), finished);
});

// ---------- The record ----------

test('moves are written in standard notation, with piece letters and captures', () => {
  const g = makeGame({ gap: 'g5' });
  move(g, 'e2', 'e4'); move(g, 'd7', 'd5');
  move(g, 'e4', 'd5'); move(g, 'd8', 'd5');
  move(g, 'b1', 'c3'); move(g, 'd5', 'a5');
  move(g, 'g1', 'f3'); move(g, 'c8', 'g4');
  move(g, 'f1', 'e2'); move(g, 'g4', 'f3');
  assert.equal(record(g), '1. e4 d5 2. exd5 Qxd5 3. Nc3 Qa5 4. Nf3 Bg4 5. Be2 Bxf3');
});

test('two pieces that could reach the same square are told apart', () => {
  const byFile = makeGame({ pieces: 'wK*a1 wN*b1 wN*f3 bK*h8', gap: 'g5' });
  move(byFile, 'b1', 'd2');
  assert.equal(record(byFile), '1. Nbd2');
  const byRank = makeGame({ pieces: 'wK*h1 wR*a1 wR*a5 bK*h8', gap: 'g5' });
  move(byRank, 'a1', 'a3');
  assert.equal(record(byRank), '1. R1a3');
});

// ---------- Repetition ----------

test('the starting position counts: after a knight shuffle a draw can be claimed the third time it appears', () => {
  const g = makeGame({ gap: 'c5' });
  const shuffle = [['g1', 'f3'], ['g8', 'f6'], ['f3', 'g1'], ['f6', 'g8']];
  for (let ply = 0; ply < 7; ply++) move(g, ...shuffle[ply % 4]);
  assert.deepEqual(g.match.claims(), [], 'after 7 plies the start has appeared only twice');
  move(g, ...shuffle[3]);
  assert.deepEqual(g.warnings, ['This repeats the position for the third time. White could then claim a draw.'], 'the player was warned before the move');
  assert.deepEqual(g.match.claims(), ['threefold repetition']);
  assert.equal(g.draw, false, 'threefold repetition is claimed, not automatic');
  g.claimDraw();
  assert.equal(g.draw, true);
  assert.equal(g.drawReason, 'threefold repetition (claimed)');
  assert.ok(record(g).endsWith('1/2-1/2'));
  assert.match(g.notation.fullRecord(), /\[Termination "Threefold repetition \(claimed\)"\]/);
});

test('positions that look the same are the same, whichever tiles moved', () => {
  // Rotating three EMPTY blocks around the gap brings back the identical board every four
  // plies, with different tiles in different places. The old engine did not see the repeat.
  // The position after ply 1 (gap at e5, Black to move, ko on e3) returns after plies 5 and 9.
  // The very first position is not part of the cycle: it had no ko restriction.
  const g = makeGame({ gap: 'e3' });
  const cycle = ['e5', 'c5', 'c3', 'e3'];
  let plies = 0;
  while (!g.match.claims().length && plies < 40) {
    assert.equal(slide(g, cycle[plies % 4]).ok, true, `ply ${plies + 1}`);
    plies++;
  }
  assert.equal(plies, 9, 'the position after ply 1 appears for the third time after ply 9');
  assert.deepEqual(g.match.claims(), ['threefold repetition']);
});

test('castling rights and double-step rights are part of the position', () => {
  const key = setup => keyOf(makeGame(setup));
  assert.notEqual(key({ pieces: 'wKe1 wRe5 bK*a8', gap: 'a1' }), key({ pieces: 'wKe1 wR*e5 bK*a8', gap: 'a1' }),
    'a vertical castling right makes a different position');
  assert.notEqual(key({ pieces: 'wK*a1 wPd4 bK*h8', gap: 'g1' }), key({ pieces: 'wK*a1 wP*d4 bK*h8', gap: 'g1' }),
    "a pawn's double-step right makes a different position");
  assert.equal(key({ pieces: 'wK*e1 wRe5 bK*a8', gap: 'a1' }), key({ pieces: 'wK*e1 wR*e5 bK*a8', gap: 'a1' }),
    'once the king has moved, the rook has no right left to lose');
});

test('the ko restriction is part of the position', () => {
  const afterSlide = makeGame({ gap: 'e3' });
  slide(afterSlide, 'e5');                  // Black to move, gap at e5, e3 is ko-forbidden
  const sameBoardNoKo = makeGame({ gap: 'e5', toMove: 'b' });
  assert.notEqual(keyOf(afterSlide), keyOf(sameBoardNoKo));
});

test('the gap is part of the position', () => {
  assert.notEqual(keyOf(makeGame({ gap: 'e3' })), keyOf(makeGame({ gap: 'e5' })));
});
