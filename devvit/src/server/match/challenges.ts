// Challenges by name. A challenge always exists in the app (on the target's splash and hub)
// and as a share link the challenger can send themselves. If the operator allows it, the app
// account also sends the target ONE private message, under strict limits: Reddit's rules
// forbid unsolicited or repeated messages, so a message is a favour we ration, never a channel.
import { ApiError, need, needUser, type Ctx, type Deps } from '../core/deps.js';
import { commit, newId, rateLimit, retry } from '../core/http.js';
import { userChannel, type UserMessage } from '../../shared/game.js';
import {
  CHALLENGE_DAYS, describeControl,
  type AcceptChallengeReply, type ChallengeList, type ChallengeReply, type ChallengeView, type ColorChoice,
} from '../../shared/match.js';
import {
  K, checkRankedAllowed, controlFor, endLiveSearches, hasBlocked, parseJson, readBool, readId, readMode, sendTo,
  type MatchApi,
} from './common.js';

export const GAME_NAME = 'Sliding Number Puzzle Chess';

/** Open challenges a player may have sent at once */
const MAX_OUTGOING = 20;
/** Open challenges a player may be sent at once (beyond this, new ones are refused) */
const MAX_INCOMING = 100;
/** challengesOf reads at most this many, newest first */
const LIST_READ = 100;
const LIST_MAX = 50;
const DAY_MS = 86_400_000;

interface Challenge {
  id: string;
  from: { id: string; name: string };
  to: { id: string; name: string };
  mode: ChallengeView['mode'];
  tc: ChallengeView['tc'];
  rated: boolean;
  color: ColorChoice;
  createdAt: number;
  expiresAt: number;
}

const view = (ch: Challenge, viewer: string): ChallengeView => ({ ...ch, incoming: ch.to.id === viewer });

