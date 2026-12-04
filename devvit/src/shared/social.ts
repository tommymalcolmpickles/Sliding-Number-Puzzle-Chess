// Types for the social endpoints (profiles, ratings, stats, history, leaderboards,
// achievements, settings and progress), shared by the server and the client.
import type { Mode, Termination, TimeControl } from './game.js';

/** A player as the app knows them */
export interface Profile {
  id: string;
  name: string;
  firstSeen: number;
  lastSeen: number;
}

export interface Rating {
  rating: number;
  /** Fewer than PROVISIONAL_GAMES rated games in this pool: the rating still moves fast and the player is left off the leaderboard */
  provisional: boolean;
  /** Rated games finished in this pool */
  games: number;
}
export type Ratings = Record<Mode, Rating>;

export const START_RATING = 1200;
export const PROVISIONAL_GAMES = 10;
export const RATING_FLOOR = 100;

/** Counters for one pool (live or correspondence), rated and unrated games together */
export interface PoolStats {
  games: number;
  wins: number;
  losses: number;
  draws: number;
  /** Wins in a row right now, and the longest run */
  streak: number;
  bestStreak: number;
  white: { games: number; wins: number };
  black: { games: number; wins: number };
  /** Highest rating reached in this pool */
  peak: number;
}

export interface Stats {
  live: PoolStats;
  corr: PoolStats;
  /** Both pools together */
  all: { games: number; wins: number; losses: number; draws: number; streak: number; bestStreak: number };
  /** Games finished at each time control */
  controls: Partial<Record<TimeControl, number>>;
}

// ---------- Settings and progress ----------

/**
 * The settings the server keeps, with the values each may take. This mirrors js/Settings.js
 * (plus 'auto' for the layout, which follows the device: Studio in light mode, Midnight glass
 * in dark). PUT /api/me/settings rejects any other key or value.
 */
export const SETTINGS_SCHEMA = {
  layout: ['auto', 'classic', 'studio', 'wood', 'midnight', 'broadcast', 'focus'],
  pieceSet: ['standard', 'bold'],
  sound: 'boolean',
  animation: ['auto', 'normal', 'fast', 'off'],
  confirmSlides: ['auto', 'multi', 'all', 'off'],
  blockNames: 'boolean',
  rights: 'boolean',
  seams: 'boolean',
  highContrast: 'boolean',
  takebacks: 'boolean',
  movesOpen: 'boolean',
} as const;
export type SettingKey = keyof typeof SETTINGS_SCHEMA;
export type GameSettings = Partial<{
  [K in SettingKey]: (typeof SETTINGS_SCHEMA)[K] extends 'boolean' ? boolean : (typeof SETTINGS_SCHEMA)[K] extends readonly (infer V)[] ? V : never
}>;
export const SETTINGS_MAX_BYTES = 2 * 1024;

/**
 * Progress: whatever the browser game kept in localStorage (puzzles solved, coach seen,
 * computer level...). Opaque to the server, a JSON object of at most PROGRESS_MAX_BYTES.
 * PUT /api/me/progress MERGES it into what is stored, key by key (nested objects too), so two
 * devices don't wipe each other's progress. A key set to null is removed.
 */
export type Progress = Record<string, unknown>;
export const PROGRESS_MAX_BYTES = 32 * 1024;

// ---------- Achievements ----------

export interface AchievementDef {
  id: string;
  name: string;
  description: string;
  /** Hidden in the list until earned */
  secret?: boolean;
}

/** GET /api/achievements. Secret achievements not yet earned come back as { id, name: 'Secret', description, secret: true }. */
export interface AchievementsResponse {
  all: AchievementDef[];
  /** id -> unlocked at (ms) */
  mine: Record<string, number>;
}

export interface AchievementsSummary {
  unlocked: number;
  total: number;
  /** The latest few, newest first */
  recent: { id: string; at: number }[];
}

// ---------- /api/me ----------

export interface MeResponse {
  user: Profile | null;
  ratings?: Ratings;
  stats?: Stats;
  settings?: GameSettings;
  progress?: Progress;
  achievements?: AchievementsSummary;
  /** From the match, game and daily areas; null when that part isn't available */
  activeGames?: unknown;
  challenges?: unknown;
  queue?: unknown;
  daily?: unknown;
  config: Record<string, unknown>;
}

// ---------- History and profiles ----------

export interface GameListPlayer { name: string; rating: number; provisional: boolean }

/** One finished game in a history list */
export interface GameListItem {
  id: string;
  mode: Mode;
  tc: TimeControl;
  rated: boolean;
  white: GameListPlayer;
  black: GameListPlayer;
  result: '1-0' | '0-1' | '1/2-1/2' | '*';
  termination?: Termination;
  ratingChange?: { w: number; b: number };
  endedAt?: number;
  plies: number;
  /** The game code (js/rules/record.js), for a thumbnail of the final position or a replay */
  code: string;
}

/** GET /api/games: newest first. Pass `next` back as `before` for the next page (absent on the last page). */
export interface GamesResponse { games: GameListItem[]; next?: string }

export interface ProfileResponse {
  profile: { name: string; firstSeen: number };
  ratings: Ratings;
  stats: Stats;
  /** Earned achievements, newest first */
  achievements: { id: string; at: number }[];
  recentGames: GameListItem[];
}

// ---------- Leaderboards ----------

export interface LeaderboardRow { rank: number; name: string; rating: number; games: number }

export interface LeaderboardResponse {
  board: Mode;
  top: LeaderboardRow[];
  /** With around=1 and a logged-in caller: the caller's place (null if not on the board) and the rows around it */
  me?: LeaderboardRow | null;
  around?: LeaderboardRow[];
  /** With around=1, when the caller isn't on the board: why, in words a player understands */
  why?: string;
}
