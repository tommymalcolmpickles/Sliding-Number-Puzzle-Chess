// What the matchmaking modules share: the Redis keys this area owns, the functions it borrows
// from other areas (injected, so tests run without them), validation, and the small removal
// steps that more than one module needs (a queue ticket, a seek).
import { ApiError, need, type Deps } from '../core/deps.js';
import { commit, retry } from '../core/http.js';
import {
  CORR_CONTROLS, LIVE_CONTROLS, LOBBY_CHANNEL,
  type GameSnapshot, type GameSpec, type Mode, type PlayerRef, type TimeControl,
} from '../../shared/game.js';
import {
  CORR_SEEK_DAYS, LIVE_SEEK_IDLE_MINUTES, SEEK_AWAY_SECONDS,
  type LobbyMessage, type SeekView,
} from '../../shared/match.js';

/**
 * The other areas' functions matchmaking calls (signatures from DESIGN.md). The real ones are
 * wired in ./api.ts; tests pass their own. Every endpoint function takes one as its last argument.
 */
export interface MatchApi {
  createGame(deps: Deps, spec: GameSpec): Promise<GameSnapshot>;
  activeGamesOf(deps: Deps, userId: string): Promise<GameSnapshot[]>;
  playerRef(deps: Deps, userId: string, mode: Mode): Promise<PlayerRef>;
  findUserByName(deps: Deps, username: string): Promise<{ id: string; name: string } | undefined>;
  /** Has this account ever opened the app? (Decides how often the app may message them.) */
  hasUsedApp(deps: Deps, userId: string): Promise<boolean>;
}

// ---------- Keys (DESIGN.md lists the first ones; the rest are this area's own) ----------

const flag = (rated: boolean) => (rated ? '1' : '0');

export const K = {
  /** zset userId -> joinedAt: one live queue per time control and rated flag */
  queue: (tc: string, rated: boolean) => `mm:${tc}:${flag(rated)}`,
  /** zset userId -> rating: the same queue indexed by rating, so pairing reads only nearby players */
  queueByRating: (tc: string, rated: boolean) => `mm:${tc}:${flag(rated)}:r`,
  /** string (JSON Ticket): a player's place in a queue. A string, not a hash, so one mGet reads many. */
  ticket: (userId: string) => `mm:t:${userId}`,
  /** zset userId -> lastSeen, across every queue: the clean-up finds stale tickets here */
  seen: 'mm:seen',
  /** string gameId | 'pending', for a minute after a queue match: how the other player's next poll learns of it */
  matched: (userId: string) => `mm:m:${userId}`,

  /** zset seekId -> createdAt (the board, newest last) */
  seeks: 'seeks',
  /** zset seekId -> expiresAt (clean-up order; a live seek's expiry moves when its maker shows up) */
  seekExpiry: 'seeks:exp',
  /** string (JSON Seek) */
  seek: (id: string) => `seek:${id}`,
  /** string seekId: a player's one open seek per mode */
  seekOf: (userId: string, mode: Mode) => `mm:s:${userId}:${mode}`,

  /** string (JSON Challenge) */
  challenge: (id: string) => `ch:${id}`,
  /** zset challengeId -> createdAt, incoming and outgoing */
  challengesOf: (userId: string) => `u:${userId}:ch`,
  /** zset challengeId -> expiresAt */
  challengeExpiry: 'mm:ch:exp',
  /** string challengeId: the open challenge between two players (either direction) */
  challengePair: (a: string, b: string) => `mm:chp:${a < b ? `${a}:${b}` : `${b}:${a}`}`,

  /**
   * hash otherUserId -> 'messaged' | 'declined' | 'blocked': how this player stands towards
   * another. 'messaged': the app has already sent them a message on the other's behalf;
   * 'declined': they turned down a challenge from them (no more messages from that sender);
   * 'blocked': no challenges from them at all, and their seeks are hidden.
   */
  relations: (userId: string) => `mm:rel:${userId}`,
  /** string counter (expires a day after the first): messages sent on this sender's behalf */
  messagesBy: (userId: string) => `mm:pm:s:${userId}`,
  /** string (expires after a day): this player got a message from the app in the last day */
  messagedTo: (userId: string) => `mm:pm:r:${userId}`,
};

