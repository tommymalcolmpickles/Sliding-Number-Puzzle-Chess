// Opening probe: is any first-move slide dangerous now that ko forbids undoing it?
//
// Before ko, a "kidnap" (White slides Black's king block forward on move 1) was harmless
// because Black could slide it straight back. Ko forbids that undo for one turn. This probe
// searches a few plies ahead from both starting positions and reports, for every White
// first action, the best result White can force: checkmate, or material won.
//
//   node tools/kidnap-probe.mjs [plies after the first action, default 4]
//
// It is a shallow search, so it can only find SHORT forced wins. "Nothing found" means
// no forced mate or material win within the search depth, not "the opening is balanced".
// Simplifications: promotions always make a queen; material is the only measure
// (pawn 1, knight 3, bishop 3, rook 5, queen 9); captures are followed to the end of the
// exchange so a half-finished trade isn't counted as a win.
import { makeGame, name, blockName } from '../tests/helpers/harness.mjs';

const DEPTH = Number(process.argv[2]) || 4;
const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const MATE = 1000;
let nodes = 0;

function material(g) {
  let v = 0;
  for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
    const p = g.board.board[r][c];
    if (p) v += p.c === 'w' ? VALUE[p.t] : -VALUE[p.t];
  }
  return v;
}

function save(g) { return { board: g.board.snapshot(), ep: g.enPassantManager.snapshot(), ko: g.ko, toMove: g.toMove }; }
function load(g, s) { g.board.restore(s.board, true); g.enPassantManager.restore(s.ep); g.ko = s.ko; g.toMove = s.toMove; }

function listActions(g, capturesOnly = false) {
  const out = [];
  for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
    const p = g.board.pieceAt({ r, c });
    if (!p || p.c !== g.toMove) continue;
    for (const m of g.moveGenerator.legalMoves({ r, c })) {
      const victim = g.board.pieceAt(m);
      const enPassant = p.t === 'p' && m.c !== c && !victim;
      if (capturesOnly && !victim && !enPassant) continue;
      out.push({ from: { r, c }, to: m, gain: victim ? VALUE[victim.t] * 10 - VALUE[p.t] : enPassant ? 9 : 0 });
    }
  }
  if (!capturesOnly) for (const s of g.moveGenerator.legalSlideTargets().legal) out.push({ slide: s, gain: 0.5 });
  return out.sort((a, b) => b.gain - a.gain);
}

// Applies an action with the engine's own board functions, without the record or dialogs.
function apply(g, a) {
  const mover = g.toMove;
  if (a.slide) {
    const originalGap = { ...g.board.gap };
    g.board.multiSlideSection(g.moveGenerator.determineSlideChain(a.slide.sr, a.slide.sc));
    const promos = g.board.findBackRankPromos();
    for (const p of promos) g.board.board[p.r][p.c] = { t: 'q', c: p.color, moved: true };
    g.enPassantManager.clearTarget();
    g.ko = promos.length ? null : originalGap;
  } else {
    const p = g.board.pieceAt(a.from);
    const isCastle = p.t === 'k' && (Math.abs(a.to.c - a.from.c) > 1 || Math.abs(a.to.r - a.from.r) > 1);
    if (isCastle) g.board.applyCastle(a.from, a.to);
    else {
      const victim = g.board.pieceAt(a.to);
      g.board.movePiece(a.from, a.to);
      if (p.t === 'p' && a.to.c !== a.from.c && !victim) g.enPassantManager.handleCapture(a.to, p.c);
    }
    const promos = g.board.findBackRankPromos();
    for (const q of promos) g.board.board[q.r][q.c] = { t: 'q', c: q.color, moved: true };
    if (p.t === 'p' && Math.abs(a.to.r - a.from.r) === 2 && !promos.length) g.enPassantManager.setAfterDoubleMove(a.from, a.to, p.c);
    else g.enPassantManager.clearTarget();
    g.ko = null;
  }
  g.toMove = mover === 'w' ? 'b' : 'w';
}

// Follows captures until the position is quiet. Score is from the side to move's view.
function quiesce(g, alpha, beta, depth) {
  nodes++;
  const sign = g.toMove === 'w' ? 1 : -1;
  const stand = sign * material(g);
  if (depth === 0 || stand >= beta) return stand;
  if (stand > alpha) alpha = stand;
  for (const a of listActions(g, true)) {
    const s = save(g);
    apply(g, a);
    const v = -quiesce(g, -beta, -alpha, depth - 1);
    load(g, s);
    if (v >= beta) return v;
    if (v > alpha) alpha = v;
  }
  return alpha;
}

// Score from the side to move's view. Mate scores prefer the faster mate.
function search(g, depth, alpha, beta, ply) {
  nodes++;
  const acts = listActions(g);
  if (acts.length === 0) return g.moveGenerator.isKingInCheck(g.toMove) ? -(MATE - ply) : 0;
  if (depth === 0) return quiesce(g, alpha, beta, 4);
  for (const a of acts) {
    const s = save(g);
    apply(g, a);
    const v = -search(g, depth - 1, -beta, -alpha, ply + 1);
    load(g, s);
    if (v >= beta) return v;
    if (v > alpha) alpha = v;
  }
  return alpha;
}

function label(a) {
  return a.slide ? `slide @${blockName(a.slide)}` : `${name(a.from)}-${name(a.to)}`;
}
function verdict(v) {
  if (v > MATE - 100) return `White mates within ${Math.ceil((MATE - v) / 2)} moves`;
  if (v < -(MATE - 100)) return `Black mates within ${Math.ceil((MATE + v) / 2)} moves`;
  if (v === 0) return 'level';
  return v > 0 ? `White wins ${v} point(s) of material` : `Black wins ${-v} point(s) of material`;
}

console.log(`Searching ${DEPTH} plies after each White first action (ko in force).\n`);
let worst = 0;
for (const gap of ['e3', 'e5']) {
  const g = makeGame({ gap });
  const start = Date.now();
  console.log(`Start with the gap at ${gap}:`);
  const rows = [];
  for (const a of listActions(g)) {
    const s = save(g);
    apply(g, a);
    const v = -search(g, DEPTH, -MATE, MATE, 1);   // from White's view
    load(g, s);
    rows.push({ a, v });
  }
  for (const { a, v } of rows.filter(r => r.a.slide)) console.log(`  ${label(a).padEnd(14)} ${verdict(v)}`);
  const moves = rows.filter(r => !r.a.slide);
  const nonLevel = moves.filter(r => r.v !== 0);
  console.log(`  ${moves.length} piece moves: ${nonLevel.length ? nonLevel.map(r => `${label(r.a)} ${verdict(r.v)}`).join('; ') : 'all level'}`);
  worst = Math.max(worst, ...rows.map(r => Math.abs(r.v)));
  console.log(`  (${((Date.now() - start) / 1000).toFixed(0)} s)\n`);
}
console.log(`${nodes} positions searched.`);
console.log(worst === 0
  ? `Result: no forced mate or material win for either side within ${DEPTH + 1} plies of the start.`
  : 'Result: at least one first action leads to a forced gain. See the lines above.');
