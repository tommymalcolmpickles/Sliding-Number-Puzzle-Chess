// No two legal actions in a position may be written the same way, or a record could be read
// back as a different game. Castling is the case most at risk: a king can castle in four
// directions, from squares slides have carried it to, with a rook 3 or 4 squares away.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startPosition, makePosition, generate, apply, actionCode, sqFromName as sq } from '../js/rules/core.js';
import { displayNotation, matchTyped } from '../js/rules/notation.js';

function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

test('O-O-O with an unmoved rook on b1 (put there by slides): the only queenside castle, and it reads back', () => {
  // The a1 rook can't castle: the b1 rook stands between it and the king
  const pos = makePosition({ pieces: 'wKe1 wRa1 wRb1 bKe8' });
  const legal = generate(pos);
  const castles = legal.filter(a => a.castle);
  assert.deepEqual(castles.map(a => a.castle.rookFrom), [sq('b1')]);
  assert.equal(displayNotation(pos, castles[0], { legal }), 'O-O-O');
  assert.equal(matchTyped(pos, 'O-O-O', undefined, legal).action, castles[0]);
});

test('in random games, every legal action has its own notation, and castles read back as themselves', () => {
  const random = rng(7);
  const pick = arr => arr[Math.floor(random() * arr.length)];
  let castles = 0;
  const kinds = new Set();
  for (let g = 0; g < 250; g++) {
    let pos = startPosition(g % 2 ? 'e5' : 'e3');
    for (let ply = 0; ply < 60; ply++) {
      const legal = generate(pos);
      if (!legal.length) break;
      const seen = new Map();
      for (const a of legal) {
        const text = displayNotation(pos, a, { legal });
        assert.ok(!seen.has(text), `"${text}" is both ${actionCode(a)} and ${actionCode(seen.get(text) || a)}`);
        seen.set(text, a);
        if (a.castle) {
          castles++;
          kinds.add(text.startsWith('O-O') ? text : 'other');
          assert.equal(matchTyped(pos, text, undefined, legal).action, a, `"${text}" reads back`);
        }
      }
      // Castle whenever possible half the time, and slide often, so unusual castles come up
      const castling = legal.filter(a => a.castle), slides = legal.filter(a => a.type === 'slide');
      const r = random();
      pos = apply(pos, castling.length && r < 0.5 ? pick(castling) : slides.length && r < 0.8 ? pick(slides) : pick(legal));
    }
  }
  assert.ok(castles >= 20, `enough castles to mean something (${castles})`);
  assert.ok(kinds.has('other'), 'some castles other than O-O and O-O-O');
});