/** Reddit usernames: 3-20 of letters, digits, _ and -; "u/" or "/u/" in front is fine */
function readUsername(value: unknown): string {
  const name = typeof value === 'string' ? value.trim().replace(/^\/?u\//i, '') : '';
  need(/^[A-Za-z0-9_-]{3,20}$/.test(name), 400, 'bad-name', "That isn't a Reddit username.");
  return name;
}

function readColor(value: unknown): ColorChoice {
  if (value === undefined) return 'random';
  need(value === 'w' || value === 'b' || value === 'random', 400, 'bad-color', 'Pick white, black or random.');
  return value;
}

/** What a challenge is, in words: "5 min + 5 s, rated" */
const describe = (ch: Pick<Challenge, 'tc' | 'rated'>) => `${describeControl(ch.tc)}, ${ch.rated ? 'rated' : 'unrated'}`;

/** POST /api/challenge { username, mode, tc, rated, color } */
export async function createChallenge(deps: Deps, ctx: Ctx, input: Record<string, unknown>, api: MatchApi): Promise<ChallengeReply> {
  needUser(ctx);
  const me = { id: ctx.userId, name: ctx.username };
  const username = readUsername(input.username);
  const mode = readMode(input.mode);
  const tc = controlFor(mode, input.tc);
  const rated = readBool(input.rated, 'rated');
  const color = readColor(input.color);
  await rateLimit(deps, me.id, 'challenge', 10, 600);

  const target = await api.findUserByName(deps, username);
  need(target, 404, 'no-user', `There's no Reddit user called u/${username}.`);
  need(target.id !== me.id, 400, 'self', "You can't challenge yourself.");
  need(!(await hasBlocked(deps, target.id, me.id)), 403, 'blocked', `u/${target.name} isn't taking challenges from you.`);
  if (rated) await checkRankedAllowed(deps, me.name);

  const [mine, theirs] = await Promise.all([listOf(deps, me.id), deps.redis.zCard(K.challengesOf(target.id))]);
  need(mine.filter(ch => ch.from.id === me.id).length < MAX_OUTGOING, 429, 'too-many',
    'You have too many open challenges. Cancel some first.');
  need(theirs < MAX_INCOMING, 429, 'too-many', `u/${target.name} has too many open challenges right now.`);

  const pair = K.challengePair(me.id, target.id);
  const challenge = await retry(async () => {
    const tx = await deps.redis.watch(pair);
    const existing = await deps.redis.get(pair);
    if (existing) {
      const open = parseJson<Challenge>(await deps.redis.get(K.challenge(existing)));
      if (open && open.expiresAt > deps.now()) {
        await tx.unwatch();
        throw new ApiError(409, 'exists', `You already have an open challenge with u/${target.name}.`);
      }
    }
    const now = deps.now();
    const ch: Challenge = {
      id: newId(deps), from: me, to: { id: target.id, name: target.name },
      mode, tc, rated, color, createdAt: now, expiresAt: now + CHALLENGE_DAYS * DAY_MS,
    };
    await tx.multi();
    // No TTL on the record: the clean-up needs it to find both players' index entries
    await tx.set(K.challenge(ch.id), JSON.stringify(ch));
    await tx.zAdd(K.challengesOf(me.id), { member: ch.id, score: now });
    await tx.zAdd(K.challengesOf(target.id), { member: ch.id, score: now });
    await tx.zAdd(K.challengeExpiry, { member: ch.id, score: ch.expiresAt });
    await tx.set(pair, ch.id, { expiration: new Date(ch.expiresAt + DAY_MS) });
    await commit(tx);
    return ch;
  });

  const notice: UserMessage = { t: 'challenge', challengeId: challenge.id, from: me.name };
  await sendTo(deps, userChannel(target.id), notice);
  const messaged = await maybeMessage(deps, ctx, challenge, api);
  return {
    challenge: view(challenge, me.id),
    share: {
      text: `u/${me.name} challenged u/${target.name} to ${GAME_NAME} (${describe(challenge)}). Open the game to accept.`,
      data: JSON.stringify({ challenge: challenge.id }),
    },
    messaged,
  };
}

/**
 * The one private message, if every limit allows it. Never throws: a challenge stands without it.
 *  - the operator turned messages on, and the platform client can send them
 *  - the target hasn't blocked or declined this sender (declining stops their messages for good)
 *  - someone who has never used the app hears from each sender at most once, ever
 *  - nobody gets more than one message from the app a day, from all senders together
 *  - a sender has at most config.challengeMessagesPerDay messages sent for them a day
 */
async function maybeMessage(deps: Deps, ctx: Ctx, ch: Challenge, api: MatchApi): Promise<boolean> {
  if (!deps.config.challengeMessages || !deps.reddit.sendPrivateMessage) return false;
  const from = ch.from, to = ch.to;
  const relations = K.relations(to.id), senderKey = K.messagesBy(from.id), dayKey = K.messagedTo(to.id);
  let claimed = false;
  try {
    const stance = await deps.redis.hGet(relations, from.id);
    if (stance === 'blocked' || stance === 'declined') return false;
    if (stance === 'messaged' && !(await api.hasUsedApp(deps, to.id))) return false;

    const count = await deps.redis.incrBy(senderKey, 1);
    if (count === 1) await deps.redis.expire(senderKey, DAY_MS / 1000);
    if (count > deps.config.challengeMessagesPerDay) return false;

    // nx: only the first message to this person in a day goes out, whoever asked for it
    if (!(await deps.redis.set(dayKey, from.id, { nx: true, expiration: new Date(deps.now() + DAY_MS) }))) {
      await deps.redis.incrBy(senderKey, -1);
      return false;
    }
    claimed = true;

    const where = ctx.subredditName
      ? `open the game in r/${ctx.subredditName}: https://www.reddit.com/r/${ctx.subredditName}/`
      : `open ${GAME_NAME} on Reddit`;
    await deps.reddit.sendPrivateMessage({
      to: to.name,
      subject: `u/${from.name} challenged you to ${GAME_NAME}`,
      text: [
        `Hi u/${to.name},`,
        `u/${from.name} has challenged you to a game of ${GAME_NAME} (${describe(ch)}).`,
        `To accept or decline, ${where} . The challenge stays open for ${CHALLENGE_DAYS} days.`,
        `Don't want messages like this? Decline the challenge and choose "Block": u/${from.name} won't be able to challenge you again.`,
        `The game's app account sent this once because u/${from.name} asked it to. Please don't reply: nobody reads replies.`,
      ].join('\n\n'),
    });
    await deps.redis.hSetNX(relations, from.id, 'messaged');
    return true;
  } catch (error) {
    deps.log('challenge message failed', ch.id, error);
    // A message that never went out uses up neither the sender's allowance nor the recipient's day
    if (claimed) {
      try {
        await deps.redis.incrBy(senderKey, -1);
        if (await deps.redis.get(dayKey) === from.id) await deps.redis.del(dayKey);
      } catch { /* the limits stay a little tighter for a day: harmless */ }
    }
    return false;
  }
}

/**
 * Takes a challenge off the books if `check` (run under the lock) allows; returns it. Removes
 * both players' index entries, the expiry entry and the pair key.
 */
async function removeChallenge(deps: Deps, id: string, check: (ch: Challenge, now: number) => void): Promise<Challenge> {
  return retry(async () => {
    const key = K.challenge(id);
    const peek = parseJson<Challenge>(await deps.redis.get(key));
    need(peek, 404, 'gone', 'That challenge is no longer open.');
    const pair = K.challengePair(peek.from.id, peek.to.id);
    const tx = await deps.redis.watch(key, pair);
    const [raw, current] = await deps.redis.mGet([key, pair]);
    const ch = parseJson<Challenge>(raw);
    try {
      need(ch, 404, 'gone', 'That challenge is no longer open.');
      check(ch, deps.now());
    } catch (error) { await tx.unwatch(); throw error; }
    await tx.multi();
    await tx.del(key);
    await tx.zRem(K.challengesOf(ch.from.id), [id]);
    await tx.zRem(K.challengesOf(ch.to.id), [id]);
    await tx.zRem(K.challengeExpiry, [id]);
    if (current === id) await tx.del(pair);
    await commit(tx);
    return ch;
  });
}

const notExpired = (ch: Challenge, now: number) => need(ch.expiresAt > now, 404, 'gone', 'That challenge has expired.');

/** POST /api/challenge/accept { id } -> { gameId } */
export async function acceptChallenge(deps: Deps, ctx: Ctx, input: Record<string, unknown>, api: MatchApi): Promise<AcceptChallengeReply> {
  needUser(ctx);
  const userId = ctx.userId;
  const id = readId(input.id, 'challenge');
  await rateLimit(deps, userId, 'challenge-answer', 30, 60);
  const peek = parseJson<Challenge>(await deps.redis.get(K.challenge(id)));
  need(peek && peek.expiresAt > deps.now(), 404, 'gone', 'That challenge is no longer open.');
  need(peek.from.id !== userId, 400, 'own', "You can't accept your own challenge.");
  need(peek.to.id === userId, 403, 'not-yours', 'That challenge is for someone else.');
  if (peek.rated) await checkRankedAllowed(deps, ctx.username);

  const ch = await removeChallenge(deps, id, (c, now) => {
    need(c.to.id === userId, 403, 'not-yours', 'That challenge is for someone else.');
    notExpired(c, now);
  });

  let gameId: string;
  try {
    const [challenger, accepter] = await Promise.all([api.playerRef(deps, ch.from.id, ch.mode), api.playerRef(deps, userId, ch.mode)]);
    const white = ch.color === 'w' ? ch.from.id : ch.color === 'b' ? userId : undefined;
    const game = await api.createGame(deps, {
      mode: ch.mode, tc: ch.tc, rated: ch.rated, players: [challenger, accepter], source: 'challenge',
      ...(white ? { white } : {}),
    });
    gameId = game.id;
  } catch (error) {
    await restoreChallenge(deps, ch);
    deps.log('challenge: createGame failed', id, error);
    throw new ApiError(503, 'busy', "Couldn't start the game. Try again.");
  }
  const answer: UserMessage = { t: 'challenge-answer', challengeId: id, accepted: true, gameId };
  await sendTo(deps, userChannel(ch.from.id), answer);
  if (ch.mode === 'live') await endLiveSearches(deps, [ch.from.id, userId]);
  return { gameId };
}

/** POST /api/challenge/decline { id, block? }. Blocking stops every future challenge (and message) from them. */
export async function declineChallenge(deps: Deps, ctx: Ctx, input: Record<string, unknown>): Promise<{ ok: true }> {
  needUser(ctx);
  const userId = ctx.userId;
  const id = readId(input.id, 'challenge');
  const block = readBool(input.block, 'block');
  await rateLimit(deps, userId, 'challenge-answer', 30, 60);
  const ch = await removeChallenge(deps, id, c => need(c.to.id === userId, 403, 'not-yours', 'That challenge is for someone else.'));
  // A decline also means "no more messages from this sender"; a block means no challenges at all
  await deps.redis.hSet(K.relations(userId), { [ch.from.id]: block ? 'blocked' : 'declined' });
  const answer: UserMessage = { t: 'challenge-answer', challengeId: id, accepted: false };
  await sendTo(deps, userChannel(ch.from.id), answer);
  return { ok: true };
}

/** POST /api/challenge/cancel { id }: the challenger takes it back */
export async function cancelChallenge(deps: Deps, ctx: Ctx, input: Record<string, unknown>): Promise<{ ok: true }> {
  needUser(ctx);
  const userId = ctx.userId;
  const id = readId(input.id, 'challenge');
  await rateLimit(deps, userId, 'challenge-answer', 30, 60);
  try {
    await removeChallenge(deps, id, c => need(c.from.id === userId, 403, 'not-yours', 'That is not your challenge.'));
  } catch (error) {
    // Already gone (accepted, declined, expired): cancelling it is done
    if (error instanceof ApiError && error.code === 'gone') return { ok: true };
    throw error;
  }
  return { ok: true };
}

async function restoreChallenge(deps: Deps, ch: Challenge): Promise<void> {
  try {
    const pair = K.challengePair(ch.from.id, ch.to.id);
    if (!(await deps.redis.set(pair, ch.id, { nx: true, expiration: new Date(ch.expiresAt + DAY_MS) }))) return;
    await deps.redis.set(K.challenge(ch.id), JSON.stringify(ch));
    await deps.redis.zAdd(K.challengesOf(ch.from.id), { member: ch.id, score: ch.createdAt });
    await deps.redis.zAdd(K.challengesOf(ch.to.id), { member: ch.id, score: ch.createdAt });
    await deps.redis.zAdd(K.challengeExpiry, { member: ch.id, score: ch.expiresAt });
  } catch (error) { deps.log('challenge: restore failed', ch.id, error); }
}

/** A player's open challenges, newest first (records only; expired ones left out) */
async function listOf(deps: Deps, userId: string): Promise<Challenge[]> {
  const ids = await deps.redis.zRange(K.challengesOf(userId), 0, LIST_READ - 1, { reverse: true });
  if (ids.length === 0) return [];
  const raw = await deps.redis.mGet(ids.map(entry => K.challenge(entry.member)));
  const now = deps.now();
  return raw.map(text => parseJson<Challenge>(text)).filter((ch): ch is Challenge => Boolean(ch && ch.expiresAt > now));
}

/** For /api/me: { incoming, outgoing }, newest first */
export async function challengesOf(deps: Deps, userId: string): Promise<ChallengeList> {
  const all = await listOf(deps, userId);
  return {
    incoming: all.filter(ch => ch.to.id === userId).slice(0, LIST_MAX).map(ch => view(ch, userId)),
    outgoing: all.filter(ch => ch.from.id === userId).slice(0, LIST_MAX).map(ch => view(ch, userId)),
  };
}

/** Removes expired challenges (bounded per call); returns how many went */
export async function removeExpiredChallenges(deps: Deps, max = 100): Promise<number> {
  const due = await deps.redis.zRange(K.challengeExpiry, 0, deps.now(), { by: 'score', limit: { offset: 0, count: max } });
  let removed = 0;
  for (const { member } of due) {
    try {
      await removeChallenge(deps, member, (ch, now) => need(ch.expiresAt <= now, 409, 'not-due', 'Not expired yet.'));
      removed++;
    } catch (error) {
      if (error instanceof ApiError && error.code === 'gone') await deps.redis.zRem(K.challengeExpiry, [member]);
      else if (!(error instanceof ApiError)) deps.log('expired challenge', member, error);
    }
  }
  return removed;
}

/** Everything about a player's challenges, for forgetting them: their records and the other side's index entries */
export async function forgetChallenges(deps: Deps, userId: string): Promise<void> {
  for (let round = 0; round < 10; round++) {
    const ids = await deps.redis.zRange(K.challengesOf(userId), 0, LIST_READ - 1);
    if (ids.length === 0) break;
    for (const { member } of ids) {
      try { await removeChallenge(deps, member, () => {}); } catch (error) {
        if (!(error instanceof ApiError)) deps.log('forget challenge', member, error);
      }
      await deps.redis.zRem(K.challengesOf(userId), [member]);
    }
  }
}
