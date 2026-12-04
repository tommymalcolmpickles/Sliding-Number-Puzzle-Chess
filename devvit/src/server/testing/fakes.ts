// In-memory stand-ins for everything in Deps, so server code can be tested without Devvit.
// The Redis fake follows real Redis where our code could notice the difference: missing keys,
// expiry against the fake clock, sorted-set ordering (ties broken by member name), WRONGTYPE
// errors, empty hashes/sets disappearing, and transactions with real optimistic locking
// (any write to a watched key after watch(), by anyone, makes exec() return null).
//
// Every command runs synchronously inside an async method, so a transaction's queued writes
// apply with no await between them (atomic), while separate calls still interleave at awaits
// the way concurrent requests do.
import {
  DEFAULT_CONFIG,
  type Config, type Ctx, type Deps, type RealtimeLike, type RedditLike, type RedisLike,
  type SchedulerLike, type TxLike, type ZMember, type ZRangeOptions,
} from '../core/deps.js';

type Value =
  | { type: 'string'; value: string }
  | { type: 'hash'; value: Map<string, string> }
  | { type: 'zset'; value: Map<string, number> };

interface Entry { data: Value; expiresAt?: number }

const wrongType = () => new Error('WRONGTYPE Operation against a key holding the wrong kind of value');
const notInteger = () => new Error('ERR value is not an integer or out of range');

/** The data and the per-key write versions that watch() compares */
class Store {
  private entries = new Map<string, Entry>();
  private versions = new Map<string, number>();
  constructor(private clock: () => number) {}

  /** Bumps a key's version: any watcher of it will fail to exec */
  touch(key: string): void { this.versions.set(key, (this.versions.get(key) ?? 0) + 1); }

  version(key: string): number { this.live(key); return this.versions.get(key) ?? 0; }