/** The rate-limit names this area uses (rl:<name>:<userId>), for forgetting a user */
export const RATE_LIMITS = ['mm-join', 'mm-poll', 'mm-leave', 'seek', 'seek-accept', 'challenge', 'challenge-answer'];

// ---------- Validation ----------

export const isMode = (value: unknown): value is Mode => value === 'live' || value === 'corr';

export function controlFor(mode: Mode, tc: unknown): TimeControl {
  const list: readonly string[] = mode === 'live' ? LIVE_CONTROLS : CORR_CONTROLS;
  need(typeof tc === 'string' && list.includes(tc), 400, 'bad-tc', 'Pick one of the time controls offered.');
  return tc as TimeControl;
}

export function readMode(value: unknown): Mode {
  need(isMode(value), 400, 'bad-mode', 'Pick live or correspondence.');
  return value;
}

export function readBool(value: unknown, name: string): boolean {
  if (value === undefined) return false;
  need(typeof value === 'boolean', 400, 'bad-input', `"${name}" must be true or false.`);
  return value;
}

/** Our ids are 10 characters of [a-z0-9] (core/http.ts newId) */
export function readId(value: unknown, what: string): string {
  need(typeof value === 'string' && /^[a-z0-9]{10}$/.test(value), 400, 'bad-id', `That ${what} id isn't valid.`);
  return value;
}

export function parseJson<T>(text: string | null | undefined): T | undefined {
  if (!text) return undefined;
  try { return JSON.parse(text) as T; } catch { return undefined; }
}

// ---------- Rules shared by several endpoints ----------

/**
 * Ranked play may need an account of a minimum age (config.rankedMinAccountAgeDays). Reddit is
 * only asked when the operator has set an age; if Reddit can't answer we let the player in
 * rather than lock everyone out during an outage.
 */
export async function checkRankedAllowed(deps: Deps, username: string): Promise<void> {
  const days = deps.config.rankedMinAccountAgeDays;
  if (!days || days <= 0 || !deps.reddit.getUserByUsername) return;
  let createdAt: Date | undefined;
  try { createdAt = (await deps.reddit.getUserByUsername(username))?.createdAt; } catch (error) {
    deps.log('ranked age check failed', username, error);
    return;
  }
  if (!createdAt) return;
  const age = (deps.now() - createdAt.getTime()) / 86_400_000;
  if (age < days) {
    throw new ApiError(403, 'too-new', `Ranked games need a Reddit account at least ${days} ${days === 1 ? 'day' : 'days'} old. Play unrated for now.`);
  }
}

/** The caller's live game in progress, if any (a player can't be in two live games) */
export async function liveGameOf(deps: Deps, userId: string, api: MatchApi): Promise<GameSnapshot | undefined> {
  const games = await api.activeGamesOf(deps, userId);
  return games.find(game => game.mode === 'live' && game.status !== 'over');
}

/** Has `userId` blocked `otherId`? */
export async function hasBlocked(deps: Deps, userId: string, otherId: string): Promise<boolean> {
  return (await deps.redis.hGet(K.relations(userId), otherId)) === 'blocked';
}

/** The players `userId` has blocked */
export async function blockedBy(deps: Deps, userId: string): Promise<Set<string>> {
  const all = await deps.redis.hGetAll(K.relations(userId));
  return new Set(Object.keys(all).filter(id => all[id] === 'blocked'));
}

export async function broadcastLobby(deps: Deps, change: LobbyMessage['change'], id: string): Promise<void> {
  const message: LobbyMessage = { t: 'lobby', change, id };
  // The board is a convenience: a failed broadcast must not fail the request (clients also refetch)
  try { await deps.realtime.send(LOBBY_CHANNEL, message); } catch (error) { deps.log('lobby broadcast failed', error); }
}

export async function sendTo(deps: Deps, channel: string, message: unknown): Promise<void> {
  try { await deps.realtime.send(channel, message); } catch (error) { deps.log('realtime send failed', channel, error); }
}

// ---------- Queue tickets ----------

export interface Ticket {
  id: string;
  name: string;
  rating: number;
  provisional: boolean;
  tc: TimeControl;
  rated: boolean;
  joinedAt: number;
  lastSeen: number;
}

