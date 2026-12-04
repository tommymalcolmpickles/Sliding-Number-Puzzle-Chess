// Elo ratings, one pool per mode (live, correspondence).
//
// A player's rating lives in their own stats hash (st:<id>, fields `<pool>.r`, `<pool>.n`
// rated games, `<pool>.last` last rated game). Keeping it there, rather than only in the
// pool's sorted set, means the transaction that rates a game watches just the two players'
// own keys: watching the shared r:<pool> would make every game in the pool collide with
// every other. r:<pool> and lb:<pool> are indexes written in the same transaction.
import type { Deps } from '../core/deps.js';
import type { Mode } from '../../shared/game.js';
import { PROVISIONAL_GAMES, RATING_FLOOR, START_RATING, type Rating } from '../../shared/social.js';
import { K } from './keys.js';

/** How far one game moves a rating: fast while provisional, slower once established, slowest at the top */
export function kFactor(rating: number, ratedGames: number): number {
  if (ratedGames < PROVISIONAL_GAMES) return 40;
  return rating >= 2000 ? 16 : 24;
}

/** The score a player rated `a` is expected to make against one rated `b` (0..1) */
export function expected(a: number, b: number): number {
  return 1 / (1 + Math.pow(10, (b - a) / 400));
}

export interface RatingSide { rating: number; games: number }
export interface RatingOutcome { before: number; after: number; change: number }

/**
 * Rates one game. `score` is White's: 1, 0.5 or 0. Each player uses their own K, so a game
 * between a provisional and an established player is not zero-sum (that is the point: the
 * newcomer finds their level quickly without shaking the established rating much).
 */
export function rateGame(white: RatingSide, black: RatingSide, score: 0 | 0.5 | 1): { w: RatingOutcome; b: RatingOutcome } {
  const one = (me: RatingSide, them: RatingSide, s: number): RatingOutcome => {
    const delta = Math.round(kFactor(me.rating, me.games) * (s - expected(me.rating, them.rating)));
    const after = Math.max(RATING_FLOOR, me.rating + delta);
    return { before: me.rating, after, change: (after - me.rating) || 0 };
  };
  return { w: one(white, black, score), b: one(black, white, 1 - score) };
}

/** A player's rating in a pool, from their stats hash (or the fields of it) */
export function readRating(fields: Record<string, string | null | undefined>, pool: Mode): Rating {
  const rating = Number(fields[`${pool}.r`]) || START_RATING;
  const games = Number(fields[`${pool}.n`]) || 0;
  return { rating, games, provisional: games < PROVISIONAL_GAMES };
}

/** Contract (DESIGN.md): rating, provisional, games for a pool */
export async function ratingOf(deps: Deps, userId: string, mode: Mode): Promise<Rating> {
  const [r, n] = await deps.redis.hMGet(K.stats(userId), [`${mode}.r`, `${mode}.n`]);
  return readRating({ [`${mode}.r`]: r, [`${mode}.n`]: n }, mode);
}

/**
 * The rating changes a finished rated game caused, once it has been filed (undefined before
 * that, and for unrated or aborted games). The game area owns g:<id>; it can read this after
 * emitGameEnded() returns and put it on the snapshot's `ratingChange`.
 */
export async function ratingChangeOf(deps: Deps, gameId: string): Promise<{ w: number; b: number } | undefined> {
  const value = await deps.redis.get(K.ratingChange(gameId));
  if (!value || value === '-') return undefined;
  const [w, b] = value.split(',').map(Number);
  return Number.isFinite(w) && Number.isFinite(b) ? { w, b } : undefined;
}
