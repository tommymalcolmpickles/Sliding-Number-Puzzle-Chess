// The bot's engine: it chooses an action for the side to move.
//
// Pure functions on the rules core (js/rules/core.js), like everything the rules do, so the
// bot can never play an illegal action and runs the same in the page, in a Web Worker and in
// the self-play lab (tools/bot-lab.mjs).
//
// Search: iterative deepening negamax with alpha-beta, a capture search at the leaves, a
// transposition table, and move ordering (the table's best action, captures by value,
// killer actions, checks). Evaluation: material valued for this variant, pawns' progress,
// and the gap around both kings. Ko is part of every position, so the search carries it.
//
// Skill levels change how far and how long it looks, and what it *imagines its opponent
// doing*: the weaker levels have a human blind spot (never the opponent's slides, or never
// their multi-slides), so they lose the way a learning player loses, not at random.
import { generate, apply, inCheck, kingSquare, slideOptions, blockOf, opponent, CANON } from '../rules/core.js';

// ---------- Levels ----------

export const LEVELS = {
  novice: { name: 'Novice', depth: 2, ms: 400, theirSlides: 'none', noise: 90 },
  casual: { name: 'Casual', depth: 3, ms: 700, theirSlides: 'single', noise: 40 },
  club: { name: 'Club', depth: 64, ms: 1000, settle: 5, theirSlides: 'all', noise: 0 },
  // Every level stops as soon as its choice is settled (see "Time"), but not before `settle`
  // depths (a choice can look settled before a mate three moves deep comes into view);
  // `ms` is its limit
  strong: { name: 'Strong', depth: 64, ms: 4000, settle: 5, theirSlides: 'all', noise: 0 },
};

// How far ahead of every other action the best must be to count as obvious (centipawns)
const CLEAR = 150;
// A change of mind that gains less than this hardly matters: it still counts as settled
const CLOSE = 15;
// The scores swing a little between odd and even depths; a fall bigger than this (against the
// depth two before) means trouble, and keeps it thinking
const FALL = 50;

// ---------- Evaluation ----------

// Material in centipawns. The rook is worth less than in chess (a lone king slides away from
// it: king and rook against king is usually a draw here); pawns are future queens.
export const VALUE = { p: 100, n: 300, b: 320, r: 430, q: 1000, k: 0 };
const MATE = 100000;
const DRAW_CONTEMPT = 20; // a draw is slightly bad for the side that could still be better

// From White's point of view, in centipawns
export function evaluate(pos) {
  const S = pos.squares;
  let score = 0, white = 0, black = 0, pawns = 0;
  for (let s = 0; s < 64; s++) {
    const p = S[s];
    if (!p) continue;
    const sign = p.c === 'w' ? 1 : -1, v = VALUE[p.t];
    if (p.c === 'w') white += v; else black += v;
    score += sign * v;
    const r = s >> 3, c = s & 7;
    if (p.t === 'p') {
      pawns++;
      const progress = p.c === 'w' ? 6 - r : r - 1; // 0 at home, 5 one step from promotion
      score += sign * progress * progress * 6;
    } else if (p.t === 'n' || p.t === 'b') {
      score += sign * (6 - Math.abs(3.5 - r) - Math.abs(3.5 - c)) * 4; // centre
    }
  }
  // The kings: in the endgame, drive the lone king to the edge and bring your own king close
  const wk = kingSquare(pos, 'w'), bk = kingSquare(pos, 'b');
  if (wk >= 0 && bk >= 0) {
    const edge = k => Math.max(Math.abs(3.5 - (k >> 3)), Math.abs(3.5 - (k & 7)));
    const near = Math.max(Math.abs((wk >> 3) - (bk >> 3)), Math.abs((wk & 7) - (bk & 7)));
    if (!pawns && white - black >= 400) score += edge(bk) * 30 + (7 - near) * 12;
    if (!pawns && black - white >= 400) score -= edge(wk) * 30 + (7 - near) * 12;
    // King safety: a king whose block sits in the gap's row or column can be slid by the
    // opponent at once, carried away from its guards (only while there is attacking material)
    const gaps = pos.gaps;
    const exposed = k => gaps.some(g => (g >> 2) === (blockOf(k) >> 2) || (g & 3) === (blockOf(k) & 3));
    if (black >= 900 && exposed(wk)) score -= 25;
    if (white >= 900 && exposed(bk)) score += 25;
    // While the opponent still has a queen or plenty of pieces, a king belongs at home: each
    // rank it has left its own back two costs (a king walked or slid into the open)
    const away = (k, c) => Math.max(0, c === 'w' ? 6 - (k >> 3) : (k >> 3) - 1);
    if (black >= 1500) score -= away(wk, 'w') * 35;
    if (white >= 1500) score += away(bk, 'b') * 35;
  }
  return score;
}

