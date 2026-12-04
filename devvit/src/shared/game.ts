// Types shared by the server and the client for one online game. The game itself is the
// game code of js/rules/record.js (encodeGame/decodeGame): about 200 characters for 80
// plies, and everything else here is about who, when and how it ended.

export type Side = 'w' | 'b';
export type Mode = 'live' | 'corr';

/**
 * Time controls.
 *  live: '<minutes>+<increment seconds>', one of LIVE_CONTROLS
 *  corr: 'd<days per move>', one of CORR_CONTROLS
 */
export const LIVE_CONTROLS = ['3+2', '5+5', '10+5', '15+10', '30+20'] as const;
export const CORR_CONTROLS = ['d1', 'd3', 'd7'] as const;
export type TimeControl = (typeof LIVE_CONTROLS)[number] | (typeof CORR_CONTROLS)[number];

/** A time control in milliseconds: live = base time + increment per action; corr = a fresh allowance per move */
export type Clocking = { mode: 'live'; baseMs: number; incrementMs: number } | { mode: 'corr'; perMoveMs: number };

export function clocking(tc: TimeControl): Clocking {
  if (tc[0] === 'd') return { mode: 'corr', perMoveMs: Number(tc.slice(1)) * 86_400_000 };
  const [minutes, seconds] = tc.split('+').map(Number);
  return { mode: 'live', baseMs: minutes * 60_000, incrementMs: seconds * 1000 };
}

/**
 * Live games: the clocks start once each side has made its first action. Until then the side
 * to act has this long to make it, or the game is aborted (no result). Correspondence games
 * run the day clock from the start, and an unanswered first move also aborts.
 */
export const FIRST_MOVE_SECONDS = 60;

export interface PlayerRef {
  id: string;            // Reddit user id 't2_...'
  name: string;          // Reddit username
  rating: number;        // at the start of the game, in this mode's pool
  provisional: boolean;
}

/** What it takes to start a game. game/service.ts createGame() draws the gap and the colours (unless given). */
export interface GameSpec {
  mode: Mode;
  tc: TimeControl;
  rated: boolean;
  /** The two players. If `white` is omitted the colours are drawn at random. */
  players: [PlayerRef, PlayerRef];
  white?: string;        // a player id
  source: 'queue' | 'lobby' | 'challenge' | 'rematch';
}

export type GameStatus =
  | 'active'             // someone is to move
  | 'promo'              // a slide carried a pawn to its last rank: its OWNER must choose the piece (see pending)
  | 'over';

/** How a game ended, beyond what the rules themselves decide */
export type Termination =
  | 'checkmate' | 'stalemate' | 'insufficient' | 'repetition' | 'moves'   // from the rules (Match.result)
  | 'resign' | 'agreed' | 'claimed'
  | 'timeout'            // a clock ran out (a draw if the winner couldn't possibly mate)
  | 'abandoned'          // a live player left and did not return in time
  | 'aborted';           // ended before each side had moved once: no result, no rating change

/** Everything a client needs to show a game. Sent whole on every change: clients keep the highest `v`. */
export interface GameSnapshot {
  id: string;
  v: number;             // goes up by one with every change
  code: string;          // encodeGame(match): rules, starting gap, every action, ending
  mode: Mode;
  tc: TimeControl;
  rated: boolean;
  white: PlayerRef;
  black: PlayerRef;
  status: GameStatus;
  toMove: Side;
  ply: number;           // actions played so far
  /** Milliseconds left for each side as of `clockAt` (live), or ms until the mover's deadline (corr) */
  clock: { w: number; b: number };
  /** Server time (ms) when `clock` was measured; the side on the move has been running since then */
  clockAt: number;
  /** Whose clock is running: the side to move, or the pawn's owner while status is 'promo'; null when over or before the first move in live games */
  running: Side | null;
  /**
   * While status is 'promo': who must choose, and for which squares (the slide is already played provisionally).
   * `code`, `ply` and `toMove` still describe the game BEFORE the slide (toMove is the slider); the
   * board to show is js/rules/online.js pendingBoard(position, pending.slide). `slide` is the bare
   * slide code ('@e5e7'); `moverPieces` holds the slider's letters for their own pawns when one slide
   * promoted pawns of both colours (rare; '' otherwise). The chooser always moves next.
   */
  pending?: { chooser: Side; squares: string[]; slide: string; moverPieces?: string };
  drawOffer: Side | null;
  result?: '1-0' | '0-1' | '1/2-1/2' | '*';
  termination?: Termination;
  /** Rating changes, once over and rated */
  ratingChange?: { w: number; b: number };
  createdAt: number;
  endedAt?: number;
  /** Server time when this snapshot was made (for clock sync) */
  now: number;
  /** The id of the rematch game, once both agreed */
  rematch?: string;
  /** Who has offered a rematch (after the game), until it is answered */
  rematchOffer?: Side | null;
  /** Live games before the clocks start: when the game is aborted unless the side to act has acted (server ms) */
  firstMoveBy?: number;
}

