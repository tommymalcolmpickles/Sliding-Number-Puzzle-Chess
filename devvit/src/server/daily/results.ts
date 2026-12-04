// Scores, streaks and the day boards.
//
// Each board is a sorted set userId -> score, higher is better, so one number orders it:
//   puzzle     solved first, then fewer mistakes, then fewer hints, then faster
//   challenge  win, then draw, then loss; then fewer of your own turns for a win or a draw
//              (a quicker result), but MORE for a loss (you held out longer); then faster
// Beside each board, a hash holds what a row shows (name, mistakes, ...), so reading a board
// needs no other area. Both expire BOARD_DAYS after the day's last result.
import { ApiError, type Ctx, type Deps, type TxLike } from '../core/deps.js';
import { rateLimit } from '../core/http.js';
import type { ChallengeResult, DailyBoardResponse, DailyBoardRow, Streak } from '../../shared/daily.js';
import { addDays, dayInfo, epochDay, parseDay, today } from './day.js';
import { hooks } from './hooks.js';
import { BOARD_DAYS, K } from './keys.js';

const MAX_MS = 1e10 - 1; // ~115 days: longer is the same as that

/** Higher is better. Integers well inside 2^53. */
export function puzzleScore(solved: boolean, mistakes: number, hints: number, ms: number): number {
  return (solved ? 1e13 : 0) - Math.min(mistakes, 99) * 1e11 - Math.min(hints, 9) * 1e10 - Math.min(Math.max(0, Math.round(ms)), MAX_MS);
}

const OUTCOME: Record<ChallengeResult, number> = { win: 2, draw: 1, loss: 0 };
/** Higher is better. */
export function challengeScore(result: ChallengeResult, turns: number, seconds: number): number {
  const t = Math.min(Math.max(0, turns), 999);
  const byTurns = result === 'loss' ? t : 999 - t;
  return OUTCOME[result] * 1e10 + byTurns * 1e6 + (1e6 - 1 - Math.min(Math.max(0, Math.round(seconds)), 1e6 - 1));
}

// ---------- Streaks ----------
// Kept in daily:u:<userId> as <p|c>s (current), <p|c>l (the last day counted, as an epoch
// day), <p|c>b (best). A streak counts calendar days; it is worked out when read, so a missed
// day breaks it without any job running: shown as 0 once the last day counted is before
// yesterday.

export type StreakKind = 'p' | 'c';

export function readStreak(fields: Record<string, string>, kind: StreakKind, todayEpoch: number): Streak {
  const current = Number(fields[kind + 's']) || 0, last = Number(fields[kind + 'l']) || 0, best = Number(fields[kind + 'b']) || 0;
  return { current: last >= todayEpoch - 1 ? current : 0, best };
}

/** The streak's fields after counting `dayEpoch` */
export function advanceStreak(fields: Record<string, string>, kind: StreakKind, dayEpoch: number): Record<string, string> {
  const current = Number(fields[kind + 's']) || 0, last = Number(fields[kind + 'l']) || 0, best = Number(fields[kind + 'b']) || 0;
  if (last >= dayEpoch) return {}; // already counted (or an older day's attempt finished late)
  const next = last === dayEpoch - 1 ? current + 1 : 1;
  return { [kind + 's']: String(next), [kind + 'l']: String(dayEpoch), [kind + 'b']: String(Math.max(best, next)) };
}

export const STREAK_AWARDS: [number, string][] = [[3, 'daily-streak-3'], [7, 'daily-streak-7'], [30, 'daily-streak-30']];

/** After a commit: the achievements a streak (or a first result) earns. Never throws. */
export async function awardAfter(deps: Deps, userId: string, streak: number, extra?: string): Promise<void> {
  const ids = STREAK_AWARDS.filter(([n]) => streak >= n).map(([, id]) => id);
  if (extra) ids.push(extra);
  for (const id of ids) {
    try { await hooks.award(deps, userId, id); } catch (error) { deps.log('daily award failed', userId, id, error); }
  }
}

