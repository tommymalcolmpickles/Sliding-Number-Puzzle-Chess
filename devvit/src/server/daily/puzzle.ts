// The daily puzzle, checked by the server: the client sends one action at a time and never
// sees the answer tree.
//
// Scored attempt (logged in): one per player and day, begun by the first start, step or hint
// on that day; it may be finished after midnight. It counts mistakes and hints as the
// browser game does, and the time from its first request to the solve (server clock). After
// three mistakes the solution may be shown, which ends the attempt unsolved. Once it is over,
// replaying is practice.
//
// Practice (anyone, logged out too): POST /check with the player's own actions since the last
// position on the line was left; the server replays them and answers the last. Nothing is
// stored or counted. Its hints are free; its solution only for days gone by, or once your own
// attempt at that day is over (so it can't be used to look today's answer up first).
import { ApiError, needUser, type Ctx, type Deps } from '../core/deps.js';
import { commit, rateLimit, retry } from '../core/http.js';
import type { HintResponse, PuzzleAttemptView, SolutionResponse, StepResponse } from '../../shared/daily.js';
import { dayInfo, epochDay, parseDay, today, type DayInfo } from './day.js';
import { emptyPath, hint as hintFor, judge, solution as solutionFor, type PathState } from './judge.js';
import { K } from './keys.js';
import { advanceStreak, awardAfter, placeOf, puzzleScore, queueBoard, tidyUser } from './results.js';

/** One player's scored attempt at one day's puzzle, stored as JSON in daily:u:<userId> p:<day> */
export interface PuzzleAttempt {
  s: number;                 // first request (ms)
  t: number;                 // last request (ms)
  line: string[];
  off: PathState['off'];
  m: number;                 // mistakes
  h: number;                 // hints
  done?: 'solved' | 'gave-up';
  ms?: number;               // solve time
  /** The last step and its answer, so a repeated request gets the same answer */
  last?: { step: number; action: string; res: StepResponse };
}

export const SOLUTION_AFTER = 3;
const MAX_ACTIONS = 24;

const field = (day: string) => `p:${day}`;

export function attemptView(info: DayInfo, a: PuzzleAttempt | undefined, rank?: number): PuzzleAttemptView {
  if (!a) return { state: 'new', line: [], off: [], step: 0, mistakes: 0, hints: 0 };
  const off = a.off ? a.off.path : [];
  return {
    state: a.done === 'solved' ? 'solved' : a.done === 'gave-up' ? 'gave-up' : 'playing',
    line: a.line, off, step: a.line.length + off.length, mistakes: a.m, hints: a.h,
    ...(a.done === 'solved' ? { ms: a.ms } : {}),
    ...(rank ? { rank } : {}),
    ...(a.done ? { note: info.puzzle.note } : {}),
  };
}

export async function readAttempt(deps: Deps, userId: string, day: string): Promise<PuzzleAttempt | undefined> {
  const raw = await deps.redis.hGet(K.user(userId), field(day));
  if (!raw) return undefined;
  try { return JSON.parse(raw) as PuzzleAttempt; } catch { return undefined; }
}

function needDay(input: { day?: unknown }): string {
  const day = input.day;
  if (typeof day !== 'string' || parseDay(day) === undefined) throw new ApiError(400, 'bad-day', 'That is not a day.');
  return day;
}

async function needInfo(deps: Deps, day: string): Promise<DayInfo> {
  const info = await dayInfo(deps, day);
  if (!info) throw new ApiError(404, 'no-daily', 'There is no daily puzzle for that day.');
  return info;
}

/**
 * Runs a change to the caller's scored attempt under watch/multi/exec. `change` gets the
 * attempt (a new one if `begin` and none exists) and returns the new attempt and the reply,
 * or null to change nothing. A solve or give-up also files the result and the streak.
 */
