// The client's way to the server and to Reddit, in one object the screens receive
// (`Services`), so the mock (src/client/mock/) can stand in for all of it.
//
//   api        a typed wrapper for every endpoint in DESIGN.md's table; a failed call throws
//              ApiError, whose `message` is written for the player
//   platform   Reddit's side: expanded mode, the share sheet, links, toasts, the context
//   subscribe  realtime channels (the server sends, we listen)
//
// The Devvit client package is used only through `devvitPlatform()` and `devvitSubscribe()`
// below. Dev builds alias '@devvit/web/client' to mock/devvit-client.ts.
import {
  connectRealtime,
  context as devvitContext,
  getShareData,
  getWebViewMode,
  navigateTo,
  requestExpandedMode,
  showLoginPrompt,
  showShareSheet,
  showToast,
} from '@devvit/web/client';
import type { GameSnapshot, Mode, TimeControl } from '../shared/game';
import type { AcceptChallengeReply, AcceptSeekReply, ChallengeReply, ColorChoice, LobbyReply, QueueReply, SeekReply } from '../shared/match';
import { START_RATING, type AchievementsResponse, type GamesResponse, type LeaderboardResponse, type MeResponse, type ProfileResponse } from '../shared/social';
import type {
  ChallengeFinishResponse, ChallengeStartResponse, DailyBoardResponse, DailyNotStarted, DailyResponse, HintResponse, PuzzleAttemptView, SolutionResponse, StepResponse,
} from '../shared/daily';
import type { PostData, PostResponse, ShareCommentResponse, SharePostResponse } from '../shared/posts';
import type { Me } from './hub/types';

// ---------- Errors ----------

/** A failed request. `message` is plain English for the player; `code` is for the code. */
export class ApiError extends Error {
  /** data: the whole reply, if it had one (a refused game request carries the game: data.game) */
  constructor(public status: number, public code: string, message: string, public data?: unknown) { super(message); }
}

/** The message to show for anything a request threw */
export function errorText(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  return 'No connection. Check your network and try again.';
}

// ---------- The endpoints ----------

export interface Api {
  me(): Promise<Me>;
  saveSettings(settings: Record<string, unknown>): Promise<void>;
  saveProgress(progress: Record<string, unknown>): Promise<void>;
  forgetMe(): Promise<void>;

  mmJoin(tc: TimeControl, rated: boolean): Promise<QueueReply>;
  mmPoll(): Promise<QueueReply>;
  mmLeave(): Promise<void>;
  lobby(): Promise<LobbyReply>;
  seek(input: { mode: Mode; tc: TimeControl; rated: boolean; allowCorr: boolean }): Promise<SeekReply>;
  acceptSeek(seekId: string): Promise<AcceptSeekReply>;
  cancelSeek(seekId: string): Promise<void>;
  challenge(input: { username: string; mode: Mode; tc: TimeControl; rated: boolean; color: ColorChoice }): Promise<ChallengeReply>;
  acceptChallenge(id: string): Promise<AcceptChallengeReply>;
  declineChallenge(id: string, block?: boolean): Promise<void>;
  cancelChallenge(id: string): Promise<void>;

  game(id: string): Promise<{ game: GameSnapshot }>;
  sync(id: string, v: number): Promise<{ game: GameSnapshot }>;
  action(id: string, ply: number, code: string): Promise<{ game: GameSnapshot }>;
  promo(id: string, ply: number, pieces: string): Promise<{ game: GameSnapshot }>;
  resign(id: string): Promise<{ game: GameSnapshot }>;
  abort(id: string): Promise<{ game: GameSnapshot }>;
  draw(id: string, action: 'offer' | 'accept' | 'decline' | 'claim', kind?: string): Promise<{ game: GameSnapshot }>;
  rematch(id: string, action: 'offer' | 'accept' | 'decline'): Promise<{ gameId?: string; game?: GameSnapshot }>;

  leaderboard(board: 'live' | 'corr', opts?: { around?: boolean }): Promise<LeaderboardResponse>;
  dailyBoard(board: 'daily-puzzle' | 'daily-challenge', opts?: { day?: string; around?: boolean }): Promise<DailyBoardResponse>;
  profile(username: string): Promise<ProfileResponse>;
  games(opts?: { user?: string; before?: string; limit?: number }): Promise<GamesResponse>;
  achievements(): Promise<AchievementsResponse>;

