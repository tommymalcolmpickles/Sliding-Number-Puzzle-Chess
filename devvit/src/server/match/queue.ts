// The live queue: players searching for a live game at one time control, rated or not.
//
// There is no process that runs the queue: pairing happens inside the join and poll requests.
// Each request looks for the best waiting opponent near its own rating (via a rating index, so
// it reads a few dozen tickets whether 3 or 3,000 are waiting) and claims both tickets in one
// small transaction. Two requests racing for the same opponent both watch that opponent's
// ticket, so exactly one transaction commits; the other moves on to its next candidate.
import { ApiError, needUser, type Ctx, type Deps } from '../core/deps.js';
import { Conflict, commit, rateLimit, retry } from '../core/http.js';
import { LIVE_CONTROLS, type PlayerRef, type TimeControl } from '../../shared/game.js';
import { QUEUE_STALE_SECONDS, searchWindow, type QueueReply } from '../../shared/match.js';
import {
  K, checkRankedAllowed, liveGameOf, parseJson, readBool, removeLiveSeekOf, removeTicket,
  type MatchApi, type Ticket,
} from './common.js';

const STALE_MS = QUEUE_STALE_SECONDS * 1000;
/** Tickets read on each side of the caller's rating per pairing attempt */
const NEAR = 20;
/** Opponents a request tries to claim before giving up until the next poll */
const MAX_CLAIMS = 4;
/** Stale tickets one request clears on the way (the minute clean-up does the rest) */
const MAX_STALE_REMOVALS = 3;
/** How long the other player's next poll can find a match it didn't make */
const MATCHED_TTL_MS = 60_000;

const isStale = (ticket: Ticket, now: number) => now - ticket.lastSeen > STALE_MS;

/** Both players must fall inside each other's current window */
export function compatible(a: Ticket, b: Ticket, now: number): boolean {
  if (a.id === b.id || a.tc !== b.tc || a.rated !== b.rated) return false;
  const gap = Math.abs(a.rating - b.rating);
  return gap <= searchWindow(now - a.joinedAt) && gap <= searchWindow(now - b.joinedAt);
}

function readJoin(input: Record<string, unknown>): { tc: TimeControl; rated: boolean } {
  const tc = input.tc;
  if (typeof tc !== 'string' || !(LIVE_CONTROLS as readonly string[]).includes(tc)) {
    throw new ApiError(400, 'bad-tc', 'Pick one of the live time controls offered.');
  }
  return { tc: tc as TimeControl, rated: readBool(input.rated, 'rated') };
}

const matchedReply = (gameId: string): QueueReply => ({ state: 'matched', gameId, waited: 0, window: null, waiting: 0 });
const idleReply = (): QueueReply => ({ state: 'idle', waited: 0, window: null, waiting: 0 });

async function queuedReply(deps: Deps, ticket: Ticket): Promise<QueueReply> {
  const now = deps.now();
  const waitedMs = Math.max(0, now - ticket.joinedAt);
  const window = searchWindow(waitedMs);
  const count = await deps.redis.zCard(K.queue(ticket.tc, ticket.rated));
  return {
    state: 'queued', tc: ticket.tc, rated: ticket.rated,
    waited: Math.floor(waitedMs / 1000),
    window: Number.isFinite(window) ? window : null,
    waiting: Math.max(0, count - 1),
    offerComputer: waitedMs >= deps.config.offerComputerAfterSeconds * 1000,
  };
}

