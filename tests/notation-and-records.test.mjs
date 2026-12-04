// Notation v2, SNPC-FEN, the text record and the compact form (replay links and saves).
// Every format must round-trip: write a game or position out, read it back, and get exactly
// the same thing, checked over many random games as well as on hand-picked cases.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startPosition, makePosition, generate, apply, positionKey, actionCode, blockFromName as block, sqFromName as sq, EXACT_KO } from '../js/rules/core.js';
import { Match } from '../js/rules/match.js';
import { toFEN, fromFEN } from '../js/rules/fen.js';
import { displayNotation, matchTyped, gameTexts } from '../js/rules/notation.js';
import { recordText, parseRecord, encodeGame, decodeGame, movesText } from '../js/rules/record.js';

function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// Random games, sliding often so ko, multi-slides and promotions by slide come up
function randomGame(seed, { gap = seed % 2 ? 'e5' : 'e3', position = null, plies = 120 } = {}) {
  const random = rng(seed);
  const match = position ? new Match({ position }) : new Match({ gap });
  while (!match.over && match.actions.length < plies) {
    const legal = match.legal;
    const slides = legal.filter(a => a.type === 'slide');
    const pool = slides.length && random() < 0.35 ? slides : legal;
    match.play(pool[Math.floor(random() * pool.length)]);
  }
  return match;
}

const SETUPS = [
  {},
  { position: makePosition({ pieces: 'wKe1 wRh1 wRa1 wRe5 wPd2 wPg6 bKe8 bRh8 bRa8 bP*c4 bPb7', gap: 'c5' }) },
  { position: makePosition({ pieces: 'wK*a1 wP*b6 wP*c7 wPf6 wP*h7 bK*a8 bP*d3 bP*e2 bPg3 bP*h2 wN*d5 bN*e4', gap: 'g5' }) },
];
const games = [];
for (let s = 0; s < 40; s++) games.push(randomGame(500 + s, SETUPS[s % SETUPS.length]));

function* positionsOf(match) {
  let pos = match.start;
  yield pos;
  for (const a of match.actions) { pos = apply(pos, a, match.rules); yield pos; }
}

// ---------- SNPC-FEN ----------

test('SNPC-FEN: the two starting positions are written as the spec shows', () => {
  assert.equal(toFEN(startPosition('e3')), 'rnbqkbnr/pppppppp/8/8/4**2/4**2/PPPPPPPP/RNBQKBNR w KQkq - - - 0 1');
  assert.equal(toFEN(startPosition('e5')), 'rnbqkbnr/pppppppp/4**2/4**2/8/8/PPPPPPPP/RNBQKBNR w KQkq - - - 0 1');
});

test('SNPC-FEN round-trips every position of many random games, keeping the legal actions', () => {
  let n = 0;
  for (const match of games) {
    for (const pos of positionsOf(match)) {
      const fen = toFEN(pos);
      const back = fromFEN(fen);
      assert.equal(toFEN(back), fen);
      assert.equal(positionKey(back), positionKey(pos), fen);
      assert.deepEqual(generate(back).map(actionCode).sort(), generate(pos).map(actionCode).sort(), fen);
      n++;
    }
  }
  assert.ok(n > 3000, `${n} positions`);
});

test('SNPC-FEN fields 1-6 are the repetition rule\'s "same position", no more and no less', () => {
  const byKey = new Map(), byFen = new Map();
  for (const match of games) {
    for (const pos of positionsOf(match)) {
      const key = positionKey(pos), fen6 = toFEN(pos).split(' ').slice(0, 6).join(' ');
      if (byKey.has(key)) assert.equal(byKey.get(key), fen6); else byKey.set(key, fen6);
      if (byFen.has(fen6)) assert.equal(byFen.get(fen6), key); else byFen.set(fen6, key);
    }
  }
});

test('SNPC-FEN writes castling rooks, double-step exceptions and ko', () => {
  // A rook castling vertically from e5, a never-moved pawn slid to c4, a moved pawn on d2
  const pos = makePosition({ pieces: 'wKe1 wRh1 wRe5 wP*d2 bKe8 bRa8 bPc4', gap: 'g5', toMove: 'b' });
  const fen = toFEN(pos);
  assert.equal(fen.split(' ').slice(2, 5).join(' '), 'KE5q - c4d2');
  // Ko after a slide: the exact reverse is named in machine form
  const after = apply(startPosition('e3'), { type: 'slide', origin: block('e5'), gap: block('e3') });
  assert.equal(toFEN(after).split(' ')[5], '@e3e5');
});

