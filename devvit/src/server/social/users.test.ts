import { beforeEach, describe, expect, it } from 'vitest';
import { makeDeps, userCtx, type TestDeps } from '../testing/fakes.js';
import { ApiError } from '../core/deps.js';
import {
  findUserByName, getMe, getProgress, mergeProgress, playerRef, saveProgress, saveSettings, setMeParts, touchUser, validateSettings,
} from './users.js';
import { K } from './keys.js';
import { setRating } from './test-helpers.js';

const rejects = async (p: Promise<unknown>, code: string) => {
  const error = await p.then(() => undefined, e => e);
  expect(error).toBeInstanceOf(ApiError);
  expect(error.code).toBe(code);
};

describe('users', () => {
  let deps: TestDeps;
  beforeEach(() => { deps = makeDeps(); setMeParts({ activeGamesOf: undefined, challengesOf: undefined, queueStateOf: undefined, dailyStateOf: undefined }); });

  it('touchUser creates then refreshes the profile, name index and users set', async () => {
    const first = await touchUser(deps, userCtx('Alice'));
    expect(first).toEqual({ id: 't2_alice', name: 'Alice', firstSeen: deps.now(), lastSeen: deps.now() });
    deps.advance(5000);
    const again = await touchUser(deps, userCtx('Alice'));
    expect(again.firstSeen).toBe(first.firstSeen);
    expect(again.lastSeen).toBe(first.lastSeen + 5000);
    expect(await deps.redis.hGet(K.names, 'alice')).toBe('t2_alice');
    expect(await deps.redis.zScore(K.users, 't2_alice')).toBe(again.lastSeen);
    expect(await deps.redis.zScore(K.checked, 't2_alice')).toBe(again.lastSeen);
  });

  it('touchUser refuses logged-out callers', async () => {
    await rejects(touchUser(deps, {}), 'login');
  });

  it('findUserByName: known players first (no Reddit call), then Reddit, storing nothing', async () => {
    await touchUser(deps, userCtx('Alice'));
    deps.reddit.getUserByUsername = async () => { throw new Error('should not be called'); };
    expect(await findUserByName(deps, 'u/ALICE')).toEqual({ id: 't2_alice', name: 'Alice' });
    const fresh = makeDeps();
    fresh.addUser('Bob');
    expect(await findUserByName(fresh, '/u/bob')).toEqual({ id: 't2_bob', name: 'Bob' });
    expect(await findUserByName(fresh, 'nobody')).toBeUndefined();
    expect(await findUserByName(fresh, 'no spaces allowed')).toBeUndefined();
    expect(fresh.redis.dump()).toEqual({});
    delete fresh.reddit.getUserByUsername;
    expect(await findUserByName(fresh, 'bob')).toBeUndefined();
  });

  it('playerRef gives name and rating in the pool', async () => {
    await touchUser(deps, userCtx('Alice'));
    await setRating(deps, 't2_alice', 'corr', 1333, 12);
    expect(await playerRef(deps, 't2_alice', 'corr')).toEqual({ id: 't2_alice', name: 'Alice', rating: 1333, provisional: false });
    expect(await playerRef(deps, 't2_alice', 'live')).toEqual({ id: 't2_alice', name: 'Alice', rating: 1200, provisional: true });
    deps.addUser('Carol');
    expect((await playerRef(deps, 't2_carol', 'live')).name).toBe('Carol');
    expect((await playerRef(deps, 't2_ghost', 'live')).name).toBe('[unknown]');
  });
});

describe('settings', () => {
  let deps: TestDeps;
  beforeEach(() => { deps = makeDeps(); });

  it('accepts whitelisted keys and values only', () => {
    expect(validateSettings({ layout: 'midnight', sound: false })).toEqual({ layout: 'midnight', sound: false });
    for (const bad of [{ layout: 'neon' }, { sound: 'yes' }, { hacker: true }, null, [], 'x']) {
      expect(() => validateSettings(bad)).toThrow(ApiError);
    }
  });

  it('merges changes into what is stored', async () => {
    const ctx = userCtx('alice');
    await saveSettings(deps, ctx, { settings: { layout: 'wood', sound: false } });
    const { settings } = await saveSettings(deps, ctx, { settings: { sound: true } });
    expect(settings).toEqual({ layout: 'wood', sound: true });
    await rejects(saveSettings(deps, ctx, { settings: { layout: 'neon' } }), 'bad-settings');
    await rejects(saveSettings(deps, {}, { settings: {} }), 'login');
  });

  it('is rate limited', async () => {
    const ctx = userCtx('alice');
    for (let i = 0; i < 30; i++) await saveSettings(deps, ctx, { settings: { sound: i % 2 === 0 } });
    await rejects(saveSettings(deps, ctx, { settings: { sound: true } }), 'slow-down');
    deps.advance(61_000);
    await saveSettings(deps, ctx, { settings: { sound: true } });
  });
});

