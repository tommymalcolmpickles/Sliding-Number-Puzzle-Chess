import { describe, expect, it } from 'vitest';
import { makeDeps, userCtx } from '../testing/fakes.js';
import { ApiError } from '../core/deps.js';
import { searchWindow } from '../../shared/match.js';
import { joinQueue, leaveQueue, pollQueue } from './queue.js';
import { cleanupMatchmaking, queueStateOf } from './maintenance.js';
import { K } from './common.js';
import { countCalls, fakeApi, gamesWith, seedTicket } from './testkit.js';

const S = 1000;

function setup(config: Record<string, unknown> = {}) {
  const deps = makeDeps({ config });
  const api = fakeApi();
  const as = (name: string, rating = 1200) => {
    api.ratings.set('t2_' + name, rating);
    return userCtx(name);
  };
  const join = (name: string, tc = '5+5', rated = false) => joinQueue(deps, userCtx(name), { tc, rated }, api);
  const poll = (name: string) => pollQueue(deps, userCtx(name), {}, api);
  return { deps, api, as, join, poll };
}

describe('the rating window', () => {
  it('starts at ±100, widens by 50 every 5 s and opens to anyone after 60 s', () => {
    expect(searchWindow(0)).toBe(100);
    expect(searchWindow(4_999)).toBe(100);
    expect(searchWindow(5_000)).toBe(150);
    expect(searchWindow(30_000)).toBe(400);
    expect(searchWindow(59_999)).toBe(650);
    expect(searchWindow(60_000)).toBe(Infinity);
  });
});

