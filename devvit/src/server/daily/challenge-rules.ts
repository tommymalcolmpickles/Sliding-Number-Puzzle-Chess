// The daily challenge's chess: where each day's game starts, and checking a finished game.
//
// The starting position comes from the day number alone (a seeded generator), so every
// server and every player agrees on it without storing anything; daily:<day> keeps a copy
// once the day is used, so a later change to the engine's evaluation can't change a day
// that has begun.
//
// Checking a game: the client plays the computer itself (CHALLENGE_LEVEL, deterministic), and
// sends the finished game's code. The server replays it with the rules (legal throughout,
// from the day's position, the player's side, a real ending) and re-runs the engine for the
// computer's replies. At depth 3 the engine takes ~160 ms a reply in Node (median; up to
// ~1.2 s), so a 60-reply game takes ~10 s: replies are checked in random order until the time
// budget is spent; the rest go unchecked (the count is recorded). A game that fails a check
// is refused.
import { CHALLENGE_LEVEL, CHALLENGE_RESIGN_BELOW, type ChallengeResult } from '../../shared/daily.js';
import {
  Match, CANON, generate, apply, actionCode, inCheck, opponent, status, toFEN, decodeGame, chooseAction, evaluate,
  positionHash, Board, previewBeforePromotion, pawnsToPromote, type Action, type MatchT, type Pos,
} from './rules.js';

// ---------- The day's position ----------

/** mulberry32: a small seeded generator */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const VALUE: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const material = (pos: Pos): number => pos.squares.reduce((s: number, p: any) => s + (p ? VALUE[p.t] * (p.c === 'w' ? 1 : -1) : 0), 0);
const BALANCE_LEVEL = { name: 'Balance', depth: 2, ms: 1e12, theirSlides: 'all', noise: 0 };
/** A position more than this (centipawns, a 2-ply search) in either side's favour is refused */
const BALANCED = 120;
const scratch = new Board();

/**
 * Day n's starting position: one of the two gap starts, then a short opening line (6 to 10
 * actions) chosen at random among the actions within 40 centipawns of the best by the
 * engine's evaluation (so it looks like play, not noise). Refused, and drawn again, if it
 * ends with either side in check, the game over, material unequal, or one side clearly
 * better. After 30 refusals (never seen in the first 400 days) the plain e3 start.
 */
export function challengePosition(n: number): { fen: string; side: 'w' | 'b'; line: string[] } {
  const random = seeded(Math.imul(n, 0x9e3779b1) ^ 0x5eed);
  for (let tries = 0; tries < 30; tries++) {
    const gap = random() < 0.5 ? 'e3' : 'e5';
    const plies = 6 + Math.floor(random() * 5);
    let pos = new Match({ gap }).start;
    const line: string[] = [];
    for (let i = 0; i < plies; i++) {
      const scored = generate(pos).map(a => {
        const v = evaluate(scratch.load(apply(pos, a)));
        return [pos.toMove === 'w' ? v : -v, a] as [number, Action];
      });
      const best = Math.max(...scored.map(s => s[0]));
      const near = scored.filter(s => s[0] >= best - 40);
      const pick = near[Math.floor(random() * near.length)][1];
      line.push(actionCode(pick));
      pos = apply(pos, pick);
    }
    if (!playable(pos)) continue;
    const r = chooseAction(pos, { level: BALANCE_LEVEL, now: () => 0, random: () => 0 });
    if (!r || Math.abs(r.score) > BALANCED) continue;
    return { fen: toFEN(pos), side: pos.toMove, line };
  }
  const start = new Match({ gap: 'e3' }).start;
  return { fen: toFEN(start), side: 'w', line: [] };
}

/** A fair place to start a game: not over, nobody in check, equal material */
export function playable(pos: Pos): boolean {
  return !status(pos).over && !inCheck(pos, pos.toMove) && !inCheck(pos, opponent(pos.toMove)) && material(pos) === 0;
}

// ---------- The computer ----------

/** What the computer plays in this game now (see CHALLENGE_LEVEL for the exact call the client makes) */
export function computerChoice(match: MatchT): { action: Action; score: number } | null {
  const history: number[] = [];
  let pos = match.start;
  history.push(positionHash(pos));
  for (const a of match.actions) { pos = apply(pos, a, match.rules); history.push(positionHash(pos)); }
  const r = chooseAction(match.position, { level: CHALLENGE_LEVEL, rules: match.rules, history, now: () => 0, random: () => 0 });
  return r ? { action: r.action, score: r.score } : null;
}

/**
 * Does the played action agree with the engine's choice? Exactly, except where the pawn's
 * owner chooses (rule 5.5): a computer's slide that promotes the PLAYER's pawn takes the
 * player's piece, so those letters are free.
 */
