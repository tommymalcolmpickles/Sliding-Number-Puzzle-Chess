// Endgame tables: king + queen, king + rook and king + pawn against a lone king, solved
// exactly under the game's rules (built by tools/build-endgames.mjs and tools/build-kpk.mjs
// into assets/endgames/). With them, the Strong level mates by the shortest way, and knows
// which rook and pawn endings are draws (here a lone king can often slide away from a rook
// for ever).
//
// Each table is one byte per state: how many of the stronger side's moves it takes to mate
// (0-254), or 255 for no forced mate. A state is (side to move, gap block, stronger king,
// stronger piece, lone king, ko). The board and its 4×4 grid of blocks look the same turned
// or mirrored, so a position is first turned so that the stronger king stands in the
// triangle a1-d1-d4, and only those states are stored: 2 × 16 × 10 × 64 × 64 × 7 bytes.
//
// Ko: 0 after a move; after a slide, 1 + the index (in SLIDES of the current gap) of the
// slide that would exactly reverse it.
//
// The pawn table: a pawn only moves one way, so the board may only be mirrored left to
// right. It is stored for a White pawn on files a-d (a Black pawn's position is turned upside
// down first), with one more thing to know: whether the pawn has ever moved (it may still
// double-step). Its layout is kpkIndex below: 2 × 16 × 32 × 64 × 64 × 7 × 2 bytes.

// ---------- Symmetry ----------
const T8 = [
  (r, c, n) => [r, c], (r, c, n) => [r, n - c], (r, c, n) => [n - r, c], (r, c, n) => [n - r, n - c],
  (r, c, n) => [c, r], (r, c, n) => [c, n - r], (r, c, n) => [n - c, r], (r, c, n) => [n - c, n - r],
];
const SQ_T = T8.map(f => Int8Array.from({ length: 64 }, (_, s) => { const [r, c] = f(s >> 3, s & 7, 7); return r * 8 + c; }));
const BL_T = T8.map(f => Int8Array.from({ length: 16 }, (_, b) => { const [r, c] = f(b >> 2, b & 3, 3); return r * 4 + c; }));

/** The ten squares the stronger king is turned into: files a-d, ranks 1-4, below the diagonal. */
export const TRIANGLE = [];
for (let s = 0; s < 64; s++) { const r = s >> 3, c = s & 7; if (c <= 3 && r >= 4 && 7 - r <= c) TRIANGLE.push(s); }
const TRI_INDEX = new Int8Array(64).fill(-1);
TRIANGLE.forEach((s, i) => { TRI_INDEX[s] = i; });

/** The slides into each gap block, in a fixed order: { origin, dir } (dir: how the blocks move). */
export const SLIDES = Array.from({ length: 16 }, (_, g) => {
  const out = [];
  for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    for (let d = 1; d <= 3; d++) {
      const r = (g >> 2) + dr * d, c = (g & 3) + dc * d;
      if (r < 0 || r > 3 || c < 0 || c > 3) break;
      out.push({ origin: r * 4 + c, dir: [-dr, -dc] });
    }
  }
  return out;
});
export const KO_STATES = 7; // no ko, or one of at most six slides

export const entryIndex = (stm, g, t, x, bk, k) => (((((stm * 16 + g) * 10 + t) * 64 + x) * 64 + bk) * KO_STATES + k);
/** The pawn table's entry: p32 is the pawn's square on files a-d (rank row × 4 + file); fresh is 1 for a pawn that has never moved. */
export const kpkIndex = (stm, g, p32, wk, bk, k, fresh) => ((((((stm * 16 + g) * 32 + p32) * 64 + wk) * 64 + bk) * KO_STATES + k) * 2 + fresh);

/**
 * A king + queen or king + rook table's byte for a position given in any orientation: stm 0
 * if the stronger side is to move; koOrigin is the block the exact reverse of the last slide
 * would push (or -1).
 */
