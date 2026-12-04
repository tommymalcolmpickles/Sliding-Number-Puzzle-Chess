import { beforeEach, describe, expect, it } from 'vitest';
import { makeDeps, userCtx } from '../testing/fakes.js';
import type { GameSnapshot } from '../../shared/game.js';
import { POST_DATA_MAX_BYTES } from '../../shared/posts.js';
import { dayInfo } from '../daily/day.js';
import { hooks } from '../daily/hooks.js';
import { DAILY_PUZZLES } from '../daily/data/puzzles.js';
import { stepPuzzle } from '../daily/puzzle.js';
import { Match, encodeGame } from '../daily/rules.js';
import { bytes, PROMPT_TEXT } from './common.js';
import { dailyPostData, runDailyCron } from './daily-post.js';
import { HUB_TITLE, menuCreateHub, onInstall } from './hub.js';
import { getPost } from './post.js';
import { cleanTitle, resultLine, shareComment, sharePost, sharePostData, SHARE_POSTS_PER_DAY } from './share.js';

const START = Date.UTC(2027, 0, 1);
const DAY = 86_400_000;
const SUB = { subredditName: 'mydevvitsandbox' };

/** A finished game: a few legal actions from the e3 start, then `who` resigns */
function finished(id: string, plies: number, who: 'w' | 'b' = 'b'): GameSnapshot {
  const m = new Match({ gap: 'e3' });
  for (let i = 0; i < plies; i++) m.play(m.legal[(i * 7) % m.legal.length]);
  m.resign(who);
  return {
    id, v: plies + 2, code: encodeGame(m), mode: 'live', tc: '5+5', rated: true,
    white: { id: 't2_alice', name: 'alice', rating: 1200, provisional: true },
    black: { id: 't2_bob', name: 'bob', rating: 1210, provisional: true },
    status: 'over', toMove: m.toMove, ply: plies, clock: { w: 0, b: 0 }, clockAt: 0, running: null, drawOffer: null,
    result: who === 'b' ? '1-0' : '0-1', termination: 'resign', createdAt: 0, endedAt: 1, now: 1,
  };
}

let games: Record<string, GameSnapshot> = {};
beforeEach(() => {
  games = {};
  hooks.getGame = async (_d, id) => games[id];
  hooks.award = async () => true;
});

describe('the hub post', () => {
  it('is made on install, once, in the subreddit the app runs in', async () => {
    const deps = makeDeps();
    const first = await onInstall(deps, SUB);
    expect(first.created).toBe(true);
    expect(deps.posts).toHaveLength(1);
    expect(deps.posts[0]).toMatchObject({ subredditName: 'mydevvitsandbox', title: HUB_TITLE, entry: 'default', postData: { kind: 'hub' } });
    expect(deps.posts[0].runAs).toBeUndefined();
    expect(await deps.redis.get('hub')).toBe(first.postId);
    expect(await deps.redis.hGet(`post:${first.postId}`, 'kind')).toBe('hub');
    // Its pinned comment for results
    expect(deps.comments[0]).toMatchObject({ id: first.postId, text: PROMPT_TEXT, runAs: 'APP' });
    expect((await onInstall(deps, SUB)).created).toBe(false);
    expect(deps.posts).toHaveLength(1);
  });

  it('is made again from the moderator menu, which goes to it', async () => {
    const deps = makeDeps();
    await onInstall(deps, SUB);
    const res = await menuCreateHub(deps, SUB);
    expect(res.showToast).toBe('Game post created.');
    expect(res.navigateTo).toMatch(/^https:/);
    expect(deps.posts).toHaveLength(2);
    expect(await deps.redis.get('hub')).toBe(deps.posts[1].id);
  });

  it('says so when posts can\'t be made', async () => {
    const deps = makeDeps();
    delete deps.reddit.submitCustomPost;
    expect((await menuCreateHub(deps, SUB)).showToast).toMatch(/could not/);
  });
});

