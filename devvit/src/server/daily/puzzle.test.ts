import { beforeEach, describe, expect, it } from 'vitest';
import { makeDeps, userCtx } from '../testing/fakes.js';
import { DAILY_PUZZLES } from './data/puzzles.js';
import { hooks } from './hooks.js';
import { judge, emptyPath, replay, type OkEntry, type TreeNode, type PuzzleData } from './judge.js';
import { actionCode } from './rules.js';
import { checkPuzzle, hintPuzzle, solutionPuzzle, startPuzzle, stepPuzzle } from './puzzle.js';
import { boards, puzzleScore } from './results.js';
import { dailyStateOf, getDaily } from './state.js';
import type { DailyResponse } from '../../shared/daily.js';

const START = Date.UTC(2027, 0, 1);
const DAY = 86_400_000;
const at = (n: number, ms = 12 * 3600_000) => START + (n - 1) * DAY + ms; // day n, noon by default
const dayOf = (n: number) => new Date(START + (n - 1) * DAY).toISOString().slice(0, 10);

/** The accepted line through the tree: the player's actions with the replies between */
function line(p: PuzzleData): string[] {
  const out: string[] = [];
  let node: TreeNode | undefined = p.tree;
  while (node) {
    const code = Object.keys(node.ok)[0];
    const entry: OkEntry = node.ok[code];
    out.push(code);
    if (!entry.reply) break;
    out.push(entry.reply);
    node = entry.next;
  }
  return out;
}

let awarded: string[] = [];
beforeEach(() => { awarded = []; hooks.award = async (_d, userId, id) => { awarded.push(`${userId}:${id}`); return true; }; });

describe('every daily puzzle', () => {
  it('is solvable through the step API by following its tree', async () => {
    for (let i = 0; i < DAILY_PUZZLES.length; i++) {
      const n = i + 1, day = dayOf(n), p = DAILY_PUZZLES[i];
      const deps = makeDeps({ now: at(n), config: { dailyStart: '2027-01-01' } });
      const ctx = userCtx('solver');
      const full = line(p);
      let step = 0;
      for (let k = 0; k < full.length; k += 2) {
        const res = await stepPuzzle(deps, ctx, { day, step, action: full[k] });
        if (k === full.length - 1) {
          expect(res.result, p.id).toBe('solved');
          expect(res.note).toBe(p.note);
          expect(res.attempt!.state).toBe('solved');
          expect(res.attempt!.rank).toBe(1);
        } else {
          expect(res.result, p.id).toBe('right');
          expect(res.reply).toBe(full[k + 1]);
        }
        step = res.attempt!.step;
      }
    }
  }, 60_000);

  it('refuses every wrong first action with the refutation the tree holds', () => {
    for (const p of DAILY_PUZZLES) {
      for (const [code, wrong] of Object.entries(p.tree.wrong)) {
        if (!wrong.reply) continue;
        const { judgement, path } = judge(p, emptyPath(), code);
        expect(judgement.reply, `${p.id} ${code}`).toBe(wrong.reply);
        expect(['retry', 'continue']).toContain(judgement.result);
        if (judgement.result === 'retry') expect(path.line).toEqual([]);
        if (judgement.result === 'retry') expect(typeof judgement.message).toBe('string');
      }
    }
  }, 60_000);
});

