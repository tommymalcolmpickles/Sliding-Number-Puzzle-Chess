// Builds the bot's king + pawn against king table, solved exactly under the game's rules
// (line ko, promoting slides included; slides of up to three blocks), into
// assets/endgames/kpk.bin. It needs the queen and rook tables first (tools/build-endgames.mjs):
// a pawn that promotes leads into them.
//
//   node tools/build-kpk.mjs            (a few minutes on all cores; about 1 GB of memory)
//
// It solves forwards, level by level: a position with White (the pawn's side) to move is won
// in n moves if some action leads to a position won in n - 1 (or promotes into a queen or
// rook ending won that quickly); one with Black to move is lost in n if every action leads to
// one won in n or fewer. Whatever is never found won is a draw.
//
// Rules that matter here, as in js/rules/core.js:
// - a pawn always moves up the board (White's), wherever slides carry it; it may double-step
//   if it has never moved, from any square (a slide doesn't count as a move);
// - a slide that carries a pawn onto its last rank promotes it, the pawn's owner choosing the
//   piece, and a slide is only legal if no choice of piece would check the slider;
// - capturing the pawn, or a promotion to a bishop or knight, leaves too little to mate.
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { gunzipSync, gzipSync } from 'node:zlib';
import { cpus } from 'node:os';
import { fileURLToPath } from 'node:url';
import { SLIDES, KO_STATES, kpkIndex, lookup } from '../js/bot/endgames.js';

const R = s => s >> 3, C = s => s & 7;
const secOf = s => (R(s) >> 1) * 4 + (C(s) >> 1);
const adj = (a, b) => Math.max(Math.abs(R(a) - R(b)), Math.abs(C(a) - C(b))) <= 1;
const kingNbr = [];
for (let s = 0; s < 64; s++) { kingNbr[s] = []; for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) if (dr || dc) { const r = R(s) + dr, c = C(s) + dc; if (r >= 0 && r < 8 && c >= 0 && c < 8) kingNbr[s].push(r * 8 + c); } }
// slides[g][j]: the j-th slide into gap g (the order of SLIDES)
const slides = SLIDES.map((list, g) => list.map(({ origin, dir }) => {
  const [dr, dc] = dir;
  const d = Math.abs((origin >> 2) - (g >> 2)) + Math.abs((origin & 3) - (g & 3));
  const chain = new Set(); for (let k = 0; k < d; k++) chain.add(origin + k * (dr * 4 + dc));
  const map = new Int8Array(64);
  for (let s = 0; s < 64; s++) map[s] = chain.has(secOf(s)) ? s + dr * 16 + dc * 2 : s;
  return { map, newGap: origin, dir: `${dr},${dc}` };
}));
const rev = slides.map((arr, g) => arr.map(s => slides[s.newGap].findIndex(t => t.newGap === g)));
const forbidden = (g, k, j) => k !== 0 && slides[g][j].dir === slides[g][k - 1].dir;

// A White pawn on p attacks the two squares diagonally up the board (row - 1)
const pawnAttacks = (p, t) => R(t) === R(p) - 1 && Math.abs(C(t) - C(p)) === 1;
// Would a White piece of this type on `from` attack t? (blk: the White king, the only other blocker)
function attacks(X, from, t, gap, blk) {
  const dr = R(t) - R(from), dc = C(t) - C(from);
  if (X === 'N') return (Math.abs(dr) === 1 && Math.abs(dc) === 2) || (Math.abs(dr) === 2 && Math.abs(dc) === 1);
  const orth = dr === 0 || dc === 0, diag = Math.abs(dr) === Math.abs(dc);
  if (from === t) return false;
  if (X === 'R' && !orth) return false;
  if (X === 'B' && !diag) return false;
  if (X === 'Q' && !orth && !diag) return false;
  const sr = Math.sign(dr), sc = Math.sign(dc);
  let r = R(from) + sr, c = C(from) + sc;
  while (r !== R(t) || c !== C(t)) { const s = r * 8 + c; if (s === blk || secOf(s) === gap) return false; r += sr; c += sc; }
  return true;
}

const K = KO_STATES, M = 2 * K; // per base state: ko × (pawn moved, or not)
const BASES = 2 * 16 * 262144, N = BASES * M;
const BI = (stm, g, wk, p, bk) => (((stm * 16 + g) * 64 + wk) * 64 + p) * 64 + bk;
const DRAW = -1;

