// The rules of Sliding Number Puzzle Chess, as pure functions.
//
// Nothing in this file touches the page. A position is plain data, an action is plain data,
// and apply() returns a new position without changing the old one. The same code can
// therefore run the game, the tests, a bot in a Web Worker, or a server.
//
// Squares are numbered 0-63, row by row from a8 (0) to h1 (63).
// Blocks (the 2x2 sections) are numbered 0-15, row by row from a7 (0) to g1 (15), and are
// named by their lower-left square from White's side: a1, c1 ... g7.
//
// Position: { squares, gaps, toMove, ep, ko, halfmove, fullmove }
//   squares   64 entries: null or a piece { id, t, c, moved }
//             (t: 'k','q','r','b','n','p'; c: 'w' or 'b'; moved: has it ever made a move)
//   gaps      the blocks that are empty. The standard game has one; the rules are written
//             for a set so that a variant with more gaps needs no rewrite.
//   toMove    'w' or 'b'
//   ep        null, or { sq, by }: the en passant square and the colour that double-stepped
//   ko        null, or { origin, gap }: the slide the side to move may not play
//   halfmove  turns since the last capture, pawn move or promotion (for the 50-move rule)
//   fullmove  the move number
//
// Action: { type: 'move', from, to, promo?, ep?, castle? }
//      or { type: 'slide', origin, gap, promos? }
//   A slide pushes block `origin` (and any blocks between) one step toward block `gap`.
//   promos lists the pieces chosen for pawns the slide promotes, in file order (a to h).

const FILES = 'abcdefgh';

/**
 * Rule sets. `ko` says which slides the side to move may not play right after the
 * opponent slid:
 *   'line'   the blocks the opponent just slid can't be slid: no push back along that
 *            line, including the longer pushes that bring the blocks home ("partial
 *            undos");
 *   'exact'  only the slide that exactly reverses it;
 *   false    none (the comic's original rules).
 * `promotionKo`: a slide that promotes a pawn creates ko too. Without it, a promoting slide
 * may be pushed straight back (it isn't an undo: the pawn stays promoted).
 *
 * Each game's record names its rule set, so a game is always replayed by the rules it was
 * played under:
 *   full-ko   the standard rules since v1.7: line ko, promoting slides included
 *   line-ko   v1.3 to v1.6: line ko, except after a promoting slide
 *   canon-ko  up to v1.2: exact ko, except after a promoting slide
 *   classic   no ko
 */
export const CANON = Object.freeze({ id: 'full-ko', ko: 'line', promotionKo: true, maxSlide: 3 });
export const FULL_KO = CANON;
export const LINE_KO = Object.freeze({ id: 'line-ko', ko: 'line', maxSlide: 3 });
export const EXACT_KO = Object.freeze({ id: 'canon-ko', ko: 'exact', maxSlide: 3 });
export const NO_KO = Object.freeze({ id: 'classic', ko: false, maxSlide: 3 });

// Is the slide that pushes `origin` toward `gap` forbidden by ko in this position?
// pos.ko records the opponent's last slide as its exact reverse: { origin, gap }.
function koForbids(pos, origin, gap, rules) {
  const k = pos.ko;
  if (!rules.ko || !k || gap !== k.gap) return false;
  if (origin === k.origin) return true; // the exact reverse
  if (rules.ko !== 'line') return false;
  // Line ko: same line, pushing the same way as the exact reverse
  const dir = (a, b) => [Math.sign((b >> 2) - (a >> 2)), Math.sign((b & 3) - (a & 3))];
  const [r1, c1] = dir(k.origin, k.gap), [r2, c2] = dir(origin, gap);
  return r1 === r2 && c1 === c2;
}

export const sqName = i => FILES[i & 7] + (8 - (i >> 3));
export function sqFromName(n) {
  const file = typeof n === 'string' ? FILES.indexOf(n[0]) : -1, rank = typeof n === 'string' ? Number(n[1]) : NaN;
  if (n.length !== 2 || file < 0 || !(rank >= 1 && rank <= 8)) throw new Error('bad square name: ' + JSON.stringify(n));
  return (8 - rank) * 8 + file;
}
export const blockOf = i => ((i >> 4) << 2) | ((i & 7) >> 1);
export const blockName = b => FILES[(b & 3) * 2] + (7 - (b >> 2) * 2);
export function blockFromName(n) {
  const file = typeof n === 'string' ? FILES.indexOf(n[0]) : -1, rank = typeof n === 'string' ? Number(n[1]) : NaN;
  if (n.length !== 2 || file < 0 || file % 2 !== 0 || ![1, 3, 5, 7].includes(rank)) throw new Error('bad block name: ' + JSON.stringify(n));
  return ((7 - rank) / 2) * 4 + file / 2;
}
export const opponent = c => (c === 'w' ? 'b' : 'w');
const blockSquare = b => (b >> 2) * 16 + (b & 3) * 2; // the block's top-left square