function sameChoice(pos: Pos, played: Action, chosen: Action, computer: string): boolean {
  if (actionCode(played) === actionCode(chosen)) return true;
  if (played.type !== 'slide' || chosen.type !== 'slide' || played.origin !== chosen.origin || played.gap !== chosen.gap || !played.promos) return false;
  const board = previewBeforePromotion(pos, played).squares;
  return pawnsToPromote(board).every((sq, i) => board[sq].c !== computer || played.promos[i] === chosen.promos[i]);
}

// ---------- Checking a finished game ----------

export interface CheckOptions {
  /** The day's position and the player's side */
  fen: string;
  side: 'w' | 'b';
  /** Each reply to check is chosen with this, and checking stops once `deadline()` is true */
  random: () => number;
  deadline: () => boolean;
}
export interface Checked { result: ChallengeResult; turns: number; plies: number; checked: number; replies: number; termination: string }

export class ChallengeRefused extends Error {}

const ENDINGS = new Set(['checkmate', 'stalemate', 'insufficient material', 'fivefold repetition', '75-move rule',
  'threefold repetition (claimed)', '50-move rule (claimed)', 'resignation']);
/** Long enough for any real game (the 75-move rule ends one far sooner unless pawns keep moving) */
export const MAX_CODE = 4000;

/** Replays and checks a finished daily challenge game. Throws ChallengeRefused with a reason. */
export function checkChallenge(code: string, options: CheckOptions): Checked {
  const refuse = (why: string): never => { throw new ChallengeRefused(why); };
  if (typeof code !== 'string' || !code.length || code.length > MAX_CODE) refuse('The game could not be read.');
  const { match, error } = decodeGame(code);
  if (!match || error) refuse('The game could not be read.');
  if (match.rules.id !== CANON.id) refuse('The game uses other rules.');
  if (match.startGap || toFEN(match.start) !== options.fen) refuse('The game does not start from today\'s position.');
  if (match.start.toMove !== options.side) refuse('The game is not played from your side.');
  const r = match.result;
  if (!r || !ENDINGS.has(r.reason)) refuse('The game is not finished.');
  const player = options.side, computer = opponent(player);
  const endedOn = match.position.toMove; // who was to move when it ended

  // Who ended it, where the moves alone don't say: the computer never claims a draw, and
  // resigns only as js/Bot.js does
  if (r.reason.endsWith('(claimed)') && endedOn !== player) refuse('The computer does not claim draws.');
  const computerResigned = r.reason === 'resignation' && r.winner === player;
  if (computerResigned && endedOn !== computer) refuse('The game\'s ending does not fit.');

  // The computer's turns (the ply index of each of its actions), and the player's slides that
  // promote a computer's pawn: there the computer takes a queen
  const turns: number[] = [];
  {
    const m = new Match({ position: match.start, rules: match.rules });
    for (let i = 0; i < match.actions.length; i++) {
      const a = match.actions[i];
      if (m.toMove === computer) turns.push(i);
      else if (a.type === 'slide' && a.promos) {
        const board = previewBeforePromotion(m.position, a).squares;
        pawnsToPromote(board).forEach((sq, k) => { if (board[sq].c === computer && a.promos[k] !== 'q') refuse('The computer always takes a queen.'); });
      }
      m.play(a);
    }
  }

  // Rebuilds the game up to ply `at` (a Match, so its history of positions is right)
  const upTo = (at: number): MatchT => {
    const m = new Match({ position: match.start, rules: match.rules });
    for (let i = 0; i < at; i++) m.play(match.actions[i]);
    return m;
  };
  const verify = (at: number): boolean => {
    const m = upTo(at);
    // Twice at most: a second run can't meet a stale entry the engine's table kept from long ago
    for (let attempt = 0; attempt < 2; attempt++) {
      const choice = computerChoice(m);
      if (choice && sameChoice(m.position, match.actions[at], choice.action, computer)) return true;
    }
    return false;
  };

  const order = turns.slice();
  for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(options.random() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
  let checked = 0;
  for (const at of order) {
    if (checked > 0 && options.deadline()) break;
    if (!verify(at)) refuse('The computer\'s moves in this game are not the ones it plays.');
    checked++;
  }

  // The computer resigned: its last three turns (this one included) must all have looked hopeless
  if (computerResigned) {
    const atTurns = [...turns, match.actions.length].slice(-3);
    if (atTurns.length < 3) refuse('The game\'s ending does not fit.');
    for (const at of atTurns) {
      const choice = computerChoice(upTo(at));
      if (!choice || choice.score > CHALLENGE_RESIGN_BELOW) refuse('The game\'s ending does not fit.');
    }
  }

  const result: ChallengeResult = r.winner === player ? 'win' : r.winner === computer ? 'loss' : 'draw';
  const plies = match.actions.length;
  const ownTurns = match.actions.filter((_: Action, i: number) => (i % 2 === 0) === (match.start.toMove === player)).length;
  return { result, turns: ownTurns, plies, checked, replies: turns.length, termination: r.reason };
}
