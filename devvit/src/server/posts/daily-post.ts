// The daily post, made by the cron at 00:00 UTC: one post a day with both the puzzle and the
// challenge. The cron may fire twice (or late, or be re-run by hand): a claim in daily:<day>
// makes sure only one post is made; a claim whose post never appeared (the request died
// mid-way) may be taken over after CLAIM_STALE_MS.
//
// Nothing else needs doing at midnight: streaks are worked out when read (a missed day shows
// as a broken streak without any job), day boards expire on their own (BOARD_DAYS), and each
// player's old attempts are dropped when they begin a new one.
import type { Ctx, Deps } from '../core/deps.js';
import { commit, retry } from '../core/http.js';
import type { DailyPostData } from '../../shared/posts.js';
import { dayInfo, today, type DayInfo } from '../daily/day.js';
import { goalLine } from '../daily/judge.js';
import { K } from '../daily/keys.js';
import { notStarted } from '../daily/state.js';
import { pinPrompt, recordPost, submit } from './common.js';

export const CLAIM_STALE_MS = 10 * 60_000;

export function dailyPostData(info: DayInfo): DailyPostData {
  return {
    kind: 'daily', day: info.day, n: info.number, title: info.puzzle.title, fen: info.puzzle.fen, goal: info.puzzle.goal,
    goalText: goalLine(info.puzzle), challenge: { fen: info.cfen, side: info.cside },
  };
}

export const dailyTitle = (info: DayInfo): string => `Daily #${info.number} (${info.day}): puzzle "${info.puzzle.title}" and the daily challenge`;

export type CronResult =
  | { posted: false; reason: 'not-started'; startsOn: string | null }
  | { posted: false; reason: 'already' | 'busy'; postId?: string }
  | { posted: true; postId: string; day: string };

/** /internal/cron/daily */
export async function runDailyCron(deps: Deps, ctx: Ctx): Promise<CronResult> {
  const day = today(deps);
  const info = await dayInfo(deps, day);
  if (!info) { const n = notStarted(deps); return { posted: false, reason: 'not-started', startsOn: n.startsOn }; }
  const key = K.day(day);

  // Claim the day's post (or find it made)
  const claimed = await retry(async (): Promise<{ ok: boolean; reason?: 'already' | 'busy'; postId?: string }> => {
    const tx = await deps.redis.watch(key);
    const [post, claim] = await deps.redis.hMGet(key, ['post', 'claim']);
    if (post) { await tx.unwatch(); return { ok: false, reason: 'already', postId: post }; }
    if (claim && deps.now() - Number(claim) < CLAIM_STALE_MS) { await tx.unwatch(); return { ok: false, reason: 'busy' }; }
    await tx.multi();
    await tx.hSet(key, { claim: String(deps.now()) });
    await commit(tx);
    return { ok: true };
  });
  if (!claimed.ok) return { posted: false, reason: claimed.reason!, ...(claimed.postId ? { postId: claimed.postId } : {}) };

  let made: { id: string; url: string };
  try {
    made = await submit(deps, ctx, { title: dailyTitle(info), postData: dailyPostData(info) });
  } catch (error) {
    await deps.redis.hDel(key, ['claim']); // let the next run try again
    throw error;
  }
  await recordPost(deps, made.id, { kind: 'daily', day, url: made.url });
  await deps.redis.hSet(key, { post: made.id });
  const thread = await pinPrompt(deps, made.id);
  if (thread) await deps.redis.hSet(key, { thread });
  return { posted: true, postId: made.id, day };
}
