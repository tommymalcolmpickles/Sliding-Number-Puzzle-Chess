// What happens here when an online game ends (core/events.ts onGameEnded): in ONE
// transaction, exactly once per game, both players' ratings, stats, history entries and
// fair-play figures, and the leaderboards; then the achievements the game earned.
//
// Exactly once: rc:<gameId> is written in the same transaction, and a game that already has
// it is skipped. The transaction watches rc:<gameId> and both players' st:<id> hashes; every
// filing writes those, so two games of the same player ending at once (correspondence) can't
// both read the old rating: one of them retries.
import type { Deps } from '../core/deps.js';
import { commit, retry } from '../core/http.js';
import type { GameSummary, Side } from '../../shared/game.js';
import { K } from './keys.js';
import { rateGame, readRating } from './ratings.js';
import { readStats, statsAfterGame } from './history.js';
import { belongsOnBoard } from './leaderboards.js';
import { fairPlayAfterGame } from './fairplay.js';
import { awardForGame, gameFacts } from './achievements.js';

/** White's score, or undefined for a game with no result */
function whiteScore(result: GameSummary['result']): 0 | 0.5 | 1 | undefined {
  return result === '1-0' ? 1 : result === '0-1' ? 0 : result === '1/2-1/2' ? 0.5 : undefined;
}

/** Each player's own action times: actions alternate, White first (online games start from the standard position) */
function timesOf(moveTimes: number[], side: Side): number[] {
  return (moveTimes || []).filter((_, i) => (i % 2 === 0) === (side === 'w'));
}

export interface Filed {
  ratingChange?: { w: number; b: number };
  achievements: Record<Side, string[]>;
}

/**
 * Files a finished game. Returns undefined when there is nothing to do: an aborted or
 * unfinished game, a malformed summary, or a game already filed (but achievements are still
 * checked then, as awarding is idempotent and a crash between the two steps must not lose them).
 */
export async function fileFinishedGame(deps: Deps, game: GameSummary): Promise<Filed | undefined> {
  const score = whiteScore(game?.result);
  if (score === undefined || game.termination === 'aborted') return undefined;
  const w = game.white?.id, b = game.black?.id;
  if (!game.id || !w || !b || w === b || (game.mode !== 'live' && game.mode !== 'corr')) {
    deps.log('fileFinishedGame: malformed summary', game?.id);
    return undefined;
  }
  const pool = game.mode, rcKey = K.ratingChange(game.id), endedAt = game.endedAt || deps.now();

  const filed = await retry(async () => {
    const tx = await deps.redis.watch(rcKey, K.stats(w), K.stats(b));
    if (await deps.redis.get(rcKey) !== undefined) { await tx.unwatch(); return undefined; }
    const [stW, stB, fpW, fpB, seenW, seenB] = await Promise.all([
      deps.redis.hGetAll(K.stats(w)), deps.redis.hGetAll(K.stats(b)),
      deps.redis.hGetAll(K.fairPlay(w)), deps.redis.hGetAll(K.fairPlay(b)),
      deps.redis.zScore(K.checked, w), deps.redis.zScore(K.checked, b),
    ]);
    const before = { w: readRating(stW, pool), b: readRating(stB, pool) };
    const newStats = { w: statsAfterGame(stW, game, 'w', score), b: statsAfterGame(stB, game, 'b', 1 - score) };
    let ratingChange: Filed['ratingChange'];

    if (game.rated) {
      const rated = rateGame(before.w, before.b, score);
      ratingChange = { w: rated.w.change, b: rated.b.change };
      for (const side of ['w', 'b'] as const) {
        const old = side === 'w' ? stW : stB;
        Object.assign(newStats[side], {
          [`${pool}.r`]: String(rated[side].after),
          [`${pool}.n`]: String(before[side].games + 1),
          [`${pool}.last`]: String(endedAt),
          [`${pool}.peak`]: String(Math.max(rated[side].after, Number(old[`${pool}.peak`]) || 0)),
        });
      }
    }
    const fair = {
      w: fairPlayAfterGame(fpW, { mode: pool, rated: game.rated, times: timesOf(game.moveTimes, 'w'), score, ratingBefore: before.w.rating, opponentBefore: before.b.rating, endedAt }),
      b: fairPlayAfterGame(fpB, { mode: pool, rated: game.rated, times: timesOf(game.moveTimes, 'b'), score: 1 - score, ratingBefore: before.b.rating, opponentBefore: before.w.rating, endedAt }),
    };

    await tx.multi();
    await tx.set(rcKey, ratingChange ? `${ratingChange.w},${ratingChange.b}` : '-');
    for (const [side, id] of [['w', w], ['b', b]] as const) {
      await tx.hSet(K.stats(id), newStats[side]);
      await tx.zAdd(K.history(id), { member: game.id, score: endedAt });
      await tx.hSet(K.fairPlay(id), fair[side].fields);
      if (fair[side].newFlags.length) await tx.zAdd(K.flagged, { member: id, score: endedAt });
      // Playing proves the account existed; and a player we hold data about must be on the purge's list
      const seen = side === 'w' ? seenW : seenB;
      if (seen === undefined || seen < endedAt) await tx.zAdd(K.checked, { member: id, score: endedAt });
      if (game.rated) {
        const rating = Number(newStats[side][`${pool}.r`]);
        await tx.zAdd(K.rating(pool), { member: id, score: rating });
        if (belongsOnBoard(before[side].games + 1, endedAt, deps.now())) {
          await tx.zAdd(K.board(pool), { member: id, score: rating });
          await tx.zAdd(K.boardActive(pool), { member: id, score: endedAt });
        }
      }
    }
    await commit(tx);
    for (const side of ['w', 'b'] as const) if (fair[side].newFlags.length) deps.log('fair-play flag', side === 'w' ? w : b, fair[side].newFlags.join(','));
    return { ratingChange, before };
  });

  // Achievements, from the stats as they now stand
  const facts = (() => { try { return gameFacts(game.code); } catch (error) { deps.log('gameFacts failed', game.id, error); return undefined; } })();
  const [stW, stB] = await Promise.all([deps.redis.hGetAll(K.stats(w)), deps.redis.hGetAll(K.stats(b))]);
  // When this call didn't file the game, "before" is unknown: rating-based rules wait for the next game
  const ratingBefore = filed?.before;
  const achievements = {
    w: await awardForGame(deps, w, { game, side: 'w', score, facts, stats: readStats(stW), ratingBefore: ratingBefore?.w.rating, opponentBefore: ratingBefore?.b.rating }),
    b: await awardForGame(deps, b, { game, side: 'b', score: 1 - score, facts, stats: readStats(stB), ratingBefore: ratingBefore?.b.rating, opponentBefore: ratingBefore?.w.rating }),
  };
  if (!filed) return undefined;
  return { ratingChange: filed.ratingChange, achievements };
}