/** POST /api/mm/join { tc, rated } */
export async function joinQueue(deps: Deps, ctx: Ctx, input: Record<string, unknown>, api: MatchApi): Promise<QueueReply> {
  needUser(ctx);
  const userId = ctx.userId;
  const { tc, rated } = readJoin(input);
  await rateLimit(deps, userId, 'mm-join', 20, 60);

  // Already playing a live game: go back to it rather than start another
  const live = await liveGameOf(deps, userId, api);
  if (live) {
    await removeTicket(deps, userId);
    return matchedReply(live.id);
  }
  if (rated) await checkRankedAllowed(deps, ctx.username);
  const me = await api.playerRef(deps, userId, 'live');

  const ticketKey = K.ticket(userId), matchedKey = K.matched(userId);
  const outcome = await retry(async () => {
    const tx = await deps.redis.watch(ticketKey, matchedKey);
    const [rawTicket, matched] = await deps.redis.mGet([ticketKey, matchedKey]);
    // A match for this player is being set up right now: don't queue them a second time
    if (matched === 'pending') {
      await tx.unwatch();
      return { matched };
    }
    const now = deps.now();
    const old = parseJson<Ticket>(rawTicket);
    // Joining the queue you're already in keeps your place (and your wider window)
    const keep = old && old.tc === tc && old.rated === rated && !isStale(old, now);
    const ticket: Ticket = {
      id: userId, name: me.name, rating: Math.round(me.rating), provisional: me.provisional,
      tc, rated, joinedAt: keep ? old.joinedAt : now, lastSeen: now,
    };
    await tx.multi();
    // A game id left from an earlier match is over (we checked for a live game above)
    if (matched) await tx.del(matchedKey);
    // One queue at a time: leaving the old one is part of joining the new one
    if (old && (old.tc !== tc || old.rated !== rated)) {
      await tx.zRem(K.queue(old.tc, old.rated), [userId]);
      await tx.zRem(K.queueByRating(old.tc, old.rated), [userId]);
    }
    await tx.set(ticketKey, JSON.stringify(ticket));
    await tx.zAdd(K.queue(tc, rated), { member: userId, score: ticket.joinedAt });
    await tx.zAdd(K.queueByRating(tc, rated), { member: userId, score: ticket.rating });
    await tx.zAdd(K.seen, { member: userId, score: now });
    await commit(tx);
    return { ticket };
  });

  if ('matched' in outcome) return { state: 'queued', tc, rated, waited: 0, window: searchWindow(0), waiting: 0 };
  const gameId = await tryPair(deps, outcome.ticket, api);
  if (gameId) return matchedReply(gameId);
  return afterNoPair(deps, userId);
}

/** POST /api/mm/poll: the heartbeat while searching; also tries to pair */
export async function pollQueue(deps: Deps, ctx: Ctx, _input: Record<string, unknown>, api: MatchApi): Promise<QueueReply> {
  needUser(ctx);
  const userId = ctx.userId;
  // Clients poll every 2-3 s; this leaves room for a flaky connection's retries
  await rateLimit(deps, userId, 'mm-poll', 90, 60);
  const now = deps.now();
  const [rawTicket, matched] = await deps.redis.mGet([K.ticket(userId), K.matched(userId)]);
  const ticket = parseJson<Ticket>(rawTicket);
  if (!ticket) return noTicket(deps, userId, matched, api);

  // A stale ticket that the clean-up hasn't removed yet comes back to life: the player is here
  ticket.lastSeen = now;
  // xx: if a match consumed the ticket a moment ago, don't bring it back
  const refreshed = await deps.redis.set(K.ticket(userId), JSON.stringify(ticket), { xx: true });
  if (!refreshed) return afterNoPair(deps, userId);
  await deps.redis.zAdd(K.seen, { member: userId, score: now });

  const gameId = await tryPair(deps, ticket, api);
  if (gameId) return matchedReply(gameId);
  return afterNoPair(deps, userId);
}

/** POST /api/mm/leave */
export async function leaveQueue(deps: Deps, ctx: Ctx): Promise<{ ok: true }> {
  needUser(ctx);
  await rateLimit(deps, ctx.userId, 'mm-leave', 30, 60);
  await removeTicket(deps, ctx.userId);
  return { ok: true };
}

