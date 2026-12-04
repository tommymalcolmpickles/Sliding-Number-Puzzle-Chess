// The real functions matchmaking borrows from the game and social areas (DESIGN.md contract).
// Kept in its own file so the match modules and their tests never load those areas.
import { activeGamesOf, createGame } from '../game/service.js';
import { findUserByName, playerRef, profileOf } from '../social/users.js';
import type { MatchApi } from './common.js';

export const realApi: MatchApi = {
  createGame,
  activeGamesOf,
  playerRef,
  findUserByName,
  // A stored profile exists once someone has opened the app (social's touchUser)
  hasUsedApp: async (deps, userId) => Boolean(await profileOf(deps, userId)),
};
