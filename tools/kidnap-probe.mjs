// Opening probe: is any first-move slide dangerous now that ko forbids undoing it?
//
// Before ko, a "kidnap" (White slides Black's king block forward on move 1) was harmless
// because Black could slide it straight back. Ko forbids that undo for one turn. This probe
// searches a few plies ahead from both starting positions and reports, for every White
// first action, the best result White can force: checkmate, or material won.
//
//   node tools/kidnap-probe.mjs [plies after the first action, default 4] [full|line|exact|none]
//
// It is a shallow search, so it can only find SHORT forced wins. "Nothing found" means
// no forced mate or material win within the search depth, not "the opening is balanced".
// Simplifications: material is the only measure (pawn 1, knight 3, bishop 3, rook 5,
// queen 9); captures are followed to the end of the exchange so a half-finished trade
// isn't counted as a win; a slide's promotion choice is treated as the slider's.
import { startPosition, generate, apply, inCheck, actionCode, EXACT_KO, LINE_KO, FULL_KO, NO_KO } from '../js/rules/core.js';

const DEPTH = Number(process.argv[2]) || 4;
const RULES = { exact: EXACT_KO, line: LINE_KO, full: FULL_KO, none: NO_KO }[process.argv[3] || 'full'];
if (!RULES) { console.error('ko rule must be full, line, exact or none'); process.exit(2); }
const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const MATE = 1000;
let nodes = 0;

function material(pos) {
  let v = 0;
  for (const p of pos.squares) if (p) v += p.c === 'w' ? VALUE[p.t] : -VALUE[p.t];
  return v;
}

// Captures first (biggest victim, smallest attacker), then slides, then quiet moves
function ordered(pos, capturesOnly = false) {
  const out = [];
  for (const a of generate(pos, RULES)) {
    let gain = 0;
    if (a.type === 'slide') gain = 0.5;
    else {
      const victim = pos.squares[a.to];
      if (victim) gain = VALUE[victim.t] * 10 - VALUE[pos.squares[a.from].t];
      else if (a.ep) gain = 9;
      if (a.promo === 'q') gain += 8;
    }
    if (capturesOnly && (a.type === 'slide' || gain < 1)) continue;
    out.push({ a, gain });
  }
  return out.sort((x, y) => y.gain - x.gain).map(x => x.a);
}

// Follows captures until the position is quiet. Score is from the side to move's view.
function quiesce(pos, alpha, beta, depth) {
  nodes++;
  const stand = (pos.toMove === 'w' ? 1 : -1) * material(pos);
  if (depth === 0 || stand >= beta) return stand;
  if (stand > alpha) alpha = stand;
  for (const a of ordered(pos, true)) {
    const v = -quiesce(apply(pos, a, RULES), -beta, -alpha, depth - 1);
    if (v >= beta) return v;
    if (v > alpha) alpha = v;
  }
  return alpha;
}

// Score from the side to move's view. Mate scores prefer the faster mate.
function search(pos, depth, alpha, beta, ply) {
  nodes++;
  const actions = ordered(pos);
  if (actions.length === 0) return inCheck(pos, pos.toMove) ? -(MATE - ply) : 0;
  if (depth === 0) return quiesce(pos, alpha, beta, 4);
  for (const a of actions) {
    const v = -search(apply(pos, a, RULES), depth - 1, -beta, -alpha, ply + 1);
    if (v >= beta) return v;
    if (v > alpha) alpha = v;
  }
  return alpha;
}

function verdict(v) {
  if (v > MATE - 100) return `White mates within ${Math.ceil((MATE - v) / 2)} moves`;
  if (v < -(MATE - 100)) return `Black mates within ${Math.ceil((MATE + v) / 2)} moves`;
  if (v === 0) return 'level';
  return v > 0 ? `White wins ${v} point(s) of material` : `Black wins ${-v} point(s) of material`;
}

console.log(`Searching ${DEPTH} plies after each White first action (ko rule: ${RULES.ko || 'none'}).\n`);
let worst = 0;
for (const gap of ['e3', 'e5']) {
  const start = Date.now();
  const pos = startPosition(gap);
  console.log(`Start with the gap at ${gap}:`);
  const rows = generate(pos, RULES).map(a => ({ a, v: -search(apply(pos, a, RULES), DEPTH, -MATE, MATE, 1) }));
  for (const { a, v } of rows.filter(r => r.a.type === 'slide')) console.log(`  slide ${actionCode(a).padEnd(8)} ${verdict(v)}`);
  const moves = rows.filter(r => r.a.type === 'move');
  const notLevel = moves.filter(r => r.v !== 0);
  console.log(`  ${moves.length} piece moves: ${notLevel.length ? notLevel.map(r => `${actionCode(r.a)} ${verdict(r.v)}`).join('; ') : 'all level'}`);
  worst = Math.max(worst, ...rows.map(r => Math.abs(r.v)));
  console.log(`  (${((Date.now() - start) / 1000).toFixed(0)} s)\n`);
}
console.log(`${nodes} positions searched.`);
console.log(worst === 0
  ? `Result: no forced mate or material win for either side within ${DEPTH + 1} plies of the start.`
  : 'Result: at least one first action leads to a forced gain. See the lines above.');
