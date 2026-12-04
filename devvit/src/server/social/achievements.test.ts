import { beforeEach, describe, expect, it } from 'vitest';
import { makeDeps, userCtx, type TestDeps } from '../testing/fakes.js';
import { clearHandlers, emitGameEnded } from '../core/events.js';
import { ACHIEVEMENTS, RULES, award, earned, gameFacts, listAchievements, achievementsSummary, type AwardInput } from './achievements.js';
import { readStats } from './history.js';
import { listen } from './index.js';
import { K } from './keys.js';
import { GAMES, codeOf, setRating, summary } from './test-helpers.js';

const noStats = readStats({});
const input = (over: Partial<AwardInput>): AwardInput => ({
  game: { mode: 'live', tc: '5+5', rated: true, termination: 'checkmate' }, side: 'w', score: 1, stats: noStats, ...over,
});
const facts = (code: string) => gameFacts(code)!;
const has = (id: string, i: AwardInput) => RULES[id](i);

describe('the list', () => {
  it('has unique ids, a rule or an outside awarder for each, and short descriptions', () => {
    const ids = ACHIEVEMENTS.map(a => a.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBeGreaterThanOrEqual(25);
    for (const a of ACHIEVEMENTS) {
      expect(!!RULES[a.id] !== (a.by === 'external')).toBe(true);
      expect(a.description.length).toBeLessThan(80);
    }
    for (const id of Object.keys(RULES)) expect(ids).toContain(id);
  });
});

describe('game facts from real game codes', () => {
  it('sees a mating slide that lifts two pawns, one to a knight, by a side a queen down', () => {
    const f = facts(GAMES.slideMate());
    expect(f.mateBySlide).toBe(true);
    expect(f.reason).toBe('checkmate');
    expect(f.actions.map(a => a.slide)).toEqual([false, false, true]);
    expect(f.actions[2].promoted).toEqual([{ c: 'w', t: 'n' }, { c: 'w', t: 'q' }]);
    expect(f.worst.w).toBe(-10); // after Kb1: N + 2P = 5 against Q + R + P = 15
  });

  it('sees an ordinary mate', () => {
    const f = facts(GAMES.quickMate());
    expect(f.mateBySlide).toBe(false);
    expect(f.actions.filter(a => a.side === 'w')).toHaveLength(5);
    expect(f.actions.every(a => !a.slide && !a.promoted.length)).toBe(true);
  });

  it('gives up on an unreadable code', () => {
    expect(gameFacts('nonsense')).toBeUndefined();
  });
});

describe('detectors', () => {
  it('slide-mate, promo-slide, double-lift, knight-lift and comeback on the sliding mate', () => {
    const i = input({ facts: facts(GAMES.slideMate()) });
    for (const id of ['slide-mate', 'promo-slide', 'double-lift', 'knight-lift', 'comeback', 'quick-mate', 'first-win']) expect(has(id, i), id).toBe(true);
    expect(has('pure-chess', i)).toBe(false);
    // The loser earns none of the winner's
    const loser = input({ facts: i.facts, side: 'b', score: 0 });
    for (const id of ['slide-mate', 'promo-slide', 'double-lift', 'knight-lift', 'comeback', 'quick-mate', 'first-win']) expect(has(id, loser), id).toBe(false);
  });

  it('a slide that promotes only the opponent\'s pawn is no lift for the slider, but the owner chose the piece', () => {
    // White pushes the c3 block down into c1, carrying Black's pawn to its last rank; Black picks a knight
    const f = facts(codeOf({ pieces: 'wKh4 bKa8 bP*c3 bP*h7', positionGap: 'c1' }, ['@c3c1n', 'a8b8']));
    expect(f.actions[0]).toMatchObject({ side: 'w', slide: true, promoted: [{ c: 'b', t: 'n' }] });
    expect(has('promo-slide', input({ facts: f, game: { mode: 'live', tc: '5+5', rated: true, termination: 'resign' } }))).toBe(false);
    expect(has('knight-lift', input({ facts: f, side: 'w' }))).toBe(false);
    expect(has('knight-lift', input({ facts: f, side: 'b', score: 0 }))).toBe(true);
  });

  it('quick-mate counts the winner\'s own moves', () => {
    expect(has('quick-mate', input({ facts: facts(GAMES.quickMate()) }))).toBe(true);
    expect(has('quick-mate', input({ facts: facts(GAMES.longPureMate()) }))).toBe(true); // 10 moves is still under 15
    expect(has('quick-mate', input({ facts: facts(GAMES.quickMate()), game: { mode: 'live', tc: '5+5', rated: true, termination: 'resign' } }))).toBe(false);
  });

  it('pure-chess needs a win of 10+ moves without a slide', () => {
    expect(has('pure-chess', input({ facts: facts(GAMES.longPureMate()) }))).toBe(true);
    expect(has('pure-chess', input({ facts: facts(GAMES.quickMate()) }))).toBe(false);
  });

  it('comeback ignores the middle of a trade and needs a win', () => {
    expect(has('comeback', input({ facts: facts(GAMES.quickMate()) }))).toBe(false);
    expect(has('comeback', input({ facts: facts(GAMES.slideMate()), score: 0.5 }))).toBe(false);
  });

  it('repetition: a claimed threefold (from the code) or a fivefold (from the termination)', () => {
    const f = facts(GAMES.repetition());
    expect(f.reason).toBe('threefold repetition (claimed)');
    expect(has('repetition', input({ facts: f, score: 0.5, game: { mode: 'live', tc: '5+5', rated: true, termination: 'claimed' } }))).toBe(true);
    expect(has('repetition', input({ score: 0.5, game: { mode: 'live', tc: '5+5', rated: true, termination: 'repetition' } }))).toBe(true);
    expect(has('repetition', input({ facts: facts(GAMES.short()), score: 0.5, game: { mode: 'live', tc: '5+5', rated: true, termination: 'agreed' } }))).toBe(false);
  });

  it('giant-killer needs a rated win against someone 200+ above', () => {
    expect(has('giant-killer', input({ ratingBefore: 1200, opponentBefore: 1400 }))).toBe(true);
    expect(has('giant-killer', input({ ratingBefore: 1200, opponentBefore: 1399 }))).toBe(false);
    expect(has('giant-killer', input({ ratingBefore: 1200, opponentBefore: 1600, game: { mode: 'live', tc: '5+5', rated: false, termination: 'resign' } }))).toBe(false);
  });

  it('stats-based ones', () => {
    const stats = readStats({
      'all.games': '50', 'all.best': '5', 'live.ww': '1', 'corr.bw': '1', 'live.peak': '1512', 'corr.r': '1290',
      'tc.3+2': '1', 'tc.5+5': '1', 'tc.10+5': '1', 'tc.15+10': '1', 'tc.30+20': '2',
    });
    const got = earned(input({ stats, score: 0, game: { mode: 'corr', tc: 'd1', rated: true, termination: 'stalemate' } }));
    expect(got.sort()).toEqual(['both-sides', 'every-clock', 'first-game', 'games-10', 'games-50', 'long-game', 'rating-1300', 'rating-1500', 'stalemate', 'streak-3', 'streak-5'].sort());
    expect(earned(input({ stats: readStats({ 'all.games': '1', 'tc.3+2': '4' }), score: 0, game: { mode: 'live', tc: '3+2', rated: false, termination: 'resign' } })))
      .toEqual(['first-game']);
  });
});

describe('awarding', () => {
  let deps: TestDeps;
  beforeEach(() => { deps = makeDeps(); clearHandlers(); listen(); });

  it('award() is idempotent and tells the player once', async () => {
    expect(await award(deps, 't2_alice', 'daily-streak-3')).toBe(true);
    expect(await award(deps, 't2_alice', 'daily-streak-3')).toBe(false);
    expect(await award(deps, 't2_alice', 'no-such-thing')).toBe(false);
    expect(deps.sent).toEqual([{ channel: 'user_t2_alice', message: { t: 'achievement', id: 'daily-streak-3' } }]);
  });

  it('a finished game awards what it earned, once', async () => {
    await setRating(deps, 't2_alice', 'live', 1000, 20);
    await setRating(deps, 't2_bob', 'live', 1250, 20);
    const game = summary('alice', 'bob', { code: GAMES.slideMate(), termination: 'checkmate', plies: 3 });
    await emitGameEnded(deps, game);
    await emitGameEnded(deps, game);
    const alice = await deps.redis.hKeys(K.achievements('t2_alice'));
    expect(alice.sort()).toEqual(['comeback', 'double-lift', 'first-game', 'first-win', 'giant-killer', 'knight-lift', 'promo-slide', 'quick-mate', 'slide-mate'].sort());
    expect(await deps.redis.hKeys(K.achievements('t2_bob'))).toEqual(['first-game']);
    expect(deps.sent.filter(m => m.channel === 'user_t2_alice')).toHaveLength(alice.length);
  });

  it('streaks and counts accumulate over games', async () => {
    for (let i = 0; i < 3; i++) await emitGameEnded(deps, summary('alice', `bob${i}`, { rated: false }));
    expect(await deps.redis.hGet(K.achievements('t2_alice'), 'streak-3')).toBeDefined();
  });

  it('lists secret ones hidden until earned, and summarises', async () => {
    const before = await listAchievements(deps, userCtx('alice'));
    const secret = before.all.find(a => a.id === 'comeback')!;
    expect(secret).toMatchObject({ name: 'Secret', secret: true });
    expect(before.mine).toEqual({});
    await award(deps, 't2_alice', 'comeback');
    deps.advance(1000);
    await award(deps, 't2_alice', 'first-win');
    const after = await listAchievements(deps, userCtx('alice'));
    expect(after.all.find(a => a.id === 'comeback')!.name).toBe('Comeback');
    expect(Object.keys(after.mine).sort()).toEqual(['comeback', 'first-win']);
    expect((await listAchievements(deps, {})).mine).toEqual({});
    const summary = await achievementsSummary(deps, 't2_alice');
    expect(summary).toMatchObject({ unlocked: 2, total: ACHIEVEMENTS.length });
    expect(summary.recent.map(r => r.id)).toEqual(['first-win', 'comeback']);
  });
});