  /** The entry if it exists and hasn't expired (an expired key is removed, which counts as a write, as in Redis >= 6.0.9) */
  live(key: string): Entry | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt !== undefined && entry.expiresAt <= this.clock()) {
      this.entries.delete(key);
      this.touch(key);
      return undefined;
    }
    return entry;
  }

  private typed<T extends Value['type']>(key: string, type: T): Extract<Value, { type: T }> | undefined {
    const entry = this.live(key);
    if (!entry) return undefined;
    if (entry.data.type !== type) throw wrongType();
    return entry.data as Extract<Value, { type: T }>;
  }

  private create<T extends Value['type']>(key: string, type: T): Extract<Value, { type: T }> {
    const existing = this.typed(key, type);
    if (existing) return existing;
    const data = (type === 'string' ? { type, value: '' } : { type, value: new Map() }) as Extract<Value, { type: T }>;
    this.entries.set(key, { data });
    return data;
  }

  /** Real Redis deletes a hash or sorted set when its last field/member goes */
  private dropIfEmpty(key: string): void {
    const entry = this.entries.get(key);
    if (entry && entry.data.type !== 'string' && entry.data.value.size === 0) this.entries.delete(key);
  }

  // ---- strings and keys
  get(key: string): string | undefined { return this.typed(key, 'string')?.value; }

  set(key: string, value: string, options?: { nx?: boolean; xx?: boolean; expiration?: Date }): string | null {
    const exists = this.live(key) !== undefined;
    if (options?.nx && exists) return null;
    if (options?.xx && !exists) return null;
    // SET replaces a value of any type and clears its expiry
    this.entries.set(key, { data: { type: 'string', value: String(value) }, expiresAt: options?.expiration?.getTime() });
    this.touch(key);
    return 'OK';
  }

  del(keys: string[]): number {
    let removed = 0;
    for (const key of keys) {
      if (this.live(key)) { this.entries.delete(key); this.touch(key); removed++; }
    }
    return removed;
  }

  exists(keys: string[]): number { return keys.filter(key => this.live(key)).length; }

  incrBy(key: string, n: number): number {
    const data = this.typed(key, 'string');
    const current = data ? Number(data.value) : 0;
    if (!Number.isInteger(current) || (data && !/^-?\d+$/.test(data.value))) throw notInteger();
    const next = current + n;
    const entry = this.live(key);
    this.entries.set(key, { data: { type: 'string', value: String(next) }, expiresAt: entry?.expiresAt });
    this.touch(key);
    return next;
  }

  expire(key: string, seconds: number): number {
    const entry = this.live(key);
    if (!entry) return 0;
    entry.expiresAt = this.clock() + seconds * 1000;
    this.touch(key);
    // A non-positive expiry deletes the key at once, as in Redis
    this.live(key);
    return 1;
  }

  expireTime(key: string): number | undefined { return this.live(key)?.expiresAt; }

  // ---- hashes
  hGet(key: string, field: string): string | undefined { return this.typed(key, 'hash')?.value.get(field); }

  hMGet(key: string, fields: string[]): (string | null)[] {
    const hash = this.typed(key, 'hash');
    return fields.map(field => hash?.value.get(field) ?? null);
  }

  hGetAll(key: string): Record<string, string> {
    return Object.fromEntries(this.typed(key, 'hash')?.value ?? []);
  }

  hSet(key: string, fields: Record<string, string>): number {
    const names = Object.keys(fields);
    if (names.length === 0) throw new Error("ERR wrong number of arguments for 'hset' command");
    const hash = this.create(key, 'hash');
    let added = 0;
    for (const name of names) {
      if (!hash.value.has(name)) added++;
      hash.value.set(name, String(fields[name]));
    }
    this.touch(key);
    return added;
  }

  hSetNX(key: string, field: string, value: string): number {
    const hash = this.typed(key, 'hash');
    if (hash?.value.has(field)) return 0;
    this.create(key, 'hash').value.set(field, String(value));
    this.touch(key);
    return 1;
  }

  hDel(key: string, fields: string[]): number {
    const hash = this.typed(key, 'hash');
    if (!hash) return 0;
    let removed = 0;
    for (const field of fields) if (hash.value.delete(field)) removed++;
    if (removed) { this.touch(key); this.dropIfEmpty(key); }
    return removed;
  }

  hKeys(key: string): string[] { return [...(this.typed(key, 'hash')?.value.keys() ?? [])]; }
  hLen(key: string): number { return this.typed(key, 'hash')?.value.size ?? 0; }

  hIncrBy(key: string, field: string, n: number): number {
    const existing = this.typed(key, 'hash')?.value.get(field);
    if (existing !== undefined && !/^-?\d+$/.test(existing)) throw new Error('ERR hash value is not an integer');
    const next = Number(existing ?? 0) + n;
    this.create(key, 'hash').value.set(field, String(next));
    this.touch(key);
    return next;
  }

  // ---- sorted sets
  private sorted(key: string): ZMember[] {
    const zset = this.typed(key, 'zset');
    if (!zset) return [];
    return [...zset.value].map(([member, score]) => ({ member, score }))
      .sort((a, b) => a.score - b.score || (a.member < b.member ? -1 : a.member > b.member ? 1 : 0));
  }

  zAdd(key: string, members: ZMember[]): number {
    const zset = this.create(key, 'zset');
    let added = 0;
    for (const { member, score } of members) {
      if (typeof score !== 'number' || Number.isNaN(score)) throw new Error('ERR value is not a valid float');
      if (!zset.value.has(member)) added++;
      zset.value.set(member, score);
    }
    this.touch(key);
    this.dropIfEmpty(key);
    return added;
  }

  zRem(key: string, members: string[]): number {
    const zset = this.typed(key, 'zset');
    if (!zset) return 0;
    let removed = 0;
    for (const member of members) if (zset.value.delete(member)) removed++;
    if (removed) { this.touch(key); this.dropIfEmpty(key); }
    return removed;
  }

  zScore(key: string, member: string): number | undefined { return this.typed(key, 'zset')?.value.get(member); }
  zCard(key: string): number { return this.typed(key, 'zset')?.value.size ?? 0; }

  zRank(key: string, member: string): number | undefined {
    const index = this.sorted(key).findIndex(entry => entry.member === member);
    return index < 0 ? undefined : index;
  }

  zIncrBy(key: string, member: string, n: number): number {
    const zset = this.create(key, 'zset');
    const next = (zset.value.get(member) ?? 0) + n;
    zset.value.set(member, next);
    this.touch(key);
    return next;
  }

  zRemRangeByScore(key: string, min: number, max: number): number {
    const zset = this.typed(key, 'zset');
    if (!zset) return 0;
    let removed = 0;
    for (const [member, score] of zset.value) {
      if (score >= min && score <= max) { zset.value.delete(member); removed++; }
    }
    if (removed) { this.touch(key); this.dropIfEmpty(key); }
    return removed;
  }

  /**
   * ZRANGE as Devvit passes it to Redis. By rank: start/stop are indexes (negative from the end),
   * reverse = highest first. By score: start/stop are the low and high bounds ('-inf', '+inf',
   * '(5' for exclusive); by lex: '[a', '(a', '-', '+'. The limit applies after ordering.
   * Reverse by score or lex is refused: Devvit's mock and plain Redis disagree on which bound
   * comes first and production is unverified (see RedisLike.zRange in core/deps.ts).
   */
  zRange(key: string, start: number | string, stop: number | string, options?: ZRangeOptions): ZMember[] {
    const by = options?.by ?? 'rank';
    if (by !== 'rank' && options?.reverse) {
      throw new Error(`zRange by ${by} with reverse is not allowed here: its bound order differs between Devvit's mock and Redis. Use by rank with reverse.`);
    }
    let list = this.sorted(key);
    if (options?.reverse) list = list.reverse();
    if (by === 'rank') {
      if (options?.limit) throw new Error('ERR syntax error, LIMIT is only supported in combination with either BYSCORE or BYLEX');
      const n = list.length;
      let from = Number(start), to = Number(stop);
      if (!Number.isInteger(from) || !Number.isInteger(to)) throw notInteger();
      if (from < 0) from = Math.max(0, n + from);
      if (to < 0) to = n + to;
      if (to >= n) to = n - 1;
      if (from > to) return [];
      return list.slice(from, to + 1);
    }
    if (by === 'score') {
      const low = bound(start), high = bound(stop);
      list = list.filter(({ score }) => low.test(score, 'low') && high.test(score, 'high'));
    } else {
      const low = lexBound(start), high = lexBound(stop);
      list = list.filter(({ member }) => low(member, 'low') && high(member, 'high'));
    }
    // The real client asks for at most 1000 by score/lex when no limit is given
    const { offset, count } = options?.limit ?? { offset: 0, count: 1000 };
    return list.slice(offset, count < 0 ? undefined : offset + count);
  }

  /** For debugging tests: every live key and its contents */
  dump(): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const key of [...this.entries.keys()].sort()) {
      const entry = this.live(key);
      if (!entry) continue;
      out[key] = entry.data.type === 'string' ? entry.data.value : Object.fromEntries(entry.data.value);
    }
    return out;
  }
}

