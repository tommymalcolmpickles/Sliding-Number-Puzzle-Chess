// The open challenge board: seeks anyone can accept later. A live seek needs its maker around
// (they looked at the lobby in the last 30 s); if they've gone, accepting it makes a
// correspondence game instead, when the maker allowed that. Accepting is one transaction on
// the seek, so of two people accepting at once exactly one gets the game.
import { ApiError, need, needUser, type Ctx, type Deps } from '../core/deps.js';
import { commit, newId, rateLimit, retry } from '../core/http.js';
import type { Mode, TimeControl } from '../../shared/game.js';
import {
  DEFAULT_CORR_CONTROL, type AcceptSeekReply, type LobbyReply, type SeekReply, type SeekView,
} from '../../shared/match.js';
import {
  K, blockedBy, broadcastLobby, checkRankedAllowed, controlFor, endLiveSearches, hasBlocked,
  liveGameOf, parseJson, readBool, readId, readMode, removeSeek, seekAway, seekExpiresAt, seekView,
  type MatchApi, type Seek,
} from './common.js';

/** The board shows at most this many */
const LIST_MAX = 50;
/** Read a few more than we show: some may be expired, blocked or the caller's own filtered out */
const LIST_READ = 80;

const live = (seek: Seek, now: number) => seekExpiresAt(seek) > now;

/** GET /api/lobby. Also tells the board the caller is around (their live seek stays acceptable as live). */
export async function listLobby(deps: Deps, ctx: Ctx): Promise<LobbyReply> {
  const now = deps.now();
  if (ctx.userId) await touchSeeks(deps, ctx.userId);
  const newest = await deps.redis.zRange(K.seeks, 0, LIST_READ - 1, { reverse: true });
  if (newest.length === 0) return { seeks: [] };
  const [raw, blocked] = await Promise.all([
    deps.redis.mGet(newest.map(entry => K.seek(entry.member))),
    ctx.userId ? blockedBy(deps, ctx.userId) : Promise.resolve(new Set<string>()),
  ]);
  const seeks: SeekView[] = [];
  for (const text of raw) {
    const seek = parseJson<Seek>(text);
    if (!seek || !live(seek, now) || blocked.has(seek.by)) continue;
    seeks.push(seekView(seek, now, ctx.userId));
    if (seeks.length >= LIST_MAX) break;
  }
  return { seeks };
}

/**
 * Marks the player as around: their open live seek's lastSeen moves to now (and its expiry
 * with it). Called by GET /api/lobby; other areas may call it from any request the player makes.
 */
export async function touchSeeks(deps: Deps, userId: string): Promise<void> {
  const id = await deps.redis.get(K.seekOf(userId, 'live'));
  if (!id) return;
  const seek = parseJson<Seek>(await deps.redis.get(K.seek(id)));
  if (!seek || seek.by !== userId) return;
  const now = deps.now();
  // Refreshing more than every few seconds only makes accept transactions retry
  if (now - seek.lastSeen < 5_000 || !live(seek, now)) return;
  seek.lastSeen = now;
  // xx: if it was accepted or cancelled a moment ago, don't bring it back
  if (await deps.redis.set(K.seek(id), JSON.stringify(seek), { xx: true })) {
    await deps.redis.zAdd(K.seekExpiry, { member: id, score: seekExpiresAt(seek) });
  }
}

/** POST /api/lobby/seek { mode, tc, rated, allowCorr }. A new seek replaces the player's open one in that mode. */
export async function createSeek(deps: Deps, ctx: Ctx, input: Record<string, unknown>, api: MatchApi): Promise<SeekReply> {
  needUser(ctx);
  const userId = ctx.userId;
  const mode = readMode(input.mode);
  const tc = controlFor(mode, input.tc);
  const rated = readBool(input.rated, 'rated');
  // Only a live seek can fall back to correspondence
  const allowCorr = mode === 'live' && readBool(input.allowCorr, 'allowCorr');
  await rateLimit(deps, userId, 'seek', 10, 300);
  if (rated) await checkRankedAllowed(deps, ctx.username);
  const me = await api.playerRef(deps, userId, mode);

  const pointer = K.seekOf(userId, mode);
  const { seek, replaced } = await retry(async () => {
    const tx = await deps.redis.watch(pointer);
    const old = await deps.redis.get(pointer);
    const now = deps.now();
    const seek: Seek = {
      id: newId(deps), by: userId, name: me.name, rating: Math.round(me.rating), provisional: me.provisional,
      mode, tc, rated, allowCorr, createdAt: now, lastSeen: now,
    };
    await tx.multi();
    if (old) {
      await tx.del(K.seek(old));
      await tx.zRem(K.seeks, [old]);
      await tx.zRem(K.seekExpiry, [old]);
    }
    await tx.set(K.seek(seek.id), JSON.stringify(seek));
    await tx.set(pointer, seek.id);
    await tx.zAdd(K.seeks, { member: seek.id, score: now });
    await tx.zAdd(K.seekExpiry, { member: seek.id, score: seekExpiresAt(seek) });
    await commit(tx);
    return { seek, replaced: old ?? undefined };
  });
  if (replaced) await broadcastLobby(deps, 'remove', replaced);
  await broadcastLobby(deps, 'add', seek.id);
  return { seek: seekView(seek, deps.now(), userId) };
}

/** POST /api/lobby/cancel { seekId } */
export async function cancelSeek(deps: Deps, ctx: Ctx, input: Record<string, unknown>): Promise<{ ok: true }> {
  needUser(ctx);
  const id = readId(input.seekId, 'seek');
  await rateLimit(deps, ctx.userId, 'seek', 10, 300);
  const seek = parseJson<Seek>(await deps.redis.get(K.seek(id)));
  if (!seek) return { ok: true };
  need(seek.by === ctx.userId, 403, 'not-yours', 'That is not your challenge.');
  if (await removeSeek(deps, id, s => s.by === ctx.userId)) await broadcastLobby(deps, 'remove', id);
  return { ok: true };
}

