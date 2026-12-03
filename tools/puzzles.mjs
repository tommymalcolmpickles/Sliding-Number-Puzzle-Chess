// Builds the game's puzzles (assets/puzzles.json) from the hand-edited list in
// puzzles/source.json, proving each one on the real rules first.
//
//   npm run puzzles              prove every puzzle and write assets/puzzles.json
//   npm run puzzles -- --check   only report whether assets/puzzles.json is up to date
//   npm run puzzles -- --show    also print each puzzle's solution and tags
//
// A puzzle ships only if it proves out:
//   mate N     the side to move forces mate in N of its actions and no fewer, and at every
//              step of the line the game plays, exactly one action keeps the mate on time
//   survive N  the side to move is facing mate within N, and exactly one action escapes it
// For each puzzle the tool works out an answer tree, so the page never has to search:
//   ok     every action the game accepts, with the reply it then plays (the longest
//          defence) and what follows, down to the mate
//   wrong  every other action, with the reply that shows why it fails; or, for an action
//          that still forces mate but a little more slowly, how fast (wins)
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { makePosition, generate, apply, inCheck, actionCode, kingSquare, previewBeforePromotion, pawnsToPromote, opponent, CANON, NO_KO } from '../js/rules/core.js';
import { toFEN, fromFEN } from '../js/rules/fen.js';
import { displayNotation } from '../js/rules/notation.js';
import { isMate, isStalemate, forcesMate, mateKeys, mateDecisions, decisions, actionWins, mateDistance, longestDefence, refutation } from '../js/rules/solve.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE = path.join(root, 'puzzles', 'source.json');
const OUT = path.join(root, 'assets', 'puzzles.json');
const rules = CANON;
// How many extra moves a slower win may take and still be recognised as one: two for a mate
// in one (where a short combination is a real alternative), one otherwise (beyond that, almost
// any move "wins" in a position that is already crushing)
const slower = n => (n === 1 ? 2 : 1);
const code = actionCode;

// ---------- Positions and goals ----------

export function puzzlePosition(p) {
  const pos = p.fen ? fromFEN(p.fen) : makePosition({ pieces: p.position, gap: p.gap, toMove: p.toMove || 'w' });
  return p.mirror ? mirror(pos) : pos;
}

// The same puzzle for the other side: colours swapped and the board turned top to bottom
// (rank 1 becomes rank 8; files stay), so White's mate becomes Black's. Every right moves
// with its piece; an en passant square or ko is mirrored too.
export function mirror(pos) {
  const flipSq = s => (7 - (s >> 3)) * 8 + (s & 7), flipBlock = b => (3 - (b >> 2)) * 4 + (b & 3);
  const squares = Array(64).fill(null);
  pos.squares.forEach((p, s) => { if (p) squares[flipSq(s)] = { ...p, c: opponent(p.c) }; });
  return {
    ...pos, squares, gaps: pos.gaps.map(flipBlock).sort((a, b) => a - b), toMove: opponent(pos.toMove),
    ep: pos.ep ? { sq: flipSq(pos.ep.sq), by: opponent(pos.ep.by) } : null,
    ko: pos.ko ? { origin: flipBlock(pos.ko.origin), gap: flipBlock(pos.ko.gap) } : null,
  };
}

export function parseGoal(text) {
  const m = /^(mate|survive) ([1-9])$/.exec(text);
  if (!m) throw new Error(`goal must be "mate N" or "survive N", not "${text}"`);
  return { type: m[1], n: Number(m[2]) };
}

// ---------- The answer tree ----------

// The player is the attacker, to move, with mate in n to find.
// When the player's slide promotes an opponent's pawn, the opponent chooses the piece: each
// version is listed, and the one the opponent would choose is marked "pick" (the longest
// defence if every version loses, otherwise one that escapes), for the page to play.
// The defence the game plays after an accepted action: the one that holds out longest; among
// equally long ones, one after which exactly one action keeps the mate on time, so the player
// always has a single way forward; then the most telling.
function chooseDefence(after, n, memo) {
  const replies = generate(after, rules);
  const dist = r => mateDistance(apply(after, r, rules), n, rules, memo) || Infinity;
  const longest = Math.max(...replies.map(dist));
  const best = replies.filter(r => dist(r) === longest);
  const unique = best.filter(r => mateDecisions(apply(after, r, rules), n, rules, memo).length === 1);
  const first = longestDefence(after, n, rules, memo);
  if (unique.length) return unique.find(r => code(r) === code(first)) || unique[0];
  return first;
}

