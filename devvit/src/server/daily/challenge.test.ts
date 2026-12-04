import { beforeEach, describe, expect, it } from 'vitest';
import { makeDeps, userCtx } from '../testing/fakes.js';
import { challengePosition, checkChallenge, ChallengeRefused, computerChoice, playable, seeded } from './challenge-rules.js';
import { finishChallenge, saveChallenge, startChallenge } from './challenge.js';
import { dayInfo } from './day.js';
import { hooks } from './hooks.js';
import { boards, challengeScore } from './results.js';
import { dailyStateOf } from './state.js';
import { Match, fromFEN, encodeGame, actionCode, generate, opponent, toFEN, type MatchT } from './rules.js';

const START = Date.UTC(2027, 0, 1);
const DAY = 86_400_000;
const at = (n: number) => START + (n - 1) * DAY + 12 * 3600_000;
const dayOf = (n: number) => new Date(START + (n - 1) * DAY).toISOString().slice(0, 10);

let awarded: string[] = [];
beforeEach(() => { awarded = []; hooks.award = async (_d, userId, id) => { awarded.push(`${userId}:${id}`); return true; }; });

/**
 * A real game from a position: the player picks at random (seeded), the computer plays as the
 * client would. Stops when the game ends or after `playerTurns` of the player's actions.
 */
function playGame(fen: string, seed: number, playerTurns = Infinity): MatchT {
  const match = new Match({ position: fromFEN(fen) });
  const player = match.toMove, random = seeded(seed);
  let turns = 0;
  while (!match.over && turns < playerTurns) {
    if (match.toMove === player) {
      const legal = match.legal;
      match.play(legal[Math.floor(random() * legal.length)]);
      turns++;
    } else {
      match.play(computerChoice(match)!.action);
    }
  }
  return match;
}

describe('the day\'s position', () => {
  it('is legal and playable for each of the first 400 days, and the same every time', () => {
    const seen = new Set<string>();
    for (let n = 1; n <= 400; n++) {
      const { fen, side, line } = challengePosition(n);
      const pos = fromFEN(fen);
      expect(toFEN(pos), `day ${n}`).toBe(fen);
      expect(playable(pos), `day ${n}`).toBe(true);
      expect(generate(pos).length, `day ${n}`).toBeGreaterThan(0);
      expect(side).toBe(pos.toMove);
      expect(line.length, `day ${n}`).toBeGreaterThanOrEqual(6);
      seen.add(fen);
    }
    expect(seen.size).toBeGreaterThan(390);
    expect(challengePosition(17)).toEqual(challengePosition(17));
  }, 240_000);
});

describe('checking a finished game', () => {
  const { fen, side } = challengePosition(1);
  const opts = (overrides: Partial<Parameters<typeof checkChallenge>[1]> = {}) => ({ fen, side, random: seeded(1), deadline: () => false, ...overrides });

  it('accepts a real game played to its end, checking every computer reply', () => {
    const match = playGame(fen, 7);
    expect(match.over).toBe(true);
    const checked = checkChallenge(encodeGame(match), opts());
    expect(checked.checked).toBe(checked.replies);
    expect(checked.replies).toBeGreaterThan(0);
    expect(['win', 'draw', 'loss']).toContain(checked.result);
  }, 120_000);

  it('accepts the player resigning (a loss)', () => {
    const match = playGame(fen, 3, 3);
    match.resign(side);
    expect(checkChallenge(encodeGame(match), opts())).toMatchObject({ result: 'loss', turns: 3 });
  });

  it('checks only what the time allows, in random order, but at least one', () => {
    const match = playGame(fen, 3, 4);
    match.resign(side);
    const r = checkChallenge(encodeGame(match), opts({ deadline: () => true }));
    expect(r.checked).toBe(1);
    expect(r.replies).toBe(3);
  });

  const refused = (code: string, o = opts()) => expect(() => checkChallenge(code, o)).toThrow(ChallengeRefused);

  it('refuses an unfinished game', () => {
    refused(encodeGame(playGame(fen, 3, 3)));
  });

  it('refuses an illegal action', () => {
    const match = playGame(fen, 3, 3);
    match.resign(side);
    const code = encodeGame(match);
    const parts = code.split('.');
    // Make the first action a move from an empty square to itself
    parts[3] = 'AA' + parts[3].slice(2);
    refused(parts.join('.'));
  });

  it('refuses a game from another position, and from the other side', () => {
    const other = challengePosition(2).fen;
    const match = playGame(other, 3, 2);
    match.resign(fromFEN(other).toMove);
    refused(encodeGame(match));
    const mine = playGame(fen, 3, 2);
    mine.resign(side);
    refused(encodeGame(mine), opts({ side: opponent(side) as 'w' | 'b' }));
    // A standard start is not today's position either
    const plain = new Match({ gap: 'e3' });
    plain.resign('w');
    refused(encodeGame(plain));
  });

  it('refuses a computer reply the computer would not play', () => {
    const honest = playGame(fen, 3, 1); // the player's first action, then the computer's reply
    const m = new Match({ position: fromFEN(fen) });
    m.play(honest.actions[0]);
    const chosen = computerChoice(m)!.action;
    const other = m.legal.find((a: unknown) => actionCode(a) !== actionCode(chosen));
    m.play(other);
    m.play(m.legal[0]);
    m.resign(side);
    refused(encodeGame(m));
  });

  it('refuses a resignation by the computer that it would not make, and an agreed draw', () => {
    const m = playGame(fen, 3, 2);
    // After the player's second action, the computer is to move: it "resigns"
    expect(m.toMove).toBe(opponent(side));
    m.resign(opponent(side));
    refused(encodeGame(m));
    const d = playGame(fen, 3, 2);
    d.agreeDraw();
    refused(encodeGame(d));
  });
});

