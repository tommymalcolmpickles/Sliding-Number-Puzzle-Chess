// The bot's engine: it chooses an action for the side to move.
//
// It searches on its own fast board (js/bot/board.js), which tests check against the rules
// core action for action; the action it returns is the rules core's own, checked against the
// core's legal list, so the bot can never play an illegal action. It runs the same in the
// page, in a Web Worker and in the self-play lab (tools/bot-lab.mjs).
//
// Search: iterative deepening negamax with alpha-beta, a capture search at the leaves, a
// transposition table, and move ordering (the table's best action, captures by value,
// killer actions). Evaluation: material valued for this variant, pawns' progress, and the
// gap around both kings. Ko is part of every position, so the search carries it.
//
// Skill levels change how far and how long it looks, and what it *imagines its opponent
// doing*: the weaker levels have a human blind spot (never the opponent's slides, or never
// their multi-slides), so they lose the way a learning player loses, not at random.
import { generate, actionCode, positionKey, CANON } from '../rules/core.js';
import { probe } from './endgames.js';
import { Board, keyOf, kindOf, fromOf, toOf, blockOfSq, typeOf, MOVE, EP, PROMO, SLIDE, P, N, B, R, Q, K } from './board.js';

// ---------- Levels ----------

export const LEVELS = {
  novice: { name: 'Novice', depth: 2, ms: 400, theirSlides: 'none', noise: 90 },
  casual: { name: 'Casual', depth: 3, ms: 700, theirSlides: 'single', noise: 40 },
  club: { name: 'Club', depth: 4, ms: 1000, settle: 4, theirSlides: 'all', noise: 0 },
  // Every level stops as soon as its choice is settled (see "Time"), but not before `settle`
  // depths (a choice can look settled before a mate three moves deep comes into view);
  // `ms` is its limit
  // Strong also knows the opening book and the endgame tables (js/bot/endgames.js), once
  // they're loaded
  strong: { name: 'Strong', depth: 64, ms: 4000, settle: 5, theirSlides: 'all', noise: 0, tables: true, book: true },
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
const VAL = [0, 100, 300, 320, 430, 1000, 0];
const MATE = 100000;
const DRAW_CONTEMPT = 20; // a draw is slightly bad for the side that could still be better

// From White's point of view, in centipawns
// The opening's pawn sense, by file: a step forward for a centre pawn is worth having; an
// early step by a wing pawn weakens the cover in front of a castled king
const PAWN_STEP = [-4, -4, 5, 10, 10, 5, -4, -4];
const FULL_PIECES = 2 * (2 * 300 + 2 * 320 + 2 * 430 + 1000); // knights to queens, both sides

export function evaluate(b) {
  const S = b.sq;
  let score = 0, white = 0, black = 0, pawns = 0, pieces = 0, early = 0, late = 0;
  for (let s = 0; s < 64; s++) {
    const p = S[s];
    if (!p) continue;
    const black_ = p >> 3, t = p & 7, sign = black_ ? -1 : 1, v = VAL[t];
    if (black_) black += v; else white += v;
    score += sign * v;
    const r = s >> 3, c = s & 7;
    if (t === P) {
      pawns++;
      const progress = black_ ? r - 1 : 6 - r; // 0 at home, 5 one step from promotion
      late += sign * progress * progress * 6;
      early += sign * PAWN_STEP[c] * Math.min(progress, 2);
    } else {
      if (t !== K) pieces += v;
      if (t === N || t === B) {
        score += sign * (6 - Math.abs(3.5 - r) - Math.abs(3.5 - c)) * 4; // centre
        if (!b.moved[s]) early -= sign * 15; // not yet developed
      }
    }
  }
  // How much of the game is left: 1 with every piece on the board, 0 with only kings and
  // pawns. Early on, pawns count for the centre and the pieces for being developed; as the
  // board empties, a pawn counts for how near it is to promoting
  const phase = Math.min(1, pieces / FULL_PIECES);
  score += Math.round(phase * early + (1 - 0.75 * phase) * late);
  // The kings: in the endgame, drive the lone king to the edge and bring your own king close
  const wk = b.king[0], bk = b.king[1];
  const edge = k => Math.max(Math.abs(3.5 - (k >> 3)), Math.abs(3.5 - (k & 7)));
  const near = Math.max(Math.abs((wk >> 3) - (bk >> 3)), Math.abs((wk & 7) - (bk & 7)));
  if (!pawns && white - black >= 400) score += edge(bk) * 30 + (7 - near) * 12;
  if (!pawns && black - white >= 400) score -= edge(wk) * 30 + (7 - near) * 12;
  // King safety: a king whose block sits in the gap's row or column can be slid by the
  // opponent at once, carried away from its guards (only while there is attacking material)
  const gaps = b.gaps;
  const exposed = k => { const kb = blockOfSq(k); for (const g of gaps) if ((g >> 2) === (kb >> 2) || (g & 3) === (kb & 3)) return true; return false; };
  if (black >= 900 && exposed(wk)) score -= 25;
  if (white >= 900 && exposed(bk)) score += 25;
  // While the opponent still has a queen or plenty of pieces, a king belongs at home: each
  // rank it has left its own back two costs (a king walked or slid into the open)
  if (black >= 1500) score -= Math.max(0, 6 - (wk >> 3)) * 70;
  if (white >= 1500) score += Math.max(0, (bk >> 3) - 1) * 70;
  return score;
}

// ---------- The opening book (assets/book.json, built by tools/build-book.mjs) ----------
// For each early position (by the rules core's repetition key): the actions worth playing,
// each with its score from a long search. The book plays at once, choosing at random among
// those within BOOK_MARGIN of the best, so its openings vary.
let book = null;
const BOOK_MARGIN = 20;
/** Hands the opening book to the engine: { rules, positions: { key: [[code, score], ...] } }. */
export function setBook(b) { book = b; }
export const haveBook = () => !!book;

function fromBook(pos, rules, legal, random) {
  if (!book || book.rules !== rules.id) return null;
  const lines = book.positions[positionKey(pos, rules)];
  if (!lines || !lines.length) return null;
  const best = lines[0][1];
  const near = lines.filter(([code, score]) => score >= best - BOOK_MARGIN && legal.some(a => actionCode(a) === code));
  if (!near.length) return null;
  const [code, score] = near[Math.floor(random() * near.length)];
  return { action: legal.find(a => actionCode(a) === code), score, depth: 0, nodes: 0, book: true };
}

/** A rules-core position's key, as the search sees it (for the game's history of positions). */
export const hash = keyOf;

// ---------- The transposition table: typed arrays, kept between calls but stamped ----------
const TT_BITS = 20, TT_SIZE = 1 << TT_BITS, TT_MASK = TT_SIZE - 1;
const tCheck = new Uint32Array(TT_SIZE), tStamp = new Uint16Array(TT_SIZE), tDepth = new Int8Array(TT_SIZE);
const tFlag = new Int8Array(TT_SIZE), tScore = new Int32Array(TT_SIZE), tBest = new Int32Array(TT_SIZE);
let stamp = 0;

const isCapture = (b, a) => { const k = kindOf(a); return k === EP || ((k === MOVE || k === PROMO) && b.sq[toOf(a)] !== 0); };
const isPromotion = a => kindOf(a) === PROMO || (kindOf(a) === SLIDE && (a >>> 15) !== 0);

/**
 * Chooses an action for the side to move.
 *   level      a key of LEVELS, or a level object
 *   history    position keys already played in the game (for repetition), optional
 *   now        a clock in ms (performance.now in the page, Date.now elsewhere)
 *   ms         a time limit overriding the level's
 *   random     a source of randomness in [0, 1), for the weaker levels' variety
 * Returns { action, score, depth, nodes }, score in centipawns for the side to move.
 */
export function chooseAction(pos, { level = 'club', rules = CANON, history = [], now = () => Date.now(), random = Math.random, ms } = {}) {
  const L = typeof level === 'string' ? LEVELS[level] : level;
  const legal = generate(pos, rules);
  if (!legal.length) return null;
  if (L.book) { const b = fromBook(pos, rules, legal, random); if (b) return b; }
  const board = new Board(rules).load(pos);
  const me = board.toMove;
  // Time: never past the deadline, and no longer than it takes for the choice to settle
  const deadline = now() + (ms ?? L.ms);
  stamp = (stamp + 1) & 0xffff || 1;
  const killers = [];
  const seen = new Set(history);
  const lists = Array.from({ length: 130 }, () => []);
  let nodes = 0, stopped = false;
  const tables = !!L.tables;

  // What a side "sees" it can do: the bot sees everything for itself; for its opponent, a
  // weaker level misses slides (all of them, or just the multi-slides)
  const theirs = L.theirSlides === 'all' ? 'all' : L.theirSlides;
  const actionsFor = (ply, capturesOnly = false) => board.generate(lists[ply], board.toMove === me ? 'all' : theirs, capturesOnly);

  const order = (list, ply, best) => {
    const scored = list.map(a => {
      if (a === best) return [1e9, a];
      let s = 0;
      if (isCapture(board, a)) {
        const victim = kindOf(a) === EP ? P : typeOf(board.sq[toOf(a)]);
        s += 1e6 + VAL[victim] * 10 - VAL[typeOf(board.sq[fromOf(a)])];
      }
      if (isPromotion(a)) s += 9e5;
      const k = killers[ply];
      if (k && (k[0] === a || k[1] === a)) s += 5e5;
      return [s, a];
    });
    scored.sort((x, y) => y[0] - x[0]);
    for (let i = 0; i < list.length; i++) list[i] = scored[i][1];
    return list;
  };

  const clock = () => { if ((++nodes & 1023) === 0 && now() > deadline) stopped = true; return stopped; };

  // Captures and promotions only, until the position is quiet (every evasion when in check)
  const quiesce = (alpha, beta, ply) => {
    if (clock()) return 0;
    if (tables && board.pieces === 3) { const v = probe(board, ply, MATE); if (v !== null) return v; }
    if (ply > 120) return (board.toMove === 0 ? 1 : -1) * evaluate(board); // the stack's limit
    const check = board.inCheck();
    if (check) {
      const all = actionsFor(ply);
      if (!all.length) return -MATE + ply;
      for (const a of order(all.slice(), ply, 0)) {
        board.make(a);
        const v = -quiesce(-beta, -alpha, ply + 1);
        board.unmake();
        if (stopped) return 0;
        if (v >= beta) return v;
        if (v > alpha) alpha = v;
      }
      return alpha;
    }
    const stand = (board.toMove === 0 ? 1 : -1) * evaluate(board);
    if (stand >= beta) return stand;
    if (stand > alpha) alpha = stand;
    for (const a of order(actionsFor(ply, true).slice(), ply, 0)) {
      board.make(a);
      const v = -quiesce(-beta, -alpha, ply + 1);
      board.unmake();
      if (stopped) return 0;
      if (v >= beta) return v;
      if (v > alpha) alpha = v;
    }
    return alpha;
  };

  const search = (depth, alpha, beta, ply) => {
    if (depth <= 0) return quiesce(alpha, beta, ply);
    if (clock()) return 0;
    const key = board.key;
    if (ply > 0 && seen.has(key)) return board.toMove === me ? -DRAW_CONTEMPT : DRAW_CONTEMPT; // a repetition
    if (board.halfmove >= 100) return 0;
    if (tables && board.pieces === 3) { const v = probe(board, ply, MATE); if (v !== null) return v; }
    const i = board.h1 & TT_MASK;
    const hit = tStamp[i] === stamp && tCheck[i] === board.h2;
    if (hit && tDepth[i] >= depth && ply > 0) {
      const s = tScore[i], f = tFlag[i];
      if (f === 0) return s;
      if (f === 1 && s >= beta) return s;
      if (f === -1 && s <= alpha) return s;
    }
    const all = actionsFor(ply);
    if (!all.length) return board.inCheck() ? -MATE + ply : 0;
    const start = alpha;
    let best = -Infinity, bestA = 0;
    seen.add(key);
    for (const a of order(all.slice(), ply, hit ? tBest[i] : 0)) {
      board.make(a);
      const v = -search(depth - 1, -beta, -alpha, ply + 1);
      board.unmake();
      if (stopped) { seen.delete(key); return 0; }
      if (v > best) { best = v; bestA = a; }
      if (v > alpha) alpha = v;
      if (alpha >= beta) {
        if (!isCapture(board, a)) { const k = killers[ply] || (killers[ply] = [0, 0]); if (k[0] !== a) { k[1] = k[0]; k[0] = a; } }
        break;
      }
    }
    seen.delete(key);
    tStamp[i] = stamp; tCheck[i] = board.h2; tDepth[i] = depth; tScore[i] = best;
    tFlag[i] = best <= start ? -1 : best >= beta ? 1 : 0; tBest[i] = bestA;
    return best;
  };

  // The root: deepen until the time or the level's depth runs out, or the choice settles
  const root = board.generate([]);
  let result = { action: root[0], score: 0, depth: 0 };
  let scores = new Map(root.map(a => [a, 0]));
  let stable = 0, lastBest = null;
  const past = []; // the best score at each finished depth
  const rootKey = board.key;
  for (let depth = 1; depth <= L.depth; depth++) {
    const ordered = root.slice().sort((x, y) => scores.get(y) - scores.get(x));
    const found = new Map();
    let alpha = -Infinity, second = -Infinity, bestA = null;
    seen.add(rootKey);
    for (const [i, a] of ordered.entries()) {
      // With noise, every action is searched in full so the weaker levels can choose among
      // them. The others are searched just wide enough to learn whether any comes within
      // CLEAR of the best (is the best obvious?)
      const lo = L.noise ? -Infinity : i ? alpha - CLEAR : alpha;
      board.make(a);
      const v = -search(depth - 1, -Infinity, -lo, 1);
      board.unmake();
      if (stopped) break;
      found.set(a, v);
      if (v > alpha) { second = alpha; alpha = v; bestA = a; } else if (v > second) second = v;
    }
    if (stopped) {
      // Cut off partway: the actions searched so far were searched in full, best first, so
      // the best of them is a better guess than the last full depth's (the weaker levels,
      // which choose among all, keep the last full depth)
      if (!L.noise && bestA !== null) result = { action: bestA, score: alpha, depth };
      break;
    }
    scores = found;
    // The weaker levels pick among the near-best with some randomness: a human's variety
    // (Not once it sees a forced mate: then it plays it, as a person would)
    const sure = Math.abs(alpha) > MATE - 1000;
    const pick = L.noise && !sure ? root.reduce((b, a) => {
      const v = found.get(a) + (random() - 0.5) * 2 * L.noise;
      return v > b.v ? { a, v } : b;
    }, { a: null, v: -Infinity }).a : ordered.reduce((b, a) => (found.get(a) > found.get(b) ? a : b));
    result = { action: pick, score: found.get(pick), depth };
    // Settled, so stop: a forced mate either way; only one legal action; the best is obvious
    // (CLEAR ahead of everything else); or it has held for three depths without its score
    // falling. The last depth's best is searched first, in full, so its score here is exact
    if (sure || root.length === 1) break;
    stable = lastBest !== null && found.get(lastBest) >= alpha - CLOSE ? stable + 1 : 0;
    past[depth - 1] = alpha;
    const falling = depth > 2 && alpha < past[depth - 3] - FALL;
    lastBest = pick;
    if (depth >= (L.settle || 0) && !falling && (alpha - second >= CLEAR || stable >= 2)) break;
  }
  // The rules core's own action (the referee's list, so it is certainly legal)
  const code = actionCode(board.toAction(result.action));
  const action = legal.find(a => actionCode(a) === code) || legal[0];
  // Every action's score at the last full depth (exact for those within CLEAR of the best;
  // for the book builder), best first
  const lines = [...scores].map(([a, v]) => [actionCode(board.toAction(a)), v]).sort((x, y) => y[1] - x[1]);
  return { action, score: result.score, depth: result.depth, nodes, lines };
}

export { MATE };
