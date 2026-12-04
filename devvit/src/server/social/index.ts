// The social area: profiles, settings and progress, ratings, stats and history, leaderboards,
// achievements, fair-play signals and the purge of deleted accounts.
//
// Hooks the integrator wires in server/index.ts:
//   setMeParts({ activeGamesOf, challengesOf, queueStateOf, dailyStateOf })   for GET /api/me
//   setGameReader(getGame)                                                    for histories and profiles
//   setExtraBoard('daily-puzzle', handler) ...                                for GET /api/leaderboard
//   onForgetUser(handler)  (match, daily, game areas)                         to forget their own data
import type { Register } from '../core/http.js';
import { body, reply } from '../core/http.js';
import { onGameEnded } from '../core/events.js';
import { getMe, saveProgress, saveSettings } from './users.js';
import { getProfile, listGames } from './history.js';
import { getLeaderboard, refreshBoards } from './leaderboards.js';
import { listAchievements } from './achievements.js';
import { forgetMe, purgeDeleted } from './purge.js';
import { fileFinishedGame } from './ended.js';

export { touchUser, playerRef, findUserByName, setMeParts, type MeParts } from './users.js';
export { ratingOf, ratingChangeOf } from './ratings.js';
export { setGameReader, gamesOf } from './history.js';
export { setExtraBoard, extraBoards, refreshBoards } from './leaderboards.js';
export { award, ACHIEVEMENTS } from './achievements.js';
export { fairPlayReport, flaggedPlayers } from './fairplay.js';
export { onForgetUser, forgetUser, purgeDeleted } from './purge.js';
export { fileFinishedGame } from './ended.js';

/** Listens for finished games. Separate from register() so tests can attach it after clearHandlers(). */
export function listen(): void {
  onGameEnded(async (deps, game) => { await fileFinishedGame(deps, game); });
}

export const register: Register = (app, deps, ctx) => {
  listen();

  app.get('/api/me', c => reply(c, () => getMe(deps(), ctx(c))));
  app.put('/api/me/settings', c => reply(c, async () => saveSettings(deps(), ctx(c), await body(c))));
  app.put('/api/me/progress', c => reply(c, async () => saveProgress(deps(), ctx(c), await body(c))));
  app.post('/api/me/forget', c => reply(c, () => forgetMe(deps(), ctx(c))));

  app.get('/api/games', c => reply(c, () => listGames(deps(), ctx(c), c.req.query())));
  app.get('/api/profile/:username', c => reply(c, () => getProfile(deps(), ctx(c), c.req.param('username'))));
  app.get('/api/leaderboard', c => reply(c, () => getLeaderboard(deps(), ctx(c), c.req.query())));
  app.get('/api/achievements', c => reply(c, () => listAchievements(deps(), ctx(c))));

  // Daily: drop the inactive from the leaderboards, then look for deleted accounts
  app.post('/internal/cron/purge', c => reply(c, async () => {
    const d = deps();
    const dropped = await refreshBoards(d);
    const purge = await purgeDeleted(d);
    return { dropped, ...purge };
  }));
};