/** POST /api/lobby/accept { seekId } -> { gameId, mode, tc } */
export async function acceptSeek(deps: Deps, ctx: Ctx, input: Record<string, unknown>, api: MatchApi): Promise<AcceptSeekReply> {
  needUser(ctx);
  const userId = ctx.userId;
  const id = readId(input.seekId, 'seek');
  await rateLimit(deps, userId, 'seek-accept', 20, 60);

  const first = parseJson<Seek>(await deps.redis.get(K.seek(id)));
  need(first && live(first, deps.now()), 404, 'gone', 'That challenge is no longer open.');
  need(first.by !== userId, 400, 'own', "That's your own challenge.");
  need(!(await hasBlocked(deps, userId, first.by)) && !(await hasBlocked(deps, first.by, userId)),
    403, 'blocked', "You can't accept this challenge.");
  if (first.rated) await checkRankedAllowed(deps, ctx.username);
  // A player can't be in two live games (a seek whose maker is away becomes correspondence, so that's allowed)
  if (first.mode === 'live' && !(first.allowCorr && seekAway(first, deps.now()))) {
    need(!(await liveGameOf(deps, userId, api)), 409, 'in-game', 'Finish your live game first.');
  }

  // Claim the seek. What the game becomes is decided under the lock, from the seek as it is then.
  const { seek, mode, tc } = await retry(async () => {
    const key = K.seek(id), pointer = K.seekOf(first.by, first.mode);
    const tx = await deps.redis.watch(key, pointer);
    const [raw, current] = await deps.redis.mGet([key, pointer]);
    const seek = parseJson<Seek>(raw);
    const now = deps.now();
    if (!seek || !live(seek, now)) { await tx.unwatch(); throw new ApiError(404, 'gone', 'That challenge is no longer open.'); }
    let mode: Mode = seek.mode, tc: TimeControl = seek.tc;
    if (seekAway(seek, now)) {
      if (!seek.allowCorr) {
        await tx.unwatch();
        throw new ApiError(409, 'away', 'That player has stepped away. Try another challenge.');
      }
      mode = 'corr';
      tc = DEFAULT_CORR_CONTROL;
    }
    await tx.multi();
    await tx.del(key);
    await tx.zRem(K.seeks, [id]);
    await tx.zRem(K.seekExpiry, [id]);
    if (current === id) await tx.del(pointer);
    await commit(tx);
    return { seek, mode, tc };
  });

  try {
    const [maker, taker] = await Promise.all([api.playerRef(deps, seek.by, mode), api.playerRef(deps, userId, mode)]);
    const game = await api.createGame(deps, { mode, tc, rated: seek.rated, players: [maker, taker], source: 'lobby' });
    await broadcastLobby(deps, 'remove', id);
    if (mode === 'live') await endLiveSearches(deps, [seek.by, userId]);
    return { gameId: game.id, mode, tc };
  } catch (error) {
    await restoreSeek(deps, seek);
    deps.log('lobby: createGame failed', id, error);
    throw new ApiError(503, 'busy', "Couldn't start the game. Try again.");
  }
}

/** Puts a claimed seek back (the game couldn't start), unless its maker has posted another since */
async function restoreSeek(deps: Deps, seek: Seek): Promise<void> {
  try {
    const pointer = K.seekOf(seek.by, seek.mode);
    if (!(await deps.redis.set(pointer, seek.id, { nx: true }))) return;
    await deps.redis.set(K.seek(seek.id), JSON.stringify(seek));
    await deps.redis.zAdd(K.seeks, { member: seek.id, score: seek.createdAt });
    await deps.redis.zAdd(K.seekExpiry, { member: seek.id, score: seekExpiresAt(seek) });
  } catch (error) { deps.log('lobby: restore failed', seek.id, error); }
}

/** The player's own open seeks */
export async function seeksOf(deps: Deps, userId: string): Promise<SeekView[]> {
  const ids = await deps.redis.mGet([K.seekOf(userId, 'live'), K.seekOf(userId, 'corr')]);
  const present = ids.filter((id): id is string => Boolean(id));
  if (present.length === 0) return [];
  const now = deps.now();
  const raw = await deps.redis.mGet(present.map(K.seek));
  return raw.map(text => parseJson<Seek>(text))
    .filter((seek): seek is Seek => Boolean(seek && live(seek, now)))
    .map(seek => seekView(seek, now, userId));
}

/** Removes expired seeks (bounded per call); returns how many went */
export async function removeExpiredSeeks(deps: Deps, max = 100): Promise<number> {
  const now = deps.now();
  const due = await deps.redis.zRange(K.seekExpiry, 0, now, { by: 'score', limit: { offset: 0, count: max } });
  let removed = 0;
  for (const { member } of due) {
    try {
      // Only if it is still expired under the lock: its maker may have just come back
      if (await removeSeek(deps, member, seek => !live(seek, deps.now()))) {
        removed++;
        await broadcastLobby(deps, 'remove', member);
      } else {
        // Its maker came back (or it's gone): make sure the index doesn't keep pointing here
        const seek = parseJson<Seek>(await deps.redis.get(K.seek(member)));
        if (seek) await deps.redis.zAdd(K.seekExpiry, { member, score: seekExpiresAt(seek) });
      }
    } catch (error) { deps.log('expired seek', member, error); }
  }
  return removed;
}