// ---------- Search ----------

// Zobrist-style hashing: a number for each (piece, square), gap block, side, ko and en passant
const rand = (() => { let s = 0x9e3779b9; return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return (s >>> 0) / 4294967296; }; })();
const Z = { piece: {}, gap: [], ko: [], ep: [], side: rand() };
for (const c of 'wb') for (const t of 'kqrbnp') for (const m of [0, 1]) Z.piece[c + t + m] = Array.from({ length: 64 }, rand);
for (let i = 0; i < 16; i++) Z.gap.push(rand());
for (let i = 0; i < 256; i++) Z.ko.push(rand());
for (let i = 0; i < 64; i++) Z.ep.push(rand());
export function hash(pos) {
  let h = pos.toMove === 'w' ? 0 : Z.side;
  for (let s = 0; s < 64; s++) { const p = pos.squares[s]; if (p) h += Z.piece[p.c + p.t + (p.moved ? 1 : 0)][s]; }
  for (const g of pos.gaps) h += Z.gap[g];
  if (pos.ko) h += Z.ko[pos.ko.origin * 16 + pos.ko.gap];
  if (pos.ep) h += Z.ep[pos.ep.sq];
  return h;
}

const isCapture = (pos, a) => a.type === 'move' && (!!pos.squares[a.to] || !!a.ep);
const code = a => (a.type === 'move' ? `${a.from}-${a.to}${a.promo || ''}` : `@${a.origin}-${a.gap}${a.promos ? a.promos.join('') : ''}`);

/**
 * Chooses an action for the side to move.
 *   level      a key of LEVELS, or a level object
 *   history    position hashes already played in the game (for repetition), optional
 *   now        a clock in ms (performance.now in the page, Date.now elsewhere)
 *   ms         a time limit overriding the level's
 *   random     a source of randomness in [0, 1), for the weaker levels' variety
 * Returns { action, score, depth, nodes }, score in centipawns for the side to move.
 */
