import { describe, expect, it } from 'vitest';
import { makeDeps, userCtx } from '../testing/fakes.js';
import { LOBBY_CHANNEL } from '../../shared/game.js';
import { acceptSeek, cancelSeek, createSeek, listLobby } from './lobby.js';
import { declineChallenge, createChallenge } from './challenges.js';
import { joinQueue } from './queue.js';
import { cleanupMatchmaking, queueStateOf } from './maintenance.js';
import { K } from './common.js';
import { fakeApi, gamesWith } from './testkit.js';

const S = 1000, MIN = 60 * S, DAY = 86_400_000;

function setup(config: Record<string, unknown> = {}) {
  const deps = makeDeps({ config });
  const api = fakeApi();
  const seek = (name: string, input: Record<string, unknown> = {}) =>
    createSeek(deps, userCtx(name), { mode: 'live', tc: '5+5', rated: false, allowCorr: false, ...input }, api);
  const accept = (name: string, seekId: string) => acceptSeek(deps, userCtx(name), { seekId }, api);
  const list = (name?: string) => listLobby(deps, name ? userCtx(name) : {});
  return { deps, api, seek, accept, list };
}

describe('the open challenge board', () => {
  it('lists seeks newest first with the maker\'s name and rating, and marks your own', async () => {
    const { deps, api, seek, list } = setup();
    api.ratings.set('t2_alice', 1333);
    const a = await seek('alice');
    deps.advance(S);
    const b = await seek('bob', { mode: 'corr', tc: 'd3', rated: true });
    const { seeks } = await list('alice');
    expect(seeks.map(s => s.id)).toEqual([b.seek.id, a.seek.id]);
    expect(seeks[1]).toMatchObject({ maker: { name: 'alice', rating: 1333 }, mine: true, mode: 'live', tc: '5+5', away: false });
    expect(seeks[0]).toMatchObject({ maker: { name: 'bob' }, mine: false, mode: 'corr', rated: true });
    // Logged-out visitors may look
    expect((await list()).seeks).toHaveLength(2);
    expect(deps.sent.filter(m => m.channel === LOBBY_CHANNEL).map(m => m.message.change)).toEqual(['add', 'add']);
  });

  it('shows at most 50', async () => {
    const { deps, seek, list } = setup();
    for (let i = 0; i < 60; i++) { await seek(`p${i}`); deps.advance(1); }
    const { seeks } = await list('viewer');
    expect(seeks).toHaveLength(50);
    expect(seeks[0].maker.name).toBe('p59');
  });

  it('keeps one open seek per player per mode: a new one replaces the old', async () => {
    const { seek, list } = setup();
    const first = await seek('alice');
    const second = await seek('alice', { tc: '10+5' });
    await seek('alice', { mode: 'corr', tc: 'd1' });
    const ids = (await list()).seeks.map(s => s.id);
    expect(ids).not.toContain(first.seek.id);
    expect(ids).toContain(second.seek.id);
    expect(ids).toHaveLength(2);
  });

  it('never lists the seeks of players the caller has blocked', async () => {
    const { deps, api, seek, list } = setup();
    deps.addUser('alice'); deps.addUser('pest');
    const ch = await createChallenge(deps, userCtx('pest'), { username: 'alice', mode: 'live', tc: '5+5', rated: false, color: 'random' }, api);
    await declineChallenge(deps, userCtx('alice'), { id: ch.challenge.id, block: true });
    const pests = await seek('pest');
    expect((await list('alice')).seeks).toHaveLength(0);
    expect((await list('carol')).seeks).toHaveLength(1);
    // Nor can either accept the other's
    await expect(acceptSeek(deps, userCtx('alice'), { seekId: pests.seek.id }, api)).rejects.toMatchObject({ code: 'blocked' });
  });

  it('accepting a live seek while its maker is around starts a live game', async () => {
    const { deps, api, seek, accept, list } = setup();
    const { seek: s } = await seek('alice', { rated: true });
    deps.advance(20 * S);
    const reply = await accept('bob', s.id);
    expect(reply).toMatchObject({ mode: 'live', tc: '5+5' });
    expect(api.games[0].spec).toMatchObject({ mode: 'live', tc: '5+5', rated: true, source: 'lobby' });
    expect((await list()).seeks).toHaveLength(0);
    expect(await deps.redis.get(K.seekOf('t2_alice', 'live'))).toBeUndefined();
    expect(deps.sent.at(-1)).toEqual({ channel: LOBBY_CHANNEL, message: { t: 'lobby', change: 'remove', id: s.id } });
  });

  it('a live seek whose maker stepped away becomes a correspondence game if allowed, or is refused', async () => {
    const { deps, api, seek, accept } = setup();
    const withCorr = (await seek('alice', { allowCorr: true })).seek;
    const without = (await seek('bob')).seek;
    deps.advance(31 * S);
    expect((await listLobby(deps, userCtx('carol'))).seeks.every(s => s.away)).toBe(true);
    const r = await accept('carol', withCorr.id);
    expect(r).toMatchObject({ mode: 'corr', tc: 'd3' });
    expect(api.games[0].spec).toMatchObject({ mode: 'corr', tc: 'd3' });
    // The ratings come from the pool of the game it became
    expect(api.refs.slice(-2).every(ref => ref.mode === 'corr')).toBe(true);
    await expect(accept('carol', without.id)).rejects.toMatchObject({ code: 'away' });
  });

  it('looking at the lobby keeps the maker "around"', async () => {
    const { deps, seek, accept, list } = setup();
    const { seek: s } = await seek('alice');
    for (let i = 0; i < 4; i++) { deps.advance(25 * S); await list('alice'); }
    deps.advance(25 * S);
    expect((await accept('bob', s.id)).mode).toBe('live');
  });

  it('live seeks expire 10 minutes after their maker last looked; correspondence seeks after 7 days', async () => {
    const { deps, seek, list } = setup();
    await seek('alice');
    await seek('bob', { mode: 'corr', tc: 'd7' });
    deps.advance(9 * MIN); await list('alice');
    deps.advance(9 * MIN);
    expect((await list()).seeks.map(s => s.maker.name).sort()).toEqual(['alice', 'bob']);
    deps.advance(2 * MIN);
    await cleanupMatchmaking(deps);
    expect((await list()).seeks.map(s => s.maker.name)).toEqual(['bob']);
    deps.advance(7 * DAY);
    await cleanupMatchmaking(deps);
    expect((await list()).seeks).toHaveLength(0);
    expect(await deps.redis.zCard(K.seeks)).toBe(0);
    expect(await deps.redis.zCard(K.seekExpiry)).toBe(0);
    expect(await deps.redis.get(K.seekOf('t2_bob', 'corr'))).toBeUndefined();
  });

  it('two people accepting at once: one game, the other is told it has gone', async () => {
    const { api, seek, accept } = setup();
    const { seek: s } = await seek('alice');
    const results = await Promise.allSettled([accept('bob', s.id), accept('carol', s.id), accept('dave', s.id)]);
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    for (const r of results) if (r.status === 'rejected') expect(r.reason).toMatchObject({ status: 404, code: 'gone' });
    expect(api.games).toHaveLength(1);
    expect(gamesWith(api, 't2_alice')).toHaveLength(1);
  });

  it('an accept racing the maker\'s refresh still makes exactly one game', async () => {
    const { deps, api, seek, accept, list } = setup();
    const { seek: s } = await seek('alice');
    deps.advance(10 * S);
    await Promise.all([accept('bob', s.id), list('alice')]);
    expect(api.games).toHaveLength(1);
    expect(await deps.redis.get(K.seek(s.id))).toBeUndefined();
  });

  it('refuses your own seek, someone else\'s cancel, and a live game while you are in one', async () => {
    const { deps, api, seek, accept } = setup();
    const { seek: s } = await seek('alice');
    await expect(accept('alice', s.id)).rejects.toMatchObject({ code: 'own' });
    await expect(cancelSeek(deps, userCtx('bob'), { seekId: s.id })).rejects.toMatchObject({ status: 403 });
    // bob is in a live game
    await api.createGame(deps, { mode: 'live', tc: '3+2', rated: false, players: [
      { id: 't2_bob', name: 'bob', rating: 1200, provisional: false },
      { id: 't2_x', name: 'x', rating: 1200, provisional: false }], source: 'queue' });
    await expect(accept('bob', s.id)).rejects.toMatchObject({ code: 'in-game' });
    await cancelSeek(deps, userCtx('alice'), { seekId: s.id });
    await expect(accept('carol', s.id)).rejects.toMatchObject({ code: 'gone' });
  });

  it('puts the seek back if the game cannot be created', async () => {
    const { api, seek, accept, list } = setup();
    const { seek: s } = await seek('alice');
    api.failNext = true;
    await expect(accept('bob', s.id)).rejects.toMatchObject({ status: 503 });
    expect((await list()).seeks.map(x => x.id)).toEqual([s.id]);
    expect((await accept('bob', s.id)).gameId).toBe('game1');
  });

  it('a live lobby game takes both players out of the live queue', async () => {
    const { deps, api, seek, accept } = setup();
    api.ratings.set('t2_alice', 1200); api.ratings.set('t2_bob', 2000);
    await joinQueue(deps, userCtx('alice'), { tc: '3+2', rated: false }, api);
    const { seek: s } = await seek('alice');
    await accept('bob', s.id);
    expect((await queueStateOf(deps, 't2_alice')).queue).toBeNull();
  });

  it('validates input', async () => {
    const { deps, api, seek } = setup();
    await expect(seek('a', { mode: 'blitz' })).rejects.toMatchObject({ status: 400 });
    await expect(seek('a', { mode: 'corr', tc: '5+5' })).rejects.toMatchObject({ status: 400 });
    await expect(acceptSeek(deps, userCtx('a'), { seekId: '../x' }, api)).rejects.toMatchObject({ status: 400 });
    await expect(createSeek(deps, {}, { mode: 'live', tc: '5+5' }, api)).rejects.toMatchObject({ status: 401 });
  });
});
