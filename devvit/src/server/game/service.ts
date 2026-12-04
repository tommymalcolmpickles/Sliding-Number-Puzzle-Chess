// The referee: every online game is played here, server-authoritative. A player sends what
// they decided ({ ply, code }); the server rebuilds the game from its stored code, checks the
// caller, the turn and the action against the rules, runs the clocks from its own time,
// stores the result under optimistic locking and tells both players (and anyone watching).
//
// Every change to a game goes through mutate(): watch g:<id>, read, apply any timeout that is
// due, apply the request, multi/exec. Two requests that race (both players at once, a move and
// the minute sweep, two resigns) can't both commit: the loser re-reads and is judged again on
// the new state, so a game ends exactly once and its end is announced exactly once.
import { ApiError, need, needUser, type Ctx, type Deps, type TxLike } from '../core/deps.js';
import { commit, Conflict, newId, rateLimit, retry } from '../core/http.js';
import { emitGameEnded } from '../core/events.js';
import { ratingChangeOf } from '../social/ratings.js';
import { playerRef } from '../social/users.js';
import {
  clocking, FIRST_MOVE_SECONDS, gameChannel, userChannel,
  type GameEvent, type GameMessage, type GameReply, type GameSnapshot, type GameSpec, type GameSummary,
  type Mode, type PlayerRef, type Side, type Termination, type UserMessage,
} from '../../shared/game.js';
import {
  canMate, completePromotion, decodeGame, encodeGame, moverCode, newMatch, opponent, parseCode,
  positionBefore, readAction, resultToken, slidePromotions, type MatchLike,
} from './rules.js';
import {
  actionsMade, checkSpec, deadlineOf, fromHash, isDue, K, playerId, sideOf, toHash, toSnapshot,
  type GameRecord,
} from './store.js';

const FIRST_MOVE_MS = FIRST_MOVE_SECONDS * 1000;
/** How long the request that ended a game has to announce it before the sweep does it instead */
const FILE_LEASE_MS = 5 * 60_000;
/** The minute sweep: games per batch, batches per run, and time it may spend (it runs inside a 30 s request) */
const SWEEP_BATCH = 50;
const SWEEP_MAX_BATCHES = 20;
const SWEEP_BUDGET_MS = 20_000;
/** At most this many games in progress listed for a player */
const ACTIVE_LIST_MAX = 50;

/** Per-user request limits: [max, seconds] */
const LIMITS = { act: [120, 60], read: [240, 60], misc: [30, 60] } as const;

/** An ApiError that carries the game as it now stands, so the client can resync from the error itself */
export class GameError extends ApiError {
  constructor(status: number, code: string, message: string, public game?: GameSnapshot) { super(status, code, message); }
}

const stale = () => new ApiError(409, 'stale', 'The game has moved on. Here is the latest position.');
const over = () => new ApiError(409, 'over', 'The game is over.');
const notYourTurn = () => new ApiError(409, 'not-your-turn', 'It isn\'t your turn.');

// ---------- Mapping the rules' endings to the contract's ----------

const TERMINATIONS: Record<string, Termination> = {
  'checkmate': 'checkmate',
  'stalemate': 'stalemate',
  'insufficient material': 'insufficient',
  'fivefold repetition': 'repetition',
  '75-move rule': 'moves',
  'threefold repetition (claimed)': 'claimed',
  '50-move rule (claimed)': 'claimed',
  'agreed draw': 'agreed',
  'resignation': 'resign',
  'timeout': 'timeout',
  'timeout vs insufficient material': 'timeout',
  'aborted': 'aborted',
};

const CLAIMS: Record<string, string> = { threefold: 'threefold repetition', fifty: '50-move rule' };

// ---------- One change to one game ----------

/** A game being changed inside one transaction attempt */
class Work {
  private decoded?: MatchLike;
  event?: GameEvent;
  from?: Side;
  /** A user id to send 'your-turn' to after the commit */
  notify?: string;
  changed = false;
  ended = false;
  /** Change the record without telling anyone (forgetting a player in old games) */
  quiet = false;
  /** A new game to store in the same transaction (an agreed rematch) */
  extra?: GameRecord;

  constructor(public g: GameRecord, readonly now: number) {}

