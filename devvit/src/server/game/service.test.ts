// The referee under attack: illegal, out-of-turn, stale and repeated requests, every clock
// path, promoting slides with each kind of ownership, races, offers, aborts and rematches.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeDeps, userCtx, type TestDeps } from '../testing/fakes.js';
import { clearHandlers, onGameEnded } from '../core/events.js';
import { ApiError } from '../core/deps.js';
import { gameChannel, userChannel, type GameSnapshot, type GameSummary, type PlayerRef, type TimeControl } from '../../shared/game.js';
import { makePosition } from '../../../../js/rules/core.js';
import { toFEN } from '../../../../js/rules/fen.js';
import { decodeGame } from '../../../../js/rules/record.js';
import {
  abort, act, activeGamesOf, choosePromotion, createGame, draw, forgetPlayer, GameError, getGame,
  readGame, rematch, resign, sweepDeadlines, sync,
} from './service.js';

const ALICE = userCtx('alice'), BOB = userCtx('bob'), CAROL = userCtx('carol');
const ref = (name: string, rating = 1500): PlayerRef => ({ id: 't2_' + name, name, rating, provisional: false });
const SECOND = 1000, MINUTE = 60 * SECOND, DAY = 24 * 60 * MINUTE;

let deps: TestDeps;
let ended: GameSummary[];

beforeEach(() => {
  deps = makeDeps();
  deps.addUser('alice');
  deps.addUser('bob');
  ended = [];
  clearHandlers();
  onGameEnded(async (_deps, game) => { ended.push(game); });
});

// In every test: each game channel's snapshots go up one version at a time, and no game was announced twice
afterEach(() => {
  const byChannel = new Map<string, number[]>();
  for (const { channel, message } of deps.sent) {
    if (message.t !== 'game') continue;
    byChannel.set(channel, [...(byChannel.get(channel) ?? []), message.game.v]);
  }
  for (const versions of byChannel.values()) versions.forEach((v, i) => { if (i) expect(v).toBe(versions[i - 1] + 1); });
  const ids = ended.map(e => e.id);
  if (!ids.length || new Set(ids).size === ids.length) return;
  // Only the test that simulates a lost announcement may see one twice
  expect(expect.getState().currentTestName).toMatch(/announces an end whose request died/);
});

/**
 * A new game between alice (White) and bob. The gap is drawn at random, so tests fix it (or
 * a whole position, White to move) before anyone has moved.
 */
async function newGame(options: { tc?: TimeControl; rated?: boolean; gap?: 'e3' | 'e5'; pieces?: string; pieceGap?: string } = {}): Promise<string> {
  const tc = options.tc ?? '3+2';
  const game = await createGame(deps, { mode: tc[0] === 'd' ? 'corr' : 'live', tc, rated: options.rated ?? true, players: [ref('alice'), ref('bob')], white: 't2_alice', source: 'queue' });
  const code = options.pieces
    ? '1.full-ko.f' + toFEN(makePosition({ pieces: options.pieces, gap: options.pieceGap ?? 'a1' })).replace(/ /g, '_') + '.'
    : `1.full-ko.${options.gap ?? 'e3'}.`;
  await deps.redis.hSet(`g:${game.id}`, { code });
  return game.id;
}

const current = async (id: string) => (await getGame(deps, id))!;
const who = (game: GameSnapshot) => (game.toMove === 'w' ? ALICE : BOB);

/** Plays codes in turn, each by whoever is to move */
async function play(id: string, ...codes: string[]): Promise<GameSnapshot> {
  let game = await current(id);
  for (const code of codes) game = (await act(deps, who(game), id, { ply: game.ply, code })).game;
  return game;
}

/** The error a call fails with (it must fail) */
async function failure(promise: Promise<unknown>): Promise<GameError> {
  try { await promise; } catch (error) { return error as GameError; }
  throw new Error('expected the call to fail');
}

const gameMessages = (id: string) => deps.sent.filter(m => m.channel === gameChannel(id)).map(m => m.message);
const userMessages = (userId: string) => deps.sent.filter(m => m.channel === userChannel(userId)).map(m => m.message);
const stored = async (id: string) => deps.redis.hGetAll(`g:${id}`);

/** Every message on the game channel carries a snapshot exactly one version above the last */
function expectOneSnapshotPerChange(id: string): void {
  const versions = gameMessages(id).map(m => m.game.v);
  versions.forEach((v, i) => { if (i) expect(v).toBe(versions[i - 1] + 1); });
}

// ---------- Starting ----------