export function chooseAction(pos, { level = 'club', rules = CANON, history = [], now = () => Date.now(), random = Math.random, ms } = {}) {
  const L = typeof level === 'string' ? LEVELS[level] : level;
  const me = pos.toMove;
  // Time: never past the deadline, and no longer than it takes for the choice to settle
  const deadline = now() + (ms ?? L.ms);
  const table = new Map();
  const killers = [];
  const seen = new Set(history);
  let nodes = 0, stopped = false;

  // What a side "sees" it can do: the bot sees everything for itself; for its opponent, a
  // weaker level misses slides (all of them, or just the multi-slides)
  const actionsFor = p => {
    const all = generate(p, rules);
    if (p.toMove === me || L.theirSlides === 'all') return all;
    if (L.theirSlides === 'none') return all.filter(a => a.type === 'move');
    return all.filter(a => a.type === 'move' || Math.abs((a.gap >> 2) - (a.origin >> 2)) + Math.abs((a.gap & 3) - (a.origin & 3)) === 1);
  };

  const order = (p, actions, ply, best) => {
    const score = a => {
      if (best && code(a) === best) return 1e9;
      let s = 0;
      if (isCapture(p, a)) s += 1e6 + VALUE[(p.squares[a.to] || { t: 'p' }).t] * 10 - VALUE[p.squares[a.from].t];
      if (a.promo) s += 9e5;
      if (killers[ply] && killers[ply].includes(code(a))) s += 5e5;
      return s;
    };
    return actions.map(a => [score(a), a]).sort((x, y) => y[0] - x[0]).map(x => x[1]);
  };

  // Captures only, until the position is quiet (all evasions when in check)
  const quiesce = (p, alpha, beta, ply) => {
    nodes++;
    if ((nodes & 255) === 0 && now() > deadline) stopped = true;
    if (stopped) return 0;
    const check = inCheck(p, p.toMove);
    const all = actionsFor(p);
    if (!all.length) return check ? -MATE + ply : 0;
    if (!check) {
      const stand = (p.toMove === 'w' ? 1 : -1) * evaluate(p);
      if (stand >= beta) return stand;
      if (stand > alpha) alpha = stand;
    }
    const list = check ? all : all.filter(a => isCapture(p, a) || a.promo || a.promos);
    for (const a of order(p, list, ply, null)) {
      const v = -quiesce(apply(p, a, rules), -beta, -alpha, ply + 1);
      if (stopped) return 0;
      if (v >= beta) return v;
      if (v > alpha) alpha = v;
    }
    return alpha;
  };

  const search = (p, depth, alpha, beta, ply) => {
    if (depth <= 0) return quiesce(p, alpha, beta, ply);
    nodes++;
    if ((nodes & 255) === 0 && now() > deadline) stopped = true;
    if (stopped) return 0;
    const h = hash(p);
    if (ply > 0 && seen.has(h)) return p.toMove === me ? -DRAW_CONTEMPT : DRAW_CONTEMPT; // a repetition
    if (p.halfmove >= 100) return 0;
    const entry = table.get(h);
    if (entry && entry.depth >= depth && ply > 0) {
      if (entry.flag === 0) return entry.score;
      if (entry.flag === 1 && entry.score >= beta) return entry.score;
      if (entry.flag === -1 && entry.score <= alpha) return entry.score;
    }
    const all = actionsFor(p);
    if (!all.length) return inCheck(p, p.toMove) ? -MATE + ply : 0;
    const start = alpha;
    let best = -Infinity, bestCode = null;
    seen.add(h);
    for (const a of order(p, all, ply, entry && entry.best)) {
      const v = -search(apply(p, a, rules), depth - 1, -beta, -alpha, ply + 1);
      if (stopped) { seen.delete(h); return 0; }
      if (v > best) { best = v; bestCode = code(a); }
      if (v > alpha) alpha = v;
      if (alpha >= beta) {
        if (!isCapture(p, a)) { killers[ply] = [code(a), ...(killers[ply] || [])].slice(0, 2); }
        break;
      }
    }
    seen.delete(h);
    table.set(h, { depth, score: best, flag: best <= start ? -1 : best >= beta ? 1 : 0, best: bestCode });
    return best;
  };

  // The root: deepen until the time or the level's depth runs out; keep the last full result
  const root = generate(pos, rules);
  if (!root.length) return null;
  let result = { action: root[0], score: 0, depth: 0, nodes: 0 };
  let scores = new Map(root.map(a => [code(a), 0]));
  let stable = 0, lastBest = null;
  const past = []; // the best score at each finished depth
  for (let depth = 1; depth <= L.depth; depth++) {
    const ordered = root.slice().sort((x, y) => scores.get(code(y)) - scores.get(code(x)));
    const found = new Map();
    let alpha = -Infinity, second = -Infinity, bestA = null;
    seen.add(hash(pos));
    for (const [i, a] of ordered.entries()) {
      // With noise, every action is searched in full so the weaker levels can choose among
      // them. The others are searched just wide enough to learn whether any comes within
      // CLEAR of the best (is the best obvious?)
      const lo = L.noise ? -Infinity : i ? alpha - CLEAR : alpha;
      const v = -search(apply(pos, a, rules), depth - 1, -Infinity, -lo, 1);
      if (stopped) break;
      found.set(code(a), v);
      if (v > alpha) { second = alpha; alpha = v; bestA = a; } else if (v > second) second = v;
    }
    if (stopped) {
      // Cut off partway: the actions searched so far were searched in full, best first, so
      // the best of them is a better guess than the last full depth's (the weaker levels,
      // which choose among all, keep the last full depth)
      if (!L.noise && bestA) result = { action: bestA, score: alpha, depth, nodes };
      break;
    }
    scores = found;
    // The weaker levels pick among the near-best with some randomness: a human's variety
    // (Not once it sees a forced mate: then it plays it, as a person would)
    const sure = Math.abs(alpha) > MATE - 1000;
    const pick = L.noise && !sure ? root.reduce((b, a) => {
      const v = found.get(code(a)) + (random() - 0.5) * 2 * L.noise;
      return v > b.v ? { a, v } : b;
    }, { a: null, v: -Infinity }).a : ordered.reduce((b, a) => (found.get(code(a)) > found.get(code(b)) ? a : b));
    result = { action: pick, score: found.get(code(pick)), depth, nodes };
    // Settled, so stop: a forced mate either way; only one legal action; the best is obvious
    // (CLEAR ahead of everything else); or it has held for three depths without its score
    // falling
    if (Math.abs(alpha) > MATE - 1000 || root.length === 1) break;
    // The last depth's best is searched first, in full, so its score here is exact
    stable = lastBest && found.get(lastBest) >= alpha - CLOSE ? stable + 1 : 0;
    past[depth - 1] = alpha;
    const falling = depth > 2 && alpha < past[depth - 3] - FALL;
    lastBest = code(pick);
    if (depth >= (L.settle || 0) && !falling && (alpha - second >= CLEAR || stable >= 2)) break;
  }
  result.nodes = nodes;
  return result;
}

export { MATE };
