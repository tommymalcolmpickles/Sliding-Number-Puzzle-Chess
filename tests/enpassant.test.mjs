// En passant: only on the very next turn, only by an enemy pawn, on any rank.
// Covers audit issue CHESS-R03 (the right survived slides and could be used by the wrong side).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeGame, move, slide, legal, record, at, boardText } from './helpers/harness.mjs';

test('en passant works on the very next turn', () => {
  const g = makeGame({ pieces: 'wKg1 wPd2 bKg8 bP*e4', gap: 'c5' });
  move(g, 'd2', 'd4');
  assert.ok(legal(g, 'e4').includes('d3'));
  assert.equal(move(g, 'e4', 'd3').ok, true);
  assert.equal(at(g, 'd3'), 'bP');
  assert.equal(at(g, 'd4'), null, 'the pawn that double-stepped is removed');
  assert.equal(record(g), '1.d4 exd3');
});

test('en passant works on an unusual rank, after a pawn was slid forward', () => {
  // A never-moved white pawn stands on d4 (carried there by slides) and double-steps to d6.
  const g = makeGame({ pieces: 'wKa1 wPd4 bKh8 bP*e6', gap: 'g1' });
  assert.deepEqual(legal(g, 'd4'), ['d5', 'd6']);
  move(g, 'd4', 'd6');
  assert.ok(legal(g, 'e6').includes('d5'));
});

test('the right is gone if the reply is a slide', () => {
  const g = makeGame({ pieces: 'wKg1 wPd2 wPc2 bKg8 bP*e4', gap: 'c5' });
  move(g, 'd2', 'd4');
  assert.equal(slide(g, 'c7').ok, true);   // Black replies with a slide instead of capturing
  move(g, 'g1', 'h1');
  assert.ok(!legal(g, 'e4').includes('d3'), 'en passant one full move late must be illegal');
});

test('the right is gone if the reply is another move', () => {
  const g = makeGame({ pieces: 'wKg1 wPd2 bKg8 bP*e4', gap: 'c5' });
  move(g, 'd2', 'd4');
  move(g, 'g8', 'h8');
  move(g, 'g1', 'h1');
  assert.ok(!legal(g, 'e4').includes('d3'));
});

test("a player's own pawn can never use the en passant square", () => {
  // The audit found White's c-pawn could step diagonally onto the empty square behind
  // White's own d-pawn after Black replied with a slide.
  const g = makeGame({ gap: 'e5' });
  move(g, 'd2', 'd4');
  assert.equal(slide(g, 'g5').ok, true);
  assert.deepEqual(legal(g, 'c2'), ['c3', 'c4']);
  assert.deepEqual(legal(g, 'e2'), ['e3', 'e4']);
});

test("a stale en passant square can never remove the capturer's own piece", () => {
  // The audit's worst case: White's "en passant" deleted White's own knight.
  const g = makeGame({ pieces: 'wKg1 wPd2 wPc2 wN*b1 bKg8 bP*e4', gap: 'c5' });
  move(g, 'd2', 'd4');
  slide(g, 'c7');
  move(g, 'b1', 'd2');                       // a white knight now stands behind the d-pawn
  move(g, 'g8', 'h8');
  assert.ok(!legal(g, 'c2').includes('d3'), boardText(g));
  assert.equal(at(g, 'd2'), 'wN');
});

test('a double step onto the last rank promotes and leaves no en passant square', () => {
  // A never-moved white pawn on its sixth rank may double-step to the eighth and promote.
  const g = makeGame({ pieces: 'wKa1 wPd6 bKh1 bP*e8', gap: 'g5' });
  assert.deepEqual(legal(g, 'd6'), ['d7', 'd8']);
  assert.equal(move(g, 'd6', 'd8').ok, true);
  assert.equal(at(g, 'd8'), 'wQ');
  assert.equal(g.enPassantManager.getTarget(), null);
  assert.ok(!legal(g, 'e8').includes('d7'), 'the square the pawn passed over is not an en passant square');
  assert.match(record(g), /^1\.d8=Q/);
});

test('a double step is blocked when either square is part of the gap', () => {
  const g = makeGame({ gap: 'e3' });        // the gap covers e3, f3, e4, f4
  assert.deepEqual(legal(g, 'e2'), []);
  assert.deepEqual(legal(g, 'd2'), ['d3', 'd4']);
});
