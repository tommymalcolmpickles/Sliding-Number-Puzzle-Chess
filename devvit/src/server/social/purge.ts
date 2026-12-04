// Forgetting a player: on request (POST /api/me/forget) and for accounts deleted on Reddit
// (the purge job; Reddit's rules want their data gone within 30 days, and there is no
// trigger for account deletion, so we look).
//
// Finished games stay (they are the other player's games too), but the game area must show
// the forgotten player as "[deleted]" and drop their id: it owns g:<id>, so it does that in an
// onForgetUser handler, given the list of the player's finished games. The match and daily
// areas remove their own keys the same way.
import type { Ctx, Deps } from '../core/deps.js';
import { needUser } from '../core/deps.js';
import { rateLimit } from '../core/http.js';
import { K, POOLS, RATE_LIMITS } from './keys.js';

export interface ForgetInfo {
  /** The player's Reddit name, if we knew it */
  name?: string;
  /** Ids of every finished game the player was in (their history), oldest first */
  gameIds: string[];
}
type ForgetHandler = (deps: Deps, userId: string, info: ForgetInfo) => Promise<void>;
const handlers: ForgetHandler[] = [];

/** Other areas register here to remove what they store about a player. Handlers must be idempotent. */
export function onForgetUser(handler: ForgetHandler): void { handlers.push(handler); }
/** For tests */
export function clearForgetHandlers(): void { handlers.length = 0; }

const PAGE = 1000;

/** Every game id in a player's history (read in pages: one zRange is best kept small) */
async function allGames(deps: Deps, userId: string): Promise<string[]> {
  const key = K.history(userId), ids: string[] = [];
  for (let start = 0; ; start += PAGE) {
    const page = await deps.redis.zRange(key, start, start + PAGE - 1);
    ids.push(...page.map(m => m.member));
    if (page.length < PAGE) return ids;
  }
}

/**
 * Removes everything stored about a player. The other areas' handlers run first (they need
 * the game list, which goes with our keys); one failing is logged and the rest still run, and
 * since every step is idempotent, running forgetUser again finishes the job.
 */
export async function forgetUser(deps: Deps, userId: string): Promise<void> {
  if (!userId) return;
  const name = await deps.redis.hGet(K.user(userId), 'name');
  const info: ForgetInfo = { ...(name ? { name } : {}), gameIds: await allGames(deps, userId) };
  for (const handler of handlers) {
    try { await handler(deps, userId, info); } catch (error) { deps.log('forget handler failed', userId, error); }
  }
  if (name && await deps.redis.hGet(K.names, name.toLowerCase()) === userId) await deps.redis.hDel(K.names, [name.toLowerCase()]);
  await deps.redis.del(
    K.user(userId), K.history(userId), K.stats(userId), K.achievements(userId), K.fairPlay(userId),
    ...RATE_LIMITS.map(limit => `rl:${limit}:${userId}`),
  );
  for (const key of [K.users, K.checked, K.flagged, ...POOLS.flatMap(pool => [K.rating(pool), K.board(pool), K.boardActive(pool)])]) {
    await deps.redis.zRem(key, [userId]);
  }
}

/** POST /api/me/forget */
export async function forgetMe(deps: Deps, ctx: Ctx): Promise<{ ok: true }> {
  needUser(ctx);
  await rateLimit(deps, ctx.userId, 'forget', 3, 3600);
  await forgetUser(deps, ctx.userId);
  // The rate-limit counter went with everything else; that's fine, there is nothing left to delete
  return { ok: true };
}

/** At most this many Reddit lookups per run */
export const LOOKUPS_PER_RUN = 40;
/** An account we have seen or checked within this long isn't looked up again yet */
export const RECHECK_AFTER_DAYS = 7;
const DAY = 86_400_000;

export interface PurgeResult { checked: number; removed: number; failed: number; due: number }

/**
 * One run of the purge: looks up the players we have gone longest without seeing or checking,
 * and forgets those whose Reddit account is gone. A visit counts as a check (touchUser), so
 * only dormant players cost lookups. Every account is rechecked within 30 days as long as the
 * dormant ones number fewer than LOOKUPS_PER_RUN x runs per (30 - RECHECK_AFTER_DAYS) days;
 * `due` in purge:state shows the backlog after each run, so an operator can see if the job
 * needs to run more often.
 */
export async function purgeDeleted(deps: Deps, max = LOOKUPS_PER_RUN): Promise<PurgeResult> {
  const result: PurgeResult = { checked: 0, removed: 0, failed: 0, due: 0 };
  const lookup = deps.reddit.getUserById?.bind(deps.reddit);
  if (!lookup) { deps.log('purge: no getUserById, nothing done'); return result; }
  const now = deps.now(), dueBefore = now - RECHECK_AFTER_DAYS * DAY;
  const due = await deps.redis.zRange(K.checked, '-inf', `(${dueBefore}`, { by: 'score', limit: { offset: 0, count: max } });
  for (const { member: userId } of due) {
    let user: { id: string; username: string } | undefined;
    try {
      user = await lookup(userId);
    } catch (error) {
      // Reddit is unhappy, not the account gone: try again next run
      deps.log('purge: lookup failed', userId, error);
      result.failed++;
      continue;
    }
    result.checked++;
    if (user && user.id === userId) await deps.redis.zAdd(K.checked, { member: userId, score: now });
    else { await forgetUser(deps, userId); result.removed++; }
  }
  // Still waiting after this run (counted up to 1000: zRange by score is capped there)
  result.due = (await deps.redis.zRange(K.checked, '-inf', `(${dueBefore}`, { by: 'score', limit: { offset: 0, count: 1000 } })).length;
  const state = await deps.redis.hMGet(K.purgeState, ['checkedTotal', 'removedTotal']);
  await deps.redis.hSet(K.purgeState, {
    lastRun: String(now), lastChecked: String(result.checked), lastRemoved: String(result.removed),
    lastFailed: String(result.failed), due: String(result.due),
    checkedTotal: String((Number(state[0]) || 0) + result.checked), removedTotal: String((Number(state[1]) || 0) + result.removed),
  });
  return result;
}