function bound(value: number | string): { test(score: number, side: 'low' | 'high'): boolean } {
  const text = String(value).trim();
  const exclusive = text.startsWith('(');
  const raw = exclusive ? text.slice(1) : text;
  const limit = raw === '-inf' ? -Infinity : raw === '+inf' || raw === 'inf' ? Infinity : Number(raw);
  if (Number.isNaN(limit)) throw new Error('ERR min or max is not a float');
  return {
    test: (score, side) => side === 'low'
      ? (exclusive ? score > limit : score >= limit)
      : (exclusive ? score < limit : score <= limit),
  };
}

function lexBound(value: number | string): (member: string, side: 'low' | 'high') => boolean {
  const text = String(value);
  if (text === '-') return () => true;
  if (text === '+') return () => true;
  // Devvit prepends '[' to a bare bound, so 'abc' means '[abc'
  const exclusive = text.startsWith('(');
  const limit = exclusive || text.startsWith('[') ? text.slice(1) : text;
  return (member, side) => side === 'low'
    ? (exclusive ? member > limit : member >= limit)
    : (exclusive ? member < limit : member <= limit);
}

/** The write commands, shared by the client and by a transaction (which may queue them) */
type WriteName = 'set' | 'del' | 'incrBy' | 'expire' | 'hSet' | 'hDel' | 'hIncrBy' | 'zAdd' | 'zRem' | 'zIncrBy' | 'zRemRangeByScore';

