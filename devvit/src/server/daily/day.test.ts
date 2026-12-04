import { describe, expect, it } from 'vitest';
import { makeDeps } from '../testing/fakes.js';
import { DAILY_PUZZLES } from './data/puzzles.js';
import { dailyPuzzlesFrom, moduleText } from './data/build.mjs';
import { addDays, dayInfo, dayKey, numberByConfig, parseDay, puzzleForNumber, startDay, today } from './day.js';
import { getDaily } from './state.js';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const at = (iso: string) => Date.parse(iso);

describe('the day', () => {
  it('is the UTC calendar day, changing exactly at midnight UTC', () => {
    expect(dayKey(at('2027-01-01T23:59:59.999Z'))).toBe('2027-01-01');
    expect(dayKey(at('2027-01-02T00:00:00.000Z'))).toBe('2027-01-02');
    expect(dayKey(at('2028-02-29T12:00:00Z'))).toBe('2028-02-29');
  });

  it('reads only real dates in yyyy-mm-dd form', () => {
    expect(parseDay('2027-01-01')).toBe(Date.UTC(2027, 0, 1));
    for (const bad of ['2027-02-30', '2027-1-1', '27-01-01', '', 'tomorrow', '2027-13-01', 20270101, null, undefined]) expect(parseDay(bad)).toBeUndefined();
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2027-03-01', -1)).toBe('2027-02-28');
  });

  it('numbers days from the configured start; nothing before it', () => {
    const deps = makeDeps({ now: at('2027-01-01T00:00:00Z'), config: { dailyStart: '2027-01-01' } });
    expect(numberByConfig(deps, '2026-12-31')).toBe(0);
    expect(numberByConfig(deps, '2027-01-01')).toBe(1);
    expect(numberByConfig(deps, '2027-01-31')).toBe(31);
  });

  it('plays the daily puzzles in file order, then round again', () => {
    const count = DAILY_PUZZLES.length;
    expect(count).toBe(30);
    expect(puzzleForNumber(1).id).toBe(DAILY_PUZZLES[0].id);
    expect(puzzleForNumber(count).id).toBe(DAILY_PUZZLES[count - 1].id);
    expect(puzzleForNumber(count + 1).id).toBe(DAILY_PUZZLES[0].id);
    expect(puzzleForNumber(2 * count + 5).id).toBe(DAILY_PUZZLES[4].id);
  });

  it('switches day at midnight UTC for the server', async () => {
    const deps = makeDeps({ now: at('2027-01-01T23:59:59Z'), config: { dailyStart: '2027-01-01' } });
    expect((await dayInfo(deps, today(deps)))!.number).toBe(1);
    deps.advance(1000);
    expect(today(deps)).toBe('2027-01-02');
    expect((await dayInfo(deps, today(deps)))!.number).toBe(2);
    expect((await dayInfo(deps, today(deps)))!.puzzle.id).toBe(DAILY_PUZZLES[1].id);
  });

  it('says when it starts, before the first day, and keeps nothing', async () => {
    const deps = makeDeps({ now: at('2026-12-31T23:00:00Z'), config: { dailyStart: '2027-01-01' } });
    expect(await getDaily(deps, {})).toEqual({ started: false, startsOn: '2027-01-01' });
    expect(await deps.redis.exists('daily:2026-12-31')).toBe(0);
  });

  it('follows a changed start date before the first day', async () => {
    const deps = makeDeps({ now: at('2026-12-20T12:00:00Z'), config: { dailyStart: '2027-01-01' } });
    expect(await getDaily(deps, {})).toEqual({ started: false, startsOn: '2027-01-01' });
    deps.config.dailyStart = '2026-12-18';
    const daily = await getDaily(deps, {}) as { started: boolean; number: number };
    expect(daily.started).toBe(true);
    expect(daily.number).toBe(3);
  });

  it('keeps a day once used: a later change of start date leaves it as it was', async () => {
    const deps = makeDeps({ now: at('2027-01-05T12:00:00Z'), config: { dailyStart: '2027-01-01' } });
    const before = (await dayInfo(deps, '2027-01-05'))!;
    expect(before.number).toBe(5);
    deps.config.dailyStart = '2027-01-03';
    const after = (await dayInfo(deps, '2027-01-05'))!;
    expect(after.number).toBe(5);
    expect(after.puzzle.id).toBe(before.puzzle.id);
    expect(after.cfen).toBe(before.cfen);
    deps.advance(86_400_000);
    expect((await dayInfo(deps, today(deps)))!.number).toBe(4); // a new day follows the new date
  });

  it('treats a bad setting as not started', async () => {
    for (const bad of ['', '2027-02-30', '1/1/2027', undefined]) {
      const deps = makeDeps({ now: at('2027-06-01T12:00:00Z') });
      (deps.config as { dailyStart?: unknown }).dailyStart = bad;
      expect(startDay(deps)).toBeUndefined();
      expect(await getDaily(deps, {})).toEqual({ started: false, startsOn: null });
    }
  });

  it('never tells a day still to come', async () => {
    const deps = makeDeps({ now: at('2027-01-05T12:00:00Z'), config: { dailyStart: '2027-01-01' } });
    expect(await dayInfo(deps, '2027-01-06')).toBeUndefined();
  });
});

describe('the bundled daily puzzles', () => {
  it('are up to date with assets/puzzles.json (run devvit/src/server/daily/data/build.mjs)', () => {
    const root = fileURLToPath(new URL('../../../../', import.meta.url));
    const json = JSON.parse(readFileSync(root + 'assets/puzzles.json', 'utf8'));
    const generated = readFileSync(fileURLToPath(new URL('./data/puzzles.ts', import.meta.url)), 'utf8');
    expect(generated).toBe(moduleText(dailyPuzzlesFrom(json)));
  });
});
