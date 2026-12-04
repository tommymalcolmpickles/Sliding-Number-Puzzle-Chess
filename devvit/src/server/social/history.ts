// Stats counters (st:<userId>), the per-player game history (u:<userId>:games), and the
// endpoints that read them: GET /api/games and GET /api/profile/:username.
//
// st:<userId> fields, per pool p (live | corr):
//   p.games p.wins p.losses p.draws   every finished game in the pool, rated or not
//   p.streak p.best                    wins in a row now, and the longest run
//   p.wg p.ww p.bg p.bw                games and wins as White and as Black
//   p.r p.n p.last p.peak              rating, rated games, last rated game (ms), highest rating
// and across both pools: all.games all.wins all.losses all.draws all.streak all.best,
// plus tc.<timeControl> = games finished at that time control.
import { ApiError, need, type Ctx, type Deps } from '../core/deps.js';
import { rateLimit } from '../core/http.js';
import { CORR_CONTROLS, LIVE_CONTROLS, type GameSnapshot, type Mode, type Side } from '../../shared/game.js';
import type { GameListItem, GameListPlayer, GamesResponse, PoolStats, ProfileResponse, Stats } from '../../shared/social.js';
import { K, POOLS } from './keys.js';
import { ratingChangeOf, readRating } from './ratings.js';
import { knownUserByName } from './users.js';

const n = (fields: Record<string, string>, key: string) => Number(fields[key]) || 0;

function readPool(fields: Record<string, string>, p: Mode): PoolStats {
  return {
    games: n(fields, `${p}.games`), wins: n(fields, `${p}.wins`), losses: n(fields, `${p}.losses`), draws: n(fields, `${p}.draws`),
    streak: n(fields, `${p}.streak`), bestStreak: n(fields, `${p}.best`),
    white: { games: n(fields, `${p}.wg`), wins: n(fields, `${p}.ww`) },
    black: { games: n(fields, `${p}.bg`), wins: n(fields, `${p}.bw`) },
    peak: n(fields, `${p}.peak`) || readRating(fields, p).rating,
  };
}

/** The stats hash as the client sees it */
export function readStats(fields: Record<string, string>): Stats {
  const controls: Stats['controls'] = {};
  for (const tc of [...LIVE_CONTROLS, ...CORR_CONTROLS]) if (fields[`tc.${tc}`]) controls[tc] = n(fields, `tc.${tc}`);
  return {
    live: readPool(fields, 'live'),
    corr: readPool(fields, 'corr'),
    all: {
      games: n(fields, 'all.games'), wins: n(fields, 'all.wins'), losses: n(fields, 'all.losses'), draws: n(fields, 'all.draws'),
      streak: n(fields, 'all.streak'), bestStreak: n(fields, 'all.best'),
    },
    controls,
  };
}

/**
 * The new values of a player's counters after one finished game (a plain function of the
 * old hash, so the caller can write them inside its transaction). `score` is the player's
 * own: 1, 0.5 or 0.
 */
export function statsAfterGame(fields: Record<string, string>, game: { mode: Mode; tc: string }, side: Side, score: number): Record<string, string> {
  const p = game.mode, out: Record<string, number> = {};
  const bump = (key: string) => { out[key] = n(fields, key) + 1; };
  for (const scope of [p, 'all']) {
    bump(`${scope}.games`);
    bump(`${scope}.${score === 1 ? 'wins' : score === 0 ? 'losses' : 'draws'}`);
    const streak = score === 1 ? n(fields, `${scope}.streak`) + 1 : 0;
    out[`${scope}.streak`] = streak;
    out[`${scope}.best`] = Math.max(streak, n(fields, `${scope}.best`));
  }
  bump(`${p}.${side}g`);
  if (score === 1) bump(`${p}.${side}w`);
  bump(`tc.${game.tc}`);
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, String(v)]));
}

// ---------- Reading games ----------

type GameReader = (deps: Deps, id: string) => Promise<GameSnapshot | undefined>;
let readGame: GameReader | undefined;
/** The integrator passes the game area's getGame here (tests pass a fake) */
export function setGameReader(reader: GameReader): void { readGame = reader; }

const listPlayer = (p: GameSnapshot['white']): GameListPlayer => ({ name: p.name, rating: p.rating, provisional: p.provisional });

