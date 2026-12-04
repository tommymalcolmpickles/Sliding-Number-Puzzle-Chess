// A whole online game in memory: a stand-in for the server (devvit/DESIGN.md, "The referee")
// that referees with the real rules (js/rules/online.js), and the sessions a host would hand
// to each player's game (js/opponents/README.md). Two Games given two of its sessions play
// each other; tests use it, and so can anyone trying the online game without a server.
//
//   const server = new FakeServer({ gap: 'e3', tc: '5+5' });
//   whiteGame.startOnline(server.session('w'));
//   blackGame.startOnline(server.session('b'));
//   someoneElse.startOnline(server.session(null));   // a spectator
//
// Like the real server it answers each request with the whole snapshot, sends every change
// to every session (later, as a network would: hold() and release() let a test reorder or
// repeat them), refuses what isn't allowed with a short message for the player, runs the
// clocks (time from `now`, so a test can move it), and decides timeouts when asked (expire()).
import { Match } from '../rules/match.js';
import { encodeGame, resultToken } from '../rules/record.js';
import { opponent } from '../rules/core.js';
import { readAction, completePromotion, canMate } from '../rules/online.js';

const LIVE = /^(\d+)\+(\d+)$/, CORR = /^d(\d+)$/;
const DAY = 24 * 60 * 60 * 1000;
// What the rules call an ending, in the snapshot's words (devvit/src/shared/game.ts Termination)
const TERMINATION = {
  'checkmate': 'checkmate', 'stalemate': 'stalemate', 'insufficient material': 'insufficient',
  'fivefold repetition': 'repetition', '75-move rule': 'moves', 'resignation': 'resign', 'agreed draw': 'agreed',
  'threefold repetition (claimed)': 'claimed', '50-move rule (claimed)': 'claimed',
  'timeout': 'timeout', 'timeout vs insufficient material': 'timeout', 'aborted': 'aborted',
};
const CLAIMS = { threefold: 'threefold repetition', fifty: '50-move rule' };

/** A refusal, as the real server's: a message for the player, and the game as it stands. */
function refusal(status, code, message, snapshot) {
  return Object.assign(new Error(message), { status, code, snapshot });
}

export class FakeServer {
  /**
   * white, black: { id, name, rating, provisional } (the snapshot's PlayerRef)
   * gap: the starting gap, or position: a position to start from (js/rules/core.js makePosition)
   * mode 'live' | 'corr'; tc '5+5' or 'd3'; now: the server's clock (ms)
   */
  constructor({
    id = 'game1', gap = 'e3', position = null, mode = 'live', tc = mode === 'corr' ? 'd3' : '5+5', rated = true, now = () => Date.now(),
    white = { id: 't2_white', name: 'alice', rating: 1200, provisional: false },
    black = { id: 't2_black', name: 'bob', rating: 1250, provisional: true },
  } = {}) {
    this.id = id;
    this.players = { w: white, b: black };
    this.mode = mode;
    this.tc = tc;
    this.rated = rated;
    this.now = now;
    this.match = position ? new Match({ position }) : new Match({ gap });
    this.v = 1;
    this.createdAt = now();
    this.endedAt = undefined;
    this.status = 'active';
    this.pending = null;      // readAction's pending: { slide, chooser, squares, moverPieces }
    this.drawOffer = null;
    this.rematchOffer = null;
    this.rematchId = undefined;
    this.ratingChange = undefined;
    this.last = null;         // the last action accepted, so a repeated request is answered, not refused
    this.sessions = [];
    this.held = null;         // while held: [{ session, snap, info }] waiting to be delivered
    this.requests = [];       // every request received: { side, kind, args }
    const live = LIVE.exec(tc), corr = CORR.exec(tc);
    this.perMove = corr ? Number(corr[1]) * DAY : 0;
    this.increment = live ? Number(live[2]) * 1000 : 0;
    const start = live ? Number(live[1]) * 60000 : this.perMove;
    this.clock = { w: start, b: start };
    this.clockAt = this.createdAt;
    // Live clocks start after each side's first move; a correspondence move's time runs at once
    this.running = corr ? 'w' : null;
  }

