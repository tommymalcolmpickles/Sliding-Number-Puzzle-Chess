// A remote opponent: the other player is on another device, and a server referees the game
// (the Reddit app: devvit/DESIGN.md). The host hands the game a session, the line to that
// server (js/opponents/README.md describes it; FakeSession.js is a complete one in memory),
// and this class keeps the board in step with it.
//
// The server is the truth. Every change arrives as a whole snapshot of the game with a
// version number, and the newest one wins: an older or repeated one is ignored. From a
// snapshot the game is rebuilt from its code (decodeGame), and the board follows:
//   - exactly one action further than what is shown: that action is played as if tapped
//     (a slide glides, a capture fades), with its sound;
//   - anything else (a reconnect, missed messages, a refusal): the board jumps there.
// The player's own action is shown at once and sent; the next snapshot confirms it. If the
// server refuses it, its message is shown and the board goes back to what the server says.
// While a request is on its way, a snapshot from before it doesn't take the action back.
//
// Nothing here decides a rule or a result: the rules say what may be tried, and the server
// says what happened (who ran out of time, who resigned, whether a draw was agreed).
import { decodeGame } from '../rules/record.js';
import { actionCode, opponent, sqFromName } from '../rules/core.js';
import { moverCode, bareSlideCode, pendingBoard, completePromotion, parseCode } from '../rules/online.js';
import ClockView from '../ClockView.js';
import { colourName } from './Local.js';

const codesOf = match => match.actions.map(actionCode);
const sameList = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
// The server's names for the draws a player may claim (Match.claims() gives the long ones)
const CLAIM_KINDS = { 'threefold repetition': 'threefold', '50-move rule': 'fifty' };

/** "5+5", "3 days a move": a time control in words. */
function controlText(snap) {
  if (snap.mode === 'corr') { const d = Number(String(snap.tc).replace(/^d/, '')); return `${d} ${d === 1 ? 'day' : 'days'} a move`; }
  return snap.tc;
}

// The message of a refused request, as the server wrote it (it is written for players)
function messageOf(err) {
  const m = err && (err.message || (err.error && err.error.message));
  return m && typeof m === 'string' ? m : 'That wasn\'t accepted. Please try again.';
}

/**
 * Ends a rebuilt game the way the snapshot says it ended, where its code doesn't (a server
 * whose code carries no ending, or one written before the online endings existed).
 */
export function endFromSnapshot(match, snap) {
  if (!snap || snap.status !== 'over' || match.over) return;
  const loser = snap.result === '1-0' ? 'b' : snap.result === '0-1' ? 'w' : null;
  const t = snap.termination;
  try {
    if (t === 'resign' && loser) match.resign(loser);
    else if (t === 'agreed') match.agreeDraw();
    else if (t === 'claimed') { const c = match.claims(); if (c.length) match.claimDraw(c[0]); else match.agreeDraw(); }
    else if (t === 'timeout' || t === 'abandoned') {
      if (loser) match.timeout(loser);
      else match.timeout(snap.pending ? snap.pending.chooser : snap.toMove, true);
    } else if (t === 'aborted') match.abort();
  } catch (e) { /* an ending that doesn't fit: the board shows the moves, the status the snapshot */ }
}

export default class Remote {
  /** game: the Game; session: the host's line to the server (README.md). */
  constructor(game, session) {
    this.game = game;
    this.session = session;
    this.snap = null;          // the newest snapshot, as shown
    this.connected = true;
    this.applying = false;     // the game is playing an action that came from the server
    this.animating = false;    // a slide from the server is gliding: newer snapshots wait for it
    this.waiting = null;       // the newest snapshot that arrived meanwhile: { snap, info }
    this.pendingSlide = null;  // a promoting slide shown waiting for the pawn's owner: its bare code
    this.asking = null;        // the pending slide the player here is being asked to finish
    this.inFlight = null;      // the player's own request: { before, pendingBefore } as shown before it
    this.announced = false;    // the end of this game has been announced
    this.drawSeen = null;      // the opponent's draw offer already put to the player (a key)
    this.rematchSeen = null;   // the opponent's rematch offer already put to the player
    this.detached = false;
    this.started = false;      // the board shows this game (after the first snapshot)
    this.clocks = new ClockView({ white: game.elements.clockWhite, black: game.elements.clockBlack });
    const listen = (event, fn) => { const off = session.on(event, fn); return typeof off === 'function' ? off : () => {}; };
    this.offs = [
      listen('snapshot', (snap, info) => this.receive(snap, info)),
      listen('connection', state => this.onConnection(state)),
    ];
  }

  // ---------- As an opponent (README.md) ----------

