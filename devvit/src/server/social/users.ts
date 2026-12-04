// Who the players are: profiles, the name index, settings and progress, and /api/me.
import { need, needUser, type Ctx, type Deps } from '../core/deps.js';
import { commit, rateLimit, retry } from '../core/http.js';
import type { Mode, PlayerRef } from '../../shared/game.js';
import {
  PROGRESS_MAX_BYTES, SETTINGS_MAX_BYTES, SETTINGS_SCHEMA,
  type GameSettings, type MeResponse, type Profile, type Progress,
} from '../../shared/social.js';
import { K, POOLS } from './keys.js';
import { ratingOf } from './ratings.js';
import { readStats } from './history.js';
import { achievementsSummary } from './achievements.js';

/** Creates or refreshes the caller's profile, name index entry and place in `users`. Call on every /api/me. */
export async function touchUser(deps: Deps, ctx: Ctx): Promise<Profile> {
  needUser(ctx);
  const id = ctx.userId, name = ctx.username, now = deps.now();
  const key = K.user(id);
  const [oldName, firstSeenText] = await deps.redis.hMGet(key, ['name', 'firstSeen']);
  const firstSeen = Number(firstSeenText) || now;
  await deps.redis.hSet(key, { name, firstSeen: String(firstSeen), lastSeen: String(now) });
  // Reddit names don't change, but if one ever did, the old name must stop finding this account
  if (oldName && oldName.toLowerCase() !== name.toLowerCase()) {
    if (await deps.redis.hGet(K.names, oldName.toLowerCase()) === id) await deps.redis.hDel(K.names, [oldName.toLowerCase()]);
  }
  await deps.redis.hSet(K.names, { [name.toLowerCase()]: id });
  await deps.redis.zAdd(K.users, { member: id, score: now });
  // A visit proves the account exists: the purge needn't ask Reddit about it for a while
  await deps.redis.zAdd(K.checked, { member: id, score: now });
  return { id, name, firstSeen, lastSeen: now };
}

/** A stored profile, or undefined */
export async function profileOf(deps: Deps, userId: string): Promise<Profile | undefined> {
  const [name, firstSeen, lastSeen] = await deps.redis.hMGet(K.user(userId), ['name', 'firstSeen', 'lastSeen']);
  if (!name) return undefined;
  return { id: userId, name, firstSeen: Number(firstSeen) || 0, lastSeen: Number(lastSeen) || 0 };
}

/** Contract: a player as a game records them (name, and rating and provisional in the game's pool) */
export async function playerRef(deps: Deps, userId: string, mode: Mode): Promise<PlayerRef> {
  let name = await deps.redis.hGet(K.user(userId), 'name');
  if (!name && deps.reddit.getUserById) {
    // Someone challenged by name who hasn't opened the app yet: ask Reddit, store nothing
    try { name = (await deps.reddit.getUserById(userId))?.username; } catch (error) { deps.log('getUserById failed', userId, error); }
  }
  const { rating, provisional } = await ratingOf(deps, userId, mode);
  return { id: userId, name: name || '[unknown]', rating, provisional };
}

const USERNAME = /^[A-Za-z0-9_-]{3,20}$/;