  /** A session for 'w', 'b', or null (a spectator). */
  session(side) {
    const s = new FakeSession(this, side);
    this.sessions.push(s);
    return s;
  }

  // ---------- The snapshot ----------

  snapshot() {
    const m = this.match, over = this.status === 'over';
    const snap = {
      id: this.id, v: this.v, code: encodeGame(m), mode: this.mode, tc: this.tc, rated: this.rated,
      white: { ...this.players.w }, black: { ...this.players.b },
      status: this.status, toMove: m.toMove, ply: m.actions.length,
      clock: { ...this.clock }, clockAt: this.clockAt, running: over ? null : this.running,
      drawOffer: this.drawOffer, createdAt: this.createdAt, now: this.now(),
    };
    if (this.pending) snap.pending = { chooser: this.pending.chooser, squares: [...this.pending.squares], slide: this.pending.slide };
    if (over) {
      snap.result = resultToken(m);
      snap.termination = TERMINATION[m.result.reason] || 'agreed';
      snap.endedAt = this.endedAt;
      if (this.ratingChange) snap.ratingChange = { ...this.ratingChange };
    }
    if (this.rematchId) snap.rematch = this.rematchId;
    return snap;
  }

  // Every change: a new version, sent to every session
  changed(event, from) {
    this.v++;
    const snap = this.snapshot();
    for (const session of this.sessions) {
      const message = { session, snap, info: { event, from } };
      if (this.held) this.held.push(message);
      else Promise.resolve().then(() => session.deliver(snap, message.info));
    }
    return { game: snap };
  }

  /** Holds every message back until release(): to deliver them late, out of order or twice. */
  hold() { if (!this.held) this.held = []; }
  /** Delivers the held messages. order: 'reverse' to deliver newest first; repeat: send each twice. */
  release({ order = 'same', repeat = false } = {}) {
    const list = this.held || [];
    this.held = null;
    if (order === 'reverse') list.reverse();
    for (const m of list) { m.session.deliver(m.snap, m.info); if (repeat) m.session.deliver(m.snap, m.info); }
  }

  // ---------- Clocks ----------

  // The running clock is charged for the time since it was last read
  charge() {
    const t = this.now();
    if (this.running && this.mode === 'live') this.clock[this.running] -= t - this.clockAt;
    if (this.running && this.mode === 'corr') this.clock[this.running] -= t - this.clockAt;
    this.clockAt = t;
  }

  // After an action by `mover`: the increment, and whose clock runs now
  turnOver(mover) {
    const m = this.match;
    if (this.mode === 'live') {
      if (this.running === mover) this.clock[mover] += this.increment;
      this.running = m.actions.length >= 2 ? m.toMove : null;
    } else {
      this.clock[m.toMove] = this.perMove; // each correspondence move has its own days
      this.running = m.toMove;
    }
  }

  /** Ends the game if the running clock has run out. Returns true if it did. */
  expire() {
    if (this.status === 'over' || !this.running) return false;
    this.charge();
    const side = this.running;
    if (this.clock[side] > 0) return false;
    this.clock[side] = 0;
    // A timeout loses, unless the other side could never mate: then it is a draw
    this.match.timeout(side, !canMate(this.match.position, opponent(side)));
    this.pending = null;
    this.finish();
    this.changed('end');
    return true;
  }

  finish() {
    this.status = 'over';
    this.running = null;
    this.drawOffer = null;
    this.endedAt = this.now();
    const r = this.match.result;
    if (this.rated && r && r.reason !== 'aborted') {
      const w = r.winner === 'w' ? 8 : r.winner === 'b' ? -8 : 0;
      this.ratingChange = { w, b: -w };
    }
  }

