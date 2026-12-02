// Finds puzzle candidates by searching random positions on every CPU core.
//
//   node tools/puzzle-finder.mjs [seconds, default 60] [output, default shots/puzzle-candidates.jsonl]
//
// The positions are random but biased toward ones that make puzzles: the defending king near
// an edge with the attackers close by, plus features that bring this variant's rules into
// play (pawns near promotion on both sides, pawns that have never moved standing away from
// home, an unmoved king and rook lined up for an odd castle). Each position is tried as:
//   mate 1 / mate 2   exactly one first action forces mate, and it isn't a plain chess one
//                     (it slides, castles oddly, double-steps from away, promotes by slide...)
//   survive 1         the side to move faces mate in one, and exactly one action escapes it
// Candidates are written one JSON object per line, with tags, for a person to choose from.
// Nothing found here ships until it is added to puzzles/source.json and proved again.
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { cpus } from 'node:os';
import { appendFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { makePosition, generate, apply, inCheck, opponent, CANON } from '../js/rules/core.js';
import { toFEN } from '../js/rules/fen.js';
import { forcesMate, mateKeys, mateDecisions } from '../js/rules/solve.js';
import { prove } from './puzzles.mjs';

const FILES = 'abcdefgh';
const BLOCKS = ['a1', 'c1', 'e1', 'g1', 'a3', 'c3', 'e3', 'g3', 'a5', 'c5', 'e5', 'g5', 'a7', 'c7', 'e7', 'g7'];
// Tags that make a puzzle this variant's own; a candidate needs at least one
const SPECIAL = ['push', 'slide', 'elevator', 'their-pawn', 'kidnap', 'ko-lock', 'odd-castling', 'surprise-double-step', 'mate-by-slide', 'underpromotion', 'en-passant'];

function finder(seed, until) {
  const rnd = () => { seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const pick = a => a[Math.floor(rnd() * a.length)];
  const chance = p => rnd() < p;
  const sq = (f, r) => (f >= 0 && f < 8 && r >= 1 && r <= 8 ? FILES[f] + r : null);
  const near = (s, d) => sq(FILES.indexOf(s[0]) + Math.round((rnd() * 2 - 1) * d), Number(s[1]) + Math.round((rnd() * 2 - 1) * d));
  let tried = 0;

  while (Date.now() < until) {
    tried++;
    const gap = pick(BLOCKS);
    const gf = FILES.indexOf(gap[0]), gr = Number(gap[1]);
    const used = new Set();
    const ok = s => s && !used.has(s) && !(FILES.indexOf(s[0]) - gf in { 0: 1, 1: 1 } && Number(s[1]) - gr in { 0: 1, 1: 1 });
    const put = s => (ok(s) ? (used.add(s), s) : null);
    const anywhere = () => { for (;;) { const s = put(sq(Math.floor(rnd() * 8), 1 + Math.floor(rnd() * 8))); if (s) return s; } };
    const toks = [];
    const add = (c, t, s, moved = true) => { if (s) toks.push(c + t + (moved ? '*' : '') + s); };

    // The defender (Black): its king near an edge, a few guards
    const edge = pick(['rank', 'file', 'corner', 'any']);
    let bk;
    for (let i = 0; i < 20 && !bk; i++) {
      const f = edge === 'file' || edge === 'corner' ? pick([0, 7, 1, 6]) : Math.floor(rnd() * 8);
      const r = edge === 'rank' || edge === 'corner' ? pick([8, 7]) : 1 + Math.floor(rnd() * 8);
      bk = put(sq(f, r));
    }
    if (!bk) continue;
    add('b', 'K', bk);
    for (let i = Math.floor(rnd() * 3); i > 0; i--) { const s = put(near(bk, 1.6)); if (s && !/[18]/.test(s[1])) add('b', 'P', s, s[1] !== '7'); }
    if (chance(0.35)) add('b', pick(['N', 'B', 'R']), put(near(bk, 3)));
    // Their pawn: black pawns near the bottom, which a White slide could carry to rank 1
    if (chance(0.35)) for (let i = 1 + Math.floor(rnd() * 2); i > 0; i--) add('b', 'P', put(sq(Math.floor(rnd() * 8), pick([2, 3]))));
    // En passant: Black's pawn has just stepped two squares, landing beside a white pawn
    let epFile = null;
    if (chance(0.15)) {
      const f = 1 + Math.floor(rnd() * 6), side = pick([-1, 1]);
      if (ok(sq(f, 6)) && ok(sq(f, 7)) && put(sq(f, 5)) && put(sq(f + side, 5))) {
        add('b', 'P', sq(f, 5)); add('w', 'P', sq(f + side, 5)); used.add(sq(f, 6)); used.add(sq(f, 7)); epFile = f;
      }
    }

    // The attacker (White)
    const army = pick([['Q'], ['R'], ['R', 'R'], ['Q', 'N'], ['R', 'B'], ['R', 'N'], ['Q', 'P'], ['B', 'N'], ['Q', 'B'], ['R', 'P'], ['N', 'N', 'P']]);
    for (const t of army) {
      if (t === 'P') { const s = put(near(bk, 2.5)); if (s && !/[18]/.test(s[1])) add('w', 'P', s, !(chance(0.4) && s[1] !== '2')); continue; }
      add('w', t, put(near(bk, 3.5)));
    }
    // The elevator: a white pawn a slide or two from promoting
    if (chance(0.25)) { const s = put(sq(Math.floor(rnd() * 8), pick([5, 6]))); if (s) add('w', 'P', s); }
    // An odd castle: an unmoved king and rook in one line, 3 or 4 apart
    let wk = null;
    if (chance(0.2)) {
      const k = anywhere(), d = pick([3, 4]) * pick([1, -1]), vertical = chance(0.5);
      const r = vertical ? sq(FILES.indexOf(k[0]), Number(k[1]) + d) : sq(FILES.indexOf(k[0]) + d, Number(k[1]));
      if (r && put(r)) { wk = k; add('w', 'K', k, false); add('w', 'R', r, false); } else used.delete(k);
    }
    if (!wk) { wk = anywhere(); add('w', 'K', wk); }

    let pos;
    try { pos = makePosition({ pieces: toks.join(' '), gap }); } catch { continue; }
    if (epFile !== null) pos = { ...pos, ep: { sq: 16 + epFile, by: 'b' } };
    if (inCheck(pos, 'b')) continue;
    const memo = new Map();
    let goal = null;
    if (inCheck(pos, 'w') || generate(pos, CANON).length < 6) continue;
    const m1 = mateDecisions(pos, 1, CANON, memo);
    if (m1.length === 1) goal = 'mate 1';
    else if (!m1.length && toks.length <= 9 && forcesMate(pos, 2, CANON, memo)) goal = mateDecisions(pos, 2, CANON, memo).length === 1 ? 'mate 2' : null;
    let p = epFile !== null ? { fen: toFEN(pos), goal } : { position: toks.join(' '), gap, goal };
    // Defence: the same position with the colours turned round, so White's king is the one
    // under attack. Black (if it were to move) would mate in one; White must find the only escape.
    if (!goal) {
      const mirrored = toks.map(t => (t[0] === 'w' ? 'b' : 'w') + t.slice(1, -1) + (9 - Number(t.slice(-1)))).join(' ');
      const mgap = gap[0] + (8 - Number(gap[1]));
      let mpos;
      try { mpos = makePosition({ pieces: mirrored, gap: mgap }); } catch { continue; }
      if (inCheck(mpos, 'b')) continue;
      const threat = { ...mpos, toMove: 'b' };
      if (mateKeys(threat, 1, CANON, memo).length) {
        const safe = generate(mpos, CANON).filter(a => !forcesMate(apply(mpos, a, CANON), 1, CANON, memo));
        if (safe.length === 1) p = { position: mirrored, gap: mgap, goal: goal = 'survive 1' };
      }
    }
    if (!goal) continue;
    let r;
    try { r = prove(p); } catch { continue; }
    if (r.problems.length || !r.tags.some(t => SPECIAL.includes(t))) continue;
    parentPort.postMessage({ found: { goal, fen: toFEN(r.pos), position: p.position, gap: p.gap, tags: r.tags, line: r.line, pieces: toks.length } });
  }
  parentPort.postMessage({ tried });
}

if (isMainThread) {
  const secs = Number(process.argv[2]) || 60;
  const out = process.argv[3] || 'shots/puzzle-candidates.jsonl';
  mkdirSync(path.dirname(out), { recursive: true });
  const until = Date.now() + secs * 1000;
  const n = cpus().length;
  let tried = 0, found = 0, done = 0;
  const counts = {};
  for (let i = 0; i < n; i++) {
    const w = new Worker(fileURLToPath(import.meta.url), { workerData: { seed: (Date.now() + i * 7919) | 0, until } });
    w.on('message', m => {
      if (m.found) { found++; for (const t of m.found.tags) counts[t] = (counts[t] || 0) + 1; counts[m.found.goal] = (counts[m.found.goal] || 0) + 1; appendFileSync(out, JSON.stringify(m.found) + '\n'); }
      if (m.tried !== undefined) { tried += m.tried; if (++done === n) console.log(`${n} workers tried ${tried} positions in ${secs}s and found ${found} candidates (appended to ${out}).\n` + JSON.stringify(counts)); }
    });
    w.on('error', e => { console.error(e); });
  }
} else {
  finder(workerData.seed, workerData.until);
}
