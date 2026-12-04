// The /api/game routes: request shapes, replies, and refusals that carry the game.
import { beforeEach, describe, expect, it } from 'vitest';
import { Hono } from 'hono';
import { makeDeps, userCtx, type TestDeps } from '../testing/fakes.js';
import type { Ctx } from '../core/deps.js';
import { clearHandlers } from '../core/events.js';
import { createGame, register } from './index.js';

describe('game routes', () => {
  let deps: TestDeps, app: Hono, who: Ctx, id: string;
  beforeEach(async () => {
    deps = makeDeps();
    clearHandlers();
    who = userCtx('alice');
    app = new Hono();
    register(app, () => deps, () => who);
    const player = (name: string) => ({ id: 't2_' + name, name, rating: 1500, provisional: false });
    id = (await createGame(deps, { mode: 'live', tc: '3+2', rated: true, players: [player('alice'), player('bob')], white: 't2_alice', source: 'queue' })).id;
    await deps.redis.hSet(`g:${id}`, { code: '1.full-ko.e3.' });
  });

  const call = async (method: string, path: string, body?: unknown) => {
    const res = await app.request(path, { method, ...(body ? { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } } : {}) });
    return { status: res.status, json: await res.json() as any };
  };

  it('plays a game over HTTP', async () => {
    expect((await call('GET', `/api/game/${id}`)).json.game).toMatchObject({ id, v: 1, ply: 0 });
    expect((await call('POST', `/api/game/${id}/sync`, { v: 1 })).json.game.v).toBe(1);
    const moved = await call('POST', `/api/game/${id}/action`, { ply: 0, code: 'd2d4' });
    expect(moved).toMatchObject({ status: 200, json: { game: { ply: 1, toMove: 'b', v: 2 } } });
    expect((await call('POST', `/api/game/${id}/draw`, { action: 'offer' })).json.game.drawOffer).toBe('w');
    who = userCtx('bob');
    expect((await call('POST', `/api/game/${id}/draw`, { action: 'decline' })).json.game.drawOffer).toBeNull();
    expect((await call('POST', `/api/game/${id}/resign`)).json.game).toMatchObject({ status: 'over', result: '1-0', termination: 'resign' });
    expect((await call('POST', `/api/game/${id}/rematch`, { action: 'offer' })).json.game.rematchOffer).toBe('b');
    who = userCtx('alice');
    const re = await call('POST', `/api/game/${id}/rematch`, { action: 'accept' });
    expect(re.json.gameId).toMatch(/^[a-z0-9]{10}$/);
    expect(re.json.game.rematch).toBe(re.json.gameId);
    expect((await call('POST', `/api/game/${re.json.gameId}/abort`)).json.game.termination).toBe('aborted');
  });

  it('a refusal carries the game; other errors are the usual shape', async () => {
    who = userCtx('bob');
    const turn = await call('POST', `/api/game/${id}/action`, { ply: 0, code: 'd7d5' });
    expect(turn.status).toBe(409);
    expect(turn.json.error).toEqual({ code: 'not-your-turn', message: 'It isn\'t your turn.' });
    expect(turn.json.game).toMatchObject({ id, ply: 0 });
    expect(await call('POST', `/api/game/${id}/promo`, { ply: 0, pieces: 'q' })).toMatchObject({ status: 409, json: { error: { code: 'stale' }, game: { id } } });
    expect(await call('GET', '/api/game/nosuchgame')).toMatchObject({ status: 404, json: { error: { code: 'not-found' } } });
    expect(await call('GET', '/api/game/Not_An_Id')).toMatchObject({ status: 400, json: { error: { code: 'bad-id' } } });
    expect(await call('POST', `/api/game/${id}/action`, { ply: 0, code: 'zz' })).toMatchObject({ status: 400, json: { error: { code: 'bad-code' } } });
    who = {};
    expect(await call('POST', `/api/game/${id}/resign`)).toMatchObject({ status: 401, json: { error: { code: 'login' } } });
    expect((await call('GET', `/api/game/${id}`)).status).toBe(200);
  });

  it('rate-limits a player who floods the server', async () => {
    who = userCtx('bob');
    let last = 0;
    for (let i = 0; i < 31; i++) last = (await call('POST', `/api/game/${id}/draw`, { action: 'decline' })).status;
    expect(last).toBe(429);
  });
});