  // ---------- Requests (each answers { game: snapshot }, or throws a refusal) ----------

  check(side, { turn = false } = {}) {
    if (side !== 'w' && side !== 'b') throw refusal(403, 'not-a-player', 'You\'re watching this game.', this.snapshot());
    this.expire();
    if (this.status === 'over') throw refusal(409, 'over', 'The game is over.', this.snapshot());
    if (turn && side !== this.match.toMove) throw refusal(409, 'not-your-turn', 'It\'s not your turn.', this.snapshot());
  }

  action(side, ply, code) {
    this.requests.push({ side, kind: 'action', args: [ply, code] });
    const last = this.last;
    if (last && last.side === side && last.ply === ply && last.code === code) return { game: this.snapshot() }; // a repeat
    this.check(side, { turn: true });
    if (this.status === 'promo') throw refusal(409, 'stale', 'Waiting for a piece to be chosen.', this.snapshot());
    if (ply !== this.match.actions.length) throw refusal(409, 'stale', 'The game has moved on.', this.snapshot());
    const read = readAction(this.match, code);
    if (read.error) throw refusal(400, 'illegal', read.error, this.snapshot());
    this.charge();
    if (this.drawOffer === side) this.drawOffer = null; // an offer lasts until the offerer acts
    this.last = { side, ply, code };
    if (read.pending) {
      // The pawn's owner chooses: their clock runs (once the clocks have started)
      this.pending = read.pending;
      this.status = 'promo';
      if (this.running || this.mode === 'corr') this.running = read.pending.chooser;
      return this.changed('action', side);
    }
    this.play(read.action, side);
    return this.changed(this.status === 'over' ? 'end' : 'action', side);
  }

  promo(side, ply, pieces) {
    this.requests.push({ side, kind: 'promo', args: [ply, pieces] });
    this.check(side);
    if (this.status !== 'promo' || !this.pending || this.pending.chooser !== side) throw refusal(409, 'stale', 'There is no piece to choose.', this.snapshot());
    const done = completePromotion(this.match, this.pending, pieces);
    if (done.error) throw refusal(400, 'illegal', done.error, this.snapshot());
    this.charge();
    const slider = this.match.toMove;
    if (this.running === side && this.mode === 'live') this.running = slider; // back to the slider's turn, for the increment
    this.pending = null;
    this.status = 'active';
    this.play(done.action, slider);
    return this.changed(this.status === 'over' ? 'end' : 'promo', side);
  }

  play(action, mover) {
    this.match.play(action);
    this.turnOver(mover);
    if (this.match.over) this.finish();
  }

  resign(side) {
    this.requests.push({ side, kind: 'resign', args: [] });
    this.check(side);
    this.charge();
    this.pending = null;
    this.match.resign(side);
    this.finish();
    return this.changed('end', side);
  }

  abort(side) {
    this.requests.push({ side, kind: 'abort', args: [] });
    this.check(side);
    if (this.match.actions.length >= 2) throw refusal(409, 'too-late', 'Both players have moved: resign instead.', this.snapshot());
    this.pending = null;
    this.match.abort();
    this.finish();
    return this.changed('end', side);
  }

