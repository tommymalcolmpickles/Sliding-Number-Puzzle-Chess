// One online game, as the browser game sees it: the session of js/opponents/README.md
// ("Online: the host's session"), over the server's /api/game/:id endpoints and the game's
// realtime channel.
//
// Realtime promises neither order nor delivery, so every message carries the whole game and
// the newest `v` wins (js/opponents/Remote.js ignores older ones). As a safety net the session
// also asks the server for news: when realtime (re)connects, when the page comes back into
// view, and now and then while the game goes on (often in a live game, rarely in a
// correspondence one).
import { ApiError, errorText, type Api, type Subscribe } from '../api';
import { gameChannel, type GameEvent, type GameMessage, type GameSnapshot, type Side } from '../../shared/game';

type SnapshotListener = (snapshot: GameSnapshot, info?: { event?: GameEvent; from?: Side }) => void;
type ConnectionListener = (state: { connected: boolean }) => void;

const POLL_LIVE_MS = 8_000;
const POLL_CORR_MS = 60_000;

/** A refused request: `message` is for the player, `snapshot` the game as the server has it */
export class RefusedError extends Error {
  snapshot?: GameSnapshot;
  constructor(message: string, snapshot?: GameSnapshot) { super(message); this.snapshot = snapshot; }
}

export class DevvitSession {
  snapshot: GameSnapshot;
  readonly side: Side | null;
  private readonly snapshotListeners = new Set<SnapshotListener>();
  private readonly connectionListeners = new Set<ConnectionListener>();
  private unsubscribe: (() => void) | null = null;
  private poll: ReturnType<typeof setInterval> | null = null;
  private closed = false;
  /** The events passed on for the current version ('v:event') */
  private readonly told = new Set<string>();
  private readonly onVisible = () => { if (document.visibilityState === 'visible') void this.sync(); };

  constructor(private readonly api: Api, private readonly subscribe: Subscribe, snapshot: GameSnapshot, userId: string | null) {
    this.snapshot = snapshot;
    this.side = !userId ? null : snapshot.white.id === userId ? 'w' : snapshot.black.id === userId ? 'b' : null;
  }

  /** Fetches the game and starts listening */
  static async open(api: Api, subscribe: Subscribe, gameId: string, userId: string | null): Promise<DevvitSession> {
    const { game } = await api.game(gameId);
    const session = new DevvitSession(api, subscribe, game, userId);
    session.listen();
    return session;
  }

  get id(): string { return this.snapshot.id; }

  on(event: 'snapshot', fn: SnapshotListener): () => void;
  on(event: 'connection', fn: ConnectionListener): () => void;
  on(event: 'snapshot' | 'connection', fn: SnapshotListener | ConnectionListener): () => void {
    const set = (event === 'snapshot' ? this.snapshotListeners : this.connectionListeners) as Set<typeof fn>;
    set.add(fn);
    return () => { set.delete(fn); };
  }

  listen(): void {
    if (this.unsubscribe || this.closed) return;
    this.unsubscribe = this.subscribe(gameChannel(this.id), raw => this.onMessage(raw), () => {
      for (const fn of this.connectionListeners) fn({ connected: true });
      void this.sync();
    });
    document.addEventListener('visibilitychange', this.onVisible);
    this.schedulePoll();
  }

  /** Stops listening (leaving the game, or opening another) */
  close(): void {
    this.closed = true;
    this.unsubscribe?.();
    this.unsubscribe = null;
    if (this.poll) clearInterval(this.poll);
    this.poll = null;
    document.removeEventListener('visibilitychange', this.onVisible);
    this.snapshotListeners.clear();
    this.connectionListeners.clear();
  }

  private schedulePoll(): void {
    if (this.poll) clearInterval(this.poll);
    this.poll = null;
    if (this.closed || this.snapshot.status === 'over') return;
    this.poll = setInterval(() => {
      if (document.visibilityState !== 'hidden') void this.sync();
    }, this.snapshot.mode === 'live' ? POLL_LIVE_MS : POLL_CORR_MS);
  }

  private onMessage(raw: unknown): void {
    const m = raw as GameMessage;
    if (!m || m.t !== 'game' || !m.game || m.game.id !== this.id) return;
    this.accept(m.game, { event: m.event, from: m.from });
  }

  /** A snapshot from anywhere: kept if newest, and passed on (with why, when known) */
  private accept(game: GameSnapshot, info?: { event?: GameEvent; from?: Side }): void {
    if (this.closed || game.id !== this.id) return;
    const newer = game.v > this.snapshot.v;
    // The same version again is passed on only with news of why not passed on yet (a poll can
    // bring a version before realtime brings it with its event: a draw declined, say)
    const why = info?.event ? `${game.v}:${info.event}` : '';
    if (!newer && !(game.v === this.snapshot.v && why && !this.told.has(why))) return;
    if (newer) this.told.clear();
    if (why) this.told.add(why);
    if (newer) {
      const wasOver = this.snapshot.status === 'over';
      this.snapshot = game;
      if (!wasOver && game.status === 'over') this.schedulePoll();
    }
    for (const fn of this.snapshotListeners) fn(game, info);
  }

  /** Asks the server for anything newer than what is shown */
  async sync(): Promise<void> {
    if (this.closed) return;
    try {
      const { game } = await this.api.sync(this.id, this.snapshot.v);
      if (game) this.accept(game);
    } catch {
      for (const fn of this.connectionListeners) fn({ connected: false });
    }
  }

  // ---------- Requests (js/opponents/README.md) ----------
  // The answer's snapshot is the game's own to show (Remote.js does): the session only keeps
  // its version, so the same snapshot arriving by realtime isn't passed on twice.

  private async request<T extends { game?: GameSnapshot }>(send: () => Promise<T>): Promise<T> {
    try {
      const reply = await send();
      if (reply.game && reply.game.v > this.snapshot.v) this.snapshot = reply.game;
      return reply;
    } catch (error) {
      const data = error instanceof ApiError ? (error.data as { game?: GameSnapshot } | undefined) : undefined;
      const snap = data?.game && data.game.id === this.id ? data.game : undefined;
      if (snap && snap.v > this.snapshot.v) this.snapshot = snap;
      throw new RefusedError(errorText(error), snap);
    }
  }

  action(ply: number, code: string) { return this.request(() => this.api.action(this.id, ply, code)); }
  promo(ply: number, pieces: string) { return this.request(() => this.api.promo(this.id, ply, pieces)); }
  resign() { return this.request(() => this.api.resign(this.id)); }
  abort() { return this.request(() => this.api.abort(this.id)); }
  draw(action: 'offer' | 'accept' | 'decline' | 'claim', kind?: string) { return this.request(() => this.api.draw(this.id, action, kind)); }
  rematch(action: 'offer' | 'accept' | 'decline') { return this.request(() => this.api.rematch(this.id, action)); }
}