describe('join and poll', () => {
  it('pairs two players inside each other\'s window at once, and the other finds out on their next poll', async () => {
    const { api, as, join, poll } = setup();
    as('alice', 1200); as('bob', 1290);
    expect((await join('alice')).state).toBe('queued');
    const bob = await join('bob');
    expect(bob.state).toBe('matched');
    expect(api.games).toHaveLength(1);
    const game = api.games[0];
    expect(game.spec).toMatchObject({ mode: 'live', tc: '5+5', rated: false, source: 'queue' });
    expect(game.spec.players.map(p => p.id).sort()).toEqual(['t2_alice', 't2_bob']);
    const alice = await poll('alice');
    expect(alice).toMatchObject({ state: 'matched', gameId: bob.gameId });
  });

  it('waits until both windows cover the gap, then pairs', async () => {
    const { deps, api, as, join, poll } = setup();
    as('alice', 1200); as('bob', 1450);
    await join('alice'); await join('bob');
    let matchedAt = -1;
    for (let t = 5; t <= 60 && matchedAt < 0; t += 5) {
      deps.advance(5 * S);
      const a = await poll('alice');
      if (a.state === 'queued') expect(a.window).toBe(searchWindow(t * S));
      if (a.state === 'matched') { matchedAt = t; break; }
      const b = await poll('bob');
      if (b.state === 'matched') matchedAt = t;
    }
    // A gap of 250 needs 100 + 50 * 3 = 250: 15 s
    expect(matchedAt).toBe(15);
    expect(api.games).toHaveLength(1);
  });

  it('needs the gap inside BOTH windows: a long waiter is not matched with a newcomer far away', async () => {
    const { deps, api, as, join, poll } = setup();
    as('old', 1200); as('new', 1700);
    await join('old');
    for (let t = 0; t < 70; t += 5) { deps.advance(5 * S); await poll('old'); }
    // old's window is open to anyone now, but new's is ±100
    expect((await join('new')).state).toBe('queued');
    expect((await poll('old')).state).toBe('queued');
    expect(api.games).toHaveLength(0);
  });

  it('never pairs a player with themselves', async () => {
    const { deps, api, as, join, poll } = setup();
    as('alice');
    await join('alice');
    await join('alice');
    for (let i = 0; i < 20; i++) { deps.advance(4 * S); expect((await poll('alice')).state).toBe('queued'); }
    expect(api.games).toHaveLength(0);
  });

  it('keeps a player in one queue at a time, and a rejoin of the same queue keeps their place', async () => {
    const { deps, as, join } = setup();
    as('alice');
    await join('alice', '3+2');
    deps.advance(10 * S);
    const again = await join('alice', '3+2');
    expect(again.waited).toBe(10);
    await join('alice', '10+5');
    expect(await deps.redis.zCard(K.queue('3+2', false))).toBe(0);
    expect(await deps.redis.zCard(K.queue('10+5', false))).toBe(1);
    expect((await queueStateOf(deps, 't2_alice')).queue).toMatchObject({ tc: '10+5', rated: false });
  });

  it('keeps rated and unrated queues apart, and rates by the live pool', async () => {
    const { api, as, join } = setup();
    as('alice'); as('bob'); as('carol');
    expect((await join('alice', '5+5', true)).state).toBe('queued');
    expect((await join('bob', '5+5', false)).state).toBe('queued');
    const carol = await join('carol', '5+5', true);
    expect(carol.state).toBe('matched');
    expect(api.games[0].spec.rated).toBe(true);
    expect(api.games[0].spec.players.map(p => p.id).sort()).toEqual(['t2_alice', 't2_carol']);
    expect(api.refs.every(r => r.mode === 'live')).toBe(true);
  });

  it('uses the pool rating: a far apart pair in the live pool is not paired at once', async () => {
    const { api, join } = setup();
    api.ratings.set('t2_alice:live', 1000);
    api.ratings.set('t2_bob:live', 1500);
    api.ratings.set('t2_bob:corr', 1000);
    await join('alice', '5+5', true);
    expect((await join('bob', '5+5', true)).state).toBe('queued');
  });

  it('offers the computer once offerComputerAfterSeconds have passed', async () => {
    const { deps, as, join, poll } = setup({ offerComputerAfterSeconds: 20 });
    as('alice');
    expect((await join('alice')).offerComputer).toBe(false);
    deps.advance(10 * S); expect((await poll('alice')).offerComputer).toBe(false);
    deps.advance(9_999); expect((await poll('alice')).offerComputer).toBe(false);
    deps.advance(1); expect((await poll('alice')).offerComputer).toBe(true);
  });

  it('returns the live game in progress instead of queueing', async () => {
    const { api, as, join } = setup();
    as('alice'); as('bob');
    await join('alice');
    const { gameId } = await join('bob');
    const again = await join('alice', '3+2');
    expect(again).toMatchObject({ state: 'matched', gameId });
    api.end(gameId!);
    expect((await join('alice', '3+2')).state).toBe('queued');
  });

  it('drops stale tickets: a closed tab is never matched', async () => {
    const { deps, api, as, join, poll } = setup();
    as('ghost', 1200); as('bob', 1210);
    await join('ghost');
    deps.advance(16 * S);
    expect((await join('bob')).state).toBe('queued');
    expect(api.games).toHaveLength(0);
    // bob's search removed the ghost's ticket on the way
    expect(await deps.redis.get(K.ticket('t2_ghost'))).toBeUndefined();
    expect((await poll('ghost')).state).toBe('idle');
  });

  it('the clean-up removes stale tickets, and leave removes your own', async () => {
    const { deps, as, join } = setup();
    as('a', 1000); as('b', 2000);
    await join('a'); await join('b');
    deps.advance(10 * S);
    await leaveQueue(deps, userCtx('b'));
    expect(await deps.redis.zCard(K.queue('5+5', false))).toBe(1);
    deps.advance(6 * S);
    await cleanupMatchmaking(deps);
    expect(await deps.redis.zCard(K.queue('5+5', false))).toBe(0);
    expect(await deps.redis.zCard(K.queueByRating('5+5', false))).toBe(0);
    expect(await deps.redis.zCard(K.seen)).toBe(0);
  });

  it('puts both players back if the game cannot be created', async () => {
    const { api, as, join, poll } = setup();
    as('alice'); as('bob');
    await join('alice');
    api.failNext = true;
    await expect(join('bob')).rejects.toMatchObject({ status: 503 });
    expect((await poll('alice')).state).toBe('matched');
    expect(api.games).toHaveLength(1);
  });

  it('refuses bad input and logged-out callers', async () => {
    const { deps, api } = setup();
    await expect(joinQueue(deps, userCtx('a'), { tc: 'd3', rated: false }, api)).rejects.toBeInstanceOf(ApiError);
    await expect(joinQueue(deps, userCtx('a'), { tc: '5+5', rated: 'yes' }, api)).rejects.toBeInstanceOf(ApiError);
    await expect(joinQueue(deps, {}, { tc: '5+5', rated: false }, api)).rejects.toMatchObject({ status: 401 });
  });

  it('refuses ranked play to accounts younger than the configured age', async () => {
    const { deps, api, as } = setup({ rankedMinAccountAgeDays: 30 });
    deps.addUser('newbie', { createdAt: new Date(deps.now() - 5 * 86_400_000) });
    as('newbie');
    await expect(joinQueue(deps, userCtx('newbie'), { tc: '5+5', rated: true }, api)).rejects.toMatchObject({ code: 'too-new' });
    expect((await joinQueue(deps, userCtx('newbie'), { tc: '5+5', rated: false }, api)).state).toBe('queued');
  });
});