const KNIGHT = [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]];
const KING = [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]];
const ROOK = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const BISHOP = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
const PROMOTION_PIECES = ['q', 'r', 'b', 'n'];

// ---------- Building positions ----------

/** The starting position, with the gap at block "e3" (White's side) or "e5" (Black's side). */
export function startPosition(gap = 'e3') {
  const squares = Array(64).fill(null);
  const back = 'rnbqkbnr';
  let id = 0;
  for (let c = 0; c < 8; c++) squares[c] = { id: ++id, t: back[c], c: 'b', moved: false };
  for (let c = 0; c < 8; c++) squares[8 + c] = { id: ++id, t: 'p', c: 'b', moved: false };
  for (let c = 0; c < 8; c++) squares[48 + c] = { id: ++id, t: 'p', c: 'w', moved: false };
  for (let c = 0; c < 8; c++) squares[56 + c] = { id: ++id, t: back[c], c: 'w', moved: false };
  return { squares, gaps: [blockFromName(gap)], toMove: 'w', ep: null, ko: null, halfmove: 0, fullmove: 1 };
}

/**
 * A position from a description, for tests, puzzles and analysis.
 *   pieces: "wKe1 wRh1 bKe8 bP*e4". A "*" after the piece letter means it has already moved.
 *   gap: a block name, or a list of block names.
 */
export function makePosition({ pieces, gap = 'e3', toMove = 'w', halfmove = 0, fullmove = 1 }) {
  const squares = Array(64).fill(null);
  let id = 0;
  for (const tok of pieces.trim().split(/\s+/)) {
    const m = tok.match(/^([wb])([KQRBNP])(\*?)([a-h][1-8])$/);
    if (!m) throw new Error('bad piece: ' + tok);
    squares[sqFromName(m[4])] = { id: ++id, t: m[2].toLowerCase(), c: m[1], moved: m[3] === '*' };
  }
  const gaps = (Array.isArray(gap) ? gap : [gap]).map(blockFromName).sort((a, b) => a - b);
  const pos = { squares, gaps, toMove, ep: null, ko: null, halfmove, fullmove };
  for (let i = 0; i < 64; i++) if (squares[i] && isGapSquare(pos, i)) throw new Error('piece on a gap square: ' + sqName(i));
  return pos;
}

// ---------- Looking at a position ----------

export function isGapSquare(pos, sq) { return pos.gaps.indexOf(blockOf(sq)) !== -1; }

export function kingSquare(pos, color) {
  const S = pos.squares;
  for (let i = 0; i < 64; i++) { const p = S[i]; if (p && p.t === 'k' && p.c === color) return i; }
  return -1;
}

/** Is square `sq` attacked by a piece of colour `by`? Lines stop at the gap; knights jump it. */
export function attacked(pos, sq, by) {
  if (isGapSquare(pos, sq)) return false;
  const S = pos.squares, r = sq >> 3, c = sq & 7;
  // Pawns attack one square diagonally forward
  const pr = by === 'w' ? r + 1 : r - 1;
  if (pr >= 0 && pr < 8) {
    if (c > 0) { const p = S[pr * 8 + c - 1]; if (p && p.c === by && p.t === 'p') return true; }
    if (c < 7) { const p = S[pr * 8 + c + 1]; if (p && p.c === by && p.t === 'p') return true; }
  }
  for (const [dr, dc] of KNIGHT) {
    const rr = r + dr, cc = c + dc;
    if (rr < 0 || rr > 7 || cc < 0 || cc > 7) continue;
    const p = S[rr * 8 + cc];
    if (p && p.c === by && p.t === 'n') return true;
  }
  for (const [dr, dc] of KING) {
    const rr = r + dr, cc = c + dc;
    if (rr < 0 || rr > 7 || cc < 0 || cc > 7) continue;
    const p = S[rr * 8 + cc];
    if (p && p.c === by && p.t === 'k') return true;
  }
  for (let d = 0; d < 8; d++) {
    const straight = d < 4;
    const [dr, dc] = straight ? ROOK[d] : BISHOP[d - 4];
    let rr = r + dr, cc = c + dc;
    while (rr >= 0 && rr < 8 && cc >= 0 && cc < 8) {
      const i = rr * 8 + cc;
      if (isGapSquare(pos, i)) break; // a line never passes through the gap
      const p = S[i];
      if (p) {
        if (p.c === by && (p.t === 'q' || p.t === (straight ? 'r' : 'b'))) return true;
        break;
      }
      rr += dr; cc += dc;
    }
  }
  return false;
}

