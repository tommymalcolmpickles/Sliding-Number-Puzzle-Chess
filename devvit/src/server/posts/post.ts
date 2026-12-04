// GET /api/post: what the current post is, for the client. From the post's own postData when
// the platform passes it, else from post:<id> (posts made before postData held everything).
import type { Ctx, Deps } from '../core/deps.js';
import type { PostData, PostResponse } from '../../shared/posts.js';
import { dayInfo } from '../daily/day.js';
import { hooks } from '../daily/hooks.js';
import { K } from '../daily/keys.js';
import { dailyPostData } from './daily-post.js';
import { sharePostData } from './share.js';

const KINDS = new Set(['hub', 'daily', 'share']);

export async function getPost(deps: Deps, ctx: Ctx): Promise<PostResponse> {
  const postId = ctx.postId;
  if (!postId) return { post: null };
  const data = ctx.postData;
  if (data && typeof data.kind === 'string' && KINDS.has(data.kind)) return { post: { ...(data as unknown as PostData), postId } };
  const kept = await deps.redis.hGetAll(K.post(postId));
  if (kept.kind === 'hub') return { post: { kind: 'hub', postId } };
  if (kept.kind === 'daily' && kept.day) {
    const info = await dayInfo(deps, kept.day, false);
    return { post: info ? { ...dailyPostData(info), postId } : null };
  }
  if (kept.kind === 'share' && kept.gameId) {
    const game = await hooks.getGame(deps, kept.gameId);
    if (game && game.status === 'over' && game.result && game.result !== '*') {
      return { post: { ...sharePostData(game as Parameters<typeof sharePostData>[0]), postId } };
    }
  }
  return { post: null };
}
