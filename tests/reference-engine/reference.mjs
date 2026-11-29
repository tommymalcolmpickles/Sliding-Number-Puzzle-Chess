// The reference engine: a frozen copy of the game's rule code as it stood at release
// v1.1.0 (Board, MoveGenerator, EnPassantManager), wrapped so tests can compare the new
// rules core against it action by action. Nothing here is used by the game itself.
import Board from './Board.js';
import MoveGenerator from './MoveGenerator.js';
import EnPassantManager from './EnPassantManager.js';

const FILES = 'abcdefgh';
const sqName = (r, c) => FILES[c] + (8 - r);
const sq = n => ({ r: 8 - Number(n[1]), c: FILES.indexOf(n[0]) });
const blockName = b => FILES[b.sc * 2] + (7 - b.sr * 2);
const block = n => ({ sr: (7 - Number(n[1])) / 2, sc: FILES.indexOf(n[0]) / 2 });

/** pieces: null for the standard start, or "wKe1 bP*e3 ..." ("*" = has moved). gap: block name. */
export function makeReference({ pieces = null, gap = 'e3', toMove = 'w' } = {}) {
  const g = { toMove, ko: null };
  g.board = new Board();
  g.moveGenerator = new MoveGenerator(g);
  g.enPassantManager = new EnPassantManager(g);
  const { sr, sc } = block(gap);
  g.board.sectionIdAt = Array.from({ length: 4 }, (_, a) => Array.from({ length: 4 }, (_, b) => a * 4 + b + 1));
  g.board.sectionIdAt[sr][sc] = 0;
  g.board.gap = { sr, sc };
  if (pieces !== null) {
    g.board.board = Array.from({ length: 8 }, () => Array(8).fill(null));
    for (const tok of pieces.trim().split(/\s+/)) {
      const m = tok.match(/^([wb])([KQRBNP])(\*?)([a-h][1-8])$/);
      const p = sq(m[4]);
      g.board.board[p.r][p.c] = { t: m[2].toLowerCase(), c: m[1], moved: m[3] === '*' };
    }
  }
  return g;
}

/** Legal actions as codes: "g1f3" for moves (no promotion letter), "@e5e3" for slides. */
export function referenceActions(g) {
  const out = [];
  for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
    const p = g.board.pieceAt({ r, c });
    if (!p || p.c !== g.toMove) continue;
    for (const m of g.moveGenerator.legalMoves({ r, c })) out.push(sqName(r, c) + sqName(m.r, m.c));
  }
  const gapName = blockName(g.board.gap);
  for (const s of g.moveGenerator.legalSlideTargets().legal) out.push('@' + blockName(s) + gapName);
  return out.sort();
}

/** Applies an action code. promos: the pieces to promote to, in file order. */
export function referenceApply(g, code, promos = []) {
  const mover = g.toMove;
  const queue = [...promos];
  const promote = () => {
    const list = g.board.findBackRankPromos();
    for (const p of list) g.board.board[p.r][p.c] = { t: queue.shift() || 'q', c: p.color, moved: true };
    return list.length;
  };
  if (code[0] === '@') {
    const origin = block(code.slice(1, 3));
    const originalGap = { ...g.board.gap };
    g.board.multiSlideSection(g.moveGenerator.determineSlideChain(origin.sr, origin.sc));
    const promoted = promote();
    g.enPassantManager.clearTarget();
    g.ko = promoted ? null : originalGap;
  } else {
    const from = sq(code.slice(0, 2)), to = sq(code.slice(2, 4));
    const p = g.board.pieceAt(from);
    const isCastle = p.t === 'k' && (Math.abs(to.c - from.c) > 1 || Math.abs(to.r - from.r) > 1);
    if (isCastle) g.board.applyCastle(from, to);
    else {
      const victim = g.board.pieceAt(to);
      g.board.movePiece(from, to);
      if (p.t === 'p' && to.c !== from.c && !victim) g.enPassantManager.handleCapture(to, p.c);
    }
    const promoted = promote();
    if (p.t === 'p' && Math.abs(to.r - from.r) === 2 && !promoted) g.enPassantManager.setAfterDoubleMove(from, to, p.c);
    else g.enPassantManager.clearTarget();
    g.ko = null;
  }
  g.toMove = mover === 'w' ? 'b' : 'w';
}

/** Everything that defines the reference position, as one string. */
export function referenceState(g) {
  let s = '';
  for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
    if (g.board.isGapSquare(r, c)) { s += '*'; continue; }
    const p = g.board.board[r][c];
    s += p ? (p.c === 'w' ? p.t.toUpperCase() : p.t) + (p.moved ? '' : "'") : '.';
  }
  const ep = g.enPassantManager.getTarget();
  const ko = g.ko ? blockName(g.ko) : '-';
  return `${s} ${g.toMove} ep:${ep ? sqName(ep.r, ep.c) + ep.by : '-'} ko:${ko} check:${g.moveGenerator.isKingInCheck(g.toMove)}`;
}