  /** The game as the rules see it, rebuilt from its code on first use (reads never need it) */
  get match(): MatchLike {
    if (!this.decoded) {
      const { match, error } = decodeGame(this.g.code);
      if (!match || error) throw new ApiError(500, 'server', 'This game\'s record is damaged.');
      this.decoded = match;
    }
    return this.decoded;
  }

  mark(event: GameEvent, from?: Side): void { this.changed = true; this.event = event; this.from = from; }

  save() {
    return { g: structuredClone(this.g), event: this.event, from: this.from, notify: this.notify, changed: this.changed, ended: this.ended, quiet: this.quiet, extra: this.extra };
  }

  /** Undo whatever a failed request did (its changes to the match too: it is rebuilt from the code) */
  restore(saved: ReturnType<Work['save']>): void {
    Object.assign(this, saved);
    this.decoded = undefined;
  }
}

/** After an action: the stored code, ply and side to move follow the match */
function syncFromMatch(g: GameRecord, match: MatchLike): void {
  g.code = encodeGame(match);
  g.ply = match.actions.length;
  g.toMove = match.toMove;
}

/** The running clock as of `at` (it stops there) */
function stopClock(g: GameRecord, at: number): void {
  if (!g.running) return;
  g.clock[g.running] = Math.max(0, g.clock[g.running] - (at - g.clockAt));
  g.clockAt = at;
}

/**
 * The mover has acted at `at` (a whole action, or a promoting slide that now waits for the
 * owner): settle their clock and start the opponent's. The opponent always acts next: they
 * either move or, while a promotion is pending, choose the piece and then move, all on one
 * running clock.
 */
function passTurn(w: Work, mover: Side, at: number): void {
  const g = w.g, next = opponent(mover), c = clocking(g.tc);
  if (c.mode === 'live') {
    // Before the clocks start, an action costs nothing and earns no increment
    if (g.running === mover) g.clock[mover] = g.clock[mover] - (at - g.clockAt) + c.incrementMs;
    if (actionsMade(g) < 2) { g.running = null; g.firstMoveBy = at + FIRST_MOVE_MS; } else { g.running = next; g.firstMoveBy = undefined; }
  } else {
    // Correspondence: a fresh allowance for every move
    g.clock[mover] = c.perMoveMs;
    g.clock[next] = c.perMoveMs;
    g.running = next;
  }
  g.clockAt = at;
  g.turnAt = at;
  w.notify = playerId(g, next) || undefined;
}

/** The game is over: freeze it. The match already holds its result. */
function end(w: Work, termination: Termination, at: number): void {
  const g = w.g, match = w.match;
  stopClock(g, at);
  g.status = 'over';
  g.pending = undefined;          // a slide still waiting for its piece never happened
  g.running = null;
  g.firstMoveBy = undefined;
  g.drawOffer = null;
  syncFromMatch(g, match);
  g.result = resultToken(match);
  g.termination = termination;
  g.endedAt = at;
  g.clockAt = at;
  w.ended = true;
  w.notify = undefined;
  w.mark('end');
}

/** If the rules ended the game with the last action, record how */
function endIfOver(w: Work, at: number): void {
  const result = w.match.result;
  if (result) end(w, TERMINATIONS[result.reason] ?? 'agreed', at);
}

/**
 * A clock that has run out ends the game, whoever is asking. Before each side has made its
 * first action the game is aborted (no result); after that the side whose clock ran out
 * loses, unless the other side could not possibly mate (then it is a draw).
 */
function applyDueTimeout(w: Work): void {
  const g = w.g, deadline = deadlineOf(g);
  if (deadline === undefined || w.now < deadline) return;
  if (actionsMade(g) < 2 || !g.running) {
    w.match.abort();
    end(w, 'aborted', deadline);
    return;
  }
  const loser = g.running;
  w.match.timeout(loser, !canMate(w.match.position, opponent(loser)));
  end(w, 'timeout', deadline);
}

async function release(tx: TxLike): Promise<void> {
  try { await tx.unwatch(); } catch { /* nothing to release */ }
}