function mateNode(pos, n, prefer, memo, first = true) {
  const node = { ok: {}, wrong: {} };
  const winning = mateDecisions(pos, n, rules, memo);
  const lasts = a => { // how long the defender holds out after this version
    const after = apply(pos, a, rules);
    if (isMate(after, rules)) return 0;
    const r = longestDefence(after, n - 1, rules, memo);
    return 1 + mateDistance(apply(after, r, rules), n - 1, rules, memo);
  };
  for (const d of winning) {
    const pick = d.length > 1 ? d.reduce((best, a) => (lasts(a) > lasts(best) ? a : best)) : null;
    for (const a of d) {
      const after = apply(pos, a, rules);
      let entry;
      if (isMate(after, rules)) entry = { mate: true };
      else {
        const wanted = prefer && prefer[0] === code(a) && prefer[1];
        const reply = (wanted && generate(after, rules).find(r => code(r) === wanted)) || chooseDefence(after, n - 1, memo);
        entry = { reply: code(reply), next: mateNode(apply(after, reply, rules), n - 1, wanted ? prefer.slice(2) : null, memo, false) };
      }
      if (a === pick) entry.pick = true;
      node.ok[code(a)] = entry;
    }
  }
  const okCodes = new Set(winning.flat().map(code));
  for (const d of decisions(pos, rules)) {
    if (okCodes.has(code(d[0]))) continue;
    const pick = d.length > 1 ? d.find(a => !actionWins(pos, a, n, rules, memo)) : null;
    // A first action that still wins, only more slowly, is a solution of its own: the page
    // says so instead of refuting it. (Later in the line, the player is asked for the mate.)
    let wins = 0;
    for (let k = n + 1; first && k <= n + slower(n) && !wins; k++) if (d.every(a => actionWins(pos, a, k, rules, memo))) wins = k;
    for (const a of d) {
      const after = apply(pos, a, rules);
      let entry;
      if (wins) entry = { wins };
      else if (isStalemate(after, rules)) entry = { stalemate: true };
      else {
        const r = refutation(after, n - 1, rules, memo, { deep: 1 });
        entry = r ? { reply: code(r), ...(isMate(apply(after, r, rules), rules) ? { mate: true } : {}) } : {};
      }
      if (a === pick) entry.pick = true;
      node.wrong[code(a)] = entry;
    }
  }
  return node;
}

// The player is defending, to move, and every action but one lets the opponent mate within n
function surviveNode(pos, n, memo) {
  const node = { ok: {}, wrong: {} };
  for (const a of generate(pos, rules)) {
    const after = apply(pos, a, rules);
    if (!forcesMate(after, n, rules, memo)) { node.ok[code(a)] = { safe: true }; continue; }
    const key = mateKeys(after, n, rules, memo).sort((x, y) => (isMate(apply(after, y, rules), rules) - isMate(apply(after, x, rules), rules)) || (code(x) < code(y) ? -1 : 1))[0];
    node.wrong[code(a)] = { reply: code(key), mateIn: mateDistance(after, n, rules, memo) };
  }
  return node;
}

// The main line: the first accepted action, its reply, and so on
function mainLine(node) {
  const line = [];
  while (node) {
    const [a, next] = Object.entries(node.ok)[0] || [];
    if (!a) break;
    line.push(a);
    if (next.reply) line.push(next.reply);
    node = next.next;
  }
  return line;
}

// ---------- What makes a puzzle special ----------

function tags(pos, line, goal) {
  const out = new Set();
  let p = pos;
  line.forEach((c, i) => {
    const a = generate(p, rules).find(x => code(x) === c);
    const mine = i % 2 === 0;
    const after = apply(p, a, rules);
    if (a.type === 'slide') {
      const dist = Math.abs((a.gap >> 2) - (a.origin >> 2)) + Math.abs((a.gap & 3) - (a.origin & 3));
      if (mine) out.add(dist > 1 ? 'push' : 'slide');
      if (a.promos) {
        const promoted = pawnsToPromote(previewBeforePromotion(p, a).squares);
        const board = previewBeforePromotion(p, a).squares;
        if (mine) out.add(promoted.some(s => board[s].c !== p.toMove) ? 'their-pawn' : 'elevator');
      }
      if (mine && kingSquare(after, opponent(p.toMove)) !== kingSquare(p, opponent(p.toMove))) out.add('kidnap');
    } else if (mine) {
      if (a.castle) {
        const k = p.squares[a.from];
        const standard = (a.from === 60 || a.from === 4) && Math.abs(a.to - a.from) === 2 && (a.castle.rookFrom % 8 === 0 || a.castle.rookFrom % 8 === 7) && a.castle.rookFrom >> 3 === a.from >> 3 && !!k;
        out.add(standard ? 'castling' : 'odd-castling');
      }
      if (a.ep) out.add('en-passant');
      const piece = p.squares[a.from];
      if (piece.t === 'p' && Math.abs(a.to - a.from) === 16 && ![48, 8].includes(a.from & ~7)) out.add('surprise-double-step');
      if (a.promo && a.promo !== 'q') out.add('underpromotion');
    }
    if (mine && i === line.length - 1 && goal.type === 'mate' && isMate(after, rules) && a.type === 'slide') out.add('mate-by-slide');
    p = after;
  });
  // Ko lock: without the ko rule, the same first action wouldn't be enough
  if (goal.type === 'mate' && line.length) {
    const first = generate(pos, NO_KO).find(x => code(x) === line[0]);
    const after = first && apply(pos, first, NO_KO);
    const memo = new Map();
    const still = after && generate(after, NO_KO).every(r => goal.n > 1 ? forcesMate(apply(after, r, NO_KO), goal.n - 1, NO_KO, memo) : false) && (goal.n > 1 || isMate(after, NO_KO));
    if (!still) out.add('ko-lock');
  }
  return [...out].sort();
}