export function inCheck(pos, color) {
  const k = kingSquare(pos, color);
  return k >= 0 && attacked(pos, k, opponent(color));
}

/**
 * The squares of the pieces of colour `by` that attack square `sq`. For the page, which
 * draws the line of a check; the rules themselves only need attacked().
 */
export function attackers(pos, sq, by) {
  const list = [];
  for (let i = 0; i < 64; i++) {
    const p = pos.squares[i];
    if (!p || p.c !== by) continue;
    // Does this piece alone attack the square? The other pieces of its colour still block
    // lines, so they stay on the board, as pieces that attack nothing.
    const squares = pos.squares.map((q, j) => (q && q.c === by && j !== i ? { ...q, c: opponent(by) } : q));
    if (attacked({ squares, gaps: pos.gaps }, sq, by)) list.push(i);
  }
  return list;
}

/**
 * Where the piece on `from` could move if its own king's safety didn't matter. For the
 * page, to explain why a piece has no legal move (pinned, or simply blocked).
 */
export function movesIgnoringCheck(pos, from) {
  const out = [];
  if (pos.squares[from]) pieceMoves(pos, from, out);
  return out;
}

// ---------- Moves ----------

// Adds every move the piece on `from` could make, without yet asking whether it leaves
// its own king in check.
function pieceMoves(pos, from, out) {
  const S = pos.squares, p = S[from], r = from >> 3, c = from & 7;
  const tryStep = (rr, cc) => {
    if (rr < 0 || rr > 7 || cc < 0 || cc > 7) return;
    const to = rr * 8 + cc;
    if (isGapSquare(pos, to)) return;
    const q = S[to];
    if (!q || q.c !== p.c) out.push({ type: 'move', from, to });
  };
  const ray = (dr, dc) => {
    let rr = r + dr, cc = c + dc;
    while (rr >= 0 && rr < 8 && cc >= 0 && cc < 8) {
      const to = rr * 8 + cc;
      if (isGapSquare(pos, to)) break;
      const q = S[to];
      if (q) { if (q.c !== p.c) out.push({ type: 'move', from, to }); break; }
      out.push({ type: 'move', from, to });
      rr += dr; cc += dc;
    }
  };
  switch (p.t) {
    case 'p': {
      // Pawns always move toward the opponent's side, wherever a slide has carried them
      const dir = p.c === 'w' ? -1 : 1, lastRank = p.c === 'w' ? 0 : 7;
      const addPawn = (to, extra) => {
        if ((to >> 3) === lastRank) for (const promo of PROMOTION_PIECES) out.push({ type: 'move', from, to, promo, ...extra });
        else out.push({ type: 'move', from, to, ...extra });
      };
      const r1 = r + dir;
      if (r1 < 0 || r1 > 7) break;
      const f1 = r1 * 8 + c;
      if (!S[f1] && !isGapSquare(pos, f1)) {
        addPawn(f1);
        // The double step: any pawn that has never made a move, from any square
        const r2 = r + 2 * dir;
        if (!p.moved && r2 >= 0 && r2 <= 7) {
          const f2 = r2 * 8 + c;
          if (!S[f2] && !isGapSquare(pos, f2)) addPawn(f2);
        }
      }
      for (const dc of [-1, 1]) {
        const cc = c + dc;
        if (cc < 0 || cc > 7) continue;
        const to = r1 * 8 + cc;
        if (isGapSquare(pos, to)) continue;
        const q = S[to];
        if (q) { if (q.c !== p.c) addPawn(to); }
        else if (pos.ep && pos.ep.sq === to && pos.ep.by !== p.c) out.push({ type: 'move', from, to, ep: true });
      }
      break;
    }
    case 'n': for (const [dr, dc] of KNIGHT) tryStep(r + dr, c + dc); break; // a knight's move is a leap
    case 'b': for (const [dr, dc] of BISHOP) ray(dr, dc); break;
    case 'r': for (const [dr, dc] of ROOK) ray(dr, dc); break;
    case 'q': for (const [dr, dc] of ROOK) ray(dr, dc); for (const [dr, dc] of BISHOP) ray(dr, dc); break;
    case 'k': {
      for (const [dr, dc] of KING) tryStep(r + dr, c + dc);
      // Castling, along a rank or a file, with an unmoved rook 3 or 4 squares away
      if (p.moved || attacked(pos, from, opponent(p.c))) break;
      for (const [dr, dc] of ROOK) {
        for (const distance of [3, 4]) {
          const rr = r + dr * distance, cc = c + dc * distance;
          if (rr < 0 || rr > 7 || cc < 0 || cc > 7) continue;
          const rookFrom = rr * 8 + cc, rook = S[rookFrom];
          if (!rook || rook.t !== 'r' || rook.c !== p.c || rook.moved) continue;
          let ok = true;
          for (let i = 1; i < distance && ok; i++) {
            const between = (r + dr * i) * 8 + (c + dc * i);
            if (S[between] || isGapSquare(pos, between)) ok = false;
          }
          // The square the king passes over and the square it lands on must not be attacked
          for (let i = 1; i <= 2 && ok; i++) {
            if (attacked(pos, (r + dr * i) * 8 + (c + dc * i), opponent(p.c))) ok = false;
          }
          if (!ok) continue;
          const to = (r + dr * 2) * 8 + (c + dc * 2);
          out.push({ type: 'move', from, to, castle: { rookFrom, rookTo: (r + dr) * 8 + (c + dc) } });
        }
      }
      break;
    }
  }
}

