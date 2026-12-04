import { beforeEach, describe, expect, it } from 'vitest';
import { makeDeps, type TestDeps } from '../testing/fakes.js';
import { fairPlayAfterGame, fairPlayReport, flaggedPlayers, timing, type FairPlayGame } from './fairplay.js';
import { fileFinishedGame } from './ended.js';
import { setRating, summary } from './test-helpers.js';

const DAY = 86_400_000;
const base: FairPlayGame = { mode: 'live', rated: true, times: [], score: 1, ratingBefore: 1200, opponentBefore: 1200, endedAt: Date.UTC(2026, 11, 3) };

function run(games: Partial<FairPlayGame>[]) {
  let fields: Record<string, string> = {};
  const raised: string[][] = [];
  for (const g of games) {
    const out = fairPlayAfterGame(fields, { ...base, ...g });
    fields = out.fields;
    raised.push(out.newFlags);
  }
  return { fields, raised };
}

describe('fair-play aggregates', () => {
  it('keeps the mean and spread of time per action, leaving out the first', () => {
    const { fields } = run([{ times: [0, 2000, 4000] }, { times: [99_000, 3000, 3000, 500] }]);
    const t = timing(fields);
    expect(t.actions).toBe(5);
    // 2, 4, 3, 3, 0.5 seconds
    expect(t.mean).toBeCloseTo(2.5, 5);
    expect(t.spread).toBeCloseTo(Math.sqrt((0.25 + 2.25 + 0.25 + 0.25 + 4) / 5), 5);
    expect(t.instantShare).toBeCloseTo(0.2, 5);
  });

  it('leaves correspondence timing out but counts its results', () => {
    const { fields } = run([{ mode: 'corr', times: [0, 86_400_000, 40_000_000] }]);
    expect(timing(fields).actions).toBe(0);
    expect(fields.games).toBe('1');
  });

  it('flags steady clocks only after many actions', () => {
    const steady = Array.from({ length: 31 }, () => 3000);
    const { raised, fields } = run(Array.from({ length: 5 }, () => ({ times: steady })));
    expect(raised.slice(0, 4).flat()).toEqual([]);
    expect(raised[4]).toEqual(['steady-clock']);
    expect(fields.flags).toBe('steady-clock');
    const human = Array.from({ length: 31 }, (_, i) => 1000 + (i * 7919) % 9000);
    expect(run(Array.from({ length: 10 }, () => ({ times: human }))).fields.flags).toBeUndefined();
  });

  it('flags a run of wins against much higher-rated players, not one upset', () => {
    const upset = { ratingBefore: 1200, opponentBefore: 1600, score: 1 };
    expect(run([upset]).fields.flags).toBeUndefined();
    const { raised } = run(Array.from({ length: 8 }, () => upset));
    expect(raised[7]).toEqual(['upsets']);
    const mixed = run([...Array.from({ length: 4 }, () => upset), ...Array.from({ length: 6 }, () => ({ ...upset, score: 0 }))]);
    expect(mixed.fields.flags).toBeUndefined();
  });

  it('counts games per day', () => {
    const many = Array.from({ length: 80 }, (_, i) => ({ endedAt: base.endedAt + i * 60_000 }));
    const { fields, raised } = run([{ endedAt: base.endedAt - DAY }, ...many]);
    expect(fields.days).toBe('2');
    expect(fields.maxDay).toBe('80');
    expect(raised[80]).toEqual(['volume']);
  });
});

describe('fair play on finished games', () => {
  let deps: TestDeps;
  beforeEach(() => { deps = makeDeps(); });

  it('records both players and lists the flagged for review', async () => {
    await setRating(deps, 't2_alice', 'live', 1000, 20);
    await setRating(deps, 't2_bob', 'live', 1500, 20);
    for (let i = 0; i < 8; i++) {
      await fileFinishedGame(deps, summary('alice', 'bob', { id: `g${i}`, moveTimes: [0, 0, 3000, 5000, 3000, 7000] }));
      await setRating(deps, 't2_alice', 'live', 1000, 20);
      await setRating(deps, 't2_bob', 'live', 1500, 20);
    }
    const alice = await fairPlayReport(deps, 't2_alice');
    expect(alice).toMatchObject({ games: 8, againstMuchHigher: { games: 8, score: 1 }, flags: ['upsets'], current: ['upsets'] });
    expect(alice!.timing).toMatchObject({ actions: 16, meanSeconds: 3, spreadSeconds: 0, instantShare: 0 });
    expect((await fairPlayReport(deps, 't2_bob'))!.timing.meanSeconds).toBe(6);
    expect(await flaggedPlayers(deps)).toEqual([{ userId: 't2_alice', at: deps.now() }]);
    expect(await fairPlayReport(deps, 't2_nobody')).toBeUndefined();
  });
});