function writeCommand(store: Store, name: WriteName, args: unknown[]): unknown {
  switch (name) {
    case 'set': return store.set(args[0] as string, args[1] as string, args[2] as { nx?: boolean; xx?: boolean; expiration?: Date });
    case 'del': return store.del(args as string[]);
    case 'incrBy': return store.incrBy(args[0] as string, args[1] as number);
    case 'expire': return store.expire(args[0] as string, args[1] as number);
    case 'hSet': return store.hSet(args[0] as string, args[1] as Record<string, string>);
    case 'hDel': return store.hDel(args[0] as string, args[1] as string[]);
    case 'hIncrBy': return store.hIncrBy(args[0] as string, args[1] as string, args[2] as number);
    case 'zAdd': return store.zAdd(args[0] as string, args.slice(1) as ZMember[]);
    case 'zRem': return store.zRem(args[0] as string, args[1] as string[]);
    case 'zIncrBy': return store.zIncrBy(args[0] as string, args[1] as string, args[2] as number);
    case 'zRemRangeByScore': return store.zRemRangeByScore(args[0] as string, args[1] as number, args[2] as number);
  }
}

/** One watch() .. exec() session, like one Redis connection */
class FakeTx implements TxLike {
  private watched = new Map<string, number>();
  private queue: { name: WriteName; args: unknown[] }[] | null = null;
  private done = false;

  constructor(private store: Store, keys: string[]) {
    for (const key of keys) this.watched.set(key, store.version(key));
  }

  private run(name: WriteName, args: unknown[]): Promise<unknown> {
    if (this.done) return Promise.reject(new Error('transaction already finished'));
    // Devvit's own mock (and so, we assume, its server) refuses commands on a transaction before
    // multi(). Read through deps.redis, write through the tx after multi().
    if (!this.queue) return Promise.reject(new Error('Transaction must call multi() before executing commands'));
    this.queue.push({ name, args });
    return Promise.resolve(this);
  }

  async multi(): Promise<void> {
    if (this.done) throw new Error('transaction already finished');
    if (this.queue) throw new Error('ERR MULTI calls can not be nested');
    this.queue = [];
  }

  async exec(): Promise<unknown[] | null> {
    if (!this.queue) throw new Error('ERR EXEC without MULTI');
    const queue = this.queue;
    this.queue = null;
    this.done = true;
    for (const [key, version] of this.watched) {
      if (this.store.version(key) !== version) { this.watched.clear(); return null; }
    }
    this.watched.clear();
    // No await below: the queued writes land together, nobody can interleave
    return queue.map(({ name, args }) => {
      try { return writeCommand(this.store, name, args); } catch (error) { return error; }
    });
  }

  async discard(): Promise<void> {
    if (!this.queue) throw new Error('ERR DISCARD without MULTI');
    this.queue = null;
    this.done = true;
    this.watched.clear();
  }

  async unwatch(): Promise<unknown> { this.watched.clear(); return 'OK'; }