describe('races', () => {
  it('two pollers going for the same opponent make exactly one game', async () => {
    const { deps, api, as, join, poll } = setup();
    // a and c are both within reach of b after 10 s, but 400 apart from each other
    as('a', 1000); as('b', 1200); as('c', 1400);
    await join('a'); await join('b'); await join('c');
    deps.advance(10 * S);
    await Promise.all([poll('a'), poll('c'), poll('b')]);
    expect(api.games).toHaveLength(1);
    expect(gamesWith(api, 't2_b')).toHaveLength(1);
    expect((await poll('b')).state).toBe('matched');
    const loser = gamesWith(api, 't2_a').length ? 'c' : 'a';
    expect((await poll(loser)).state).toBe('queued');
  });

  it('twenty players joining at the same moment make ten games, nobody in two', async () => {
    const { api, as, join, poll } = setup();
    const names = Array.from({ length: 20 }, (_, i) => `p${i}`);
    names.forEach(n => as(n, 1200));
    await Promise.all(names.map(n => join(n)));
    // Anyone left over while their partner was mid-claim pairs on a later poll
    for (let round = 0; round < 5 && api.games.length < 10; round++) await Promise.all(names.map(n => poll(n)));
    expect(api.games).toHaveLength(10);
    for (const n of names) expect(gamesWith(api, 't2_' + n)).toHaveLength(1);
  });
});

