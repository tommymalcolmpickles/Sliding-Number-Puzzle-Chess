// How a game is kept in Redis, and the indexes this area owns. A game is its game code (the
// rules replay it, so nothing in it is trusted) plus bookkeeping: players, clocks, offers and
// how it ended. Reads never need the rules: everything a snapshot shows is stored as is.
import { ApiError } from '../core/deps.js';
import {
  clocking, CORR_CONTROLS, LIVE_CONTROLS,
  type GameSnapshot, type GameSpec, type GameStatus, type Mode, type PlayerRef, type Side, type Termination, type TimeControl,
} from '../../shared/game.js';

export const K = {
  game: (id: string) => `g:${id}`,
  /** gameId -> the deadline (ms) of the game's running clock: the minute sweep reads it by score */
  active: 'g:active',
  /** gameId -> endedAt: every finished game */
  done: 'g:done',
  /**
   * gameId -> when to retry announcing its end. A game goes in here in the same transaction
   * that ends it and leaves once emitGameEnded has run; if the request died in between, the
   * sweep announces it after the lease (listeners are idempotent).
   */
  unfiled: 'g:unfiled',
  /** gameId -> last change (ms): a player's games in progress */
  userActive: (userId: string) => `u:${userId}:active`,
};

/** A promoting slide waiting for its pawns' owner. ms: how long the slider took (it joins moveTimes once complete). */
export interface StoredPending { slide: string; chooser: Side; squares: string[]; moverPieces: string; ms: number }

export interface GameRecord {
  id: string;
  v: number;
  code: string;                 // encodeGame: never includes a pending slide
  mode: Mode;
  tc: TimeControl;
  rated: boolean;
  white: PlayerRef;
  black: PlayerRef;
  status: GameStatus;
  toMove: Side;
  ply: number;
  clock: { w: number; b: number };
  clockAt: number;
  running: Side | null;
  firstMoveBy?: number;
  pending?: StoredPending;
  drawOffer: Side | null;
  /** How many actions had been made when each side last offered a draw (one offer per turn) */
  lastOffer: { w?: number; b?: number };
  result?: '1-0' | '0-1' | '1/2-1/2' | '*';
  termination?: Termination;
  createdAt: number;
  endedAt?: number;
  /** When the side now acting began their turn (for moveTimes) */
  turnAt: number;
  moveTimes: number[];
  source: GameSpec['source'];
  rematch?: string;
  rematchOffer: Side | null;
}

const num = (n: number | undefined) => (n === undefined ? '' : String(n));

export function toHash(g: GameRecord): Record<string, string> {
  return {
    id: g.id, v: String(g.v), code: g.code, mode: g.mode, tc: g.tc, rated: g.rated ? '1' : '0',
    white: JSON.stringify(g.white), black: JSON.stringify(g.black),
    status: g.status, toMove: g.toMove, ply: String(g.ply),
    clock: JSON.stringify(g.clock), clockAt: String(g.clockAt), running: g.running ?? '', firstMoveBy: num(g.firstMoveBy),
    pending: g.pending ? JSON.stringify(g.pending) : '',
    drawOffer: g.drawOffer ?? '', lastOffer: JSON.stringify(g.lastOffer),
    result: g.result ?? '', termination: g.termination ?? '',
    createdAt: String(g.createdAt), endedAt: num(g.endedAt), turnAt: String(g.turnAt),
    moveTimes: JSON.stringify(g.moveTimes), source: g.source,
    rematch: g.rematch ?? '', rematchOffer: g.rematchOffer ?? '',
  };
}

const side = (text: string | undefined): Side | null => (text === 'w' || text === 'b' ? text : null);
const optNumber = (text: string | undefined) => (text ? Number(text) : undefined);

/** The stored game, or undefined if there is none. A record that can't be read is a server error. */
export function fromHash(h: Record<string, string>): GameRecord | undefined {
  if (!h || !h.id) return undefined;
  try {
    const g: GameRecord = {
      id: h.id, v: Number(h.v), code: h.code, mode: h.mode as Mode, tc: h.tc as TimeControl, rated: h.rated === '1',
      white: JSON.parse(h.white), black: JSON.parse(h.black),
      status: h.status as GameStatus, toMove: side(h.toMove) ?? 'w', ply: Number(h.ply),
      clock: JSON.parse(h.clock), clockAt: Number(h.clockAt), running: side(h.running), firstMoveBy: optNumber(h.firstMoveBy),
      pending: h.pending ? JSON.parse(h.pending) : undefined,
      drawOffer: side(h.drawOffer), lastOffer: h.lastOffer ? JSON.parse(h.lastOffer) : {},
      result: (h.result || undefined) as GameRecord['result'], termination: (h.termination || undefined) as Termination | undefined,
      createdAt: Number(h.createdAt), endedAt: optNumber(h.endedAt), turnAt: Number(h.turnAt),
      moveTimes: h.moveTimes ? JSON.parse(h.moveTimes) : [], source: h.source as GameSpec['source'],
      rematch: h.rematch || undefined, rematchOffer: side(h.rematchOffer),
    };
    if (!Number.isFinite(g.v) || !g.code || !['active', 'promo', 'over'].includes(g.status)) throw new Error('bad record');
    return g;
  } catch (error) {
    throw new ApiError(500, 'server', 'This game\'s record is damaged.');
  }
}

