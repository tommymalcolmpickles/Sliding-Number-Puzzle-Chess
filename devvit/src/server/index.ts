// The server: one Hono app, the real Devvit services wired into Deps, and every area's
// endpoints registered. This is the ONLY file that imports @devvit/web/server; every area
// gets its services through deps() so its tests can use the in-memory fakes instead.
//
// Devvit runs this bundle (CommonJS, built by @devvit/start's Vite plugin) as a serverless
// Node process. Each request arrives through Devvit's createServer, which puts the request's
// context (user, post, subreddit) in AsyncLocalStorage; `context` below reads it.
import { AsyncLocalStorage } from 'node:async_hooks';
import { Hono, type Context } from 'hono';
import { serve } from '@hono/node-server';
import { context, createServer, getServerPort, realtime, reddit, redis, scheduler, settings } from '@devvit/web/server';
import type { SettingsValidationRequest } from '@devvit/web/shared';

import type { Config, Ctx, Deps } from './core/deps.js';
import { DEFAULT_CONFIG } from './core/deps.js';
import { readConfig, validateSetting } from './core/config.js';
import { reply } from './core/http.js';

import { register as registerGame } from './game/index.js';
import { register as registerMatch, cleanupMatchmaking, challengesOf, queueStateOf, forgetMatchmaking } from './match/index.js';
import { register as registerSocial, setMeParts, setGameReader, onForgetUser } from './social/index.js';
import { register as registerDaily } from './daily/index.js';
import { register as registerPosts } from './posts/index.js';
import { sweepDeadlines, getGame, activeGamesOf, forgetPlayer } from './game/service.js';

// ---- Deps for one request

/**
 * The settings, read at most every 30 s per subreddit: a settings read is a plugin call, and a
 * moderator's change showing up half a minute later is fine. Keyed by subreddit in case one
 * process ever serves more than one installation.
 */
const CONFIG_TTL_MS = 30_000;
const configCache = new Map<string, { config: Config; at: number }>();

async function currentConfig(): Promise<Config> {
  const key = context.subredditId ?? '';
  const cached = configCache.get(key);
  if (cached && Date.now() - cached.at < CONFIG_TTL_MS) return cached.config;
  let config: Config;
  try {
    config = readConfig(await settings.getAll<Record<string, unknown>>());
  } catch (error) {
    // Never fail a request over settings: the defaults are safe
    console.error('settings could not be read', error);
    config = cached?.config ?? DEFAULT_CONFIG;
  }
  configCache.set(key, { config, at: Date.now() });
  return config;
}

function realDeps(config: Config): Deps {
  return {
    // Assigning the real clients here is the compile-time proof that they satisfy RedisLike,
    // RealtimeLike, RedditLike and SchedulerLike (core/deps.ts).
    redis,
    realtime,
    reddit,
    scheduler,
    now: Date.now,
    random: Math.random,
    log: (...args: unknown[]) => console.log(...args),
    config,
  };
}

/** Each request's Deps (with that moment's settings), set by the middleware below */
const requestDeps = new AsyncLocalStorage<Deps>();
const deps = (): Deps => requestDeps.getStore() ?? realDeps(DEFAULT_CONFIG);

/** Who is calling. Never from the request body: /api/ is reachable by anyone. */
function ctx(_c: Context): Ctx {
  return {
    userId: context.userId,
    username: context.username,
    postId: context.postId,
    subredditName: context.subredditName,
    postData: context.postData as Record<string, unknown> | undefined,
  };
}

// ---- The app

const app = new Hono();

app.use('*', async (_c, next) => {
  const config = await currentConfig();
  await requestDeps.run(realDeps(config), next);
});

// Cross-area hooks (the "for the integrator" notes in social/index.ts and match/index.ts)
setMeParts({ activeGamesOf, challengesOf, queueStateOf });
setGameReader(getGame);
onForgetUser((d, userId) => forgetMatchmaking(d, userId));
// A deleted account's games: those in progress end, and every game shows "[deleted]" for the name
onForgetUser((d, userId, info) => forgetPlayer(d, userId, info));

registerGame(app, deps, ctx);
registerMatch(app, deps, ctx);
registerSocial(app, deps, ctx);
registerDaily(app, deps, ctx);
registerPosts(app, deps, ctx);

// Every minute (devvit.json scheduler.tasks): end games whose clock ran out, tidy the queue
// and the lobby. Each step runs even if the other fails.
app.post('/internal/cron/minute', c => reply(c, async () => {
  const d = deps();
  const out: Record<string, unknown> = {};
  try { out.timedOut = await sweepDeadlines(d); } catch (error) { d.log('sweepDeadlines failed', error); out.sweepFailed = true; }
  try { await cleanupMatchmaking(d); } catch (error) { d.log('cleanupMatchmaking failed', error); out.cleanupFailed = true; }
  return out;
}));

// The settings form asks these before saving a value (devvit.json settings validationEndpoint)
for (const [path, name] of [
  ['daily-start', 'dailyStart'],
  ['messages-per-day', 'challengeMessagesPerDay'],
  ['account-age', 'rankedMinAccountAgeDays'],
  ['offer-computer', 'offerComputerAfterSeconds'],
] as const) {
  app.post(`/internal/settings/${path}`, async c => {
    let value: unknown;
    try { value = (await c.req.json<SettingsValidationRequest<unknown>>()).value; } catch { value = undefined; }
    return c.json(validateSetting(name, value));
  });
}

app.notFound(c => c.json({ error: { code: 'not-found', message: 'There is nothing here.' } }, 404));
app.onError((error, c) => {
  console.error(error);
  return c.json({ error: { code: 'server', message: 'Something went wrong. Try again.' } }, 500);
});

serve({ fetch: app.fetch, createServer, port: getServerPort() });