describe('createGame', () => {
  it('stores and indexes the game, and tells the channel and both players', async () => {
    const game = await createGame(deps, { mode: 'live', tc: '5+5', rated: true, players: [ref('alice', 1300), ref('bob', 1400)], source: 'lobby' });
    expect(game.id).toMatch(/^[a-z0-9]{10}$/);
    expect(game.v).toBe(1);
    expect(game.code).toMatch(/^1\.full-ko\.e[35]\.$/);
    expect([game.white.id, game.black.id].sort()).toEqual(['t2_alice', 't2_bob']);
    expect(game).toMatchObject({ status: 'active', toMove: 'w', ply: 0, clock: { w: 300_000, b: 300_000 }, running: null, drawOffer: null });
    expect(game.firstMoveBy).toBe(deps.now() + 60 * SECOND);
    expect(await deps.redis.zScore('g:active', game.id)).toBe(game.firstMoveBy);
    expect(await deps.redis.zScore('u:t2_alice:active', game.id)).toBe(deps.now());
    expect(await deps.redis.zScore('u:t2_bob:active', game.id)).toBe(deps.now());
    expect(gameMessages(game.id)).toEqual([{ t: 'game', event: 'start', game: expect.objectContaining({ id: game.id, v: 1 }) }]);
    expect(userMessages('t2_alice')).toEqual([{ t: 'matched', gameId: game.id }]);
    expect(userMessages('t2_bob')).toEqual([{ t: 'matched', gameId: game.id }]);
  });

  it('draws both gaps and both colours over many games', async () => {
    const gaps = new Set<string>(), whites = new Set<string>();
    for (let i = 0; i < 20; i++) {
      const g = await createGame(deps, { mode: 'live', tc: '3+2', rated: false, players: [ref('alice'), ref('bob')], source: 'queue' });
      gaps.add(g.code.split('.')[2]);
      whites.add(g.white.id);
    }
    expect([...gaps].sort()).toEqual(['e3', 'e5']);
    expect([...whites].sort()).toEqual(['t2_alice', 't2_bob']);
  });

  it('correspondence clocks run from the start: N days for the first move', async () => {
    const game = await createGame(deps, { mode: 'corr', tc: 'd3', rated: false, players: [ref('alice'), ref('bob')], white: 't2_bob', source: 'challenge' });
    expect(game.white.id).toBe('t2_bob');
    expect(game).toMatchObject({ running: 'w', clock: { w: 3 * DAY, b: 3 * DAY } });
    expect(game.firstMoveBy).toBeUndefined();
    expect(await deps.redis.zScore('g:active', game.id)).toBe(deps.now() + 3 * DAY);
  });

  it('refuses a spec that makes no sense', async () => {
    const base = { mode: 'live', tc: '3+2', rated: true, players: [ref('alice'), ref('bob')], source: 'queue' } as const;
    for (const bad of [
      { ...base, tc: 'd1' }, { ...base, mode: 'corr' }, { ...base, tc: '1+0' }, { ...base, players: [ref('alice'), ref('alice')] },
      { ...base, players: [ref('alice')] }, { ...base, white: 't2_carol' }, { ...base, source: 'nowhere' }, { ...base, rated: 'yes' },
    ]) {
      expect((await failure(createGame(deps, bad as never))).code).toBe('bad-game');
    }
  });
});

// ---------- Playing ----------

describe('a whole game', () => {
  it('plays to checkmate (by a slide), ends once, and every change sent one snapshot', async () => {
    const id = await newGame({ gap: 'e3' });
    const moves = ['d2d4', 'd7d6', 'd4d5', 'b8d7', '@e7e3'];
    let game = await current(id);
    for (const code of moves) {
      const before = game;
      game = (await act(deps, who(game), id, { ply: game.ply, code })).game;
      expect(game.v).toBe(before.v + 1);
      deps.advance(3 * SECOND);
    }
    expect(game).toMatchObject({ status: 'over', result: '1-0', termination: 'checkmate', ply: 5, running: null });
    const { match } = decodeGame(game.code);
    expect(match!.result).toMatchObject({ winner: 'w', reason: 'checkmate', bySlide: true });
    // Announced exactly once, with what the listeners need
    expect(ended).toHaveLength(1);
    expect(ended[0]).toMatchObject({ id, result: '1-0', termination: 'checkmate', plies: 5, source: 'queue', mode: 'live', tc: '3+2', rated: true });
    expect(ended[0].moveTimes).toEqual([0, 3000, 3000, 3000, 3000]);
    // Indexes: out of the active ones, into the finished ones
    expect(await deps.redis.zScore('g:active', id)).toBeUndefined();
    expect(await deps.redis.zScore('u:t2_alice:active', id)).toBeUndefined();
    expect(await deps.redis.zScore('g:done', id)).toBe(game.endedAt);
    expect(await deps.redis.zCard('g:unfiled')).toBe(0);
    // Messages: start, four actions, the end; versions one apart
    expect(gameMessages(id).map(m => m.event)).toEqual(['start', 'action', 'action', 'action', 'action', 'end']);
    expectOneSnapshotPerChange(id);
    // your-turn went to whoever was to act next, never after the end
    expect(userMessages('t2_bob').filter(m => m.t === 'your-turn')).toHaveLength(2);
    expect(userMessages('t2_alice').filter(m => m.t === 'your-turn')).toHaveLength(2);
    // Nothing more can happen
    expect((await failure(act(deps, BOB, id, { ply: 5, code: 'e8e7' }))).code).toBe('over');
    expect((await failure(resign(deps, BOB, id))).code).toBe('over');
    expect(ended).toHaveLength(1);
  });
});