  get kind() { return 'remote'; }
  /** The side the player here plays, or null for a spectator. */
  get side() { return this.session.side || null; }
  get localSide() { return this.side; }
  get spectator() { return !this.side; }
  get busy() { return this.animating; }
  get over() { return !!this.snap && this.snap.status === 'over'; }
  /** No takebacks online. */
  get canTakeBack() { return false; }
  /** A player may resign at any time, on either turn; a spectator never. */
  get mayResign() { return !!this.side && !this.over; }
  // Nobody acts on the board while a promoting slide waits for its pawn's owner (who
  // answers in the promotion dialog)
  mayAct(side) { return !!this.side && side === this.side && !this.over && !this.pendingSlide; }

  player(side) { return this.snap ? this.snap[side === 'w' ? 'white' : 'black'] : null; }
  sideName(side) { const p = this.player(side); return (p && p.name) || colourName(side); }
  label(side) { return this.sideName(side); }
  /** "1200", or "1200?" while the rating is provisional. */
  rating(side) { const p = this.player(side); return p && typeof p.rating === 'number' ? `${Math.round(p.rating)}${p.provisional ? '?' : ''}` : null; }
  /** A picture of the player, if the host's snapshot gives one (PlayerRef.avatar, optional). */
  avatar(side) { const p = this.player(side); return (p && p.avatar) || null; }

  get modeLabel() {
    const s = this.snap;
    if (!s) return 'Online';
    // "Live · 5+5 · rated"; a correspondence game says it in its control ("3 days a move")
    const control = s.mode === 'corr' ? controlText(s) : `Live · ${controlText(s)}`;
    return `${this.side ? '' : 'Watching · '}${control} · ${s.rated ? 'rated' : 'casual'}`;
  }

  /** The status line while `side` is to move. */
  turnText(side, mode) {
    const s = this.snap;
    if (!s) return 'Loading the game…';
    let text;
    if (this.pendingSlide) {
      const chooser = (s.pending && s.pending.chooser) || opponent(this.game.toMove);
      text = chooser === this.side ? 'Choose a piece for your pawn' : `${this.sideName(chooser)} is choosing a piece…`;
    } else if (side === this.side) text = mode === 'slide' ? 'Your move · Slide' : 'Your move';
    else text = `${this.sideName(side)} to move`;
    const offer = s.status === 'over' ? null : s.drawOffer;
    if (offer && offer === this.side) text += ' · Draw offered';
    else if (offer && this.side) text += ` · ${this.sideName(offer)} offers a draw`;
    return text + this.connectionNote();
  }

  /** " · Reconnecting…" while the session has lost the server. */
  connectionNote() { return this.connected ? '' : ' · Reconnecting…'; }

  nudgeText() {
    if (!this.side) return 'You\'re watching this game.';
    const toMove = this.game.toMove;
    return toMove === this.side ? `Your move: you play ${colourName(this.side)}.` : `${this.sideName(toMove)} to move. You play ${colourName(this.side)}.`;
  }

  wake() {}

  /** An action has just been played on this device: the player's own is sent to the server. */
  afterAction(played, mover, before) {
    const g = this.game;
    if (g.match.over) this.announced = true;
    if (this.applying || !this.side || mover !== this.side) return;
    const ply = g.match.actions.length - 1;
    this.request(() => this.session.action(ply, moverCode(before, played)), { before: codesOf(g.match).slice(0, -1), pendingBefore: null });
  }

  /**
   * The player's slide promotes the opponent's pawn: the opponent chooses (rule 5.5). The bare
   * slide is sent (with the player's own pieces, if any) and stays on the board, the pawn on
   * its last rank, until the server says what they chose. Returns null: nothing to play yet.
   */
  promoteFor({ options, ownPieces }) {
    const g = this.game, a = options[0];
    const before = codesOf(g.match);
    this.pendingSlide = bareSlideCode(a.origin, a.gap);
    g.sel = null; g.selMoves = []; g.slidePreview = null; g.mode = 'move';
    g.redraw();
    this.request(() => this.session.action(before.length, this.pendingSlide + ownPieces.join('')), { before, pendingBefore: null });
    return null;
  }

  /** The player offers a draw, on either turn. Answering the opponent's offer if there is one. */
  offerDraw() {
    const s = this.snap;
    if (!this.side || !s || this.over) return;
    if (s.drawOffer === this.side) { this.game.dialogManager.toast('Your draw offer is waiting for an answer.'); return; }
    if (s.drawOffer) { this.showDrawOffer(); return; }
    this.request(() => this.session.draw('offer'));
    this.game.dialogManager.toast(`Draw offered to ${this.sideName(opponent(this.side))}.`);
  }