export function lookup(bytes, stm, g, wk, x, bk, koOrigin) {
  let t = 0;
  while (TRI_INDEX[SQ_T[t][wk]] < 0) t++;
  const tg = BL_T[t][g];
  let k = 0;
  if (koOrigin >= 0) { const j = SLIDES[tg].findIndex(s => s.origin === BL_T[t][koOrigin]); if (j >= 0) k = j + 1; }
  return bytes[entryIndex(stm, tg, TRI_INDEX[SQ_T[t][wk]], SQ_T[t][x], SQ_T[t][bk], k)];
}

/** The pawn table's byte, for a White pawn (any file): the same arguments as lookup, and fresh. */
export function lookupPawn(bytes, stm, g, wk, p, bk, koOrigin, fresh) {
  const m = (p & 7) >= 4 ? 1 : 0; // mirrored left to right
  const sq = s => (m ? (s & 56) | (7 - (s & 7)) : s), bl = b => (m ? (b & 12) | (3 - (b & 3)) : b);
  const mg = bl(g), mp = sq(p);
  let k = 0;
  if (koOrigin >= 0) { const j = SLIDES[mg].findIndex(s => s.origin === bl(koOrigin)); if (j >= 0) k = j + 1; }
  return bytes[kpkIndex(stm, mg, (mp >> 3) * 4 + (mp & 7), sq(wk), sq(bk), k, fresh)];
}

// ---------- The tables, once loaded ----------
const tables = { q: null, r: null, p: null };
// Gzipped, but named .bin so that no server labels them as compressed for the browser to
// unpack on the way (the worker unpacks them itself, and checks)
export const TABLE_FILES = { q: 'kqk.bin', r: 'krk.bin', p: 'kpk.bin' };

/** Hands a table's bytes (unzipped) to the engine. */
export function setTable(piece, bytes) { tables[piece] = bytes; }
export const haveTables = () => !!(tables.q && tables.r && tables.p);

/**
 * The exact score of a position with only two kings and a queen, a rook or a pawn, for the side to
 * move (mate in so many plies from the root, or 0 for a draw), or null if no table covers it.
 * `board` is a js/bot/board.js Board; `mate` is the engine's mate score; `ply` how deep the
 * search is.
 */
export function probe(board, ply, mate) {
  if (board.pieces !== 3 || board.gaps.length !== 1) return null;
  const rules = board.rules;
  if (rules.ko !== 'line' || rules.maxSlide !== 3) return null;
  const S = board.sq;
  let x = -1, type = 0;
  for (let s = 0; s < 64; s++) { const p = S[s]; if (p && (p & 7) !== 6) { x = s; type = p & 7; break; } }
  if (type !== 5 && type !== 4 && type !== 1) return null;
  const bytes = tables[type === 5 ? 'q' : type === 4 ? 'r' : 'p'];
  if (!bytes) return null;
  const strong = S[x] >> 3, stm = board.toMove === strong ? 0 : 1;
  let wk = board.king[strong], bk = board.king[strong ^ 1], g = board.gaps[0], ko = board.ko >= 0 ? board.ko >> 4 : -1;
  let v;
  if (type === 1) {
    // Solved with promoting slides making ko, as in the standard rules
    if (!rules.promotionKo) return null;
    const fresh = board.moved[x] ? 0 : 1;
    // A Black pawn: the board turned upside down, so that it is White's
    if (strong === 1) { const f = s => s ^ 56, fb = b => b ^ 12; wk = f(wk); bk = f(bk); x = f(x); g = fb(g); if (ko >= 0) ko = fb(ko); }
    v = lookupPawn(bytes, stm, g, wk, x, bk, ko, fresh);
  } else {
    // An unmoved king and rook could still castle, which the table doesn't know
    if (type === 4 && !board.moved[x] && !board.moved[wk]) return null;
    v = lookup(bytes, stm, g, wk, x, bk, ko);
  }
  if (v === 255) return 0;
  return stm === 0 ? mate - (ply + 2 * v - 1) : -(mate - (ply + 2 * v));
}