// ---------- Proving one puzzle ----------

export function prove(p) {
  const pos = puzzlePosition(p), goal = parseGoal(p.goal);
  const problems = [];
  if (inCheck(pos, opponent(pos.toMove))) problems.push('the side not to move is in check');
  const memo = new Map();
  let tree;
  if (goal.type === 'mate') {
    const fewer = goal.n > 1 && forcesMate(pos, goal.n - 1, rules, memo);
    if (fewer) problems.push(`there is a shorter mate than ${goal.n}`);
    const keys = mateDecisions(pos, goal.n, rules, memo);
    if (keys.length !== 1) problems.push(keys.length ? `${keys.length} first actions work: ${keys.map(d => code(d[0])).join(', ')}` : 'no forced mate');
    tree = mateNode(pos, goal.n, p.line || null, memo);
    // At every step of the line the game plays, exactly one action may keep the mate on time
    let node = tree, step = 1;
    while (node) {
      const ok = Object.keys(node.ok);
      if (ok.length !== 1) { if (step > 1) problems.push(`at move ${step}, ${ok.length} actions mate: ${ok.join(', ')}`); break; }
      node = node.ok[ok[0]].next;
      step++;
    }
  } else {
    tree = surviveNode(pos, goal.n, memo);
    const ok = Object.keys(tree.ok);
    if (ok.length !== 1) problems.push(ok.length ? `${ok.length} actions survive: ${ok.join(', ')}` : 'nothing survives');
  }
  const line = mainLine(tree);
  return { pos, goal, tree, line, tags: tags(pos, line, goal), problems };
}

// ---------- Building the file ----------

export function buildPuzzles(source) {
  const seen = new Set();
  const puzzles = source.puzzles.map(p => {
    if (seen.has(p.id)) throw new Error(`two puzzles are called ${p.id}`);
    seen.add(p.id);
    // "daily": the daily puzzles' own list, not shown among the collections
    if (p.collection !== 'daily' && !source.collections.some(c => c.id === p.collection)) throw new Error(`${p.id}: no collection "${p.collection}"`);
    const r = prove(p);
    if (r.problems.length) throw new Error(`${p.id}: ${r.problems.join('; ')}`);
    return {
      id: p.id, collection: p.collection, title: p.title, fen: toFEN(r.pos), goal: p.goal,
      ...(p.hints ? { hints: p.hints } : {}), ...(p.note ? { note: p.note } : {}),
      tags: r.tags, line: r.line, tree: r.tree,
    };
  });
  return { format: 1, collections: source.collections, daily: source.daily, puzzles };
}

const json = data => JSON.stringify(data, null, 1) + '\n';

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const source = JSON.parse(readFileSync(SOURCE, 'utf8'));
  const built = buildPuzzles(source);
  if (process.argv.includes('--show')) {
    for (const p of built.puzzles) {
      let pos = fromFEN(p.fen);
      const words = p.line.map(c => { const a = generate(pos, rules).find(x => code(x) === c); const t = displayNotation(pos, a, { legal: generate(pos, rules) }); pos = apply(pos, a, rules); return t; });
      const wrong = Object.keys(p.tree.wrong).length;
      console.log(`${p.id} (${p.goal}, ${p.collection}): ${words.join(' ')}  [${p.tags.join(', ')}]  ${wrong} wrong tries refuted`);
    }
  }
  const text = json(built);
  if (process.argv.includes('--check')) {
    const same = existsSync(OUT) && readFileSync(OUT, 'utf8').replace(/\r\n/g, '\n') === text;
    console.log(same ? 'The puzzles are up to date.' : 'The puzzles are out of date: run npm run puzzles.');
    process.exit(same ? 0 : 1);
  }
  writeFileSync(OUT, text);
  console.log(`Proved ${built.puzzles.length} puzzles; wrote assets/puzzles.json.`);
}
