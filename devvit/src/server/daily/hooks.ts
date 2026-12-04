// What the daily and posts areas need from other areas, injected so their tests don't depend
// on them. index.ts (each folder's register) fills these with the real functions:
//   award   social/achievements.ts award(deps, userId, id)
//   getGame game/service.ts getGame(deps, id)
import type { Deps } from '../core/deps.js';
import type { GameSnapshot } from '../../shared/game.js';

export const hooks: {
  award: (deps: Deps, userId: string, id: string) => Promise<unknown>;
  getGame: (deps: Deps, id: string) => Promise<GameSnapshot | undefined>;
} = {
  award: async () => false,
  getGame: async () => undefined,
};