describe('the daily post', () => {
  it('is not made before the first day', async () => {
    const deps = makeDeps({ now: START - 1000, config: { dailyStart: '2027-01-01' } });
    expect(await runDailyCron(deps, SUB)).toEqual({ posted: false, reason: 'not-started', startsOn: '2027-01-01' });
    expect(deps.posts).toHaveLength(0);
  });

  it('is made once a day, however often the cron fires', async () => {
    const deps = makeDeps({ now: START + 5000, config: { dailyStart: '2027-01-01' } });
    const first = await runDailyCron(deps, SUB);
    expect(first).toMatchObject({ posted: true, day: '2027-01-01' });
    expect(await runDailyCron(deps, SUB)).toMatchObject({ posted: false, reason: 'already' });
    expect(deps.posts).toHaveLength(1);
    const p = deps.posts[0];
    expect(p).toMatchObject({ subredditName: 'mydevvitsandbox', entry: 'default', postData: { kind: 'daily', day: '2027-01-01', n: 1 } });
    expect(p.title).toContain('Daily #1');
    // The day remembers its post and pinned comment; /api/daily tells it
    const info = (await dayInfo(deps, '2027-01-01'))!;
    expect(info.postId).toBe(p.id);
    // (the fake records a comment with its parent's id as 'id')
    expect(info.thread).toMatch(/^t1_/);
    expect(deps.comments[0]).toMatchObject({ id: p.id, runAs: 'APP' });
    deps.advance(DAY);
    expect(await runDailyCron(deps, SUB)).toMatchObject({ posted: true, day: '2027-01-02' });
  });

  it('two crons at once make one post', async () => {
    const deps = makeDeps({ now: START + 5000, config: { dailyStart: '2027-01-01' } });
    const results = await Promise.all([runDailyCron(deps, SUB), runDailyCron(deps, SUB)]);
    expect(results.filter(r => r.posted)).toHaveLength(1);
    expect(deps.posts).toHaveLength(1);
  });

  it('lets the next run try again when posting fails, and takes over a stale claim', async () => {
    const deps = makeDeps({ now: START + 5000, config: { dailyStart: '2027-01-01' } });
    const real = deps.reddit.submitCustomPost!;
    deps.reddit.submitCustomPost = async () => { throw new Error('reddit is down'); };
    await expect(runDailyCron(deps, SUB)).rejects.toThrow('reddit is down');
    deps.reddit.submitCustomPost = real;
    expect(await runDailyCron(deps, SUB)).toMatchObject({ posted: true });
    // A claim left by a request that died
    deps.advance(DAY);
    await deps.redis.hSet('daily:2027-01-02', { claim: String(deps.now()) });
    expect(await runDailyCron(deps, SUB)).toMatchObject({ posted: false, reason: 'busy' });
    deps.advance(11 * 60_000);
    expect(await runDailyCron(deps, SUB)).toMatchObject({ posted: true });
  });

  it('holds what the splash needs, never the answer, in under 2 KB, for 400 days', async () => {
    const deps = makeDeps({ now: START + 400 * DAY, config: { dailyStart: '2027-01-01' } });
    let biggest = 0;
    for (let n = 1; n <= 400; n++) {
      const day = new Date(START + (n - 1) * DAY).toISOString().slice(0, 10);
      const data = dailyPostData((await dayInfo(deps, day, false))!);
      biggest = Math.max(biggest, bytes(data));
      const p = DAILY_PUZZLES[(n - 1) % DAILY_PUZZLES.length];
      expect(data).toMatchObject({ fen: p.fen, goal: p.goal, title: p.title });
      expect(JSON.stringify(data)).not.toContain(Object.keys(p.tree.ok)[0]);
    }
    expect(biggest).toBeLessThan(POST_DATA_MAX_BYTES);
  }, 240_000);
});

