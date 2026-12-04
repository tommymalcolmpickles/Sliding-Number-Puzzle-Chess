// Small helpers every area uses: ids, optimistic-lock retries, rate limits, JSON replies.
import type { Context } from 'hono';
import { ApiError, type Deps } from './deps.js';

const ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';

/** A new id: 10 characters of [a-z0-9] (safe in Redis keys and realtime channel names) */
export function newId(deps: Deps, length = 10): string {
  let id = '';
  for (let i = 0; i < length; i++) id += ALPHABET[Math.floor(deps.random() * ALPHABET.length)];
  return id;
}

/** Throw this (or let exec() return null and throw it) when a watched key changed: retry() runs the step again */
export class Conflict extends Error {
  constructor() { super('conflict'); }
}

/**
 * Runs a read-then-write step until it commits. Inside `step`: watch the keys, read, decide,
 * multi(), queue writes, then `commit(tx)`, which throws Conflict if exec() reports that a
 * watched key changed. After `tries` conflicts the caller gets a 503.
 */
export async function retry<T>(step: () => Promise<T>, tries = 6): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try { return await step(); } catch (error) {
      if (!(error instanceof Conflict) || attempt >= tries - 1) {
        if (error instanceof Conflict) throw new ApiError(503, 'busy', 'That was busy. Try again.');
        throw error;
      }
    }
  }
}

/**
 * exec() a transaction; a null result, an EMPTY result or a thrown error all mean "someone else
 * changed it": Conflict. Why empty: @devvit/redis 0.15's TxClient.exec() copies the server's
 * reply list into a fresh array and never returns null itself, so an aborted EXEC may surface
 * as [] (or as a TypeError). So always queue at least one write before commit().
 */
export async function commit(tx: { exec(): Promise<unknown[] | null> }): Promise<unknown[]> {
  let result: unknown[] | null;
  try { result = await tx.exec(); } catch { throw new Conflict(); }
  if (result === null || result === undefined || result.length === 0) throw new Conflict();
  return result;
}

/** At most `max` calls per `seconds` for this user and name; throws 429 beyond that */
export async function rateLimit(deps: Deps, userId: string, name: string, max: number, seconds: number): Promise<void> {
  const key = `rl:${name}:${userId}`;
  const count = await deps.redis.incrBy(key, 1);
  if (count === 1) await deps.redis.expire(key, seconds);
  if (count > max) throw new ApiError(429, 'slow-down', 'Too many requests. Wait a moment and try again.');
}

/** Runs an endpoint body and replies with its JSON, or with { error: { code, message } } */
export async function reply(c: Context, body: () => Promise<unknown>): Promise<Response> {
  try {
    return c.json((await body()) ?? { ok: true });
  } catch (error) {
    if (error instanceof ApiError) return c.json({ error: { code: error.code, message: error.message } }, error.status as 400);
    console.error(error);
    return c.json({ error: { code: 'server', message: 'Something went wrong. Try again.' } }, 500);
  }
}

/** The request's JSON body as a plain object ({} if there is none or it isn't one) */
export async function body(c: Context): Promise<Record<string, unknown>> {
  try {
    const value = await c.req.json();
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
  } catch { return {}; }
}

/** How each area's index.ts is called by server/index.ts */
export type Register = (app: import('hono').Hono, deps: () => Deps, ctx: (c: Context) => import('./deps.js').Ctx) => void;