  set(key: string, value: string, options?: { nx?: boolean; xx?: boolean; expiration?: Date }) { return this.run('set', [key, value, options]); }
  del(...keys: string[]) { return this.run('del', keys); }
  incrBy(key: string, n: number) { return this.run('incrBy', [key, n]); }
  expire(key: string, seconds: number) { return this.run('expire', [key, seconds]); }
  hSet(key: string, fields: Record<string, string>) { return this.run('hSet', [key, fields]); }
  hDel(key: string, fields: string[]) { return this.run('hDel', [key, fields]); }
  hIncrBy(key: string, field: string, n: number) { return this.run('hIncrBy', [key, field, n]); }
  zAdd(key: string, ...members: ZMember[]) { return this.run('zAdd', [key, ...members]); }
  zRem(key: string, members: string[]) { return this.run('zRem', [key, members]); }
  zIncrBy(key: string, member: string, n: number) { return this.run('zIncrBy', [key, member, n]); }
  zRemRangeByScore(key: string, min: number, max: number) { return this.run('zRemRangeByScore', [key, min, max]); }
}

/** The Redis client: every method is async, like the real one, so concurrent callers interleave at awaits */
export class FakeRedis implements RedisLike {
  readonly store: Store;
  constructor(clock: () => number) { this.store = new Store(clock); }

  async get(key: string) { return this.store.get(key); }
  async mGet(keys: string[]) { return keys.map(key => { try { return this.store.get(key) ?? null; } catch { return null; } }); }
  async set(key: string, value: string, options?: { nx?: boolean; xx?: boolean; expiration?: Date }) { return this.store.set(key, value, options); }
  async del(...keys: string[]) { return this.store.del(keys); }
  async exists(...keys: string[]) { return this.store.exists(keys); }
  async incrBy(key: string, n: number) { return this.store.incrBy(key, n); }
  async expire(key: string, seconds: number) { return this.store.expire(key, seconds); }
  /** Not in RedisLike: for tests that want to see when a key will expire (ms, or undefined) */
  async expireTime(key: string) { return this.store.expireTime(key); }

  async hGet(key: string, field: string) { return this.store.hGet(key, field); }
  async hMGet(key: string, fields: string[]) { return this.store.hMGet(key, fields); }
  async hGetAll(key: string) { return this.store.hGetAll(key); }
  async hSet(key: string, fields: Record<string, string>) { return this.store.hSet(key, fields); }
  async hSetNX(key: string, field: string, value: string) { return this.store.hSetNX(key, field, value); }
  async hDel(key: string, fields: string[]) { return this.store.hDel(key, fields); }
  async hKeys(key: string) { return this.store.hKeys(key); }
  async hLen(key: string) { return this.store.hLen(key); }
  async hIncrBy(key: string, field: string, n: number) { return this.store.hIncrBy(key, field, n); }

  async zAdd(key: string, ...members: ZMember[]) { return this.store.zAdd(key, members); }
  async zRem(key: string, members: string[]) { return this.store.zRem(key, members); }
  async zRange(key: string, start: number | string, stop: number | string, options?: ZRangeOptions) { return this.store.zRange(key, start, stop, options); }
  async zScore(key: string, member: string) { return this.store.zScore(key, member); }
  async zRank(key: string, member: string) { return this.store.zRank(key, member); }
  async zCard(key: string) { return this.store.zCard(key); }
  async zIncrBy(key: string, member: string, n: number) { return this.store.zIncrBy(key, member, n); }
  async zRemRangeByScore(key: string, min: number, max: number) { return this.store.zRemRangeByScore(key, min, max); }

  async watch(...keys: string[]): Promise<TxLike> { return new FakeTx(this.store, keys); }

  /** Not in RedisLike: everything stored, for debugging a test */
  dump() { return this.store.dump(); }
}

export interface TestDeps extends Deps {
  redis: FakeRedis;
  advance(ms: number): void;
  setNow(ms: number): void;
  /** A list is cycled; a function is called each time */
  setRandom(values: number[] | (() => number)): void;
  /** Realtime messages sent, in order */
  sent: { channel: string; message: any }[];
  /** Private messages the app account "sent" */
  messages: { to: string; subject: string; text: string }[];
  posts: any[];
  comments: any[];
  flairs: any[];
  jobs: any[];
  /** What deps.log() was given */
  logs: unknown[][];
  addUser(username: string, extra?: { id?: string; createdAt?: Date; linkKarma?: number; commentKarma?: number }): { id: string; username: string };
  /** A deleted account: lookups by name or id return undefined */
  removeUser(username: string): void;
}

