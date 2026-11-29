// Perft: the number of legal action sequences to a fixed depth from a fixed position.
// This is the standard way chess engines catch move-generation regressions: any change to
// how moves, slides, ko, en passant or castling are generated shifts these numbers.
//
// The counts below were produced by this engine on 2026-11-29 (after the castling,
// en passant, slide-legality, ko and promotion fixes). They pin today's behaviour.
// They are not independently verified, except depth 1, which matches the v1 audit's
// hand count: 15 piece moves with the gap on e3, 20 with the gap on e5, plus 6 slides.
// A promotion counts as one action (the choice of piece is not multiplied out).
//
// Run with PERFT_PRINT=1 to print the counts instead of checking them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeGame, move, slide, slides, name, blockName } from './helpers/harness.mjs';

function actions(g) {
  const list = [];
  for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
    const p = g.board.pieceAt({ r, c });
    if (!p || p.c !== g.toMove) continue;
    for (const m of g.moveGenerator.legalMoves({ r, c })) list.push({ from: name({ r, c }), to: name(m) });
  }
  for (const s of g.moveGenerator.legalSlideTargets().legal) list.push({ slide: blockName(s) });
  return list;
}

function perft(g, depth) {
  if (g.winner || g.draw) return 0;
  const list = actions(g);
  if (depth === 1) return list.length;
  let nodes = 0;
  for (const a of list) {
    const snap = g.snapshot();
    const res = a.slide ? slide(g, a.slide) : move(g, a.from, a.to);
    assert.equal(res.ok, true, `generated action was refused: ${JSON.stringify(a)}`);
    nodes += perft(g, depth - 1);
    g.restore(snap, true);
  }
  return nodes;
}

const CASES = [
  { label: 'start, gap e3', setup: { gap: 'e3' }, counts: [21, 538, 12350] },
  { label: 'start, gap e5', setup: { gap: 'e5' }, counts: [26, 558, 15101] },
  // Castling in several directions, en passant chances and a pawn near promotion
  { label: 'rights position', setup: { pieces: 'wKe1 wRh1 wRa1 wRe5 wPd2 wPg6 bKe8 bRh8 bRa8 bP*c4 bPb7', gap: 'c5' }, counts: [45, 382, 15385] },
  // Kings and queen with the gap as a wall: checks, ko and slide escapes
  { label: 'queen ending', setup: { pieces: 'wK*a5 wQ*e1 bK*a3', gap: 'a1' }, counts: [27, 97, 2749] },
];

for (const { label, setup, counts } of CASES) {
  test(`perft: ${label}`, () => {
    const got = counts.map((_, i) => perft(makeGame(setup), i + 1));
    if (process.env.PERFT_PRINT) { console.log(label, JSON.stringify(got)); return; }
    assert.deepEqual(got, counts);
  });
}

test('the starting positions offer the move counts the audit counted by hand', () => {
  const pieceMoves = gap => actions(makeGame({ gap })).filter(a => !a.slide).length;
  assert.equal(pieceMoves('e3'), 15);
  assert.equal(pieceMoves('e5'), 20);
  assert.equal(slides(makeGame({ gap: 'e3' })).legal.length, 6);
});