  /** The player resigns, after confirming. Allowed on either turn. */
  resign() {
    if (!this.mayResign) return;
    this.game.dialogManager.showCard({
      kind: 'confirm-resign',
      title: 'Resign this game?',
      message: `${this.sideName(opponent(this.side))} wins.`,
      buttons: [
        { label: 'Resign', primary: true, onClick: () => this.request(() => this.session.resign()) },
        { label: 'Cancel' },
      ],
      onDismiss: () => {},
    });
  }

  /** Before both players have moved, a game can be called off: no result, no rating change. */
  get mayAbort() { return !!this.side && !!this.snap && !this.over && this.snap.ply < 2 && typeof this.session.abort === 'function'; }
  abort() {
    if (!this.mayAbort) return;
    this.game.dialogManager.showCard({
      kind: 'confirm-abort',
      title: 'Abort this game?',
      message: 'Nobody has moved twice yet, so it ends with no result and no rating change.',
      buttons: [
        { label: 'Abort', primary: true, onClick: () => this.request(() => this.session.abort()) },
        { label: 'Cancel' },
      ],
      onDismiss: () => {},
    });
  }

  /** The side to move claims a draw the rules allow (the server checks it again). */
  claimDraw(kind) {
    if (!this.mayAct(this.game.toMove)) return;
    this.request(() => this.session.draw('claim', CLAIM_KINDS[kind] || kind));
  }

  /** From the end card: ask the opponent for another game. */
  rematch() {
    if (!this.side || typeof this.session.rematch !== 'function') return;
    this.request(() => this.session.rematch('offer'));
    this.game.dialogManager.toast(`Rematch offered to ${this.sideName(opponent(this.side))}.`, 3000);
  }

  archiveNames() {
    const r = this.game.match.result;
    if (!this.side || !r || r.reason === 'aborted') return null; // watched, or no game to keep
    const name = c => (c === this.side ? 'You' : this.sideName(c));
    return { white: name('w'), black: name('b'), mode: 'online' };
  }

  outcome() {
    const r = this.game.match.result;
    if (!this.side || !r || r.reason === 'aborted') return null;
    return !r.winner ? 'draw' : r.winner === this.side ? 'win' : 'loss';
  }

  /** For a game ended on time: the side whose clock ran out (or who left). */
  get timedOut() {
    const s = this.snap;
    if (!s) return null;
    const loser = s.result === '1-0' ? 'b' : s.result === '0-1' ? 'w' : null;
    return loser || (s.pending ? s.pending.chooser : s.toMove) || null;
  }

  /** The players and the kind of game, for the text record. */
  recordTags() {
    const s = this.snap;
    if (!s) return {};
    const kind = s.mode === 'corr' ? 'correspondence' : 'live';
    return { white: this.sideName('w'), black: this.sideName('b'), event: `${s.rated ? 'Rated' : 'Casual'} ${kind} game (${controlText(s)})` };
  }

  // ---------- Following the server ----------

  /** Shows the session's snapshot, if it has one already. */
  start() {
    this.game.setFlipped(this.side === 'b'); // each player sits at the bottom
    if (this.session.snapshot) this.receive(this.session.snapshot);
    else this.game.redraw();
  }

  /** Stops following the session (the game was left). */
  detach() {
    this.detached = true;
    for (const off of this.offs) off();
    this.offs = [];
    this.clocks.hide();
    this.game.promotionManager.cancel();
  }

  onConnection(state) {
    const connected = typeof state === 'boolean' ? state : !!(state && state.connected);
    if (connected === this.connected) return;
    this.connected = connected;
    this.game.redraw();
  }

  /** A snapshot from the session. info: { event, from } when the host knows why it was sent. */
  receive(snap, info = {}) {
    if (this.detached || !snap || typeof snap.v !== 'number') return;
    info = info || {};
    if (info.event === 'rematch-offer' && info.from) this.rematchFrom = { from: info.from, v: snap.v };
    if (this.snap && snap.v <= this.snap.v) return; // older, or already shown
    if (this.animating) {
      if (!this.waiting || snap.v > this.waiting.snap.v) this.waiting = { snap, info };
      return;
    }
    this.apply(snap, info);
  }

  // After a slide from the server has glided in: the newest snapshot that arrived meanwhile
  flush() {
    if (this.animating || !this.waiting) return;
    const { snap, info } = this.waiting;
    this.waiting = null;
    if (!this.snap || snap.v > this.snap.v) this.apply(snap, info);
  }

  apply(snap, info = {}, { force = false } = {}) {
    const prev = this.snap;
    this.snap = snap;
    this.follow(snap, force);
    this.meta(prev, snap, info);
  }

