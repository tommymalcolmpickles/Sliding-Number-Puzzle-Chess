// The shapes the hub and the splash read from the server: the server areas' own types
// (src/shared/*.ts), plus the client's tidied view of /api/me, whose parts come from several
// areas and may be missing (api.ts normalizeMe fills the gaps).
import type { GameSnapshot, Mode, PlayerRef, Side, TimeControl } from '../../shared/game';
import type { ChallengeList, ChallengeView, MatchState, QueueReply, SeekView } from '../../shared/match';
import type {
  AchievementDef, AchievementsResponse, AchievementsSummary, GameListItem, GameSettings, LeaderboardResponse,
  LeaderboardRow, PoolStats, Profile, ProfileResponse, Progress, Ratings, Stats,
} from '../../shared/social';
import type { DailyBoardResponse, DailyBoardRow, DailyMeState, DailyNotStarted, DailyResponse, Streak } from '../../shared/daily';
import type { PostData, SharePostResponse, ShareCommentResponse } from '../../shared/posts';

export type {
  GameSnapshot, Mode, PlayerRef, Side, TimeControl,
  ChallengeList, ChallengeView, MatchState, QueueReply, SeekView,
  AchievementDef, AchievementsResponse, GameListItem, LeaderboardResponse, LeaderboardRow, PoolStats, ProfileResponse, Ratings, Stats,
  DailyBoardResponse, DailyBoardRow, DailyMeState, DailyNotStarted, DailyResponse, Streak,
  PostData, SharePostResponse, ShareCommentResponse,
};

/** What the hub reads from /api/me's `config` */
export interface ServerConfig {
  offerComputerAfterSeconds: number;
  challengeMessages: boolean;
}

/** /api/me, as the client sees it after normalizeMe(): every part present */
export interface Me {
  user: Profile | null;
  ratings: Ratings;
  stats: Stats | null;
  settings: GameSettings;
  /** What the browser game keeps (puzzles solved, the computer's level...): see game/storage.ts */
  progress: Progress;
  achievements: AchievementsSummary | null;
  /** game area: the player's games in progress */
  activeGames: GameSnapshot[];
  /** match area */
  challenges: ChallengeList;
  queue: MatchState | null;
  /** daily area */
  daily: DailyMeState | null;
  config: ServerConfig;
}

export type Board = 'live' | 'corr' | 'daily-puzzle' | 'daily-challenge';
export type AnyBoard = LeaderboardResponse | DailyBoardResponse;
