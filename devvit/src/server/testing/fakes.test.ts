import { describe, expect, it } from 'vitest';
import { commit, Conflict, retry } from '../core/http.js';
import { makeDeps, userCtx } from './fakes.js';

describe('fake redis: strings and keys', () => {
  it('gets, sets, deletes and counts keys', async () => {
    const { redis } = makeDeps();
    expect(await redis.get('a')).toBeUndefined();
    expect(await redis.set('a', '1')).toBe('OK');
    expect(await redis.get('a')).toBe('1');
    expect(await redis.exists('a', 'b')).toBe(1);
    await redis.set('b', '2');
    expect(await redis.mGet(['a', 'missing', 'b'])).toEqual(['1', null, '2']);
    await redis.del('a', 'missing');
    expect(await redis.get('a')).toBeUndefined();
    expect(await redis.exists('a', 'b')).toBe(1);
  });

  it('honours nx and xx', async () => {
    const { redis } = makeDeps();
    expect(await redis.set('k', 'x', { xx: true })).toBeNull();
    expect(await redis.get('k')).toBeUndefined();
    expect(await redis.set('k', 'first', { nx: true })).toBe('OK');
    expect(await redis.set('k', 'second', { nx: true })).toBeNull();
    expect(await redis.get('k')).toBe('first');
    expect(await redis.set('k', 'third', { xx: true })).toBe('OK');
    expect(await redis.get('k')).toBe('third');
  });

  it('expires keys against the fake clock, by expire() and by set expiration', async () => {
    const deps = makeDeps({ now: 1_000_000 });
    const { redis } = deps;
    await redis.set('a', '1');
    await redis.expire('a', 10);
    await redis.set('b', '2', { expiration: new Date(deps.now() + 5_000) });
    deps.advance(4_999);
    expect(await redis.get('b')).toBe('2');
    deps.advance(1);
    expect(await redis.get('b')).toBeUndefined();
    expect(await redis.get('a')).toBe('1');
    deps.advance(5_000);
    expect(await redis.get('a')).toBeUndefined();
    expect(await redis.exists('a')).toBe(0);
  });

  it('set clears an expiry; incrBy keeps it', async () => {
    const deps = makeDeps({ now: 0 });
    await deps.redis.set('a', '1', { expiration: new Date(1_000) });
    await deps.redis.set('a', '2');
    deps.advance(2_000);
    expect(await deps.redis.get('a')).toBe('2');
    await deps.redis.incrBy('n', 1);
    await deps.redis.expire('n', 1);
    await deps.redis.incrBy('n', 1);
    deps.advance(1_000);
    expect(await deps.redis.get('n')).toBeUndefined();
  });

  it('incrBy counts from zero and refuses non-integers', async () => {
    const { redis } = makeDeps();
    expect(await redis.incrBy('n', 1)).toBe(1);
    expect(await redis.incrBy('n', 5)).toBe(6);
    expect(await redis.incrBy('n', -10)).toBe(-4);
    await redis.set('s', 'abc');
    await expect(redis.incrBy('s', 1)).rejects.toThrow(/not an integer/);
  });

  it('rejects the wrong type', async () => {
    const { redis } = makeDeps();
    await redis.hSet('h', { a: '1' });
    await expect(redis.get('h')).rejects.toThrow(/WRONGTYPE/);
    await expect(redis.zAdd('h', { member: 'x', score: 1 })).rejects.toThrow(/WRONGTYPE/);
    // set replaces any type, as in Redis
    await redis.set('h', 'now a string');
    expect(await redis.get('h')).toBe('now a string');
  });
});