  draw(side, action, kind) {
    this.requests.push({ side, kind: 'draw', args: [action, kind] });
    this.check(side);
    const them = opponent(side);
    if (action === 'offer') {
      if (this.drawOffer === them) throw refusal(409, 'offered', 'Your opponent has offered a draw: accept it instead.', this.snapshot());
      if (this.drawOffer === side) return { game: this.snapshot() };
      this.drawOffer = side;
      return this.changed('draw-offer', side);
    }
    if (action === 'accept' || action === 'decline') {
      if (this.drawOffer !== them) throw refusal(409, 'no-offer', 'There is no draw offer to answer.', this.snapshot());
      this.drawOffer = null;
      if (action === 'decline') return this.changed('draw-declined', side);
      this.charge();
      this.match.agreeDraw();
      this.finish();
      return this.changed('end', side);
    }
    if (action === 'claim') {
      if (side !== this.match.toMove || this.status !== 'active') throw refusal(409, 'not-your-turn', 'Only the player to move may claim a draw.', this.snapshot());
      const claim = CLAIMS[kind];
      if (!claim || !this.match.claims().includes(claim)) throw refusal(409, 'no-claim', 'That draw can\'t be claimed now.', this.snapshot());
      this.charge();
      this.match.claimDraw(claim);
      this.finish();
      return this.changed('end', side);
    }
    throw refusal(400, 'bad-request', 'That isn\'t a draw action.', this.snapshot());
  }

  rematch(side, action) {
    this.requests.push({ side, kind: 'rematch', args: [action] });
    if (side !== 'w' && side !== 'b') throw refusal(403, 'not-a-player', 'You\'re watching this game.', this.snapshot());
    if (this.status !== 'over') throw refusal(409, 'not-over', 'The game isn\'t over yet.', this.snapshot());
    const them = opponent(side);
    if (action === 'offer' || action === 'accept') {
      if (this.rematchOffer === them) { this.rematchOffer = null; this.rematchId = `${this.id}r`; return this.changed('rematch', side); }
      if (action === 'accept') throw refusal(409, 'no-offer', 'There is no rematch offer to answer.', this.snapshot());
      this.rematchOffer = side;
      return this.changed('rematch-offer', side);
    }
    if (action === 'decline') { this.rematchOffer = null; return this.changed('rematch-declined', side); }
    throw refusal(400, 'bad-request', 'That isn\'t a rematch action.', this.snapshot());
  }
}

/**
 * One player's (or a spectator's) line to the FakeServer: the session interface of
 * js/opponents/README.md. disconnect() and reconnect() play a dropped connection: while it is
 * down nothing arrives, and requests wait until it is back.
 */
export class FakeSession {
  constructor(server, side) {
    this.server = server;
    this.side = side || null;
    this.snapshot = server.snapshot();
    this.connected = true;
    this.listeners = { snapshot: new Set(), connection: new Set() };
    this.waitingRequests = [];
  }

  on(event, fn) {
    const set = this.listeners[event];
    if (!set) return () => {};
    set.add(fn);
    return () => set.delete(fn);
  }

  emit(event, ...args) { for (const fn of [...(this.listeners[event] || [])]) fn(...args); }

  // A message from the server arrives (unless the connection is down)
  deliver(snap, info = {}) {
    if (!this.connected) return;
    if (!this.snapshot || snap.v > this.snapshot.v) this.snapshot = snap;
    this.emit('snapshot', snap, info);
  }

  disconnect() {
    if (!this.connected) return;
    this.connected = false;
    this.emit('connection', { connected: false });
  }

  /** Back online: the game as it stands now, then the requests that waited. */
  reconnect() {
    if (this.connected) return;
    this.connected = true;
    this.emit('connection', { connected: true });
    this.deliver(this.server.snapshot(), { event: 'sync' });
    const waiting = this.waitingRequests;
    this.waitingRequests = [];
    for (const run of waiting) run();
  }

  // A request to the server, answered later as a network would (or once reconnected)
  call(kind, ...args) {
    return new Promise((resolve, reject) => {
      const run = () => Promise.resolve().then(() => this.server[kind](this.side, ...args)).then(resolve, reject);
      if (this.connected) run(); else this.waitingRequests.push(run);
    });
  }

  action(ply, code) { return this.call('action', ply, code); }
  promo(ply, pieces) { return this.call('promo', ply, pieces); }
  resign() { return this.call('resign'); }
  abort() { return this.call('abort'); }
  draw(action, kind) { return this.call('draw', action, kind); }
  rematch(action) { return this.call('rematch', action); }
}
