// Matchmaking's jobs outside the endpoints: the minute clean-up, what /api/me shows, and
// forgetting a player. Separate from index.ts so tests load none of the other areas.
import type { Deps } from '../core/deps.js';
import type { MatchState } from '../../shared/match.js';
import { K, RATE_LIMITS, removeSeek, removeTicket } from './common.js';
import { removeStaleTickets, ticketOf } from './queue.js';
import { removeExpiredSeeks, seeksOf } from './lobby.js';
import { forgetChallenges, removeExpiredChallenges } from './challenges.js';

export { challengesOf } from './challenges.js';
export { touchSeeks } from './lobby.js';

/**
 * The per-minute clean-up: stale queue tickets, expired seeks and challenges. Each part does
 * bounded work (a few hundred items) and the next minute picks up any rest; one part failing
 * doesn't stop the others.
 */
export async function cleanupMatchmaking(deps: Deps): Promise<void> {
  const parts: [string, () => Promise<number>][] = [
    ['stale tickets', () => removeStaleTickets(deps)],
    ['expired seeks', () => removeExpiredSeeks(deps)],
    ['expired challenges', () => removeExpiredChallenges(deps)],
  ];
  for (const [name, run] of parts) {
    try { await run(); } catch (error) { deps.log('matchmaking clean-up failed', name, error); }
  }
}

/** For GET /api/me: what the player is searching for */
export async function queueStateOf(deps: Deps, userId: string): Promise<MatchState> {
  const [ticket, matched, seeks] = await Promise.all([ticketOf(deps, userId), deps.redis.get(K.matched(userId)), seeksOf(deps, userId)]);
  return {
    queue: ticket ? { tc: ticket.tc, rated: ticket.rated, joinedAt: ticket.joinedAt } : null,
    ...(matched && matched !== 'pending' ? { matchedGameId: matched } : {}),
    seeks,
  };
}

/** Removes everything this area stores about a player (for /api/me/forget and the purge). Idempotent. */
export async function forgetMatchmaking(deps: Deps, userId: string): Promise<void> {
  await removeTicket(deps, userId);
  for (const mode of ['live', 'corr'] as const) {
    const id = await deps.redis.get(K.seekOf(userId, mode));
    if (id) await removeSeek(deps, id);
    await deps.redis.del(K.seekOf(userId, mode));
  }
  await forgetChallenges(deps, userId);
  await deps.redis.del(
    K.matched(userId), K.challengesOf(userId), K.relations(userId), K.messagesBy(userId), K.messagedTo(userId),
    ...RATE_LIMITS.map(name => `rl:${name}:${userId}`),
  );
}