async function queueWrites(tx: TxLike, w: Work): Promise<void> {
  const g = w.g, players = [g.white.id, g.black.id].filter(Boolean);
  await tx.hSet(K.game(g.id), toHash(g));
  if (g.status !== 'over') {
    await tx.zAdd(K.active, { member: g.id, score: deadlineOf(g)! });
    for (const p of players) await tx.zAdd(K.userActive(p), { member: g.id, score: w.now });
  } else if (w.ended) {
    await tx.zRem(K.active, [g.id]);
    for (const p of players) await tx.zRem(K.userActive(p), [g.id]);
    await tx.zAdd(K.done, { member: g.id, score: g.endedAt! });
    await tx.zAdd(K.unfiled, { member: g.id, score: w.now + FILE_LEASE_MS });
  }
  if (w.extra) await queueNewGame(tx, w.extra);
}

async function queueNewGame(tx: TxLike, g: GameRecord): Promise<void> {
  await tx.hSet(K.game(g.id), toHash(g));
  await tx.zAdd(K.active, { member: g.id, score: deadlineOf(g)! });
  await tx.zAdd(K.userActive(g.white.id), { member: g.id, score: g.createdAt });
  await tx.zAdd(K.userActive(g.black.id), { member: g.id, score: g.createdAt });
}

async function send(deps: Deps, channel: string, message: GameMessage | UserMessage): Promise<void> {
  // Redis is the truth: a lost message only delays a client until it syncs
  try { await deps.realtime.send(channel, message); } catch (error) { deps.log('realtime send failed', channel, error); }
}

async function snapshotOf(deps: Deps, g: GameRecord): Promise<GameSnapshot> {
  let change: { w: number; b: number } | undefined;
  if (g.status === 'over' && g.rated) {
    try { change = await ratingChangeOf(deps, g.id); } catch (error) { deps.log('ratingChangeOf failed', g.id, error); }
  }
  return toSnapshot(g, deps.now(), change);
}

function summaryOf(g: GameRecord): GameSummary {
  return {
    id: g.id, code: g.code, mode: g.mode, tc: g.tc, rated: g.rated, white: { ...g.white }, black: { ...g.black },
    result: g.result ?? '*', termination: g.termination ?? 'aborted', plies: g.ply, moveTimes: [...g.moveTimes],
    createdAt: g.createdAt, endedAt: g.endedAt ?? g.createdAt, source: g.source,
  };
}

/** Tells the listeners (ratings, history, achievements...) that a game ended, then stops the retry */
async function fileGame(deps: Deps, g: GameRecord): Promise<void> {
  await emitGameEnded(deps, summaryOf(g));
  await deps.redis.zRem(K.unfiled, [g.id]);
}

type Op = (w: Work) => void | Promise<void>;

/**
 * Loads game `id`, applies a due timeout, then `op` (which throws ApiError to refuse), and
 * commits whatever changed. Afterwards: announces an end, sends ONE snapshot (v one higher)
 * on the game channel and 'your-turn' to whoever acts next. A refused request still commits
 * a timeout it found, and its error carries the game as it now stands.
 */
async function mutate(deps: Deps, id: string, op?: Op): Promise<{ game: GameSnapshot; w: Work }> {
  const { w, failure } = await retry(async () => {
    const key = K.game(id);
    const tx = await deps.redis.watch(key);
    let w: Work;
    try {
      const g = fromHash(await deps.redis.hGetAll(key));
      if (!g) throw new ApiError(404, 'not-found', 'That game doesn\'t exist.');
      w = new Work(g, deps.now());
      applyDueTimeout(w);
    } catch (error) {
      await release(tx);
      throw error;
    }
    let failure: unknown;
    if (op) {
      const saved = w.save();
      try { await op(w); } catch (error) { failure = error; w.restore(saved); }
    }
    if (!w.changed) {
      await release(tx);
      return { w, failure };
    }
    w.g.v += 1;
    await tx.multi();
    await queueWrites(tx, w);
    await commit(tx);
    return { w, failure };
  });

  const g = w.g;
  if (w.changed && w.ended) await fileGame(deps, g);
  const game = await snapshotOf(deps, g);
  if (w.changed && !w.quiet) {
    await send(deps, gameChannel(id), { t: 'game', event: w.event ?? 'action', game, ...(w.from ? { from: w.from } : {}) });
    if (w.notify) await send(deps, userChannel(w.notify), { t: 'your-turn', gameId: id });
    if (w.extra) await announceStart(deps, w.extra);
  }
  if (failure) {
    if (failure instanceof ApiError) throw new GameError(failure.status, failure.code, failure.message, game);
    throw failure;
  }
  return { game, w };
}