describe('sharing a game as a post', () => {
  it('makes a post as the player, with a default title and what the inline view needs', async () => {
    const deps = makeDeps();
    games.abcdefghij = finished('abcdefghij', 20);
    const res = await sharePost(deps, userCtx('carol'), { gameId: 'abcdefghij' });
    expect(res.title).toBe('u/alice beat u/bob by resignation in 10 turns');
    const p = deps.posts[0];
    expect(p).toMatchObject({ runAs: 'USER', userGeneratedContent: { text: res.title }, entry: 'default' });
    expect(p.postData).toMatchObject({ kind: 'share', gameId: 'abcdefghij', white: 'alice', black: 'bob', result: '1-0', termination: 'resign', code: games.abcdefghij.code, plies: 20 });
    expect(bytes(p.postData)).toBeLessThanOrEqual(POST_DATA_MAX_BYTES);
    // Asked again: the same post, no new one
    expect(await sharePost(deps, userCtx('carol'), { gameId: 'abcdefghij' })).toMatchObject({ postId: res.postId, already: true });
    expect(deps.posts).toHaveLength(1);
    // GET /api/post from the post: from postData, or from post:<id> without it
    expect((await getPost(deps, { postId: res.postId, postData: p.postData })).post).toMatchObject({ kind: 'share', postId: res.postId });
    expect((await getPost(deps, { postId: res.postId })).post).toMatchObject({ kind: 'share', gameId: 'abcdefghij' });
    expect((await getPost(deps, {})).post).toBeNull();
  });

  it('leaves the game code out when it would pass 2 KB', () => {
    const g = finished('longgame00', 20);
    expect(sharePostData(g as never).code).toBe(g.code);
    const data = sharePostData({ ...g, white: { ...g.white, name: 'x'.repeat(1900) } } as never);
    expect(data.code).toBeUndefined();
    expect(data.fen).toBeTruthy();
  });

  it('validates: a finished game, a real id, a clean title; logged in', async () => {
    const deps = makeDeps();
    games.abcdefghij = finished('abcdefghij', 10);
    games.stillgoing = { ...finished('stillgoing', 10), status: 'active', result: undefined };
    await expect(sharePost(deps, {}, { gameId: 'abcdefghij' })).rejects.toMatchObject({ status: 401 });
    await expect(sharePost(deps, userCtx('dan'), { gameId: '../etc' })).rejects.toMatchObject({ status: 400 });
    await expect(sharePost(deps, userCtx('dan'), { gameId: 'nosuchgame' })).rejects.toMatchObject({ status: 404 });
    await expect(sharePost(deps, userCtx('dan'), { gameId: 'stillgoing' })).rejects.toMatchObject({ status: 409 });
    await expect(sharePost(deps, userCtx('dan'), { gameId: 'abcdefghij', title: 'x'.repeat(301) })).rejects.toMatchObject({ code: 'bad-title' });
    await expect(sharePost(deps, userCtx('dan'), { gameId: 'abcdefghij', title: ' \n\t ' })).rejects.toMatchObject({ code: 'bad-title' });
    await expect(sharePost(deps, userCtx('dan'), { gameId: 'abcdefghij', title: 42 })).rejects.toMatchObject({ code: 'bad-title' });
    const ok = await sharePost(deps, userCtx('dan'), { gameId: 'abcdefghij', title: '  What a\r\ngame\u0007 ' });
    expect(ok.title).toBe('What a game');
    expect(cleanTitle('a b')).toBe('a b');
  });

  it('allows 5 share posts a day per player', async () => {
    const deps = makeDeps();
    for (let i = 0; i < SHARE_POSTS_PER_DAY + 1; i++) games[`game${String(i).padStart(6, '0')}`] = finished(`game${String(i).padStart(6, '0')}`, 6 + i);
    const ids = Object.keys(games);
    for (let i = 0; i < SHARE_POSTS_PER_DAY; i++) await sharePost(deps, userCtx('eve'), { gameId: ids[i] });
    await expect(sharePost(deps, userCtx('eve'), { gameId: ids[SHARE_POSTS_PER_DAY] })).rejects.toMatchObject({ status: 429 });
    deps.advance(DAY + 1000);
    await sharePost(deps, userCtx('eve'), { gameId: ids[SHARE_POSTS_PER_DAY] });
  });

  it('words results plainly', () => {
    const g = finished('abcdefghij', 3);
    expect(resultLine({ ...g, result: '0-1', termination: 'checkmate', ply: 45 })).toBe('u/bob beat u/alice by checkmate in 23 turns');
    expect(resultLine({ ...g, result: '1/2-1/2', termination: 'stalemate', ply: 80 })).toBe('u/alice and u/bob drew by stalemate in 40 turns');
    expect(resultLine({ ...g, result: '1-0', termination: 'timeout', ply: 1 })).toBe('u/alice beat u/bob on time in 1 turn');
  });
});

