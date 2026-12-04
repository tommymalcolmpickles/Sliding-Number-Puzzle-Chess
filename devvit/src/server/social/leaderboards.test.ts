import { beforeEach, describe, expect, it } from 'vitest';
import { makeDeps, userCtx, type TestDeps } from '../testing/fakes.js';
import type { LeaderboardResponse } from '../../shared/social.js';
import { getLeaderboard, setExtraBoard, extraBoards } from './leaderboards.js';
import { touchUser } from './users.js';
import { K } from './keys.js';
import { setRating } from './test-helpers.js';

/** n established players, p1 best (rating 2000 + 10 n) down to pn */
async function seed(deps: TestDeps, n: number) {
  for (let i = 1; i <= n; i++) {
    const id = `t2_p${i}`, rating = 2000 + 10 * (n - i);
    await touchUser(deps, userCtx(`p${i}`));
    await setRating(deps, id, 'live', rating, 10 + i);
    await deps.redis.zAdd(K.board('live'), { member: id, score: rating });
  }
}

const board = (deps: TestDeps, ctx: object, query: Record<string, string>) => getLeaderboard(deps, ctx, query) as Promise<LeaderboardResponse>;

describe('leaderboards', () => {
  let deps: TestDeps;
  beforeEach(() => { deps = makeDeps(); extraBoards.clear(); });

  it('lists the top 50, best first, with names and rated games', async () => {
    await seed(deps, 60);
    const r = await board(deps, {}, { board: 'live' });
    expect(r.top).toHaveLength(50);
    expect(r.top[0]).toEqual({ rank: 1, name: 'p1', rating: 2590, games: 11 });
    expect(r.top[49]).toEqual({ rank: 50, name: 'p50', rating: 2100, games: 60 });
    expect(r.me).toBeUndefined();
    expect((await board(deps, {}, { board: 'corr' })).top).toEqual([]);
  });

  it('around=1: the caller and five either side, clipped at both ends', async () => {
    await seed(deps, 20);
    const mid = await board(deps, userCtx('p10'), { board: 'live', around: '1' });
    expect(mid.me).toMatchObject({ rank: 10, name: 'p10' });
    expect(mid.around!.map(r => r.rank)).toEqual([5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
    const first = await board(deps, userCtx('p1'), { board: 'live', around: '1' });
    expect(first.me!.rank).toBe(1);
    expect(first.around!.map(r => r.rank)).toEqual([1, 2, 3, 4, 5, 6]);
    const last = await board(deps, userCtx('p20'), { board: 'live', around: '1' });
    expect(last.me!.rank).toBe(20);
    expect(last.around!.map(r => r.rank)).toEqual([15, 16, 17, 18, 19, 20]);
  });

  it('around=1 for someone not on the board says why', async () => {
    await seed(deps, 3);
    await setRating(deps, 't2_newbie', 'live', 1250, 7);
    const r = await board(deps, userCtx('newbie'), { board: 'live', around: '1' });
    expect(r.me).toBeNull();
    expect(r.why).toBe('Play 3 more rated games to join the board.');
    await setRating(deps, 't2_newbie', 'live', 1250, 9);
    expect((await board(deps, userCtx('newbie'), { board: 'live', around: '1' })).why).toBe('Play 1 more rated game to join the board.');
    await setRating(deps, 't2_newbie', 'live', 1250, 40);
    expect((await board(deps, userCtx('newbie'), { board: 'live', around: '1' })).why).toMatch(/last 30 days/);
  });

  it('hands other boards to the area that owns them, and refuses unknown ones', async () => {
    setExtraBoard('daily-puzzle', async (_deps, ctx, query) => ({ board: 'daily-puzzle', day: query.day, who: ctx.userId }));
    expect(await getLeaderboard(deps, userCtx('a'), { board: 'daily-puzzle', day: '2026-12-03' })).toEqual({ board: 'daily-puzzle', day: '2026-12-03', who: 't2_a' });
    await expect(getLeaderboard(deps, {}, { board: 'nope' })).rejects.toMatchObject({ status: 400, code: 'bad-board' });
  });
});
