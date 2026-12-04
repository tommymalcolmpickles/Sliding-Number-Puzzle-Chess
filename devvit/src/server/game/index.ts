// The game area: the referee for online games (service.ts), its routes, clocks and sweep.
//
// For the integrator (server/index.ts):
//   register(app, deps, ctx)              the /api/game/... endpoints
//   sweepDeadlines(deps)                  from /internal/cron/minute
//   setGameReader(getGame)                social's history and profiles read games through it
//   setMeParts({ activeGamesOf })         for GET /api/me
//   onForgetUser(forgetPlayer)            social's purge: end and anonymise a forgotten player's games
// Other areas call createGame, getGame and activeGamesOf (DESIGN.md contract).
import type { Context } from 'hono';
import { body, reply, type Register } from '../core/http.js';
import { abort, act, choosePromotion, draw, GameError, readGame, rematch, resign, sync } from './service.js';

export {
  createGame, getGame, activeGamesOf, sweepDeadlines, forgetPlayer, GameError,
} from './service.js';

/**
 * Like core's reply(), but a refused game request also carries the game as it now stands:
 * { error: { code, message }, game }. A client that gets a 409 shows `game` and carries on.
 */
async function answer(c: Context, run: () => Promise<unknown>): Promise<Response> {
  try {
    return c.json((await run()) ?? { ok: true });
  } catch (error) {
    if (error instanceof GameError && error.game) {
      return c.json({ error: { code: error.code, message: error.message }, game: error.game }, error.status as 409);
    }
    return reply(c, async () => { throw error; });
  }
}

export const register: Register = (app, deps, ctx) => {
  const id = (c: Context) => c.req.param('id');
  app.get('/api/game/:id', c => answer(c, () => readGame(deps(), ctx(c), id(c))));
  app.post('/api/game/:id/sync', c => answer(c, async () => sync(deps(), ctx(c), id(c), await body(c))));
  app.post('/api/game/:id/action', c => answer(c, async () => act(deps(), ctx(c), id(c), await body(c))));
  app.post('/api/game/:id/promo', c => answer(c, async () => choosePromotion(deps(), ctx(c), id(c), await body(c))));
  app.post('/api/game/:id/resign', c => answer(c, () => resign(deps(), ctx(c), id(c))));
  app.post('/api/game/:id/abort', c => answer(c, () => abort(deps(), ctx(c), id(c))));
  app.post('/api/game/:id/draw', c => answer(c, async () => draw(deps(), ctx(c), id(c), await body(c))));
  app.post('/api/game/:id/rematch', c => answer(c, async () => rematch(deps(), ctx(c), id(c), await body(c))));
};
