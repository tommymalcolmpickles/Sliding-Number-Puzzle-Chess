// The Redis keys this area owns (see DESIGN.md). Other areas read them through our functions.
import type { Mode } from '../../shared/game.js';

export const K = {
  user: (id: string) => `u:${id}`,                 // hash: name, firstSeen, lastSeen, settings, progress
  history: (id: string) => `u:${id}:games`,        // zset: gameId -> endedAt
  names: 'names',                                  // hash: lowercased name -> id
  users: 'users',                                  // zset: id -> lastSeen
  // zset: id -> when we last knew the account existed (a visit or a Reddit lookup). The purge
  // walks it oldest first; `users` can't serve, as its order never changes for the dormant.
  checked: 'users:chk',
  rating: (pool: Mode) => `r:${pool}`,             // zset: id -> rating (everyone rated)
  board: (pool: Mode) => `lb:${pool}`,             // zset: id -> rating (established and active)
  boardActive: (pool: Mode) => `lba:${pool}`,      // zset: id -> last rated game (for lb:<pool> clean-up)
  stats: (id: string) => `st:${id}`,               // hash: counters, ratings (see stats.ts)
  achievements: (id: string) => `ach:${id}`,       // hash: achievementId -> unlockedAt
  fairPlay: (id: string) => `fp:${id}`,            // hash: fair-play aggregates
  flagged: 'fp:flagged',                           // zset: id -> first flagged at
  ratingChange: (gameId: string) => `rc:${gameId}`, // string: "w,b" rating changes, or "-" (filed, no change)
  purgeState: 'purge:state',                       // hash: last run and what it did
};

export const POOLS: Mode[] = ['live', 'corr'];

/** The rate-limit names this area uses (core keeps them in rl:<name>:<userId>), so forgetting a user can clear them */
export const RATE_LIMITS = ['settings', 'progress', 'forget', 'games', 'profile', 'board'];