async function loadRecord(deps: Deps, id: string): Promise<GameRecord | undefined> {
  return fromHash(await deps.redis.hGetAll(K.game(id)));
}

// ---------- Checking input ----------

const GAME_ID = /^[a-z0-9]{4,24}$/;
function checkId(id: unknown): string {
  need(typeof id === 'string' && GAME_ID.test(id), 400, 'bad-id', 'That isn\'t a game id.');
  return id as string;
}
function checkPly(value: unknown): number {
  need(typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 100_000, 400, 'bad-ply', 'The request is missing the move number.');
  return value as number;
}
function input(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
function playerSide(g: GameRecord, ctx: Ctx): Side {
  const side = sideOf(g, ctx.userId);
  if (!side) throw new ApiError(403, 'not-player', 'Only the two players can do that.');
  return side;
}
async function limit(deps: Deps, ctx: Ctx, name: keyof typeof LIMITS): Promise<void> {
  if (ctx.userId) await rateLimit(deps, ctx.userId, `g-${name}`, LIMITS[name][0], LIMITS[name][1]);
}

// ---------- Starting games (called by the match area, and by rematch) ----------

function newRecord(deps: Deps, spec: GameSpec, id: string, now: number): GameRecord {
  const gap = deps.random() < 0.5 ? 'e3' : 'e5';
  const [a, b] = spec.players;
  const whiteId = spec.white ?? (deps.random() < 0.5 ? a.id : b.id);
  const white = whiteId === a.id ? a : b, black = white === a ? b : a;
  const c = clocking(spec.tc);
  const allowance = c.mode === 'live' ? c.baseMs : c.perMoveMs;
  return {
    id, v: 1, code: encodeGame(newMatch(gap)), mode: spec.mode, tc: spec.tc, rated: spec.rated,
    white: { id: white.id, name: white.name, rating: white.rating, provisional: white.provisional },
    black: { id: black.id, name: black.name, rating: black.rating, provisional: black.provisional },
    status: 'active', toMove: 'w', ply: 0,
    clock: { w: allowance, b: allowance }, clockAt: now,
    // Live clocks wait for each side's first action; correspondence days run from the start
    running: c.mode === 'live' ? null : 'w',
    firstMoveBy: c.mode === 'live' ? now + FIRST_MOVE_MS : undefined,
    drawOffer: null, lastOffer: {},
    createdAt: now, turnAt: now, moveTimes: [], source: spec.source, rematchOffer: null,
  };
}

async function announceStart(deps: Deps, g: GameRecord): Promise<void> {
  await send(deps, gameChannel(g.id), { t: 'game', event: 'start', game: await snapshotOf(deps, g) });
  for (const p of [g.white.id, g.black.id]) await send(deps, userChannel(p), { t: 'matched', gameId: g.id });
}

/** Contract: draws the gap and (unless given) the colours, stores and indexes the game, sends 'start' and each player's 'matched' */
export async function createGame(deps: Deps, spec: GameSpec): Promise<GameSnapshot> {
  checkSpec(spec);
  const record = await retry(async () => {
    const g = newRecord(deps, spec, newId(deps), deps.now());
    const tx = await deps.redis.watch(K.game(g.id));
    if (await deps.redis.exists(K.game(g.id))) {
      // An id already taken (about one chance in 10^15): draw another
      await release(tx);
      throw new Conflict();
    }
    await tx.multi();
    await queueNewGame(tx, g);
    await commit(tx);
    return g;
  });
  await announceStart(deps, record);
  return snapshotOf(deps, record);
}

// ---------- Reading games (anyone may watch) ----------

/** Contract: the game as it stands (a clock that has run out is applied first), or undefined */
export async function getGame(deps: Deps, id: string): Promise<GameSnapshot | undefined> {
  if (typeof id !== 'string' || !GAME_ID.test(id)) return undefined;
  const g = await loadRecord(deps, id);
  if (!g) return undefined;
  if (!isDue(g, deps.now())) return snapshotOf(deps, g);
  try {
    return (await mutate(deps, id)).game;
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return undefined;
    throw error;
  }
}

/** Contract: a player's games in progress, the most recently changed first */
export async function activeGamesOf(deps: Deps, userId: string): Promise<GameSnapshot[]> {
  const key = K.userActive(userId);
  const entries = await deps.redis.zRange(key, -ACTIVE_LIST_MAX, -1);
  const games: GameSnapshot[] = [];
  for (const { member: id } of entries.reverse()) {
    let game: GameSnapshot | undefined;
    try { game = await getGame(deps, id); } catch (error) { deps.log('activeGamesOf: game failed', id, error); continue; }
    if (!game) { await deps.redis.zRem(key, [id]); continue; }
    if (game.status !== 'over') games.push(game);
  }
  return games;
}

/** GET /api/game/:id */
export async function readGame(deps: Deps, ctx: Ctx, id: unknown): Promise<GameReply> {
  checkId(id);
  await limit(deps, ctx, 'read');
  const game = await getGame(deps, id as string);
  need(game, 404, 'not-found', 'That game doesn\'t exist.');
  return { game: game! };
}

/** POST /api/game/:id/sync { v }: the game as it stands; also how a client learns its opponent's clock ran out */
export async function sync(deps: Deps, ctx: Ctx, id: unknown, body: unknown): Promise<GameReply> {
  const v = input(body).v;
  need(v === undefined || (typeof v === 'number' && Number.isInteger(v) && v >= 0), 400, 'bad-version', 'Bad version number.');
  return readGame(deps, ctx, id);
}

// ---------- Playing ----------

/**
 * Is this request a repeat of one that already took effect (a retry after a lost reply)?
 * True if the action played at `ply` was this side's and is what they would have sent, or if
 * it is the slide now waiting for the owner's choice.
 */
function repeatOfAction(w: Work, side: Side, ply: number, code: string): boolean {
  const g = w.g;
  if (g.pending && ply === g.ply) return side === g.toMove && code === g.pending.slide + g.pending.moverPieces;
  if (ply >= g.ply) return false;
  const before = positionBefore(w.match, ply);
  return before.toMove === side && moverCode(before, w.match.actions[ply]) === code;
}

/** POST /api/game/:id/action { ply, code } */
export async function act(deps: Deps, ctx: Ctx, id: unknown, body: unknown): Promise<GameReply> {
  needUser(ctx);
  checkId(id);
  const { ply: rawPly, code } = input(body);
  const ply = checkPly(rawPly);
  need(typeof code === 'string' && parseCode(code), 400, 'bad-code', 'That isn\'t a move or a slide.');
  await limit(deps, ctx, 'act');
  const { game } = await mutate(deps, id as string, w => {
    const g = w.g, side = playerSide(g, ctx);
    if (g.status === 'over') { if (repeatOfAction(w, side, ply, code as string)) return; throw over(); }
    if (ply !== g.ply || g.status === 'promo') { if (repeatOfAction(w, side, ply, code as string)) return; throw stale(); }
    if (side !== g.toMove) throw notYourTurn();
    const read = readAction(w.match, code as string);
    if (read.error !== undefined) throw new ApiError(400, 'illegal', read.error);
    const spent = w.now - g.turnAt;
    // Acting declines the opponent's draw offer (FIDE); one's own offer stands
    if (g.drawOffer === opponent(side)) g.drawOffer = null;
    if (read.pending) {
      // The slide promotes the opponent's pawn: it waits for their choice, on their clock
      g.pending = { ...read.pending, ms: spent };
      g.status = 'promo';
      passTurn(w, side, w.now);
      w.mark('promo', side);
      return;
    }
    w.match.play(read.action);
    g.moveTimes.push(spent);
    syncFromMatch(g, w.match);
    passTurn(w, side, w.now);
    w.mark('action', side);
    endIfOver(w, w.now);
  });
  return { game };
}

/** POST /api/game/:id/promo { ply, pieces }: the pawns' owner chooses after a promoting slide */
export async function choosePromotion(deps: Deps, ctx: Ctx, id: unknown, body: unknown): Promise<GameReply> {
  needUser(ctx);
  checkId(id);
  const { ply: rawPly, pieces } = input(body);
  const ply = checkPly(rawPly);
  need(typeof pieces === 'string' && /^[qrbn]{1,8}$/.test(pieces), 400, 'bad-pieces', 'Choose a queen, rook, bishop or knight.');
  await limit(deps, ctx, 'act');
  const { game } = await mutate(deps, id as string, w => {
    const g = w.g, side = playerSide(g, ctx);
    if (g.status !== 'promo' || ply !== g.ply) {
      if (repeatOfPromotion(w, side, ply, pieces as string)) return;
      throw g.status === 'over' ? over() : stale();
    }
    const pending = g.pending!;
    if (side !== pending.chooser) throw new ApiError(409, 'not-your-choice', 'Your opponent chooses this piece.');
    const done = completePromotion(w.match, pending, pieces as string);
    if (done.error !== undefined) throw new ApiError(400, 'bad-pieces', done.error);
    w.match.play(done.action);
    g.moveTimes.push(pending.ms);
    g.pending = undefined;
    g.status = 'active';
    syncFromMatch(g, w.match);
    // The chooser's clock has been running since the slide and keeps running: they move next
    w.mark('action', side);
    w.notify = undefined;
    endIfOver(w, w.now);
  });
  return { game };
}

function repeatOfPromotion(w: Work, side: Side, ply: number, pieces: string): boolean {
  if (ply >= w.g.ply) return false;
  const action = w.match.actions[ply];
  if (action.type !== 'slide' || !action.promos) return false;
  const before = positionBefore(w.match, ply);
  if (before.toMove === side) return false;   // the chooser is the slider's opponent
  const owners = slidePromotions(before, action.origin, action.gap);
  const letters = action.promos.filter((_, i) => owners[i].owner === side).join('');
  return letters.length > 0 && letters === pieces;
}

// ---------- Ending and offers ----------

/** POST /api/game/:id/resign: either player, at any time (even on the opponent's turn) */
export async function resign(deps: Deps, ctx: Ctx, id: unknown): Promise<GameReply> {
  needUser(ctx);
  checkId(id);
  await limit(deps, ctx, 'misc');
  const { game } = await mutate(deps, id as string, w => {
    const g = w.g, side = playerSide(g, ctx);
    if (g.status === 'over') {
      // The same resignation sent twice is fine; anything else came too late
      if (g.termination === 'resign' && w.match.result?.winner === opponent(side)) return;
      throw over();
    }
    w.match.resign(side);
    end(w, 'resign', w.now);
  });
  return { game };
}

/** POST /api/game/:id/abort: either player, until each side has made its first action. No result. */
export async function abort(deps: Deps, ctx: Ctx, id: unknown): Promise<GameReply> {
  needUser(ctx);
  checkId(id);
  await limit(deps, ctx, 'misc');
  const { game } = await mutate(deps, id as string, w => {
    const g = w.g;
    playerSide(g, ctx);
    if (g.status === 'over') { if (g.termination === 'aborted') return; throw over(); }
    if (actionsMade(g) >= 2) throw new ApiError(409, 'too-late', 'Both sides have moved, so the game can\'t be aborted. You can resign.');
    w.match.abort();
    end(w, 'aborted', w.now);
  });
  return { game };
}

/**
 * POST /api/game/:id/draw { action, kind? }
 *   offer    one offer at a time; the opponent's own offer pending makes it an agreement.
 *            It stands until the opponent answers or acts (acting declines it, as in FIDE);
 *            a side may offer once per turn of theirs.
 *   accept / decline   the opponent's pending offer
 *   claim    threefold repetition or the 50-move rule, by the side to move (Match.claims())
 */
export async function draw(deps: Deps, ctx: Ctx, id: unknown, body: unknown): Promise<GameReply> {
  needUser(ctx);
  checkId(id);
  const { action, kind } = input(body);
  need(action === 'offer' || action === 'accept' || action === 'decline' || action === 'claim', 400, 'bad-action', 'Unknown draw action.');
  need(kind === undefined || kind === 'threefold' || kind === 'fifty', 400, 'bad-kind', 'Claim "threefold" or "fifty".');
  await limit(deps, ctx, 'misc');
  const { game } = await mutate(deps, id as string, w => {
    const g = w.g, side = playerSide(g, ctx), theirs = opponent(side);
    if (g.status === 'over') {
      if ((action === 'accept' || action === 'offer') && g.termination === 'agreed') return;
      if (action === 'decline') return;
      throw over();
    }
    if (action === 'decline') {
      if (g.drawOffer === theirs) { g.drawOffer = null; w.mark('draw-declined', side); }
      return;
    }
    if (action === 'offer' && g.drawOffer !== theirs) {
      if (g.drawOffer === side) return;
      const last = g.lastOffer[side];
      if (last !== undefined && actionsMade(g) < last + 2) throw new ApiError(409, 'too-soon', 'You can offer a draw again after your next move.');
      g.drawOffer = side;
      g.lastOffer = { ...g.lastOffer, [side]: actionsMade(g) };
      w.mark('draw-offer', side);
      return;
    }
    if (action === 'offer' || action === 'accept') {
      if (g.drawOffer !== theirs) throw new ApiError(409, 'no-offer', 'There is no draw offer to accept.');
      w.match.agreeDraw();
      end(w, 'agreed', w.now);
      return;
    }
    // A claim
    if (g.status !== 'active' || side !== g.toMove) throw new ApiError(409, 'not-your-turn', 'You can claim a draw only on your turn.');
    const available = w.match.claims();
    const wanted = kind ? CLAIMS[kind as string] : available[0];
    if (!wanted || !available.includes(wanted)) throw new ApiError(409, 'cannot-claim', 'There is no draw to claim right now.');
    w.match.claimDraw(wanted);
    end(w, 'claimed', w.now);
  });
  return { game };
}

/** A player's name and rating now (for a rematch), or as they were if social can't say */
async function freshRef(deps: Deps, ref: PlayerRef, mode: Mode): Promise<PlayerRef> {
  try {
    const fresh = await playerRef(deps, ref.id, mode);
    // social says '[unknown]' when it has no name on file: the one we have is better
    return { ...fresh, name: fresh.name && fresh.name !== '[unknown]' ? fresh.name : ref.name };
  } catch (error) {
    deps.log('playerRef failed', ref.id, error);
    return { ...ref };
  }
}

/**
 * POST /api/game/:id/rematch { action }: after the game, either player offers; the other
 * accepts (or offers too) and a new game starts with the colours swapped, same mode, time
 * control and rating. The rematch is created in the same transaction that records it, so
 * two accepts can't make two games. Answers { game, gameId } once there is a rematch.
 */
export async function rematch(deps: Deps, ctx: Ctx, id: unknown, body: unknown): Promise<GameReply> {
  needUser(ctx);
  checkId(id);
  const { action } = input(body);
  need(action === 'offer' || action === 'accept' || action === 'decline', 400, 'bad-action', 'Unknown rematch action.');
  await limit(deps, ctx, 'misc');
  const { game } = await mutate(deps, id as string, async w => {
    const g = w.g, side = playerSide(g, ctx), theirs = opponent(side);
    if (g.status !== 'over') throw new ApiError(409, 'not-over', 'The game isn\'t over yet.');
    if (g.rematch) return;
    if (action === 'decline') {
      if (g.rematchOffer === theirs) { g.rematchOffer = null; w.mark('rematch-declined', side); }
      return;
    }
    if (!g.white.id || !g.black.id) throw new ApiError(409, 'no-rematch', 'A rematch isn\'t possible in this game.');
    if (action === 'offer' && g.rematchOffer !== theirs) {
      if (g.rematchOffer === side) return;
      g.rematchOffer = side;
      w.mark('rematch-offer', side);
      return;
    }
    if (g.rematchOffer !== theirs) throw new ApiError(409, 'no-offer', 'There is no rematch offer to accept.');
    // Ratings may have changed with this very game: ask social for today's
    const [white, black] = await Promise.all([freshRef(deps, g.black, g.mode), freshRef(deps, g.white, g.mode)]);
    const next = newRecord(deps, { mode: g.mode, tc: g.tc, rated: g.rated, players: [white, black], white: white.id, source: 'rematch' }, newId(deps), w.now);
    g.rematch = next.id;
    g.rematchOffer = null;
    w.extra = next;
    w.mark('rematch', side);
  });
  return game.rematch ? { game, gameId: game.rematch } : { game };
}

// ---------- The minute sweep ----------

/**
 * Contract: ends every game whose clock has run out (called each minute by the scheduler).
 * Takes the due games by deadline in batches and stops early when the request's time is
 * nearly used; whatever is left waits for the next minute (and any request that loads such a
 * game applies its timeout itself). Also announces any end a request failed to announce.
 * Returns how many games it ended.
 */
export async function sweepDeadlines(deps: Deps): Promise<number> {
  const started = deps.now();
  const seen = new Set<string>();
  let ended = 0;
  sweep: for (let batch = 0; batch < SWEEP_MAX_BATCHES; batch++) {
    const due = await deps.redis.zRange(K.active, '-inf', deps.now(), { by: 'score', limit: { offset: 0, count: SWEEP_BATCH } });
    const fresh = due.filter(entry => !seen.has(entry.member));
    if (!fresh.length) break;
    for (const { member: id } of fresh) {
      seen.add(id);
      try {
        ended += await settle(deps, id) ? 1 : 0;
      } catch (error) {
        deps.log('sweep: game failed', id, error);
      }
      if (deps.now() - started > SWEEP_BUDGET_MS) break sweep;
    }
  }
  await refileStragglers(deps);
  return ended;
}

/** Applies a due timeout to one game; tidies its index entry if it was out of date */
async function settle(deps: Deps, id: string): Promise<boolean> {
  let w: Work;
  try {
    ({ w } = await mutate(deps, id));
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) { await deps.redis.zRem(K.active, [id]); return false; }
    throw error;
  }
  if (w.ended) return true;
  // Nothing was due: an index entry that disagrees with the game is corrected (harmless if a move races it)
  const deadline = deadlineOf(w.g);
  if (deadline === undefined) await deps.redis.zRem(K.active, [id]);
  else if (await deps.redis.zScore(K.active, id) !== deadline) await deps.redis.zAdd(K.active, { member: id, score: deadline });
  return false;
}

