import { beforeEach, describe, expect, it } from 'vitest';
import { Hono } from 'hono';
import { makeDeps, userCtx, type TestDeps } from '../testing/fakes.js';
import type { Ctx } from '../core/deps.js';
import { clearHandlers } from '../core/events.js';
import { register } from './index.js';
import { clearForgetHandlers } from './purge.js';

describe('social routes', () => {
  let deps: TestDeps, app: Hono, who: Ctx;
  beforeEach(() => {
    deps = makeDeps();
    clearHandlers();
    clearForgetHandlers();
    who = userCtx('alice');
    app = new Hono();
    register(app, () => deps, () => who);
  });

  const call = async (method: string, path: string, body?: unknown) => {
    const res = await app.request(path, { method, ...(body ? { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } } : {}) });
    return { status: res.status, json: await res.json() as any };
  };

  it('serves the area\'s endpoints', async () => {
    expect((await call('GET', '/api/me')).json.user.name).toBe('alice');
    expect((await call('PUT', '/api/me/settings', { settings: { layout: 'focus' } })).json.settings).toEqual({ layout: 'focus' });
    expect((await call('PUT', '/api/me/settings', { settings: { layout: 'neon' } }))).toMatchObject({ status: 400, json: { error: { code: 'bad-settings' } } });
    expect((await call('PUT', '/api/me/progress', { coachSeen: '1' })).json.progress).toEqual({ coachSeen: '1' });
    expect((await call('GET', '/api/leaderboard?board=live&around=1')).json).toMatchObject({ board: 'live', top: [], me: null });
    expect((await call('GET', '/api/profile/alice')).json.profile.name).toBe('alice');
    expect((await call('GET', '/api/games')).json).toEqual({ games: [] });
    expect((await call('GET', '/api/achievements')).json.all.length).toBeGreaterThan(25);
    expect((await call('POST', '/internal/cron/purge')).json).toMatchObject({ dropped: 0, checked: 0, removed: 0 });
    expect((await call('POST', '/api/me/forget')).json).toEqual({ ok: true });
    expect((await call('GET', '/api/profile/alice')).status).toBe(404);
  });

  it('logged out', async () => {
    who = {};
    expect((await call('GET', '/api/me')).json.user).toBeNull();
    expect((await call('POST', '/api/me/forget')).status).toBe(401);
    expect((await call('PUT', '/api/me/settings', { settings: {} })).status).toBe(401);
  });
});