describe('fake redis: hashes', () => {
  it('sets, reads and removes fields', async () => {
    const { redis } = makeDeps();
    expect(await redis.hGetAll('h')).toEqual({});
    expect(await redis.hSet('h', { a: '1', b: '2' })).toBe(2);
    expect(await redis.hSet('h', { b: '3', c: '4' })).toBe(1);
    expect(await redis.hGet('h', 'b')).toBe('3');
    expect(await redis.hGet('h', 'zz')).toBeUndefined();
    expect(await redis.hMGet('h', ['a', 'zz', 'c'])).toEqual(['1', null, '4']);
    expect(await redis.hGetAll('h')).toEqual({ a: '1', b: '3', c: '4' });
    expect((await redis.hKeys('h')).sort()).toEqual(['a', 'b', 'c']);
    expect(await redis.hLen('h')).toBe(3);
    expect(await redis.hDel('h', ['a', 'zz'])).toBe(1);
    expect(await redis.hLen('h')).toBe(2);
  });

  it('hSetNX writes only a new field; hIncrBy counts', async () => {
    const { redis } = makeDeps();
    expect(await redis.hSetNX('h', 'f', 'one')).toBe(1);
    expect(await redis.hSetNX('h', 'f', 'two')).toBe(0);
    expect(await redis.hGet('h', 'f')).toBe('one');
    expect(await redis.hIncrBy('h', 'n', 2)).toBe(2);
    expect(await redis.hIncrBy('h', 'n', 3)).toBe(5);
    await expect(redis.hIncrBy('h', 'f', 1)).rejects.toThrow(/not an integer/);
  });

  it('a hash with no fields left no longer exists', async () => {
    const { redis } = makeDeps();
    await redis.hSet('h', { a: '1' });
    await redis.hDel('h', ['a']);
    expect(await redis.exists('h')).toBe(0);
  });
});

