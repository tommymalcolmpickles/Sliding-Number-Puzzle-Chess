// The rules engine the referee runs: the browser game's own js/rules modules (plain ES
// modules, no dependencies), with the types this area relies on. Everything the server
// decides about the game itself goes through these: no rule is enforced by the client alone.
import { Match as MatchJs } from '../../../../js/rules/match.js';
import * as recordJs from '../../../../js/rules/record.js';
import * as onlineJs from '../../../../js/rules/online.js';
import * as coreJs from '../../../../js/rules/core.js';
import type { Side } from '../../shared/game.js';

export interface Piece { id: number; t: 'k' | 'q' | 'r' | 'b' | 'n' | 'p'; c: Side; moved: boolean }
export interface Position {
  squares: (Piece | null)[];
  gaps: number[];
  toMove: Side;
  ep: unknown;
  ko: unknown;
  halfmove: number;
  fullmove: number;
}
export type Action =
  | { type: 'move'; from: number; to: number; promo?: string; ep?: boolean; castle?: unknown }
  | { type: 'slide'; origin: number; gap: number; promos?: string[] };

/** Match.result: reason is one of the strings listed in js/rules/match.js */
export interface MatchResult { winner: Side | null; reason: string; bySlide: boolean }

export interface MatchLike {
  readonly start: Position;
  readonly position: Position;
  readonly actions: Action[];
  readonly rules: unknown;
  readonly result: MatchResult | null;
  readonly over: boolean;
  readonly toMove: Side;
  readonly legal: Action[];
  play(action: Action): Action;
  claims(): string[];
  claimDraw(kind: string): void;
  agreeDraw(): void;
  resign(color: Side): void;
  timeout(color: Side, drawn?: boolean): void;
  abort(): void;
}

/** A promoting slide waiting for the pawns' owner (js/rules/online.js readAction) */
export interface PendingRead { slide: string; chooser: Side; squares: string[]; moverPieces: string }

export type ReadResult =
  | { action: Action; pending?: undefined; error?: undefined }
  | { pending: PendingRead; action?: undefined; error?: undefined }
  | { error: string; needsPiece?: boolean; action?: undefined; pending?: undefined };

export const newMatch = (gap: 'e3' | 'e5'): MatchLike => new MatchJs({ gap }) as unknown as MatchLike;

export const encodeGame = recordJs.encodeGame as unknown as (match: MatchLike) => string;
export const decodeGame = recordJs.decodeGame as unknown as (code: string) => { match: MatchLike | null; error: string | null; failedAt: number };
export const resultToken = recordJs.resultToken as unknown as (match: MatchLike) => '1-0' | '0-1' | '1/2-1/2' | '*';

export const readAction = onlineJs.readAction as unknown as (match: MatchLike, code: string) => ReadResult;
export const completePromotion = onlineJs.completePromotion as unknown as
  (match: MatchLike, pending: PendingRead, pieces: string) => { action: Action; error?: undefined } | { error: string; action?: undefined };
export const moverCode = onlineJs.moverCode as unknown as (position: Position, action: Action) => string;
export const slidePromotions = onlineJs.slidePromotions as unknown as
  (position: Position, origin: number, gap: number) => { sq: number; square: string; owner: Side }[];
export const canMate = onlineJs.canMate as unknown as (position: Position, side: Side) => boolean;
export const parseCode = onlineJs.parseCode as unknown as (code: unknown) => object | null;

export const applyAction = coreJs.apply as unknown as (position: Position, action: Action, rules?: unknown) => Position;
export const opponent = (side: Side): Side => (side === 'w' ? 'b' : 'w');

/** The position before action number `ply` (0 = the start), replayed from the start */
export function positionBefore(match: MatchLike, ply: number): Position {
  let position = match.start;
  for (let i = 0; i < ply; i++) position = applyAction(position, match.actions[i], match.rules);
  return position;
}