async function listItem(deps: Deps, id: string): Promise<GameListItem | undefined> {
  if (!readGame) return undefined;
  let game: GameSnapshot | undefined;
  try { game = await readGame(deps, id); } catch (error) { deps.log('getGame failed', id, error); }
  if (!game) return undefined;
  const ratingChange = game.ratingChange ?? (game.rated ? await ratingChangeOf(deps, id) : undefined);
  return {
    id: game.id, mode: game.mode, tc: game.tc, rated: game.rated,
    white: listPlayer(game.white), black: listPlayer(game.black),
    result: game.result ?? '*', termination: game.termination,
    ...(ratingChange ? { ratingChange } : {}),
    endedAt: game.endedAt, plies: game.ply, code: game.code,
  };
}

export const PAGE_MAX = 50;

/**
 * A player's finished games, newest first. `before` is a game id from a previous page (the
 * `next` it returned). Ranks are read in ascending order and reversed here, which reads the
 * same on every Redis (a reversed by-score range takes its bounds the other way round).
 */
export async function gamesOf(deps: Deps, userId: string, options: { before?: string; limit?: number } = {}): Promise<GamesResponse> {
  const limit = Math.max(1, Math.min(PAGE_MAX, Math.floor(options.limit ?? 20) || 20));
  const key = K.history(userId);
  let end: number; // the rank just past the newest game on this page
  if (options.before) {
    const rank = await deps.redis.zRank(key, options.before);
    if (rank === undefined) return { games: [] };
    end = rank;
  } else end = await deps.redis.zCard(key);
  if (end <= 0) return { games: [] };
  const start = Math.max(0, end - limit);
  const ids = (await deps.redis.zRange(key, start, end - 1)).map(m => m.member).reverse();
  const games = (await Promise.all(ids.map(id => listItem(deps, id)))).filter((g): g is GameListItem => !!g);
  return start > 0 ? { games, next: ids[ids.length - 1] } : { games };
}

/** GET /api/games?user=&before=&limit= (no user = the caller) */
export async function listGames(deps: Deps, ctx: Ctx, query: { user?: string; before?: string; limit?: string }): Promise<GamesResponse> {
  if (ctx.userId) await rateLimit(deps, ctx.userId, 'games', 60, 60);
  let userId: string;
  if (query.user) {
    const found = await knownUserByName(deps, query.user);
    if (!found) throw new ApiError(404, 'no-user', 'No games found for that player.');
    userId = found.id;
  } else {
    need(ctx.userId, 401, 'login', 'Log in to Reddit to see your games.');
    userId = ctx.userId;
  }
  need(query.before === undefined || /^[a-z0-9]{1,40}$/.test(query.before), 400, 'bad-input', 'That page link is damaged.');
  const limit = query.limit === undefined ? undefined : Number(query.limit);
  need(limit === undefined || (Number.isInteger(limit) && limit >= 1), 400, 'bad-input', 'The number of games must be a whole number.');
  return gamesOf(deps, userId, { before: query.before, limit });
}

/** GET /api/profile/:username */
export async function getProfile(deps: Deps, ctx: Ctx, username: string): Promise<ProfileResponse> {
  if (ctx.userId) await rateLimit(deps, ctx.userId, 'profile', 60, 60);
  const found = await knownUserByName(deps, username);
  if (!found) throw new ApiError(404, 'no-user', 'That player hasn\'t played here yet.');
  const [user, fields, unlocked, recent] = await Promise.all([
    deps.redis.hMGet(K.user(found.id), ['name', 'firstSeen']),
    deps.redis.hGetAll(K.stats(found.id)),
    deps.redis.hGetAll(K.achievements(found.id)),
    gamesOf(deps, found.id, { limit: 10 }),
  ]);
  const ratings = Object.fromEntries(POOLS.map(pool => [pool, readRating(fields, pool)])) as ProfileResponse['ratings'];
  const achievements = Object.entries(unlocked).map(([id, at]) => ({ id, at: Number(at) || 0 })).sort((a, b) => b.at - a.at);
  return {
    profile: { name: user[0] || found.name, firstSeen: Number(user[1]) || 0 },
    ratings, stats: readStats(fields), achievements, recentGames: recent.games,
  };
}