describe('sharing a result as a comment', () => {
  it('replies to the post\'s pinned comment as the player; with a message, at the top level', async () => {
    const deps = makeDeps();
    const { postId } = await onInstall(deps, SUB);
    const thread = await deps.redis.hGet(`post:${postId}`, 'thread');
    expect(thread).toMatch(/^t1_/);
    games.abcdefghij = finished('abcdefghij', 10);
    const c = await shareComment(deps, { ...userCtx('fay'), postId }, { gameId: 'abcdefghij' });
    expect(deps.comments[1]).toMatchObject({ id: thread, runAs: 'USER' });
    expect(c.text).toMatch(/^u\/alice beat u\/bob by resignation in 5 turns\. \[See the game\]\(https:/);
    await shareComment(deps, { ...userCtx('fay'), postId }, { gameId: 'abcdefghij', message: '  Close one!  ' });
    expect(deps.comments[2]).toMatchObject({ id: postId, runAs: 'USER' });
    expect(deps.comments[2].text).toMatch(/\n\nClose one!$/);
  });

  it('only on this app\'s posts, only for finished things, never logged out', async () => {
    const deps = makeDeps();
    const { postId } = await onInstall(deps, SUB);
    games.abcdefghij = finished('abcdefghij', 10);
    await expect(shareComment(deps, {}, { gameId: 'abcdefghij', postId })).rejects.toMatchObject({ status: 401 });
    await expect(shareComment(deps, userCtx('gil'), { gameId: 'abcdefghij', postId: 't3_someoneelse' })).rejects.toMatchObject({ status: 404 });
    await expect(shareComment(deps, userCtx('gil'), { gameId: 'abcdefghij' })).rejects.toMatchObject({ status: 400 });
    await expect(shareComment(deps, userCtx('gil'), { gameId: 'abcdefghij', postId, message: 'x'.repeat(501) })).rejects.toMatchObject({ code: 'bad-message' });
    await expect(shareComment(deps, userCtx('gil'), { daily: 'puzzle', day: '2027-01-01', postId })).rejects.toMatchObject({ status: 404 });
  });

  it('shares a daily puzzle result without spoilers', async () => {
    const deps = makeDeps({ now: START + 3600_000, config: { dailyStart: '2027-01-01' } });
    await runDailyCron(deps, SUB);
    const postId = deps.posts[0].id, ctx = { ...userCtx('hal'), postId };
    const p = DAILY_PUZZLES[0];
    await expect(shareComment(deps, ctx, { daily: 'puzzle', day: '2027-01-01' })).rejects.toMatchObject({ code: 'not-done' });
    deps.advance(65_000);
    await stepPuzzle(deps, ctx, { day: '2027-01-01', step: 0, action: Object.keys(p.tree.ok)[0] });
    const c = await shareComment(deps, ctx, { daily: 'puzzle', day: '2027-01-01' });
    expect(c.text).toBe('Daily puzzle #1: solved with 0 mistakes, in 0:00.');
    expect(c.text).not.toContain(Object.keys(p.tree.ok)[0]);
    expect(deps.comments.at(-1)).toMatchObject({ id: await deps.redis.hGet(`post:${postId}`, 'thread'), runAs: 'USER' });
  });
});

describe('GET /api/post', () => {
  it('tells a daily post and the hub from their records', async () => {
    const deps = makeDeps({ now: START + 5000, config: { dailyStart: '2027-01-01' } });
    await runDailyCron(deps, SUB);
    const daily = deps.posts[0];
    expect((await getPost(deps, { postId: daily.id })).post).toMatchObject({ kind: 'daily', n: 1, postId: daily.id });
    const { postId } = await onInstall(deps, SUB);
    expect((await getPost(deps, { postId })).post).toEqual({ kind: 'hub', postId });
    expect((await getPost(deps, { postId: 't3_unknown' })).post).toBeNull();
  });
});
