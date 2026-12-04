// The daily challenge: one fixed position a day, the same for everyone, played out against
// the computer (CHALLENGE_LEVEL, run in the player's browser), checked by the server when
// it is finished (challenge-rules.ts).
//
// One scored attempt per player and day, begun by /start on that day. While playing, the
// client may /save the game after each action: the finished game must continue the saved
// one, so a game can't be quietly restarted after a bad start, and a reload can resume it
// (localStorage doesn't survive app updates). After the scored attempt, /start gives an
// unscored replay. Logged-out visitors play it unscored from GET /api/daily.
import { ApiError, needUser, type Ctx, type Deps } from '../core/deps.js';
import { commit, rateLimit, retry } from '../core/http.js';
import { CHALLENGE_LEVEL, type ChallengeAttemptView, type ChallengeFinishResponse, type ChallengeResult, type ChallengeStartResponse } from '../../shared/daily.js';
import { ChallengeRefused, checkChallenge, MAX_CODE } from './challenge-rules.js';
import { dayInfo, epochDay, parseDay, today, type DayInfo } from './day.js';
import { K } from './keys.js';
import { advanceStreak, awardAfter, challengeScore, placeOf, queueBoard, tidyUser } from './results.js';
import { decodeGame, toFEN, CANON, actionCode } from './rules.js';

/** One player's scored attempt at one day's challenge: JSON in daily:u:<userId> c:<day> */
export interface ChallengeAttempt {
  s: number;              // started (ms)
  t: number;              // last saved or finished (ms)
  saved: string;          // the game code as last saved ('' before any)
  done?: boolean;
  result?: ChallengeResult;
  turns?: number;
  checked?: number;
  replies?: number;
}

/** How long a finish may spend re-running the computer (the request limit is 30 s) */
export const CHECK_BUDGET_MS = 15_000;

const field = (day: string) => `c:${day}`;

export function challengeAttemptView(a: ChallengeAttempt | undefined, rank?: number): ChallengeAttemptView {
  if (!a) return { state: 'new' };
  if (a.done) return { state: 'finished', result: a.result, turns: a.turns, ...(rank ? { rank } : {}) };
  return { state: 'playing', ...(a.saved ? { saved: a.saved } : {}) };
}

export async function readChallenge(deps: Deps, userId: string, day: string): Promise<ChallengeAttempt | undefined> {
  const raw = await deps.redis.hGet(K.user(userId), field(day));
  if (!raw) return undefined;
  try { return JSON.parse(raw) as ChallengeAttempt; } catch { return undefined; }
}

async function needInfo(deps: Deps, input: { day?: unknown }): Promise<DayInfo> {
  const day = input.day;
  if (typeof day !== 'string' || parseDay(day) === undefined) throw new ApiError(400, 'bad-day', 'That is not a day.');
  const info = await dayInfo(deps, day);
  if (!info) throw new ApiError(404, 'no-daily', 'There is no daily challenge for that day.');
  return info;
}

export const challengeView = (info: DayInfo) => ({ number: info.number, fen: info.cfen, side: info.cside, level: CHALLENGE_LEVEL });

/** POST /api/daily/challenge/start { day } */
export async function startChallenge(deps: Deps, ctx: Ctx, input: { day?: unknown }): Promise<ChallengeStartResponse> {
  const info = await needInfo(deps, input);
  const view = challengeView(info);
  if (!ctx.userId) return { ...view, scored: false };
  needUser(ctx);
  await rateLimit(deps, ctx.userId, 'daily-c', 60, 60);
  const key = K.user(ctx.userId);
  return retry(async () => {
    const tx = await deps.redis.watch(key);
    const existing = await readChallenge(deps, ctx.userId!, info.day);
    if (existing) {
      await tx.unwatch();
      const rank = existing.done ? await placeOf(deps, K.challengeBoard(info.day), ctx.userId!) : undefined;
      return { ...view, scored: !existing.done, attempt: challengeAttemptView(existing, rank) };
    }
    if (info.day !== today(deps)) { await tx.unwatch(); return { ...view, scored: false, attempt: challengeAttemptView(undefined) }; }
    const attempt: ChallengeAttempt = { s: deps.now(), t: deps.now(), saved: '' };
    await tx.multi();
    await tx.hSet(key, { [field(info.day)]: JSON.stringify(attempt) });
    await commit(tx);
    await tidyUser(deps, ctx.userId!);
    return { ...view, scored: true, attempt: challengeAttemptView(attempt) };
  });
}

/** A game code that is a legal game from the day's position (finished or not), else 400 */
function readGame(info: DayInfo, code: unknown): string {
  if (typeof code !== 'string' || !code.length || code.length > MAX_CODE) throw new ApiError(400, 'bad-game', 'The game could not be read.');
  const { match, error } = decodeGame(code);
  if (!match || error || match.rules.id !== CANON.id || match.startGap || toFEN(match.start) !== info.cfen) {
    throw new ApiError(400, 'bad-game', 'The game could not be read.');
  }
  return code;
}

