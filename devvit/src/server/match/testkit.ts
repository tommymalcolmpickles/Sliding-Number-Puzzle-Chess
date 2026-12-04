// Test helpers for the match area: a stand-in for the game and social functions matchmaking
// borrows (MatchApi), and a counter of Redis calls (to show pairing doesn't scan the queue).
import type { Deps, RedisLike } from '../core/deps.js';
import type { GameSnapshot, GameSpec, Mode } from '../../shared/game.js';
import { K, type MatchApi, type Ticket } from './common.js';

export interface FakeApi extends MatchApi {
  games: (GameSnapshot & { spec: GameSpec })[];
  /** userId -> rating (both pools), or `${userId}:${mode}` -> rating for one pool */
  ratings: Map<string, number>;
  /** Accounts that have opened the app */
  used: Set<string>;
  /** Make the next createGame throw */
  failNext: boolean;
  /** Every playerRef call, for checking which pool was asked */
  refs: { userId: string; mode: Mode }[];
  end(gameId: string): void;
}

export function fakeApi(): FakeApi {
  const api: FakeApi = {
    games: [], ratings: new Map(), used: new Set(), failNext: false, refs: [],
    async createGame(deps, spec) {
      if (api.failNext) { api.failNext = false; throw new Error('createGame failed'); }
      const [p, q] = spec.players;
      const whiteFirst = spec.white ? spec.white === p.id : deps.random() < 0.5;
      const now = deps.now();
      const game = {
        id: `game${api.games.length + 1}`, v: 1, code: '', mode: spec.mode, tc: spec.tc, rated: spec.rated,
        white: whiteFirst ? p : q, black: whiteFirst ? q : p, status: 'active', toMove: 'w', ply: 0,
        clock: { w: 0, b: 0 }, clockAt: now, running: null, drawOffer: null, createdAt: now, now, spec,
      } as GameSnapshot & { spec: GameSpec };
      api.games.push(game);
      return game;
    },
    async activeGamesOf(_deps, userId) {
      return api.games.filter(g => g.status !== 'over' && (g.white.id === userId || g.black.id === userId));
    },
    async playerRef(_deps, userId, mode) {
      api.refs.push({ userId, mode });
      const rating = api.ratings.get(`${userId}:${mode}`) ?? api.ratings.get(userId) ?? 1200;
      return { id: userId, name: userId.replace(/^t2_/, ''), rating, provisional: false };
    },
    async findUserByName(deps, username) {
      const user = await deps.reddit.getUserByUsername?.(username.replace(/^\/?u\//i, ''));
      return user ? { id: user.id, name: user.username } : undefined;
    },
    async hasUsedApp(_deps, userId) { return api.used.has(userId); },
    end(gameId) {
      const game = api.games.find(g => g.id === gameId);
      if (game) game.status = 'over';
    },
  };
  return api;
}

/** All games a player is in */
export const gamesWith = (api: FakeApi, userId: string) => api.games.filter(g => g.white.id === userId || g.black.id === userId);

/** Wraps deps.redis so every command (transactions included) is counted */
export function countCalls(deps: Deps): { count: () => number; reset: () => void } {
  let calls = 0;
  const real = deps.redis;
  const wrap = <T extends object>(target: T): T => new Proxy(target, {
    get(obj, prop, receiver) {
      const value = Reflect.get(obj, prop, receiver);
      if (typeof value !== 'function') return value;
      return (...args: unknown[]) => {
        calls++;
        const result = value.apply(obj, args);
        return prop === 'watch' ? (result as Promise<object>).then(tx => wrap(tx)) : result;
      };
    },
  });
  (deps as { redis: RedisLike }).redis = wrap(real);
  return { count: () => calls, reset: () => { calls = 0; } };
}

/** Puts a ticket in a queue exactly as join does, without trying to pair it (to build big queues fast) */
export async function seedTicket(deps: Deps, ticket: Ticket): Promise<void> {
  await deps.redis.set(K.ticket(ticket.id), JSON.stringify(ticket));
  await deps.redis.zAdd(K.queue(ticket.tc, ticket.rated), { member: ticket.id, score: ticket.joinedAt });
  await deps.redis.zAdd(K.queueByRating(ticket.tc, ticket.rated), { member: ticket.id, score: ticket.rating });
  await deps.redis.zAdd(K.seen, { member: ticket.id, score: ticket.lastSeen });
}
