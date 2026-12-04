// Types for the daily puzzle and the daily challenge (server: src/server/daily), shared with
// the client. The day is the server's, in UTC: 'yyyy-mm-dd'.

/**
 * The computer in the daily challenge. The client runs it (in its Web Worker) and the server
 * re-runs it to check the computer's replies in a submitted game, so it must be deterministic:
 * a fixed depth, no noise (randomness), no opening book, no endgame tables, and no time limit.
 * Call it EXACTLY like this, with nothing else changed:
 *
 *   chooseAction(match.position, { level: CHALLENGE_LEVEL, rules: match.rules, history, now: () => 0, random: () => 0 })
 *
 * where `history` is hash(position) (js/bot/engine.js) of every position since the
 * challenge's starting position, that one and the current one included (as js/Bot.js builds
 * it). The computer never resigns early, never offers or accepts a draw, never claims one,
 * and for its own pawn promoted by the player's slide it takes a queen (Bot.choosePromotion).
 * The server checks all of this. The computer may resign as js/Bot.js does (three of its turns
 * running scored at or below CHALLENGE_RESIGN_BELOW): the server re-checks those scores.
 */
export const CHALLENGE_LEVEL = Object.freeze({ name: 'Daily', depth: 3, ms: 1e12, theirSlides: 'all', noise: 0 });
export const CHALLENGE_RESIGN_BELOW = -1500;

/** Before the first day: the daily features are off and say when they start (null if the setting is unreadable) */
export interface DailyNotStarted { started: false; startsOn: string | null }

export interface Streak { current: number; best: number }
export interface DailyStreaks { puzzle: Streak; challenge: Streak }

/** The puzzle as a player sees it (never the answer) */
export interface DailyPuzzleView {
  number: number;          // the daily number: day 1 is the first day
  title: string;
  fen: string;             // SNPC-FEN of the starting position
  goal: string;            // 'mate 2' | 'survive 1'
  goalText: string;        // 'White to move: mate in 2'
  /** The logged-in player's scored attempt today */
  attempt?: PuzzleAttemptView;
}

export interface PuzzleAttemptView {
  state: 'new' | 'playing' | 'solved' | 'gave-up';
  /** Actions on the board in this attempt: the accepted line, then any play off it */
  line: string[];
  off: string[];
  step: number;            // line.length + off.length: send it with the next step
  mistakes: number;
  hints: number;
  /** Milliseconds from the first request to the solve (server clock), once solved */
  ms?: number;
  rank?: number;
  note?: string;           // the puzzle's explanation, once finished
}

/** POST /api/daily/puzzle/step { day, step, action } and POST /api/daily/puzzle/check { day, actions } */
export interface StepResponse {
  /**
   * right: on the line, `reply` follows and the player goes on. continue: off the line, `reply`
   * is the defence and the player plays on (`movesLeft`). solved. retry: a verdict (`message`),
   * the board goes back to the last position on the line (`line`). `mistake` is false only
   * for a slower win, which isn't counted.
   */
  result: 'right' | 'continue' | 'solved' | 'retry';
  played: string;          // the action as played (a promoting slide carries the opponent's choice)
  reply?: string;
  message?: string;
  mistake: boolean;
  movesLeft?: number;
  /** The scored attempt after this step (absent for /check) */
  attempt?: PuzzleAttemptView;
  /** Once solved: the puzzle's explanation */
  note?: string;
}

/** POST /api/daily/puzzle/hint { day } (scored) or { day, actions, level } (practice) */
export interface HintResponse { text: string; block?: string; square?: string; hints: number }

/** POST /api/daily/puzzle/solution { day } (after 3 mistakes; ends the scored attempt unsolved) */
export interface SolutionResponse { actions: string[]; attempt?: PuzzleAttemptView }

export type ChallengeResult = 'win' | 'draw' | 'loss';

export interface DailyChallengeView {
  number: number;
  fen: string;             // the day's starting position, the same for everyone
  side: 'w' | 'b';         // the player's side (the side to move in `fen`)
  level: typeof CHALLENGE_LEVEL;
  attempt?: ChallengeAttemptView;
}

export interface ChallengeAttemptView {
  state: 'new' | 'playing' | 'finished';
  /** The game so far, as last saved (js/rules/record.js encodeGame), to resume */
  saved?: string;
  result?: ChallengeResult;
  turns?: number;          // the player's own actions
  rank?: number;
}

/** POST /api/daily/challenge/start { day } */
export interface ChallengeStartResponse extends DailyChallengeView { scored: boolean }
/** POST /api/daily/challenge/finish { day, code } */
export interface ChallengeFinishResponse {
  result: ChallengeResult;
  turns: number;
  scored: boolean;
  rank?: number;
  /** How many of the computer's replies the server re-ran (all, unless the game was very long) */
  checked: number;
  replies: number;
}

/** GET /api/daily */
export interface DailyResponse {
  started: true;
  day: string;
  number: number;
  /** ms until the next day starts (server clock) */
  nextIn: number;
  puzzle: DailyPuzzleView;
  challenge: DailyChallengeView;
  streaks?: DailyStreaks;
  /** The day's post, if made */
  postId?: string;
}

/** For /api/me: today's status and the streaks */
export type DailyMeState =
  | DailyNotStarted
  | {
    started: true;
    day: string;
    number: number;
    puzzle: { done: boolean; state: PuzzleAttemptView['state']; mistakes?: number; rank?: number };
    challenge: { done: boolean; state: ChallengeAttemptView['state']; result?: ChallengeResult; rank?: number };
    streaks: DailyStreaks;
  };

/** GET /api/leaderboard?board=daily-puzzle|daily-challenge&day=&around=1 */
export interface DailyBoardRow {
  rank: number;
  name: string;
  /** Puzzle: solved, mistakes, hints, seconds. Challenge: result, turns. */
  solved?: boolean;
  mistakes?: number;
  hints?: number;
  seconds?: number;
  result?: ChallengeResult;
  turns?: number;
}
export interface DailyBoardResponse {
  board: 'daily-puzzle' | 'daily-challenge';
  day: string;
  players: number;
  top: DailyBoardRow[];
  me?: DailyBoardRow | null;
  around?: DailyBoardRow[];
}