describe('refusing bad requests', () => {
  it('illegal, out of turn, stale, strangers, logged-out and malformed requests', async () => {
    const id = await newGame({ gap: 'e3' });
    const illegal = await failure(act(deps, ALICE, id, { ply: 0, code: 'e2e4' }));   // e4 is in the gap
    expect(illegal).toBeInstanceOf(GameError);
    expect([illegal.status, illegal.code]).toEqual([400, 'illegal']);
    expect(illegal.game?.ply).toBe(0);
    const turn = await failure(act(deps, BOB, id, { ply: 0, code: 'd7d5' }));
    expect([turn.status, turn.code]).toEqual([409, 'not-your-turn']);
    expect((await failure(act(deps, ALICE, id, { ply: 3, code: 'd2d4' }))).code).toBe('stale');
    expect((await failure(act(deps, CAROL, id, { ply: 0, code: 'd2d4' }))).status).toBe(403);
    expect((await failure(act(deps, {}, id, { ply: 0, code: 'd2d4' }))).status).toBe(401);
    for (const body of [{ ply: 0 }, { ply: 0, code: 42 }, { ply: 0, code: 'e2e4; drop' }, { ply: -1, code: 'd2d4' }, { ply: 0.5, code: 'd2d4' }, { code: 'd2d4' }, null]) {
      expect((await failure(act(deps, ALICE, id, body))).status).toBe(400);
    }
    expect((await failure(act(deps, ALICE, 'G:1', { ply: 0, code: 'd2d4' }))).code).toBe('bad-id');
    expect((await failure(act(deps, ALICE, 'nosuchgame', { ply: 0, code: 'd2d4' }))).status).toBe(404);
    // None of that changed anything
    expect((await current(id)).v).toBe(1);
    expect(gameMessages(id)).toHaveLength(1);
  });

  it('a stale action gets the current game with its 409', async () => {
    const id = await newGame({ gap: 'e3' });
    await play(id, 'd2d4');
    const error = await failure(act(deps, ALICE, id, { ply: 0, code: 'c2c4' }));
    expect([error.status, error.code]).toEqual([409, 'stale']);
    expect(error.game).toMatchObject({ ply: 1, toMove: 'b' });
  });

  it('a repeated request (same ply and code) is answered with the game and changes nothing', async () => {
    const id = await newGame({ gap: 'e3' });
    const first = (await act(deps, ALICE, id, { ply: 0, code: 'd2d4' })).game;
    const again = (await act(deps, ALICE, id, { ply: 0, code: 'd2d4' })).game;
    expect(again.v).toBe(first.v);
    await play(id, 'd7d5');
    // Even after the opponent has replied
    expect((await act(deps, ALICE, id, { ply: 0, code: 'd2d4' })).game.ply).toBe(2);
    // ...but only for the player who made it
    expect((await failure(act(deps, BOB, id, { ply: 0, code: 'd2d4' }))).code).toBe('stale');
    expect(gameMessages(id).map(m => m.event)).toEqual(['start', 'action', 'action']);
  });

  it('two actions at once: one wins, the other is told the game moved on', async () => {
    const id = await newGame({ gap: 'e3' });
    const results = await Promise.allSettled([
      act(deps, ALICE, id, { ply: 0, code: 'd2d4' }),
      act(deps, ALICE, id, { ply: 0, code: 'c2c4' }),
    ]);
    expect(results.map(r => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    const lost = results.find(r => r.status === 'rejected') as PromiseRejectedResult;
    expect(lost.reason.code).toBe('stale');
    const game = await current(id);
    expect(game.ply).toBe(1);
    expect(game.v).toBe(2);
    expect(gameMessages(id)).toHaveLength(2);
  });

  it('a change committed between our read and our write: we are judged again on the new state', async () => {
    const id = await newGame({ gap: 'e3' });
    const read = deps.redis.hGetAll.bind(deps.redis);
    let raced = false;
    deps.redis.hGetAll = async (key: string) => {
      const value = await read(key);
      if (!raced && key === `g:${id}`) { raced = true; await resign(deps, BOB, id); }
      return value;
    };
    // Alice read the game while it was on, but Bob's resignation committed first
    const error = await failure(act(deps, ALICE, id, { ply: 0, code: 'd2d4' }));
    expect(raced).toBe(true);
    expect([error.code, error.game?.termination, error.game?.ply]).toEqual(['over', 'resign', 0]);
    expect(ended).toHaveLength(1);
  });

  it('both players at once: the move and the resignation both land, in some order', async () => {
    const id = await newGame({ gap: 'e3' });
    await play(id, 'd2d4', 'd7d5');
    await Promise.allSettled([act(deps, ALICE, id, { ply: 2, code: 'c2c4' }), resign(deps, BOB, id)]);
    const game = await current(id);
    expect(game).toMatchObject({ status: 'over', termination: 'resign', result: '1-0' });
    expect(ended).toHaveLength(1);
    expectOneSnapshotPerChange(id);
  });
});

// ---------- Clocks ----------

describe('live clocks', () => {
  it('wait for each side\'s first action, then run with the increment', async () => {
    const id = await newGame({ tc: '3+2', gap: 'e3' });
    const t0 = deps.now();
    deps.advance(10 * SECOND);
    let game = await play(id, 'd2d4');
    // Before the clocks start an action costs nothing and Black gets a fresh minute
    expect(game).toMatchObject({ clock: { w: 180_000, b: 180_000 }, running: null, firstMoveBy: t0 + 70 * SECOND });
    deps.advance(20 * SECOND);
    game = await play(id, 'd7d5');
    expect(game).toMatchObject({ clock: { w: 180_000, b: 180_000 }, running: 'w', clockAt: t0 + 30 * SECOND });
    expect(game.firstMoveBy).toBeUndefined();
    expect(await deps.redis.zScore('g:active', id)).toBe(t0 + 30 * SECOND + 180_000);
    deps.advance(5 * SECOND);
    game = await play(id, 'c2c4');
    expect(game.clock).toEqual({ w: 180_000 - 5000 + 2000, b: 180_000 });
    expect(game.running).toBe('b');
    deps.advance(12 * SECOND);
    game = await play(id, 'c7c6');
    expect(game.clock).toEqual({ w: 177_000, b: 180_000 - 12_000 + 2000 });
    expect(await deps.redis.zScore('g:active', id)).toBe(deps.now() + 177_000);
    // The record keeps how long each action took
    expect(JSON.parse((await stored(id)).moveTimes)).toEqual([10_000, 20_000, 5000, 12_000]);
  });

  it('a first move not made in time aborts the game (no result), found by a sync', async () => {
    const id = await newGame({ gap: 'e3' });
    deps.advance(59 * SECOND);
    expect((await sync(deps, BOB, id, { v: 1 })).game.status).toBe('active');
    deps.advance(2 * SECOND);
    const game = (await sync(deps, BOB, id, { v: 1 })).game;
    expect(game).toMatchObject({ status: 'over', result: '*', termination: 'aborted', ply: 0 });
    expect(game.code.endsWith('.x')).toBe(true);
    expect(ended).toHaveLength(1);
    expect(ended[0]).toMatchObject({ result: '*', termination: 'aborted' });
  });

  it('Black\'s first move not made in time also aborts, found by the sweep', async () => {
    const id = await newGame({ gap: 'e3' });
    await play(id, 'd2d4');
    deps.advance(61 * SECOND);
    expect(await sweepDeadlines(deps)).toBe(1);
    expect(await current(id)).toMatchObject({ status: 'over', termination: 'aborted', result: '*', ply: 1 });
    expect(await sweepDeadlines(deps)).toBe(0);
    expect(ended).toHaveLength(1);
  });

  it('flag fall on the action itself: the late action is refused and the game is lost on time', async () => {
    const id = await newGame({ gap: 'e3' });
    await play(id, 'd2d4', 'd7d5');
    deps.advance(3 * MINUTE);   // exactly White's whole clock
    const error = await failure(act(deps, ALICE, id, { ply: 2, code: 'c2c4' }));
    expect([error.status, error.code]).toEqual([409, 'over']);
    expect(error.game).toMatchObject({ status: 'over', result: '0-1', termination: 'timeout', clock: { w: 0, b: 180_000 } });
    expect(error.game!.code.endsWith('.tw')).toBe(true);
    expect(ended).toHaveLength(1);
    expect(gameMessages(id).at(-1).event).toBe('end');
  });

  it('flag fall found by a sync, by getGame, or by the sweep: the same single end', async () => {
    for (const how of ['sync', 'get', 'sweep'] as const) {
      ended = [];
      const id = await newGame({ gap: 'e3' });
      await play(id, 'd2d4', 'd7d5', 'c2c4');
      deps.advance(3 * MINUTE + 1);   // Black's clock (no increment yet) has run out
      if (how === 'sync') await sync(deps, ALICE, id, {});
      else if (how === 'get') await getGame(deps, id);
      else expect(await sweepDeadlines(deps)).toBe(1);
      const game = await current(id);
      expect(game).toMatchObject({ status: 'over', result: '1-0', termination: 'timeout', clock: { b: 0 } });
      // The game ended when the flag fell, not when someone noticed
      expect(game.endedAt).toBe(deps.now() - 1);
      expect(ended.map(e => e.id)).toEqual([id]);
      await sweepDeadlines(deps);
      await sync(deps, BOB, id, {});
      expect(ended).toHaveLength(1);
    }
  });

  it('a timeout is a draw when the side with time left has a lone king', async () => {
    const id = await newGame({ pieces: 'wK*e1 wQ*d1 bK*h8', pieceGap: 'a7' });
    await play(id, 'e1e2', 'h8g8');
    deps.advance(3 * MINUTE + 5 * SECOND);
    expect(await sweepDeadlines(deps)).toBe(1);
    const game = await current(id);
    expect(game).toMatchObject({ status: 'over', result: '1/2-1/2', termination: 'timeout' });
    expect(game.code.endsWith('.td')).toBe(true);
  });

  it('...and a loss whenever mate is possible at all (conservative)', async () => {
    const id = await newGame({ pieces: 'wK*e1 wQ*d1 bK*h8 bN*b8', pieceGap: 'a3' });
    await play(id, 'e1e2', 'h8g8', 'e2e1');
    deps.advance(4 * MINUTE);
    await sweepDeadlines(deps);
    expect(await current(id)).toMatchObject({ result: '1-0', termination: 'timeout' });
  });

  it('a request racing the sweep: the game still ends once', async () => {
    const id = await newGame({ gap: 'e3' });
    await play(id, 'd2d4', 'd7d5');
    deps.advance(5 * MINUTE);
    const results = await Promise.allSettled([sweepDeadlines(deps), resign(deps, ALICE, id), sync(deps, BOB, id, {}), getGame(deps, id)]);
    expect(results[1].status).toBe('rejected');   // the flag fell before the resignation
    expect(await current(id)).toMatchObject({ termination: 'timeout', result: '0-1' });
    expect(ended).toHaveLength(1);
    expect(gameMessages(id).filter(m => m.event === 'end')).toHaveLength(1);
    expectOneSnapshotPerChange(id);
  });
});

describe('correspondence clocks', () => {
  it('a fresh allowance for every move; a late move loses', async () => {
    const id = await newGame({ tc: 'd1', gap: 'e3' });
    deps.advance(20 * 60 * MINUTE);
    let game = await play(id, 'd2d4');
    expect(game).toMatchObject({ running: 'b', clock: { w: DAY, b: DAY }, clockAt: deps.now() });
    deps.advance(23 * 60 * MINUTE);
    game = await play(id, 'd7d5');
    expect(game).toMatchObject({ running: 'w', clock: { w: DAY, b: DAY } });
    deps.advance(DAY);
    expect(await sweepDeadlines(deps)).toBe(1);
    expect(await current(id)).toMatchObject({ result: '0-1', termination: 'timeout' });
  });

  it('an unanswered first move aborts', async () => {
    const id = await newGame({ tc: 'd3', gap: 'e3' });
    await play(id, 'd2d4');
    deps.advance(3 * DAY);
    await sweepDeadlines(deps);
    expect(await current(id)).toMatchObject({ result: '*', termination: 'aborted' });
  });
});

// ---------- Promoting slides (rule 5.5: the pawn's owner chooses) ----------

describe('promoting slides', () => {
  // White's pawn on a6 (block a5) goes to a8 when the a5 block is pushed up into the gap a7.
  // (Black's h7 pawn keeps a knight promotion from being a dead position.)
  const PAWN = 'wK*e1 wP*a6 bK*h4 bP*h7';

  it('the opponent\'s pawn: the slide waits for its owner, on the owner\'s clock', async () => {
    const id = await newGame({ pieces: PAWN, pieceGap: 'a7' });
    let game = await play(id, 'e1e2', 'h4h3', 'e2e1');
    deps.advance(7 * SECOND);
    game = (await act(deps, BOB, id, { ply: 3, code: '@a5a7' })).game;
    expect(game).toMatchObject({
      status: 'promo', ply: 3, toMove: 'b', running: 'w',
      pending: { chooser: 'w', squares: ['a8'], slide: '@a5a7', moverPieces: '' },
    });
    expect(game.clock.b).toBe(180_000 - 7000 + 2000);
    expect(gameMessages(id).at(-1).event).toBe('promo');
    expect(userMessages('t2_alice').at(-1)).toEqual({ t: 'your-turn', gameId: id });
    // Nobody may do anything else meanwhile
    expect((await failure(choosePromotion(deps, BOB, id, { ply: 3, pieces: 'q' }))).code).toBe('not-your-choice');
    expect((await failure(act(deps, ALICE, id, { ply: 3, code: 'e1e2' }))).code).toBe('stale');
    expect((await failure(act(deps, BOB, id, { ply: 3, code: '@a5a7q' }))).code).toBe('stale');
    expect((await failure(choosePromotion(deps, ALICE, id, { ply: 3, pieces: 'qq' }))).code).toBe('bad-pieces');
    expect((await failure(choosePromotion(deps, ALICE, id, { ply: 3, pieces: 'k' }))).status).toBe(400);
    expect((await failure(choosePromotion(deps, ALICE, id, { ply: 2, pieces: 'q' }))).code).toBe('stale');
    // Black's repeat of the slide is answered, not replayed
    expect((await act(deps, BOB, id, { ply: 3, code: '@a5a7' })).game.v).toBe(game.v);
    // White's clock has been running since the slide
    deps.advance(4 * SECOND);
    game = (await choosePromotion(deps, ALICE, id, { ply: 3, pieces: 'n' })).game;
    expect(game).toMatchObject({ status: 'active', ply: 4, toMove: 'w', running: 'w' });
    expect(game.pending).toBeUndefined();
    expect(game.code.endsWith('~EAn')).toBe(true);
    expect(decodeGame(game.code).match!.position.squares[0]).toMatchObject({ t: 'n', c: 'w' });
    // The choice doesn't stop White's clock: White moves next on the same clock
    deps.advance(1000);
    game = await play(id, 'e1e2');
    // 180 s + 2 s for e2e1, then 4 s choosing and 1 s moving, + 2 s for this move
    expect(game.clock.w).toBe(180_000 + 2000 - 4000 - 1000 + 2000);
    // The slide's time is Black's; the choice counts toward White's next move
    expect(JSON.parse((await stored(id)).moveTimes).slice(3)).toEqual([7000, 5000]);
    // White's repeated choice is answered, not replayed
    expect((await choosePromotion(deps, ALICE, id, { ply: 3, pieces: 'n' })).game.ply).toBe(5);
    expectOneSnapshotPerChange(id);
  });

  it('the slider\'s own pawn: chosen with the action, nothing pending', async () => {
    const id = await newGame({ pieces: PAWN, pieceGap: 'a7' });
    expect((await failure(act(deps, ALICE, id, { ply: 0, code: '@a5a7' }))).code).toBe('illegal');
    const game = (await act(deps, ALICE, id, { ply: 0, code: '@a5a7r' })).game;
    expect(game).toMatchObject({ status: 'active', ply: 1, toMove: 'b' });
    expect(game.pending).toBeUndefined();
    expect(decodeGame(game.code).match!.position.squares[0]).toMatchObject({ t: 'r', c: 'w' });
  });

  it('the slider may not choose for the opponent\'s pawn', async () => {
    const id = await newGame({ pieces: PAWN, pieceGap: 'a7' });
    await play(id, 'e1e2');
    const error = await failure(act(deps, BOB, id, { ply: 1, code: '@a5a7q' }));
    expect([error.code, error.message]).toEqual(['illegal', 'Your opponent chooses the piece for their pawn.']);
  });

  it('pawns of both colours: the slider chooses theirs with the slide, the owner the rest', async () => {
    // A set-up position with Black's pawn left on h1: any slide promotes it, and this one
    // also carries White's a6 pawn to a8.
    const id = await newGame({ pieces: 'wK*e3 wP*a6 bK*h4 bP*h1', pieceGap: 'a7' });
    expect((await failure(act(deps, ALICE, id, { ply: 0, code: '@a5a7qn' }))).code).toBe('illegal');
    let game = (await act(deps, ALICE, id, { ply: 0, code: '@a5a7q' })).game;
    expect(game).toMatchObject({ status: 'promo', pending: { chooser: 'b', squares: ['h1'], slide: '@a5a7', moverPieces: 'q' } });
    // Before the clocks start, the chooser has the first-move minute
    expect(game.running).toBeNull();
    expect(game.firstMoveBy).toBe(deps.now() + 60 * SECOND);
    expect((await act(deps, ALICE, id, { ply: 0, code: '@a5a7q' })).game.v).toBe(game.v);
    game = (await choosePromotion(deps, BOB, id, { ply: 0, pieces: 'n' })).game;
    const position = decodeGame(game.code).match!.position;
    expect(position.squares[0]).toMatchObject({ t: 'q', c: 'w' });
    expect(position.squares[63]).toMatchObject({ t: 'n', c: 'b' });
    expect(game).toMatchObject({ status: 'active', ply: 1, toMove: 'b' });
    expect((await choosePromotion(deps, BOB, id, { ply: 0, pieces: 'n' })).game.v).toBe(game.v);
    expect((await failure(choosePromotion(deps, BOB, id, { ply: 0, pieces: 'q' }))).code).toBe('stale');
  });

  it('the owner\'s clock running out while choosing loses the game; the slide never happened', async () => {
    const id = await newGame({ pieces: PAWN, pieceGap: 'a7' });
    await play(id, 'e1e2', 'h4h3', 'e2e1', '@a5a7');
    deps.advance(3 * MINUTE + 2 * SECOND);   // White's whole clock, with the increment of e2e1
    const error = await failure(choosePromotion(deps, ALICE, id, { ply: 3, pieces: 'q' }));
    expect(error.code).toBe('over');
    expect(error.game).toMatchObject({ status: 'over', result: '0-1', termination: 'timeout', ply: 3 });
    expect(error.game!.pending).toBeUndefined();
    expect(ended[0].plies).toBe(3);
    expect(ended[0].moveTimes).toHaveLength(3);
  });

  it('resigning while a choice is pending', async () => {
    const id = await newGame({ pieces: PAWN, pieceGap: 'a7' });
    await play(id, 'e1e2', 'h4h3', 'e2e1', '@a5a7');
    const game = (await resign(deps, ALICE, id)).game;
    expect(game).toMatchObject({ status: 'over', result: '0-1', termination: 'resign', ply: 3 });
    expect(game.pending).toBeUndefined();
  });
});

// ---------- Ending and offers ----------

describe('resigning', () => {
  it('either player, on either turn; a repeat is fine; two resignations end the game once', async () => {
    const id = await newGame({ gap: 'e3' });
    await play(id, 'd2d4');
    const results = await Promise.allSettled([resign(deps, ALICE, id), resign(deps, BOB, id)]);
    expect(results.map(r => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    const game = await current(id);
    expect(game.termination).toBe('resign');
    expect(ended).toHaveLength(1);
    const loser = game.result === '1-0' ? BOB : ALICE, winner = loser === BOB ? ALICE : BOB;
    expect((await resign(deps, loser, id)).game.v).toBe(game.v);
    expect((await failure(resign(deps, winner, id))).code).toBe('over');
    expect((await failure(resign(deps, CAROL, id))).status).toBe(403);
  });
});

describe('aborting', () => {
  it('allowed until each side has moved, with no result', async () => {
    const id = await newGame({ gap: 'e3' });
    await play(id, 'd2d4');
    const game = (await abort(deps, ALICE, id)).game;
    expect(game).toMatchObject({ status: 'over', result: '*', termination: 'aborted' });
    expect((await abort(deps, BOB, id)).game.v).toBe(game.v);
    expect(ended).toHaveLength(1);
    expect(ended[0].result).toBe('*');
  });

  it('too late once both have moved', async () => {
    const id = await newGame({ gap: 'e3' });
    await play(id, 'd2d4', 'd7d5');
    const error = await failure(abort(deps, BOB, id));
    expect([error.status, error.code]).toEqual([409, 'too-late']);
    expect((await failure(abort(deps, CAROL, id))).status).toBe(403);
  });
});

describe('draws', () => {
  it('offer, decline, the once-a-turn limit, an offer standing through one\'s own move, accept', async () => {
    const id = await newGame({ gap: 'e3' });
    let game = (await draw(deps, ALICE, id, { action: 'offer' })).game;
    expect(game.drawOffer).toBe('w');
    expect(gameMessages(id).at(-1)).toMatchObject({ event: 'draw-offer', from: 'w' });
    expect((await draw(deps, ALICE, id, { action: 'offer' })).game.v).toBe(game.v);   // already offered
    expect((await failure(draw(deps, ALICE, id, { action: 'accept' }))).code).toBe('no-offer');  // can't accept one's own
    game = (await draw(deps, BOB, id, { action: 'decline' })).game;
    expect(game.drawOffer).toBeNull();
    expect(gameMessages(id).at(-1)).toMatchObject({ event: 'draw-declined', from: 'b' });
    expect((await draw(deps, BOB, id, { action: 'decline' })).game.v).toBe(game.v);  // nothing to decline
    expect((await failure(draw(deps, ALICE, id, { action: 'offer' }))).code).toBe('too-soon');
    await play(id, 'd2d4');
    // Black acting declines an offer silently; here White offers after Black's reply
    game = await play(id, 'd7d5');
    game = (await draw(deps, ALICE, id, { action: 'offer' })).game;
    expect(game.drawOffer).toBe('w');
    // White's own move doesn't withdraw it
    game = await play(id, 'c2c4');
    expect(game.drawOffer).toBe('w');
    // Black's move would decline it; Black accepts instead
    game = (await draw(deps, BOB, id, { action: 'accept' })).game;
    expect(game).toMatchObject({ status: 'over', result: '1/2-1/2', termination: 'agreed' });
    expect(game.code.endsWith('.a')).toBe(true);
    expect((await draw(deps, BOB, id, { action: 'accept' })).game.v).toBe(game.v);
    expect(ended).toHaveLength(1);
  });

  it('the opponent acting declines an offer; offering against a pending offer agrees', async () => {
    const id = await newGame({ gap: 'e3' });
    await play(id, 'd2d4');
    await draw(deps, ALICE, id, { action: 'offer' });
    const game = await play(id, 'd7d5');
    expect(game.drawOffer).toBeNull();
    await draw(deps, BOB, id, { action: 'offer' });
    expect((await draw(deps, ALICE, id, { action: 'offer' })).game.termination).toBe('agreed');
  });

  it('claims: threefold repetition by the side to move only', async () => {
    const id = await newGame({ gap: 'e3' });
    await play(id, 'b1c3', 'b8c6', 'c3b1', 'c6b8', 'b1c3', 'b8c6', 'c3b1', 'c6b8');
    expect((await failure(draw(deps, BOB, id, { action: 'claim' }))).code).toBe('not-your-turn');
    expect((await failure(draw(deps, ALICE, id, { action: 'claim', kind: 'fifty' }))).code).toBe('cannot-claim');
    const game = (await draw(deps, ALICE, id, { action: 'claim', kind: 'threefold' })).game;
    expect(game).toMatchObject({ status: 'over', result: '1/2-1/2', termination: 'claimed' });
    expect(game.code.endsWith('.ct')).toBe(true);
  });

  it('no claim without a repetition; bad input refused', async () => {
    const id = await newGame({ gap: 'e3' });
    expect((await failure(draw(deps, ALICE, id, { action: 'claim' }))).code).toBe('cannot-claim');
    expect((await failure(draw(deps, ALICE, id, { action: 'surrender' }))).status).toBe(400);
    expect((await failure(draw(deps, ALICE, id, { action: 'claim', kind: 'boredom' }))).status).toBe(400);
  });
});

describe('rematch', () => {
  it('both agree, colours swap, and one new game starts', async () => {
    const id = await newGame({ gap: 'e3', tc: '10+5', rated: false });
    expect((await failure(rematch(deps, ALICE, id, { action: 'offer' }))).code).toBe('not-over');
    await resign(deps, BOB, id);
    let reply = await rematch(deps, ALICE, id, { action: 'offer' });
    expect(reply.game.rematchOffer).toBe('w');
    expect(reply.gameId).toBeUndefined();
    expect(gameMessages(id).at(-1)).toMatchObject({ event: 'rematch-offer', from: 'w' });
    expect((await failure(rematch(deps, ALICE, id, { action: 'accept' }))).code).toBe('no-offer');
    // Two accepts at once still make one game
    const both = await Promise.all([rematch(deps, BOB, id, { action: 'accept' }), rematch(deps, BOB, id, { action: 'accept' })]);
    expect(both[0].gameId).toBeTruthy();
    expect(both[1].gameId).toBe(both[0].gameId);
    const next = (await getGame(deps, both[0].gameId!))!;
    expect(next).toMatchObject({ mode: 'live', tc: '10+5', rated: false, status: 'active', ply: 0, white: { id: 't2_bob', name: 'bob' }, black: { id: 't2_alice', name: 'alice' } });
    expect(next.white.rating).toBe(1200);   // fresh from social's playerRef
    expect((await current(id)).rematch).toBe(next.id);
    expect(gameMessages(id).at(-1)).toMatchObject({ event: 'rematch' });
    expect(gameMessages(next.id)[0]).toMatchObject({ event: 'start' });
    expect(userMessages('t2_alice').at(-1)).toEqual({ t: 'matched', gameId: next.id });
    // Asking again gives the same game
    reply = await rematch(deps, ALICE, id, { action: 'offer' });
    expect(reply.gameId).toBe(next.id);
    expect(await deps.redis.zCard('g:active')).toBe(1);
  });

  it('declining clears the offer; both offering agrees', async () => {
    const id = await newGame({ gap: 'e3' });
    await abort(deps, ALICE, id);
    await rematch(deps, BOB, id, { action: 'offer' });
    const declined = await rematch(deps, ALICE, id, { action: 'decline' });
    expect(declined.game.rematchOffer).toBeNull();
    expect(gameMessages(id).at(-1)).toMatchObject({ event: 'rematch-declined', from: 'w' });
    await rematch(deps, BOB, id, { action: 'offer' });
    const agreed = await rematch(deps, ALICE, id, { action: 'offer' });
    expect(agreed.gameId).toBeTruthy();
    expect((await failure(rematch(deps, CAROL, id, { action: 'offer' }))).status).toBe(403);
  });
});

// ---------- Reading, listing, sweeping, forgetting ----------

describe('reading and listing', () => {
  it('anyone may watch, even logged out; reads change nothing', async () => {
    const id = await newGame({ gap: 'e3' });
    expect((await readGame(deps, {}, id)).game.id).toBe(id);
    expect((await readGame(deps, CAROL, id)).game.v).toBe(1);
    expect((await sync(deps, {}, id, { v: 0 })).game.v).toBe(1);
    expect((await failure(readGame(deps, CAROL, 'nosuchgame'))).status).toBe(404);
    expect((await failure(sync(deps, CAROL, id, { v: 'x' }))).status).toBe(400);
    expect(await getGame(deps, 'bad id')).toBeUndefined();
    expect(gameMessages(id)).toHaveLength(1);
  });

  it('activeGamesOf lists games in progress, latest change first', async () => {
    const a = await newGame({ gap: 'e3' });
    deps.advance(SECOND);
    const b = await newGame({ gap: 'e3' });
    deps.advance(SECOND);
    await play(a, 'd2d4');
    const c = await newGame({ gap: 'e3' });
    await resign(deps, ALICE, c);
    expect((await activeGamesOf(deps, 't2_alice')).map(g => g.id)).toEqual([a, b]);
    expect((await activeGamesOf(deps, 't2_bob')).map(g => g.id)).toEqual([a, b]);
    expect(await activeGamesOf(deps, 't2_carol')).toEqual([]);
    // A game whose first move never came is dropped as it is listed
    deps.advance(2 * MINUTE);
    expect(await activeGamesOf(deps, 't2_alice')).toEqual([]);
  });
});

describe('the sweep', () => {
  it('ends every due game in batches and leaves the others', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 70; i++) ids.push((await createGame(deps, { mode: 'live', tc: '3+2', rated: false, players: [ref('alice'), ref('bob')], source: 'queue' })).id);
    const later = await newGame({ tc: 'd1' });
    deps.advance(61 * SECOND);
    expect(await sweepDeadlines(deps)).toBe(70);
    expect(ended).toHaveLength(70);
    expect((await current(later)).status).toBe('active');
    expect(await deps.redis.zCard('g:active')).toBe(1);
    expect(await sweepDeadlines(deps)).toBe(0);
  });

  it('drops index entries of games that are gone or out of date', async () => {
    const id = await newGame({ tc: 'd1' });
    await deps.redis.zAdd('g:active', { member: 'ghostgame1', score: 1 }, { member: id, score: 2 });
    expect(await sweepDeadlines(deps)).toBe(0);
    expect(await deps.redis.zScore('g:active', 'ghostgame1')).toBeUndefined();
    expect(await deps.redis.zScore('g:active', id)).toBe(deps.now() + DAY);
  });

  it('announces an end whose request died before announcing it, once', async () => {
    const id = await newGame({ gap: 'e3' });
    await resign(deps, ALICE, id);
    expect(ended).toHaveLength(1);
    // As if the request had died between storing the end and announcing it
    await deps.redis.zAdd('g:unfiled', { member: id, score: deps.now() + 5 * MINUTE });
    await sweepDeadlines(deps);
    expect(ended).toHaveLength(1);           // still within the first request's lease
    deps.advance(6 * MINUTE);
    await Promise.all([sweepDeadlines(deps), sweepDeadlines(deps)]);
    expect(ended).toHaveLength(2);
    expect(ended[1]).toMatchObject({ id, termination: 'resign' });
    expect(await deps.redis.zCard('g:unfiled')).toBe(0);
  });
});

describe('forgetting a player', () => {
  it('ends their games in progress and shows them as [deleted] in every game', async () => {
    const done = await newGame({ gap: 'e3' });
    await play(done, 'd2d4', 'd7d5');
    await resign(deps, BOB, done);
    const going = await newGame({ gap: 'e3' });
    await play(going, 'd2d4', 'd7d5');
    const fresh = await newGame({ gap: 'e3' });
    const sentBefore = deps.sent.length;
    await forgetPlayer(deps, 't2_alice', { gameIds: [done] });
    expect(await current(going)).toMatchObject({ status: 'over', termination: 'resign', result: '0-1', white: { id: '', name: '[deleted]' } });
    expect(await current(fresh)).toMatchObject({ status: 'over', termination: 'aborted' });
    const old = await current(done);
    expect(old.white).toEqual({ id: '', name: '[deleted]', rating: 1500, provisional: false });
    expect(old.black.name).toBe('bob');
    expect(await deps.redis.exists('u:t2_alice:active')).toBe(0);
    expect(await activeGamesOf(deps, 't2_bob')).toEqual([]);
    // The ended games were announced on their channels; the quiet renames were not
    expect(deps.sent.slice(sentBefore).filter(m => m.channel === gameChannel(done))).toHaveLength(0);
    expect((await failure(rematch(deps, BOB, done, { action: 'offer' }))).code).toBe('no-rematch');
    expect(JSON.stringify(await deps.redis.dump())).not.toContain('t2_alice:active');
  });
});

describe('errors are ApiErrors', () => {
  it('with plain-English messages', async () => {
    const id = await newGame({ gap: 'e3' });
    const error = await failure(act(deps, BOB, id, { ply: 0, code: 'd7d5' }));
    expect(error).toBeInstanceOf(ApiError);
    expect(error.message).toBe('It isn\'t your turn.');
  });
});
