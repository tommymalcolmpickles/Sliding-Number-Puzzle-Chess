// Builds the bot's endgame tables: king + queen and king + rook against a lone king, solved
// exactly under the game's rules (line ko, slides of up to three blocks), written to
// assets/endgames/ for the Strong level. The page fetches one only when a game reaches it.
//
//   node tools/build-endgames.mjs            (about a minute; needs about 500 MB of memory)
//
// The solver is the one in tools/endgame-tables.mjs (validated against chess theory and the
// game's engine), restricted to line ko. It works backwards from every checkmate; a forward
// consistency check runs over every state before anything is written.
//
// What is stored: for each state, how many of the stronger side's moves it takes to mate
// (0-254), or 255 for no forced mate (a draw, or not a position). The board and its 4×4 grid
// of blocks look the same turned or mirrored, so only states with the stronger king in one
// tenth of the board (the triangle a1-d1-d4) are kept: 2 × 16 × 10 × 64 × 64 × 7 bytes.
// Layout and lookup: js/bot/endgames.js.
import { writeFileSync, mkdirSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { TRIANGLE, SLIDES, entryIndex, KO_STATES } from '../js/bot/endgames.js';

const R = s => s >> 3, C = s => s & 7;
const secOf = s => (R(s) >> 1) * 4 + (C(s) >> 1);
const adj = (a, b) => Math.max(Math.abs(R(a) - R(b)), Math.abs(C(a) - C(b))) <= 1;
const kingNbr = [];
for (let s = 0; s < 64; s++) { kingNbr[s] = []; for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) if (dr || dc) { const r = R(s) + dr, c = C(s) + dc; if (r >= 0 && r < 8 && c >= 0 && c < 8) kingNbr[s].push(r * 8 + c); } }

// slides[g][j]: the j-th slide into gap g (the same order as js/bot/endgames.js)
const slides = SLIDES.map((list, g) => list.map(({ origin, dir }) => {
  const [dr, dc] = dir; // the direction the blocks move
  const d = Math.abs((origin >> 2) - (g >> 2)) + Math.abs((origin & 3) - (g & 3));
  const chain = new Set(); for (let k = 0; k < d; k++) chain.add(origin + k * (dr * 4 + dc));
  const map = new Int8Array(64);
  for (let s = 0; s < 64; s++) map[s] = chain.has(secOf(s)) ? s + dr * 16 + dc * 2 : s;
  return { map, newGap: origin, dir: `${dr},${dc}` };
}));
const rev = slides.map((arr, g) => arr.map(s => slides[s.newGap].findIndex(t => t.newGap === g)));
// Line ko: after the opponent's slide, no slide pushing the same way as its exact reverse
const forbidden = (g, k, j) => k !== 0 && slides[g][j].dir === slides[g][k - 1].dir;