// ---------- Slides ----------

// The blocks a slide moves, nearest the gap first, as [fromBlock, toBlock] pairs.
export function slideChain(origin, gap) {
  const dsr = Math.sign((gap >> 2) - (origin >> 2)), dsc = Math.sign((gap & 3) - (origin & 3));
  const step = dsr * 4 + dsc;
  const chain = [];
  for (let b = gap - step; ; b -= step) { chain.push([b, b + step]); if (b === origin) break; }
  return chain;
}

// Moves the blocks. Returns new squares and gaps; promotions are not applied here.
function slideSquares(pos, origin, gap) {
  const S = pos.squares.slice();
  for (const [from, to] of slideChain(origin, gap)) {
    const a = blockSquare(from), b = blockSquare(to);
    for (const off of [0, 1, 8, 9]) { S[b + off] = S[a + off]; S[a + off] = null; }
  }
  const gaps = pos.gaps.map(g => (g === gap ? origin : g)).sort((x, y) => x - y);
  return { squares: S, gaps };
}

/** Pawns standing on their last rank, in file order. After a slide, these must promote. */
export function pawnsToPromote(squares) {
  const list = [];
  for (let c = 0; c < 8; c++) {
    const top = squares[c], bottom = squares[56 + c];
    if (top && top.t === 'p' && top.c === 'w') list.push(c);
    if (bottom && bottom.t === 'p' && bottom.c === 'b') list.push(56 + c);
  }
  return list;
}

function promotionCombos(n) {
  let combos = [[]];
  for (let i = 0; i < n; i++) combos = combos.flatMap(c => PROMOTION_PIECES.map(t => [...c, t]));
  return combos;
}

// One possible slide: { origin, gap, distance, status, promotes }
//   status   'legal'      it may be played
//            'check'      it would leave the slider's own king in check
//            'promotion'  it promotes a pawn, and some choice of piece would check the slider
//            'ko'         ko forbids it: it would slide blocks the opponent just slid
//                         (under exact ko: it would exactly undo that slide)
//   promotes the squares of pawns the slide would promote
function describeSlide(pos, origin, gap, rules, color) {
  const after = slideSquares(pos, origin, gap);
  const promotes = pawnsToPromote(after.squares);
  const distance = Math.abs((gap >> 2) - (origin >> 2)) + Math.abs((gap & 3) - (origin & 3));
  let status = 'legal';
  if (inCheck(after, color)) status = 'check';
  else if (promotes.length) {
    // The pawn's owner chooses the piece, so the slide must be safe whatever they choose
    for (const combo of promotionCombos(promotes.length)) {
      const S = after.squares.slice();
      promotes.forEach((sq, i) => { S[sq] = { ...S[sq], t: combo[i], moved: true }; });
      if (inCheck({ squares: S, gaps: after.gaps }, color)) { status = 'promotion'; break; }
    }
  }
  if (status === 'legal' && color === pos.toMove && koForbids(pos, origin, gap, rules)) status = 'ko';
  return { origin, gap, distance, status, promotes };
}