async function changeAttempt<T>(
  deps: Deps, ctx: Ctx & { userId: string; username: string }, info: DayInfo, begin: boolean,
  change: (a: PuzzleAttempt) => { attempt: PuzzleAttempt; reply: T } | null,
): Promise<{ attempt: PuzzleAttempt; reply: T | null; finished: boolean; streak: number }> {
  const key = K.user(ctx.userId), day = info.day;
  return retry(async () => {
    const tx = await deps.redis.watch(key);
    const fields = await deps.redis.hGetAll(key);
    let current: PuzzleAttempt | undefined;
    let fresh = false;
    try { current = fields[field(day)] ? JSON.parse(fields[field(day)]) : undefined; } catch { current = undefined; }
    if (!current) {
      // A new scored attempt only on the day itself
      if (!begin || day !== today(deps)) { await tx.unwatch(); throw new ApiError(409, 'no-attempt', 'This puzzle can only be practised now.'); }
      current = { s: deps.now(), t: deps.now(), line: [], off: null, m: 0, h: 0 };
      fresh = true;
    }
    if (current.done) { await tx.unwatch(); throw new ApiError(409, 'done', 'You have already played this puzzle today. Replays are practice.'); }
    let out: { attempt: PuzzleAttempt; reply: T } | null;
    try { out = change(current); } catch (error) { await tx.unwatch(); throw error; }
    const attempt = out ? out.attempt : current;
    attempt.t = deps.now();
    const finished = !!attempt.done;
    let streak = 0;
    const writes: Record<string, string> = { [field(day)]: JSON.stringify(attempt) };
    if (attempt.done === 'solved') {
      const next = advanceStreak(fields, 'p', epochDay(day));
      Object.assign(writes, next);
      streak = Number(next.ps ?? fields.ps) || 0;
    }
    await tx.multi();
    await tx.hSet(key, writes);
    if (finished) {
      const solved = attempt.done === 'solved';
      const ms = solved ? attempt.ms! : attempt.t - attempt.s;
      await queueBoard(tx, K.puzzleBoard(day), K.puzzleRows(day), ctx.userId, puzzleScore(solved, attempt.m, attempt.h, ms),
        { name: ctx.username, solved, mistakes: attempt.m, hints: attempt.h, ...(solved ? { seconds: Math.round(ms / 1000) } : {}) });
    }
    await commit(tx);
    if (fresh) await tidyUser(deps, ctx.userId);
    return { attempt, reply: out ? out.reply : null, finished, streak };
  });
}

/** POST /api/daily/puzzle/start { day }: begins the scored attempt (its clock), or returns it */
export async function startPuzzle(deps: Deps, ctx: Ctx, input: { day?: unknown }): Promise<{ attempt: PuzzleAttemptView; scored: boolean }> {
  needUser(ctx);
  const day = needDay(input);
  const info = await needInfo(deps, day);
  await rateLimit(deps, ctx.userId, 'daily-p', 120, 60);
  const existing = await readAttempt(deps, ctx.userId, day);
  if (existing?.done) return { attempt: attemptView(info, existing, await placeOf(deps, K.puzzleBoard(day), ctx.userId)), scored: false };
  if (existing) return { attempt: attemptView(info, existing), scored: true };
  if (day !== today(deps)) return { attempt: attemptView(info, undefined), scored: false };
  const { attempt } = await changeAttempt(deps, ctx, info, true, a => ({ attempt: a, reply: null }));
  return { attempt: attemptView(info, attempt), scored: true };
}

function validAction(action: unknown): string {
  if (typeof action !== 'string' || action.length < 4 || action.length > 9) throw new ApiError(400, 'illegal', 'That action is not legal here.');
  return action;
}

/** POST /api/daily/puzzle/step { day, step, action }: one action in the scored attempt */
export async function stepPuzzle(deps: Deps, ctx: Ctx, input: { day?: unknown; step?: unknown; action?: unknown }): Promise<StepResponse> {
  needUser(ctx);
  const day = needDay(input);
  const action = validAction(input.action);
  const step = input.step;
  if (typeof step !== 'number' || !Number.isInteger(step) || step < 0 || step > 64) throw new ApiError(400, 'bad-step', 'That step is out of order.');
  const info = await needInfo(deps, day);
  await rateLimit(deps, ctx.userId, 'daily-p', 120, 60);
  // The solving step sent again (its answer was lost): the same answer
  const before = await readAttempt(deps, ctx.userId, day);
  if (before?.done && before.last && before.last.step === step && before.last.action === action) {
    const rank = await placeOf(deps, K.puzzleBoard(day), ctx.userId);
    return { ...before.last.res, attempt: attemptView(info, before, rank), ...(before.last.res.result === 'solved' ? { note: info.puzzle.note } : {}) };
  }
  const { attempt, reply, finished, streak } = await changeAttempt<StepResponse>(deps, ctx, info, true, a => {
    // The same request again (a retry after a lost reply): the same answer, nothing counted twice
    if (a.last && a.last.step === step && a.last.action === action) return { attempt: a, reply: a.last.res };
    const at = a.line.length + (a.off ? a.off.path.length : 0);
    if (step !== at) throw new ApiError(409, 'stale', 'The puzzle had moved on. It has been put back as it stands.');
    const { path, judgement } = judge(info.puzzle, { line: a.line, off: a.off }, action);
    const next: PuzzleAttempt = { ...a, line: path.line, off: path.off, m: a.m + (judgement.mistake ? 1 : 0) };
    if (judgement.result === 'solved') { next.done = 'solved'; next.ms = deps.now() - a.s; }
    const res: StepResponse = { ...judgement };
    next.last = { step, action, res };
    return { attempt: next, reply: res };
  });
  const rank = finished ? await placeOf(deps, K.puzzleBoard(day), ctx.userId) : undefined;
  if (finished && attempt.done === 'solved') await awardAfter(deps, ctx.userId, streak, 'daily-puzzle');
  const res = reply!;
  return { ...res, attempt: attemptView(info, attempt, rank), ...(res.result === 'solved' ? { note: info.puzzle.note } : {}) };
}

