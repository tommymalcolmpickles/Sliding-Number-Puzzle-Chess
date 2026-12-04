// Redis keys of the daily and posts areas (DESIGN.md "Redis keys"; the last four are additions)
export const K = {
  /** hash: n, puzzle (id), cfen, cside, at, post, thread, claim: the day's kept copy and its post */
  day: (day: string) => `daily:${day}`,
  /** zset userId -> score (higher is better; see score.ts) */
  puzzleBoard: (day: string) => `daily:${day}:p`,
  challengeBoard: (day: string) => `daily:${day}:c`,
  /** hash userId -> JSON row for the board (name, mistakes, ...): the board shows names without asking another area */
  puzzleRows: (day: string) => `daily:${day}:pr`,
  challengeRows: (day: string) => `daily:${day}:cr`,
  /** hash: p:<day> / c:<day> (JSON attempts), ps/pl/pb and cs/cl/cb (streak: current, last epoch day, best) */
  user: (userId: string) => `daily:u:${userId}`,
  /** hash: kind (hub|daily|share), day, gameId, thread (the pinned comment), by, at */
  post: (postId: string) => `post:${postId}`,
  /** string: the current hub post's id */
  hub: 'hub',
  /** hash userId -> postId: who has shared this game as a post (one share post per player and game) */
  shares: (gameId: string) => `shares:${gameId}`,
};

/** Day boards and their rows are kept this long, then expire */
export const BOARD_DAYS = 60;
