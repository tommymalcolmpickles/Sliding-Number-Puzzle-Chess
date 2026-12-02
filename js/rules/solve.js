// Short forced lines, for puzzles: does the side to move force mate within n of its own
// actions, which actions do, and what beats each one that doesn't?
//
// Pure functions on the rules core, like everything in js/rules. The puzzle tools use them
// to prove that a puzzle has exactly one solution and to work out, ahead of time, the reply
// that refutes every wrong try, so the page never has to search.
//
// Puzzles start from a fresh position, so the draw rules that need a game's history
// (repetition) don't apply; a puzzle line is far too short for the 50-move rule.
import { generate, apply, inCheck, actionCode, previewBeforePromotion, pawnsToPromote, slideChain, blockOf, CANON } from './core.js';

/**
 * The choices the side to move really makes. A slide that carries an OPPONENT's pawn to its
 * last rank is listed once per piece that pawn could become, but the pawn's owner chooses
 * (rule 5.5), so those versions are one decision, and the opponent picks among them.
 * Returns a list of decisions, each a list of actions.
 */
export function decisions(pos, rules = CANON) {
  const groups = new Map();
  for (const a of generate(pos, rules)) {
    let key = actionCode(a);
    if (a.type === 'slide' && a.promos) {
      const board = previewBeforePromotion(pos, a).squares, pawns = pawnsToPromote(board);
      key = '@' + a.origin + '-' + a.gap + ':' + a.promos.map((t, i) => (board[pawns[i]].c === pos.toMove ? t : '?')).join('');
    }
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(a);
  }
  return [...groups.values()];
}

/** Is the side to move checkmated? (No legal action, and in check.) */
export function isMate(pos, rules = CANON) {
  return !generate(pos, rules).length && inCheck(pos, pos.toMove);
}

/** Is the side to move stalemated? */
export function isStalemate(pos, rules = CANON) {
  return !generate(pos, rules).length && !inCheck(pos, pos.toMove);
}

// After the attacker's action, with the defender to move: does every defence lose to a
// mate within n more attacker actions? (n = 0: it must be mate already.) A defence escapes
// only if it escapes whatever the attacker chooses for an attacker's pawn it promotes.
function defenceFails(after, n, rules, memo) {
  const replies = decisions(after, rules);
  if (!replies.length) return inCheck(after, after.toMove); // mate wins; stalemate doesn't
  if (n === 0) return false;
  for (const d of replies) if (d.every(r => !forcesMate(apply(after, r, rules), n, rules, memo))) return false;
  return true;
}

// Does this decision of the attacker's force mate within n, whatever the defender chooses
// for a pawn of theirs it promotes?
const decisionWins = (pos, d, n, rules, memo) => d.every(a => defenceFails(apply(pos, a, rules), n - 1, rules, memo));

/** Can the side to move force mate within n of its own actions? */
export function forcesMate(pos, n, rules = CANON, memo = new Map()) {
  if (n <= 0) return false;
  const key = n + '|' + positionId(pos);
  if (memo.has(key)) return memo.get(key);
  let result = false;
  for (const d of decisions(pos, rules)) {
    if (decisionWins(pos, d, n, rules, memo)) { result = true; break; }
  }
  memo.set(key, result);
  return result;
}

/** The decisions that force mate within n (mate in fewer counts too), each a list of actions. */
export function mateDecisions(pos, n, rules = CANON, memo = new Map()) {
  return decisions(pos, rules).filter(d => decisionWins(pos, d, n, rules, memo));
}

/** The actions that force mate within n: every version of every winning decision. */
export function mateKeys(pos, n, rules = CANON, memo = new Map()) {
  return mateDecisions(pos, n, rules, memo).flat();
}

/** The fewest actions in which the side to move forces mate, up to max, or 0 if it can't. */
export function mateDistance(pos, max, rules = CANON, memo = new Map()) {
  for (let n = 1; n <= max; n++) if (forcesMate(pos, n, rules, memo)) return n;
  return 0;
}

// A compact identity for a position, for the memo: pieces, gap, side to move, rights, ko
function positionId(pos) {
  let s = pos.toMove + pos.gaps.join(',') + (pos.ep ? 'e' + pos.ep.sq : '') + (pos.ko ? 'k' + pos.ko.origin + '.' + pos.ko.gap : '');
  for (let i = 0; i < 64; i++) { const p = pos.squares[i]; s += p ? p.c + p.t + (p.moved ? '' : '!') : '.'; }
  return s;
}

