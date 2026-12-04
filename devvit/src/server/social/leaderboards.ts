// The rating leaderboards. lb:<pool> holds established players only: past their provisional
// games, and with a rated game in the pool in the last 30 days. Filing a game adds or updates
// both players (ended.ts); refreshBoards() drops the inactive once a day.
import { ApiError, type Ctx, type Deps } from '../core/deps.js';
import { rateLimit } from '../core/http.js';
import type { Mode } from '../../shared/game.js';
import { PROVISIONAL_GAMES, type LeaderboardResponse, type LeaderboardRow } from '../../shared/social.js';
import { K, POOLS } from './keys.js';
import { ratingOf } from './ratings.js';

export const TOP = 50;
export const AROUND = 5;
export const ACTIVE_DAYS = 30;
const DAY = 86_400_000;

type BoardHandler = (deps: Deps, ctx: Ctx, query: Record<string, string>) => Promise<unknown>;
/** Boards other areas serve through GET /api/leaderboard (daily-puzzle, daily-challenge, puzzles...). The integrator fills this. */
export const extraBoards = new Map<string, BoardHandler>();
export function setExtraBoard(name: string, handler: BoardHandler): void { extraBoards.set(name, handler); }

/** Is a player with these numbers on the board? */
export function belongsOnBoard(ratedGames: number, lastRatedAt: number, now: number): boolean {
  return ratedGames >= PROVISIONAL_GAMES && now - lastRatedAt <= ACTIVE_DAYS * DAY;
}

/** Rows for ranks [from, to) (0-based, best first) */
async function rows(deps: Deps, pool: Mode, from: number, to: number): Promise<LeaderboardRow[]> {
  const key = K.board(pool);
  const count = await deps.redis.zCard(key);
  from = Math.max(0, from); to = Math.min(count, to);
  if (from >= to) return [];
  // Best first = highest score: read the matching ascending ranks and reverse them
  const list = (await deps.redis.zRange(key, count - to, count - from - 1)).reverse();
  return Promise.all(list.map(async (m, i) => {
    const [name] = await deps.redis.hMGet(K.user(m.member), ['name']);
    const games = Number(await deps.redis.hGet(K.stats(m.member), `${pool}.n`)) || 0;
    return { rank: from + i + 1, name: name || '[unknown]', rating: m.score, games };
  }));
}

/** GET /api/leaderboard?board=live|corr&around=1 (other boards go to extraBoards) */
export async function getLeaderboard(deps: Deps, ctx: Ctx, query: Record<string, string>): Promise<unknown> {
  const board = query.board || 'live';
  if (!POOLS.includes(board as Mode)) {
    const extra = extraBoards.get(board);
    if (!extra) throw new ApiError(400, 'bad-board', 'There is no such leaderboard.');
    return extra(deps, ctx, query);
  }
  if (ctx.userId) await rateLimit(deps, ctx.userId, 'board', 60, 60);
  const pool = board as Mode;
  const out: LeaderboardResponse = { board: pool, top: await rows(deps, pool, 0, TOP) };
  if (query.around === '1' && ctx.userId) {
    const key = K.board(pool);
    const rank = await deps.redis.zRank(key, ctx.userId);
    if (rank === undefined) {
      out.me = null;
      out.around = [];
      const r = await ratingOf(deps, ctx.userId, pool);
      out.why = r.provisional
        ? `Play ${PROVISIONAL_GAMES - r.games} more rated ${r.games === PROVISIONAL_GAMES - 1 ? 'game' : 'games'} to join the board.`
        : `Play a rated game to get back on the board (it shows players active in the last ${ACTIVE_DAYS} days).`;
    } else {
      const place = (await deps.redis.zCard(key)) - 1 - rank; // 0-based, best first
      out.around = await rows(deps, pool, place - AROUND, place + AROUND + 1);
      out.me = out.around.find(row => row.rank === place + 1) ?? null;
    }
  }
  return out;
}

/** Daily clean-up: drops players with no rated game in the last 30 days. Bounded: at most `max` per pool per run. */
export async function refreshBoards(deps: Deps, max = 500): Promise<number> {
  const cutoff = deps.now() - ACTIVE_DAYS * DAY;
  let removed = 0;
  for (const pool of POOLS) {
    const stale = await deps.redis.zRange(K.boardActive(pool), '-inf', `(${cutoff}`, { by: 'score', limit: { offset: 0, count: max } });
    if (!stale.length) continue;
    const ids = stale.map(m => m.member);
    await deps.redis.zRem(K.board(pool), ids);
    await deps.redis.zRem(K.boardActive(pool), ids);
    removed += ids.length;
  }
  return removed;
}
