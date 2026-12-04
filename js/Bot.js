// Playing against the computer: who the bot is (level and colour), when it thinks, and how
// it plays its action on the board.
//
// The thinking happens in a Web Worker (js/bot/worker.js) so the page never freezes; where
// workers aren't available (the tests), the same engine runs in the page. The bot plays
// through the game's own commit(), like a player's tap, so everything that follows an
// action (sounds, the record, saving, the end of the game) is the same for both sides.
//
// The bot is one of the game's three kinds of opponent (js/opponents/README.md): the methods
// under "As an opponent" are what the game asks of any of them.
import { chooseAction, hash, LEVELS } from './bot/engine.js';
import { apply, actionCode, previewBeforePromotion, pawnsToPromote, opponent } from './rules/core.js';
import { colourName, localTurnText } from './opponents/Local.js';

const RESIGN_BELOW = -1500; // centipawns, three of its turns running
const ACCEPT_DRAW_BELOW = -200;
// Human pacing: each reply waits a random 1 to 4 seconds from the start of its turn; a search
// that takes longer is played as soon as it is done (no level searches longer than 4 s)
const PACE = [1000, 4000];
// An exact level thinks with no clock and no chance, so the same position always gets the
// same answer (the host's server can replay it)
export const EXACT = Object.freeze({ now: () => 0, random: () => 0 });

export default class Bot {
  constructor(game) {
    this.game = game;
    this.opponent = null;  // { level, side }: the computer's level and colour, or null
    this.thinking = false;
    this.lastScore = 0;    // its evaluation after its last search, for its own side
    this.lowTurns = 0;     // how many of its turns running it has judged hopeless
    this.job = 0;          // so a reply to an old question is ignored
    this.worker = null;
    this.ms = null;        // a time limit for tests; null: the level's own
    this.sync = false;     // think in the page, at once, with no pacing (tests)
    this.timer = null;     // the pacing wait before a reply
    this.pace = PACE;      // [shortest, longest] pause before a reply, in ms
    // A level the host fixes exactly (the Reddit app's daily challenge, which its server
    // replays to check): { name, depth, ms, theirSlides, noise }. It thinks with no clock and
    // no chance, no book or tables, never accepts a draw, and allows no takebacks.
    this.exact = null;
  }

  get active() { return !!this.opponent; }
  get name() { return this.exact ? this.exact.name : this.opponent ? LEVELS[this.opponent.level].name : ''; }
  get human() { return this.opponent ? opponent(this.opponent.side) : null; }
  get botTurn() { const g = this.game; return this.active && g.playing && !g.pending && g.toMove === this.opponent.side; }
  // Where the bot remembers who it is: the game's host storage (js/platform/)
  get storage() { return this.game.storage; }

  // ---------- As an opponent (js/opponents/README.md) ----------

  get kind() { return 'bot'; }
  /** The player here plays the side the computer doesn't. */
  get localSide() { return this.human; }
  /** While it thinks, the board waits. */
  get busy() { return this.thinking; }
  get canTakeBack() { return !this.exact; }
  get mayResign() { return true; }
  mayAct(side) { return side === this.human; }
  sideName(side) { return colourName(side); }
  /** Its label says which level it is. */
  label(side) { return side === this.opponent.side ? `${colourName(side)} · ${this.name} (computer)` : `${colourName(side)} · you`; }
  get modeLabel() { return `vs computer · ${this.name}`; }
  turnText(side, mode) { return side === this.opponent.side ? `${this.name} is thinking…` : localTurnText(side, mode); }
  nudgeText() { return `${colourName(this.game.toMove)} to move · you play ${colourName(this.human)}`; }
  /** After any action: the computer's turn, in a game against it. */
  afterAction() { this.wake(); }
  /** The player's slide promotes the computer's pawn: it chooses at once (a queen). */
  promoteFor({ options, pawns, ownPieces }) { return this.choosePromotion(options, pawns, ownPieces); }
  /** The player offers a draw: the computer accepts only if it thinks it is worse. */
  offerDraw() {
    const g = this.game;
    if (this.answerDraw()) { g.match.agreeDraw(); g.announceResult(); g.redraw(); }
    else g.dialogManager.toast(`${this.name} declines the draw.`, 3000);
  }
  archiveNames() {
    const name = c => (c === this.opponent.side ? `${this.name} (computer)` : 'You');
    return { white: name('w'), black: name('b'), mode: 'vs computer' };
  }
  /** 'win', 'loss' or 'draw' for the player, once the game is over (for the end sound). */
  outcome() { const r = this.game.match.result; return !r ? null : !r.winner ? 'draw' : r.winner === this.human ? 'win' : 'loss'; }

  /**
   * Starts playing against the computer: level, and the computer's colour. options.exact: a
   * level object to play exactly (see the constructor); such a game isn't kept for Resume.
   */
  start(level, side, { exact = null } = {}) {
    this.exact = exact;
    this.opponent = { level: exact ? 'exact' : level, side };
    this.lowTurns = 0;
    this.lastScore = 0;
    if (exact) this.storage.remove('bot'); else this.storage.set('bot', JSON.stringify(this.opponent));
    this.game.setFlipped(side === 'w'); // the player sits at the bottom
  }

  /** Back to two players on one device. */
  stop() {
    this.opponent = null;
    this.exact = null;
    this.cancel();
    this.storage.remove('bot');
  }

