// The posts area's routes: the hub post (install trigger, moderator menu), the daily post
// (cron), sharing (as the player), and what the current post is.
import type { Register } from '../core/http.js';
import { body, reply } from '../core/http.js';
import { getGame } from '../game/service.js';
import { hooks } from '../daily/hooks.js';
import { runDailyCron } from './daily-post.js';
import { menuCreateHub, onInstall } from './hub.js';
import { getPost } from './post.js';
import { shareComment, sharePost } from './share.js';

export const register: Register = (app, deps, ctx) => {
  hooks.getGame = getGame;

  app.get('/api/post', c => reply(c, () => getPost(deps(), ctx(c))));
  app.post('/api/share/post', async c => { const input = await body(c); return reply(c, () => sharePost(deps(), ctx(c), input)); });
  app.post('/api/share/comment', async c => { const input = await body(c); return reply(c, () => shareComment(deps(), ctx(c), input)); });

  app.post('/internal/cron/daily', c => reply(c, async () => ({ status: 'ok', ...(await runDailyCron(deps(), ctx(c))) })));
  app.post('/internal/triggers/install', c => reply(c, () => onInstall(deps(), ctx(c))));
  // A menu action answers with what the client should do (a toast, then go to the post)
  app.post('/internal/menu/create-hub', async c => c.json(await menuCreateHub(deps(), ctx(c))));
};