describe('fake redis: sorted sets', () => {
  async function scores() {
    const deps = makeDeps();
    await deps.redis.zAdd('z', { member: 'c', score: 3 }, { member: 'a', score: 1 }, { member: 'b', score: 2 }, { member: 'bb', score: 2 });
    return deps;
  }

  it('zAdd adds and updates; zScore, zCard, zRank', async () => {
    const { redis } = await scores();
    expect(await redis.zCard('z')).toBe(4);
    expect(await redis.zAdd('z', { member: 'a', score: 10 }, { member: 'd', score: 0 })).toBe(1);
    expect(await redis.zScore('z', 'a')).toBe(10);
    expect(await redis.zScore('z', 'nobody')).toBeUndefined();
    expect(await redis.zRank('z', 'd')).toBe(0);
    expect(await redis.zRank('z', 'a')).toBe(4);
    expect(await redis.zRank('z', 'nobody')).toBeUndefined();
  });

  it('zRange by rank, ties by member name, negative indexes, reverse', async () => {
    const { redis } = await scores();
    const members = async (...args: Parameters<typeof redis.zRange>) => (await redis.zRange(...args)).map(m => m.member);
    expect(await members('z', 0, -1)).toEqual(['a', 'b', 'bb', 'c']);
    expect(await members('z', 1, 2)).toEqual(['b', 'bb']);
    expect(await members('z', -2, -1)).toEqual(['bb', 'c']);
    expect(await members('z', 0, 100)).toEqual(['a', 'b', 'bb', 'c']);
    expect(await members('z', 3, 1)).toEqual([]);
    expect(await members('z', 0, 1, { by: 'rank', reverse: true })).toEqual(['c', 'bb']);
    expect(await redis.zRange('z', 0, 0)).toEqual([{ member: 'a', score: 1 }]);
    expect(await members('missing', 0, -1)).toEqual([]);
  });

  it('zRange by score with bounds and limit', async () => {
    const { redis } = await scores();
    const members = async (...args: Parameters<typeof redis.zRange>) => (await redis.zRange(...args)).map(m => m.member);
    expect(await members('z', 2, 3, { by: 'score' })).toEqual(['b', 'bb', 'c']);
    expect(await members('z', '(2', '+inf', { by: 'score' })).toEqual(['c']);
    expect(await members('z', '-inf', '(2', { by: 'score' })).toEqual(['a']);
    expect(await members('z', 0, 10, { by: 'score', limit: { offset: 1, count: 2 } })).toEqual(['b', 'bb']);
    expect(await members('z', 10, 0, { by: 'score' })).toEqual([]);
  });

  it('zRange by score gives at most 1000 without a limit, like the real client', async () => {
    const { redis } = makeDeps();
    await redis.zAdd('big', ...Array.from({ length: 1005 }, (_, i) => ({ member: `m${i}`, score: i })));
    expect(await redis.zRange('big', '-inf', '+inf', { by: 'score' })).toHaveLength(1000);
    expect(await redis.zRange('big', 0, -1)).toHaveLength(1005);
  });

  it('zRange by lex: bare bounds are inclusive', async () => {
    const { redis } = makeDeps();
    await redis.zAdd('l', ...['a', 'b', 'c', 'd'].map(member => ({ member, score: 0 })));
    const members = async (...args: Parameters<typeof redis.zRange>) => (await redis.zRange(...args)).map(m => m.member);
    expect(await members('l', 'b', 'c', { by: 'lex' })).toEqual(['b', 'c']);
    expect(await members('l', '(b', '+', { by: 'lex' })).toEqual(['c', 'd']);
    expect(await members('l', '-', '[a', { by: 'lex' })).toEqual(['a']);
  });

  it('refuses reverse by score or lex (Devvit mock and Redis disagree on the bound order)', async () => {
    const { redis } = await scores();
    await expect(redis.zRange('z', '+inf', '-inf', { by: 'score', reverse: true })).rejects.toThrow(/by rank/);
    await expect(redis.zRange('z', '-', '+', { by: 'lex', reverse: true })).rejects.toThrow(/by rank/);
  });

  it('zRange by rank refuses a limit (the real client throws too)', async () => {
    const { redis } = await scores();
    await expect(redis.zRange('z', 0, -1, { by: 'rank', limit: { offset: 0, count: 1 } })).rejects.toThrow();
  });

  it('zIncrBy, zRem, zRemRangeByScore; an empty set disappears', async () => {
    const { redis } = await scores();
    expect(await redis.zIncrBy('z', 'a', 5)).toBe(6);
    expect(await redis.zIncrBy('z', 'new', 1.5)).toBe(1.5);
    expect(await redis.zRem('z', ['new', 'nobody'])).toBe(1);
    expect(await redis.zRemRangeByScore('z', 2, 3)).toBe(3);
    expect((await redis.zRange('z', 0, -1)).map(m => m.member)).toEqual(['a']);
    await redis.zRem('z', ['a']);
    expect(await redis.exists('z')).toBe(0);
  });
});

