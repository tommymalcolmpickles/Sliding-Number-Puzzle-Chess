// Looking for an opponent in the live queue. It lives at the hub's level, not a screen's, so
// it carries on while the player looks at other screens or plays the computer meanwhile.
// The server answers 'matched' on the user channel; polling /api/mm/poll every 2 s is the
// fallback and the heartbeat that keeps the ticket alive.
import { errorText, type Services } from '../api';
import type { QueueReply, TimeControl } from './types';

export type SearchStatus = 'idle' | 'joining' | 'queued';

export class Search {
  status: SearchStatus = 'idle';
  tc: TimeControl = '5+5';
  rated = true;
  startedAt = 0;
  /** The ratings searched now; null before the server says, 'anyone' once the window is fully open */
  range: { min: number; max: number } | 'anyone' | null = null;
  /** Others searching in this queue now */
  waiting = 0;
  offerComputer = false;
  error = '';
  private timer: ReturnType<typeof setInterval> | null = null;
  private listeners = new Set<() => void>();

  constructor(private services: Services, private onMatched: (gameId: string) => void, private myRating: () => number) {}

  on(fn: () => void): () => void { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  private emit() { for (const fn of this.listeners) fn(); }

  get active(): boolean { return this.status !== 'idle'; }
  elapsed(now = this.services.now()): number { return this.active ? now - this.startedAt : 0; }

  async start(tc: TimeControl, rated: boolean): Promise<void> {
    if (this.active) return;
    Object.assign(this, { status: 'joining', tc, rated, startedAt: this.services.now(), range: null, waiting: 0, offerComputer: false, error: '' });
    this.emit();
    try {
      this.take(await this.services.api.mmJoin(tc, rated));
    } catch (e) {
      this.stop(errorText(e));
      return;
    }
    this.startPolling();
  }

  /** The server says this player is already in a queue (from /api/me): carry on with it */
  resume(tc: TimeControl, rated: boolean, joinedAt: number): void {
    if (this.active) return;
    Object.assign(this, { status: 'queued', tc, rated, startedAt: joinedAt, range: null, waiting: 0, offerComputer: false, error: '' });
    this.emit();
    this.startPolling();
    void this.poll();
  }

  private startPolling(): void {
    if (this.status === 'queued' && !this.timer) this.timer = setInterval(() => void this.poll(), 2000);
  }

  async cancel(): Promise<void> {
    if (!this.active) return;
    this.stop('');
    try { await this.services.api.mmLeave(); } catch { /* the ticket expires on its own */ }
  }

  /** A 'matched' message arrived on the user channel */
  matched(gameId: string): void {
    if (!this.active) return;
    this.stop('');
    this.onMatched(gameId);
  }

  private async poll(): Promise<void> {
    if (this.status !== 'queued') return;
    try { this.take(await this.services.api.mmPoll()); } catch (e) {
      // One failed heartbeat is not the end: say so only if the server says the search is over
      if ((e as { status?: number }).status === 404) this.stop(errorText(e));
    }
  }

  private take(r: QueueReply): void {
    if (!this.active) return;
    if (r.state === 'matched' && r.gameId) { this.matched(r.gameId); return; }
    if (r.state === 'idle') { this.stop('The search stopped. Try again.'); return; }
    this.status = 'queued';
    if (typeof r.waited === 'number' && r.waited > 0) this.startedAt = Math.min(this.startedAt, this.services.now() - r.waited * 1000);
    const w = r.window;
    if (w === null || w === Infinity) this.range = 'anyone';
    else if (typeof w === 'number') { const me = this.myRating(); this.range = { min: Math.max(0, Math.round(me - w)), max: Math.round(me + w) }; }
    if (typeof r.waiting === 'number') this.waiting = r.waiting;
    if (r.offerComputer) this.offerComputer = true;
    this.emit();
  }

  private stop(error: string): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.status = 'idle';
    this.error = error;
    this.emit();
  }
}
