// One game from start to finish: the position, the list of actions played, and how it ended.
//
// The rules of a single position live in core.js. A Match adds what depends on the whole
// game: repetition, draw claims, resignation and agreed draws. It never touches the page.
// A game is fully described by its rules, its starting position and its list of actions,
// so replaying the actions rebuilds everything (the basis for saving and sharing games).
import { CANON, startPosition, apply, status, positionKey, inCheck, opponent } from './core.js';

export class Match {
  /** gap: "e3" or "e5" for a standard start. position: a custom starting position instead. */
  constructor({ gap = 'e3', rules = CANON, position = null } = {}) {
    this.rules = rules;
    this.startGap = position ? null : gap;
    this.start = position || startPosition(gap);
    this.position = this.start;
    this.actions = [];       // every action played, in order
    this.lastAction = null;
    // result: null while the game is on, else { winner: 'w' | 'b' | null, reason, bySlide }
    // reasons: 'checkmate', 'stalemate', 'fivefold repetition', '75-move rule',
    //          'insufficient material', 'threefold repetition (claimed)',
    //          '50-move rule (claimed)', 'agreed draw', 'resignation',
    //          and in online play 'timeout', 'timeout vs insufficient material', 'aborted'
    //          (an aborted game has no winner and no result: "*")
    this.result = null;
    this.counts = new Map(); // how often each position has appeared (the start counts)
    this.repetitions = this.countPosition();
    this.refresh();
  }

  countPosition() {
    const key = positionKey(this.position, this.rules);
    const n = (this.counts.get(key) || 0) + 1;
    this.counts.set(key, n);
    return n;
  }

  // Works out the state of the current position once, and ends the game if the rules say so
  refresh() {
    this.state = status(this.position, this.rules);
    if (this.result) return;
    if (this.state.over) {
      this.result = { winner: this.state.winner, reason: this.state.reason, bySlide: !!this.lastAction && this.lastAction.type === 'slide' };
    } else if (this.repetitions >= 5) {
      this.result = { winner: null, reason: 'fivefold repetition', bySlide: false };
    }
  }

  get over() { return !!this.result; }
  get toMove() { return this.position.toMove; }
  /** Is the side to move in check? */
  get check() { return inCheck(this.position, this.position.toMove); }
  /** The legal actions for the side to move (none once the game is over). */
  get legal() { return this.result ? [] : this.state.actions; }

  /**
   * The legal action matching a description, or null. A move is matched by from, to and
   * (when it promotes) promo; a slide by origin, gap and (when it promotes) promos.
   */
  find(a) {
    return this.legal.find(l => l.type === a.type && (
      a.type === 'move'
        ? l.from === a.from && l.to === a.to && (l.promo || null) === (a.promo || null)
        : l.origin === a.origin && l.gap === a.gap && (l.promos || []).join() === (a.promos || []).join()
    )) || null;
  }

  /**
   * What playing an action would lead to, without playing it:
   *   { result, claims }
   *   result  how the game would end at once ({ winner, reason }), or null
   *   claims  the draws the opponent could then claim (e.g. ['threefold repetition'])
   * Used to warn a player before an action that ends the game or offers the opponent a draw.
   */
  preview(a) {
    const action = this.find(a);
    if (!action) throw new Error('illegal action');
    const next = apply(this.position, action, this.rules);
    const repetitions = (this.counts.get(positionKey(next, this.rules)) || 0) + 1;
    const s = status(next, this.rules);
    if (s.over) return { result: { winner: s.winner, reason: s.reason }, claims: [] };
    if (repetitions >= 5) return { result: { winner: null, reason: 'fivefold repetition' }, claims: [] };
    const claims = [];
    if (repetitions >= 3) claims.push('threefold repetition');
    if (s.canClaimFifty) claims.push('50-move rule');
    return { result: null, claims };
  }

  /** Plays an action. Throws if the game is over or the action isn't legal. */
  play(a) {
    if (this.result) throw new Error('the game is over');
    const action = this.find(a);
    if (!action) throw new Error('illegal action');
    this.position = apply(this.position, action, this.rules);
    this.actions.push(action);
    this.lastAction = action;
    this.repetitions = this.countPosition();
    this.refresh();
    return action;
  }

  /** The draws the side to move may claim right now. */
  claims() {
    if (this.result) return [];
    const list = [];
    if (this.repetitions >= 3) list.push('threefold repetition');
    if (this.state.canClaimFifty) list.push('50-move rule');
    return list;
  }

  /** The side to move claims a draw. kind: one of the strings claims() returned. */
  claimDraw(kind) {
    if (!this.claims().includes(kind)) throw new Error('that draw cannot be claimed now');
    this.result = { winner: null, reason: kind + ' (claimed)', bySlide: false };
  }

  /** Both players agree to a draw. */
  agreeDraw() {
    if (this.result) throw new Error('the game is over');
    this.result = { winner: null, reason: 'agreed draw', bySlide: false };
  }

  /** `color` resigns; the other player wins. */
  resign(color) {
    if (this.result) throw new Error('the game is over');
    this.result = { winner: opponent(color), reason: 'resignation', bySlide: false };
  }

  // Endings that only a game with clocks or an organiser has (online play). The rules can't
  // check them: a clock or a referee decides, and the record just says what it decided.

  /**
   * `color` ran out of time. They lose, unless their opponent could not possibly checkmate
   * by any series of legal actions (online.js canMate): then it is a draw (`drawn`).
   */
  timeout(color, drawn = false) {
    if (this.result) throw new Error('the game is over');
    this.result = drawn
      ? { winner: null, reason: 'timeout vs insufficient material', bySlide: false }
      : { winner: opponent(color), reason: 'timeout', bySlide: false };
  }

  /** The game is called off before it really began: no result for anyone ("*"). */
  abort() {
    if (this.result) throw new Error('the game is over');
    this.result = { winner: null, reason: 'aborted', bySlide: false };
  }
}