function attacks(X, from, t, gap, blk) {
  const dr = R(t) - R(from), dc = C(t) - C(from);
  const orth = dr === 0 || dc === 0, diag = Math.abs(dr) === Math.abs(dc);
  if (from === t) return false;
  if (X === 'R' && !orth) return false;
  if (X === 'Q' && !orth && !diag) return false;
  const sr = Math.sign(dr), sc = Math.sign(dc);
  let r = R(from) + sr, c = C(from) + sc;
  while (r !== R(t) || c !== C(t)) { const s = r * 8 + c; if (s === blk || secOf(s) === gap) return false; r += sr; c += sc; }
  return true;
}
function xOrigins(X, wx, gap, o1, o2) {
  const out = [];
  const dirs = X === 'R' ? [[1, 0], [-1, 0], [0, 1], [0, -1]] : [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
  for (const [dr, dc] of dirs) { let r = R(wx) + dr, c = C(wx) + dc; while (r >= 0 && r < 8 && c >= 0 && c < 8) { const s = r * 8 + c; if (s === o1 || s === o2 || secOf(s) === gap) break; out.push(s); r += dr; c += dc; } }
  return out;
}
const K = KO_STATES, B = 2 * 16 * 262144, N = B * K;
const I = (stm, g, wk, wx, bk) => ((((stm * 16 + g) * 64 + wk) * 64 + wx) * 64 + bk);

function solve(X) {
  const baseValid = new Uint8Array(B);
  const val = new Int16Array(N).fill(-1);
  const cnt = new Uint8Array(N);
  const queue = new Int32Array(N); let qh = 0, qt = 0;
  for (let g = 0; g < 16; g++) for (let wk = 0; wk < 64; wk++) {
    if (secOf(wk) === g) continue;
    for (let wx = 0; wx < 64; wx++) {
      if (wx === wk || secOf(wx) === g) continue;
      for (let bk = 0; bk < 64; bk++) {
        if (bk === wk || bk === wx || secOf(bk) === g || adj(wk, bk)) continue;
        const inCheck = attacks(X, wx, bk, g, wk);
        if (!inCheck) baseValid[I(0, g, wk, wx, bk)] = 1;
        const bi = I(1, g, wk, wx, bk); baseValid[bi] = 1;
        let n = 0;
        for (const t of kingNbr[bk]) {
          if (secOf(t) === g || t === wk || adj(t, wk)) continue;
          if (t === wx) { n++; continue; } // capturing the piece: a draw, but a legal escape
          if (attacks(X, wx, t, g, wk)) continue;
          n++;
        }
        const slideOk = slides[g].map(s => { const a = s.map[wk], x = s.map[wx], b = s.map[bk]; return !(adj(a, b) || attacks(X, x, b, s.newGap, a)); });
        for (let k = 0; k < K; k++) {
          if (k > 0 && k - 1 >= slides[g].length) continue;
          let c = n;
          for (let j = 0; j < slideOk.length; j++) if (slideOk[j] && !forbidden(g, k, j)) c++;
          cnt[bi * K + k] = c;
          if (c === 0 && inCheck) { val[bi * K + k] = 0; queue[qt++] = bi * K + k; }
        }
      }
    }
  }
  while (qh < qt) {
    const e = queue[qh++];
    const i = Math.floor(e / K), k = e % K;
    const bk = i & 63, wx = (i >> 6) & 63, wk = (i >> 12) & 63, g = (i >> 18) & 15, stm = i >> 22;
    const d = val[e];
    const preds = [];
    if (stm === 1) { // Black lost; White's predecessors
      if (k === 0) {
        const bases = [];
        for (const s of kingNbr[wk]) if (s !== wx && s !== bk && secOf(s) !== g && !adj(s, bk) && !attacks(X, wx, bk, g, s)) bases.push(I(0, g, s, wx, bk));
        for (const s of xOrigins(X, wx, g, wk, bk)) if (!attacks(X, s, bk, g, wk)) bases.push(I(0, g, wk, s, bk));
        for (const b of bases) for (let pk = 0; pk < K; pk++) preds.push(b * K + pk);
      } else {
        const sl = slides[g][k - 1]; const a = sl.map[wk], x = sl.map[wx], b = sl.map[bk];
        if (!adj(a, b) && !attacks(X, x, b, sl.newGap, a)) {
          const j = rev[g][k - 1]; const base = I(0, sl.newGap, a, x, b);
          for (let pk = 0; pk < K; pk++) if (!forbidden(sl.newGap, pk, j)) preds.push(base * K + pk);
        }
      }
      for (const p of preds) if (val[p] < 0) { val[p] = d + 1; queue[qt++] = p; }
    } else { // White won; Black's predecessors
      if (k === 0) {
        for (const s of kingNbr[bk]) if (s !== wk && s !== wx && secOf(s) !== g && !adj(s, wk)) { const b = I(1, g, wk, wx, s); for (let pk = 0; pk < K; pk++) preds.push(b * K + pk); }
      } else {
        const sl = slides[g][k - 1]; const a = sl.map[wk], x = sl.map[wx], b = sl.map[bk];
        if (!adj(a, b)) { const j = rev[g][k - 1]; const base = I(1, sl.newGap, a, x, b); for (let pk = 0; pk < K; pk++) if (!forbidden(sl.newGap, pk, j)) preds.push(base * K + pk); }
      }
      for (const p of preds) if (val[p] < 0 && baseValid[Math.floor(p / K)]) { if (--cnt[p] === 0) { val[p] = d; queue[qt++] = p; } }
    }
  }
  // Forward consistency over every White-to-move state
  let bad = 0;
  for (let i = 0; i < B / 2; i++) if (baseValid[i]) {
    const bk = i & 63, wx = (i >> 6) & 63, wk = (i >> 12) & 63, g = (i >> 18) & 15;
    const pieceSucc = [];
    for (const t of kingNbr[wk]) if (t !== wx && t !== bk && secOf(t) !== g && !adj(t, bk)) pieceSucc.push(I(1, g, t, wx, bk) * K);
    for (const t of xOrigins(X, wx, g, wk, bk)) pieceSucc.push(I(1, g, wk, t, bk) * K);
    const slideSucc = slides[g].map((sl, j) => { const a = sl.map[wk], x = sl.map[wx], b = sl.map[bk]; return adj(a, b) ? -1 : I(1, sl.newGap, a, x, b) * K + rev[g][j] + 1; });
    for (let k = 0; k < K; k++) {
      if (k > 0 && k - 1 >= slides[g].length) continue;
      const succ = pieceSucc.concat(slideSucc.filter((v, j) => v >= 0 && !forbidden(g, k, j)));
      const v = val[i * K + k];
      if (v < 0 ? succ.some(e => val[e] >= 0) : !succ.some(e => val[e] === v - 1)) bad++;
    }
  }
  if (bad) throw new Error(`K+${X} v K: ${bad} inconsistent states`);
  return { val, baseValid };
}

mkdirSync('assets/endgames', { recursive: true });
for (const X of ['Q', 'R']) {
  const t0 = Date.now();
  const { val } = solve(X);
  const out = new Uint8Array(2 * 16 * TRIANGLE.length * 64 * 64 * K).fill(255);
  let wins = 0, longest = 0;
  for (let stm = 0; stm < 2; stm++) for (let g = 0; g < 16; g++) for (let t = 0; t < TRIANGLE.length; t++) {
    const wk = TRIANGLE[t];
    for (let wx = 0; wx < 64; wx++) for (let bk = 0; bk < 64; bk++) for (let k = 0; k < K; k++) {
      const v = val[I(stm, g, wk, wx, bk) * K + k];
      if (v < 0) continue;
      if (v > 254) throw new Error('a mate too long for a byte');
      out[entryIndex(stm, g, t, wx, bk, k)] = v;
      wins++; if (v > longest) longest = v;
    }
  }
  const gz = gzipSync(out, { level: 9 });
  const name = `k${X.toLowerCase()}k`;
  writeFileSync(`assets/endgames/${name}.bin`, gz);
  console.log(`K+${X} v K: ${wins} winning states kept, longest mate ${longest} moves, ${(gz.length / 1048576).toFixed(2)} MB (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
}
