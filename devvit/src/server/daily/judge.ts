// Solving a puzzle on the server, one action at a time, exactly as the browser game's
// js/Puzzles.js does on the page (afterAction, hint, showSolution), so a daily puzzle played
// on Reddit answers the same way. Pure functions: the attempt's state goes in and comes out,
// and the callers store it.
//
// The answer tree (made and proved by tools/puzzles.mjs) holds, at each point of the line:
//   ok     the actions accepted, each with the reply the game then plays
//   wrong  every other action, with the reply that shows why it fails
// Off the line (a wrong first try in a mate puzzle), the player plays on up to the puzzle's
// number of moves while the game defends with a reply found now (js/rules/solve.js), and the
// verdict comes when the moves run out. That search is small: mate in 2 at most here.
import { ApiError } from '../core/deps.js';
import {
  Match, fromFEN, generate, apply, actionCode, blockName, sqName, inCheck, kingSquare, attackers, isGapSquare,
  opponent, refutation, displayNotation, previewBeforePromotion, pawnsToPromote, type Action, type Pos, type MatchT,
} from './rules.js';

export interface OkEntry { mate?: boolean; safe?: boolean; reply?: string; next?: TreeNode; pick?: boolean }
export interface WrongEntry { reply?: string; wins?: number; stalemate?: boolean; mateIn?: number; mate?: boolean; pick?: boolean }
export interface TreeNode { ok: Record<string, OkEntry>; wrong: Record<string, WrongEntry> }
export interface PuzzleData { id: string; title: string; fen: string; goal: string; note: string; hints?: string[]; tree: TreeNode }

/** Where an attempt stands: the accepted line (the player's actions and the replies), and any play off it */
export interface PathState {
  line: string[];
  off: null | { moves: number; wins: number; first: string | null; path: string[] };
}

/**
 * What one action led to:
 *   right     on the line; `reply` is the game's answer, and the player goes on
 *   continue  off the line, with moves left: `reply` is the defence, and the player plays on
 *   solved    the puzzle is solved (no reply)
 *   retry     a verdict (`message`); the board goes back to the last position on the line.
 *             `mistake` is false only for a slower win, which the browser game doesn't count
 */
export interface Judgement {
  result: 'right' | 'continue' | 'solved' | 'retry';
  played: string;
  reply?: string;
  message?: string;
  mistake: boolean;
  /** Off the line: the player's moves left before the verdict */
  movesLeft?: number;
}

const name = (c: string) => (c === 'w' ? 'White' : 'Black');
const PIECE_NAMES: Record<string, string> = { k: 'king', q: 'queen', r: 'rook', b: 'bishop', n: 'knight', p: 'pawn' };

export const goalMoves = (puzzle: PuzzleData): number => Number(puzzle.goal.split(' ')[1]);
export const emptyPath = (): PathState => ({ line: [], off: null });

/** "White to move: mate in 2" / "Black to move: escape the mate" */
export function goalLine(puzzle: PuzzleData): string {
  const [type, n] = puzzle.goal.split(' ');
  return `${name(fromFEN(puzzle.fen).toMove)} to move: ${type === 'mate' ? `mate in ${n}` : 'escape the mate'}`;
}

/** The game so far (the line, then any play off it), and the tree node of the last position on the line */
export function replay(puzzle: PuzzleData, path: PathState): { match: MatchT; node: TreeNode; player: string } {
  const start = fromFEN(puzzle.fen);
  const match = new Match({ position: start });
  let node = puzzle.tree;
  path.line.forEach((code, i) => {
    play(match, code);
    if (i % 2 === 0) { const entry = node.ok[code]; if (entry && entry.next) node = entry.next; }
  });
  for (const code of path.off ? path.off.path : []) play(match, code);
  return { match, node, player: start.toMove };
}

function play(match: MatchT, code: string): void {
  const a = match.legal.find((x: Action) => actionCode(x) === code);
  if (!a) throw new Error(`stored puzzle path is broken at ${code}`);
  match.play(a);
}

const CODE = /^(?:[a-h][1-8][a-h][1-8][qrbn]?|@[aceg][1357][aceg][1357][qrbn?]{0,4})$/;

/**
 * The legal action a player's code stands for. A slide that carries the OPPONENT's pawn to its
 * last rank: the opponent (the game) chooses that piece, as on the page (pickPromotion): the
 * version the tree marks, else the first that fits the player's own choices. The player's
 * letters may be given for every promoting pawn in file order, or for their own pawns only.
 */
export function resolveAction(pos: Pos, legal: Action[], code: string, node: TreeNode): Action | null {
  if (typeof code !== 'string' || !CODE.test(code)) return null;
  if (code[0] !== '@') return legal.find(a => actionCode(a) === code) ?? null;
  const origin = code.slice(1, 3), gap = code.slice(3, 5), letters = code.slice(5);
  const options = legal.filter(a => a.type === 'slide' && blockName(a.origin) === origin && blockName(a.gap) === gap);
  if (!options.length) return null;
  if (!options[0].promos) return letters ? null : options[0];
  const board = previewBeforePromotion(pos, options[0]).squares;
  const mine = pawnsToPromote(board).map(sq => board[sq].c === pos.toMove);
  const ownCount = mine.filter(Boolean).length;
  let own: string[];
  if (letters.length === mine.length) own = [...letters].filter((_, i) => mine[i]);
  else if (letters.length === ownCount) own = [...letters];
  else return null;
  const fits = options.filter(a => { let k = 0; return a.promos.every((t: string, i: number) => !mine[i] || t === own[k++]); });
  const marked = fits.find(a => { const e = node.ok[actionCode(a)] || node.wrong[actionCode(a)]; return e && e.pick; });
  return marked || fits[0] || null;
}