describe('fake redis: transactions', () => {
  it('queues after multi and applies on exec, returning each result', async () => {
    const { redis } = makeDeps();
    await redis.set('n', '1');
    const tx = await redis.watch('n');
    await tx.multi();
    await tx.incrBy('n', 2);
    await tx.hSet('h', { a: '1' });
    await tx.zAdd('z', { member: 'm', score: 1 });
    // Nothing has happened yet
    expect(await redis.get('n')).toBe('1');
    expect(await redis.exists('h', 'z')).toBe(0);
    expect(await tx.exec()).toEqual([3, 1, 1]);
    expect(await redis.get('n')).toBe('3');
    expect(await redis.hGet('h', 'a')).toBe('1');
  });

  it('refuses commands on the transaction before multi(), like Devvit', async () => {
    const { redis } = makeDeps();
    const tx = await redis.watch('k');
    await expect(tx.set('k', 'v')).rejects.toThrow(/multi/);
    await expect(tx.exec()).rejects.toThrow(/without MULTI/);
  });

  it('exec returns null if a watched key was written by anyone after watch', async () => {
    const { redis } = makeDeps();
    await redis.set('k', 'v');
    const tx = await redis.watch('k');
    await redis.set('k', 'changed');   // this same request, outside the transaction
    await tx.multi();
    await tx.set('other', 'x');
    expect(await tx.exec()).toBeNull();
    expect(await redis.get('other')).toBeUndefined();
  });

  it('a write that leaves the value the same still counts as a change; reads do not', async () => {
    const { redis } = makeDeps();
    await redis.set('k', 'v');
    const tx1 = await redis.watch('k');
    await redis.get('k');
    await redis.exists('k');
    await tx1.multi();
    await tx1.set('k', 'w');
    expect(await tx1.exec()).toEqual(['OK']);

    const tx2 = await redis.watch('k');
    await redis.set('k', 'w');
    await tx2.multi();
    await tx2.set('k', 'x');
    expect(await tx2.exec()).toBeNull();
  });

  it('creating or deleting a watched key counts; writes to other keys do not', async () => {
    const { redis } = makeDeps();
    const tx = await redis.watch('a', 'b');
    await redis.set('c', '1');
    await redis.hSet('d', { f: '1' });
    await tx.multi();
    await tx.set('a', '1');
    expect(await tx.exec()).toEqual(['OK']);

    const tx2 = await redis.watch('missing');
    await redis.zAdd('missing', { member: 'm', score: 1 });
    await tx2.multi();
    await tx2.set('x', '1');
    expect(await tx2.exec()).toBeNull();

    const tx3 = await redis.watch('a');
    await redis.del('a');
    await tx3.multi();
    await tx3.set('a', 'back');
    expect(await tx3.exec()).toBeNull();
  });

  it('a watched key that expires after watch fails the transaction', async () => {
    const deps = makeDeps({ now: 0 });
    await deps.redis.set('k', 'v', { expiration: new Date(1_000) });
    const tx = await deps.redis.watch('k');
    deps.advance(1_000);
    await tx.multi();
    await tx.set('k', 'new');
    expect(await tx.exec()).toBeNull();
  });

  it('discard drops the queue; the transaction is then finished', async () => {
    const { redis } = makeDeps();
    const tx = await redis.watch('k');
    await tx.multi();
    await tx.set('k', 'v');
    await tx.discard();
    expect(await redis.get('k')).toBeUndefined();
    await expect(tx.set('k', 'v')).rejects.toThrow();
  });

  it('unwatch: later writes no longer fail the transaction', async () => {
    const { redis } = makeDeps();
    const tx = await redis.watch('k');
    await tx.unwatch();
    await redis.set('k', 'other');
    await tx.multi();
    await tx.set('k', 'mine');
    expect(await tx.exec()).toEqual(['OK']);
    expect(await redis.get('k')).toBe('mine');
  });

  it('race: two interleaved read-modify-write transactions on one key, exactly one commits', async () => {
    const { redis } = makeDeps();
    await redis.set('balance', '10');
    const spend = async (amount: number) => {
      const tx = await redis.watch('balance');
      const balance = Number(await redis.get('balance'));
      await tx.multi();
      await tx.set('balance', String(balance - amount));
      return tx.exec();
    };
    const results = await Promise.all([spend(3), spend(4)]);
    expect(results.filter(r => r !== null)).toHaveLength(1);
    const winner = results[0] !== null ? 3 : 4;
    expect(await redis.get('balance')).toBe(String(10 - winner));
  });

  it('race: with retry() and commit() both writers eventually land, none lost', async () => {
    const deps = makeDeps();
    const { redis } = deps;
    await redis.hSet('g', { n: '0' });
    let conflicts = 0;
    const bump = () => retry(async () => {
      const tx = await redis.watch('g');
      const n = Number(await redis.hGet('g', 'n'));
      await tx.multi();
      await tx.hSet('g', { n: String(n + 1) });
      try { return await commit(tx); } catch (error) { if (error instanceof Conflict) conflicts++; throw error; }
    });
    await Promise.all([bump(), bump(), bump()]);
    expect(await redis.hGet('g', 'n')).toBe('3');
    expect(conflicts).toBeGreaterThan(0);
  });

  it('nobody sees half a transaction', async () => {
    const { redis } = makeDeps();
    const tx = await redis.watch('a');
    await tx.multi();
    await tx.set('a', '1');
    await tx.set('b', '1');
    const reader = (async () => {
      // Runs while exec is in flight: sees both or neither
      const [a, b] = await redis.mGet(['a', 'b']);
      return a === b;
    })();
    const [, consistent] = await Promise.all([tx.exec(), reader]);
    expect(consistent).toBe(true);
  });
});