/** The new game must continue the saved one: the same actions first (compared action by action) */
function continues(saved: string, code: string): boolean {
  if (!saved) return true;
  const a = decodeGame(saved).match, b = decodeGame(code).match;
  if (!a || !b || b.actions.length < a.actions.length) return false;
  return a.actions.every((x: unknown, i: number) => actionCode(x) === actionCode(b.actions[i]));
}

async function changeOpen(deps: Deps, userId: string, day: string, change: (a: ChallengeAttempt) => ChallengeAttempt): Promise<ChallengeAttempt> {
  const key = K.user(userId);
  return retry(async () => {
    const tx = await deps.redis.watch(key);
    const a = await readChallenge(deps, userId, day);
    if (!a || a.done) { await tx.unwatch(); throw new ApiError(409, a ? 'done' : 'no-attempt', a ? 'You have already played today\'s challenge. Replays are practice.' : 'Start the challenge first.'); }
    let next: ChallengeAttempt;
    try { next = change(a); } catch (error) { await tx.unwatch(); throw error; }
    await tx.multi();
    await tx.hSet(key, { [field(day)]: JSON.stringify(next) });
    await commit(tx);
    return next;
  });
}

/** POST /api/daily/challenge/save { day, code }: the game so far */
export async function saveChallenge(deps: Deps, ctx: Ctx, input: { day?: unknown; code?: unknown }): Promise<{ ok: true }> {
  needUser(ctx);
  const info = await needInfo(deps, input);
  await rateLimit(deps, ctx.userId, 'daily-c-save', 300, 600);
  const code = readGame(info, input.code);
  await changeOpen(deps, ctx.userId, info.day, a => {
    if (!continues(a.saved, code)) throw new ApiError(409, 'not-continued', 'That game doesn\'t continue the one you were playing.');
    return { ...a, saved: code, t: deps.now() };
  });
  return { ok: true };
}

/** POST /api/daily/challenge/finish { day, code }: the finished game, checked and scored */
export async function finishChallenge(deps: Deps, ctx: Ctx, input: { day?: unknown; code?: unknown }): Promise<ChallengeFinishResponse> {
  needUser(ctx);
  const info = await needInfo(deps, input);
  await rateLimit(deps, ctx.userId, 'daily-c-finish', 10, 86_400);
  const code = readGame(info, input.code);
  const before = await readChallenge(deps, ctx.userId, info.day);
  if (!before) throw new ApiError(409, 'no-attempt', 'Start the challenge first.');
  if (before.done) throw new ApiError(409, 'done', 'You have already played today\'s challenge. Replays are practice.');
  if (!continues(before.saved, code)) throw new ApiError(409, 'not-continued', 'That game doesn\'t continue the one you were playing.');

  // The slow part, outside any transaction
  const began = deps.now();
  let checked;
  try {
    checked = checkChallenge(code, { fen: info.cfen, side: info.cside, random: deps.random, deadline: () => deps.now() - began > CHECK_BUDGET_MS });
  } catch (error) {
    if (error instanceof ChallengeRefused) throw new ApiError(400, 'refused', error.message);
    throw error;
  }

  const key = K.user(ctx.userId), day = info.day;
  let streak = 0;
  await retry(async () => {
    const tx = await deps.redis.watch(key);
    const fields = await deps.redis.hGetAll(key);
    let a: ChallengeAttempt | undefined;
    try { a = fields[field(day)] ? JSON.parse(fields[field(day)]) : undefined; } catch { a = undefined; }
    if (!a || a.done || a.saved !== before.saved) { await tx.unwatch(); throw new ApiError(409, 'stale', 'This challenge changed meanwhile. Try again.'); }
    const next: ChallengeAttempt = { ...a, saved: code, t: deps.now(), done: true, result: checked.result, turns: checked.turns, checked: checked.checked, replies: checked.replies };
    const streakFields = advanceStreak(fields, 'c', epochDay(day));
    streak = Number(streakFields.cs ?? fields.cs) || 0;
    await tx.multi();
    await tx.hSet(key, { [field(day)]: JSON.stringify(next), ...streakFields });
    await queueBoard(tx, K.challengeBoard(day), K.challengeRows(day), ctx.userId!, challengeScore(checked.result, checked.turns, (next.t - next.s) / 1000),
      { name: ctx.username!, result: checked.result, turns: checked.turns });
    await commit(tx);
    return next;
  });
  await awardAfter(deps, ctx.userId, streak, checked.result === 'win' ? 'daily-challenge' : undefined);
  const rank = await placeOf(deps, K.challengeBoard(day), ctx.userId);
  return { result: checked.result, turns: checked.turns, scored: true, ...(rank ? { rank } : {}), checked: checked.checked, replies: checked.replies };
}