describe('the scored attempt', () => {
  const deps0 = () => makeDeps({ now: at(3), config: { dailyStart: '2027-01-01' } });
  const p3 = DAILY_PUZZLES[2]; // a mate in 2
  const day = dayOf(3);

  it('is mate in 2 for the tests below', () => { expect(p3.goal).toBe('mate 2'); });

  it('counts a wrong try as a mistake, answers with the refutation, and goes back to the line', async () => {
    const deps = deps0(), ctx = userCtx('alice');
    const [wrongCode, wrong] = Object.entries(p3.tree.wrong).find(([, w]) => w.reply && !w.wins)!;
    const first = await stepPuzzle(deps, ctx, { day, step: 0, action: wrongCode });
    expect(first.reply).toBe(wrong.reply);
    // Mate in 2, off the line: the player plays on once more, then the verdict
    expect(first.result).toBe('continue');
    expect(first.attempt!.step).toBe(2);
    const { match } = replay(p3, { line: [], off: { moves: 1, wins: 0, first: null, path: [wrongCode, wrong.reply!] } });
    const any = actionCode(match.legal[0]);
    const verdict = await stepPuzzle(deps, ctx, { day, step: 2, action: any });
    expect(verdict.result).toBe('retry');
    expect(verdict.attempt!.step).toBe(0);
    expect(verdict.mistake).toBe(true);
    expect(verdict.attempt!.mistakes).toBe(1);
  });

  it('answers a repeated request the same way and counts it once; refuses a stale one', async () => {
    const deps = deps0(), ctx = userCtx('bob');
    const full = line(p3);
    const a = await stepPuzzle(deps, ctx, { day, step: 0, action: full[0] });
    const again = await stepPuzzle(deps, ctx, { day, step: 0, action: full[0] });
    expect(again.reply).toBe(a.reply);
    expect(again.attempt!.step).toBe(2);
    await expect(stepPuzzle(deps, ctx, { day, step: 0, action: 'a2a3' })).rejects.toMatchObject({ status: 409, code: 'stale' });
    await expect(stepPuzzle(deps, ctx, { day, step: 2, action: 'zz' })).rejects.toMatchObject({ status: 400 });
    const solved = await stepPuzzle(deps, ctx, { day, step: 2, action: full[2] });
    expect(solved.result).toBe('solved');
    // The solving step sent again: the same answer
    const same = await stepPuzzle(deps, ctx, { day, step: 2, action: full[2] });
    expect(same.result).toBe('solved');
  });

  it('is one per player and day: afterwards, only practice', async () => {
    const deps = deps0(), ctx = userCtx('carol');
    const full = line(p3);
    await stepPuzzle(deps, ctx, { day, step: 0, action: full[0] });
    await stepPuzzle(deps, ctx, { day, step: 2, action: full[2] });
    await expect(stepPuzzle(deps, ctx, { day, step: 0, action: full[0] })).rejects.toMatchObject({ status: 409, code: 'done' });
    expect((await startPuzzle(deps, ctx, { day })).scored).toBe(false);
    // Practice still answers
    expect((await checkPuzzle(deps, ctx, { day, actions: [full[0]] })).reply).toBe(full[1]);
    expect((await checkPuzzle(deps, ctx, { day, actions: [full[0], full[2]] })).result).toBe('solved');
  });

  it('needs an account; logged-out visitors practise with /check, which stores nothing', async () => {
    const deps = deps0();
    const full = line(p3);
    await expect(stepPuzzle(deps, {}, { day, step: 0, action: full[0] })).rejects.toMatchObject({ status: 401 });
    const res = await checkPuzzle(deps, {}, { day, actions: [full[0]] });
    expect(res).toMatchObject({ result: 'right', reply: full[1] });
    expect(res.attempt).toBeUndefined();
    await expect(checkPuzzle(deps, {}, { day, actions: ['a1a1'] })).rejects.toMatchObject({ status: 400 });
  });

  it('starts only on its own day; a past day is practice', async () => {
    const deps = makeDeps({ now: at(4), config: { dailyStart: '2027-01-01' } });
    const ctx = userCtx('dave');
    expect((await startPuzzle(deps, ctx, { day })).scored).toBe(false);
    await expect(stepPuzzle(deps, ctx, { day, step: 0, action: line(p3)[0] })).rejects.toMatchObject({ status: 409, code: 'no-attempt' });
  });

  it('may be finished after midnight, and counts for its own day', async () => {
    const deps = makeDeps({ now: at(3, DAY - 5000), config: { dailyStart: '2027-01-01' } });
    const ctx = userCtx('erin');
    const full = line(p3);
    await stepPuzzle(deps, ctx, { day, step: 0, action: full[0] });
    deps.advance(10_000);
    const res = await stepPuzzle(deps, ctx, { day, step: 2, action: full[2] });
    expect(res.result).toBe('solved');
    expect(res.attempt!.ms).toBe(10_000);
    expect(await deps.redis.zCard(`daily:${day}:p`)).toBe(1);
  });

  it('gives two hints, counted, the second marking the piece or block', async () => {
    const deps = deps0(), ctx = userCtx('fay');
    const h1 = await hintPuzzle(deps, ctx, { day });
    expect(h1.hints).toBe(1);
    expect(h1.text).toMatch(/^It's/);
    const h2 = await hintPuzzle(deps, ctx, { day });
    expect(h2.hints).toBe(2);
    expect(h2.block ?? h2.square).toBeTruthy();
    await expect(hintPuzzle(deps, ctx, { day })).rejects.toMatchObject({ code: 'no-hints' });
    // Practice hints are free
    expect((await hintPuzzle(deps, {}, { day, actions: [], level: 2 })).text).toBe(h2.text);
  });

  it('shows the solution only after three mistakes, and that ends the attempt unsolved', async () => {
    const deps = deps0(), ctx = userCtx('gus');
    await expect(solutionPuzzle(deps, ctx, { day })).rejects.toMatchObject({ status: 409 });
    // Today's solution isn't given as practice before your own try
    await expect(solutionPuzzle(deps, ctx, { day, actions: [] })).rejects.toMatchObject({ status: 403 });
    // Three misses on a mate in 1
    const deps1 = makeDeps({ now: at(1), config: { dailyStart: '2027-01-01' } });
    const d1 = dayOf(1), mate1 = DAILY_PUZZLES[0];
    expect(mate1.goal).toBe('mate 1');
    const wrongs = Object.keys(mate1.tree.wrong).filter(c => mate1.tree.wrong[c].reply && !mate1.tree.wrong[c].wins).slice(0, 3);
    for (const w of wrongs) {
      const r = await stepPuzzle(deps1, ctx, { day: d1, step: 0, action: w });
      expect(r.result).toBe('retry');
      expect(r.mistake).toBe(true);
    }
    const sol = await solutionPuzzle(deps1, ctx, { day: d1 });
    expect(sol.actions).toEqual(line(mate1));
    expect(sol.attempt!.state).toBe('gave-up');
    await expect(stepPuzzle(deps1, ctx, { day: d1, step: 0, action: line(mate1)[0] })).rejects.toMatchObject({ code: 'done' });
    // Now the practice solution is open to this player
    expect((await solutionPuzzle(deps1, ctx, { day: d1, actions: [] })).actions).toEqual(line(mate1));
    // And on the board, below anyone who solved it
    const solver = userCtx('hal');
    await stepPuzzle(deps1, solver, { day: d1, step: 0, action: line(mate1)[0] });
    const board = await boards['daily-puzzle'](deps1, solver, { day: d1 });
    expect(board.top.map(r => r.name)).toEqual(['hal', 'gus']);
    expect(board.top[1].solved).toBe(false);
  });
});

describe('scores', () => {
  it('order solved, then fewer mistakes, then fewer hints, then faster', () => {
    const order = [
      puzzleScore(true, 0, 0, 5_000),
      puzzleScore(true, 0, 0, 60_000),
      puzzleScore(true, 0, 1, 1_000),
      puzzleScore(true, 1, 0, 1_000),
      puzzleScore(true, 5, 2, 100_000_000),
      puzzleScore(false, 0, 0, 1_000),
      puzzleScore(false, 3, 0, 1_000),
    ];
    for (let i = 1; i < order.length; i++) expect(order[i - 1]).toBeGreaterThan(order[i]);
  });

  it('order the board, and show the caller around their place', async () => {
    const deps = makeDeps({ now: at(1), config: { dailyStart: '2027-01-01' } });
    const day = dayOf(1), p = DAILY_PUZZLES[0];
    const right = line(p)[0], wrong = Object.keys(p.tree.wrong).find(c => p.tree.wrong[c].reply && !p.tree.wrong[c].wins)!;
    // quick: solves at once; late: begins with quick but takes 30 s; messy: one mistake
    await startPuzzle(deps, userCtx('late'), { day });
    await stepPuzzle(deps, userCtx('quick'), { day, step: 0, action: right });
    deps.advance(30_000);
    await stepPuzzle(deps, userCtx('late'), { day, step: 0, action: right });
    await stepPuzzle(deps, userCtx('messy'), { day, step: 0, action: wrong });
    await stepPuzzle(deps, userCtx('messy'), { day, step: 0, action: right });
    const board = await boards['daily-puzzle'](deps, userCtx('messy'), { day, around: '1' });
    expect(board.top.map(r => r.name)).toEqual(['quick', 'late', 'messy']);
    expect(board.top[1].seconds).toBe(30);
    expect(board.top[2].mistakes).toBe(1);
    expect(board.me).toMatchObject({ rank: 3, name: 'messy' });
    expect(board.players).toBe(3);
    await expect(boards['daily-puzzle'](deps, {}, { day: 'nope' })).rejects.toMatchObject({ status: 400 });
    await expect(boards['daily-puzzle'](deps, {}, { day: dayOf(9) })).rejects.toMatchObject({ status: 404 });
  });
});

describe('streaks', () => {
  async function solveDay(deps: ReturnType<typeof makeDeps>, n: number, name = 'sam') {
    deps.setNow(at(n));
    const p = DAILY_PUZZLES[(n - 1) % DAILY_PUZZLES.length], full = line(p);
    let step = 0;
    for (let k = 0; k < full.length; k += 2) step = (await stepPuzzle(deps, userCtx(name), { day: dayOf(n), step, action: full[k] })).attempt!.step;
  }

  it('grow day by day, break on a missed day, and keep the best', async () => {
    const deps = makeDeps({ now: at(1), config: { dailyStart: '2027-01-01' } });
    for (const n of [1, 2, 3]) await solveDay(deps, n);
    let me = await dailyStateOf(deps, 't2_sam');
    expect(me.started && me.streaks.puzzle).toEqual({ current: 3, best: 3 });
    expect(awarded).toContain('t2_sam:daily-streak-3');
    expect(awarded).toContain('t2_sam:daily-puzzle');
    // Day 4 not played: on day 4 the streak still stands (today can still be played)...
    deps.setNow(at(4));
    me = await dailyStateOf(deps, 't2_sam');
    expect(me.started && me.streaks.puzzle.current).toBe(3);
    // ...on day 5 it is broken
    deps.setNow(at(5));
    me = await dailyStateOf(deps, 't2_sam');
    expect(me.started && me.streaks.puzzle).toEqual({ current: 0, best: 3 });
    await solveDay(deps, 5);
    me = await dailyStateOf(deps, 't2_sam');
    expect(me.started && me.streaks.puzzle).toEqual({ current: 1, best: 3 });
    expect(me.started && me.puzzle).toMatchObject({ done: true, state: 'solved', rank: 1 });
  });

  it('are in GET /api/daily, with today\'s attempt; never the answer', async () => {
    const deps = makeDeps({ now: at(2), config: { dailyStart: '2027-01-01' } });
    const daily = await getDaily(deps, userCtx('tom')) as DailyResponse;
    expect(daily).toMatchObject({ started: true, day: dayOf(2), number: 2 });
    expect(daily.puzzle.attempt!.state).toBe('new');
    expect(daily.streaks).toEqual({ puzzle: { current: 0, best: 0 }, challenge: { current: 0, best: 0 } });
    expect(daily.nextIn).toBe(12 * 3600_000);
    const text = JSON.stringify(await getDaily(deps, {}));
    expect(text).not.toContain('"ok"');
    expect(text).not.toContain('tree');
    expect(text).not.toContain(line(DAILY_PUZZLES[1])[0]);
  });
});
