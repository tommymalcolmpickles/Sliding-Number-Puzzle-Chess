import { beforeEach, describe, expect, it } from 'vitest';
import { makeDeps, type TestDeps } from '../testing/fakes.js';
import { clearHandlers, emitGameEnded } from '../core/events.js';
import { expected, kFactor, rateGame, ratingChangeOf, ratingOf } from './ratings.js';
import { fileFinishedGame } from './ended.js';
import { listen } from './index.js';
import { refreshBoards } from './leaderboards.js';
import { K } from './keys.js';
import { setRating, summary } from './test-helpers.js';

const DAY = 86_400_000;

describe('Elo maths', () => {
  it('uses K 40 while provisional, 24 when established, 16 from 2000', () => {
    expect(kFactor(1200, 0)).toBe(40);
    expect(kFactor(2400, 9)).toBe(40);
    expect(kFactor(1999, 10)).toBe(24);
    expect(kFactor(2000, 10)).toBe(16);
  });

  it('matches hand-worked numbers', () => {
    // Equal ratings: expected 0.5, so a win is K/2
    expect(rateGame({ rating: 1200, games: 0 }, { rating: 1200, games: 0 }, 1)).toEqual({
      w: { before: 1200, after: 1220, change: 20 }, b: { before: 1200, after: 1180, change: -20 },
    });
    // 1500 vs 1300, both established: E(1500) = 1 / (1 + 10^(-0.5)) = 0.759747
    expect(expected(1500, 1300)).toBeCloseTo(0.759747, 5);
    // favourite wins: 24 * 0.240253 = 5.77 -> +6 / -6
    const win = rateGame({ rating: 1500, games: 30 }, { rating: 1300, games: 30 }, 1);
    expect([win.w.change, win.b.change]).toEqual([6, -6]);
    // draw: 24 * (0.5 - 0.759747) = -6.23 -> -6 / +6
    const draw = rateGame({ rating: 1500, games: 30 }, { rating: 1300, games: 30 }, 0.5);
    expect([draw.w.change, draw.b.change]).toEqual([-6, 6]);
    // underdog wins: 24 * 0.759747 = 18.23 -> +18 / -18
    const upset = rateGame({ rating: 1500, games: 30 }, { rating: 1300, games: 30 }, 0);
    expect([upset.w.change, upset.b.change]).toEqual([-18, 18]);
  });

  it('gives each player their own K (provisional vs established is not zero-sum)', () => {
    const r = rateGame({ rating: 1200, games: 3 }, { rating: 1200, games: 50 }, 1);
    expect([r.w.change, r.b.change]).toEqual([20, -12]);
    const top = rateGame({ rating: 2100, games: 50 }, { rating: 2100, games: 50 }, 1);
    expect([top.w.change, top.b.change]).toEqual([8, -8]);
  });

  it('never goes below the floor of 100', () => {
    const r = rateGame({ rating: 110, games: 0 }, { rating: 110, games: 0 }, 1);
    expect(r.b).toEqual({ before: 110, after: 100, change: -10 });
    expect(rateGame({ rating: 100, games: 0 }, { rating: 100, games: 0 }, 1).b.after).toBe(100);
  });
});

