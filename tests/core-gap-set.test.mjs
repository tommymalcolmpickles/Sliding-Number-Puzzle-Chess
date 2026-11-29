// The rules core holds the gap as a SET of blocks. The standard game has one gap, but a
// variant with more must not need a rewrite, so the two-gap case is exercised here.
// (No two-gap variant is offered in the game: this only guards the groundwork.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makePosition, slideOptions, generate, apply, perft, blockFromName as block, blockName, isGapSquare, sqFromName as sq } from '../js/rules/core.js';

const twoGaps = () => makePosition({ pieces: 'wKe1 wRa1 wPc2 wPd2 bKe8 bRh8 bPe7 bPf7 wNc3 bNf6', gap: ['a3', 'g5'] });

test('with two gaps, each gap offers its own slides and no slide starts from a gap', () => {
  const pos = twoGaps();
  const options = slideOptions(pos);
  const gaps = pos.gaps.map(blockName);
  assert.deepEqual(gaps, ['g5', 'a3']);
  assert.ok(options.some(o => blockName(o.gap) === 'a3') && options.some(o => blockName(o.gap) === 'g5'));
  assert.ok(options.every(o => !pos.gaps.includes(o.origin)), 'a gap is never pushed');
  // From a3: up to three blocks to the right (c3, e3, g3), two above (a5, a7), one below (a1)
  assert.deepEqual(options.filter(o => blockName(o.gap) === 'a3').map(o => blockName(o.origin)).sort(), ['a1', 'a5', 'a7', 'c3', 'e3', 'g3']);
});

test('with two gaps, a slide moves only its own gap, and ko forbids exactly its reverse', () => {
  const pos = twoGaps();
  const next = apply(pos, { type: 'slide', origin: block('c3'), gap: block('a3') });
  assert.deepEqual(next.gaps.map(blockName).sort(), ['c3', 'g5']);
  assert.equal(next.squares[sq('a3')].t, 'n', 'the knight rode its block from c3 to a3');
  assert.equal(isGapSquare(next, sq('c3')), true);
  const reverse = slideOptions(next).find(o => blockName(o.origin) === 'a3' && blockName(o.gap) === 'c3');
  assert.equal(reverse.status, 'ko');
  const other = slideOptions(next).filter(o => blockName(o.gap) === 'g5');
  assert.ok(other.length > 0 && other.every(o => o.status !== 'ko'), 'slides into the other gap are not affected');
});

test('with two gaps, play stays consistent: no piece is lost or lands on a gap', () => {
  let pos = twoGaps();
  const pieces = p => p.squares.filter(Boolean).length;
  const before = pieces(pos);
  let seed = 3;
  const random = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  for (let i = 0; i < 200; i++) {
    const actions = generate(pos).filter(a => a.type === 'slide');
    if (!actions.length) break;
    pos = apply(pos, actions[Math.floor(random() * actions.length)]);
    assert.equal(pos.gaps.length, 2);
    assert.ok(pos.squares.every((p, sqi) => !p || !isGapSquare(pos, sqi)), 'a piece is standing on a gap');
    assert.equal(pieces(pos), before, 'slides never capture');
  }
  assert.ok(perft(twoGaps(), 2) > 0);
});