  // Brings the board in line with a snapshot
  follow(snap, force) {
    const g = this.game;
    const { match, error } = decodeGame(snap.code);
    if (!match) { g.dialogManager.toast(`This game can't be shown: ${error}`, 5000); return; }
    endFromSnapshot(match, snap);
    // Looking back over the moves: any news brings the board back to the game
    if (g.replay && g.replay.live) g.exitReplay();
    const target = codesOf(match);
    const pending = snap.status === 'promo' && snap.pending ? snap.pending.slide : null;
    const showing = this.started && !g.replay;
    // The player's own request is on its way: a snapshot from before it changes nothing
    if (!force && showing && this.inFlight && sameList(target, this.inFlight.before) && pending === this.inFlight.pendingBefore) { g.redraw(); return; }
    const shown = showing ? codesOf(g.match) : null;
    if (shown && sameList(shown, target)) {
      this.settle(match, snap, pending, true);
      return;
    }
    if (shown && target.length === shown.length + 1 && sameList(shown, target.slice(0, -1))) {
      this.playIncoming(match.actions[match.actions.length - 1], () => this.settle(match, snap, pending, true));
      return;
    }
    this.jump(match, snap, pending);
  }

  // The actions shown are the server's: what's left is a promotion waiting, and the ending
  settle(match, snap, pending, animate) {
    const g = this.game;
    if (pending !== this.pendingSlide) {
      if (!pending) this.clearPending();
      else {
        const show = () => {
          g.pending = pendingBoard(g.match.position, pending);
          this.pendingSlide = pending;
          g.sel = null; g.selMoves = []; g.slidePreview = null;
          g.redraw();
          this.askIfMine(snap);
        };
        const p = parseCode(pending);
        if (animate && p) {
          this.animating = true;
          g.animateSlide(p.origin >> 2, p.origin & 3, () => { this.animating = false; show(); this.flush(); });
        } else show();
      }
    } else this.askIfMine(snap);
    // An ending the board doesn't show by itself: a resignation, a draw, a clock
    const was = g.match.result, now = match.result;
    if (!!now !== !!was || (now && was && now.reason !== was.reason)) {
      g.match = match;
      g.notation.refresh();
      if (now) this.announce(); else { this.announced = false; g.dialogManager.closeResult(); }
    }
    g.redraw();
  }

  // One action from the server, played on the board as if tapped
  playIncoming(action, then) {
    const g = this.game;
    const finish = () => {
      this.applying = true;
      try { g.commit(action); } finally { this.applying = false; }
      then();
      this.flush();
    };
    // The player's own promoting slide, waiting for the opponent's choice: it is on the board already
    if (this.pendingSlide && action.type === 'slide' && bareSlideCode(action.origin, action.gap) === this.pendingSlide) {
      this.clearPending();
      finish();
      return;
    }
    this.clearPending();
    if (action.type === 'slide') {
      this.animating = true;
      g.animateSlide(action.origin >> 2, action.origin & 3, () => { this.animating = false; finish(); });
      return;
    }
    finish();
  }

  // Anything else: the board goes straight to the server's game
  jump(match, snap, pending) {
    const g = this.game;
    this.clearPending();
    if (!match.over) { this.announced = false; g.dialogManager.closeResult(); }
    g.resumeMatch(match);
    this.started = true;
    if (pending) { g.pending = pendingBoard(match.position, pending); this.pendingSlide = pending; }
    g.redraw();
    if (match.over && !this.announced) this.announce();
    this.askIfMine(snap);
  }

  announce() {
    this.announced = true;
    this.game.announceResult();
  }

  clearPending() {
    const g = this.game;
    if (this.pendingSlide) { g.pending = null; this.pendingSlide = null; }
    if (this.asking) { this.asking = null; g.promotionManager.cancel(); }
  }

  // A promoting slide waits for the player here to choose (rule 5.5: the pawn's owner
  // chooses, even on the opponent's turn)
  askIfMine(snap) {
    const p = snap.pending;
    if (snap.status !== 'promo' || !p || p.chooser !== this.side || this.asking === p.slide) return;
    this.asking = p.slide;
    const pawns = p.squares.map(name => { const sq = sqFromName(name); return { r: sq >> 3, c: sq & 7, color: this.side }; });
    this.game.promotionManager.ask(pawns, pieces => this.answerPromotion(p, pieces.join('')));
  }

