// GET /api/daily, the daily part of /api/me, and what is kept about a player.
import type { Ctx, Deps } from '../core/deps.js';
import type { DailyMeState, DailyNotStarted, DailyResponse, DailyStreaks } from '../../shared/daily.js';
import { challengeAttemptView, challengeView, readChallenge } from './challenge.js';
import { dayInfo, DAY_MS, epochDay, parseDay, startDay, today } from './day.js';
import { K } from './keys.js';
import { attemptView, readAttempt } from './puzzle.js';
import { placeOf, readStreak } from './results.js';
import { goalLine } from './judge.js';

/** Before the first day (or with an unreadable setting): when it starts */
export function notStarted(deps: Deps): DailyNotStarted {
  const start = startDay(deps);
  return { started: false, startsOn: start && start > today(deps) ? start : null };
}

export async function streaksOf(deps: Deps, userId: string): Promise<DailyStreaks> {
  const fields = await deps.redis.hGetAll(K.user(userId));
  const now = epochDay(today(deps));
  return { puzzle: readStreak(fields, 'p', now), challenge: readStreak(fields, 'c', now) };
}

/** GET /api/daily: today's puzzle and challenge (never an answer), and the caller's attempts and streaks */
export async function getDaily(deps: Deps, ctx: Ctx): Promise<DailyResponse | DailyNotStarted> {
  const day = today(deps);
  const info = await dayInfo(deps, day);
  if (!info) return notStarted(deps);
  const out: DailyResponse = {
    started: true, day, number: info.number, nextIn: parseDay(day)! + DAY_MS - deps.now(),
    puzzle: { number: info.number, title: info.puzzle.title, fen: info.puzzle.fen, goal: info.puzzle.goal, goalText: goalLine(info.puzzle) },
    challenge: challengeView(info),
    ...(info.postId ? { postId: info.postId } : {}),
  };
  if (ctx.userId) {
    const [p, c, streaks] = await Promise.all([readAttempt(deps, ctx.userId, day), readChallenge(deps, ctx.userId, day), streaksOf(deps, ctx.userId)]);
    out.puzzle.attempt = attemptView(info, p, p?.done ? await placeOf(deps, K.puzzleBoard(day), ctx.userId) : undefined);
    out.challenge.attempt = challengeAttemptView(c, c?.done ? await placeOf(deps, K.challengeBoard(day), ctx.userId) : undefined);
    out.streaks = streaks;
  }
  return out;
}

/** For /api/me (social's setMeParts({ dailyStateOf })): today's status and the streaks */
export async function dailyStateOf(deps: Deps, userId: string): Promise<DailyMeState> {
  const day = today(deps);
  const info = await dayInfo(deps, day);
  if (!info) return notStarted(deps);
  const [p, c, streaks] = await Promise.all([readAttempt(deps, userId, day), readChallenge(deps, userId, day), streaksOf(deps, userId)]);
  const pState = attemptView(info, p).state, cState = challengeAttemptView(c).state;
  return {
    started: true, day, number: info.number,
    puzzle: { done: !!p?.done, state: pState, ...(p ? { mistakes: p.m } : {}), ...(p?.done ? { rank: await placeOf(deps, K.puzzleBoard(day), userId) } : {}) },
    challenge: { done: !!c?.done, state: cState, ...(c?.result ? { result: c.result } : {}), ...(c?.done ? { rank: await placeOf(deps, K.challengeBoard(day), userId) } : {}) },
    streaks,
  };
}

/** For social's onForgetUser: removes everything the daily area keeps about a player */
export async function forgetDailyUser(deps: Deps, userId: string): Promise<void> {
  const fields = await deps.redis.hKeys(K.user(userId));
  for (const f of fields) {
    const m = /^([pc]):(\d{4}-\d{2}-\d{2})$/.exec(f);
    if (!m) continue;
    const day = m[2];
    if (m[1] === 'p') { await deps.redis.zRem(K.puzzleBoard(day), [userId]); await deps.redis.hDel(K.puzzleRows(day), [userId]); }
    else { await deps.redis.zRem(K.challengeBoard(day), [userId]); await deps.redis.hDel(K.challengeRows(day), [userId]); }
  }
  await deps.redis.del(K.user(userId));
}
