// Shared by this area's tests: finished-game summaries and real game codes built with the rules.
import type { GameSnapshot, GameSummary, Mode, TimeControl } from '../../shared/game.js';
import type { Deps } from '../core/deps.js';
import { Match } from '../../../../js/rules/match.js';
import { encodeGame } from '../../../../js/rules/record.js';
import { actionCode, makePosition } from '../../../../js/rules/core.js';
import { K } from './keys.js';

/** Plays actions given as actionCode()s ('e2e4', '@c5c7qn') and returns the game code */
export function codeOf(start: { gap?: string; pieces?: string; positionGap?: string }, codes: string[], finish?: (m: any) => void): string {
  const match = start.pieces
    ? new Match({ position: makePosition({ pieces: start.pieces, gap: start.positionGap ?? 'e3' }) as any })
    : new Match({ gap: start.gap ?? 'e3' });
  for (const code of codes) {
    const action = match.legal.find((a: any) => actionCode(a) === code);
    if (!action) throw new Error(`${code} isn't legal here: ${match.legal.map(actionCode).join(' ')}`);
    match.play(action);
  }
  finish?.(match);
  return encodeGame(match);
}

/** Real games used by several tests */
export const GAMES = {
  /** White, a queen and a rook down, wins with a slide that lifts two pawns (to a knight and a queen) and mates */
  slideMate: () => codeOf({ pieces: 'wKa1 wNf5 wP*c6 wP*d6 bKh8 bP*h7 bQh2 bRh3', positionGap: 'c7' }, ['a1b1', 'h3h4', '@c5c7nq']),
  /** White mates on f7 with the queen on move 5 (gap e5) */
  quickMate: () => codeOf({ gap: 'e5' }, ['e2e4', 'a7a6', 'g1f3', 'a6a5', 'f3g5', 'b7b6', 'd1h5', 'b6b5', 'h5f7']),
  /** The same mate after 10 White moves, none of them slides */
  longPureMate: () => codeOf({ gap: 'e5' }, ['e2e4', 'a7a6', 'b1c3', 'a6a5', 'g1f3', 'b7b6', 'a2a3', 'b6b5', 'b2b3', 'a8a7', 'd2d3', 'a7a6', 'g2g3', 'a6a7', 'f3g5', 'a7a6', 'd1h5', 'a6a7', 'h5f7']),
  /** Knights out and back twice, then White claims threefold repetition */
  repetition: () => codeOf({ gap: 'e3' }, ['b1c3', 'b8c6', 'c3b1', 'c6b8', 'b1c3', 'b8c6', 'c3b1', 'c6b8'], m => m.claimDraw('threefold repetition')),
  /** Two moves each, then Black resigns */
  short: () => codeOf({ gap: 'e3' }, ['b1c3', 'b8c6', 'c3b1', 'c6b8'], m => m.resign('b')),
};

let counter = 0;

/** A finished game summary; by default a rated live 5+5 game that White won by resignation */
export function summary(white: string, black: string, over: Partial<GameSummary> = {}): GameSummary {
  const now = over.endedAt ?? Date.UTC(2026, 11, 3, 12, 0, 0);
  return {
    id: over.id ?? `game${++counter}`,
    code: GAMES.short(),
    mode: 'live', tc: '5+5', rated: true,
    white: { id: `t2_${white.toLowerCase()}`, name: white, rating: 1200, provisional: true },
    black: { id: `t2_${black.toLowerCase()}`, name: black, rating: 1200, provisional: true },
    result: '1-0', termination: 'resign', plies: 4,
    moveTimes: [0, 0, 3000, 4000],
    createdAt: now - 600_000, endedAt: now, source: 'queue',
    ...over,
  };
}

/** Sets a player's rating and rated-game count in a pool directly */
export async function setRating(deps: Deps, userId: string, pool: Mode, rating: number, games: number): Promise<void> {
  await deps.redis.hSet(K.stats(userId), { [`${pool}.r`]: String(rating), [`${pool}.n`]: String(games) });
}

/** A snapshot for the fake getGame, built from a summary */
export function snapshotOf(s: GameSummary, extra: Partial<GameSnapshot> = {}): GameSnapshot {
  return {
    id: s.id, v: 1, code: s.code, mode: s.mode, tc: s.tc as TimeControl, rated: s.rated, white: s.white, black: s.black,
    status: 'over', toMove: 'w', ply: s.plies, clock: { w: 0, b: 0 }, clockAt: s.endedAt, running: null, drawOffer: null,
    result: s.result, termination: s.termination, createdAt: s.createdAt, endedAt: s.endedAt, now: s.endedAt, ...extra,
  };
}