test('SNPC-FEN refuses malformed input with a reason', () => {
  assert.throws(() => fromFEN('8/8/8/8/8/8/8/8 w - - - - 0 1'), /no gap/);
  assert.throws(() => fromFEN('rnbqkbnr/pppppppp/8/8/4*3/4**2/PPPPPPPP/RNBQKBNR w KQkq - - - 0 1'), /whole blocks/);
  assert.throws(() => fromFEN('rnbqkbnr/pppppppp/8/8/4**2/4**2/PPPPPPPP/RNBQKBNR w KQkq - -'), /8 fields/);
  assert.throws(() => fromFEN('rnbqkbnr/pppppppp/8/8/4**2/4**2/PPPPPPPP/RNBQKBNR w KQkx - - - 0 1'), /castling/);
});

// ---------- Display notation ----------

const text = (pos, a) => displayNotation(pos, a, { legal: generate(pos) });

test('slides are written @pushed-gap, with both ends for a multi-slide', () => {
  const pos = startPosition('e3');
  assert.equal(text(pos, { type: 'slide', origin: block('e5'), gap: block('e3') }), '@e5-e3');
  assert.equal(text(pos, { type: 'slide', origin: block('e7'), gap: block('e3') }), '@e7-e3');
  assert.equal(text(pos, { type: 'slide', origin: block('a3'), gap: block('e3') }), '@a3-e3');
});

test('promotion by slide: the slider\'s own single pawn reads like a move; any other names its square', () => {
  // White's pawn on c6 rides block c5 up into c7: White's own single pawn
  const own = makePosition({ pieces: 'wKa1 wP*c6 bKh5', gap: 'c7' });
  const up = generate(own).find(a => a.type === 'slide' && a.origin === block('c5') && a.gap === block('c7') && a.promos[0] === 'q');
  assert.equal(text(own, up), '@c5-c7=Q');
  // White slides Black's pawn on e2 down to e1: the owner (Black) chooses
  const theirs = makePosition({ pieces: 'wKa8 bKh8 bP*e3', gap: 'e1' });
  const down = generate(theirs).find(a => a.type === 'slide' && a.origin === block('e3') && a.promos[0] === 'n');
  assert.equal(text(theirs, down), '@e3-e1=e1N');
});

test('castling: O-O and O-O-O only for the standard two; any other castle is the king\'s two-square move', () => {
  const pos = makePosition({ pieces: 'wKe1 wRh1 wRa1 wRe5 bKa8', gap: 'g5' });
  const legal = generate(pos);
  const castles = legal.filter(a => a.castle).map(a => text(pos, a)).sort();
  assert.deepEqual(castles, ['Ke1-e3', 'O-O', 'O-O-O']);
});

test('the move list has standard numbering, and old v1.2 slides can still be written', () => {
  const m = new Match({ gap: 'e3' });
  m.play({ type: 'move', from: sq('d2'), to: sq('d4') });
  m.play({ type: 'slide', origin: block('e1'), gap: block('e3') });
  m.play({ type: 'move', from: sq('b1'), to: sq('c3') });
  assert.equal(movesText(m), '1. d4 @e1-e3 2. Nc3');
  assert.deepEqual(gameTexts(m.start, m.actions, m.rules, 'sections'), ['d4', '[15]↑', 'Nc3']);
});

// ---------- Typed actions ----------

test('every legal action, typed as the game writes it or in machine form, is read back as itself', () => {
  let n = 0;
  for (const match of games.slice(0, 12)) {
    for (const pos of positionsOf(match)) {
      const legal = generate(pos);
      for (const a of legal) {
        for (const typed of [displayNotation(pos, a, { legal }), actionCode(a)]) {
          const got = matchTyped(pos, typed, undefined, legal);
          assert.ok(got.action, `${typed}: ${got.error}`);
          assert.equal(actionCode(got.action), actionCode(a), typed);
          n++;
        }
      }
    }
  }
  assert.ok(n > 20000, `${n} actions read`);
});