/** Ends whose announcement never finished (the request died): announce them, once each */
async function refileStragglers(deps: Deps): Promise<void> {
  const now = deps.now();
  const due = await deps.redis.zRange(K.unfiled, '-inf', now, { by: 'score', limit: { offset: 0, count: 20 } });
  for (const { member: id } of due) {
    try {
      // Take the job (a fresh lease) so that two sweeps can't both announce it
      const mine = await retry(async () => {
        const tx = await deps.redis.watch(K.unfiled);
        const score = await deps.redis.zScore(K.unfiled, id);
        if (score === undefined || score > now) { await release(tx); return false; }
        await tx.multi();
        await tx.zAdd(K.unfiled, { member: id, score: now + FILE_LEASE_MS });
        await commit(tx);
        return true;
      });
      if (!mine) continue;
      const g = await loadRecord(deps, id);
      if (!g || g.status !== 'over') { await deps.redis.zRem(K.unfiled, [id]); continue; }
      await fileGame(deps, g);
    } catch (error) {
      deps.log('sweep: announcing an end failed', id, error);
    }
  }
}

// ---------- Forgetting a player (social's onForgetUser) ----------

/**
 * Removes a player from the games this area stores: their games in progress end (aborted if
 * still abortable, else resigned), and in every game they played they become "[deleted]"
 * with no id. The other player keeps their game. Old games are changed quietly (no realtime
 * message: a long history would flood the channel limit); v still goes up.
 */