/**
 * Every slide available in the position (six in the standard game), each with its status,
 * judged for `color` (by default the side to move). Ko only binds the side to move.
 */
export function slideOptions(pos, rules = CANON, color = pos.toMove) {
  const out = [];
  for (const gap of pos.gaps) {
    const gr = gap >> 2, gc = gap & 3;
    for (const [dr, dc] of ROOK) {
      for (let d = 1; d <= rules.maxSlide; d++) {
        const sr = gr + dr * d, sc = gc + dc * d;
        if (sr < 0 || sr > 3 || sc < 0 || sc > 3) break;
        const origin = sr * 4 + sc;
        if (pos.gaps.indexOf(origin) !== -1) break; // another gap: nothing to push from here
        out.push(describeSlide(pos, origin, gap, rules, color));
      }
    }
  }
  return out;
}

// ---------- Playing ----------

/** Every legal action for the side to move. Promotions are listed once per choice of piece. */
export function generate(pos, rules = CANON) {
  const me = pos.toMove, S = pos.squares, pseudo = [], out = [];
  for (let i = 0; i < 64; i++) { const p = S[i]; if (p && p.c === me) pieceMoves(pos, i, pseudo); }
  for (const a of pseudo) if (!inCheck(apply(pos, a, rules), me)) out.push(a);
  for (const s of slideOptions(pos, rules)) {
    if (s.status !== 'legal') continue;
    if (!s.promotes.length) out.push({ type: 'slide', origin: s.origin, gap: s.gap });
    else for (const promos of promotionCombos(s.promotes.length)) out.push({ type: 'slide', origin: s.origin, gap: s.gap, promos });
  }
  return out;
}

/** The position after an action. The action must be one that generate() would list. */
export function apply(pos, a, rules = CANON) {
  const mover = pos.toMove;
  let squares, gaps = pos.gaps, ep = null, ko = null, halfmove = pos.halfmove + 1;
  if (a.type === 'move') {
    squares = pos.squares.slice();
    const p = squares[a.from], captured = squares[a.to];
    squares[a.from] = null;
    // A promoted piece counts as having moved, so a promoted rook can never castle
    squares[a.to] = { id: p.id, t: a.promo || p.t, c: p.c, moved: true };
    if (a.ep) squares[a.to + (p.c === 'w' ? 8 : -8)] = null; // the pawn that double-stepped
    if (a.castle) {
      const rook = squares[a.castle.rookFrom];
      squares[a.castle.rookFrom] = null;
      squares[a.castle.rookTo] = { ...rook, moved: true };
    }
    if (p.t === 'p' || captured) halfmove = 0;
    // A double step leaves an en passant square for the next turn only, unless it promoted
    if (p.t === 'p' && Math.abs(a.to - a.from) === 16 && !a.promo) ep = { sq: (a.from + a.to) >> 1, by: p.c };
  } else {
    const after = slideSquares(pos, a.origin, a.gap);
    squares = after.squares; gaps = after.gaps;
    const promotes = pawnsToPromote(squares);
    if (promotes.length) {
      if (!a.promos || a.promos.length !== promotes.length) throw new Error('this slide promotes: the action must name the pieces');
      promotes.forEach((sq, i) => { squares[sq] = { ...squares[sq], t: a.promos[i], moved: true }; });
      halfmove = 0; // a promotion can't be undone, so it resets the 50-move count
    }
    // The opponent may not push the same blocks straight back on their next turn. (Under
    // the older rule sets, a promoting slide created no ko.)
    if (rules.ko && (!promotes.length || rules.promotionKo)) ko = { origin: a.gap, gap: a.origin };
  }
  return { squares, gaps, toMove: opponent(mover), ep, ko, halfmove, fullmove: pos.fullmove + (mover === 'b' ? 1 : 0) };
}

/**
 * The board as it looks after an action but before any promotion piece is chosen: the
 * pawn stands on its last rank. The page shows this while a player is choosing.
 * Returns { squares, gaps }.
 */
export function previewBeforePromotion(pos, a) {
  if (a.type === 'slide') return slideSquares(pos, a.origin, a.gap);
  const squares = pos.squares.slice();
  squares[a.to] = squares[a.from];
  squares[a.from] = null;
  return { squares, gaps: pos.gaps };
}