/** Actions made so far, counting a promoting slide that waits for the owner's choice */
export const actionsMade = (g: GameRecord): number => g.ply + (g.pending ? 1 : 0);

/**
 * When the game ends unless someone acts: the running clock's end, or (live games before the
 * clocks start) the first-move deadline. undefined once over.
 */
export function deadlineOf(g: GameRecord): number | undefined {
  if (g.status === 'over') return undefined;
  if (g.running) return g.clockAt + g.clock[g.running];
  return g.firstMoveBy;
}

export const isDue = (g: GameRecord, now: number): boolean => {
  const deadline = deadlineOf(g);
  return deadline !== undefined && now >= deadline;
};

export function playerId(g: GameRecord, s: Side): string { return s === 'w' ? g.white.id : g.black.id; }

/** The caller's colour in this game, or undefined for anyone else (spectators, forgotten players) */
export function sideOf(g: GameRecord, userId: string | undefined): Side | undefined {
  if (!userId) return undefined;
  if (g.white.id === userId) return 'w';
  if (g.black.id === userId) return 'b';
  return undefined;
}

export function toSnapshot(g: GameRecord, now: number, ratingChange?: { w: number; b: number }): GameSnapshot {
  const snap: GameSnapshot = {
    id: g.id, v: g.v, code: g.code, mode: g.mode, tc: g.tc, rated: g.rated,
    white: { ...g.white }, black: { ...g.black },
    status: g.status, toMove: g.toMove, ply: g.ply,
    clock: { ...g.clock }, clockAt: g.clockAt, running: g.running,
    drawOffer: g.drawOffer, createdAt: g.createdAt, now,
    rematchOffer: g.rematchOffer,
  };
  if (g.pending) snap.pending = { chooser: g.pending.chooser, squares: [...g.pending.squares], slide: g.pending.slide, moverPieces: g.pending.moverPieces };
  if (g.firstMoveBy !== undefined) snap.firstMoveBy = g.firstMoveBy;
  if (g.result) snap.result = g.result;
  if (g.termination) snap.termination = g.termination;
  if (g.endedAt !== undefined) snap.endedAt = g.endedAt;
  if (g.rematch) snap.rematch = g.rematch;
  if (ratingChange) snap.ratingChange = ratingChange;
  return snap;
}

// ---------- Checking a GameSpec (createGame is called by other areas, never by players) ----------

const SOURCES: readonly GameSpec['source'][] = ['queue', 'lobby', 'challenge', 'rematch'];

function goodRef(p: unknown): p is PlayerRef {
  const r = p as PlayerRef;
  return !!r && typeof r === 'object' && typeof r.id === 'string' && r.id.length > 0 && r.id.length <= 40
    && typeof r.name === 'string' && r.name.length <= 40
    && typeof r.rating === 'number' && Number.isFinite(r.rating) && typeof r.provisional === 'boolean';
}

export function checkSpec(spec: GameSpec): void {
  const bad = (why: string) => new ApiError(400, 'bad-game', `Can't start that game (${why}).`);
  if (!spec || (spec.mode !== 'live' && spec.mode !== 'corr')) throw bad('mode');
  const controls: readonly string[] = spec.mode === 'live' ? LIVE_CONTROLS : CORR_CONTROLS;
  if (!controls.includes(spec.tc)) throw bad('time control');
  if (typeof spec.rated !== 'boolean') throw bad('rated');
  if (!Array.isArray(spec.players) || spec.players.length !== 2 || !spec.players.every(goodRef)) throw bad('players');
  if (spec.players[0].id === spec.players[1].id) throw bad('a player can\'t play themselves');
  if (spec.white !== undefined && !spec.players.some(p => p.id === spec.white)) throw bad('white');
  if (!SOURCES.includes(spec.source)) throw bad('source');
  clocking(spec.tc);
}
