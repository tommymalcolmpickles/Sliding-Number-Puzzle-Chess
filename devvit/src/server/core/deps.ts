// The services every server module is given, so each can be tested with the in-memory fakes
// in ../testing/fakes.ts and run for real on Devvit (see ../index.ts for the real wiring).
// The Redis shape mirrors the subset of @devvit/web/server's client that we use. Devvit's
// Redis has NO lists, NO plain sets, NO key scan, NO pipelining, NO pub/sub: use sorted
// sets for queues and indexes, hashes for records, and keep an index for anything you must
// find again.

export interface ZMember { member: string; score: number }

export interface ZRangeOptions {
  by?: 'rank' | 'score' | 'lex';
  reverse?: boolean;
  limit?: { offset: number; count: number };
}

export interface RedisWrites {
  set(key: string, value: string, options?: { nx?: boolean; xx?: boolean; expiration?: Date }): Promise<unknown>;
  del(...keys: string[]): Promise<unknown>;
  incrBy(key: string, n: number): Promise<unknown>;
  expire(key: string, seconds: number): Promise<unknown>;
  hSet(key: string, fields: Record<string, string>): Promise<unknown>;
  hDel(key: string, fields: string[]): Promise<unknown>;
  hIncrBy(key: string, field: string, n: number): Promise<unknown>;
  zAdd(key: string, ...members: ZMember[]): Promise<unknown>;
  zRem(key: string, members: string[]): Promise<unknown>;
  zIncrBy(key: string, member: string, n: number): Promise<unknown>;
  zRemRangeByScore(key: string, min: number, max: number): Promise<unknown>;
}

export interface RedisLike extends RedisWrites {
  get(key: string): Promise<string | undefined>;
  mGet(keys: string[]): Promise<(string | null)[]>;
  exists(...keys: string[]): Promise<number>;
  incrBy(key: string, n: number): Promise<number>;
  hGet(key: string, field: string): Promise<string | undefined>;
  hMGet(key: string, fields: string[]): Promise<(string | null)[]>;
  hGetAll(key: string): Promise<Record<string, string>>;
  hSetNX(key: string, field: string, value: string): Promise<number>;
  hKeys(key: string): Promise<string[]>;
  hLen(key: string): Promise<number>;
  hIncrBy(key: string, field: string, n: number): Promise<number>;
  /**
   * By rank (the default): start/stop are indexes (0, -1 = all); a limit is NOT allowed (the real client throws).
   * By score: start/stop are the low and high scores, or '-inf' / '+inf' / '(5' (exclusive); at most 1000 items
   * (page with limit). Do NOT combine by 'score' (or 'lex') with reverse: Devvit's own mock reads the bounds
   * low-to-high, plain Redis (ZRANGE ... BYSCORE REV) high-to-low, and production is unverified, so the fake
   * refuses it. For "highest first" use by rank with reverse (indexes; no limit).
   */
  zRange(key: string, start: number | string, stop: number | string, options?: ZRangeOptions): Promise<ZMember[]>;
  zScore(key: string, member: string): Promise<number | undefined>;
  zRank(key: string, member: string): Promise<number | undefined>;
  zCard(key: string): Promise<number>;
  zIncrBy(key: string, member: string, n: number): Promise<number>;
  /** Optimistic locking: watch keys, read them, then multi() ... exec(). exec() fails (see TxLike) if a watched key changed. */
  watch(...keys: string[]): Promise<TxLike>;
}

/**
 * A transaction: after multi(), the write commands queue up; exec() applies them all or none.
 * Read through deps.redis (not the tx: on the real client tx reads return the tx, not the value)
 * and write through the tx only AFTER multi() (Devvit refuses tx commands before it).
 * Use commit() from core/http.ts, and discard()/unwatch() when bailing out early: an
 * installation has only 20 transaction slots.
 */
export interface TxLike extends RedisWrites {
  multi(): Promise<void>;
  /** Resolves to the queued commands' results, or null/throws when a watched key changed (treat both as "retry"). */
  exec(): Promise<unknown[] | null>;
  discard(): Promise<void>;
  unwatch(): Promise<unknown>;
}

export interface RealtimeLike {
  /** Channel names: letters, digits and underscores ONLY. Messages: JSON, small. Only the server can send. */
  send(channel: string, message: unknown): Promise<void>;
}

/** The parts of the Reddit client we use. Each is optional in tests; guard before calling. */
export interface RedditLike {
  sendPrivateMessage?(options: { to: string; subject: string; text: string }): Promise<unknown>;
  submitCustomPost?(options: Record<string, unknown>): Promise<{ id: string; url?: string; permalink?: string }>;
  submitComment?(options: Record<string, unknown>): Promise<{ id: string; url?: string; permalink?: string }>;
  getUserByUsername?(username: string): Promise<{ id: string; username: string; createdAt?: Date; linkKarma?: number; commentKarma?: number } | undefined>;
  getUserById?(id: string): Promise<{ id: string; username: string } | undefined>;
  setUserFlair?(options: Record<string, unknown>): Promise<unknown>;
  getSnoovatarUrl?(username: string): Promise<string | undefined>;
  createShareUrl?(url: string): Promise<string>;
}

export interface SchedulerLike {
  runJob(job: { name: string; runAt?: Date; cron?: string; data?: Record<string, unknown> }): Promise<string>;
  cancelJob(id: string): Promise<void>;
}

export interface Deps {
  redis: RedisLike;
  realtime: RealtimeLike;
  reddit: RedditLike;
  scheduler: SchedulerLike;
  /** Milliseconds since the epoch. The ONLY clock server code may read (tests move it). */
  now(): number;
  /** 0 <= x < 1. The ONLY randomness server code may use (tests fix it). */
  random(): number;
  log(...args: unknown[]): void;
  /** Settings an operator can change (devvit.json settings), with defaults in core/config.ts */
  config: Config;
}

/** Who is calling. userId is absent for logged-out visitors: they may watch and play offline, nothing else. */
export interface Ctx {
  userId?: string;      // 't2_abc123'
  username?: string;
  postId?: string;
  subredditName?: string;
  postData?: Record<string, unknown>;
}

export interface Config {
  /** May the app account send a challenge message to a named user? (Off = invites go by share link only.) */
  challengeMessages: boolean;
  /** At most this many app-sent challenge messages per sender per day */
  challengeMessagesPerDay: number;
  /** Ranked games need accounts at least this old (days); 0 = open to all */
  rankedMinAccountAgeDays: number;
  /** Seconds a live seeker waits before the computer is offered */
  offerComputerAfterSeconds: number;
  /** The first day of the daily puzzle and daily challenge, 'yyyy-mm-dd' (UTC). Moderators may change it at any time. */
  dailyStart: string;
}

export const DEFAULT_CONFIG: Config = {
  challengeMessages: true,
  challengeMessagesPerDay: 5,
  rankedMinAccountAgeDays: 0,
  offerComputerAfterSeconds: 20,
  dailyStart: '2027-01-01',
};

/** An error an endpoint turns into { error: { code, message } } with the given HTTP status */
export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message); }
}
// A function declaration, not an arrow const: TypeScript only lets assertion functions be called
// (as needUser does) when they are declared with an explicit type (TS2775).
export function need(condition: unknown, status: number, code: string, message: string): asserts condition {
  if (!condition) throw new ApiError(status, code, message);
}
export function needUser(ctx: Ctx): asserts ctx is Ctx & { userId: string; username: string } {
  need(ctx.userId && ctx.username, 401, 'login', 'Log in to Reddit to do this.');
}
