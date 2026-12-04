// What each of the app's posts is (its postData, at most 2 KB of JSON), and the posts area's
// endpoints (src/server/posts). The splash draws from postData alone, with no server call.

/** The hub: the app's home post (created on install and by the moderator menu) */
export interface HubPostData { kind: 'hub' }

/** One post a day holding the daily puzzle and the daily challenge. Never the answer. */
export interface DailyPostData {
  kind: 'daily';
  day: string;             // 'yyyy-mm-dd' (UTC)
  n: number;               // the daily number
  title: string;           // the puzzle's title
  fen: string;             // the puzzle's starting position (SNPC-FEN)
  goal: string;            // 'mate 2' | 'survive 1'
  goalText: string;        // 'White to move: mate in 2'
  challenge: { fen: string; side: 'w' | 'b' };
}

/** A finished game shared as a post by a player */
export interface SharePostData {
  kind: 'share';
  gameId: string;
  /** The whole game (js/rules/record.js encodeGame) when it fits in 2 KB, so the replay works even without the server's copy */
  code?: string;
  fen: string;             // the final position
  white: string;           // Reddit usernames
  black: string;
  result: '1-0' | '0-1' | '1/2-1/2';
  termination: string;     // GameSnapshot termination, e.g. 'checkmate'
  mode: 'live' | 'corr';
  tc: string;
  plies: number;
}

export type PostData = HubPostData | DailyPostData | SharePostData;

/** The platform's limit on postData */
export const POST_DATA_MAX_BYTES = 2048;

/** GET /api/post: what the current post is (null outside a post of this app) */
export interface PostResponse { post: (PostData & { postId: string }) | null }

/** POST /api/share/post { gameId, title? } (title: up to 300 characters, one line; a default is made) */
export interface SharePostResponse { postId: string; url: string; title: string; already?: boolean }

/**
 * POST /api/share/comment, as the player, only when they ask:
 *   { gameId, postId?, message? }                         a finished game's result
 *   { daily: 'puzzle' | 'challenge', day, postId?, message? }  your daily result (no spoilers)
 * postId: the post to comment on (default: the current post; must be one of this app's).
 * Without a message it replies to the post's pinned comment (Reddit's rule for score-only
 * comments); with one, it is a top-level comment.
 */
export interface ShareCommentResponse { commentId: string; url: string; text: string }