/** What listeners of a finished game get (core/events.ts) */
export interface GameSummary {
  id: string;
  code: string;
  mode: Mode;
  tc: TimeControl;
  rated: boolean;
  white: PlayerRef;
  black: PlayerRef;
  result: '1-0' | '0-1' | '1/2-1/2' | '*';
  termination: Termination;
  plies: number;
  /** Milliseconds each action took, in order (for analysis and fair play) */
  moveTimes: number[];
  createdAt: number;
  endedAt: number;
  source: GameSpec['source'];
}

/** Realtime: on channel gameChannel(id), every message is { t: 'game', event, game: GameSnapshot } */
export type GameEvent = 'start' | 'action' | 'promo' | 'draw-offer' | 'draw-declined' | 'end' | 'rematch-offer' | 'rematch' | 'rematch-declined' | 'presence';
export interface GameMessage { t: 'game'; event: GameEvent; game: GameSnapshot; from?: Side }

/** Realtime: on channel userChannel(userId), things addressed to one player */
export type UserMessage =
  | { t: 'matched'; gameId: string }
  | { t: 'challenge'; challengeId: string; from: string }
  | { t: 'challenge-answer'; challengeId: string; accepted: boolean; gameId?: string }
  | { t: 'your-turn'; gameId: string }
  | { t: 'achievement'; id: string };

/** Channel names may hold only letters, digits and underscores */
export const gameChannel = (gameId: string): string => `game_${gameId}`;
export const userChannel = (userId: string): string => `user_${userId.replace(/[^a-zA-Z0-9_]/g, '')}`;
export const LOBBY_CHANNEL = 'lobby';

// ---------- Requests and replies of /api/game/:id/... ----------

/**
 * POST /action. `ply` is the snapshot's ply the player acted on. `code`: what the player decided,
 * as js/rules/online.js moverCode(): a move's actionCode ('e2e4', 'e7e8q'); a slide's blocks plus
 * a letter for each of the slider's OWN pawns it promotes ('@e5e3', '@a5a7q'). The owner of any
 * other pawn the slide promotes chooses afterwards with /promo.
 */
export interface ActionRequest { ply: number; code: string }
/** POST /promo: the pawns' owner's letters (q r b n), one per pending.squares, in that order */
export interface PromoRequest { ply: number; pieces: string }
/** POST /draw. kind (for claim): 'threefold' | 'fifty'; omitted = whichever can be claimed */
export interface DrawRequest { action: 'offer' | 'accept' | 'decline' | 'claim'; kind?: 'threefold' | 'fifty' }
export interface RematchRequest { action: 'offer' | 'accept' | 'decline' }

/** What every /api/game endpoint answers (rematch adds gameId once a rematch exists) */
export interface GameReply { game: GameSnapshot; gameId?: string }
/**
 * An error from a game endpoint: { error: { code, message }, game? }. A 409 (codes 'stale',
 * 'over', 'not-your-turn', ...) carries the current snapshot in `game`: show it and carry on.
 */
export interface GameErrorReply { error: { code: string; message: string }; game?: GameSnapshot }
