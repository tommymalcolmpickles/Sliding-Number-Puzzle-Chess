// The hub post: the app's home in the subreddit. Made when the app is installed, and again
// whenever a moderator asks (menu "Create the game post"); the newest is the hub.
import type { Ctx, Deps } from '../core/deps.js';
import type { HubPostData } from '../../shared/posts.js';
import { K } from '../daily/keys.js';
import { pinPrompt, recordPost, submit } from './common.js';

export const HUB_TITLE = 'Sliding Number Puzzle Chess: play here';

export async function createHub(deps: Deps, ctx: Ctx): Promise<{ postId: string; url: string }> {
  const postData: HubPostData = { kind: 'hub' };
  const { id, url } = await submit(deps, ctx, { title: HUB_TITLE, postData });
  await recordPost(deps, id, { kind: 'hub', url });
  await deps.redis.set(K.hub, id);
  await pinPrompt(deps, id);
  return { postId: id, url };
}

/** The install trigger: a hub post, unless there already is one (a reinstall) */
export async function onInstall(deps: Deps, ctx: Ctx): Promise<{ postId?: string; created: boolean }> {
  const existing = await deps.redis.get(K.hub);
  if (existing) return { postId: existing, created: false };
  const { postId } = await createHub(deps, ctx);
  return { postId, created: true };
}

/** The moderator menu action: a new hub post, and the client goes to it */
export async function menuCreateHub(deps: Deps, ctx: Ctx): Promise<{ showToast: string; navigateTo?: string }> {
  try {
    const { url } = await createHub(deps, ctx);
    return { showToast: 'Game post created.', ...(url ? { navigateTo: url } : {}) };
  } catch (error) {
    deps.log('create hub failed', error);
    return { showToast: 'The game post could not be created. Try again.' };
  }
}

/** The hub post's id and address, if there is one */
export async function hubPost(deps: Deps): Promise<{ postId: string; url: string } | undefined> {
  const postId = await deps.redis.get(K.hub);
  if (!postId) return undefined;
  return { postId, url: (await deps.redis.hGet(K.post(postId), 'url')) ?? '' };
}