  daily(): Promise<DailyResponse | DailyNotStarted>;
  /** Begins the scored attempt (today only), or returns the one under way */
  dailyPuzzleStart(day: string): Promise<{ attempt: PuzzleAttemptView; scored: boolean }>;
  dailyPuzzleStep(day: string, step: number, action: string): Promise<StepResponse>;
  /** Practice: answers the last of the player's own actions; nothing is kept */
  dailyPuzzleCheck(day: string, actions: string[]): Promise<StepResponse>;
  /** Scored: the next hint, counted. Practice (with `practice`): hint `level` after `actions` */
  dailyPuzzleHint(day: string, practice?: { actions: string[]; level: 1 | 2 }): Promise<HintResponse>;
  /** Scored: after three mistakes, ends the attempt. Practice (with `actions`): days gone by, or after your own try */
  dailyPuzzleSolution(day: string, actions?: string[]): Promise<SolutionResponse>;
  dailyChallengeStart(day: string): Promise<ChallengeStartResponse>;
  /** The challenge game so far (after every action) */
  dailyChallengeSave(day: string, code: string): Promise<{ ok: true }>;
  dailyChallengeFinish(day: string, code: string): Promise<ChallengeFinishResponse>;
  /** What the current post is (the splash reads postData instead) */
  post(): Promise<PostResponse>;
  sharePost(gameId: string, title?: string): Promise<SharePostResponse>;
  shareComment(input: { gameId: string; postId?: string; message?: string } | { daily: 'puzzle' | 'challenge'; day: string; postId?: string; message?: string }): Promise<ShareCommentResponse>;
}

/** /api/me with every part present: the parts come from several server areas and any may be missing */
export function normalizeMe(raw: MeResponse): Me {
  const r = (raw || {}) as MeResponse;
  const pool = (p?: { rating: number; provisional: boolean; games: number }) => p && typeof p.rating === 'number' ? p : { rating: START_RATING, provisional: true, games: 0 };
  const ch = r.challenges as Me['challenges'] | undefined;
  const cfg = (r.config || {}) as Record<string, unknown>;
  return {
    user: r.user || null,
    ratings: { live: pool(r.ratings?.live), corr: pool(r.ratings?.corr) },
    stats: r.stats || null,
    settings: r.settings || {},
    progress: r.progress && typeof r.progress === 'object' ? r.progress : {},
    achievements: r.achievements || null,
    activeGames: Array.isArray(r.activeGames) ? r.activeGames as GameSnapshot[] : [],
    challenges: { incoming: Array.isArray(ch?.incoming) ? ch!.incoming : [], outgoing: Array.isArray(ch?.outgoing) ? ch!.outgoing : [] },
    queue: (r.queue as Me['queue']) || null,
    daily: (r.daily as Me['daily']) || null,
    config: {
      offerComputerAfterSeconds: typeof cfg.offerComputerAfterSeconds === 'number' ? cfg.offerComputerAfterSeconds : 20,
      challengeMessages: cfg.challengeMessages === true,
    },
  };
}

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