/** After an attempt that didn't pair us: maybe someone else paired us meanwhile */
async function afterNoPair(deps: Deps, userId: string): Promise<QueueReply> {
  const [rawTicket, matched] = await deps.redis.mGet([K.ticket(userId), K.matched(userId)]);
  const ticket = parseJson<Ticket>(rawTicket);
  if (ticket) return queuedReply(deps, ticket);
  if (matched && matched !== 'pending') return matchedReply(matched);
  // 'pending': the other player's request is creating the game right now; the next poll gets it
  if (matched === 'pending') return { state: 'queued', waited: 0, window: null, waiting: 0 };
  return idleReply();
}

async function noTicket(deps: Deps, userId: string, matched: string | null, api: MatchApi): Promise<QueueReply> {
  if (matched && matched !== 'pending') return matchedReply(matched);
  if (matched === 'pending') return { state: 'queued', waited: 0, window: null, waiting: 0 };
  // The match key lasts a minute; after that the live game itself is the answer
  const live = await liveGameOf(deps, userId, api);
  return live ? matchedReply(live.id) : idleReply();
}

/**
 * The waiting players nearest in rating to `me` and inside my window, nearest first (ties:
 * longest waiting first). My rank in the rating index, the NEAR players either side of it by
 * rank, then one mGet of their tickets: three reads however long the queue. (By rank rather
 * than by score: Devvit's reverse-by-score argument order is ambiguous, and by rank the
 * neighbours on both sides come in one read.)
 */
async function nearest(deps: Deps, me: Ticket, window: number): Promise<Ticket[]> {
  const key = K.queueByRating(me.tc, me.rated);
  const rank = await deps.redis.zRank(key, me.id);
  if (rank === undefined || rank === null) return [];
  // Clamp: a negative start would count from the end of the set
  const around = await deps.redis.zRange(key, Math.max(0, rank - NEAR), rank + NEAR);
  const ids = around
    .filter(entry => entry.member !== me.id && Math.abs(entry.score - me.rating) <= window)
    .map(entry => entry.member);
  if (ids.length === 0) return [];
  const raw = await deps.redis.mGet(ids.map(K.ticket));
  const tickets: Ticket[] = [];
  for (const text of raw) {
    const ticket = parseJson<Ticket>(text);
    if (ticket && ticket.tc === me.tc && ticket.rated === me.rated) tickets.push(ticket);
  }
  return tickets.sort((a, b) =>
    Math.abs(a.rating - me.rating) - Math.abs(b.rating - me.rating) || a.joinedAt - b.joinedAt || (a.id < b.id ? -1 : 1));
}

type Claim = { a: Ticket; b: Ticket } | 'me-gone' | 'them-gone' | 'conflict';

/** Takes both tickets out of the queue in one transaction, or reports why it couldn't */
async function claim(deps: Deps, me: Ticket, them: Ticket): Promise<Claim> {
  const mine = K.ticket(me.id), theirs = K.ticket(them.id);
  const tx = await deps.redis.watch(mine, theirs);
  const [rawA, rawB] = await deps.redis.mGet([mine, theirs]);
  const a = parseJson<Ticket>(rawA), b = parseJson<Ticket>(rawB);
  const now = deps.now();
  if (!a || a.tc !== me.tc || a.rated !== me.rated) { await tx.unwatch(); return 'me-gone'; }
  if (!b || isStale(b, now) || !compatible(a, b, now)) { await tx.unwatch(); return 'them-gone'; }
  const both = [a.id, b.id];
  const expiration = new Date(now + MATCHED_TTL_MS);
  await tx.multi();
  await tx.del(mine, theirs);
  await tx.zRem(K.queue(a.tc, a.rated), both);
  await tx.zRem(K.queueByRating(a.tc, a.rated), both);
  await tx.zRem(K.seen, both);
  await tx.set(K.matched(a.id), 'pending', { expiration });
  await tx.set(K.matched(b.id), 'pending', { expiration });
  try { await commit(tx); } catch (error) {
    if (error instanceof Conflict) return 'conflict';
    throw error;
  }
  return { a, b };
}

