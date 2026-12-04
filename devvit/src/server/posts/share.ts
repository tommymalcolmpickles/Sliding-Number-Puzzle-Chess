// Sharing, only ever when a player asks (Reddit's rules for acting as the user):
//   a finished game as a new post, made as the player (runAs USER), whose inline view draws
//   the final position and the names from postData alone;
//   a one-line result as a comment, made as the player.
//
// Who may share a game: anyone, for a game that is over. Every game can be watched by anyone
// (GET /api/game/:id), so a finished game is no secret, and sharing a good game you watched is
// fair. It is rate-limited hard instead: 5 shared posts a day per player, 10 comments a day.
// One share post per player and game (asking again returns the first).
import { ApiError, needUser, type Ctx, type Deps } from '../core/deps.js';
import { rateLimit } from '../core/http.js';
import type { GameSnapshot } from '../../shared/game.js';
import type { SharePostData, SharePostResponse, ShareCommentResponse } from '../../shared/posts.js';
import { dayInfo, parseDay } from '../daily/day.js';
import { hooks } from '../daily/hooks.js';
import { K } from '../daily/keys.js';
import { readAttempt } from '../daily/puzzle.js';
import { readChallenge } from '../daily/challenge.js';
import { decodeGame, toFEN } from '../daily/rules.js';
import { fitsPostData, pinPrompt, recordPost, submit, urlOf } from './common.js';
import { hubPost } from './hub.js';

export const SHARE_POSTS_PER_DAY = 5;
export const SHARE_COMMENTS_PER_DAY = 10;
export const TITLE_MAX = 300;      // Reddit's limit
export const MESSAGE_MAX = 500;

const GAME_ID = /^[a-z0-9]{10}$/;
const POST_ID = /^t3_[a-z0-9]{1,12}$/;

const BY: Record<string, string> = {
  checkmate: 'by checkmate', resign: 'by resignation', timeout: 'on time', abandoned: 'by abandonment',
};
const DRAWN: Record<string, string> = {
  stalemate: 'by stalemate', insufficient: 'with too little material to mate', repetition: 'by repetition',
  moves: 'by the 75-move rule', agreed: 'by agreement', claimed: 'by a claim', timeout: 'on time',
};

/** "u/alice beat u/bob by checkmate in 23 turns", "u/alice and u/bob drew by stalemate in 40 turns" */
export function resultLine(game: Pick<GameSnapshot, 'white' | 'black' | 'result' | 'termination' | 'ply'>): string {
  const turns = Math.ceil(game.ply / 2);
  const w = `u/${game.white.name}`, b = `u/${game.black.name}`;
  const t = `${turns} ${turns === 1 ? 'turn' : 'turns'}`;
  const how = game.termination ?? '';
  if (game.result === '1-0' || game.result === '0-1') {
    const [winner, loser] = game.result === '1-0' ? [w, b] : [b, w];
    return `${winner} beat ${loser}${BY[how] ? ' ' + BY[how] : ''} in ${t}`;
  }
  return `${w} and ${b} drew${DRAWN[how] ? ' ' + DRAWN[how] : ''} in ${t}`;
}

/** A title the player typed: one line, no control characters, 1 to 300 characters */
export function cleanTitle(text: unknown): string {
  if (typeof text !== 'string') throw new ApiError(400, 'bad-title', 'The title must be text.');
  // (\s also covers the Unicode line and paragraph separators)
  // eslint-disable-next-line no-control-regex
  const line = text.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!line) throw new ApiError(400, 'bad-title', 'The title is empty.');
  if (line.length > TITLE_MAX) throw new ApiError(400, 'bad-title', `The title can be at most ${TITLE_MAX} characters.`);
  return line;
}

function cleanMessage(text: unknown): string {
  if (text === undefined || text === null || text === '') return '';
  if (typeof text !== 'string') throw new ApiError(400, 'bad-message', 'The message must be text.');
  // eslint-disable-next-line no-control-regex
  const clean = text.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  if (clean.length > MESSAGE_MAX) throw new ApiError(400, 'bad-message', `The message can be at most ${MESSAGE_MAX} characters.`);
  return clean;
}

async function finishedGame(deps: Deps, gameId: unknown): Promise<GameSnapshot & { result: '1-0' | '0-1' | '1/2-1/2' }> {
  if (typeof gameId !== 'string' || !GAME_ID.test(gameId)) throw new ApiError(400, 'bad-game', 'There is no such game.');
  const game = await hooks.getGame(deps, gameId);
  if (!game) throw new ApiError(404, 'no-game', 'There is no such game.');
  if (game.status !== 'over' || !game.result || game.result === '*') throw new ApiError(409, 'not-over', 'Only a finished game can be shared.');
  return game as GameSnapshot & { result: '1-0' | '0-1' | '1/2-1/2' };
}

/** What a share post holds: everything its inline view needs, and the game itself when it fits */
export function sharePostData(game: GameSnapshot & { result: '1-0' | '0-1' | '1/2-1/2' }): SharePostData {
  const { match } = decodeGame(game.code);
  if (!match) throw new ApiError(500, 'bad-game', 'That game could not be read.');
  const base: SharePostData = {
    kind: 'share', gameId: game.id, fen: toFEN(match.position), white: game.white.name, black: game.black.name,
    result: game.result, termination: game.termination ?? '', mode: game.mode, tc: game.tc, plies: game.ply,
  };
  const full = { ...base, code: game.code };
  return fitsPostData(full) ? full : base;
}