/** The player plays `code`. Returns the new path and what happened. Throws 400 for an illegal action. */
export function judge(puzzle: PuzzleData, path: PathState, code: string): { path: PathState; judgement: Judgement } {
  const { match, node, player } = replay(puzzle, path);
  if (match.over || match.toMove !== player) throw new ApiError(409, 'not-your-turn', 'It is not your turn in this puzzle.');
  const action = resolveAction(match.position, match.legal, code, node);
  if (!action) throw new ApiError(400, 'illegal', 'That action is not legal here.');
  const played = actionCode(action);
  match.play(action);
  const n = goalMoves(puzzle);
  const movesPlayed = Math.ceil(path.line.length / 2);
  const back = (message: string, mistake: boolean, reply?: string): { path: PathState; judgement: Judgement } =>
    ({ path: { line: path.line, off: null }, judgement: { result: 'retry', played, message, mistake, ...(reply ? { reply } : {}) } });

  let off = path.off ? { ...path.off, path: [...path.off.path] } : null;
  if (!off) {
    const entry = node.ok[played];
    if (entry) {
      if (entry.mate || entry.safe) return { path: { line: [...path.line, played], off: null }, judgement: { result: 'solved', played, mistake: false } };
      return { path: { line: [...path.line, played, entry.reply!], off: null }, judgement: { result: 'right', played, reply: entry.reply, mistake: false } };
    }
    const wrong = node.wrong[played] || {};
    if (wrong.stalemate) return back('Stalemate: that would only draw.', true);
    // A defence puzzle: the wrong action is answered by the mate it allowed
    if (puzzle.goal.startsWith('survive')) {
      const before = match.position, words = wordsFor(before, wrong.reply!);
      return back(`${name(before.toMove)} answers ${words}${wrong.mateIn === 1 ? ': mate.' : `, and mates in ${wrong.mateIn}.`}`, true, wrong.reply);
    }
    // Off the line: the player plays on, up to the puzzle's number of moves
    off = { moves: 0, wins: wrong.wins || 0, first: wrong.reply || null, path: [] };
  }
  off.moves++;
  off.path.push(played);
  const left = n - movesPlayed - off.moves;
  const before = match.position;
  let reply: string | null = off.moves === 1 ? off.first : null;
  if (!reply) {
    const found = left > 0 ? refutation(before, left, match.rules) : finalReply(before, match.rules);
    reply = found ? actionCode(found) : null;
  }
  if (!reply) return back('Not this one.', true);
  const words = wordsFor(before, reply), them = name(before.toMove);
  const why = explain(before, reply, n === 1 ? 'answers' : 'answered', match.rules);
  play(match, reply);
  if (match.over && match.result.winner === before.toMove) return back(`${them} answers ${words}: mate.`, true, reply);
  if (left > 0) {
    off.path.push(reply);
    return { path: { line: path.line, off }, judgement: { result: 'continue', played, reply, mistake: false, movesLeft: left } };
  }
  if (off.wins) return back(`${why}. Your ${n === 1 ? 'move' : 'line'} does win, just not in ${n === 1 ? 'one move' : n + ' moves'}. Well found! The mate in ${n} is somewhere else.`, false, reply);
  return back(n === 1 ? `${why}${reply.startsWith('@') ? '' : ', and escapes'}.` : `No mate after ${n} moves: ${why}.`, true, reply);
}

/** A hint, as the page gives them: the first says what kind of action it is, the second marks the piece or block */
export function hint(puzzle: PuzzleData, path: PathState, level: 1 | 2): { text: string; block?: string; square?: string } {
  if (path.off) throw new ApiError(409, 'off-line', 'Go back to the puzzle\'s line for a hint.');
  const { match, node, player } = replay(puzzle, path);
  if (match.over || match.toMove !== player) throw new ApiError(409, 'not-your-turn', 'It is not your turn in this puzzle.');
  const code = Object.keys(node.ok)[0];
  const a = match.legal.find((x: Action) => actionCode(x) === code);
  if (level === 1) {
    const custom = puzzle.hints && puzzle.hints[0];
    const kind = a.type === 'slide'
      ? (Math.abs((a.gap >> 2) - (a.origin >> 2)) + Math.abs((a.gap & 3) - (a.origin & 3)) > 1 ? 'It\'s a push: a slide that moves a whole line.' : 'It\'s a slide.')
      : a.castle ? 'It\'s a castle.' : 'It\'s a move, not a slide.';
    return { text: custom || kind };
  }
  return a.type === 'slide'
    ? { text: `Look at block ${blockName(a.origin)}.`, block: blockName(a.origin) }
    : { text: `Look at the piece on ${sqName(a.from)}.`, square: sqName(a.from) };
}