describe('progress', () => {
  let deps: TestDeps;
  beforeEach(() => { deps = makeDeps(); });

  it('merges by key, into nested objects, null removes', () => {
    const base = { puzzles: { solved: { a: 1, b: 1 }, daily: { '2026-12-01': true } }, coachSeen: '1', botLevel: 'casual' };
    expect(mergeProgress(base, { puzzles: { solved: { c: 1 } }, botLevel: null, slid: '1' })).toEqual({
      puzzles: { solved: { a: 1, b: 1, c: 1 }, daily: { '2026-12-01': true } }, coachSeen: '1', slid: '1',
    });
  });

  it('two devices adding different puzzles both keep theirs', async () => {
    const ctx = userCtx('alice');
    await saveProgress(deps, ctx, { puzzles: { solved: { p1: 1 } } });
    await saveProgress(deps, ctx, { progress: { puzzles: { solved: { p2: 1 } }, coachSeen: '1' } });
    expect(await getProgress(deps, 't2_alice')).toEqual({ puzzles: { solved: { p1: 1, p2: 1 } }, coachSeen: '1' });
  });

  it('rejects bad shapes and anything over 32 KB', async () => {
    const ctx = userCtx('alice');
    await rejects(saveProgress(deps, ctx, { n: Infinity } as any), 'bad-progress');
    let deep: any = { x: 1 };
    for (let i = 0; i < 10; i++) deep = { d: deep };
    await rejects(saveProgress(deps, ctx, deep), 'bad-progress');
    await rejects(saveProgress(deps, ctx, { big: 'x'.repeat(33 * 1024) }), 'too-big');
    // Under the limit each time, over it together
    await saveProgress(deps, ctx, { a: 'x'.repeat(20 * 1024) });
    await rejects(saveProgress(deps, ctx, { b: 'x'.repeat(20 * 1024) }), 'too-big');
    expect(Object.keys(await getProgress(deps, 't2_alice'))).toEqual(['a']);
  });
});

describe('/api/me', () => {
  let deps: TestDeps;
  beforeEach(() => { deps = makeDeps(); setMeParts({ activeGamesOf: undefined, challengesOf: undefined, queueStateOf: undefined, dailyStateOf: undefined }); });

  it('logged out: only the config', async () => {
    const me = await getMe(deps, {});
    expect(me.user).toBeNull();
    expect(Object.keys(me)).toEqual(['user', 'config']);
    expect(me.config.offerComputerAfterSeconds).toBe(20);
  });

  it('logged in: everything, with missing parts as null and failing parts as null', async () => {
    setMeParts({
      activeGamesOf: async (_d, id) => [{ id: 'g1', of: id }],
      dailyStateOf: async () => { throw new Error('daily is down'); },
    });
    await saveSettings(deps, userCtx('alice'), { settings: { layout: 'studio' } });
    const me = await getMe(deps, userCtx('alice'));
    expect(me.user?.name).toBe('alice');
    expect(me.ratings).toEqual({ live: { rating: 1200, provisional: true, games: 0 }, corr: { rating: 1200, provisional: true, games: 0 } });
    expect(me.stats?.all.games).toBe(0);
    expect(me.settings).toEqual({ layout: 'studio' });
    expect(me.progress).toEqual({});
    expect(me.achievements?.unlocked).toBe(0);
    expect(me.activeGames).toEqual([{ id: 'g1', of: 't2_alice' }]);
    expect(me.challenges).toBeNull();
    expect(me.queue).toBeNull();
    expect(me.daily).toBeNull();
    expect(deps.logs.some(l => l[0] === 'me part failed')).toBe(true);
  });
});
