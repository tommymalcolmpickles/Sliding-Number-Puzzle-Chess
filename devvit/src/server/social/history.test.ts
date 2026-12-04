import { beforeEach, describe, expect, it } from 'vitest';
import { makeDeps, userCtx, type TestDeps } from '../testing/fakes.js';
import type { GameSnapshot, GameSummary } from '../../shared/game.js';
import { fileFinishedGame } from './ended.js';
import { getProfile, listGames, readStats, setGameReader, statsAfterGame } from './history.js';
import { touchUser } from './users.js';
import { snapshotOf, summary } from './test-helpers.js';

describe('stats', () => {
  it('counts results, colours, time controls and win streaks', () => {
    let fields: Record<string, string> = {};
    const play = (side: 'w' | 'b', score: number, mode: 'live' | 'corr' = 'live', tc = '5+5') => { fields = { ...fields, ...statsAfterGame(fields, { mode, tc }, side, score) }; };
    play('w', 1); play('b', 1); play('w', 1, 'corr', 'd3'); play('b', 0.5); play('w', 1); play('b', 0);
    const s = readStats(fields);
    expect(s.live).toMatchObject({ games: 5, wins: 3, losses: 1, draws: 1, streak: 0, bestStreak: 2, white: { games: 2, wins: 2 }, black: { games: 3, wins: 1 } });
    expect(s.corr).toMatchObject({ games: 1, wins: 1, streak: 1, bestStreak: 1 });
    expect(s.all).toEqual({ games: 6, wins: 4, losses: 1, draws: 1, streak: 0, bestStreak: 3 });
    expect(s.controls).toEqual({ '5+5': 5, d3: 1 });
  });
});

describe('history and profiles', () => {
  let deps: TestDeps;
  const store = new Map<string, GameSnapshot>();
  beforeEach(() => {
    deps = makeDeps();
    store.clear();
    setGameReader(async (_deps, id) => store.get(id));
  });

  async function finish(s: GameSummary) {
    store.set(s.id, snapshotOf(s));
    await fileFinishedGame(deps, s);
  }

  it('pages through a player\'s games newest first', async () => {
    await touchUser(deps, userCtx('alice'));
    for (let i = 0; i < 7; i++) await finish(summary('alice', 'bob', { id: `g${i}`, endedAt: deps.now() + i * 1000, rated: i % 2 === 0 }));
    const page1 = await listGames(deps, userCtx('alice'), { limit: '3' });
    expect(page1.games.map(g => g.id)).toEqual(['g6', 'g5', 'g4']);
    expect(page1.next).toBe('g4');
    expect(page1.games[0].ratingChange).toBeDefined();   // rated: read from rc:<id>
    expect(page1.games[1].ratingChange).toBeUndefined(); // unrated
    const page2 = await listGames(deps, {}, { user: 'Alice', limit: '3', before: page1.next });
    expect(page2.games.map(g => g.id)).toEqual(['g3', 'g2', 'g1']);
    const page3 = await listGames(deps, {}, { user: 'alice', limit: '3', before: page2.next });
    expect(page3).toEqual({ games: [expect.objectContaining({ id: 'g0' })] });
    // bob never opened the app (no profile), but his history exists for his own requests
    expect((await listGames(deps, userCtx('bob'), {})).games).toHaveLength(7);
  });

  it('caps the page at 50, checks its input, and needs a user', async () => {
    await touchUser(deps, userCtx('alice'));
    for (let i = 0; i < 55; i++) await finish(summary('alice', `p${i}`, { id: `g${i}`, endedAt: deps.now() + i, rated: false }));
    expect((await listGames(deps, userCtx('alice'), { limit: '500' })).games).toHaveLength(50);
    await expect(listGames(deps, userCtx('alice'), { limit: 'lots' })).rejects.toMatchObject({ code: 'bad-input' });
    await expect(listGames(deps, userCtx('alice'), { before: 'DROP TABLE' })).rejects.toMatchObject({ code: 'bad-input' });
    await expect(listGames(deps, {}, {})).rejects.toMatchObject({ code: 'login' });
    await expect(listGames(deps, {}, { user: 'nobody' })).rejects.toMatchObject({ code: 'no-user' });
  });

  it('skips games the game area no longer has', async () => {
    await fileFinishedGame(deps, summary('alice', 'bob', { id: 'gone' }));
    expect((await listGames(deps, userCtx('alice'), {})).games).toEqual([]);
  });

  it('builds a profile', async () => {
    await touchUser(deps, userCtx('Alice'));
    await finish(summary('Alice', 'bob', { id: 'x1' }));
    const p = await getProfile(deps, {}, 'alice');
    expect(p.profile).toEqual({ name: 'Alice', firstSeen: deps.now() });
    expect(p.ratings.live).toEqual({ rating: 1220, provisional: true, games: 1 });
    expect(p.stats.live.wins).toBe(1);
    expect(p.achievements.map(a => a.id)).toContain('first-win');
    expect(p.recentGames.map(g => g.id)).toEqual(['x1']);
    await expect(getProfile(deps, {}, 'bob')).rejects.toMatchObject({ status: 404 });
  });
});