  answerPromotion(pending, letters) {
    const g = this.game;
    this.asking = null;
    const before = codesOf(g.match);
    const done = completePromotion(g.match, { ...pending, moverPieces: pending.moverPieces || '' }, letters);
    if (done.action) {
      // Shown at once, as the player's own action would be
      g.pending = null;
      this.pendingSlide = null;
      this.applying = true;
      try { g.commit(done.action); } finally { this.applying = false; }
    }
    this.request(() => this.session.promo(this.snap.ply, letters), { before, pendingBefore: pending.slide });
  }

  // What changed beside the board: clocks, draw and rematch offers, the end
  meta(prev, snap, info) {
    const g = this.game, dm = g.dialogManager;
    this.clocks.show(snap);
    const live = snap.status !== 'over';
    // A draw offer from the opponent is put to the player once (and stays in the Menu)
    const offer = live ? snap.drawOffer : null;
    if (offer && this.side && offer !== this.side) {
      const key = `${offer}:${snap.ply}`;
      if (this.drawSeen !== key) { this.drawSeen = key; this.showDrawOffer(); }
    } else {
      this.drawSeen = null;
      if (dm.card && dm.card.kind === 'online-draw-offer') dm.closeCard();
    }
    // The player's own offer, turned down
    if (prev && live && prev.drawOffer === this.side && this.side && !snap.drawOffer && (info.event === 'draw-declined' || snap.ply === prev.ply)) {
      dm.toast(`${this.sideName(opponent(this.side))} declined the draw.`, 3000);
    }
    // A rematch: offered by the opponent, or agreed (the host opens the new game)
    const rematchFrom = (this.rematchFrom && this.rematchFrom.from) || snap.rematchOffer || null;
    if (!live && this.side && rematchFrom && rematchFrom !== this.side && !snap.rematch && this.rematchSeen !== rematchFrom) {
      this.rematchSeen = rematchFrom;
      this.showRematchOffer(rematchFrom);
    }
    if (snap.rematch && (!prev || prev.rematch !== snap.rematch)) g.emit('rematch', { id: snap.rematch, snapshot: snap });
    // A rating change arriving after the end card: the card shows it
    if (snap.ratingChange && !(prev && prev.ratingChange) && dm.card && dm.card.kind === 'end') dm.showResult();
    if (!live && (!prev || prev.status !== 'over')) g.emit('over', { snapshot: snap });
    g.redraw();
  }

  /** The opponent's draw offer, as a card: Accept or Decline. Tapping outside leaves it open. */
  showDrawOffer() {
    const s = this.snap, g = this.game;
    if (!s || !s.drawOffer || s.drawOffer === this.side || !this.side) return;
    g.dialogManager.showCard({
      kind: 'online-draw-offer',
      title: `${this.sideName(s.drawOffer)} offers a draw`,
      message: 'Accept, and the game ends in a draw.',
      buttons: [
        { label: 'Accept', onClick: () => this.request(() => this.session.draw('accept')) },
        { label: 'Decline', primary: true, onClick: () => this.request(() => this.session.draw('decline')) },
      ],
      onDismiss: () => {},
    });
  }

  showRematchOffer(from) {
    const g = this.game;
    g.dialogManager.showCard({
      kind: 'rematch-offer',
      title: `${this.sideName(from)} wants a rematch`,
      buttons: [
        { label: 'Accept', primary: true, onClick: () => this.request(() => this.session.rematch('accept')) },
        { label: 'Decline', onClick: () => { this.request(() => this.session.rematch('decline')); g.dialogManager.showResult(); } },
      ],
      onDismiss: () => g.dialogManager.showResult(),
    });
  }

  /**
   * Sends a request through the session. A snapshot in the answer is shown like any other;
   * a refusal shows the server's message and puts the board back as the server has it.
   * flight: for an action shown before the server has it, what was shown before it
   * ({ before: action codes, pendingBefore }), until the answer comes.
   */
  request(send, flight = null) {
    if (flight) this.inFlight = flight;
    const landed = () => { if (flight && this.inFlight === flight) this.inFlight = null; };
    let promise;
    try { promise = Promise.resolve(send()); } catch (e) { promise = Promise.reject(e); }
    return promise.then(result => {
      landed();
      const snap = result && (result.game || result.snapshot || (typeof result.v === 'number' ? result : null));
      if (snap) this.receive(snap);
      return result;
    }, err => {
      landed();
      if (this.detached) return null;
      this.game.dialogManager.toast(messageOf(err), 4000);
      // Back to what the server says: its newest snapshot (the refusal may carry one)
      const snap = err && (err.snapshot || err.game);
      const newest = snap && (!this.snap || snap.v > this.snap.v) ? snap : this.snap;
      if (newest) this.apply(newest, {}, { force: true });
      return null;
    });
  }
}