describe('rating finished games', () => {
  let deps: TestDeps;
  beforeEach(() => { deps = makeDeps(); clearHandlers(); listen(); });

  it('rates a rated game once, even when the end is announced twice', async () => {
    const game = summary('alice', 'bob');
    await emitGameEnded(deps, game);
    await emitGameEnded(deps, game);
    expect(await ratingOf(deps, 't2_alice', 'live')).toEqual({ rating: 1220, provisional: true, games: 1 });
    expect(await ratingOf(deps, 't2_bob', 'live')).toEqual({ rating: 1180, provisional: true, games: 1 });
    expect(await ratingChangeOf(deps, game.id)).toEqual({ w: 20, b: -20 });
    expect(await deps.redis.zScore(K.rating('live'), 't2_alice')).toBe(1220);
    const stats = await deps.redis.hGetAll(K.stats('t2_alice'));
    expect(stats['live.games']).toBe('1');
    expect(await deps.redis.zCard(K.history('t2_alice'))).toBe(1);
  });

  it('rates a game exactly once when both announcements race', async () => {
    const game = summary('alice', 'bob');
    await Promise.all([fileFinishedGame(deps, game), fileFinishedGame(deps, game), fileFinishedGame(deps, game)]);
    expect((await ratingOf(deps, 't2_alice', 'live')).games).toBe(1);
    expect((await deps.redis.hGetAll(K.stats('t2_bob')))['all.games']).toBe('1');
  });

  it('applies two of one player\'s games ending at the same moment one after the other', async () => {
    await Promise.all([
      fileFinishedGame(deps, summary('alice', 'bob', { mode: 'corr', tc: 'd3' })),
      fileFinishedGame(deps, summary('alice', 'carol', { mode: 'corr', tc: 'd3' })),
    ]);
    const alice = await ratingOf(deps, 't2_alice', 'corr');
    expect(alice.games).toBe(2);
    // +20 then, against 1200 from 1220: 40 * (1 - E(1220, 1200)) = 40 * 0.471 = 18.85 -> +19
    expect(alice.rating).toBe(1239);
    expect(await ratingOf(deps, 't2_alice', 'live')).toEqual({ rating: 1200, provisional: true, games: 0 });
  });

  it('counts but does not rate unrated games', async () => {
    const game = summary('alice', 'bob', { rated: false });
    await emitGameEnded(deps, game);
    expect(await ratingOf(deps, 't2_alice', 'live')).toEqual({ rating: 1200, provisional: true, games: 0 });
    expect(await ratingChangeOf(deps, game.id)).toBeUndefined();
    expect(await deps.redis.get(K.ratingChange(game.id))).toBe('-');
    expect(await deps.redis.zCard(K.rating('live'))).toBe(0);
    expect((await deps.redis.hGetAll(K.stats('t2_alice')))['live.wins']).toBe('1');
  });

  it('ignores aborted and unfinished games entirely', async () => {
    await emitGameEnded(deps, summary('alice', 'bob', { result: '*', termination: 'aborted' }));
    await emitGameEnded(deps, summary('alice', 'bob', { result: '1-0', termination: 'aborted' }));
    await emitGameEnded(deps, summary('alice', 'bob', { result: '*', termination: 'resign' }));
    expect(deps.redis.dump()).toEqual({});
  });

  it('ignores a game against oneself or with a missing player', async () => {
    await fileFinishedGame(deps, summary('alice', 'alice'));
    await fileFinishedGame(deps, { ...summary('alice', 'bob'), black: undefined as any });
    expect(deps.redis.dump()).toEqual({});
  });

  it('scores draws', async () => {
    await setRating(deps, 't2_alice', 'live', 1500, 30);
    await setRating(deps, 't2_bob', 'live', 1300, 30);
    const game = summary('alice', 'bob', { result: '1/2-1/2', termination: 'agreed' });
    await fileFinishedGame(deps, game);
    expect(await ratingChangeOf(deps, game.id)).toEqual({ w: -6, b: 6 });
    expect((await deps.redis.hGetAll(K.stats('t2_bob')))['live.draws']).toBe('1');
  });

  it('switches from K 40 to K 24 after the tenth rated game', async () => {
    await setRating(deps, 't2_alice', 'live', 1200, 9);
    await setRating(deps, 't2_bob', 'live', 1200, 9);
    await fileFinishedGame(deps, summary('alice', 'bob'));      // game 10: still K 40
    expect(await ratingOf(deps, 't2_alice', 'live')).toEqual({ rating: 1220, provisional: false, games: 10 });
    const second = summary('bob', 'alice');                      // game 11: K 24 for both
    await fileFinishedGame(deps, second);
    // bob 1180 beats alice 1220: 24 * (1 - E(1180, 1220)) = 24 * 0.557 = 13.4 -> 13
    expect(await ratingChangeOf(deps, second.id)).toEqual({ w: 13, b: -13 });
  });

  it('puts only established, active players on the leaderboard', async () => {
    await setRating(deps, 't2_alice', 'live', 1300, 9);
    await setRating(deps, 't2_bob', 'live', 1200, 3);
    await fileFinishedGame(deps, summary('alice', 'bob'));
    expect(await deps.redis.zScore(K.board('live'), 't2_alice')).toBeDefined();
    expect(await deps.redis.zScore(K.board('live'), 't2_bob')).toBeUndefined();
    expect(await deps.redis.zScore(K.rating('live'), 't2_bob')).toBeDefined();
    expect(await deps.redis.zCard(K.board('corr'))).toBe(0);

    deps.advance(29 * DAY);
    expect(await refreshBoards(deps)).toBe(0);
    deps.advance(2 * DAY);
    expect(await refreshBoards(deps)).toBe(1);
    expect(await deps.redis.zCard(K.board('live'))).toBe(0);
    // still rated, and back on the board after the next rated game
    expect(await deps.redis.zScore(K.rating('live'), 't2_alice')).toBeDefined();
    await fileFinishedGame(deps, summary('alice', 'bob', { endedAt: deps.now() }));
    expect(await deps.redis.zScore(K.board('live'), 't2_alice')).toBeDefined();
  });

  it('refreshBoards does bounded work per run', async () => {
    for (let i = 0; i < 5; i++) {
      await deps.redis.zAdd(K.board('live'), { member: `u${i}`, score: 1500 });
      await deps.redis.zAdd(K.boardActive('live'), { member: `u${i}`, score: deps.now() - 40 * DAY });
    }
    expect(await refreshBoards(deps, 3)).toBe(3);
    expect(await refreshBoards(deps, 3)).toBe(2);
    expect(await deps.redis.zCard(K.board('live'))).toBe(0);
  });
});
