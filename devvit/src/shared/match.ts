// Types shared by the server and the client for finding an opponent: the live queue, the open
// challenge board (lobby) and challenges by name. Endpoints are listed in devvit/DESIGN.md.
import type { Mode, TimeControl } from './game.js';

// ---------- The live queue: POST /api/mm/join, /api/mm/poll, /api/mm/leave ----------

/** POST /api/mm/join body. tc is one of LIVE_CONTROLS. */
export interface JoinRequest { tc: TimeControl; rated: boolean }

/**
 * What join and poll answer.
 *  queued:  still searching (poll again in about 3 s; a ticket not polled for 15 s is dropped)
 *  matched: a game was found (or you already had a live game going): open gameId
 *  idle:    you are not in a queue (left, dropped for not polling, or never joined): join again
 */
export interface QueueReply {
  state: 'queued' | 'matched' | 'idle';
  gameId?: string;
  tc?: TimeControl;
  rated?: boolean;
  /** Seconds spent searching */
  waited: number;
  /** How far (rating points either way) an opponent may be from you right now; null = anyone */
  window: number | null;
  /** How many others are searching in this queue now */
  waiting: number;
  /** True once config.offerComputerAfterSeconds have passed: offer a computer game while the search goes on */
  offerComputer?: boolean;
}

/** The queue's rating window: ±100 at first, +50 every 5 s, anyone after 60 s. */
export const WINDOW_START = 100;
export const WINDOW_STEP = 50;
export const WINDOW_STEP_SECONDS = 5;
export const WINDOW_OPEN_SECONDS = 60;
/** Seconds without a poll after which a queue ticket is dropped */
export const QUEUE_STALE_SECONDS = 15;

/** The window (± rating points) after waiting this long; Infinity = anyone */
export function searchWindow(waitedMs: number): number {
  if (waitedMs >= WINDOW_OPEN_SECONDS * 1000) return Infinity;
  return WINDOW_START + WINDOW_STEP * Math.floor(Math.max(0, waitedMs) / (WINDOW_STEP_SECONDS * 1000));
}

// ---------- The open challenge board: GET /api/lobby, POST /api/lobby/seek, /accept, /cancel ----------

/** POST /api/lobby/seek body. allowCorr: a live seek accepted after I've left becomes a correspondence game. */
export interface SeekRequest { mode: Mode; tc: TimeControl; rated: boolean; allowCorr: boolean }

export interface SeekView {
  id: string;
  mode: Mode;
  tc: TimeControl;
  rated: boolean;
  allowCorr: boolean;
  maker: { id: string; name: string; rating: number; provisional: boolean };
  createdAt: number;
  /** When it disappears unless refreshed (live: 10 minutes after its maker last looked at the lobby) */
  expiresAt: number;
  /** The caller's own seek */
  mine: boolean;
  /** A live seek whose maker hasn't been seen for 30 s: accepting it makes a correspondence game (allowCorr) or fails */
  away: boolean;
}

export interface LobbyReply { seeks: SeekView[] }
export interface SeekReply { seek: SeekView }
/** mode/tc are what the game became: a live seek accepted while its maker was away turns into DEFAULT_CORR_CONTROL */
export interface AcceptSeekReply { gameId: string; mode: Mode; tc: TimeControl }

/** On LOBBY_CHANNEL (shared/game.ts): something changed; refetch GET /api/lobby (or drop `id` on 'remove') */
export interface LobbyMessage { t: 'lobby'; change: 'add' | 'remove'; id: string }

export const LIVE_SEEK_IDLE_MINUTES = 10;
export const CORR_SEEK_DAYS = 7;
export const SEEK_AWAY_SECONDS = 30;
/** The control a live seek becomes when it turns into a correspondence game */
export const DEFAULT_CORR_CONTROL: TimeControl = 'd3';

// ---------- Challenges by name: POST /api/challenge, /accept, /decline, /cancel ----------

export type ColorChoice = 'w' | 'b' | 'random';

export interface ChallengeRequest { username: string; mode: Mode; tc: TimeControl; rated: boolean; color: ColorChoice }

export interface ChallengeView {
  id: string;
  from: { id: string; name: string };
  to: { id: string; name: string };
  mode: Mode;
  tc: TimeControl;
  rated: boolean;
  /** The colour the CHALLENGER plays */
  color: ColorChoice;
  createdAt: number;
  expiresAt: number;
  /** True when the caller is the one challenged */
  incoming: boolean;
}

export interface ChallengeReply {
  challenge: ChallengeView;
  /** For the client's share sheet. data (<= 1024 characters) is JSON: { "challenge": id } */
  share: { text: string; data: string };
  /** Whether the app account sent the player a private message about it */
  messaged: boolean;
}

export interface AcceptChallengeReply { gameId: string }

/** /api/me's `challenges` (newest first, at most 50 each way) */
export interface ChallengeList { incoming: ChallengeView[]; outgoing: ChallengeView[] }

/** /api/me's `queue`: what the caller is searching for right now */
export interface MatchState {
  queue: { tc: TimeControl; rated: boolean; joinedAt: number } | null;
  /** A queue match just made (the client should open it) */
  matchedGameId?: string;
  seeks: SeekView[];
}

export const CHALLENGE_DAYS = 7;

/** "5+5" -> "5 min + 5 s", "d3" -> "3 days a move" */
export function describeControl(tc: TimeControl): string {
  if (tc.startsWith('d')) {
    const days = Number(tc.slice(1));
    return `${days} ${days === 1 ? 'day' : 'days'} a move`;
  }
  const [minutes, increment] = tc.split('+');
  return `${minutes} min + ${increment} s`;
}
