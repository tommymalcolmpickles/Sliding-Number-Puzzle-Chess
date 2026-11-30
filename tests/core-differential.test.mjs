// The new rules core must agree with the engine it replaces.
//
// Hundreds of random games are played through both at once. At every turn the two must
// list exactly the same legal actions, and after every action they must hold exactly the
// same position: pieces, rights, gap, en passant square, ko restriction and check.
// The reference is a frozen copy of the v1.1.0 rule code (tests/reference-engine/), which
// played exact ko, so the core is compared under EXACT_KO. Line ko, the standard rule since
// v1.3, is checked against an independent definition in core-line-ko.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startPosition, makePosition, generate, apply, inCheck, isGapSquare, actionCode, sqName, blockName, perft, EXACT_KO } from '../js/rules/core.js';
import { makeReference, referenceActions, referenceApply, referenceState } from './reference-engine/reference.mjs';

// A small seeded random number generator, so a failure can be replayed exactly
function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

function coreState(pos) {
  let s = '';
  for (let i = 0; i < 64; i++) {
    if (isGapSquare(pos, i)) { s += '*'; continue; }
    const p = pos.squares[i];
    s += p ? (p.c === 'w' ? p.t.toUpperCase() : p.t) + (p.moved ? '' : "'") : '.';
  }
  const ko = pos.ko ? blockName(pos.ko.origin) : '-';
  return `${s} ${pos.toMove} ep:${pos.ep ? sqName(pos.ep.sq) + pos.ep.by : '-'} ko:${ko} check:${inCheck(pos, pos.toMove)}`;
}

// The reference lists a promotion once; the core lists it once per piece. Compare without the piece.
const withoutPromotion = a => (a.type === 'move' ? sqName(a.from) + sqName(a.to) : '@' + blockName(a.origin) + blockName(a.gap));

function playTogether(setup, seed, maxPlies) {
  const random = rng(seed);
  let pos = setup.pieces ? makePosition(setup) : startPosition(setup.gap);
  const ref = makeReference(setup);
  const log = [];
  const stats = { plies: 0, castles: 0, enPassants: 0, promotions: 0, slidePromotions: 0, slides: 0 };
  assert.equal(coreState(pos), referenceState(ref), 'starting positions differ');
  for (let ply = 0; ply < maxPlies; ply++) {
    const actions = generate(pos, EXACT_KO);
    const coreList = [...new Set(actions.map(withoutPromotion))].sort();
    assert.deepEqual(coreList, referenceActions(ref), `legal actions differ after: ${log.join(' ')} (seed ${seed})`);
    if (!actions.length) break;
    const a = actions[Math.floor(random() * actions.length)];
    log.push(actionCode(a));
    if (a.castle) stats.castles++;
    if (a.ep) stats.enPassants++;
    if (a.promo) stats.promotions++;
    if (a.promos) stats.slidePromotions++;
    if (a.type === 'slide') stats.slides++;
    referenceApply(ref, withoutPromotion(a), a.promo ? [a.promo] : a.promos || []);
    pos = apply(pos, a, EXACT_KO);
    assert.equal(coreState(pos), referenceState(ref), `positions differ after: ${log.join(' ')} (seed ${seed})`);
    stats.plies++;
  }
  return stats;
}

function run(label, setup, games, maxPlies, firstSeed) {
  const total = { plies: 0, castles: 0, enPassants: 0, promotions: 0, slidePromotions: 0, slides: 0 };
  for (let i = 0; i < games; i++) {
    const s = playTogether(setup, firstSeed + i, maxPlies);
    for (const k of Object.keys(total)) total[k] += s[k];
  }
  return total;
}

test('random games from both starting positions agree at every turn', () => {
  const a = run('e3', { gap: 'e3' }, 120, 120, 1000);
  const b = run('e5', { gap: 'e5' }, 120, 120, 2000);
  assert.ok(a.plies + b.plies > 20000, 'the games should be long enough to mean something');
  assert.ok(a.slides + b.slides > 2000);
});

test('random games rich in castling agree (kings and rooks unmoved, clear lines, several directions)', () => {
  const t = run('castling', { pieces: 'wKe1 wRh1 wRa1 wRe5 wPa2 wPh2 bKe8 bRh8 bRa8 bRd8 bPa7 bPh7', gap: 'c5' }, 150, 30, 3000);
  assert.ok(t.castles > 20, `castles played: ${t.castles}`);
});

test('random games rich in en passant agree (pawns facing each other on many files and ranks)', () => {
  const t = run('en passant', { pieces: 'wKa1 wPb2 wPd2 wPf2 wPh2 wPc4 wPg4 bKa8 bPc7 bPe7 bPg7 bP*a4 bP*e4 bPb5 bPf5', gap: 'g5' }, 500, 24, 4000);
  assert.ok(t.enPassants > 20, `en passant captures played: ${t.enPassants}`);
});

test('random games rich in promotion agree, by move and by slide, for either side', () => {
  const t = run('promotion', { pieces: 'wK*a1 wP*b6 wP*c7 wPf6 wP*h7 bK*a8 bP*d3 bP*e2 bPg3 bP*h2 wN*d5 bN*e4', gap: 'g5' }, 300, 24, 5000);
  assert.ok(t.promotions > 100, `promotions by move: ${t.promotions}`);
  assert.ok(t.slidePromotions > 20, `promotions by slide: ${t.slidePromotions}`);
});

test('random endgames agree (few pieces, so checks, ko and stalemate come up often)', () => {
  run('queen ending', { pieces: 'wK*a5 wQ*e1 bK*a3', gap: 'a1' }, 150, 60, 6000);
  run('rook ending', { pieces: 'wK*c3 wR*h1 bK*e5 bN*b8', gap: 'e3' }, 150, 60, 7000);
});

test('the core counts the same number of action sequences as the old engine did', () => {
  // Depths 1-3 from the two starts, as pinned in perft.test.mjs for the old engine
  assert.deepEqual([1, 2, 3].map(d => perft(startPosition('e3'), d, EXACT_KO)), [21, 538, 12350]);
  assert.deepEqual([1, 2, 3].map(d => perft(startPosition('e5'), d, EXACT_KO)), [26, 558, 15101]);
  assert.deepEqual([1, 2, 3].map(d => perft(makePosition({ pieces: 'wK*a5 wQ*e1 bK*a3', gap: 'a1' }), d, EXACT_KO)), [27, 97, 2749]);
});
