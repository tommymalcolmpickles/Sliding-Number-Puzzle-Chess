// The bot's fast board (js/bot/board.js) must agree with the rules core (js/rules/core.js)
// on every action, in every position: the same legal actions, the same position after each,
// and make/unmake that leaves no trace. One difference by design: when a slide promotes the
// opponent's pawn, the rules core lists every choice of piece, but the owner chooses, and the
// fast board lists only the queen (what the owner is taken to choose).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { startPosition, generate as coreGenerate, apply, actionCode, perft, pawnsToPromote, previewBeforePromotion, CANON, LINE_KO, EXACT_KO, NO_KO } from '../js/rules/core.js';
import { fromFEN } from '../js/rules/fen.js';
import { Board, keyOf, codeOf } from '../js/bot/board.js';

const puzzles = JSON.parse(readFileSync(new URL('../assets/puzzles.json', import.meta.url), 'utf8')).puzzles;

// A seeded random source, so a failure can be replayed
function seeded(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return (s >>> 0) / 4294967296; }; }

// The rules core's legal actions, with the opponent's promoted pawns all queens
function generate(pos, rules) {
  return coreGenerate(pos, rules).filter(a => {
    if (a.type !== 'slide' || !a.promos) return true;
    const after = previewBeforePromotion(pos, a).squares;
    return pawnsToPromote(after).every((sq, i) => after[sq].c === pos.toMove || a.promos[i] === 'q');
  });
}

function compare(pos, rules, where) {
  const board = new Board(rules).load(pos);
  const before = board.key;
  const mine = board.generate([]).map(a => codeOf(board, a)).sort();
  const theirs = generate(pos, rules).map(actionCode).sort();
  assert.deepEqual(mine, theirs, `${where}: the legal actions differ`);
  assert.equal(board.key, before, `${where}: generating changed the position`);
  // Each action leads to the same position (by key) as the rules core's apply
  const list = board.generate([]);
  for (const a of list) {
    const code = codeOf(board, a);
    board.make(a);
    const core = apply(pos, generate(pos, rules).find(x => actionCode(x) === code), rules);
    assert.equal(board.key, keyOf(core), `${where}: after ${code} the positions differ`);
    assert.equal(board.halfmove, core.halfmove, `${where}: after ${code} the turn count differs`);
    board.unmake();
    assert.equal(board.key, before, `${where}: unmaking ${code} left a trace`);
  }
}

test('in many random games, under every rule set, the fast board lists exactly the legal actions and reaches the same positions', () => {
  const random = seeded(7);
  let positions = 0;
  for (const rules of [CANON, LINE_KO, EXACT_KO, NO_KO]) {
    for (let game = 0; game < 12; game++) {
      let pos = startPosition(game % 2 ? 'e5' : 'e3');
      for (let ply = 0; ply < 120; ply++) {
        compare(pos, rules, `${rules.id} game ${game} ply ${ply}`);
        positions++;
        const legal = generate(pos, rules);
        if (!legal.length) break;
        // Favour captures and slides a little, so the games reach odd positions sooner
        const pick = legal[Math.floor(random() * legal.length)];
        pos = apply(pos, pick, rules);
      }
    }
  }
  assert.ok(positions > 3000);
});

test('the fast board agrees on every puzzle position, two plies deep (promotion slides, odd castles, en passant)', () => {
  for (const p of puzzles) {
    const pos = fromFEN(p.fen);
    compare(pos, CANON, p.id);
    for (const a of generate(pos)) compare(apply(pos, a), CANON, `${p.id} after ${actionCode(a)}`);
  }
});

test('perft from both starts matches the rules core', () => {
  const count = (board, depth) => {
    if (!depth) return 1;
    let n = 0;
    for (const a of board.generate([])) { board.make(a); n += count(board, depth - 1); board.unmake(); }
    return n;
  };
  for (const gap of ['e3', 'e5']) {
    const pos = startPosition(gap);
    assert.equal(count(new Board().load(pos), 3), perft(pos, 3), gap);
  }
});