/** Replays a practice path: the player's own actions since leaving the line, each must keep the attempt going */
function practicePath(info: DayInfo, actions: unknown): { path: PathState; last?: string } {
  if (!Array.isArray(actions) || actions.length > MAX_ACTIONS) throw new ApiError(400, 'bad-actions', 'That list of actions can\'t be read.');
  let path = emptyPath();
  const list = actions.map(validAction);
  const last = list.pop();
  for (const code of list) {
    const { path: next, judgement } = judge(info.puzzle, path, code);
    if (judgement.result !== 'right' && judgement.result !== 'continue') throw new ApiError(400, 'bad-actions', 'Those actions don\'t follow the puzzle.');
    path = next;
  }
  return { path, last };
}

/** Practice for anyone (no account needed): who is calling is rate-limited, logged-out visitors together */
async function practiceLimit(deps: Deps, ctx: Ctx): Promise<void> {
  await rateLimit(deps, ctx.userId ?? 'anon', 'daily-check', ctx.userId ? 120 : 1200, 60);
}

/** POST /api/daily/puzzle/check { day, actions }: answers the last action; stores and counts nothing */
export async function checkPuzzle(deps: Deps, ctx: Ctx, input: { day?: unknown; actions?: unknown }): Promise<StepResponse> {
  const day = needDay(input);
  const info = await needInfo(deps, day);
  await practiceLimit(deps, ctx);
  const { path, last } = practicePath(info, input.actions);
  if (!last) throw new ApiError(400, 'bad-actions', 'That list of actions can\'t be read.');
  const { judgement } = judge(info.puzzle, path, last);
  return { ...judgement, ...(judgement.result === 'solved' ? { note: info.puzzle.note } : {}) };
}

/**
 * POST /api/daily/puzzle/hint. Scored ({ day }): the next of the two hints, counted.
 * Practice ({ day, actions, level }): hint `level` (1 or 2) at the end of `actions`.
 */
export async function hintPuzzle(deps: Deps, ctx: Ctx, input: { day?: unknown; actions?: unknown; level?: unknown }): Promise<HintResponse> {
  const day = needDay(input);
  const info = await needInfo(deps, day);
  if (input.actions !== undefined) {
    await practiceLimit(deps, ctx);
    const level = input.level === 2 ? 2 : 1;
    const { path, last } = practicePath(info, input.actions);
    let at = path;
    if (last) {
      const { path: next, judgement } = judge(info.puzzle, path, last);
      if (judgement.result !== 'right') throw new ApiError(409, 'off-line', 'Go back to the puzzle\'s line for a hint.');
      at = next;
    }
    return { ...hintFor(info.puzzle, at, level), hints: level };
  }
  needUser(ctx);
  await rateLimit(deps, ctx.userId, 'daily-p', 120, 60);
  const { reply } = await changeAttempt<HintResponse>(deps, ctx, info, true, a => {
    if (a.h >= 2) throw new ApiError(409, 'no-hints', 'There are no more hints.');
    const h = hintFor(info.puzzle, { line: a.line, off: a.off }, (a.h + 1) as 1 | 2);
    return { attempt: { ...a, h: a.h + 1 }, reply: { ...h, hints: a.h + 1 } };
  });
  return reply!;
}

/**
 * POST /api/daily/puzzle/solution. Scored ({ day }): after three mistakes, the rest of the line;
 * this ends the attempt unsolved. Practice ({ day, actions }): for days gone by, or once your
 * own attempt at the day is over.
 */
export async function solutionPuzzle(deps: Deps, ctx: Ctx, input: { day?: unknown; actions?: unknown }): Promise<SolutionResponse> {
  const day = needDay(input);
  const info = await needInfo(deps, day);
  if (input.actions !== undefined) {
    await practiceLimit(deps, ctx);
    const mine = ctx.userId ? await readAttempt(deps, ctx.userId, day) : undefined;
    if (day >= today(deps) && !mine?.done) throw new ApiError(403, 'not-yet', 'Today\'s solution is shown after your own try.');
    const { path, last } = practicePath(info, input.actions);
    let at = path;
    if (last) {
      const { path: next, judgement } = judge(info.puzzle, path, last);
      if (judgement.result !== 'right') throw new ApiError(400, 'bad-actions', 'Those actions don\'t follow the puzzle.');
      at = next;
    }
    return { actions: solutionFor(info.puzzle, { line: at.line, off: null }) };
  }
  needUser(ctx);
  await rateLimit(deps, ctx.userId, 'daily-p', 120, 60);
  const { reply, attempt } = await changeAttempt<string[]>(deps, ctx, info, false, a => {
    if (a.m < SOLUTION_AFTER) throw new ApiError(409, 'too-soon', 'The solution can be shown after three misses.');
    return { attempt: { ...a, off: null, done: 'gave-up' }, reply: solutionFor(info.puzzle, { line: a.line, off: null }) };
  });
  return { actions: reply!, attempt: attemptView(info, attempt, await placeOf(deps, K.puzzleBoard(day), ctx.userId)) };
}
