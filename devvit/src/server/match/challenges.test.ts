import { describe, expect, it } from 'vitest';
import { makeDeps, userCtx } from '../testing/fakes.js';
import { userChannel } from '../../shared/game.js';
import { acceptChallenge, cancelChallenge, challengesOf, createChallenge, declineChallenge } from './challenges.js';
import { cleanupMatchmaking, forgetMatchmaking } from './maintenance.js';
import { K } from './common.js';
import { fakeApi } from './testkit.js';

const DAY = 86_400_000;

function setup(config: Record<string, unknown> = {}) {
  const deps = makeDeps({ config });
  const api = fakeApi();
  for (const name of ['alice', 'bob', 'carol', 'dave', 'erin', 'frank']) deps.addUser(name);
  const ctx = (name: string) => ({ ...userCtx(name), subredditName: 'testsub' });
  const challenge = (from: string, to: string, input: Record<string, unknown> = {}) =>
    createChallenge(deps, ctx(from), { username: to, mode: 'live', tc: '5+5', rated: false, color: 'random', ...input }, api);
  return { deps, api, ctx, challenge };
}

describe('challenges by name', () => {
  it('stores the challenge for both players, notifies the target, and returns a share', async () => {
    const { deps, challenge } = setup();
    const reply = await challenge('alice', 'u/Bob', { mode: 'corr', tc: 'd3', rated: true, color: 'w' });
    expect(reply.challenge).toMatchObject({ from: { name: 'alice' }, to: { id: 't2_bob', name: 'bob' }, mode: 'corr', tc: 'd3', rated: true, color: 'w', incoming: false });
    expect(reply.challenge.expiresAt - reply.challenge.createdAt).toBe(7 * DAY);
    expect(reply.share.data.length).toBeLessThanOrEqual(1024);
    expect(JSON.parse(reply.share.data)).toEqual({ challenge: reply.challenge.id });
    expect(reply.share.text).toContain('u/bob');
    expect(deps.sent).toContainEqual({ channel: userChannel('t2_bob'), message: { t: 'challenge', challengeId: reply.challenge.id, from: 'alice' } });
    const bobs = await challengesOf(deps, 't2_bob');
    expect(bobs.incoming.map(c => c.id)).toEqual([reply.challenge.id]);
    expect(bobs.incoming[0].incoming).toBe(true);
    expect((await challengesOf(deps, 't2_alice')).outgoing.map(c => c.id)).toEqual([reply.challenge.id]);
  });

  it('sends one polite private message that says who, what, where and how to stop them', async () => {
    const { deps, challenge } = setup();
    const reply = await challenge('alice', 'bob');
    expect(reply.messaged).toBe(true);
    expect(deps.messages).toHaveLength(1);
    const [m] = deps.messages;
    expect(m.to).toBe('bob');
    expect(m.subject).toContain('alice');
    expect(m.subject).toContain('Sliding Number Puzzle Chess');
    expect(m.text).toContain('r/testsub');
    expect(m.text).toContain('Block');
    expect(m.text.length).toBeLessThan(1000);
  });

  it('refuses unknown or deleted users, yourself, and a second open challenge between the same two', async () => {
    const { deps, challenge } = setup();
    await expect(challenge('alice', 'nobody_here')).rejects.toMatchObject({ status: 404, code: 'no-user' });
    deps.removeUser('frank');
    await expect(challenge('alice', 'frank')).rejects.toMatchObject({ status: 404 });
    await expect(challenge('alice', 'Alice')).rejects.toMatchObject({ code: 'self' });
    await expect(challenge('alice', 'not a name!')).rejects.toMatchObject({ status: 400 });
    await challenge('alice', 'bob');
    await expect(challenge('alice', 'bob')).rejects.toMatchObject({ code: 'exists' });
    await expect(challenge('bob', 'alice')).rejects.toMatchObject({ code: 'exists' });
  });

  it('accepting creates the game with the colours asked for and answers the challenger', async () => {
    const { deps, api, challenge } = setup();
    const { challenge: ch } = await challenge('alice', 'bob', { color: 'b' });
    await expect(acceptChallenge(deps, userCtx('carol'), { id: ch.id }, api)).rejects.toMatchObject({ status: 403 });
    await expect(acceptChallenge(deps, userCtx('alice'), { id: ch.id }, api)).rejects.toMatchObject({ code: 'own' });
    const { gameId } = await acceptChallenge(deps, userCtx('bob'), { id: ch.id }, api);
    expect(api.games[0].spec).toMatchObject({ mode: 'live', tc: '5+5', source: 'challenge', white: 't2_bob' });
    expect(api.games[0].white.id).toBe('t2_bob');
    expect(deps.sent).toContainEqual({ channel: userChannel('t2_alice'), message: { t: 'challenge-answer', challengeId: ch.id, accepted: true, gameId } });
    expect((await challengesOf(deps, 't2_alice')).outgoing).toHaveLength(0);
    expect((await challengesOf(deps, 't2_bob')).incoming).toHaveLength(0);
    // Accepting twice: the second is told it has gone, and no second game
    await expect(acceptChallenge(deps, userCtx('bob'), { id: ch.id }, api)).rejects.toMatchObject({ code: 'gone' });
    expect(api.games).toHaveLength(1);
    // And they may challenge each other again
    await challenge('bob', 'alice');
  });

  it('random colour leaves the draw to createGame', async () => {
    const { deps, api, challenge } = setup();
    const { challenge: ch } = await challenge('alice', 'bob');
    await acceptChallenge(deps, userCtx('bob'), { id: ch.id }, api);
    expect(api.games[0].spec.white).toBeUndefined();
  });

  it('declining answers the challenger; blocking stops their challenges and messages for good', async () => {
    const { deps, api, challenge } = setup();
    const first = await challenge('alice', 'bob');
    await declineChallenge(deps, userCtx('bob'), { id: first.challenge.id });
    expect(deps.sent).toContainEqual({ channel: userChannel('t2_alice'), message: { t: 'challenge-answer', challengeId: first.challenge.id, accepted: false } });
    // A decline: alice may challenge again, but the app won't message bob for her again
    deps.advance(2 * DAY);
    const second = await challenge('alice', 'bob');
    expect(second.messaged).toBe(false);
    await declineChallenge(deps, userCtx('bob'), { id: second.challenge.id, block: true });
    await expect(challenge('alice', 'bob')).rejects.toMatchObject({ status: 403, code: 'blocked' });
    // Others may still challenge bob
    deps.advance(2 * DAY);
    expect((await challenge('carol', 'bob')).messaged).toBe(true);
    // Only the target may decline
    const third = await challenge('carol', 'dave');
    await expect(declineChallenge(deps, userCtx('alice'), { id: third.challenge.id }, )).rejects.toMatchObject({ status: 403 });
    expect(api.games).toHaveLength(0);
  });

  it('cancelling is the challenger\'s, and cancelling something already gone is fine', async () => {
    const { deps, challenge } = setup();
    const { challenge: ch } = await challenge('alice', 'bob');
    await expect(cancelChallenge(deps, userCtx('bob'), { id: ch.id })).rejects.toMatchObject({ status: 403 });
    await cancelChallenge(deps, userCtx('alice'), { id: ch.id });
    await cancelChallenge(deps, userCtx('alice'), { id: ch.id });
    expect((await challengesOf(deps, 't2_bob')).incoming).toHaveLength(0);
  });

  it('expires after 7 days: accepting fails and the clean-up clears both lists', async () => {
    const { deps, api, challenge } = setup();
    const { challenge: ch } = await challenge('alice', 'bob');
    deps.advance(7 * DAY + 1);
    expect((await challengesOf(deps, 't2_bob')).incoming).toHaveLength(0);
    await expect(acceptChallenge(deps, userCtx('bob'), { id: ch.id }, api)).rejects.toMatchObject({ code: 'gone' });
    await cleanupMatchmaking(deps);
    expect(await deps.redis.get(K.challenge(ch.id))).toBeUndefined();
    expect(await deps.redis.zCard(K.challengesOf('t2_alice'))).toBe(0);
    expect(await deps.redis.zCard(K.challengesOf('t2_bob'))).toBe(0);
    expect(await deps.redis.zCard(K.challengeExpiry)).toBe(0);
    // An expired challenge doesn't block a new one
    await challenge('alice', 'bob');
  });

  it('a target deleted after being challenged: forgetting them clears it from the challenger\'s list', async () => {
    const { deps, api, challenge } = setup();
    await challenge('alice', 'bob');
    await challenge('carol', 'bob');
    deps.removeUser('bob');
    await forgetMatchmaking(deps, 't2_bob');
    expect((await challengesOf(deps, 't2_alice')).outgoing).toHaveLength(0);
    expect((await challengesOf(deps, 't2_carol')).outgoing).toHaveLength(0);
    expect(Object.keys(deps.redis.dump()).filter(key => key.includes('t2_bob') && !key.startsWith('rl:'))).toEqual([]);
    expect(api.games).toHaveLength(0);
  });
});