/** The rest of the line from the last position on it: the player's actions and the replies, in order */
export function solution(puzzle: PuzzleData, path: PathState): string[] {
  let { node } = replay(puzzle, path);
  const out: string[] = [];
  for (;;) {
    const code = Object.keys(node.ok)[0];
    const entry = node.ok[code];
    out.push(code);
    if (!entry || entry.mate || entry.safe || !entry.reply || !entry.next) return out;
    out.push(entry.reply);
    node = entry.next;
  }
}

// ---------- Words (ported from js/Puzzles.js so the messages match the browser game) ----------

function wordsFor(pos: Pos, code: string): string {
  const legal = generate(pos);
  const a = legal.find(x => actionCode(x) === code);
  return a ? displayNotation(pos, a, { legal }) : code;
}

// When the player's moves have run out: the reply that shows the most (a mate, a capture, a check, a slide)
function finalReply(pos: Pos, rules: unknown): Action | null {
  const legal = generate(pos, rules);
  const rank = (a: Action) => { const after = apply(pos, a, rules); return (!generate(after, rules).length ? 4 : 0) + (a.type === 'move' && pos.squares[a.to] ? 2 : 0) + (a.type === 'slide' ? 1 : 0); };
  return legal.slice().sort((x, y) => rank(y) - rank(x))[0] || null;
}

// The defender's reply in words. A move is named; a slide is explained by what it did to the attack
function explain(before: Pos, code: string, verb: string, rules: unknown): string {
  const legal = generate(before, rules);
  const a = legal.find(x => actionCode(x) === code), them = name(before.toMove);
  if (!a) return `${them} ${verb} ${code}`;
  const words = displayNotation(before, a, { legal });
  if (a.type !== 'slide') return `${them} ${verb} ${words}`;
  const after = apply(before, a, rules), me = opponent(before.toMove);
  const dr = Math.sign((a.gap >> 2) - (a.origin >> 2)), dc = Math.sign((a.gap & 3) - (a.origin & 3));
  const dir = dr > 0 ? 'down' : dr < 0 ? 'up' : dc > 0 ? 'right' : 'left';
  const count = Math.abs((a.gap >> 2) - (a.origin >> 2)) + Math.abs((a.gap & 3) - (a.origin & 3));
  const did = `${them} slid ${count > 1 ? count + ' blocks' : 'the ' + blockName(a.origin) + ' block'} ${dir} (${words})`;
  const at = (pos: Pos) => { const m = new Map<unknown, number>(); pos.squares.forEach((p: any, s: number) => { if (p) m.set(p.id, s); }); return m; };
  const was = at(before), now = at(after);
  const moved = [...was].filter(([id, s]) => now.has(id) && now.get(id) !== s).map(([id, s]) => ({ piece: before.squares[s], from: s, to: now.get(id)! }));
  const kingMove = moved.find(m => m.piece.t === 'k' && m.piece.c === before.toMove);
  const mine = moved.filter(m => m.piece.c === me);
  if (inCheck(before, before.toMove)) {
    const k = kingSquare(before, before.toMove);
    const checkers = attackers(before, k, me);
    if (kingMove) return `${did}, taking its king out of the line, from ${sqName(kingMove.from)} to ${sqName(kingMove.to)}`;
    const carried = mine.find(m => checkers.includes(m.from));
    if (carried) return `${did}, taking your ${PIECE_NAMES[carried.piece.t]} with it, from ${sqName(carried.from)} to ${sqName(carried.to)}`;
    for (const s of checkers) {
      const between = squaresBetween(s, k);
      if (between.some(q => isGapSquare(after, q))) return `${did}, moving the gap between your ${PIECE_NAMES[before.squares[s].t]} and its king: nothing attacks through the gap`;
      const blocker = between.find(q => after.squares[q] && after.squares[q].c === before.toMove);
      if (blocker !== undefined) return `${did}, bringing its ${PIECE_NAMES[after.squares[blocker].t]} between your ${PIECE_NAMES[before.squares[s].t]} and its king`;
    }
  }
  if (kingMove) return `${did}, moving its king from ${sqName(kingMove.from)} to ${sqName(kingMove.to)}`;
  if (mine.length) return `${did}, taking your ${PIECE_NAMES[mine[0].piece.t]} with it, from ${sqName(mine[0].from)} to ${sqName(mine[0].to)}`;
  return `${did}, moving the gap to ${blockName(a.origin)}`;
}

// The squares strictly between two squares on a line (none for a knight's jump)
function squaresBetween(a: number, b: number): number[] {
  const dr = Math.sign((b >> 3) - (a >> 3)), dc = Math.sign((b & 7) - (a & 7));
  const rows = Math.abs((b >> 3) - (a >> 3)), cols = Math.abs((b & 7) - (a & 7));
  if (rows && cols && rows !== cols) return [];
  const out: number[] = [];
  for (let s = a + dr * 8 + dc; s !== b; s += dr * 8 + dc) out.push(s);
  return out;
}