// How "telling" an action is, to choose between replies that are equally good: a capture,
// then a check, then a slide, then anything else. Deterministic, so builds are repeatable.
function telling(pos, a, rules) {
  const after = apply(pos, a, rules);
  if (a.type === 'move' && (pos.squares[a.to] || a.ep)) return 3;
  if (inCheck(after, after.toMove)) return 2;
  return a.type === 'slide' ? 1 : 0;
}
const byTelling = (pos, rules) => (a, b) => telling(pos, b, rules) - telling(pos, a, rules) || (actionCode(a) < actionCode(b) ? -1 : 1);

/**
 * The defender's best reply after the attacker's action, in a position where the attacker
 * forces mate in n more actions: the one that holds out longest (the most telling of those).
 */
export function longestDefence(after, n, rules = CANON, memo = new Map()) {
  let best = null, bestDist = -1;
  for (const r of generate(after, rules).sort(byTelling(after, rules))) {
    const d = mateDistance(apply(after, r, rules), n, rules, memo) || Infinity; // an escape holds out best
    if (d > bestDist) { best = r; bestDist = d; }
  }
  return best;
}

/**
 * After a wrong try (the defender to move), a reply that shows why it fails: one after
 * which the attacker can no longer force mate within n, preferring a reply that mates the
 * attacker, then the most telling. null if the try is in fact stalemate (no reply).
 */
export function refutation(after, n, rules = CANON, memo = new Map(), { deep = 0 } = {}) {
  const replies = generate(after, rules).sort(byTelling(after, rules));
  const mateBack = replies.find(r => isMate(apply(after, r, rules), rules));
  if (mateBack) return mateBack;
  // An escape that holds whatever the attacker would choose for a pawn it promotes
  // (decisions() lists fresh action objects, so they are matched by their code)
  const escapes = new Set(decisions(after, rules).filter(d => d.every(r => !forcesMate(apply(after, r, rules), n, rules, memo))).flat().map(actionCode));
  const candidates = replies.filter(r => escapes.has(actionCode(r)));
  // The escape that shows the most; with deep, an escape that still holds with `deep` more
  // moves counts for more (a real refutation, not just a delay)
  const order = (x, y) => y[0] - x[0] || (actionCode(x[1]) < actionCode(y[1]) ? -1 : 1);
  const scored = candidates.map(r => [instructive(after, r, rules), r]).sort(order);
  // The deeper check is costly, so only the few most telling escapes get it
  if (deep) {
    const top = scored.slice(0, 3).map(([v, r]) => [v + (forcesMate(apply(after, r, rules), n + deep, rules, memo) ? 0 : 8), r]).sort(order);
    return top.length ? top[0][1] : null;
  }
  return scored.length ? scored[0][1] : null;
}

const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

// How much a defending reply shows a player about why their try failed: a capture (more for
// a bigger piece), a slide that carries off an attacking piece or the king itself, a slide
// that puts the gap in the line of a check, a check back. A slide that only moves empty
// blocks, with no check to block, shows nothing and comes last.
function instructive(pos, r, rules) {
  const me = pos.toMove;
  let s = 0;
  if (r.type === 'move') {
    const victim = pos.squares[r.to] || (r.ep ? pos.squares[r.to + (me === 'w' ? 8 : -8)] : null);
    if (victim) s += 10 + VALUE[victim.t] * 2;
    if (pos.squares[r.from].t === 'k') s += 2;
  } else {
    const moved = new Set(slideChain(r.origin, r.gap).map(([from]) => from));
    const carried = pos.squares.filter((p, sq) => p && moved.has(blockOf(sq)));
    if (carried.some(p => p.c !== me)) s += 7;
    if (carried.some(p => p.c === me && p.t === 'k')) s += 6;
    if (!carried.length) s += inCheck(pos, me) ? 5 : -4; // in check, an empty block moved the gap into the line
  }
  const after = apply(pos, r, rules);
  if (inCheck(after, after.toMove)) s += 3;
  return s;
}

/** Does this one action force mate within n (the defender to reply)? */
export function actionWins(pos, a, n, rules = CANON, memo = new Map()) {
  return defenceFails(apply(pos, a, rules), n - 1, rules, memo);
}