describe('the other fakes', () => {
  it('controls the clock and randomness', () => {
    const deps = makeDeps({ now: 5 });
    expect(deps.now()).toBe(5);
    deps.advance(10);
    expect(deps.now()).toBe(15);
    deps.setNow(100);
    expect(deps.now()).toBe(100);
    deps.setRandom([0.1, 0.9]);
    expect([deps.random(), deps.random(), deps.random()]).toEqual([0.1, 0.9, 0.1]);
    deps.setRandom(() => 0.5);
    expect(deps.random()).toBe(0.5);
    // Unfixed randomness is seeded, so tests repeat
    expect(makeDeps().random()).toBe(makeDeps().random());
  });

  it('merges config over the defaults', () => {
    const deps = makeDeps({ config: { challengeMessages: false } });
    expect(deps.config.challengeMessages).toBe(false);
    expect(deps.config.challengeMessagesPerDay).toBe(5);
    expect(deps.config.dailyStart).toBe('2027-01-01');
  });

  it('records realtime messages and refuses bad channel names', async () => {
    const deps = makeDeps();
    await deps.realtime.send('game_abc', { t: 'game', v: 1 });
    expect(deps.sent).toEqual([{ channel: 'game_abc', message: { t: 'game', v: 1 } }]);
    await expect(deps.realtime.send('game:abc', {})).rejects.toThrow(/channel/);
  });

  it('knows users until they are removed', async () => {
    const deps = makeDeps();
    expect(deps.addUser('Alice')).toEqual({ id: 't2_alice', username: 'Alice' });
    deps.addUser('bob', { id: 't2_xyz', linkKarma: 3 });
    expect((await deps.reddit.getUserByUsername!('ALICE'))?.id).toBe('t2_alice');
    expect((await deps.reddit.getUserById!('t2_xyz'))?.username).toBe('bob');
    deps.removeUser('alice');
    expect(await deps.reddit.getUserByUsername!('alice')).toBeUndefined();
    expect(await deps.reddit.getUserById!('t2_alice')).toBeUndefined();
  });

  it('records messages, posts, comments, flairs and jobs', async () => {
    const deps = makeDeps();
    await deps.reddit.sendPrivateMessage!({ to: 'bob', subject: 's', text: 't' });
    const post = await deps.reddit.submitCustomPost!({ title: 'Daily', entry: 'default' });
    const comment = await deps.reddit.submitComment!({ id: post.id, text: 'hi' });
    await deps.reddit.setUserFlair!({ username: 'bob', text: '1500' });
    const job = await deps.scheduler.runJob({ name: 'x', runAt: new Date(0) });
    expect(deps.messages).toEqual([{ to: 'bob', subject: 's', text: 't' }]);
    expect(deps.posts[0]).toMatchObject({ id: post.id, title: 'Daily' });
    expect(comment.id).toMatch(/^t1_/);
    expect(deps.comments[0]).toMatchObject({ text: 'hi' });
    expect(deps.flairs).toHaveLength(1);
    expect(deps.jobs[0]).toMatchObject({ id: job, name: 'x' });
    await deps.scheduler.cancelJob(job);
    expect(deps.jobs).toHaveLength(0);
  });

  it('userCtx builds a caller', () => {
    expect(userCtx('Alice')).toEqual({ userId: 't2_alice', username: 'Alice' });
    expect(userCtx('Alice', 't2_1')).toEqual({ userId: 't2_1', username: 'Alice' });
  });
});
