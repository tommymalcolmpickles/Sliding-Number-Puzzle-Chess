// The day, and what each day holds.
//
// A day is a UTC calendar day, 'yyyy-mm-dd', from the server's clock (deps.now()). Day 1 is
// the first day set by the moderators (config.dailyStart, default 2027-01-01). Before it, the
// daily features say when they start and the cron posts nothing. Day n plays the daily
// puzzles in file order, round again after the last (as the browser game does), and a
// challenge position made from n.
//
// Once a day has been used (posted by the cron, or opened by a player), its number, puzzle and
// challenge position are kept in daily:<day>, and that copy is what the day is from then on.
// So changing dailyStart:
//   - before the first day: nothing has been kept yet, the new date simply applies;
//   - after dailies have begun: days already used keep their number, puzzle and position
//     (posts, boards and attempts stay consistent); days not yet used follow the new date, so
//     the numbering jumps or repeats there. Moving the date into the future stops new days
//     until it comes (a day already used stays playable). Streaks count calendar days, so
//     they are unaffected.
import type { Deps } from '../core/deps.js';
import { DAILY_PUZZLES } from './data/puzzles.js';
import { challengePosition } from './challenge-rules.js';
import { goalLine, type PuzzleData } from './judge.js';
import { K } from './keys.js';

export const DAY_MS = 86_400_000;
const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** 'yyyy-mm-dd' of the UTC day containing this moment */
export function dayKey(ms: number): string {
  return new Date(Math.floor(ms / DAY_MS) * DAY_MS).toISOString().slice(0, 10);
}

/** 00:00 UTC of a 'yyyy-mm-dd' day in ms, or undefined if it isn't a real date in that form */
export function parseDay(text: unknown): number | undefined {
  if (typeof text !== 'string') return undefined;
  const m = DAY_RE.exec(text.trim());
  if (!m) return undefined;
  const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return dayKey(ms) === text.trim() ? ms : undefined; // refuses 2027-02-30
}

/** The day's index since 1970-01-01 (streaks count these, so they don't depend on the start date) */
export const epochDay = (day: string): number => Math.round(parseDay(day)! / DAY_MS);
export const addDays = (day: string, n: number): string => dayKey(parseDay(day)! + n * DAY_MS);

/** The configured first day, or undefined if the setting can't be read (then: not started) */
export function startDay(deps: Deps): string | undefined {
  const raw = (deps.config as { dailyStart?: unknown }).dailyStart;
  const ms = parseDay(raw);
  return ms === undefined ? undefined : dayKey(ms);
}

export const today = (deps: Deps): string => dayKey(deps.now());

/** Day n by the current setting (1 on the first day), or 0 before it / without a setting */
export function numberByConfig(deps: Deps, day: string): number {
  const start = startDay(deps);
  if (!start) return 0;
  const n = Math.round((parseDay(day)! - parseDay(start)!) / DAY_MS) + 1;
  return n >= 1 ? n : 0;
}

export interface DayInfo {
  day: string;
  number: number;
  puzzle: PuzzleData;
  /** The challenge's starting position and the player's side */
  cfen: string;
  cside: 'w' | 'b';
  /** The day's post, once made */
  postId?: string;
  thread?: string;
}

export const puzzleForNumber = (n: number): PuzzleData => DAILY_PUZZLES[(n - 1) % DAILY_PUZZLES.length];

/**
 * What a day holds, or undefined if it has no daily (before the first day, a bad setting, or
 * a day still to come). `keep`: write the copy to daily:<day> if there isn't one yet (only for
 * today and earlier; never for a day to come).
 */
export async function dayInfo(deps: Deps, day: string, keep = true): Promise<DayInfo | undefined> {
  if (parseDay(day) === undefined || day > today(deps)) return undefined;
  const kept = await deps.redis.hGetAll(K.day(day));
  if (kept.n && kept.cfen) {
    const number = Number(kept.n);
    const puzzle = DAILY_PUZZLES.find(p => p.id === kept.puzzle) ?? puzzleForNumber(number);
    return { day, number, puzzle, cfen: kept.cfen, cside: kept.cside === 'b' ? 'b' : 'w', postId: kept.post || undefined, thread: kept.thread || undefined };
  }
  const number = numberByConfig(deps, day);
  if (!number) return undefined;
  const puzzle = puzzleForNumber(number);
  const { fen: cfen, side: cside } = challengePosition(number);
  // Two requests may both write this at once: they write the same thing
  if (keep) await deps.redis.hSet(K.day(day), { n: String(number), puzzle: puzzle.id, cfen, cside, at: String(deps.now()) });
  return { day, number, puzzle, cfen, cside };
}

/** The splash's view of the day's puzzle: never the answer */
export const puzzleSummary = (puzzle: PuzzleData) => ({ title: puzzle.title, fen: puzzle.fen, goal: puzzle.goal, goalText: goalLine(puzzle) });
