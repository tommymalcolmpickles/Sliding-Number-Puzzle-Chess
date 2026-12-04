// The daily area's routes, and its hooks into the social area (achievements, the leaderboard
// route, /api/me, forgetting a player). The posts area (../posts) registers the cron.
import type { Register } from '../core/http.js';
import { body, reply } from '../core/http.js';
import { award } from '../social/achievements.js';
import { setExtraBoard } from '../social/leaderboards.js';
import { onForgetUser } from '../social/purge.js';
import { setMeParts } from '../social/users.js';
import { finishChallenge, saveChallenge, startChallenge } from './challenge.js';
import { hooks } from './hooks.js';
import { checkPuzzle, hintPuzzle, solutionPuzzle, startPuzzle, stepPuzzle } from './puzzle.js';
import { boards } from './results.js';
import { dailyStateOf, forgetDailyUser, getDaily } from './state.js';

export const register: Register = (app, deps, ctx) => {
  hooks.award = award;
  for (const [name, handler] of Object.entries(boards)) setExtraBoard(name, handler as never);
  setMeParts({ dailyStateOf });
  onForgetUser(async (d, userId) => forgetDailyUser(d, userId));

  app.get('/api/daily', c => reply(c, () => getDaily(deps(), ctx(c))));
  app.post('/api/daily/puzzle/start', async c => { const input = await body(c); return reply(c, () => startPuzzle(deps(), ctx(c), input)); });
  app.post('/api/daily/puzzle/step', async c => { const input = await body(c); return reply(c, () => stepPuzzle(deps(), ctx(c), input)); });
  app.post('/api/daily/puzzle/check', async c => { const input = await body(c); return reply(c, () => checkPuzzle(deps(), ctx(c), input)); });
  app.post('/api/daily/puzzle/hint', async c => { const input = await body(c); return reply(c, () => hintPuzzle(deps(), ctx(c), input)); });
  app.post('/api/daily/puzzle/solution', async c => { const input = await body(c); return reply(c, () => solutionPuzzle(deps(), ctx(c), input)); });
  app.post('/api/daily/challenge/start', async c => { const input = await body(c); return reply(c, () => startChallenge(deps(), ctx(c), input)); });
  app.post('/api/daily/challenge/save', async c => { const input = await body(c); return reply(c, () => saveChallenge(deps(), ctx(c), input)); });
  app.post('/api/daily/challenge/finish', async c => { const input = await body(c); return reply(c, () => finishChallenge(deps(), ctx(c), input)); });
};