/** The real API over fetch('/api/...') */
export function httpApi(fetchFn: Fetch = (i, o) => fetch(i, o)): Api {
  async function call<T>(method: 'GET' | 'POST' | 'PUT', path: string, body?: unknown): Promise<T> {
    let res: Response;
    try {
      res = await fetchFn(path, {
        method,
        headers: body === undefined ? undefined : { 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      throw new ApiError(0, 'network', 'No connection. Check your network and try again.');
    }
    let data: unknown = null;
    try { data = await res.json(); } catch { /* not JSON */ }
    const err = data && typeof data === 'object' ? (data as { error?: { code?: string; message?: string } }).error : undefined;
    if (!res.ok || err) {
      throw new ApiError(res.status, err?.code || 'server', err?.message || (res.status === 401 ? 'Log in to Reddit to do that.' : 'Something went wrong. Try again.'), data ?? undefined);
    }
    return data as T;
  }
  const get = <T>(path: string) => call<T>('GET', path);
  const post = <T>(path: string, body: unknown = {}) => call<T>('POST', path, body);
  const qs = (o: Record<string, string | number | boolean | undefined>) => {
    const p = Object.entries(o).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`);
    return p.length ? '?' + p.join('&') : '';
  };
  const g = (id: string) => `/api/game/${encodeURIComponent(id)}`;

  return {
    me: async () => normalizeMe(await get<MeResponse>('/api/me')),
    saveSettings: settings => call('PUT', '/api/me/settings', { settings }),
    saveProgress: progress => call('PUT', '/api/me/progress', progress),
    forgetMe: () => post('/api/me/forget'),

    mmJoin: (tc, rated) => post('/api/mm/join', { tc, rated }),
    mmPoll: () => post('/api/mm/poll'),
    mmLeave: () => post('/api/mm/leave'),
    lobby: () => get('/api/lobby'),
    seek: input => post('/api/lobby/seek', input),
    acceptSeek: seekId => post('/api/lobby/accept', { seekId }),
    cancelSeek: seekId => post('/api/lobby/cancel', { seekId }),
    challenge: input => post('/api/challenge', input),
    acceptChallenge: id => post('/api/challenge/accept', { id }),
    declineChallenge: (id, block) => post('/api/challenge/decline', block ? { id, block: true } : { id }),
    cancelChallenge: id => post('/api/challenge/cancel', { id }),

    game: id => get(g(id)),
    sync: (id, v) => post(`${g(id)}/sync`, { v }),
    action: (id, ply, code) => post(`${g(id)}/action`, { ply, code }),
    promo: (id, ply, pieces) => post(`${g(id)}/promo`, { ply, pieces }),
    resign: id => post(`${g(id)}/resign`),
    abort: id => post(`${g(id)}/abort`),
    draw: (id, action, kind) => post(`${g(id)}/draw`, kind ? { action, kind } : { action }),
    rematch: (id, action) => post(`${g(id)}/rematch`, { action }),

    leaderboard: (board, opts = {}) => get(`/api/leaderboard${qs({ board, around: opts.around ? 1 : undefined })}`),
    dailyBoard: (board, opts = {}) => get(`/api/leaderboard${qs({ board, day: opts.day, around: opts.around ? 1 : undefined })}`),
    profile: username => get(`/api/profile/${encodeURIComponent(username)}`),
    games: (opts = {}) => get(`/api/games${qs(opts)}`),
    achievements: () => get('/api/achievements'),

    daily: () => get('/api/daily'),
    dailyPuzzleStart: day => post('/api/daily/puzzle/start', { day }),
    dailyPuzzleStep: (day, step, action) => post('/api/daily/puzzle/step', { day, step, action }),
    dailyPuzzleCheck: (day, actions) => post('/api/daily/puzzle/check', { day, actions }),
    dailyPuzzleHint: (day, practice) => post('/api/daily/puzzle/hint', practice ? { day, ...practice } : { day }),
    dailyPuzzleSolution: (day, actions) => post('/api/daily/puzzle/solution', actions ? { day, actions } : { day }),
    dailyChallengeStart: day => post('/api/daily/challenge/start', { day }),
    dailyChallengeSave: (day, code) => post('/api/daily/challenge/save', { day, code }),
    dailyChallengeFinish: (day, code) => post('/api/daily/challenge/finish', { day, code }),
    post: () => get('/api/post'),
    sharePost: (gameId, title) => post('/api/share/post', title ? { gameId, title } : { gameId }),
    shareComment: input => post('/api/share/comment', input),
  };
}

// ---------- Reddit's side ----------

export interface PlatformContext {
  postId?: string;
  postData?: PostData;
  userId?: string;
  username?: string;
  subredditName?: string;
}

export interface Platform {
  context: PlatformContext;
  /** 'inline' in the feed, 'expanded' full screen */
  mode(): 'inline' | 'expanded';
  /** Opens the expanded view. Call it synchronously inside the click handler. */
  expand(event: MouseEvent, entry?: string): void;
  share(opts: { title?: string; text?: string; data?: string }): Promise<void>;
  /** The `data` of the share link this view was opened from, if any */
  shareData(): string | undefined;
  /** Reddit's own confirmation is shown before leaving */
  navigate(url: string): void;
  toast(text: string): void;
  login(): void;
}

export function devvitPlatform(): Platform {
  const ctx = (devvitContext || {}) as Partial<typeof devvitContext>;
  return {
    context: {
      postId: ctx.postId,
      postData: ctx.postData as PostData | undefined,
      userId: ctx.userId,
      username: ctx.username,
      subredditName: ctx.subredditName,
    },
    mode: () => { try { return getWebViewMode(); } catch { return 'inline'; } },
    expand: (event, entry = 'game') => requestExpandedMode(event, entry),
    share: opts => showShareSheet(opts),
    shareData: () => { try { return getShareData(); } catch { return undefined; } },
    navigate: url => navigateTo(url),
    toast: text => showToast(text),
    login: () => showLoginPrompt(),
  };
}

// ---------- Realtime ----------

/** Listens on a channel; returns the function that stops listening */
export type Subscribe = (channel: string, onMessage: (message: unknown) => void, onConnect?: () => void) => () => void;

export const devvitSubscribe: Subscribe = (channel, onMessage, onConnect) => {
  let conn: { disconnect(): Promise<void> } | null = null;
  try {
    conn = connectRealtime({ channel, onMessage: m => onMessage(m), onConnect: () => onConnect?.() });
  } catch {
    // Realtime unavailable (logged out, or the channel was refused): the callers also poll
  }
  return () => { conn?.disconnect().catch(() => {}); conn = null; };
};

// ---------- Everything together ----------

export interface Services {
  api: Api;
  platform: Platform;
  subscribe: Subscribe;
  now(): number;
}

export function createServices(): Services {
  return { api: httpApi(), platform: devvitPlatform(), subscribe: devvitSubscribe, now: () => Date.now() };
}
