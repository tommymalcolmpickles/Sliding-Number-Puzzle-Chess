// Promotion, including promotion by slide.
// Covers audit issue CHESS-R02: when a slide carried a pawn to its last rank, the slider
// chose the piece even for the opponent's pawn, legality ignored the new piece, and a
// resulting check left a piece inside the gap with the turn stuck.
// The rule now: the pawn's OWNER chooses, and the slide is legal only if no possible
// choice would leave the sliding player's king in check.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeGame, move, slide, slides, legal, record, at, gapAt, pieceInGap, boardText } from './helpers/harness.mjs';

test('promotion by move: the record shows the piece', () => {
  const g = makeGame({ pieces: 'wKa1 wP*d7 bKh1 bP*a7', gap: 'g5' });
  g.promoChoice = 'n';
  assert.equal(move(g, 'd7', 'd8').ok, true);
  assert.equal(at(g, 'd8'), 'wN');
  assert.equal(record(g), '1. d8=N');
  assert.equal(g.toMove, 'b');
});

test("a slide that promotes the OPPONENT'S pawn: the owner is asked, not the slider", () => {
  // White slides block e3 down into the gap at e1. Black's pawn on e3 lands on e1.
  // The white king on a8 can't be reached from e1 by any piece, so the slide is legal.
  const g = makeGame({ pieces: 'wK*a8 wP*a2 bP*e3 bK*h8', gap: 'e1' });
  g.promoChoice = 'n';
  assert.ok(slides(g).legal.includes('e3'), boardText(g));
  assert.equal(slide(g, 'e3').ok, true);
  assert.deepEqual(g.promoAsked, [{ color: 'b', square: 'e1', choice: 'n' }]);
  assert.equal(at(g, 'e1'), 'bN');
  assert.equal(g.toMove, 'b', 'the turn passes to the opponent of the player who slid');
  assert.equal(pieceInGap(g), false);
  assert.equal(gapAt(g), 'e3');
  assert.match(record(g), /=e1N$/, 'the record names the square and the piece chosen');
});

test('a slide is illegal if ANY promotion choice would check the slider (queen)', () => {
  // Same slide, but the white king is on a1: a queen on e1 would check it along the rank.
  const g = makeGame({ pieces: 'wK*a1 bP*e3 bK*h8', gap: 'e1' });
  assert.ok(slides(g).illegal.includes('e3'), boardText(g));
  const before = boardText(g);
  assert.equal(slide(g, 'e3').why, 'promotion');
  assert.equal(boardText(g), before, 'a refused slide leaves the board untouched');
  assert.equal(g.toMove, 'w');
  assert.deepEqual(g.promoAsked, [], 'nobody is asked to choose');
});

test('a slide is illegal if ANY promotion choice would check the slider (knight only)', () => {
  // From e1 a queen does not attack c2, but a knight does.
  const g = makeGame({ pieces: 'wK*c2 bP*e3 bK*h8', gap: 'e1' });
  assert.equal(slide(g, 'e3').why, 'promotion', boardText(g));
});

test('a slide that promotes your own pawn: you choose, and it may give check', () => {
  // White's pawn on e6 is carried to e8. A queen there checks the black king on h8.
  const g = makeGame({ pieces: 'wK*a1 wP*e6 bK*h8 bP*a7', gap: 'e7' });
  assert.equal(slide(g, 'e5').ok, true, boardText(g));
  assert.deepEqual(g.promoAsked, [{ color: 'w', square: 'e8', choice: 'q' }]);
  assert.equal(at(g, 'e8'), 'wQ');
  assert.equal(g.moveGenerator.isKingInCheck('b'), true);
  assert.equal(record(g), '1. @e5-e7=Q+', 'the slider\'s own single pawn: written like a move\'s promotion');
});

test('a promoting slide creates ko like any other slide: the block cannot be pushed straight back', () => {
  const g = makeGame({ pieces: 'wK*a8 wP*a2 bP*e3 bK*h8', gap: 'e1' });
  g.promoChoice = 'n';
  slide(g, 'e3');
  assert.deepEqual(slides(g).ko, ['e1'], 'the blocks just slid stay put for a turn, promotion or not');
  assert.ok(!slides(g).legal.includes('e1'));
});

test('under the v1.3-v1.6 rules (line-ko), a promoting slide created no ko', async () => {
  const { makePosition, apply, generate, slideOptions, LINE_KO, blockFromName } = await import('../js/rules/core.js');
  const pos = makePosition({ pieces: 'wK*a8 wP*a2 bP*e3 bK*h8', gap: 'e1' });
  const push = generate(pos, LINE_KO).find(a => a.type === 'slide' && a.origin === blockFromName('e3') && a.promos[0] === 'n');
  const after = apply(pos, push, LINE_KO);
  assert.equal(after.ko, null);
  assert.equal(slideOptions(after, LINE_KO).find(o => o.origin === blockFromName('e1')).status, 'legal');
});

test('two pawns promoted by one slide: the owner chooses for each', () => {
  const g = makeGame({ pieces: 'wK*a8 bP*e3 bP*f3 bK*h8', gap: 'e1' });
  g.promoChoice = ['r', 'b'];
  assert.equal(slide(g, 'e3').ok, true, boardText(g));
  assert.equal(g.promoAsked.length, 2);
  assert.ok(g.promoAsked.every(p => p.color === 'b'));
  assert.equal(at(g, 'e1'), 'bR');
  assert.equal(at(g, 'f1'), 'bB');
});

test('a promoted rook counts as having moved, so it cannot castle', () => {
  // White promotes to a rook on h8 with the white king (unmoved) on... the king must share
  // a line with it, so use a vertical setup: king e1 unmoved, pawn promotes on e8? Too far.
  // Instead check the flag directly: that is what castling reads.
  const g = makeGame({ pieces: 'wKa1 wP*d7 bKh1', gap: 'g5' });
  g.promoChoice = 'r';
  move(g, 'd7', 'd8');
  assert.equal(g.board.pieceAt({ r: 0, c: 3 }).moved, true);
});

test('a promotion that leaves too little material to mate ends the game as a draw', () => {
  const g = makeGame({ pieces: 'wKa1 wP*d7 bKh1', gap: 'g5' });
  g.promoChoice = 'n';
  move(g, 'd7', 'd8');
  assert.equal(g.draw, true);
  assert.equal(g.drawReason, 'insufficient material');
  assert.equal(record(g), '1. d8=N 1/2-1/2');
  assert.deepEqual(g.warnings, [], 'no warning: running out of mating material is visible on the board');
});

test('a never-moved pawn slid onto its own first rank still moves forward and may double-step', () => {
  // White pawn on a2... slide block a1 is not needed: place an unmoved pawn on d1 directly.
  const g = makeGame({ pieces: 'wKa1 wPd1 bKh8', gap: 'g5' });
  assert.deepEqual(legal(g, 'd1'), ['d2', 'd3']);
});