const CHANNEL = /^[A-Za-z0-9_]+$/;

export function makeDeps(options: { now?: number; random?: () => number; config?: Partial<Config> } = {}): TestDeps {
  let now = options.now ?? Date.UTC(2026, 11, 3, 12, 0, 0);
  let random: () => number = options.random ?? seeded(1);
  const clock = () => now;

  const sent: TestDeps['sent'] = [];
  const messages: TestDeps['messages'] = [];
  const posts: any[] = [], comments: any[] = [], flairs: any[] = [], jobs: any[] = [], logs: unknown[][] = [];
  const users = new Map<string, { id: string; username: string; createdAt: Date; linkKarma: number; commentKarma: number }>();
  let counter = 0;

  const realtime: RealtimeLike = {
    async send(channel, message) {
      // The platform rejects other characters; failing loudly here catches bad channel names in tests
      if (!CHANNEL.test(channel)) throw new Error(`realtime channel name not allowed: ${channel}`);
      sent.push({ channel, message: JSON.parse(JSON.stringify(message)) });
    },
  };

  const findById = (id: string) => [...users.values()].find(user => user.id === id);

  const reddit: RedditLike = {
    async sendPrivateMessage(message) { messages.push({ ...message }); },
    async submitCustomPost(options) {
      const id = `t3_post${++counter}`;
      posts.push({ id, ...options });
      return { id, url: `https://www.reddit.com/r/test/comments/${id.slice(3)}/`, permalink: `/r/test/comments/${id.slice(3)}/` };
    },
    async submitComment(options) {
      const id = `t1_comment${++counter}`;
      comments.push({ id, ...options });
      return { id, url: `https://www.reddit.com/r/test/comments/x/y/${id.slice(3)}/`, permalink: `/r/test/comments/x/y/${id.slice(3)}/` };
    },
    async getUserByUsername(username) {
      const user = users.get(username.toLowerCase());
      return user ? { ...user } : undefined;
    },
    async getUserById(id) {
      const user = findById(id);
      return user ? { ...user } : undefined;
    },
    async setUserFlair(options) { flairs.push({ ...options }); },
    async getSnoovatarUrl() { return undefined; },
    async createShareUrl(url) { return url; },
  };

  const scheduler: SchedulerLike = {
    async runJob(job) {
      const id = `job${++counter}`;
      jobs.push({ id, ...job });
      return id;
    },
    async cancelJob(id) {
      const index = jobs.findIndex(job => job.id === id);
      if (index >= 0) jobs.splice(index, 1);
    },
  };

  return {
    redis: new FakeRedis(clock),
    realtime,
    reddit,
    scheduler,
    now: clock,
    random: () => random(),
    log: (...args: unknown[]) => { logs.push(args); },
    config: { ...DEFAULT_CONFIG, ...options.config },
    advance(ms) { now += ms; },
    setNow(ms) { now = ms; },
    setRandom(values) {
      if (typeof values === 'function') { random = values; return; }
      if (values.length === 0) throw new Error('setRandom needs at least one value');
      let index = 0;
      random = () => values[index++ % values.length];
    },
    sent, messages, posts, comments, flairs, jobs, logs,
    addUser(username, extra = {}) {
      const user = {
        id: extra.id ?? 't2_' + username.toLowerCase(),
        username,
        createdAt: extra.createdAt ?? new Date(now - 365 * 86_400_000),
        linkKarma: extra.linkKarma ?? 100,
        commentKarma: extra.commentKarma ?? 100,
      };
      users.set(username.toLowerCase(), user);
      return { id: user.id, username: user.username };
    },
    removeUser(username) { users.delete(username.toLowerCase()); },
  };
}

/** Who is calling, for a test request */
export function userCtx(username: string, id?: string): Ctx {
  return { userId: id ?? 't2_' + username.toLowerCase(), username };
}

/** A small deterministic generator (mulberry32), so tests that don't fix randomness still repeat */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