/** POST /api/share/post { gameId, title? } */
export async function sharePost(deps: Deps, ctx: Ctx, input: { gameId?: unknown; title?: unknown }): Promise<SharePostResponse> {
  needUser(ctx);
  const game = await finishedGame(deps, input.gameId);
  const title = input.title === undefined || input.title === '' ? resultLine(game) : cleanTitle(input.title);
  // Shared before: the same post again (costs nothing)
  const before = await deps.redis.hGet(K.shares(game.id), ctx.userId);
  if (before) return { postId: before, url: (await deps.redis.hGet(K.post(before), 'url')) ?? '', title: (await deps.redis.hGet(K.post(before), 'title')) ?? title, already: true };
  await rateLimit(deps, ctx.userId, 'share-post', SHARE_POSTS_PER_DAY, 86_400);
  const postData = sharePostData(game);
  const { id, url } = await submit(deps, ctx, { title, postData, asUser: { text: title } });
  await recordPost(deps, id, { kind: 'share', gameId: game.id, by: ctx.userId, url, title });
  await deps.redis.hSet(K.shares(game.id), { [ctx.userId]: id });
  return { postId: id, url, title };
}

/** The post to comment on: one of this app's posts */
async function targetPost(deps: Deps, ctx: Ctx, postId: unknown): Promise<string> {
  const id = postId === undefined ? ctx.postId : postId;
  if (typeof id !== 'string' || !POST_ID.test(id)) throw new ApiError(400, 'bad-post', 'Open the post you want to comment on.');
  if (!(await deps.redis.exists(K.post(id)))) throw new ApiError(404, 'not-ours', 'You can only comment on this game\'s posts.');
  return id;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** The line for a daily result: no spoilers */
async function dailyLine(deps: Deps, userId: string, which: unknown, day: unknown): Promise<string> {
  if (typeof day !== 'string' || parseDay(day) === undefined) throw new ApiError(400, 'bad-day', 'That is not a day.');
  const info = await dayInfo(deps, day);
  if (!info) throw new ApiError(404, 'no-daily', 'There is no daily for that day.');
  if (which === 'puzzle') {
    const a = await readAttempt(deps, userId, day);
    if (!a?.done) throw new ApiError(409, 'not-done', 'Finish the puzzle first.');
    if (a.done === 'gave-up') return `Daily puzzle #${info.number}: not solved this time.`;
    const secs = Math.round((a.ms ?? 0) / 1000);
    const time = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
    return `Daily puzzle #${info.number}: solved with ${plural(a.m, 'mistake')}${a.h ? ` and ${plural(a.h, 'hint')}` : ''}, in ${time}.`;
  }
  if (which === 'challenge') {
    const a = await readChallenge(deps, userId, day);
    if (!a?.done) throw new ApiError(409, 'not-done', 'Finish the challenge first.');
    const did = a.result === 'win' ? 'beat the computer' : a.result === 'draw' ? 'drew with the computer' : 'lost to the computer';
    return `Daily challenge #${info.number}: ${did} in ${plural(a.turns ?? 0, 'turn')}.`;
  }
  throw new ApiError(400, 'bad-daily', 'Say which daily result to share.');
}

/** POST /api/share/comment { gameId | daily+day, postId?, message? } */
export async function shareComment(deps: Deps, ctx: Ctx, input: { gameId?: unknown; daily?: unknown; day?: unknown; postId?: unknown; message?: unknown }): Promise<ShareCommentResponse> {
  needUser(ctx);
  const message = cleanMessage(input.message);
  const postId = await targetPost(deps, ctx, input.postId);
  let line: string;
  if (input.gameId !== undefined) {
    const game = await finishedGame(deps, input.gameId);
    // A link to the game: a share post of it if anyone made one, else the hub
    const shares = await deps.redis.hGetAll(K.shares(game.id));
    const shared = Object.values(shares)[0];
    const link = shared ? await deps.redis.hGet(K.post(shared), 'url') : (await hubPost(deps))?.url;
    line = `${resultLine(game)}.${link ? ` [See the game](${link})` : ''}`;
  } else {
    line = await dailyLine(deps, ctx.userId, input.daily, input.day);
  }
  const submitComment = deps.reddit.submitComment;
  if (!submitComment) throw new ApiError(503, 'no-comments', 'Comments can\'t be made right now.');
  // A result alone goes under the pinned comment; with the player's own words, at the top level
  const parent = message ? postId : await pinPrompt(deps, postId);
  if (!parent) throw new ApiError(503, 'no-thread', 'Results can\'t be commented on this post yet. Try again later.');
  await rateLimit(deps, ctx.userId, 'share-comment', SHARE_COMMENTS_PER_DAY, 86_400);
  const text = message ? `${line}\n\n${message}` : line;
  const made = await submitComment.call(deps.reddit, { id: parent, text, runAs: 'USER' });
  return { commentId: made.id, url: urlOf(made), text };
}
