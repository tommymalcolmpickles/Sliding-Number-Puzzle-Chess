// Fair-play signals. Signals only: nothing here penalises anyone, and nothing a player sees
// changes because of it. A moderator may one day look at fairPlayReport() for a player and
// decide for themselves.
//
// What these numbers CAN show:
//  - time per action that is unusually even (a low spread relative to the mean), which is how
//    someone copying moves from another program on a fixed rhythm often looks;
//  - a large share of near-instant actions over many games;
//  - a score against players rated far above you that is hard to explain by luck over many
//    games;
//  - an unusual number of games in one day (farming, or a script).
// What they CANNOT show:
//  - whether anyone used help. Strong players beat higher-rated ones, quick players move
//    instantly in obvious positions, and some people simply play steadily. Times are measured
//    by the server and include network delay, which differs by device and connection.
//  - anything about correspondence games' timing (days per move tell us nothing), so their
//    actions are left out of the timing figures; their results still count.
//  - two accounts run by one person, or a friend feeding a player rating points: the app only
//    knows Reddit user ids.
// So a flag means "maybe worth a look", never "guilty". Thresholds are deliberately loose and
// need many games before they can trip.
import type { Deps } from '../core/deps.js';
import type { Mode } from '../../shared/game.js';
import { K } from './keys.js';

/** Times are kept in tenths of a second, each capped at 10 minutes, so the sums stay well inside safe integers */
const UNIT_MS = 100, CAP = 6000;
/** "Instant": under a second from the opponent's action to ours, as the server saw it */
const INSTANT_MS = 1000;
/** Opponents rated this much higher count as "much higher-rated" */
const MUCH_HIGHER = 300;
/** Weight of the latest game in the recent averages */
const RECENT = 0.2;

export const THRESHOLDS = {
  /** Score of at least this share (draws count half) against much higher-rated players, over at least `upsetGames` games */
  upsetScore: 0.75, upsetGames: 8,
  /** Spread of time per action below this share of the mean, over `timedActions` actions with a mean of at least `steadyMinMean` seconds */
  steadySpread: 0.2, steadyMinMean: 2, timedActions: 150,
  /** More than this share of actions instant, over `timedActions` actions */
  instantShare: 0.7,
  /** Games finished in one UTC day */
  perDay: 80,
};

export interface FairPlayGame {
  mode: Mode;
  rated: boolean;
  /** This player's own action times (ms), in order; the first is left out (the clock hadn't started) */
  times: number[];
  score: number;
  ratingBefore?: number;
  opponentBefore?: number;
  endedAt: number;
}

const num = (fields: Record<string, string>, key: string) => Number(fields[key]) || 0;

/** The mean and spread of time per action in seconds, from the stored sums */
export function timing(fields: Record<string, string>): { actions: number; mean: number; spread: number; instantShare: number } {
  const acts = num(fields, 'acts');
  if (!acts) return { actions: 0, mean: 0, spread: 0, instantShare: 0 };
  const mean = num(fields, 't') / acts;
  const variance = Math.max(0, num(fields, 't2') / acts - mean * mean);
  return { actions: acts, mean: mean * UNIT_MS / 1000, spread: Math.sqrt(variance) * UNIT_MS / 1000, instantShare: num(fields, 'inst') / acts };
}

/** Which thresholds the aggregates cross */
export function flagsFor(fields: Record<string, string>): string[] {
  const flags: string[] = [];
  const t = timing(fields);
  const upN = num(fields, 'upN');
  if (upN >= THRESHOLDS.upsetGames && num(fields, 'upPts') / (2 * upN) >= THRESHOLDS.upsetScore) flags.push('upsets');
  if (t.actions >= THRESHOLDS.timedActions && t.mean >= THRESHOLDS.steadyMinMean && t.spread / t.mean < THRESHOLDS.steadySpread) flags.push('steady-clock');
  if (t.actions >= THRESHOLDS.timedActions && t.instantShare > THRESHOLDS.instantShare) flags.push('instant');
  if (num(fields, 'maxDay') >= THRESHOLDS.perDay) flags.push('volume');
  return flags;
}

/**
 * The fair-play hash after one more game (a plain function of the old one, written by the
 * caller inside the transaction that files the game). `newFlags` are flags not raised before.
 */