describe('the private message limits', () => {
  it('a sender gets at most challengeMessagesPerDay messages a day', async () => {
    const { deps, challenge } = setup({ challengeMessagesPerDay: 2 });
    const results = [];
    for (const to of ['bob', 'carol', 'dave']) results.push((await challenge('alice', to)).messaged);
    expect(results).toEqual([true, true, false]);
    expect(deps.messages).toHaveLength(2);
    deps.advance(DAY + 1);
    expect((await challenge('alice', 'erin')).messaged).toBe(true);
  });

  it('a recipient gets at most one message a day from the app, whoever asks', async () => {
    const { deps, challenge } = setup();
    expect((await challenge('alice', 'bob')).messaged).toBe(true);
    expect((await challenge('carol', 'bob')).messaged).toBe(false);
    deps.advance(DAY + 1);
    expect((await challenge('dave', 'bob')).messaged).toBe(true);
    expect(deps.messages.map(m => m.to)).toEqual(['bob', 'bob']);
  });

  it('someone who has never used the app hears from each sender once, ever', async () => {
    const { deps, api, challenge } = setup();
    const first = await challenge('alice', 'bob');
    expect(first.messaged).toBe(true);
    await cancelChallenge(deps, userCtx('alice'), { id: first.challenge.id });
    deps.advance(10 * DAY);
    const second = await challenge('alice', 'bob');
    expect(second.messaged).toBe(false);
    // Once bob has opened the app, alice's challenges may be messaged again (within the daily limits)
    await cancelChallenge(deps, userCtx('alice'), { id: second.challenge.id });
    api.used.add('t2_bob');
    deps.advance(2 * DAY);
    expect((await challenge('alice', 'bob')).messaged).toBe(true);
  });

  it('no message when turned off or when the platform cannot send; the challenge still stands', async () => {
    const off = setup({ challengeMessages: false });
    expect((await off.challenge('alice', 'bob')).messaged).toBe(false);
    expect(off.deps.messages).toHaveLength(0);

    const none = setup();
    none.deps.reddit.sendPrivateMessage = undefined;
    const reply = await none.challenge('alice', 'bob');
    expect(reply.messaged).toBe(false);
    expect((await challengesOf(none.deps, 't2_bob')).incoming).toHaveLength(1);
  });

  it('a failed message fails nothing and uses up no allowance', async () => {
    const { deps, challenge } = setup({ challengeMessagesPerDay: 1 });
    const send = deps.reddit.sendPrivateMessage;
    deps.reddit.sendPrivateMessage = async () => { throw new Error('USER_DOESNT_EXIST'); };
    const reply = await challenge('alice', 'bob');
    expect(reply.messaged).toBe(false);
    expect((await challengesOf(deps, 't2_bob')).incoming).toHaveLength(1);
    deps.reddit.sendPrivateMessage = send;
    expect((await challenge('alice', 'carol')).messaged).toBe(true);
    expect(deps.logs.some(line => String(line[0]).includes('challenge message failed'))).toBe(true);
  });

  it('works without a subreddit name', async () => {
    const { deps, api } = setup();
    await createChallenge(deps, userCtx('alice'), { username: 'bob', mode: 'live', tc: '3+2', rated: false, color: 'random' }, api);
    expect(deps.messages[0].text).toContain('open Sliding Number Puzzle Chess on Reddit');
  });
});