// ---------- Boards ----------

/** Queues a result on a day board (inside a transaction, after multi()) */
export async function queueBoard(tx: TxLike, board: string, rows: string, userId: string, score: number, row: Omit<DailyBoardRow, 'rank'>): Promise<void> {
  await tx.zAdd(board, { member: userId, score });
  await tx.hSet(rows, { [userId]: JSON.stringify(row) });
  await tx.expire(board, BOARD_DAYS * 86_400);
  await tx.expire(rows, BOARD_DAYS * 86_400);
}

/** 1-based place on a board (best first), or undefined */
export async function placeOf(deps: Deps, board: string, userId: string): Promise<number | undefined> {
  const rank = await deps.redis.zRank(board, userId);
  if (rank === undefined || rank === null) return undefined;
  return (await deps.redis.zCard(board)) - rank;
}

const TOP = 50, AROUND = 5;

async function boardRows(deps: Deps, board: string, rowsKey: string, from: number, to: number): Promise<DailyBoardRow[]> {
  const count = await deps.redis.zCard(board);
  from = Math.max(0, from); to = Math.min(count, to);
  if (from >= to) return [];
  // By rank, reversed: index 0 is the best (Devvit refuses reverse by score)
  const list = await deps.redis.zRange(board, from, to - 1, { by: 'rank', reverse: true });
  const details = list.length ? await deps.redis.hMGet(rowsKey, list.map(m => m.member)) : [];
  return list.map((m, i) => {
    let row: Partial<DailyBoardRow> = {};
    try { row = JSON.parse(details[i] || '{}'); } catch { /* a damaged row shows as unknown */ }
    return { ...row, name: row.name || '[unknown]', rank: from + i + 1 } as DailyBoardRow;
  });
}

function boardHandler(kind: 'daily-puzzle' | 'daily-challenge') {
  return async (deps: Deps, ctx: Ctx, query: Record<string, string>): Promise<DailyBoardResponse> => {
    if (ctx.userId) await rateLimit(deps, ctx.userId, 'board', 60, 60);
    const day = query.day || today(deps);
    if (parseDay(day) === undefined) throw new ApiError(400, 'bad-day', 'That is not a day.');
    const info = await dayInfo(deps, day);
    if (!info) throw new ApiError(404, 'no-daily', 'There is no daily for that day.');
    const board = kind === 'daily-puzzle' ? K.puzzleBoard(day) : K.challengeBoard(day);
    const rowsKey = kind === 'daily-puzzle' ? K.puzzleRows(day) : K.challengeRows(day);
    const out: DailyBoardResponse = { board: kind, day, players: await deps.redis.zCard(board), top: await boardRows(deps, board, rowsKey, 0, TOP) };
    if (query.around === '1' && ctx.userId) {
      const place = await placeOf(deps, board, ctx.userId);
      if (place === undefined) { out.me = null; out.around = []; } else {
        out.around = await boardRows(deps, board, rowsKey, place - 1 - AROUND, place + AROUND);
        out.me = out.around.find(r => r.rank === place) ?? null;
      }
    }
    return out;
  };
}

/** For GET /api/leaderboard: the social area's route hands these boards over (setExtraBoard) */
export const boards = {
  'daily-puzzle': boardHandler('daily-puzzle'),
  'daily-challenge': boardHandler('daily-challenge'),
};

export const todayEpoch = (deps: Deps): number => epochDay(today(deps));

/** Drops a player's per-day attempts older than the boards (called when a new attempt begins) */
export async function tidyUser(deps: Deps, userId: string): Promise<void> {
  const oldest = addDays(today(deps), -BOARD_DAYS);
  const old = (await deps.redis.hKeys(K.user(userId))).filter(f => /^[pc]:\d{4}-\d{2}-\d{2}$/.test(f) && f.slice(2) < oldest);
  if (old.length) await deps.redis.hDel(K.user(userId), old);
}
