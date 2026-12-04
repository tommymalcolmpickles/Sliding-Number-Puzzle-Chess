// The match area: the live queue, the open challenge board (lobby) and challenges by name.
//
// For the integrator (server/index.ts):
//   register(app, deps, ctx)                       the endpoints
//   cleanupMatchmaking(deps)                       from /internal/cron/minute
//   challengesOf, queueStateOf                     setMeParts({ challengesOf, queueStateOf }) for GET /api/me
//   forgetMatchmaking                              onForgetUser((deps, userId) => forgetMatchmaking(deps, userId))
//   touchSeeks(deps, userId)                       optional: any request from a player keeps their live seek "around"
import { body, reply, type Register } from '../core/http.js';
import { realApi } from './api.js';
import { joinQueue, leaveQueue, pollQueue } from './queue.js';
import { acceptSeek, cancelSeek, createSeek, listLobby } from './lobby.js';
import { acceptChallenge, cancelChallenge, createChallenge, declineChallenge } from './challenges.js';

export { challengesOf, cleanupMatchmaking, forgetMatchmaking, queueStateOf, touchSeeks } from './maintenance.js';

export const register: Register = (app, deps, ctx) => {
  app.post('/api/mm/join', c => reply(c, async () => joinQueue(deps(), ctx(c), await body(c), realApi)));
  app.post('/api/mm/poll', c => reply(c, async () => pollQueue(deps(), ctx(c), await body(c), realApi)));
  app.post('/api/mm/leave', c => reply(c, () => leaveQueue(deps(), ctx(c))));

  app.get('/api/lobby', c => reply(c, () => listLobby(deps(), ctx(c))));
  app.post('/api/lobby/seek', c => reply(c, async () => createSeek(deps(), ctx(c), await body(c), realApi)));
  app.post('/api/lobby/accept', c => reply(c, async () => acceptSeek(deps(), ctx(c), await body(c), realApi)));
  app.post('/api/lobby/cancel', c => reply(c, async () => cancelSeek(deps(), ctx(c), await body(c))));

  app.post('/api/challenge', c => reply(c, async () => createChallenge(deps(), ctx(c), await body(c), realApi)));
  app.post('/api/challenge/accept', c => reply(c, async () => acceptChallenge(deps(), ctx(c), await body(c), realApi)));
  app.post('/api/challenge/decline', c => reply(c, async () => declineChallenge(deps(), ctx(c), await body(c))));
  app.post('/api/challenge/cancel', c => reply(c, async () => cancelChallenge(deps(), ctx(c), await body(c))));
};
