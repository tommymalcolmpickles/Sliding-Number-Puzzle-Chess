// The endgame tables (assets/endgames/, js/bot/endgames.js) must agree with the engine's own
// search wherever the search can see the end, including just after a slide (ko), with
// either colour stronger, and the Strong level must mate by the shortest way.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makePosition, generate, apply, inCheck, sqName, blockName, status } from '../js/rules/core.js';
import { Board } from '../js/bot/board.js';
import { probe, setTable } from '../js/bot/endgames.js';
import { chooseAction, MATE } from '../js/bot/engine.js';
import { loadEndgames } from '../tools/bot-data-node.mjs';

loadEndgames();

function seeded(seed) { let s = seed >>> 0 || 1; return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return (s >>> 0) / 4294967296; }; }

// A random legal position with two kings and a queen or rook, the gap anywhere; sometimes
// reached by a slide, so that ko is set
function randomEnding(random, piece) {
  for (;;) {
    const g = Math.floor(random() * 16), strong = random() < 0.5 ? 'w' : 'b', weak = strong === 'w' ? 'b' : 'w';
    const free = [];
    for (let s = 0; s < 64; s++) if (((s >> 4) << 2 | (s & 7) >> 1) !== g) free.push(s);
    const pick = () => free.splice(Math.floor(random() * free.length), 1)[0];
    const [a, x, b] = [pick(), pick(), pick()];
    let pos;
    try {
      pos = makePosition({ pieces: `${strong}K*${sqName(a)} ${strong}${piece}*${sqName(x)} ${weak}K*${sqName(b)}`, gap: blockName(g), toMove: random() < 0.5 ? 'w' : 'b' });
    } catch { continue; }
    const mover = pos.toMove, other = mover === 'w' ? 'b' : 'w';
    if (inCheck(pos, other)) continue; // the side not to move can't be in check
    if (Math.max(Math.abs((a >> 3) - (b >> 3)), Math.abs((a & 7) - (b & 7))) <= 1) continue;
    // Half the time, step in through a slide by the other side, so ko applies
    if (random() < 0.5) {
      const back = { ...pos, toMove: other };
      if (inCheck(back, mover)) continue;
      const slides = generate(back).filter(s => s.type === 'slide');
      if (!slides.length) continue;
      pos = apply(back, slides[Math.floor(random() * slides.length)]);
    }
    if (status(pos).over) continue;
    return pos;
  }
}

const tableScore = pos => probe(new Board().load(pos), 0, MATE);
const searchScore = (pos, depth) => chooseAction(pos, { level: { name: 'test', depth, settle: 99, ms: 1e9, theirSlides: 'all', noise: 0 } }).score;

test('the tables agree with the search on short mates and on no short mate, after moves and after slides', () => {
  const random = seeded(11);
  let mates = 0, others = 0;
  for (const piece of ['Q', 'R']) {
    for (let n = 0; n < 4000; n++) {
      const pos = randomEnding(random, piece);
      // (With one legal action the engine plays it without searching, so its score says little)
      if (generate(pos).length === 1) continue;
      const t = tableScore(pos);
      assert.notEqual(t, null);
      const pliesToMate = Math.abs(t) > MATE - 1000 ? MATE - Math.abs(t) : Infinity;
      if (pliesToMate <= 4) {
        mates++;
        assert.equal(searchScore(pos, pliesToMate), t, `mate in ${pliesToMate} plies: ${JSON.stringify(pos.squares.map((p, i) => p && p.c + p.t + sqName(i)).filter(Boolean))} gap ${pos.gaps} ko ${JSON.stringify(pos.ko)} ${pos.toMove}`);
      } else if (others < 150) {
        // The table says no mate within 4 plies: the search mustn't find one either
        others++;
        const s = searchScore(pos, 4);
        assert.ok(Math.abs(s) < MATE - 4 - 1, `the search found a mate the table missed (${s})`);
      }
    }
  }
  assert.ok(mates > 20, `${mates} short mates checked`);
});

test('with the tables, Strong mates king and queen against king by the shortest way, against the best defence', () => {
  // A long one: the table's own count, played out by Strong on both sides
  const random = seeded(5);
  let pos;
  do pos = randomEnding(random, 'Q'); while (!(tableScore(pos) > MATE - 1000 && MATE - tableScore(pos) >= 15));
  const plies = MATE - tableScore(pos);
  for (let i = 0; i < plies; i++) pos = apply(pos, chooseAction(pos, { level: 'strong', ms: 500 }).action);
  assert.equal(status(pos).reason, 'checkmate', `mated in exactly ${plies} plies`);
});

test('without the tables loaded, the engine still plays (Strong falls back to searching)', () => {
  const random = seeded(3);
  const pos = randomEnding(random, 'R');
  setTable('r', null);
  try { assert.ok(chooseAction(pos, { level: 'strong', ms: 100 }).action); }
  finally { loadEndgames(); }
});
