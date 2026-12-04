// Things every kind of post needs: making it, remembering what it is, and its pinned comment.
import { ApiError, type Ctx, type Deps } from '../core/deps.js';
import { POST_DATA_MAX_BYTES, type PostData } from '../../shared/posts.js';
import { K } from '../daily/keys.js';

export const bytes = (value: unknown): number => new TextEncoder().encode(JSON.stringify(value)).length;
export const fitsPostData = (data: PostData): boolean => bytes(data) <= POST_DATA_MAX_BYTES;

/** A post's full address from what submitCustomPost / submitComment returned */
export function urlOf(made: { url?: string; permalink?: string }): string {
  if (made.url) return made.url;
  if (made.permalink) return 'https://www.reddit.com' + made.permalink;
  return '';
}

/**
 * Submits one of the app's custom posts. The subreddit is the one the app runs in
 * (ctx.subredditName; never a fixed name). Returns its id and address.
 */
export async function submit(deps: Deps, ctx: Ctx, options: { title: string; postData: PostData; asUser?: { text: string } }): Promise<{ id: string; url: string }> {
  const submitCustomPost = deps.reddit.submitCustomPost;
  if (!submitCustomPost) throw new ApiError(503, 'no-posts', 'Posts can\'t be made right now.');
  if (!fitsPostData(options.postData)) throw new Error('postData over 2 KB');
  const made = await submitCustomPost.call(deps.reddit, {
    ...(ctx.subredditName ? { subredditName: ctx.subredditName } : {}),
    title: options.title,
    entry: 'default',
    postData: options.postData,
    ...(options.asUser ? { runAs: 'USER', userGeneratedContent: { text: options.asUser.text } } : {}),
  });
  return { id: made.id, url: urlOf(made) };
}

/** Remembers what a post is: post:<id> */
export async function recordPost(deps: Deps, postId: string, fields: Record<string, string>): Promise<void> {
  await deps.redis.hSet(K.post(postId), { ...fields, at: String(deps.now()) });
}

export const PROMPT_TEXT = 'Results go in replies to this comment. Use "Comment my result" in the game to add yours.';

/**
 * The app's one pinned comment on a post: score-only comments go as replies to it (Reddit's
 * rule for game results). Made once; its id is kept in post:<id> `thread`. Never throws:
 * without it, results simply can't be commented yet.
 */
export async function pinPrompt(deps: Deps, postId: string): Promise<string | undefined> {
  const existing = await deps.redis.hGet(K.post(postId), 'thread');
  if (existing) return existing;
  const submitComment = deps.reddit.submitComment;
  if (!submitComment) return undefined;
  try {
    const comment = await submitComment.call(deps.reddit, { id: postId, text: PROMPT_TEXT, runAs: 'APP' }) as { id: string; distinguish?: (sticky: boolean) => Promise<unknown> };
    // Distinguish and sticky it, where the platform's comment object can (the real one can)
    if (typeof comment.distinguish === 'function') await comment.distinguish(true);
    // Two requests may race here; the first id kept wins, and the other comment stays unpinned
    const added = await deps.redis.hSetNX(K.post(postId), 'thread', comment.id);
    return added ? comment.id : (await deps.redis.hGet(K.post(postId), 'thread')) ?? comment.id;
  } catch (error) {
    deps.log('pinned comment failed', postId, error);
    return undefined;
  }
}
