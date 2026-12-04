// How server areas hear about each other without importing each other: the game area
// announces a finished game; ratings, achievements, leaderboards and the archive listen.
// Handlers run one after another, in the order they registered, inside the request that
// ended the game. A handler must be idempotent (key its work on game.id) and must not throw
// for ordinary reasons: a failure is logged and the others still run.
import type { Deps } from './deps.js';
import type { GameSummary } from '../../shared/game.js';

type Handler = (deps: Deps, game: GameSummary) => Promise<void>;
const ended: Handler[] = [];

export function onGameEnded(handler: Handler): void { ended.push(handler); }

export async function emitGameEnded(deps: Deps, game: GameSummary): Promise<void> {
  for (const handler of ended) {
    try { await handler(deps, game); } catch (error) { deps.log('game-ended handler failed', game.id, error); }
  }
}

/** For tests */
export function clearHandlers(): void { ended.length = 0; }