/** True if neither side could ever deliver checkmate (the FIDE "dead position" material list). */
export function insufficientMaterial(pos) {
  const minors = [];
  for (let i = 0; i < 64; i++) {
    const p = pos.squares[i];
    if (!p || p.t === 'k') continue;
    if (p.t !== 'b' && p.t !== 'n') return false; // any pawn, rook or queen can still mate
    minors.push({ t: p.t, colour: ((i >> 3) + (i & 7)) % 2 });
  }
  if (minors.length <= 1) return true; // bare kings, or one bishop or knight
  // Only bishops, all on squares of one colour (blocks never change a square's colour)
  return minors.every(m => m.t === 'b' && m.colour === minors[0].colour);
}

/**
 * Where the game stands for the side to move.
 *   { over: true, winner: 'w' | 'b' | null, reason }   reason: 'checkmate', 'stalemate',
 *                                                      'insufficient material', '75-move rule'
 *   { over: false, check, canClaimFifty, actions }
 * Repetition depends on the game's history, so it is handled by Match.
 */
export function status(pos, rules = CANON) {
  const actions = generate(pos, rules), check = inCheck(pos, pos.toMove);
  if (!actions.length) {
    return check ? { over: true, winner: opponent(pos.toMove), reason: 'checkmate' } : { over: true, winner: null, reason: 'stalemate' };
  }
  if (insufficientMaterial(pos)) return { over: true, winner: null, reason: 'insufficient material' };
  if (pos.halfmove >= 150) return { over: true, winner: null, reason: '75-move rule' };
  return { over: false, check, canClaimFifty: pos.halfmove >= 100, actions };
}

/**
 * A string that is equal for two positions exactly when they are "the same position" for
 * the repetition rule: same pieces on every square, same gap, same side to move, same
 * castling rights, same double-step rights, same en passant possibility and same ko
 * restriction. Which physical tile is where doesn't matter.
 */
export function positionKey(pos, rules = CANON) {
  const S = pos.squares;
  // A king's or rook's unmoved status only matters while castling is still possible
  const canCastle = { w: false, b: false };
  for (const color of ['w', 'b']) {
    const k = kingSquare(pos, color);
    if (k < 0 || S[k].moved) continue;
    canCastle[color] = S.some(p => p && p.t === 'r' && p.c === color && !p.moved);
  }
  let key = '';
  for (let i = 0; i < 64; i++) {
    const p = S[i];
    if (!p) { key += isGapSquare(pos, i) ? '*' : '.'; continue; }
    key += p.c === 'w' ? p.t.toUpperCase() : p.t;
    const right = p.t === 'p' ? !p.moved : (p.t === 'k' || p.t === 'r') ? (!p.moved && canCastle[p.c]) : false;
    if (right) key += "'";
  }
  // En passant counts only if the capture can actually be played
  let epKey = '-';
  if (pos.ep && pos.ep.by !== pos.toMove) {
    const back = pos.toMove === 'w' ? 8 : -8;
    for (const dc of [-1, 1]) {
      const c = (pos.ep.sq & 7) + dc;
      if (c < 0 || c > 7) continue;
      const from = pos.ep.sq + back + dc, p = S[from];
      if (p && p.t === 'p' && p.c === pos.toMove && !inCheck(apply(pos, { type: 'move', from, to: pos.ep.sq, ep: true }, rules), pos.toMove)) epKey = sqName(pos.ep.sq);
    }
  }
  // Ko counts only if it really takes a slide away from the side to move
  let koKey = '-';
  if (pos.ko) {
    const barred = slideOptions(pos, rules).filter(s => s.status === 'ko').map(s => s.origin + '>' + s.gap);
    if (barred.length) koKey = barred.join(',');
  }
  return key + ' ' + pos.toMove + ' ' + epKey + ' ' + koKey;
}

/** Counts action sequences to a depth: the standard move-generation check. */
export function perft(pos, depth, rules = CANON) {
  const actions = generate(pos, rules);
  if (depth <= 1) return actions.length;
  let n = 0;
  for (const a of actions) n += perft(apply(pos, a, rules), depth - 1, rules);
  return n;
}

/** A compact text form of an action, for logs and tests: "g1f3", "e7e8q", "@e5e3", "@e3e1n". */
export function actionCode(a) {
  if (a.type === 'move') return sqName(a.from) + sqName(a.to) + (a.promo || '');
  return '@' + blockName(a.origin) + blockName(a.gap) + (a.promos ? a.promos.join('') : '');
}