/** Removes a player's queue ticket (any queue). `onlyIfStaleBefore`: only if they haven't polled since then. */
export async function removeTicket(deps: Deps, userId: string, onlyIfStaleBefore?: number): Promise<boolean> {
  const key = K.ticket(userId);
  return retry(async () => {
    const tx = await deps.redis.watch(key);
    const ticket = parseJson<Ticket>(await deps.redis.get(key));
    if (ticket && onlyIfStaleBefore !== undefined && ticket.lastSeen >= onlyIfStaleBefore) {
      await tx.unwatch();
      return false;
    }
    await tx.multi();
    if (ticket) {
      await tx.del(key);
      await tx.zRem(K.queue(ticket.tc, ticket.rated), [userId]);
      await tx.zRem(K.queueByRating(ticket.tc, ticket.rated), [userId]);
    }
    await tx.zRem(K.seen, [userId]);
    await commit(tx);
    return Boolean(ticket);
  });
}

// ---------- Seeks ----------

export interface Seek {
  id: string;
  by: string;
  name: string;
  rating: number;
  provisional: boolean;
  mode: Mode;
  tc: TimeControl;
  rated: boolean;
  allowCorr: boolean;
  createdAt: number;
  /** When the maker last showed they were around (made it, or looked at the lobby) */
  lastSeen: number;
}

export function seekExpiresAt(seek: Seek): number {
  return seek.mode === 'live'
    ? seek.lastSeen + LIVE_SEEK_IDLE_MINUTES * 60_000
    : seek.createdAt + CORR_SEEK_DAYS * 86_400_000;
}

export const seekAway = (seek: Seek, now: number): boolean =>
  seek.mode === 'live' && now - seek.lastSeen > SEEK_AWAY_SECONDS * 1000;

export function seekView(seek: Seek, now: number, viewer?: string): SeekView {
  return {
    id: seek.id, mode: seek.mode, tc: seek.tc, rated: seek.rated, allowCorr: seek.allowCorr,
    maker: { id: seek.by, name: seek.name, rating: seek.rating, provisional: seek.provisional },
    createdAt: seek.createdAt, expiresAt: seekExpiresAt(seek),
    mine: viewer === seek.by, away: seekAway(seek, now),
  };
}

/**
 * Removes a seek if it is still there. `when` decides under the lock whether to go ahead (for
 * the clean-up: only if it has really expired). Returns the removed seek.
 */
export async function removeSeek(deps: Deps, id: string, when: (seek: Seek) => boolean = () => true): Promise<Seek | undefined> {
  return retry(async () => {
    const key = K.seek(id);
    const tx0 = await deps.redis.watch(key);
    const seek = parseJson<Seek>(await deps.redis.get(key));
    if (!seek) {
      // Nothing to remove but stray index entries
      await tx0.multi();
      await tx0.zRem(K.seeks, [id]);
      await tx0.zRem(K.seekExpiry, [id]);
      await commit(tx0);
      return undefined;
    }
    await tx0.unwatch();
    // Watch the maker's pointer too, so it is only cleared while it still names this seek
    const pointer = K.seekOf(seek.by, seek.mode);
    const tx = await deps.redis.watch(key, pointer);
    const [again, current] = await deps.redis.mGet([key, pointer]);
    const fresh = parseJson<Seek>(again);
    if (!fresh || !when(fresh)) { await tx.unwatch(); return undefined; }
    await tx.multi();
    await tx.del(key);
    await tx.zRem(K.seeks, [id]);
    await tx.zRem(K.seekExpiry, [id]);
    if (current === id) await tx.del(pointer);
    await commit(tx);
    return fresh;
  });
}

/** Removes the player's open live seek, if any (they've just started a live game) */
export async function removeLiveSeekOf(deps: Deps, userId: string): Promise<void> {
  const id = await deps.redis.get(K.seekOf(userId, 'live'));
  if (!id) return;
  if (await removeSeek(deps, id, seek => seek.by === userId)) await broadcastLobby(deps, 'remove', id);
}

/** Starting a live game takes a player out of every other live search, so nothing can pair them twice */
export async function endLiveSearches(deps: Deps, userIds: string[]): Promise<void> {
  for (const userId of userIds) {
    try {
      await removeTicket(deps, userId);
      await removeLiveSeekOf(deps, userId);
    } catch (error) { deps.log('could not end live searches', userId, error); }
  }
}
