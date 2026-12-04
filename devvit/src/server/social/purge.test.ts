import { beforeEach, describe, expect, it } from 'vitest';
import { makeDeps, userCtx, type TestDeps } from '../testing/fakes.js';
import { clearHandlers, emitGameEnded } from '../core/events.js';
import { listen } from './index.js';
import { clearForgetHandlers, forgetMe, forgetUser, onForgetUser, purgeDeleted, type ForgetInfo } from './purge.js';
import { saveProgress, saveSettings, touchUser } from './users.js';
import { award } from './achievements.js';
import { K } from './keys.js';
import { setRating, summary } from './test-helpers.js';

const DAY = 86_400_000;

/** Every key or member/field anywhere in Redis that mentions this id or name */
function traces(deps: TestDeps, ...needles: string[]): string[] {
  const found: string[] = [];
  for (const [key, value] of Object.entries(deps.redis.dump())) {
    const text = key + ' ' + JSON.stringify(value);
    if (needles.some(n => text.toLowerCase().includes(n.toLowerCase()))) found.push(key);
  }
  return found;
}

async function busyPlayer(deps: TestDeps, name: string, opponent: string) {
  await touchUser(deps, userCtx(name));
  await touchUser(deps, userCtx(opponent));
  await saveSettings(deps, userCtx(name), { settings: { sound: false } });
  await saveProgress(deps, userCtx(name), { puzzles: { solved: { a: 1 } } });
  await setRating(deps, `t2_${name}`, 'live', 1500, 30);
  for (let i = 0; i < 3; i++) await emitGameEnded(deps, summary(name, opponent, { id: `g${i}`, moveTimes: [0, 0, 2000, 3000, 2500, 1000] }));
  await emitGameEnded(deps, summary(opponent, name, { id: 'gc', mode: 'corr', tc: 'd1', rated: true }));
  await award(deps, `t2_${name}`, 'daily-streak-3');
}

describe('forgetting a player', () => {
  let deps: TestDeps;
  beforeEach(() => { deps = makeDeps(); clearHandlers(); listen(); clearForgetHandlers(); });

  it('leaves nothing behind but the finished games, and keeps the opponent\'s data', async () => {
    await busyPlayer(deps, 'alice', 'bob');
    expect(traces(deps, 't2_alice').length).toBeGreaterThan(8);
    const seen: ForgetInfo[] = [];
    onForgetUser(async (_deps, userId, info) => { expect(userId).toBe('t2_alice'); seen.push(info); });
    await forgetMe(deps, userCtx('alice'));
    expect(traces(deps, 't2_alice', 'alice')).toEqual([]);
    expect(seen).toEqual([{ name: 'alice', gameIds: ['g0', 'g1', 'g2', 'gc'] }]);
    // bob still has his ratings, stats and history of those games
    expect(await deps.redis.zCard(K.history('t2_bob'))).toBe(4);
    expect(await deps.redis.zScore(K.rating('live'), 't2_bob')).toBeDefined();
    expect(await deps.redis.hGet(K.names, 'bob')).toBe('t2_bob');
    // the rating changes are game data and stay
    expect(await deps.redis.get(K.ratingChange('g0'))).toBeDefined();
  });

  it('a failing hook doesn\'t stop the rest, and forgetting twice is harmless', async () => {
    await busyPlayer(deps, 'alice', 'bob');
    let later = 0;
    onForgetUser(async () => { throw new Error('boom'); });
    onForgetUser(async () => { later++; });
    await forgetUser(deps, 't2_alice');
    await forgetUser(deps, 't2_alice');
    expect(later).toBe(2);
    expect(traces(deps, 't2_alice')).toEqual([]);
    expect(deps.logs.some(l => l[0] === 'forget handler failed')).toBe(true);
  });

  it('needs a logged-in caller', async () => {
    await expect(forgetMe(deps, {})).rejects.toMatchObject({ code: 'login' });
  });
});

describe('the purge job', () => {
  let deps: TestDeps;
  beforeEach(() => { deps = makeDeps(); clearHandlers(); listen(); clearForgetHandlers(); });

  it('forgets accounts Reddit no longer has, and keeps the rest', async () => {
    for (const name of ['alice', 'bob', 'carol']) deps.addUser(name);
    await busyPlayer(deps, 'alice', 'bob');
    await touchUser(deps, userCtx('carol'));
    deps.removeUser('alice');
    // Seen today: nobody is due yet
    expect(await purgeDeleted(deps)).toMatchObject({ checked: 0, removed: 0 });
    deps.advance(8 * DAY);
    expect(await purgeDeleted(deps)).toEqual({ checked: 3, removed: 1, failed: 0, due: 0 });
    expect(traces(deps, 't2_alice')).toEqual([]);
    expect(await deps.redis.hGet(K.names, 'bob')).toBe('t2_bob');
    expect(await deps.redis.zScore(K.checked, 'bob')).toBeUndefined();
    expect(await deps.redis.zScore(K.checked, 't2_bob')).toBe(deps.now());
    expect(await deps.redis.hGet(K.purgeState, 'removedTotal')).toBe('1');
    // Checked just now: not looked up again for a week
    expect((await purgeDeleted(deps)).checked).toBe(0);
  });

  it('looks up at most 40 per run, oldest first, and reaches everyone within 30 days', async () => {
    for (let i = 0; i < 100; i++) {
      deps.addUser(`u${i}`);
      await touchUser(deps, userCtx(`u${i}`));
      deps.advance(1000);
    }
    let lookups = 0;
    const real = deps.reddit.getUserById!;
    deps.reddit.getUserById = async id => { lookups++; return real(id); };
    deps.advance(8 * DAY);
    const first = await purgeDeleted(deps);
    expect(first).toMatchObject({ checked: 40, due: 60 });
    expect(lookups).toBe(40);
    // the oldest 40 went first
    expect(await deps.redis.zScore(K.checked, 't2_u0')).toBe(deps.now());
    expect(await deps.redis.zScore(K.checked, 't2_u40')).toBeLessThan(deps.now());
    const lastChecked = new Map<string, number>();
    for (let day = 0; day < 30; day++) {
      await purgeDeleted(deps);
      for (let i = 0; i < 100; i++) lastChecked.set(`t2_u${i}`, (await deps.redis.zScore(K.checked, `t2_u${i}`))!);
      deps.advance(DAY);
    }
    for (const at of lastChecked.values()) expect(deps.now() - at).toBeLessThan(30 * DAY);
  });

  it('leaves players alone when Reddit errors, and does nothing without getUserById', async () => {
    deps.addUser('alice');
    await touchUser(deps, userCtx('alice'));
    deps.advance(8 * DAY);
    deps.reddit.getUserById = async () => { throw new Error('reddit down'); };
    expect(await purgeDeleted(deps)).toMatchObject({ checked: 0, removed: 0, failed: 1 });
    delete deps.reddit.getUserById;
    expect(await purgeDeleted(deps)).toMatchObject({ checked: 0, removed: 0 });
    expect(await deps.redis.hGet(K.user('t2_alice'), 'name')).toBe('alice');
  });

  it('a player who only ever appeared in games is on the purge\'s list too', async () => {
    await emitGameEnded(deps, summary('ghost', 'bob', { rated: false }));
    deps.advance(8 * DAY);
    deps.addUser('bob');
    expect(await purgeDeleted(deps)).toMatchObject({ checked: 2, removed: 1 });
    expect(traces(deps, 't2_ghost')).toEqual([]);
  });
});