export function fairPlayAfterGame(old: Record<string, string>, game: FairPlayGame): { fields: Record<string, string>; newFlags: string[] } {
  const f: Record<string, string> = { ...old };
  const set = (key: string, value: number) => { f[key] = String(value); };
  set('games', num(f, 'games') + 1);

  if (game.mode === 'live') {
    const times = game.times.slice(1).map(ms => Math.min(CAP, Math.max(0, Math.round(ms / UNIT_MS))));
    if (times.length) {
      const sum = times.reduce((a, b) => a + b, 0), instant = game.times.slice(1).filter(ms => ms < INSTANT_MS).length;
      set('acts', num(f, 'acts') + times.length);
      set('t', num(f, 't') + sum);
      set('t2', num(f, 't2') + times.reduce((a, b) => a + b * b, 0));
      set('inst', num(f, 'inst') + instant);
      // Recent averages, so a change of habit shows even after hundreds of games
      const first = !f.rMean;
      const mean = sum / times.length * UNIT_MS / 1000, share = instant / times.length;
      f.rMean = (first ? mean : Number(f.rMean) * (1 - RECENT) + mean * RECENT).toFixed(3);
      f.rInst = (first ? share : Number(f.rInst) * (1 - RECENT) + share * RECENT).toFixed(3);
    }
  }

  if (game.rated && game.ratingBefore !== undefined && game.opponentBefore !== undefined && game.opponentBefore - game.ratingBefore >= MUCH_HIGHER) {
    set('upN', num(f, 'upN') + 1);
    set('upPts', num(f, 'upPts') + Math.round(game.score * 2));
  }

  const day = new Date(game.endedAt).toISOString().slice(0, 10);
  if (f.day === day) set('dayN', num(f, 'dayN') + 1);
  else { f.day = day; set('dayN', 1); set('days', num(f, 'days') + 1); }
  set('maxDay', Math.max(num(f, 'maxDay'), num(f, 'dayN')));

  const before = new Set((old.flags || '').split(',').filter(Boolean));
  const now = flagsFor(f);
  const newFlags = now.filter(flag => !before.has(flag));
  // A flag once raised stays on the record until a moderator looks; the report shows the live figures too
  const all = [...new Set([...before, ...now])];
  if (all.length) f.flags = all.join(',');
  return { fields: f, newFlags };
}

export interface FairPlayReport {
  games: number;
  timing: { actions: number; meanSeconds: number; spreadSeconds: number; instantShare: number; recentMeanSeconds: number; recentInstantShare: number };
  againstMuchHigher: { games: number; score: number };
  perDay: { mostInOneDay: number; daysPlayed: number; average: number };
  flags: string[];
  flaggedAt?: number;
  /** Which flags the figures cross right now */
  current: string[];
}

/** Everything recorded for one player, for a future moderator view */
export async function fairPlayReport(deps: Deps, userId: string): Promise<FairPlayReport | undefined> {
  const fields = await deps.redis.hGetAll(K.fairPlay(userId));
  if (!Object.keys(fields).length) return undefined;
  const t = timing(fields), upN = num(fields, 'upN'), days = num(fields, 'days');
  const flaggedAt = await deps.redis.zScore(K.flagged, userId);
  const round = (x: number) => Math.round(x * 1000) / 1000;
  return {
    games: num(fields, 'games'),
    timing: {
      actions: t.actions, meanSeconds: round(t.mean), spreadSeconds: round(t.spread), instantShare: round(t.instantShare),
      recentMeanSeconds: num(fields, 'rMean'), recentInstantShare: num(fields, 'rInst'),
    },
    againstMuchHigher: { games: upN, score: upN ? round(num(fields, 'upPts') / (2 * upN)) : 0 },
    perDay: { mostInOneDay: num(fields, 'maxDay'), daysPlayed: days, average: days ? round(num(fields, 'games') / days) : 0 },
    flags: (fields.flags || '').split(',').filter(Boolean),
    ...(flaggedAt !== undefined ? { flaggedAt } : {}),
    current: flagsFor(fields),
  };
}

/** Players flagged for review, newest first (at most `limit`) */
export async function flaggedPlayers(deps: Deps, limit = 50): Promise<{ userId: string; at: number }[]> {
  const count = await deps.redis.zCard(K.flagged);
  const list = await deps.redis.zRange(K.flagged, Math.max(0, count - limit), -1);
  return list.reverse().map(m => ({ userId: m.member, at: m.score }));
}