  /** A saved game against the computer: restore who the computer was. */
  restore() {
    try { const o = JSON.parse(this.storage.get('bot') || 'null'); if (o && LEVELS[o.level]) this.start(o.level, o.side); else this.stop(); }
    catch { this.stop(); }
  }

  // ---------- Thinking ----------

  /** Forgets the turn being thought about (a new game, a replay, leaving). */
  cancel() {
    this.job++;
    this.thinking = false;
    clearTimeout(this.timer);
    this.timer = null;
  }

  /** Called whenever the position may have changed: if it's the computer's turn, it thinks. */
  wake() {
    if (!this.botTurn || this.thinking) return;
    const g = this.game, match = g.match;
    this.thinking = true;
    const id = ++this.job;
    g.redraw(); // "… is thinking"
    // Every position of the game so far, for the repetition rule
    const history = [];
    let pos = match.start;
    history.push(hash(pos));
    for (const a of match.actions) { pos = apply(pos, a, match.rules); history.push(hash(pos)); }
    const ask = { id, position: match.position, level: this.exact || this.opponent.level, exact: !!this.exact, rulesId: match.rules.id, history };
    const begun = Date.now(), pace = this.pace[0] + Math.random() * (this.pace[1] - this.pace[0]);
    this.asked = ask;
    this.answer = r => {
      if (r.id !== this.job) return; // an answer to a turn since taken back or left
      if (this.sync) { this.play(r); return; }
      this.timer = setTimeout(() => { this.timer = null; if (r.id === this.job) this.play(r); }, Math.max(0, begun + pace - Date.now()));
    };
    if (!this.sync && typeof Worker === 'function' && this.worker !== false) {
      try {
        if (!this.worker) {
          this.worker = new Worker(new URL('./bot/worker.js', import.meta.url), { type: 'module' });
          // Every answer goes to the current turn's handler (a worker lives for many turns)
          this.worker.onmessage = e => this.answer(e.data);
          // A worker that fails: think in the page from now on
          this.worker.onerror = () => { this.worker = false; if (this.thinking) this.thinkHere(this.asked); };
        }
        // The worker fetches the opening book and endgame tables from the host's assets
        this.worker.postMessage({ ...ask, assetBase: g.platform ? g.platform.assetBase : undefined });
        return;
      } catch { this.worker = false; }
    }
    this.thinkHere(ask);
  }

  // The same engine in the page (the tests, or where workers fail)
  thinkHere(ask) {
    const match = this.game.match;
    const level = this.ms && !ask.exact ? { ...LEVELS[ask.level], ms: this.ms } : ask.level;
    const think = () => {
      if (ask.id !== this.job) return;
      const r = chooseAction(ask.position, { level, rules: match.rules, history: ask.history, ...(ask.exact ? EXACT : {}) });
      this.answer({ id: ask.id, action: r && r.action, score: r ? r.score : 0 });
    };
    if (this.sync) think(); else setTimeout(think, 30);
  }

  // The computer's answer: resign if hopeless, else play the action
  play({ action, score }) {
    const g = this.game;
    this.thinking = false;
    if (!this.botTurn || !action) { g.redraw(); return; }
    this.lastScore = score;
    this.lowTurns = score <= RESIGN_BELOW ? this.lowTurns + 1 : 0;
    if (this.lowTurns >= 3) {
      g.match.resign(this.opponent.side);
      g.announceResult();
      g.redraw();
      return;
    }
    const chosen = g.match.legal.find(a => actionCode(a) === actionCode(action));
    if (!chosen) { g.redraw(); return; }
    if (chosen.type === 'move') { g.commit(chosen); return; }
    // A slide that promotes the PLAYER's pawn: the player chooses that piece (rule 5.5)
    const pawns = chosen.promos ? pawnsToPromote(previewBeforePromotion(g.match.position, chosen).squares) : [];
    const board = pawns.length ? previewBeforePromotion(g.match.position, chosen).squares : null;
    const theirs = pawns.map(sq => board[sq].c === this.human);
    g.animateSlide(chosen.origin >> 2, chosen.origin & 3, () => {
      if (!theirs.some(Boolean)) { g.commit(chosen); return; }
      g.pending = { squares: board, gaps: previewBeforePromotion(g.match.position, chosen).gaps };
      g.redraw();
      const ask = pawns.filter((_, i) => theirs[i]).map(sq => ({ r: sq >> 3, c: sq & 7, color: this.human }));
      g.promotionManager.ask(ask, pieces => {
        g.pending = null;
        let k = 0;
        const promos = chosen.promos.map((t, i) => (theirs[i] ? pieces[k++] : t));
        g.commit(g.match.legal.find(a => a.type === 'slide' && a.origin === chosen.origin && a.promos.join() === promos.join()));
      });
    });
  }

  // ---------- Answering the player ----------

  /** The player offers a draw: the computer accepts only if it thinks it is worse. */
  answerDraw() { return !this.exact && this.lastScore <= ACCEPT_DRAW_BELOW; }

  /** For the player's slide that promotes the computer's pawn: the computer takes a queen. */
  choosePromotion(options, pawns, ownPieces) {
    let k = 0;
    const want = pawns.map(p => (p.color === this.human ? ownPieces[k++] : 'q'));
    return options.find(a => a.promos.join() === want.join()) || options[0];
  }
}
