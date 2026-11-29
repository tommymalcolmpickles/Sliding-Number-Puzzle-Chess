// Endgame tables for king + rook or king + queen against a lone king, under a choice of
// ko rule. Every position is solved exactly by working backwards from checkmate.
//
//   node tools/endgame-tables.mjs <none|exact|line> [R|Q ...]
//
// Ko rules (what the side to move may not do right after the opponent slid):
//   none   nothing is forbidden (the comic's original rules)
//   exact  the slide that exactly reverses the opponent's slide
//   line   any slide that pushes the just-slid blocks back along the same line
//
// Ported from the v1 audit's probe (audits/sliding-chess/v1-specialists/probes/
// chess-endgame-ko.mjs), which was validated against standard chess theory (it reproduces
// mate in 16 for K+R v K and mate in 10 for K+Q v K on a board with no gap) and against
// the game's engine. A forward-consistency check over every White-to-move state runs at
// the end of each table.
//
// State = (side to move, gap block, white king, white piece, black king, ko), where ko = 0
// after a piece move, or 1+j where j is the index of the exact reverse among the current
// gap's slides. Needs about 450 MB of memory per table.

const MODE = process.argv[2];
if (!['none', 'exact', 'line'].includes(MODE)) { console.error('usage: node tools/endgame-tables.mjs <none|exact|line> [R|Q ...]'); process.exit(2); }
const kinds = process.argv.slice(3).length ? process.argv.slice(3) : ['R', 'Q'];
let failures = 0;
const check = (label, ok) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`); if (!ok) failures++; };

const R = s => s >> 3, C = s => s & 7;
const secOf = s => (R(s) >> 1) * 4 + (C(s) >> 1);
const adj = (a, b) => Math.max(Math.abs(R(a) - R(b)), Math.abs(C(a) - C(b))) <= 1;
const kingNbr = [];
for (let s = 0; s < 64; s++) { kingNbr[s] = []; for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) if (dr || dc) { const r = R(s) + dr, c = C(s) + dc; if (r >= 0 && r < 8 && c >= 0 && c < 8) kingNbr[s].push(r * 8 + c); } }

// slides[g][j]: the j-th slide into gap g. dir names the direction the blocks move.
const slides = [];
for (let g = 0; g < 16; g++) {
  slides[g] = [];
  const gr = g >> 2, gc = g & 3;
  for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) for (let d = 1; d <= 3; d++) {
    const or = gr + dr * d, oc = gc + dc * d;
    if (or < 0 || or > 3 || oc < 0 || oc > 3) break;
    const chain = new Set(); for (let k = 0; k < d; k++) chain.add((or - dr * k) * 4 + (oc - dc * k));
    const map = new Int8Array(64);
    for (let s = 0; s < 64; s++) map[s] = chain.has(secOf(s)) ? s + (-dr * 2) * 8 + (-dc * 2) : s;
    slides[g].push({ map, newGap: or * 4 + oc, dir: `${-dr},${-dc}` });
  }
}
// rev[g][j] = index (in slides[newGap]) of the slide that exactly undoes slides[g][j]
const rev = slides.map((arr, g) => arr.map(s => slides[s.newGap].findIndex(t => t.newGap === g)));

// In gap g, with ko state k, is slide j forbidden?
function forbidden(g, k, j) {
  if (k === 0 || MODE === 'none') return false;
  if (MODE === 'exact') return j === k - 1;
  return slides[g][j].dir === slides[g][k - 1].dir; // line: same direction as the exact reverse
}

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
const B = 2 * 16 * 262144, K = 7, N = B * K;
const I = (stm, g, wk, wx, bk) => ((((stm * 16 + g) * 64 + wk) * 64 + wx) * 64 + bk);
const sqName = s => 'abcdefgh'[C(s)] + (8 - R(s));
const blockName = g => 'aceg'[g & 3] + (7 - (g >> 2) * 2);

const summary = {};
for (const X of kinds) {
  const t0 = Date.now();
  const baseValid = new Uint8Array(B);
  const val = new Int16Array(N).fill(-1);
  const cnt = new Uint8Array(N);
  const queue = new Int32Array(N); let qh = 0, qt = 0;
  let mates = 0, matesNeedingKo = 0, stalematesK0 = 0, stalematesKo = 0, blackStatesK0 = 0;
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
        const ns = slideOk.filter(Boolean).length;
        blackStatesK0++;
        for (let k = 0; k < K; k++) {
          if (k > 0 && k - 1 >= slides[g].length) continue;
          let c = n;
          for (let j = 0; j < slideOk.length; j++) if (slideOk[j] && !forbidden(g, k, j)) c++;
          cnt[bi * K + k] = c;
          if (c === 0 && inCheck) { val[bi * K + k] = 0; queue[qt++] = bi * K + k; mates++; if (n + ns > 0) matesNeedingKo++; }
          if (c === 0 && !inCheck) { if (k === 0) stalematesK0++; else stalematesKo++; }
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
    if (stm === 1) { // Black lost; White predecessors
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
    } else { // White won; Black predecessors
      if (k === 0) {
        for (const s of kingNbr[bk]) if (s !== wk && s !== wx && secOf(s) !== g && !adj(s, wk)) { const b = I(1, g, wk, wx, s); for (let pk = 0; pk < K; pk++) preds.push(b * K + pk); }
      } else {
        const sl = slides[g][k - 1]; const a = sl.map[wk], x = sl.map[wx], b = sl.map[bk];
        if (!adj(a, b)) { const j = rev[g][k - 1]; const base = I(1, sl.newGap, a, x, b); for (let pk = 0; pk < K; pk++) if (!forbidden(sl.newGap, pk, j)) preds.push(base * K + pk); }
      }
      for (const p of preds) if (val[p] < 0 && baseValid[Math.floor(p / K)]) { if (--cnt[p] === 0) { val[p] = d; queue[qt++] = p; } }
    }
  }
  // Forward consistency check over all White-to-move states (every ko value)
  let bad = 0, nChk = 0;
  for (let i = 0; i < B / 2; i++) if (baseValid[i]) {
    const bk = i & 63, wx = (i >> 6) & 63, wk = (i >> 12) & 63, g = (i >> 18) & 15;
    const pieceSucc = [];
    for (const t of kingNbr[wk]) if (t !== wx && t !== bk && secOf(t) !== g && !adj(t, bk)) pieceSucc.push(I(1, g, t, wx, bk) * K);
    for (const t of xOrigins(X, wx, g, wk, bk)) pieceSucc.push(I(1, g, wk, t, bk) * K);
    const slideSucc = slides[g].map((sl, j) => { const a = sl.map[wk], x = sl.map[wx], b = sl.map[bk]; return adj(a, b) ? -1 : I(1, sl.newGap, a, x, b) * K + rev[g][j] + 1; });
    for (let k = 0; k < K; k++) {
      if (k > 0 && k - 1 >= slides[g].length) continue;
      nChk++;
      const succ = pieceSucc.concat(slideSucc.filter((v, j) => v >= 0 && !forbidden(g, k, j)));
      const v = val[i * K + k];
      if (v < 0 ? succ.some(e => val[e] >= 0) : !succ.some(e => val[e] === v - 1)) bad++;
    }
  }
  check(`K+${X} v K, ko=${MODE}: forward consistency over ${nChk} White-to-move states, ${bad} inconsistencies`, bad === 0);
  // Can a slide be a fastest win for the attacker? Is it ever the ONLY fastest win?
  let slideOpt = 0, slideOnly = 0, winsK0 = 0;
  for (let i = 0; i < B / 2; i++) if (baseValid[i]) {
    const v = val[i * K]; if (v < 1) continue; winsK0++;
    const bk = i & 63, wx = (i >> 6) & 63, wk = (i >> 12) & 63, g = (i >> 18) & 15;
    let pieceOpt = false, slOpt = false;
    for (const t of kingNbr[wk]) if (t !== wx && t !== bk && secOf(t) !== g && !adj(t, bk) && val[I(1, g, t, wx, bk) * K] === v - 1) pieceOpt = true;
    for (const t of xOrigins(X, wx, g, wk, bk)) if (val[I(1, g, wk, t, bk) * K] === v - 1) pieceOpt = true;
    slides[g].forEach((sl, j) => { const a = sl.map[wk], x = sl.map[wx], b = sl.map[bk]; if (!adj(a, b) && val[I(1, sl.newGap, a, x, b) * K + rev[g][j] + 1] === v - 1) slOpt = true; });
    if (slOpt) slideOpt++; if (slOpt && !pieceOpt) slideOnly++;
  }
  // White to move, ko = 0 (the endgame typically arises right after a capture)
  let legal = 0, win = 0, maxD = 0, maxAt = -1;
  for (let i = 0; i < B / 2; i++) if (baseValid[i]) { legal++; const v = val[i * K]; if (v >= 0) { win++; if (v > maxD) { maxD = v; maxAt = i; } } }
  const desc = i => { const bk = i & 63, wx = (i >> 6) & 63, wk = (i >> 12) & 63, g = (i >> 18) & 15; return `wK${sqName(wk)} w${X}${sqName(wx)} bK${sqName(bk)}, gap ${blockName(g)}`; };
  const pct = (a, b) => (100 * a / b).toFixed(2) + '%';
  console.log(`\n===== K+${X} v K, ko rule: ${MODE} =====  (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
  console.log(`White to move: ${legal} positions, forced wins ${win} (${pct(win, legal)}), longest forced mate ${maxD} moves${maxAt >= 0 ? ' (e.g. ' + desc(maxAt) + ')' : ''}`);
  console.log(`checkmates: ${mates}, of which ${matesNeedingKo} are mate only because ko forbids an escape slide`);
  console.log(`stalemates (Black to move, no legal action, not in check): ${stalematesK0} after a piece move, ${stalematesKo} right after a slide, out of ${blackStatesK0} Black positions`);
  console.log(`wins where a slide is a fastest winning action: ${slideOpt} of ${winsK0} (${pct(slideOpt, Math.max(1, winsK0))}); where ONLY a slide is fastest: ${slideOnly}`);
  summary[X] = { winPct: pct(win, legal), longest: maxD, mates, matesNeedingKo, stalematesK0, stalematesKo, slideOnly };
}
console.log('\nSUMMARY ' + MODE + ' ' + JSON.stringify(summary));
process.exit(failures ? 1 : 0);