test('typing is forgiving where the spec says so, and explains a refusal', () => {
  const pos = startPosition('e3');
  const read = t => { const r = matchTyped(pos, t); return r.action ? actionCode(r.action) : r.error; };
  assert.equal(read('@E5-E3'), '@e5e3');
  assert.equal(read('@e5e3'), '@e5e3');
  assert.equal(read('@ e5 - e3 +'), '@e5e3');
  assert.equal(read('[7]↓'), '@e5e3', 'the old section style: block 7 (e5) pushed down');
  assert.equal(read('[7]v'), '@e5e3');
  assert.equal(read('Nc3'), 'b1c3');
  assert.equal(read('b1c3'), 'b1c3');
  assert.match(read('Nf6'), /isn't a legal move or slide/);
  assert.match(read(''), /Type a move/);
  const castle = makePosition({ pieces: 'wKe1 wRh1 bKa8', gap: 'c5' });
  assert.equal(actionCode(matchTyped(castle, '0-0').action), 'e1g1');
});

test('en passant may be typed with or without "e.p."', () => {
  const pos = apply(makePosition({ pieces: 'wKa1 wP*e5 bKh8 bPd7', gap: 'g1', toMove: 'b' }), { type: 'move', from: sq('d7'), to: sq('d5') });
  assert.equal(actionCode(matchTyped(pos, 'exd6').action), 'e5d6');
  assert.equal(actionCode(matchTyped(pos, 'exd6 e.p.').action), 'e5d6');
  assert.equal(actionCode(matchTyped(pos, 'exd6ep').action), 'e5d6');
});

// ---------- The text record ----------

function endings(match, seed) {
  // Give some unfinished games an ending the moves don't show
  if (match.over) return;
  const kind = seed % 4;
  if (kind === 1) match.resign(match.toMove);
  else if (kind === 2) match.agreeDraw();
  // Online play's endings: lost on time, a timeout drawn, an aborted game
  else if (kind === 3) [() => match.timeout(match.toMove), () => match.timeout(match.toMove, true), () => match.abort()][Math.floor(seed / 4) % 3]();
}

test('records round-trip: the same actions, the same result, the same record', () => {
  games.forEach((g, i) => {
    const match = randomGame(500 + i, SETUPS[i % SETUPS.length]);
    endings(match, i);
    const rec = recordText(match, { build: 'v-test', date: '2026.11.29' });
    const { match: back, error } = parseRecord(rec);
    assert.equal(error, null, rec);
    assert.deepEqual(back.actions.map(actionCode), match.actions.map(actionCode));
    assert.deepEqual(back.result, match.result);
    assert.equal(recordText(back, { build: 'v-test', date: '2026.11.29' }), rec);
  });
});

test('a record has the full header', () => {
  const match = randomGame(7);
  match.resign('w');
  const rec = recordText(match, { build: 'v1.4.0', date: '2026.11.29' });
  for (const tag of ['Event "Casual game"', 'Date "2026.11.29"', 'White "?"', 'Black "?"', 'Variant "Sliding Number Puzzle Chess"', 'Rules "full-ko"', 'GapStart "e5"', 'Build "v1.4.0"', 'Result "0-1"', 'Termination "Resignation"']) {
    assert.ok(rec.includes(`[${tag}]`), tag);
  }
  assert.match(rec, /0-1\n$/);
});

test('a v1.2 record (section-style slides, exact ko) is read under its own rules', () => {
  const old = '[Rules "canon-ko"]\n[GapStart "e3"]\n\n1.d4 [15]↑ 2.Nc3 *\n';
  const { match, error } = parseRecord(old);
  assert.equal(error, null);
  assert.equal(match.rules, EXACT_KO);
  assert.deepEqual(match.actions.map(actionCode), ['d2d4', '@e1e3', 'b1c3']);
});

test('a broken record keeps the game up to the bad move and says which one', () => {
  const { match, error, failedAt } = parseRecord('[GapStart "e3"]\n1. d4 d5 2. Ke3 *');
  assert.equal(failedAt, 2);
  assert.equal(match.actions.length, 2);
  assert.match(error, /Move 2\. \("Ke3"\)/);
  assert.match(parseRecord('1. e4').error, /where the gap started/);
  assert.match(parseRecord('[Rules "chaos"]\n[GapStart "e3"]').error, /rules this version doesn't know/);
});

// ---------- The compact form ----------

test('the compact form round-trips every game, including endings the moves don\'t show', () => {
  games.forEach((g, i) => {
    const match = randomGame(500 + i, SETUPS[i % SETUPS.length]);
    endings(match, i);
    const code = encodeGame(match);
    const { match: back, error } = decodeGame(code);
    assert.equal(error, null, code);
    assert.deepEqual(back.actions.map(actionCode), match.actions.map(actionCode));
    assert.deepEqual(back.result, match.result);
    assert.equal(encodeGame(back), code);
  });
});

test('the compact form is short: about 2-3 characters a ply', () => {
  const match = randomGame(11, { plies: 80 });
  const code = encodeGame(match);
  assert.ok(code.length < 80 * 3 + 20, `${code.length} characters for ${match.actions.length} plies`);
  assert.match(code, /^1\.full-ko\.e5\./);
  assert.match(code, /^[A-Za-z0-9._~qrbn-]+$/, 'only characters that are safe in a URL');
});

test('a damaged link shows the game up to the damage', () => {
  const match = randomGame(3, { plies: 20 });
  const code = encodeGame(match);
  const cut = code.slice(0, -4) + '!!';
  const { match: back, error } = decodeGame(cut);
  assert.match(error, /damaged after move \d+\. Showing the game up to there\./);
  assert.ok(back.actions.length > 0 && back.actions.length < match.actions.length);
  assert.match(decodeGame('9.line-ko.e3.').error, /newer or unknown version/);
  assert.match(decodeGame('1.house.e3.').error, /rules this version doesn't know/);
  assert.equal(decodeGame('1.line-ko.e3.').match.actions.length, 0, 'links from v1.3-v1.6 still open');
  assert.equal(decodeGame('1.line-ko.e3.').match.rules.id, 'line-ko', 'and replay by the rules they were played under');
});