if (isMainThread) {
  const t0 = Date.now();
  const q = new Uint8Array(gunzipSync(readFileSync('assets/endgames/kqk.bin')));
  const r = new Uint8Array(gunzipSync(readFileSync('assets/endgames/krk.bin')));
  let longest = 0;
  for (const t of [q, r]) for (const v of t) if (v !== 255 && v > longest) longest = v;
  const shared = new SharedArrayBuffer(N);
  const val = new Uint8Array(shared).fill(255);
  const workers = Math.max(1, cpus().length - 1);
  const pool = Array.from({ length: workers }, (_, w) => new Worker(fileURLToPath(import.meta.url), { workerData: { shared, q, r, w, workers } }));
  const pass = (stm, n) => Promise.all(pool.map(w => new Promise(res => { w.once('message', res); w.postMessage({ stm, n }); }))).then(c => c.reduce((a, b) => a + b, 0));
  let found = await pass(1, 0);
  console.log(`checkmates: ${found}`);
  let n = 1;
  for (; n < 255; n++) {
    const w = await pass(0, n), b = await pass(1, n);
    if (n % 5 === 0) console.log(`level ${n}: ${w} won, ${b} lost (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
    if (!w && !b && n > longest + 1) break;
  }
  pool.forEach(w => w.terminate());
  // Keep the pawn on files a-d only; the other half is its mirror image
  const out = new Uint8Array(2 * 16 * 32 * 64 * 64 * M).fill(255);
  let wins = 0, top = 0;
  for (let stm = 0; stm < 2; stm++) for (let g = 0; g < 16; g++) for (let p = 8; p < 64; p++) {
    if (C(p) > 3) continue;
    for (let wk = 0; wk < 64; wk++) for (let bk = 0; bk < 64; bk++) {
      const base = BI(stm, g, wk, p, bk) * M;
      for (let k = 0; k < K; k++) for (let m = 0; m < 2; m++) {
        const v = val[base + k * 2 + m];
        if (v === 255) continue;
        out[kpkIndex(stm, g, R(p) * 4 + C(p), wk, bk, k, m)] = v;
        if (stm === 0) { wins++; if (v > top) top = v; }
      }
    }
  }
  const gz = gzipSync(out, { level: 9 });
  mkdirSync('assets/endgames', { recursive: true });
  writeFileSync('assets/endgames/kpk.bin', gz);
  console.log(`K+P v K: ${wins} winning states (pawn's side to move), longest win ${top} moves, ${(gz.length / 1048576).toFixed(2)} MB (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
} else {
  const { shared, q, r, w, workers } = workerData;
  const val = new Uint8Array(shared);
  // The queen or rook ending after a promotion: the stronger side's moves to mate, or DRAW.
  // White chooses the piece (a bishop or knight could never mate).
  const promoted = (stm, g, wk, x, bk, koOrigin) => {
    const a = lookup(q, stm, g, wk, x, bk, koOrigin), b = lookup(r, stm, g, wk, x, bk, koOrigin);
    const v = Math.min(a, b);
    return v === 255 ? DRAW : v;
  };
  // Successors of one base state: idx (a state index without ko and moved, or -1) and con (the
  // value of a promotion, or DRAW), with the slide index (-1 for a move), the ko it leaves,
  // whether only a pawn that has never moved may play it (the double step), and whether the
  // pawn moved (then it has moved, in the next position)
  const sIdx = new Int32Array(64), sCon = new Int16Array(64), sSlide = new Int8Array(64), sKo = new Int8Array(64), sFresh = new Uint8Array(64), sPawn = new Uint8Array(64);
  let ns = 0;
  const add = (idx, con, slide, ko, fresh, pawn = 0) => { sIdx[ns] = idx; sCon[ns] = con; sSlide[ns] = slide; sKo[ns] = ko; sFresh[ns] = fresh; sPawn[ns] = pawn; ns++; };

  function whiteSuccessors(g, wk, p, bk) {
    ns = 0;
    for (const t of kingNbr[wk]) if (t !== p && secOf(t) !== g && !adj(t, bk)) add(BI(1, g, t, p, bk), 0, -1, 0, 0);
    const f1 = p - 8;
    if (secOf(f1) !== g && f1 !== wk && f1 !== bk) {
      if (R(f1) === 0) add(-1, promoted(1, g, wk, f1, bk, -1), -1, 0, 0);
      else add(BI(1, g, wk, f1, bk), 0, -1, 0, 0, 1);
      const f2 = p - 16;
      if (f2 >= 0 && secOf(f2) !== g && f2 !== wk && f2 !== bk) {
        if (R(f2) === 0) add(-1, promoted(1, g, wk, f2, bk, -1), -1, 0, 1);
        else add(BI(1, g, wk, f2, bk), 0, -1, 0, 1, 1);
      }
    }
    slides[g].forEach((sl, j) => {
      const a = sl.map[wk], x = sl.map[p], b = sl.map[bk];
      if (adj(a, b)) return;
      if (R(x) === 0) add(-1, promoted(1, sl.newGap, a, x, b, g), j, 0, 0);
      else add(BI(1, sl.newGap, a, x, b), 0, j, rev[g][j] + 1, 0);
    });
  }
  function blackSuccessors(g, wk, p, bk) {
    ns = 0;
    for (const t of kingNbr[bk]) {
      if (secOf(t) === g || adj(t, wk) || pawnAttacks(p, t)) continue;
      if (t === p) add(-1, DRAW, -1, 0, 0);
      else add(BI(0, g, wk, p, t), 0, -1, 0, 0);
    }
    slides[g].forEach((sl, j) => {
      const a = sl.map[wk], x = sl.map[p], b = sl.map[bk];
      if (adj(a, b)) return;
      if (R(x) === 0) {
        if (['Q', 'R', 'B', 'N'].some(X => attacks(X, x, b, sl.newGap, a))) return; // some choice would check Black
        add(-1, promoted(0, sl.newGap, a, x, b, g), j, 0, 0);
      } else {
        if (pawnAttacks(x, b)) return;
        add(BI(0, sl.newGap, a, x, b), 0, j, rev[g][j] + 1, 0);
      }
    });
  }

  parentPort.on('message', ({ stm, n }) => {
    let changed = 0;
    for (let gw = w; gw < 1024; gw += workers) {
      const g = gw >> 6, wk = gw & 63;
      if (secOf(wk) === g) continue;
      for (let p = 8; p < 64; p++) {
        if (p === wk || secOf(p) === g) continue;
        for (let bk = 0; bk < 64; bk++) {
          if (bk === wk || bk === p || secOf(bk) === g || adj(wk, bk)) continue;
          if (stm === 0 && pawnAttacks(p, bk)) continue; // Black in check with White to move
          const base = BI(stm, g, wk, p, bk) * M;
          let open = false;
          for (let e = 0; e < M; e++) if (val[base + e] === 255) { open = true; break; }
          if (!open) continue;
          if (stm === 0) whiteSuccessors(g, wk, p, bk); else blackSuccessors(g, wk, p, bk);
          for (let k = 0; k < K; k++) {
            if (k > 0 && k - 1 >= slides[g].length) continue;
            for (let m = 0; m < 2; m++) {
              const e = base + k * 2 + m;
              if (val[e] !== 255) continue;
              if (stm === 0) {
                // Won in n: some action reaches a loss in n - 1, or a promotion won in n - 1
                let best = 255;
                for (let i = 0; i < ns; i++) {
                  if (sSlide[i] >= 0 && forbidden(g, k, sSlide[i])) continue;
                  if (sFresh[i] && !m) continue;
                  let v;
                  if (sIdx[i] < 0) { if (sCon[i] === DRAW) continue; v = sCon[i] + 1; }
                  else { const b = val[sIdx[i] * M + sKo[i] * 2 + (sPawn[i] ? 0 : m)]; if (b === 255) continue; v = b + 1; }
                  if (v < best) best = v;
                }
                if (best <= n) { val[e] = best; changed++; }
              } else {
                // Lost in n: every action reaches a win in n or fewer (mate: no actions, in check)
                let worst = 0, any = false, ok = true;
                for (let i = 0; i < ns && ok; i++) {
                  if (sSlide[i] >= 0 && forbidden(g, k, sSlide[i])) continue;
                  any = true;
                  let v;
                  if (sIdx[i] < 0) v = sCon[i];
                  else { v = val[sIdx[i] * M + sKo[i] * 2 + m]; if (v === 255) v = DRAW; }
                  if (v === DRAW || v > n) ok = false; else if (v > worst) worst = v;
                }
                if (!ok) continue;
                if (!any) { if (n === 0 && pawnAttacks(p, bk)) { val[e] = 0; changed++; } continue; }
                if (n > 0) { val[e] = worst; changed++; }
              }
            }
          }
        }
      }
    }
    parentPort.postMessage(changed);
  });
}
