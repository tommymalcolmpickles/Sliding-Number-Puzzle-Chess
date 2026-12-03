// Endgame tables: king + queen and king + rook against a lone king, solved exactly under the
// game's rules (built by tools/build-endgames.mjs into assets/endgames/). With them, the
// Strong level mates by the shortest way, and knows which rook endings are draws (here a lone
// king can often slide away from a rook for ever).
//
// Each table is one byte per state: how many of the stronger side's moves it takes to mate
// (0-254), or 255 for no forced mate. A state is (side to move, gap block, stronger king,
// stronger piece, lone king, ko). The board and its 4×4 grid of blocks look the same turned
// or mirrored, so a position is first turned so that the stronger king stands in the
// triangle a1-d1-d4, and only those states are stored: 2 × 16 × 10 × 64 × 64 × 7 bytes.
//
// Ko: 0 after a move; after a slide, 1 + the index (in SLIDES of the current gap) of the
// slide that would exactly reverse it.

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

// ---------- The tables, once loaded ----------
const tables = { q: null, r: null };
// Gzipped, but named .bin so that no server labels them as compressed for the browser to
// unpack on the way (the worker unpacks them itself, and checks)
export const TABLE_FILES = { q: 'kqk.bin', r: 'krk.bin' };

/** Hands a table's bytes (unzipped) to the engine. */
export function setTable(piece, bytes) { tables[piece] = bytes; }
export const haveTables = () => !!(tables.q && tables.r);

/**
 * The exact score of a position with only two kings and a queen or a rook, for the side to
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
  if (type !== 5 && type !== 4) return null;
  const bytes = tables[type === 5 ? 'q' : 'r'];
  if (!bytes) return null;
  const strong = S[x] >> 3, wk = board.king[strong], bk = board.king[strong ^ 1];
  // An unmoved king and rook could still castle, which the table doesn't know
  if (type === 4 && !board.moved[x] && !board.moved[wk]) return null;
  let t = 0;
  while (TRI_INDEX[SQ_T[t][wk]] < 0) t++;
  const g = BL_T[t][board.gaps[0]];
  let k = 0;
  if (board.ko >= 0) {
    const origin = BL_T[t][board.ko >> 4];
    const j = SLIDES[g].findIndex(s => s.origin === origin);
    if (j >= 0) k = j + 1;
  }
  const stm = board.toMove === strong ? 0 : 1;
  const v = bytes[entryIndex(stm, g, TRI_INDEX[SQ_T[t][wk]], SQ_T[t][x], SQ_T[t][bk], k)];
  if (v === 255) return 0;
  return stm === 0 ? mate - (ply + 2 * v - 1) : -(mate - (ply + 2 * v));
}
