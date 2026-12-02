// Line ko: "the blocks your opponent just slid can't be slid on your next turn". Since v1.7
// (rule set full-ko) that holds after every slide; from v1.3 to v1.6 (line-ko) a slide that
// promoted a pawn created no ko, and games recorded under line-ko still replay that way.
//
// The core implements it as "no push into the gap in the same direction as the exact
// reverse". This test checks that against the rule as players read it, written out
// independently: track which blocks the last slide moved, and forbid any slide that would
// move one of them. Random games are played under both definitions at once, and at every
// turn the legal actions must match exactly.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startPosition, makePosition, generate, apply, actionCode, CANON, LINE_KO, NO_KO } from '../js/rules/core.js';

function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// Blocks are numbered row * 4 + column. A slide from `origin` into `gap` moves every block
// from `origin` up to (not including) `gap` one step toward the gap.
function blocksMoved(origin, gap) {
  const [r0, c0, r1, c1] = [origin >> 2, origin & 3, gap >> 2, gap & 3];
  const dr = Math.sign(r1 - r0), dc = Math.sign(c1 - c0);
  const before = [];
  for (let r = r0, c = c0; r !== r1 || c !== c1; r += dr, c += dc) before.push(r * 4 + c);
  return { before, after: before.map(b => b + dr * 4 + dc) };
}

// The rule as written: start from every action without ko, and drop the slides that would
// move a block the opponent's last slide moved (under line-ko, not after a promoting slide).
function legalByDefinition(pos, last, rules) {
  const all = generate(pos, NO_KO);
  if (!last || last.type !== 'slide' || (last.promos && !rules.promotionKo)) return all;
  const justSlid = new Set(blocksMoved(last.origin, last.gap).after);
  return all.filter(a => a.type !== 'slide' || !blocksMoved(a.origin, a.gap).before.some(b => justSlid.has(b)));
}

function play(setup, games, maxPlies, firstSeed, rules = CANON) {
  let slideReplies = 0, barred = 0;
  for (let g = 0; g < games; g++) {
    const random = rng(firstSeed + g);
    let pos = setup.pieces ? makePosition(setup) : startPosition(setup.gap);
    let last = null;
    const log = [];
    for (let ply = 0; ply < maxPlies; ply++) {
      const core = generate(pos, rules);
      const expected = legalByDefinition(pos, last, rules);
      assert.deepEqual(core.map(actionCode).sort(), expected.map(actionCode).sort(), `after: ${log.join(' ')} (seed ${firstSeed + g})`);
      if (last && last.type === 'slide' && (!last.promos || rules.promotionKo)) { slideReplies++; barred += generate(pos, NO_KO).length - core.length; }
      if (!core.length) break;
      // Slide often, so slide-after-slide comes up a lot
      const slides = core.filter(a => a.type === 'slide');
      const pool = slides.length && random() < 0.5 ? slides : core;
      const a = pool[Math.floor(random() * pool.length)];
      log.push(actionCode(a));
      pos = apply(pos, a, rules);
      last = a;
    }
  }
  return { slideReplies, barred };
}

test('line ko matches "the blocks just slid can\'t be slid" in random games from both starts', () => {
  for (const gap of ['e3', 'e5']) {
    const { slideReplies, barred } = play({ gap }, 60, 80, gap === 'e3' ? 100 : 200);
    assert.ok(slideReplies > 500 && barred > slideReplies, `the games must exercise ko (${slideReplies} replies, ${barred} slides barred)`);
  }
});

const PROMOTIONS = { pieces: 'wK*a1 wP*b6 wP*c7 wPf6 wP*h7 bK*a8 bP*d3 bP*e2 bPg3 bP*h2 wN*d5 bN*e4', gap: 'g5' };

test('line ko matches the definition in endings and around promotions', () => {
  play({ pieces: 'wK*a5 wQ*e1 bK*a3', gap: 'a1' }, 100, 60, 300);
  play(PROMOTIONS, 100, 40, 400);
});

test('under the older line-ko rules, a promoting slide still creates no ko (old games replay as played)', () => {
  play({ gap: 'e3' }, 30, 80, 500, LINE_KO);
  play(PROMOTIONS, 100, 40, 600, LINE_KO);
});