describe('traffic', () => {
  it('low traffic: a few players arriving minutes apart all get games (or the computer offer)', async () => {
    const { deps, api, as, join, poll } = setup({ offerComputerAfterSeconds: 20 });
    as('p1', 1200); as('p2', 1500); as('p3', 1800); as('p4', 1850); as('p5', 1000);
    const searching = new Set<string>();
    const events: string[] = [];
    const arrivals: Record<number, string> = { 0: 'p1', 180: 'p2', 360: 'p3', 390: 'p4', 600: 'p5' };
    let offered = false;
    for (let t = 0; t <= 720; t += 3) {
      if (arrivals[t]) {
        const name = arrivals[t];
        const r = await join(name);
        if (r.state === 'matched') events.push(`${t}:${name}`); else searching.add(name);
      }
      for (const name of [...searching]) {
        const r = await poll(name);
        if (r.offerComputer && name === 'p1') offered = true;
        if (r.state === 'matched') { searching.delete(name); events.push(`${t}:${name}`); }
      }
      deps.advance(3 * S);
    }
    expect(offered).toBe(true);
    // p1 (1200, waiting minutes) and p2 (1500): p2's window reaches 300 after 20 s
    const g1 = api.games.find(g => g.spec.players.some(p => p.id === 't2_p2'))!;
    expect(g1.spec.players.map(p => p.id).sort()).toEqual(['t2_p1', 't2_p2']);
    expect(g1.createdAt - Date.UTC(2026, 11, 3, 12)).toBeGreaterThanOrEqual(200 * S);
    expect(g1.createdAt - Date.UTC(2026, 11, 3, 12)).toBeLessThanOrEqual(203 * S);
    // p3 and p4 are 50 apart: paired the moment p4 arrives
    const g2 = api.games.find(g => g.spec.players.some(p => p.id === 't2_p4'))!;
    expect(g2.spec.players.map(p => p.id).sort()).toEqual(['t2_p3', 't2_p4']);
    expect(g2.createdAt - Date.UTC(2026, 11, 3, 12)).toBe(390 * S);
    // p5 is alone: still searching, with the computer offered
    expect(searching).toEqual(new Set(['p5']));
    expect(api.games).toHaveLength(2);
  });

  it('high traffic: 2,000 waiting, pairing reads only nearby tickets and everyone gets paired', async () => {
    const { deps, api } = setup();
    let seed = 7;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
    const now = deps.now();
    const ids: string[] = [];
    for (let i = 0; i < 2000; i++) {
      const id = `t2_u${i}`;
      const rating = Math.round(800 + rnd() * 1400);
      api.ratings.set(id, rating);
      ids.push(id);
      await seedTicket(deps, { id, name: `u${i}`, rating, provisional: false, tc: '5+5', rated: true, joinedAt: now, lastSeen: now });
    }
    const counter = countCalls(deps);

    // One newcomer joining a queue of 2,000: count the Redis calls
    api.ratings.set('t2_newcomer', 1500);
    counter.reset();
    const r = await joinQueue(deps, userCtx('newcomer'), { tc: '5+5', rated: true }, api);
    const callsBig = counter.count();
    expect(r.state).toBe('matched');

    // The same join into a queue of 10 costs the same
    const small = setup();
    for (let i = 0; i < 10; i++) {
      small.api.ratings.set(`t2_s${i}`, 1000 + i * 150);
      await seedTicket(small.deps, { id: `t2_s${i}`, name: `s${i}`, rating: 1000 + i * 150, provisional: false, tc: '5+5', rated: true, joinedAt: now, lastSeen: now });
    }
    small.api.ratings.set('t2_newcomer', 1500);
    const smallCounter = countCalls(small.deps);
    await joinQueue(small.deps, userCtx('newcomer'), { tc: '5+5', rated: true }, small.api);
    expect(callsBig).toBeLessThanOrEqual(smallCounter.count() + 2);
    expect(callsBig).toBeLessThan(40);

    // Everyone polls every 3 s until paired (in shuffled order); count calls per poll
    let waiting = ids.filter(id => gamesWith(api, id).length === 0);
    let maxCalls = 0, polls = 0;
    const started = performance.now();
    for (let round = 0; round < 25 && waiting.length > 0; round++) {
      const order = [...waiting].sort(() => rnd() - 0.5);
      for (const id of order) {
        counter.reset();
        await pollQueue(deps, userCtx(id.slice(3), id), {}, api);
        maxCalls = Math.max(maxCalls, counter.count());
        polls++;
      }
      deps.advance(3 * S);
      waiting = ids.filter(id => gamesWith(api, id).length === 0);
    }
    const ms = performance.now() - started;
    // 2,001 players: one is left over; nobody is in two games
    expect(waiting.length).toBe(1);
    expect(api.games).toHaveLength(1000);
    for (const id of ids) expect(gamesWith(api, id).length).toBeLessThanOrEqual(1);
    expect(maxCalls).toBeLessThan(45);
    // Close in rating: with this many waiting, nearly every pair is within the starting window
    const gaps = api.games.map(g => Math.abs(g.white.rating - g.black.rating));
    expect(gaps.filter(g => g <= 100).length).toBeGreaterThan(990);
    console.log(`2,000 queue: join ${callsBig} Redis calls (10-queue: ${smallCounter.count()}), ` +
      `${polls} polls, at most ${maxCalls} calls per poll, ${Math.round(ms)} ms in all, median gap ${gaps.sort((a, b) => a - b)[500]}`);
  }, 60_000);
});