/** "u/Name", "/u/Name" or "Name" -> "Name", or undefined if it can't be a Reddit username */
export function cleanUsername(text: unknown): string | undefined {
  if (typeof text !== 'string') return undefined;
  const name = text.trim().replace(/^\/?u\//i, '');
  return USERNAME.test(name) ? name : undefined;
}

/** Contract: known players first (no Reddit call), then Reddit. Nothing is stored about someone found on Reddit. */
export async function findUserByName(deps: Deps, username: string): Promise<{ id: string; name: string } | undefined> {
  const name = cleanUsername(username);
  if (!name) return undefined;
  const id = await deps.redis.hGet(K.names, name.toLowerCase());
  if (id) return { id, name: (await deps.redis.hGet(K.user(id), 'name')) || name };
  if (!deps.reddit.getUserByUsername) return undefined;
  try {
    const user = await deps.reddit.getUserByUsername(name);
    return user ? { id: user.id, name: user.username } : undefined;
  } catch (error) {
    deps.log('getUserByUsername failed', name, error);
    return undefined;
  }
}

/** Only players who have used the app (for profiles and histories) */
export async function knownUserByName(deps: Deps, username: string): Promise<{ id: string; name: string } | undefined> {
  const name = cleanUsername(username);
  if (!name) return undefined;
  const id = await deps.redis.hGet(K.names, name.toLowerCase());
  if (!id) return undefined;
  return { id, name: (await deps.redis.hGet(K.user(id), 'name')) || name };
}

// ---------- Settings ----------

const bytes = (text: string) => new TextEncoder().encode(text).length;

/** Checks a settings object against SETTINGS_SCHEMA; throws a 400 naming the first bad key */
export function validateSettings(input: unknown): GameSettings {
  need(input && typeof input === 'object' && !Array.isArray(input), 400, 'bad-settings', 'Settings must be an object.');
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    const rule = (SETTINGS_SCHEMA as Record<string, unknown>)[key];
    need(rule !== undefined, 400, 'bad-settings', `Unknown setting "${key.slice(0, 40)}".`);
    const ok = rule === 'boolean' ? typeof value === 'boolean' : (rule as readonly unknown[]).includes(value);
    need(ok, 400, 'bad-settings', `That value isn't allowed for "${key}".`);
    out[key] = value;
  }
  return out as GameSettings;
}

function parseObject(text: string | undefined): Record<string, unknown> {
  if (!text) return {};
  try {
    const value = JSON.parse(text);
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch { return {}; }
}

export async function getSettings(deps: Deps, userId: string): Promise<GameSettings> {
  // Re-validate on the way out, dropping anything a later version no longer allows
  const stored = parseObject(await deps.redis.hGet(K.user(userId), 'settings'));
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(stored)) {
    try { Object.assign(out, validateSettings({ [key]: value })); } catch { /* dropped */ }
  }
  return out as GameSettings;
}

/** PUT /api/me/settings: changes the given settings, keeps the rest */
export async function saveSettings(deps: Deps, ctx: Ctx, input: { settings?: unknown }): Promise<{ settings: GameSettings }> {
  needUser(ctx);
  await rateLimit(deps, ctx.userId, 'settings', 30, 60);
  const changes = validateSettings(input.settings);
  const key = K.user(ctx.userId);
  return retry(async () => {
    const tx = await deps.redis.watch(key);
    const merged = { ...(await getSettings(deps, ctx.userId)), ...changes };
    const text = JSON.stringify(merged);
    need(bytes(text) <= SETTINGS_MAX_BYTES, 413, 'too-big', 'Those settings are too big to save.');
    await tx.multi();
    await tx.hSet(key, { settings: text });
    await commit(tx);
    return { settings: merged };
  });
}

// ---------- Progress ----------

const MAX_DEPTH = 8;
const MAX_KEY = 100;

/** Checks a progress patch is plain JSON with sensible keys; throws a 400 otherwise */
export function validateProgress(input: unknown, depth = 0): Progress {
  need(input && typeof input === 'object' && !Array.isArray(input), 400, 'bad-progress', 'Progress must be an object.');
  need(depth < MAX_DEPTH, 400, 'bad-progress', 'Progress is nested too deeply.');
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    need(key.length > 0 && key.length <= MAX_KEY && key !== '__proto__', 400, 'bad-progress', 'Progress has a key that isn\'t allowed.');
    if (value && typeof value === 'object' && !Array.isArray(value)) validateProgress(value, depth + 1);
    else need(value === null || ['string', 'number', 'boolean'].includes(typeof value) || Array.isArray(value), 400, 'bad-progress', 'Progress holds a value that isn\'t allowed.');
    if (typeof value === 'number') need(Number.isFinite(value), 400, 'bad-progress', 'Progress holds a value that isn\'t allowed.');
  }
  return input as Progress;
}

/**
 * Merges a patch into stored progress, key by key and into nested objects, so a device that
 * only knows about some puzzles adds them without removing the ones another device solved.
 * Arrays and plain values replace; null removes the key.
 */
