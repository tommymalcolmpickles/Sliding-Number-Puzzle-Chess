// Sliding, slide legality and the ko rule.
// Covers audit issues TECH-02 (slide legality judged for the wrong side) and CHESS-B01
// (every slide could be undone at once; ko is now part of the rules).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeGame, move, slide, slides, legal, record, at, gapAt, boardText } from './helpers/harness.mjs';

test('there are always exactly six slide options', () => {
  assert.deepEqual(slides(makeGame({ gap: 'e3' })).legal, ['a3', 'c3', 'e1', 'e5', 'e7', 'g3']);
  assert.deepEqual(slides(makeGame({ gap: 'e5' })).legal, ['a5', 'c5', 'e1', 'e3', 'e7', 'g5']);
  const corner = makeGame({ pieces: 'wKh1 bKh8', gap: 'a1' });
  assert.deepEqual(slides(corner).legal, ['a3', 'a5', 'a7', 'c1', 'e1', 'g1']);
});

test('a single slide carries the whole block and swaps places with the gap', () => {
  const g = makeGame({ gap: 'e3' });
  assert.equal(slide(g, 'e1').ok, true);    // the king's block moves up into the gap
  assert.equal(at(g, 'e3'), 'wK');
  assert.equal(at(g, 'f3'), 'wB');
  assert.equal(at(g, 'e4'), 'wP');
  assert.equal(at(g, 'f4'), 'wP');
  assert.equal(gapAt(g), 'e1');
  assert.equal(g.toMove, 'b');
});

test('a multi-slide pushes the whole line one step toward the gap', () => {
  const g = makeGame({ gap: 'e3' });
  assert.equal(slide(g, 'e7').ok, true);    // e7 -> e5 and e5 -> e3; the gap ends at e7
  assert.equal(at(g, 'e6'), 'bK');
  assert.equal(at(g, 'f6'), 'bB');
  assert.equal(at(g, 'e5'), 'bP');
  assert.equal(gapAt(g), 'e7');
});

test("either player may slide a block holding only the opponent's pieces", () => {
  const g = makeGame({ gap: 'e5' });
  assert.equal(slide(g, 'e7').ok, true);    // White slides Black's king block
  assert.equal(at(g, 'e6'), 'bK');
});

test('a slide never counts as a move: double-step rights survive', () => {
  const g = makeGame({ gap: 'e3' });
  slide(g, 'e1');                           // the e-pawn is carried from e2 to e4
  move(g, 'a7', 'a6');
  assert.deepEqual(legal(g, 'e4'), ['e5', 'e6'], 'still has its double step, from e4');
});

test('a slide that would leave your own king in check is illegal', () => {
  // The gap at e3 shields the white king on e1 from the rook on e8. Moving the gap away
  // (any slide in the gap's row) opens the file.
  const g = makeGame({ pieces: 'wKe1 bR*e8 bKa8', gap: 'e3' });
  const s = slides(g);
  assert.ok(s.illegal.includes('c3') && s.illegal.includes('g3') && s.illegal.includes('a3'), JSON.stringify(s));
  assert.equal(slide(g, 'c3').why, 'check');
  assert.equal(g.toMove, 'w', 'a refused slide does not pass the turn');
});

test('slide legality is judged for the player asked about, not for whoever is to move', () => {
  // Same position as above. For BLACK, moving the gap is perfectly legal.
  const g = makeGame({ pieces: 'wKe1 bR*e8 bKa8', gap: 'e3' });
  assert.equal(g.toMove, 'w');
  assert.ok(slides(g, 'b').legal.includes('c3'));
  assert.ok(slides(g, 'w').illegal.includes('c3'));
});

test('knights jump over the gap but cannot land on it', () => {
  const g = makeGame({ pieces: 'wKa1 wN*e2 wP*h2 bKa8 bP*h7', gap: 'e3' });
  const moves = legal(g, 'e2');
  assert.deepEqual(moves, ['c1', 'c3', 'd4', 'g1', 'g3'], 'f4 is a gap square; d4 is reached by jumping past the gap');
});

test('lines stop at the gap, for moving and for giving check', () => {
  const g = makeGame({ pieces: 'wKe1 bR*e8 bKa8', gap: 'e3' });
  assert.equal(g.moveGenerator.isKingInCheck('w'), false);
  assert.deepEqual(legal(makeGame({ pieces: 'wKa1 wR*e1 bKa8', gap: 'e3' }), 'e1').filter(s => s[0] === 'e'), ['e2']);
});

// ---------- Ko ----------

test('ko: you may not undo the opponent\'s single slide on your very next turn', () => {
  const g = makeGame({ gap: 'e3' });
  slide(g, 'e5');                           // White: the empty block e5 slides down; gap now e5
  const s = slides(g);
  assert.deepEqual(s.ko.sort(), ['e1', 'e3'], 'pushing the block straight back, or from further down the line, is forbidden');
  assert.ok(!s.legal.includes('e3'));
  assert.equal(slide(g, 'e3').why, 'ko');
  assert.equal(g.toMove, 'b');
});