export async function forgetPlayer(deps: Deps, userId: string, info: { gameIds: string[] }): Promise<void> {
  const active = (await deps.redis.zRange(K.userActive(userId), 0, -1)).map(entry => entry.member);
  for (const id of active) {
    try {
      await mutate(deps, id, w => {
        const side = sideOf(w.g, userId);
        if (w.g.status === 'over' || !side) return;
        if (actionsMade(w.g) < 2) { w.match.abort(); end(w, 'aborted', w.now); } else { w.match.resign(side); end(w, 'resign', w.now); }
      });
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 404)) deps.log('forget: ending a game failed', id, error);
    }
  }
  await deps.redis.del(K.userActive(userId));
  for (const id of new Set([...active, ...info.gameIds])) {
    if (!GAME_ID.test(id)) continue;
    try {
      await mutate(deps, id, w => {
        const side = sideOf(w.g, userId);
        if (!side) return;
        const ref = side === 'w' ? w.g.white : w.g.black;
        const gone = { id: '', name: '[deleted]', rating: ref.rating, provisional: ref.provisional };
        if (side === 'w') w.g.white = gone; else w.g.black = gone;
        if (w.g.rematchOffer) w.g.rematchOffer = null;
        w.changed = true;
        w.quiet = true;
      });
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 404)) deps.log('forget: a game failed', id, error);
    }
  }
}