export function mergeProgress(base: Progress, patch: Progress): Progress {
  const out: Progress = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) delete out[key];
    else if (value && typeof value === 'object' && !Array.isArray(value)) {
      const current = out[key];
      const inner = current && typeof current === 'object' && !Array.isArray(current) ? current as Progress : {};
      out[key] = mergeProgress(inner, value as Progress);
    } else out[key] = value;
  }
  return out;
}

export async function getProgress(deps: Deps, userId: string): Promise<Progress> {
  return parseObject(await deps.redis.hGet(K.user(userId), 'progress'));
}

/** PUT /api/me/progress: the body is the patch (or { progress: patch }) */
export async function saveProgress(deps: Deps, ctx: Ctx, input: Record<string, unknown>): Promise<{ progress: Progress }> {
  needUser(ctx);
  await rateLimit(deps, ctx.userId, 'progress', 60, 60);
  const only = Object.keys(input);
  const patch = validateProgress(only.length === 1 && only[0] === 'progress' ? input.progress : input);
  need(bytes(JSON.stringify(patch)) <= PROGRESS_MAX_BYTES, 413, 'too-big', 'That progress is too big to save.');
  const key = K.user(ctx.userId);
  return retry(async () => {
    const tx = await deps.redis.watch(key);
    const merged = mergeProgress(await getProgress(deps, ctx.userId), patch);
    const text = JSON.stringify(merged);
    need(bytes(text) <= PROGRESS_MAX_BYTES, 413, 'too-big', 'There is too much progress to save. Clear some old puzzles and try again.');
    await tx.multi();
    await tx.hSet(key, { progress: text });
    await commit(tx);
    return { progress: merged };
  });
}

// ---------- /api/me ----------

type Part = (deps: Deps, userId: string) => Promise<unknown>;
/** What /api/me gathers from the other areas. The integrator sets these with setMeParts(). */
export interface MeParts {
  activeGamesOf?: Part;     // game area
  challengesOf?: Part;      // match area
  queueStateOf?: Part;      // match area
  dailyStateOf?: Part;      // daily area
}
let meParts: MeParts = {};
export function setMeParts(parts: MeParts): void { meParts = { ...meParts, ...parts }; }

async function part(deps: Deps, fn: Part | undefined, userId: string, what: string): Promise<unknown> {
  if (!fn) return null;
  // One area failing must not stop the app from starting
  try { return (await fn(deps, userId)) ?? null; } catch (error) { deps.log('me part failed', what, error); return null; }
}

/** What the client needs to know about the operator's settings */
export function publicConfig(deps: Deps): Record<string, unknown> {
  const c = deps.config;
  return {
    challengeMessages: c.challengeMessages,
    rankedMinAccountAgeDays: c.rankedMinAccountAgeDays,
    offerComputerAfterSeconds: c.offerComputerAfterSeconds,
  };
}

/** GET /api/me: the app's start-up call */
export async function getMe(deps: Deps, ctx: Ctx): Promise<MeResponse> {
  const config = publicConfig(deps);
  if (!ctx.userId || !ctx.username) return { user: null, config };
  const user = await touchUser(deps, ctx);
  const id = user.id;
  const [ratings, stats, settings, progress, achievements, activeGames, challenges, queue, daily] = await Promise.all([
    Promise.all(POOLS.map(pool => ratingOf(deps, id, pool))).then(([live, corr]) => ({ live, corr })),
    deps.redis.hGetAll(K.stats(id)).then(readStats),
    getSettings(deps, id),
    getProgress(deps, id),
    achievementsSummary(deps, id),
    part(deps, meParts.activeGamesOf, id, 'activeGames'),
    part(deps, meParts.challengesOf, id, 'challenges'),
    part(deps, meParts.queueStateOf, id, 'queue'),
    part(deps, meParts.dailyStateOf, id, 'daily'),
  ]);
  return { user, ratings, stats, settings, progress, achievements, activeGames, challenges, queue, daily, config };
}

