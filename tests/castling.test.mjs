// Castling: any direction, never into check, and written correctly.
// Covers audit issue CHESS-R01 (vertical and mirrored castling could be played into check,
// and the refused move left the board half-moved).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeGame, move, slide, legal, record, at, boardText } from './helpers/harness.mjs';

test('standard short castling: king e1-g1, rook h1-f1, written O-O', () => {
  const g = makeGame({ pieces: 'wKe1 wRh1 wRa1 bKe8', gap: 'c5' });
  assert.ok(legal(g, 'e1').includes('g1'));
  assert.equal(move(g, 'e1', 'g1').ok, true);
  assert.equal(at(g, 'g1'), 'wK');
  assert.equal(at(g, 'f1'), 'wR');
  assert.equal(at(g, 'h1'), null);
  assert.equal(record(g), '1. O-O');
});

test('standard long castling: king e1-c1, rook a1-d1, written O-O-O', () => {
  const g = makeGame({ pieces: 'wKe1 wRh1 wRa1 bKe8', gap: 'c5' });
  assert.equal(move(g, 'e1', 'c1').ok, true);
  assert.equal(at(g, 'c1'), 'wK');
  assert.equal(at(g, 'd1'), 'wR');
  assert.equal(at(g, 'a1'), null);
  assert.equal(record(g), '1. O-O-O');
});

test('black castles too: O-O and O-O-O on rank 8', () => {
  const a = makeGame({ pieces: 'wKe1 bKe8 bRh8 bRa8', gap: 'c5', toMove: 'b' });
  assert.equal(move(a, 'e8', 'g8').ok, true);
  assert.equal(at(a, 'f8'), 'bR');
  const b = makeGame({ pieces: 'wKe1 bKe8 bRh8 bRa8', gap: 'c5', toMove: 'b' });
  assert.equal(move(b, 'e8', 'c8').ok, true);
  assert.equal(at(b, 'd8'), 'bR');
});

test('vertical castling: king e1-e3, rook e5-e2, written as the king move', () => {
  const g = makeGame({ pieces: 'wKe1 wRe5 bKa8', gap: 'a1' });
  assert.ok(legal(g, 'e1').includes('e3'), boardText(g));
  assert.equal(move(g, 'e1', 'e3').ok, true);
  assert.equal(at(g, 'e3'), 'wK');
  assert.equal(at(g, 'e2'), 'wR');
  assert.equal(at(g, 'e5'), null);
  assert.equal(record(g), '1. Ke1-e3');
});

test('mirrored castling: king g1-e1 with the rook on d1', () => {
  const g = makeGame({ pieces: 'wKg1 wRd1 bKh8', gap: 'a7' });
  assert.ok(legal(g, 'g1').includes('e1'));
  assert.equal(move(g, 'g1', 'e1').ok, true);
  assert.equal(at(g, 'e1'), 'wK');
  assert.equal(at(g, 'f1'), 'wR');
  assert.equal(record(g), '1. Kg1-e1');
});

test('vertical castling INTO check is not offered (the rook leaves the file it was blocking)', () => {
  // wK e1, wR e5 (unmoved), bR e8. Castling would put the king on e3 and the rook on e2,
  // leaving the king facing the black rook down the e-file.
  const g = makeGame({ pieces: 'wKe1 wRe5 bR*e8 bKa8', gap: 'a1' });
  assert.ok(!legal(g, 'e1').includes('e3'), boardText(g));
  const before = boardText(g);
  assert.equal(move(g, 'e1', 'e3').ok, false);
  assert.equal(boardText(g), before, 'a refused castle must leave the board untouched');
  assert.equal(g.toMove, 'w');
});

test('mirrored castling INTO check is not offered (short, westwards)', () => {
  const g = makeGame({ pieces: 'wKg1 wRd1 bR*a1 bKh8', gap: 'a7' });
  assert.ok(!legal(g, 'g1').includes('e1'), boardText(g));
});

test('mirrored castling INTO check is not offered (long, eastwards)', () => {
  const g = makeGame({ pieces: 'wKc1 wRg1 bR*h1 bKd8', gap: 'a7' });
  assert.ok(!legal(g, 'c1').includes('e1'), boardText(g));
});

test('castling THROUGH an attacked square is refused, in any direction', () => {
  const attacked = makeGame({ pieces: 'wKe5 wRe1 bKh8 bR*h3', gap: 'a7' });
  assert.ok(!legal(attacked, 'e5').includes('e3'));
  const safe = makeGame({ pieces: 'wKe5 wRe1 bKh8', gap: 'a7' });
  assert.ok(legal(safe, 'e5').includes('e3'));
});

test('castling OUT of check is refused', () => {
  const g = makeGame({ pieces: 'wKe1 wRh1 bKa8 bR*e8', gap: 'a5' });
  assert.ok(!legal(g, 'e1').includes('g1'));
});

test('castling is blocked by the gap or a piece between king and rook', () => {
  const gap = makeGame({ pieces: 'wKe1 wRa1 bKe8', gap: 'c1' }); // gap covers c1, d1
  assert.ok(!legal(gap, 'e1').includes('c1'));
  const piece = makeGame({ pieces: 'wKe1 wRh1 wNg1 bKe8', gap: 'c5' });
  assert.ok(!legal(piece, 'e1').includes('g1'));
});

test('a king or rook that has made a move cannot castle', () => {
  const king = makeGame({ pieces: 'wK*e1 wRh1 bKe8', gap: 'c5' });
  assert.ok(!legal(king, 'e1').includes('g1'));
  const rook = makeGame({ pieces: 'wKe1 wR*h1 bKe8', gap: 'c5' });
  assert.ok(!legal(rook, 'e1').includes('g1'));
});

test('castling rights survive slides: the king is slid away and back, then castles', () => {
  // Gap e3. White slides the king's block (e1) up; Black moves; White moves; Black slides it
  // back down; White may still castle.
  const g = makeGame({ pieces: 'wKe1 wRh1 wPa2 bKa8 bPh7', gap: 'e3' });
  assert.equal(slide(g, 'e1').ok, true);   // king now on e3
  assert.equal(at(g, 'e3'), 'wK');
  assert.equal(move(g, 'h7', 'h6').ok, true);
  assert.equal(move(g, 'a2', 'a3').ok, true);
  assert.equal(slide(g, 'e3').ok, true);   // Black slides the king's block back to e1
  assert.equal(at(g, 'e1'), 'wK');
  assert.ok(legal(g, 'e1').includes('g1'), 'O-O is still available after two slides');
});