/** Tries to pair `me` with the best compatible opponent; returns the new game's id */
export async function tryPair(deps: Deps, me: Ticket, api: MatchApi): Promise<string | undefined> {
  const now = deps.now();
  const candidates = await nearest(deps, me, searchWindow(now - me.joinedAt));
  let claims = 0, removals = 0;
  for (const them of candidates) {
    if (isStale(them, now)) {
      // Gone quiet: drop them so nobody waits on a closed tab (only if still stale under the lock)
      if (removals++ < MAX_STALE_REMOVALS) await removeTicket(deps, them.id, now - STALE_MS);
      continue;
    }
    if (!compatible(me, them, now)) continue;
    // A conflict means one of the two tickets changed (a poll, or someone else's claim): look again
    for (let attempt = 0; attempt < 2 && claims < MAX_CLAIMS; attempt++) {
      claims++;
      const result = await claim(deps, me, them);
      if (result === 'me-gone') return undefined;
      if (result === 'them-gone') break;
      if (result === 'conflict') continue;
      return startGame(deps, result.a, result.b, api);
    }
    if (claims >= MAX_CLAIMS) break;
  }
  return undefined;
}

const ref = (t: Ticket): PlayerRef => ({ id: t.id, name: t.name, rating: t.rating, provisional: t.provisional });

async function startGame(deps: Deps, a: Ticket, b: Ticket, api: MatchApi): Promise<string> {
  let gameId: string;
  try {
    // createGame draws the colours and tells both players ('matched' on their user channels)
    const game = await api.createGame(deps, { mode: 'live', tc: a.tc, rated: a.rated, players: [ref(a), ref(b)], source: 'queue' });
    gameId = game.id;
  } catch (error) {
    deps.log('queue: createGame failed', a.id, b.id, error);
    await restore(deps, [a, b]);
    throw new ApiError(503, 'busy', "Couldn't start the game. Still searching.");
  }
  const expiration = new Date(deps.now() + MATCHED_TTL_MS);
  await deps.redis.set(K.matched(a.id), gameId, { expiration });
  await deps.redis.set(K.matched(b.id), gameId, { expiration });
  // A queue game ends any open live seek of theirs too (the claim already took both tickets)
  for (const id of [a.id, b.id]) { try { await removeLiveSeekOf(deps, id); } catch (error) { deps.log('queue: seek removal failed', id, error); } }
  return gameId;
}

/** Puts both players back where they were after a failed start, so neither loses their place */
async function restore(deps: Deps, tickets: Ticket[]): Promise<void> {
  for (const t of tickets) {
    try {
      await deps.redis.del(K.matched(t.id));
      await deps.redis.set(K.ticket(t.id), JSON.stringify(t), { nx: true });
      await deps.redis.zAdd(K.queue(t.tc, t.rated), { member: t.id, score: t.joinedAt });
      await deps.redis.zAdd(K.queueByRating(t.tc, t.rated), { member: t.id, score: t.rating });
      await deps.redis.zAdd(K.seen, { member: t.id, score: t.lastSeen });
    } catch (error) { deps.log('queue: restore failed', t.id, error); }
  }
}

/** Removes tickets that haven't polled for 15 s (bounded per call); returns how many went */
export async function removeStaleTickets(deps: Deps, max = 200): Promise<number> {
  const cutoff = deps.now() - STALE_MS;
  const stale = await deps.redis.zRange(K.seen, 0, cutoff, { by: 'score', limit: { offset: 0, count: max } });
  let removed = 0;
  for (const { member } of stale) {
    try { if (await removeTicket(deps, member, cutoff)) removed++; } catch (error) { deps.log('stale ticket', member, error); }
  }
  return removed;
}

/** For /api/me: the caller's ticket, if searching */
export async function ticketOf(deps: Deps, userId: string): Promise<Ticket | undefined> {
  return parseJson<Ticket>(await deps.redis.get(K.ticket(userId)));
}