test('ko lasts one turn only: the same slide is allowed later', () => {
  const g = makeGame({ gap: 'e3' });
  slide(g, 'e5');
  move(g, 'a7', 'a6');                      // Black does something else
  move(g, 'a2', 'a3');
  assert.deepEqual(slides(g).ko, []);
  assert.equal(slide(g, 'e3').ok, true, 'Black may now slide it back');
});

test('ko does not stop the player who slid from reversing their own slide later', () => {
  const g = makeGame({ gap: 'e3' });
  slide(g, 'e5');
  move(g, 'a7', 'a6');
  assert.equal(slide(g, 'e3').ok, true, 'White reverses their own slide a turn later');
});

test('ko after a multi-slide: neither of the slid blocks may be pushed back', () => {
  const g = makeGame({ gap: 'e3' });
  slide(g, 'e7');                           // e7 -> e5 -> e3; the gap ends at e7
  const s = slides(g);
  assert.deepEqual(s.ko.sort(), ['e1', 'e3', 'e5'], 'every push up the e-file moves slid blocks back');
  assert.deepEqual(s.legal.sort(), ['a7', 'c7', 'g7'], 'sideways slides into the gap are allowed');
});

test('ko after a single slide: the longer pushes back along the line are forbidden too', () => {
  const g = makeGame({ gap: 'e5' });
  slide(g, 'e7');                           // the "kidnap": Black's king block slides down; gap now e7
  const s = slides(g);
  assert.deepEqual(s.ko.sort(), ['e1', 'e3', 'e5'], 'every push up the e-file moves the slid block back');
  assert.equal(slide(g, 'e3').why, 'ko');
});

test('ko applies only after a slide, not after a move', () => {
  const g = makeGame({ gap: 'e3' });
  move(g, 'd2', 'd4');
  assert.deepEqual(slides(g).ko, []);
  assert.equal(slides(g).legal.length, 6);
});

test('mate by slide: the only escape would be the forbidden undo', () => {
  // White slides block a5 two steps: the white king (a5) lands on a3 and the black king
  // (a3) is carried to a1, into the queen's line along rank 1. Black's only way out would
  // be to slide straight back, and ko forbids it.
  const g = makeGame({ pieces: 'wK*a5 wQ*e1 bK*a3', gap: 'a1' });
  assert.equal(slide(g, 'a5').ok, true, boardText(g));
  assert.equal(at(g, 'a1'), 'bK');
  assert.equal(at(g, 'a3'), 'wK');
  assert.equal(g.winner, 'w');
  assert.equal(g.wonBySlide, true);
  assert.equal(slides(g, 'b').ko.length, 1);
  assert.match(record(g), /#/, 'the record marks it as mate');
  assert.match(record(g), /1-0$/);
});

test('without the ko restriction the same position is not mate', () => {
  // The identical final position, reached with no previous slide: Black can slide away.
  const g = makeGame({ pieces: 'wK*a3 wQ*e1 bK*a1', gap: 'a5', toMove: 'b' });
  assert.equal(g.moveGenerator.isKingInCheck('b'), true);
  assert.ok(g.match.legal.length > 0, 'Black can slide away');
  assert.equal(g.over, false);
});

test('a slide that gives check is recorded with "+"', () => {
  // The gap at e3 blocks the white rook's file. Sliding it away opens the check.
  const g = makeGame({ pieces: 'wKa1 wR*e1 bK*e8 bP*a7', gap: 'e3' });
  assert.equal(slide(g, 'g3').ok, true);
  assert.equal(g.moveGenerator.isKingInCheck('b'), true);
  assert.match(record(g), /\+$/);
});

// ---------- Exact ko (the rule up to v1.2) against line ko ----------

test('exact ko forbids only the exact reverse; line ko forbids every push back', async () => {
  const { startPosition, apply, slideOptions, blockFromName: b, blockName: n, LINE_KO, EXACT_KO } = await import('../js/rules/core.js');
  // Gap e5. White slides e7 down (the "kidnap"); Black may not push that column back up.
  const after = rules => {
    const pos = apply(startPosition('e5'), { type: 'slide', origin: b('e7'), gap: b('e5') }, rules);
    return Object.fromEntries(slideOptions(pos, rules).map(o => [n(o.origin), o.status]));
  };
  assert.deepEqual(after(EXACT_KO), { e5: 'ko', e3: 'legal', e1: 'legal', g7: 'legal', c7: 'legal', a7: 'legal' });
  assert.deepEqual(after(LINE_KO), { e5: 'ko', e3: 'ko', e1: 'ko', g7: 'legal', c7: 'legal', a7: 'legal' });
});
