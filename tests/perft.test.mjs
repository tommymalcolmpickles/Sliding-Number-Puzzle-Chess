// Perft: the number of legal action sequences to a fixed depth from a fixed position.
// This is the standard way chess engines catch move-generation regressions: any change to
// how moves, slides, ko, en passant, castling or promotion are generated shifts these numbers.
//
// A promotion counts once per choice of piece (four per promoting move; sixteen for a
// slide that promotes two pawns).
//
// Each position is counted under the standard rules (line ko) and under exact ko, the rule
// up to v1.2.
//
// Where the counts come from:
//   - Exact ko: depths 1-3 from the two starts and the queen ending were first produced by the
//     v1.1.0 engine, and the rules core reproduces them exactly (core-differential.test.mjs).
//   - Depth 1 from the starts matches the v1 audit's hand count: 15 piece moves with the
//     gap on e3, 20 with the gap on e5, plus 6 slides.
//   - The deeper exact-ko counts, the "rights" position and all the line-ko counts pin the
//     core's own behaviour as of 2026-11-29. Line ko's generator is checked against an
//     independent definition in core-line-ko.test.mjs.
//
// Run with PERFT_PRINT=1 to print the counts instead of checking them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startPosition, makePosition, perft, generate, CANON, EXACT_KO } from '../js/rules/core.js';

const CASES = [
  { label: 'start, gap e3', position: () => startPosition('e3'), counts: [21, 538, 12350, 332363], line: [21, 528, 11935, 317548] },
  { label: 'start, gap e5', position: () => startPosition('e5'), counts: [26, 558, 15101, 355126], line: [26, 548, 14624, 339159] },
  // Castling in several directions, en passant chances and a pawn one step from promotion
  { label: 'rights position', position: () => makePosition({ pieces: 'wKe1 wRh1 wRa1 wRe5 wPd2 wPg6 bKe8 bRh8 bRa8 bP*c4 bPb7', gap: 'c5' }), counts: [48, 395, 16911], line: [48, 392, 16624] },
  // Kings and queen with the gap as a wall: checks, ko and slide escapes
  { label: 'queen ending', position: () => makePosition({ pieces: 'wK*a5 wQ*e1 bK*a3', gap: 'a1' }), counts: [27, 97, 2749, 18214], line: [27, 95, 2641, 17022] },
  // Pawns that promote by move and by slide, for both sides
  { label: 'promotions', position: () => makePosition({ pieces: 'wK*a1 wP*b6 wP*c7 wPf6 wP*h7 bK*a8 bP*d3 bP*e2 bPg3 bP*h2 wN*d5 bN*e4', gap: 'g5' }), counts: [28, 563, 12485], line: [28, 555, 12134] },
];

for (const { label, position, counts, line } of CASES) {
  test(`perft: ${label}`, () => {
    const got = line.map((_, i) => perft(position(), i + 1, CANON));
    if (process.env.PERFT_PRINT) { console.log(label, 'line', JSON.stringify(got)); return; }
    assert.deepEqual(got, line);
  });
  test(`perft: ${label}, exact ko`, () => {
    const got = counts.map((_, i) => perft(position(), i + 1, EXACT_KO));
    if (process.env.PERFT_PRINT) { console.log(label, 'exact', JSON.stringify(got)); return; }
    assert.deepEqual(got, counts);
  });
}

test('the starting positions offer the move counts the audit counted by hand', () => {
  const count = (gap, type) => generate(startPosition(gap)).filter(a => a.type === type).length;
  assert.equal(count('e3', 'move'), 15);
  assert.equal(count('e5', 'move'), 20);
  assert.equal(count('e3', 'slide'), 6);
  assert.equal(count('e5', 'slide'), 6);
});