describe('the challenge endpoints', () => {
  const n = 2, day = dayOf(n);
  const deps0 = () => makeDeps({ now: at(n), config: { dailyStart: '2027-01-01' } });

  it('start, save, finish: scored once, on the board, with a streak', async () => {
    const deps = deps0(), ctx = userCtx('alice');
    const info = (await dayInfo(deps, day))!;
    const start = await startChallenge(deps, ctx, { day });
    expect(start).toMatchObject({ scored: true, fen: info.cfen, side: info.cside, number: 2, attempt: { state: 'playing' } });
    const partial = playGame(info.cfen, 5, 2);
    await saveChallenge(deps, ctx, { day, code: encodeGame(partial) });
    // Resuming gives the saved game back
    expect((await startChallenge(deps, ctx, { day })).attempt!.saved).toBe(encodeGame(partial));
    const m = new Match({ position: fromFEN(info.cfen) });
    for (const a of partial.actions) m.play(a);
    m.play(computerChoice(m)!.action);
    m.play(m.legal[0]);
    m.resign(info.cside);
    deps.advance(90_000);
    const done = await finishChallenge(deps, ctx, { day, code: encodeGame(m) });
    expect(done).toMatchObject({ result: 'loss', turns: 3, scored: true, rank: 1 });
    expect(done.checked).toBe(done.replies);
    // Once only
    await expect(finishChallenge(deps, ctx, { day, code: encodeGame(m) })).rejects.toMatchObject({ status: 409, code: 'done' });
    expect((await startChallenge(deps, ctx, { day })).scored).toBe(false);
    const me = await dailyStateOf(deps, ctx.userId!);
    expect(me.started && me.challenge).toMatchObject({ done: true, result: 'loss', rank: 1 });
    expect(me.started && me.streaks.challenge).toEqual({ current: 1, best: 1 });
    const board = await boards['daily-challenge'](deps, ctx, { day });
    expect(board.top).toEqual([{ rank: 1, name: 'alice', result: 'loss', turns: 3 }]);
    expect(awarded).toEqual([]); // a loss on day one earns nothing
  });

  it('refuses a finished game that does not continue the saved one', async () => {
    const deps = deps0(), ctx = userCtx('bob');
    const info = (await dayInfo(deps, day))!;
    await startChallenge(deps, ctx, { day });
    await saveChallenge(deps, ctx, { day, code: encodeGame(playGame(info.cfen, 5, 2)) });
    const other = playGame(info.cfen, 99, 3);
    other.resign(info.cside);
    await expect(saveChallenge(deps, ctx, { day, code: encodeGame(playGame(info.cfen, 99, 3)) })).rejects.toMatchObject({ code: 'not-continued' });
    await expect(finishChallenge(deps, ctx, { day, code: encodeGame(other) })).rejects.toMatchObject({ code: 'not-continued' });
  });

  it('refuses a tampered game with the reason, and leaves the attempt open', async () => {
    const deps = deps0(), ctx = userCtx('cat');
    const info = (await dayInfo(deps, day))!;
    await startChallenge(deps, ctx, { day });
    const unfinished = playGame(info.cfen, 5, 2);
    await expect(finishChallenge(deps, ctx, { day, code: encodeGame(unfinished) })).rejects.toMatchObject({ status: 400, code: 'refused' });
    await expect(finishChallenge(deps, ctx, { day, code: 'nonsense' })).rejects.toMatchObject({ status: 400, code: 'bad-game' });
    unfinished.resign(info.cside);
    expect((await finishChallenge(deps, ctx, { day, code: encodeGame(unfinished) })).result).toBe('loss');
  });

  it('needs a start on the day; logged-out visitors get the position, unscored', async () => {
    const deps = deps0();
    expect(await startChallenge(deps, {}, { day })).toMatchObject({ scored: false, number: 2 });
    await expect(finishChallenge(deps, userCtx('dan'), { day, code: 'x' })).rejects.toMatchObject({ status: 400 });
    const info = (await dayInfo(deps, day))!;
    const m = playGame(info.cfen, 5, 1);
    m.resign(info.cside);
    await expect(finishChallenge(deps, userCtx('dan'), { day, code: encodeGame(m) })).rejects.toMatchObject({ code: 'no-attempt' });
    deps.advance(DAY);
    expect((await startChallenge(deps, userCtx('dan'), { day })).scored).toBe(false);
  });
});

describe('challenge scores', () => {
  it('order win, draw, loss; quicker wins and draws, longer losses; then faster', () => {
    const order = [
      challengeScore('win', 10, 500), challengeScore('win', 10, 900), challengeScore('win', 30, 10),
      challengeScore('draw', 20, 10), challengeScore('draw', 50, 10),
      challengeScore('loss', 60, 10), challengeScore('loss', 12, 10),
    ];
    for (let i = 1; i < order.length; i++) expect(order[i - 1]).toBeGreaterThan(order[i]);
  });
});
