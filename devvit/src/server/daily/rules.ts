// The root game's rules and engine (plain JS in ../../../../js), as the daily and posts areas
// use them. The JS has no type declarations and TypeScript's inference from its default
// parameters is too narrow (e.g. `position = null`), so everything passes through here with
// loose types, in one place.
import * as core from '../../../../js/rules/core.js';
import * as fen from '../../../../js/rules/fen.js';
import * as matchJs from '../../../../js/rules/match.js';
import * as record from '../../../../js/rules/record.js';
import * as solve from '../../../../js/rules/solve.js';
import * as notation from '../../../../js/rules/notation.js';
import * as engine from '../../../../js/bot/engine.js';
import * as boardJs from '../../../../js/bot/board.js';

/* eslint-disable @typescript-eslint/no-explicit-any */
export type Pos = any;
export type Action = any;
export type Rules = any;
export type MatchT = any;

const C = core as any, F = fen as any, M = matchJs as any, R = record as any, S = solve as any, N = notation as any, E = engine as any, B = boardJs as any;

export const CANON: Rules = C.CANON;
export const generate: (pos: Pos, rules?: Rules) => Action[] = C.generate;
export const apply: (pos: Pos, a: Action, rules?: Rules) => Pos = C.apply;
export const actionCode: (a: Action) => string = C.actionCode;
export const inCheck: (pos: Pos, color: string) => boolean = C.inCheck;
export const status: (pos: Pos, rules?: Rules) => { over: boolean; winner?: string | null; reason?: string } = C.status;
export const opponent: (c: string) => string = C.opponent;
export const sqName: (i: number) => string = C.sqName;
export const blockName: (b: number) => string = C.blockName;
export const blockOf: (i: number) => number = C.blockOf;
export const kingSquare: (pos: Pos, color: string) => number = C.kingSquare;
export const attackers: (pos: Pos, sq: number, by: string) => number[] = C.attackers;
export const isGapSquare: (pos: Pos, sq: number) => boolean = C.isGapSquare;
export const previewBeforePromotion: (pos: Pos, a: Action) => { squares: any[]; gaps: number[] } = C.previewBeforePromotion;
export const pawnsToPromote: (squares: any[]) => number[] = C.pawnsToPromote;

export const toFEN: (pos: Pos, rules?: Rules) => string = F.toFEN;
export const fromFEN: (text: string) => Pos = F.fromFEN;

export const Match: new (options?: { gap?: string; rules?: Rules; position?: Pos }) => MatchT = M.Match;

export const encodeGame: (match: MatchT) => string = R.encodeGame;
export const decodeGame: (text: string) => { match: MatchT | null; error: string | null; failedAt: number } = R.decodeGame;

export const refutation: (after: Pos, n: number, rules?: Rules) => Action | null = S.refutation;

export const displayNotation: (before: Pos, a: Action, options: { legal: Action[] }) => string = N.displayNotation;

export const chooseAction: (pos: Pos, options: Record<string, unknown>) => { action: Action; score: number; depth: number } | null = E.chooseAction;
export const evaluate: (board: any) => number = E.evaluate;
export const positionHash: (pos: Pos) => number = E.hash;
export const Board: new (rules?: Rules) => { load(pos: Pos): any } = B.Board;
