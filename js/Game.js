import Renderer from './Renderer.js';
import InputHandler from './InputHandler.js';
import PromotionManager from './PromotionManager.js';
import DialogManager from './DialogManager.js';
import Notation from './Notation.js';
import AudioManager from './AudioManager.js';
import Puzzles from './Puzzles.js';
import Bot from './Bot.js';
import Local, { colourName } from './opponents/Local.js';
import Remote from './opponents/Remote.js';
import { LEVELS } from './bot/engine.js';
import { BoardView, RulesView } from './GameView.js';
import { Match } from './rules/match.js';
import { status as positionStatus, inCheck, kingSquare, attackers, slideOptions, previewBeforePromotion, pawnsToPromote, apply, blockFromName, blockName, sqName } from './rules/core.js';
import { matchTyped } from './rules/notation.js';
import { encodeGame, decodeGame } from './rules/record.js';
import { createArchive } from './Archive.js';
import { Settings } from './Settings.js';
import { pieceIcon } from './Renderer.js';
import { LAYOUTS, applyLayout, firstLayout } from './Layouts.js';
import { STRINGS } from './Strings.js';
import { VERSION } from './Constants.js';
import { applyStartState } from './Elements.js';
import { webPlatform } from './platform/web.js';
import { definePlatform } from './platform/platform.js';
import { menuItems, menuContext } from './Menu.js';
import { updatePlayerRows } from './PlayerRows.js';

// What each computer level is like, for the New game card
const LEVEL_ABOUT = {
  novice: 'forgets you can slide',
  casual: 'misses your long pushes',
  club: 'sees everything',
  strong: 'thinks deepest',
};

// The game as the page runs it: one Match (the rules and the record of play, in js/rules/)
// plus everything that belongs to the screen: what is selected, which dialog is open,
// sounds, the move list, saving and replays. This class never decides what is legal; it
// asks the Match.
//
// Where it runs is the platform's business (js/platform/: storage, files, links, sharing);
// who it plays against is the opponent's (js/opponents/: nobody, the computer, or someone
// on another device through the host's session).
export default class Game {
  /**
   * elements: the page's elements by name (js/Elements.js).
   * platform: the host (js/platform/README.md); the open web's by default.
   */
  constructor(elements, { platform = webPlatform } = {}) {
    this.elements = elements;
    applyStartState(elements); // before anything is drawn
    this.platform = definePlatform(platform);
    this.storage = this.platform.storage;
    this.archive = createArchive(this.storage);
    this.listeners = new Map();   // the host's event listeners (on/emit below)
    this.menuCustomizers = [];    // the host's changes to the Menu (customizeMenu)
    this.endCardExtras = null;    // the host's extras for the end card: () => HTMLElement[]
    this.hosted = null;           // a game the host runs (startHosted), or null
    this.match = new Match({ gap: 'e3' }); // replaced when a game starts
    // While a player is choosing a promotion piece, the board shows the pawn already on its
    // last rank: { squares, gaps }. Null at all other times.
    this.pending = null;
    this.mode = STRINGS.MODE_MOVE; // 'move' or 'slide'
    this.sel = null;
    this.selMoves = [];
    this.lastMove = null;
    this.lastMoveSlide = null;
    this.capturedPieces = { w: [], b: [] };
    this.gapSelected = false; // true once a game is under way and the board takes taps
    this.startGap = null;     // "e3" or "e5"
    this.isSliding = false;   // a slide animation is running
    this.revealing = false;   // the gap reveal is running: the board shows no gap yet
    // When showing a shared game: { match, positions, index }. Null in normal play.
    // With live: true, it is the game in progress being looked back over.
    this.replay = null;
    this.settings = this.makeSettings({ firstVisit: true });
    // A slide shown before it is played: { origin, gap }, waiting for the confirming tap;
    // or { origin, gap, refused: true, line } while a refused slide shows why.
    this.slidePreview = null;
    this.bannerNote = null;    // a short-lived message in the mover's banner
    this.koExplained = false;  // the ko message has been shown once in this game
    this.movesOpen = this.storage.get('movesOpen') === '1'; // the move list is folded away unless opened
    this.board = new BoardView(this);
    this.moveGenerator = new RulesView(this);
    this.renderer = new Renderer(elements.boardSvg, elements.phaseAbove, elements.phaseBelow, this);
    this.notation = new Notation(this, {
      movesText: elements.movesText,
      movesTable: elements.movesTable,
      movesTableBody: elements.movesTableBody,
      movesContainer: elements.movesContainer
    });
    this.promotionManager = new PromotionManager(this, elements.promo, elements.promoTitle, elements.promoChoices, elements.promoHint);
    this.dialogManager = new DialogManager(this, elements);
    this.audioManager = new AudioManager({ asset: this.platform.asset });
    this.puzzles = new Puzzles(this);
    // Who the other player is: nobody (two players here), the computer, or someone online
    this.bot = new Bot(this);
    this.local = new Local(this);
    this.remote = null;
    this.audioManager.setSoundEnabled(this.settings.get('sound'));
    this.layout = null;
    applyLayout(this, this.settings.get('layout'));
    this.applyMotion();
    this.inputHandler = new InputHandler(this, elements);
    this.isLocked = () => (
      elements.promo.style.display === 'flex' ||
      this.dialogManager.cardOpen ||
      (elements.warnDlg && elements.warnDlg.style.display === 'flex') ||
      this.isSliding || this.revealing || this.puzzles.busy || this.opponent.busy
    );
  }

  // The settings, with the layout a player who never chose one should see. At the first
  // visit (nothing saved yet) the device decides, Studio for light or Midnight glass for
  // dark, and that is saved; anyone who has been here before keeps Classic until they choose.
  makeSettings({ firstVisit = false } = {}) {
    const fresh = !this.storage.keys().length;
    const settings = new Settings(this.storage, { layout: fresh ? firstLayout(this.platform.colorScheme()) : 'classic' });
    if (firstVisit && fresh && !settings.layoutChosen) settings.set('layout', settings.get('layout'));
    return settings;
  }

  // ---------- Who is playing (js/opponents/README.md) ----------

  /** The other player: the remote one online, the computer, or nobody (two players here). */
  get opponent() { return this.remote || (this.bot.active ? this.bot : this.local); }
  /** The side the player at this device plays: 'w' or 'b', or null for both (or, online, a spectator). */
  get localSide() { return this.opponent.localSide; }
  /** May the player here act for `side` (move, slide, choose a piece, claim)? */
  mayAct(side = this.toMove) { return this.opponent.mayAct(side); }
  /** Who plays a side, in words: "White", or a player's name online. */
  sideName(c) { return this.opponent.sideName(c); }
  /** The players and the kind of game, for the text record (online only; else the record's defaults). */
  recordTags() { return this.remote ? this.remote.recordTags() : {}; }

  // ---------- The host's hooks ----------

  /** Listens for an event: 'new-game-request', 'rematch', 'over', 'left'. Returns a function that stops listening. */
  on(event, fn) {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event).add(fn);
    return () => this.listeners.get(event).delete(fn);
  }
  /** Tells the host's listeners; returns true if anyone was listening. */
  emit(event, data) {
    const set = this.listeners.get(event);
    if (!set || !set.size) return false;
    for (const fn of [...set]) fn(data);
    return true;
  }

  /**
   * Changes the Menu: fn(items, context) returns the items to show. Items are
   * { id, label, onClick, primary?, keepOpen? }; context says what is on: { online, playing,
   * replay, puzzle, over, spectator }. Returns a function that undoes it. (js/Menu.js lists the ids.)
   */
  customizeMenu(fn) {
    this.menuCustomizers.push(fn);
    return () => { this.menuCustomizers = this.menuCustomizers.filter(f => f !== fn); };
  }

  /**
   * A game against the computer that the host runs (the Reddit app's daily challenge):
   *   match     the game to play on: a Match from its starting position, or one resumed
   *   side      the computer's colour
   *   level     the computer's exact level (Bot.exact): its server can replay every reply
   *   onAction  called with the Match after every action, so the host can keep it
   * The game is never saved as this device's own, and takebacks are off. The end comes as
   * usual ('game-end'); the host's end-card extras say what it scored.
   */
  startHosted({ match, side, level, onAction = null }) {
    this.dialogManager.closeCard();
    this.promotionManager.cancel();
    this.newMatch(null, { position: match.start, rules: match.rules }); // leaves any online game or puzzle
    this.replay = null;
    this.revealing = false;
    this.bot.start(null, side, { exact: level });
    this.hosted = { onAction };
    this.setFlipped(side === 'w');
    this.resumeMatch(match);
    if (this.over) this.announceResult(); else this.opponent.wake();
  }

  /** Plays a game through the host's session (js/opponents/README.md): the board follows the server. */
  startOnline(session) {
    this.hosted = null;
    if (this.remote) this.detachRemote();
    this.bot.opponent = null; // a saved game against the computer stays saved (not stop(), which forgets it)
    this.bot.cancel();
    this.puzzles.leave();
    this.dialogManager.closeCard();
    this.promotionManager.cancel();
    this.replay = null;
    this.revealing = false;
    this.pending = null;
    this.gapSelected = false;
    this.remote = new Remote(this, session);
    this.remote.start();
    return this.remote;
  }

  /** Stops following the online game; the board stays as it was, not playable. The host shows what comes next. */
  leaveOnline() {
    if (!this.remote) return;
    this.detachRemote();
    this.gapSelected = false;
    this.replay = null;
    this.pending = null;
    this.sel = null;
    this.selMoves = [];
    this.setFlipped(false);
    this.dialogManager.closeCard();
    this.redraw();
    this.emit('left');
  }

  detachRemote() {
    if (!this.remote) return;
    this.remote.detach();
    this.remote = null;
    updatePlayerRows(this);
  }

  // ---------- What the rest of the page reads ----------

  /** The position the board should show. */
  get viewPosition() {
    if (this.replay) return this.replay.positions[this.replay.index];
    return this.pending || this.match.position;
  }
  get toMove() { return this.match.toMove; }
  get over() { return this.match.over; }
  /** 'w' or 'b' once someone has won, else null. */
  get winner() { return this.match.result ? this.match.result.winner : null; }
  /** True once the game has ended in a draw. */
  get draw() { return !!this.match.result && this.match.result.winner === null; }
  /** Why the game was drawn (see Match), or null. */
  get drawReason() { return this.draw ? this.match.result.reason : null; }
  /** True when the game was won by a checkmating slide. */
  get wonBySlide() { return !!this.match.result && this.match.result.reason === 'checkmate' && this.match.result.bySlide; }
  /** The square { r, c } of the king in check, or null. */
  get check() {
    const pos = this.viewPosition;
    if (!pos.toMove || !inCheck(pos, pos.toMove)) return null;
    const k = kingSquare(pos, pos.toMove);
    return { r: k >> 3, c: k & 7 };
  }
  /** True while a game is being played (not over, not a replay, not starting up). */
  get playing() { return this.gapSelected && !this.replay && !this.over; }
  /** True until the first slide on this device: the gap then says "SLIDE". */
  get slideHint() { return this.playing && !this.storage.get('slid'); }

  redraw() {
    this.renderer.drawBoard(this);
    this.renderer.setPhaseText(this);
    updatePlayerRows(this);
    this.updateCapturedPiecesDisplay();
    this.updateClaimButton();
    this.updateProgressLine();
    this.updateControls();
    this.updateReplayBar();
  }

  // ---------- Move or slide ----------

  // The Move | Slide switch (tapping the gap does the same)
  setMode(mode) {
    if (!this.playing || this.isLocked() || this.pending || !this.mayAct(this.toMove)) return;
    this.mode = mode;
    this.sel = null;
    this.selMoves = [];
    this.slidePreview = null;
    this.redraw();
  }

  // The switch shows the mode; Take back shows only when takebacks are allowed.
  // On the other player's turn online (or watching), the switch is off. While the computer
  // thinks it stays as it is: the board simply waits.
  updateControls() {
    const { modeMove, modeSlide, takeBack } = this.elements;
    const off = !this.playing || (!this.mayAct(this.toMove) && !this.opponent.busy);
    for (const [el, mode] of [[modeMove, STRINGS.MODE_MOVE], [modeSlide, STRINGS.MODE_SLIDE]]) {
      if (!el) continue;
      el.setAttribute('aria-pressed', String(this.playing && this.mode === mode));
      el.disabled = off;
    }
    if (takeBack) {
      takeBack.style.display = this.settings.get('takebacks') && !this.puzzles.current && this.opponent.canTakeBack ? '' : 'none';
      takeBack.disabled = !this.playing || !this.match.actions.length;
    }
    // Moves: open or folded, with the number of actions played
    const { movesBtn, movesCount, movesBox, app } = this.elements;
    if (movesBtn) movesBtn.setAttribute('aria-expanded', String(this.movesOpen));
    if (movesCount) movesCount.textContent = this.match.actions.length ? String(this.match.actions.length) : '';
    if (movesBox) movesBox.hidden = !this.movesOpen;
    if (app && app.classList) app.classList.toggle('moves-open', this.movesOpen);
    this.updatePuzzleBar();
  }

  // The puzzle bar: the puzzle's name, Hint (only while one is available), Solution (after
  // three misses) and the way back to the puzzles
  updatePuzzleBar() {
    const { puzzleBar, puzzleTitle, puzzleHint, puzzleSolution, puzzleRetry, puzzleRestart } = this.elements;
    if (!puzzleBar) return;
    const c = this.puzzles.current;
    puzzleBar.hidden = !c;
    if (!c) return;
    if (puzzleTitle) puzzleTitle.textContent = c.daily ? `Daily puzzle #${c.daily} · ${c.puzzle.title}` : c.puzzle.title;
    if (puzzleHint) puzzleHint.hidden = !this.puzzles.hintAvailable;
    if (puzzleSolution) puzzleSolution.hidden = !this.puzzles.solutionAvailable;
    if (puzzleRetry) puzzleRetry.hidden = !(c.waiting || c.offLine) || c.solved;
    // Restart: once there is anything to undo
    if (puzzleRestart) puzzleRestart.hidden = !this.match.actions.length;
  }

  // Opens or folds the move list (remembered on this device)
  toggleMoves(open = !this.movesOpen) {
    this.movesOpen = open;
    this.storage.set('movesOpen', open ? '1' : '0');
    this.updateControls();
    if (open) this.notation.refresh(); // and scroll to the newest action
  }

  // The other player's piece was tapped: the status line says whose turn it is
  nudge() {
    // In a puzzle the note stays until the next tap (some players read slowly)
    if (this.puzzles.current) { this.bannerNote = `You're playing ${this.colourName(this.puzzles.current.player)} in this puzzle.`; return; }
    this.bannerNote = this.opponent.nudgeText(); // "two players, one device" only where that is so
    clearTimeout(this.nudgeTimer);
    this.nudgeTimer = setTimeout(() => { this.bannerNote = null; this.renderer.setPhaseText(this); }, 2400);
    if (this.nudgeTimer && this.nudgeTimer.unref) this.nudgeTimer.unref();
  }

  // A slide the rules forbid was tapped: say why. For a slide that would expose the king,
  // also show for a moment where the blocks would go and the line of the check.
  refuseSlide(option) {
    this.audioManager.playRefusal();
    // In a puzzle, the reason goes in the status line and stays until the next tap
    const say = (text, ms) => { if (this.puzzles.current) this.bannerNote = text; else this.dialogManager.toast(text, ms); };
    if (option.status === 'ko') {
      say(STRINGS.REFUSAL_KO, 3200);
      this.redraw();
      return;
    }
    const pos = this.match.position, me = pos.toMove;
    const after = previewBeforePromotion(pos, { type: 'slide', origin: option.origin, gap: option.gap });
    const preview = { origin: option.origin, gap: option.gap, refused: true, line: null };
    if (option.status === 'check') {
      const king = kingSquare(after, me);
      const from = attackers(after, king, me === 'w' ? 'b' : 'w')[0];
      if (from !== undefined) preview.line = { from, to: king };
      say('That slide would leave your king in check.', 3200);
    } else {
      say('That slide would promote a pawn, and one of the pieces it could become would check your king.', 4500);
    }
    this.slidePreview = preview;
    this.redraw();
    if (this.puzzles.current) return; // the next tap clears it
    const timer = setTimeout(() => { if (this.slidePreview === preview) { this.slidePreview = null; this.redraw(); } }, 1400);
    if (timer && timer.unref) timer.unref();
  }

  // ---------- Playing ----------

  // The player tapped a destination for the selected piece. Returns false if that isn't
  // a legal move; otherwise the move is played (after the promotion choice, if any).
  tryMakeMove(from, to) {
    if (this.over || this.pending) return false;
    const f = from.r * 8 + from.c, t = to.r * 8 + to.c;
    const options = this.match.legal.filter(a => a.type === 'move' && a.from === f && a.to === t);
    if (!options.length) return false;
    if (options.length === 1) {
      this.confirmThen(options, () => this.commit(options[0]), () => this.clearSelection());
      return true;
    }
    // A promotion: one option per piece. Show the pawn on its last rank while its owner chooses.
    const owner = this.toMove;
    this.pending = previewBeforePromotion(this.match.position, options[0]);
    this.sel = null;
    this.selMoves = [];
    this.redraw();
    this.promotionManager.ask([{ r: to.r, c: to.c, color: owner }], ([piece]) => {
      const chosen = options.find(a => a.promo === piece);
      this.confirmThen([chosen], () => { this.pending = null; this.commit(chosen); },
        () => { this.pending = null; this.clearSelection(); });
    });
    return true;
  }

  // ---------- Warnings before a drawing action ----------

  // If any of these actions would end the game in a draw, or let the opponent claim one,
  // FOR A REASON THE BOARD DOESN'T SHOW, returns a sentence saying so; otherwise null.
  //
  // The rule for every assist in this game: show bookkeeping, never tactics.
  //   Bookkeeping is what only the game's history knows: how often a position has occurred
  //   (hard to see here, since different tiles can make the same position) and how many
  //   quiet turns have passed. Those are warned about.
  //   Tactics is anything a player can see by reading the board, such as stalemate or a
  //   capture that leaves too little material to mate. Steering an opponent into those is
  //   part of the game, so they are never warned about.
  //
  // `options` are the versions of one action that differ only in a promotion choice. A
  // promotion resets the quiet-turn count and creates a position that can't have occurred
  // before, so it never triggers a warning.
  drawWarning(options) {
    const them = this.toMove === 'w' ? 'Black' : 'White';
    const quiet = 'turns each will have passed without a capture, a pawn move or a promotion';
    const describe = (p) => {
      if (p.result) {
        if (p.result.reason === 'fivefold repetition') return 'This repeats the position for the fifth time. The game would end in a draw.';
        if (p.result.reason === '75-move rule') return `After this, 75 ${quiet}. The game would end in a draw.`;
        return null; // a win, or a draw the board itself shows (stalemate, insufficient material)
      }
      if (p.claims.includes('threefold repetition')) return `This repeats the position for the third time. ${them} could then claim a draw.`;
      if (p.claims.includes('50-move rule')) return `After this, 50 ${quiet}. ${them} could then claim a draw.`;
      return null;
    };
    return options.map(a => describe(this.match.preview(a))).find(Boolean) || null;
  }

  // Runs `proceed` at once, or after the player confirms if the action would draw.
  confirmThen(options, proceed, cancel = () => {}) {
    const warning = this.drawWarning(options);
    if (!warning) { proceed(); return; }
    this.dialogManager.showWarning(warning, proceed, cancel);
  }

  // The player tapped a legal slide: warn first if needed, then animate and play it.
  // `animate(done)` runs the slide animation and calls done() at the end.
  confirmSlide(sr, sc, animate) {
    const origin = sr * 4 + sc;
    const options = this.match.legal.filter(a => a.type === 'slide' && a.origin === origin);
    if (!options.length) return;
    this.confirmThen(options, () => animate(() => this.executeSlide(sr, sc)), () => this.clearSelection());
  }

  clearSelection() {
    this.sel = null;
    this.selMoves = [];
    this.slidePreview = null;
    this.mode = STRINGS.MODE_MOVE;
    this.redraw();
  }

  // Plays the slide that pushes block (sr, sc) toward the gap. The caller has already
  // checked it is legal and run the animation.
  executeSlide(sr, sc) {
    if (this.over || this.pending) return false;
    const origin = sr * 4 + sc;
    const options = this.match.legal.filter(a => a.type === 'slide' && a.origin === origin);
    if (!options.length) return false;
    if (!options[0].promos) {
      this.commit(options[0]);
      return true;
    }
    // The slide carries pawns to their last rank. Each promotes at once, and the pawn's
    // OWNER chooses the piece, even when the opponent made the slide. Legality already
    // covered every possible choice, so no choice can be refused.
    this.pending = previewBeforePromotion(this.match.position, options[0]);
    const pawns = pawnsToPromote(this.pending.squares).map(sq => ({ r: sq >> 3, c: sq & 7, color: this.pending.squares[sq].c }));
    this.redraw();
    // In a puzzle the game plays the opponent: it chooses for their pawns, and asks the
    // player only about the player's own
    const mover = this.toMove;
    if (this.puzzles.current && pawns.some(p => p.color !== mover)) {
      const own = pawns.filter(p => p.color === mover);
      const finish = (ownPieces) => { this.pending = null; this.commit(this.puzzles.pickPromotion(options, pawns, mover, ownPieces)); };
      if (own.length) this.promotionManager.ask(own, finish); else finish([]);
      return true;
    }
    // Against an opponent (the computer, or a player online), it chooses for its own pawns:
    // the computer at once, a player online on their own device (the slide waits till then)
    if (pawns.some(p => !this.mayAct(p.color))) {
      const own = pawns.filter(p => p.color === mover);
      const finish = (ownPieces) => {
        const chosen = this.opponent.promoteFor({ options, pawns, mover, ownPieces });
        if (chosen) { this.pending = null; this.commit(chosen); }
      };
      if (own.length) this.promotionManager.ask(own, finish); else finish([]);
      return true;
    }
    this.promotionManager.ask(pawns, (pieces) => {
      this.pending = null;
      this.commit(options.find(a => a.promos.join() === pieces.join()));
    });
    return true;
  }

  // An action typed in the move box. Returns a message to show under the box ('' if the
  // action was taken).
  playTyped(text) {
    if (this.replay) return 'This is a replay. Start a new game to play.';
    if (!this.playing) return this.over ? 'The game is over.' : 'Start a game first.';
    if (this.isLocked() || this.pending) return 'Finish the current choice first.';
    if (!this.mayAct(this.toMove)) return this.localSide ? 'It\'s not your turn.' : 'You\'re watching this game.';
    if (this.puzzles.current && this.puzzles.current.waiting) this.puzzles.retry(); // typing after a verdict is trying again
    const found = matchTyped(this.match.position, text, this.match.rules, this.match.legal);
    if (found.action) { this.playAction(found.action); return ''; }
    if (found.needsPiece) {
      // A promotion typed without its piece: ask, exactly as a tap would
      const a = found.actions[0];
      if (a.type === 'move') this.tryMakeMove({ r: a.from >> 3, c: a.from & 7 }, { r: a.to >> 3, c: a.to & 7 });
      else this.confirmSlide(a.origin >> 2, a.origin & 3, done => this.animateSlide(a.origin >> 2, a.origin & 3, done));
      return '';
    }
    if (found.candidates) return `${found.error} Did you mean ${found.candidates.join(' or ')}?`;
    return found.error;
  }

  // Plays a fully described legal action (from the move box): warn if needed, animate a slide.
  playAction(action) {
    this.sel = null;
    this.selMoves = [];
    if (action.type === 'move') {
      this.confirmThen([action], () => this.commit(action));
      return;
    }
    const { origin } = action;
    this.confirmThen([action], () => this.animateSlide(origin >> 2, origin & 3, () => this.commit(action)));
  }

  animateSlide(sr, sc, done) {
    const chain = this.moveGenerator.determineSlideChain(sr, sc);
    this.renderer.animateMultiSlide(chain, done);
  }

  // Plays a legal action and updates everything on the page that follows from it.
  commit(action) {
    const before = this.match.position;
    const played = this.match.play(action);
    const after = this.match.position;

    const mover = before.toMove;
    const victim = this.noteAction(before, played);
    if (played.type === 'move') this.audioManager.playMove({ capture: !!victim, castle: !!played.castle });
    else if (!this.storage.get('slid')) this.storage.set('slid', '1'); // the gap no longer needs to say "SLIDE"
    this.mode = STRINGS.MODE_MOVE;
    this.sel = null;
    this.selMoves = [];
    this.slidePreview = null;
    this.bannerNote = null;

    const check = inCheck(after, after.toMove);
    this.notation.refresh();
    this.save();

    if (this.match.over) this.announceResult();
    else if (check) this.audioManager.playCheck(); // a bright accent on top of the action's own sound
    this.redraw();

    if (played.type === 'move') {
      // The piece glides in; the rook too in castling; a captured piece fades
      const victimSq = played.ep ? played.to + (mover === 'w' ? 8 : -8) : played.to;
      this.renderer.animateMove({
        from: played.from, to: played.to,
        rookFrom: played.castle ? played.castle.rookFrom : undefined, rookTo: played.castle ? played.castle.rookTo : undefined,
        victim: victim ? { piece: victim, sq: victimSq } : null,
      });
    } else {
      // A slide that gives check: show the line it opened, from each attacker to the king
      if (check) {
        const king = kingSquare(after, after.toMove);
        this.renderer.flashLines(attackers(after, king, mover).map(from => ({ from, to: king })));
      }
      // The first time ko restricts a player in a game, say so once
      if (!this.match.over && !this.koExplained && !this.puzzles.current && slideOptions(after, this.match.rules).some(s => s.status === 'ko')) {
        this.koExplained = true;
        this.dialogManager.toast(`Ko: ${this.sideName(after.toMove)} can't push those blocks straight back this turn.`, 3500);
      }
    }
    this.announce(mover, played, check);
    this.puzzles.afterAction(played, mover);
    // The host of its own game hears of it first, then the opponent: the computer's turn, or
    // the player's action sent online
    if (this.hosted && this.hosted.onAction) this.hosted.onAction(this.match, played);
    this.opponent.afterAction(played, mover, before);
  }

  // Says the action in words, for screen readers: "White slid block e5 to e3. Check."
  announce(mover, played, check) {
    const el = this.elements.announce;
    if (!el) return;
    const text = this.notation.texts[this.notation.texts.length - 1] || '';
    let said = played.type === 'slide' && !played.promos
      ? `${this.sideName(mover)} slid block ${blockName(played.origin)} to ${blockName(played.gap)}.`
      : `${this.sideName(mover)} played ${text.replace(/[+#]$/, '')}.`;
    if (this.match.over) said += ' ' + this.dialogManager.resultTitle() + '.';
    else if (check) said += ' Check.';
    el.textContent = said;
  }

  // Take back (a setting, off by default): removes the last turn from the game and its
  // record, restoring everything that depends on the history: ko, castling and en passant
  // rights, and the count of repeated positions.
  takeBack() {
    if (!this.settings.get('takebacks') || !this.opponent.canTakeBack || !this.playing || this.isLocked() || this.pending || !this.match.actions.length) return;
    const old = this.match;
    // Against the computer, Undo goes back to the player's own turn: the computer's reply
    // and the player's move both come off (or just the one, at the very start)
    const bot = this.opponent.kind === 'bot';
    let drop = 1;
    if (bot) drop = old.toMove === this.localSide ? Math.min(2, old.actions.length) : 1;
    if (bot && old.actions.length - drop < 0) return;
    const match = new Match({ gap: old.startGap || 'e3', rules: old.rules, position: old.startGap ? null : old.start });
    for (const a of old.actions.slice(0, -drop)) match.play(a);
    this.resumeMatch(match);
    this.save();
    this.dialogManager.toast(drop === 2 ? 'Took back your move and the reply.' : 'Took back the last turn.');
    this.opponent.wake(); // if that left it the computer's turn (it moved first)
  }

  // Records what the board shows about an action: the last-action highlight and the
  // captured piece. Returns the captured piece, if any.
  noteAction(before, a) {
    if (a.type === 'move') {
      const mover = before.squares[a.from].c;
      const victim = before.squares[a.to] || (a.ep ? before.squares[a.to + (mover === 'w' ? 8 : -8)] : null);
      if (victim) this.capturedPieces[mover].push({ t: victim.t, c: victim.c });
      this.lastMove = { from: { r: a.from >> 3, c: a.from & 7 }, to: { r: a.to >> 3, c: a.to & 7 }, castle: !!a.castle };
      this.lastMoveSlide = null;
      return victim;
    }
    this.lastMove = null;
    this.lastMoveSlide = { sr: a.origin >> 2, sc: a.origin & 3, originalGap: { sr: a.gap >> 2, sc: a.gap & 3 } };
    return null;
  }

  // Rebuilds the last-action highlight and the captured pieces from the game's record, for
  // a resumed game or a replay. `upto`: how many actions to count (default: all).
  rebuildFromRecord(match, upto = match.actions.length) {
    this.capturedPieces = { w: [], b: [] };
    this.lastMove = null;
    this.lastMoveSlide = null;
    let pos = match.start;
    for (const a of match.actions.slice(0, upto)) {
      this.noteAction(pos, a);
      pos = apply(pos, a, match.rules);
    }
  }

  // The game has just ended, by any route: write the result and tell the players.
  announceResult() {
    this.notation.refresh();
    if (this.puzzles.current) return; // a puzzle has its own ending
    this.save();
    this.keepInHistory();
    this.dialogManager.showResult();
    this.audioManager.playEnd(this.opponent.outcome()); // a win or a loss sound, if the set has one
    this.emit('game-end', { result: this.match.result });
  }

  // ---------- Draws and resigning ----------

  // "Claim draw" is offered only while a claim is available to the side to move, and only
  // to the player who plays that side (while the computer thinks, it stays as it was)
  get claims() { return this.playing && (this.mayAct(this.toMove) || this.opponent.busy) ? this.match.claims() : []; }

  updateClaimButton() {
    const button = this.elements.claimDraw;
    if (!button) return;
    const claims = this.claims;
    button.style.display = claims.length ? '' : 'none';
    if (claims.length) button.textContent = `Claim draw: ${claims[0]}`;
  }

  // In the status line, under the main text: the count toward the 50-move rule once it is
  // in sight (40 turns each without a capture, pawn move or promotion)
  updateProgressLine() {
    const el = this.elements.progressLine;
    if (!el) return;
    const quiet = Math.floor(this.match.position.halfmove / 2);
    el.textContent = this.playing && quiet >= 40 ? `Moves without progress: ${quiet} / 50` : '';
  }

  claimDraw() {
    const claims = this.match.claims();
    if (!claims.length || this.isLocked() || !this.playing || !this.mayAct(this.toMove)) return;
    if (this.remote) { this.remote.claimDraw(claims[0]); return; } // the server ends it
    this.match.claimDraw(claims[0]);
    this.announceResult();
    this.redraw();
  }

  colourName(c) { return colourName(c); }

  // The player to move resigns, after confirming (online, either player, on either turn;
  // against the computer, the player, even while it thinks)
  resign() {
    if (!this.playing || !this.opponent.mayResign) return;
    if (this.remote) { this.remote.resign(); return; }
    const me = this.localSide || this.toMove;
    this.dialogManager.showCard({
      kind: 'confirm-resign',
      title: `Resign as ${this.colourName(me)}?`,
      buttons: [
        { label: 'Resign', primary: true, onClick: () => { this.match.resign(me); this.announceResult(); this.redraw(); } },
        { label: 'Cancel' },
      ],
      onDismiss: () => {},
    });
  }

  // A draw offer: on this device it is handed to the other player to answer; the computer
  // answers at once; online it goes to the other player's device
  offerDraw() {
    if (!this.playing || !this.opponent.mayResign) return;
    this.opponent.offerDraw();
  }

  // ---------- Past games (kept in this browser only: js/Archive.js) ----------

  keepInHistory() {
    if (this.replay || !this.gapSelected) return;
    const who = this.opponent.archiveNames(); // null: not kept (watched online, or aborted)
    if (who) this.archive.add(this.match, { ...who, build: 'v' + VERSION });
  }

  // One line for a past game: when, against whom, how it ended, how long
  pastGameLabel(g) {
    const d = new Date(g.when);
    const date = isNaN(d) ? '' : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    const vs = g.mode === 'vs computer' || g.mode === 'online' ? `vs ${(g.white === 'You' ? g.black : g.white).replace(' (computer)', '')}` : '2 players';
    const youAre = g.white === 'You' ? 'w' : g.black === 'You' ? 'b' : null;
    const winner = g.result === '1-0' ? 'w' : g.result === '0-1' ? 'b' : null;
    const outcome = !winner ? 'Draw' : youAre ? (winner === youAre ? 'You won' : 'You lost') : `${this.colourName(winner)} won`;
    return `${date} · ${vs} · ${outcome} · ${Math.ceil(g.plies / 2)} moves`;
  }

  showPastGames() {
    const games = this.archive.list();
    const shown = games.slice(0, 15);
    this.dialogManager.showCard({
      kind: 'past-games',
      title: 'Past games',
      message: games.length
        ? `Your last ${games.length === 1 ? 'game' : `${games.length} games`}, kept in this browser only. Tap one to replay it${games.length > shown.length ? ` (the newest ${shown.length} are listed)` : ''}.`
        : 'Finished games are kept here, in this browser only. None yet.',
      buttons: [
        ...shown.map(g => ({ label: this.pastGameLabel(g), onClick: () => this.openReplay(g.game) })),
        ...(games.length ? [
          { label: `Download all (${games.length})`, keepOpen: true, onClick: () => this.downloadPastGames() },
          { label: 'Clear history', onClick: () => this.confirmClearHistory() },
        ] : []),
        { label: 'Close' },
      ],
      onDismiss: () => {},
    });
  }

  // Every kept game as one text file of records, for studying them elsewhere
  downloadPastGames() {
    const text = this.archive.exportText();
    try {
      const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `sliding-chess-games-${new Date().toISOString().slice(0, 10)}.txt`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
      this.copyText(text, 'Past games');
    }
  }

  confirmClearHistory() {
    this.dialogManager.showCard({
      kind: 'confirm-clear',
      title: 'Clear your past games?',
      message: "They are kept only in this browser, so they can't be brought back.",
      buttons: [
        { label: 'Clear', primary: true, onClick: () => { this.archive.clear(); this.dialogManager.toast('Past games cleared.'); } },
        { label: 'Cancel', onClick: () => this.showPastGames() },
      ],
      onDismiss: () => {},
    });
  }

  // ---------- The menu ----------

  // What it offers is listed in js/Menu.js; the host may change the list (customizeMenu).
  // (Online, a promoting slide waiting for the other player's choice doesn't close it.)
  showMenu() {
    if (this.isSliding || this.revealing || (this.pending && !(this.remote && this.remote.pendingSlide))) return;
    let items = menuItems(this);
    const context = menuContext(this);
    for (const fn of this.menuCustomizers) items = fn(items, context) || items;
    this.dialogManager.showCard({ kind: 'menu', title: 'Menu', buttons: items, onDismiss: () => {} });
  }

  // ---------- Settings ----------

  // Preferences, saved by the host (in this browser, on the web). (Rules are not settings:
  // they belong to the New game card.)
  showSettings() {
    const s = this.settings;
    const body = document.createElement('div');
    body.className = 'settings';
    const row = (label, control) => {
      const line = document.createElement('label');
      line.className = 'setting';
      const text = document.createElement('span');
      text.textContent = label;
      line.appendChild(text);
      line.appendChild(control);
      body.appendChild(line);
    };
    const toggle = (key, label) => {
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = !!s.get(key);
      box.onchange = () => this.applySetting(key, !!box.checked);
      row(label, box);
    };
    const choice = (key, label, options) => {
      const select = document.createElement('select');
      for (const [value, text] of options) {
        const option = document.createElement('option');
        option.value = value;
        option.textContent = text;
        select.appendChild(option);
      }
      select.value = s.get(key);
      select.onchange = () => this.applySetting(key, select.value);
      row(label, select);
    };
    choice('pieceSet', 'Piece set', [['standard', 'Standard'], ['bold', 'Bold (high visibility)']]);
    toggle('sound', 'Sound');
    choice('animation', 'Animation', [['normal', 'Normal'], ['fast', 'Fast'], ['off', 'Off']]);
    choice('confirmSlides', 'Confirm slides', [['multi', 'Multi-slides only'], ['all', 'All slides'], ['off', 'Off']]);
    toggle('blockNames', 'Show block names');
    toggle('rights', 'Show castling and double-step rights');
    toggle('seams', 'Show block seams');
    toggle('highContrast', 'High-contrast highlights');
    toggle('takebacks', 'Allow takebacks');
    const note = document.createElement('p');
    note.className = 'settings-note';
    note.textContent = 'Your game and settings are saved in this browser.';
    body.appendChild(note);
    this.dialogManager.showCard({
      kind: 'settings',
      title: 'Settings',
      body,
      buttons: [
        { label: 'Done', primary: true },
        { label: 'Clear saved data', onClick: () => this.askClearData() },
      ],
      onDismiss: () => {},
    });
  }

  // Changes a setting and shows the result at once
  applySetting(key, value) {
    this.settings.set(key, value);
    if (key === 'layout') { applyLayout(this, value, { animate: true }); return; }
    if (key === 'animation') this.applyMotion();
    if (key === 'sound') {
      this.audioManager.setSoundEnabled(!!value);
      if (value) this.audioManager.playClick(); // confirms that sound is back on
    }
    this.slidePreview = null;
    this.redraw();
  }

  askClearData() {
    this.dialogManager.showCard({
      kind: 'confirm-clear',
      title: 'Clear saved data?',
      message: 'This removes the saved game, your settings and the first-run tips from this browser.',
      buttons: [
        { label: 'Clear', primary: true, onClick: () => {
          for (const key of ['game', 'settings', 'coachSeen', 'slid']) this.storage.remove(key);
          this.settings = this.makeSettings();
          this.audioManager.setSoundEnabled(this.settings.get('sound'));
          applyLayout(this, this.settings.get('layout'), { animate: true });
          this.applyMotion();
          this.redraw();
          this.dialogManager.toast('Saved data cleared.');
        } },
        { label: 'Cancel' },
      ],
      onDismiss: () => {},
    });
  }

  // ---------- Describe board ----------

  /**
   * The position in words, for players who can't see the board: whose turn it is, check,
   * the gap, which slides ko forbids, the last action, then each block from Black's
   * side to White's, left to right, with its pieces.
   */
  describeBoard() {
    const pos = this.viewPosition, name = c => this.colourName(c);
    const lines = [];
    const looking = this.replay ? `Action ${this.replay.index} of ${this.replay.positions.length - 1}. ` : '';
    if (this.over && (!this.replay || this.replay.index === this.replay.positions.length - 1)) lines.push(looking + this.dialogManager.resultTitle() + '.');
    else lines.push(looking + `${name(pos.toMove)} to move${inCheck(pos, pos.toMove) ? ', in check' : ''}.`);
    lines.push(`The gap is block ${pos.gaps.map(blockName).join(' and ')}.`);
    if (!this.replay && this.playing) {
      const ko = slideOptions(pos, this.match.rules).filter(s => s.status === 'ko').map(s => blockName(s.origin));
      if (ko.length) lines.push(`Ko: ${name(pos.toMove)} can't slide block${ko.length > 1 ? 's' : ''} ${ko.join(', ')} this turn.`);
    }
    const played = this.replay ? this.replay.index : this.match.actions.length;
    if (played > 0) {
      const text = this.notation.texts[played - 1];
      if (text) lines.push(`Last action: ${text}.`);
    }
    const kinds = { k: 'king', q: 'queen', r: 'rook', b: 'bishop', n: 'knight', p: 'pawn' };
    for (let b = 0; b < 16; b++) {
      const label = `Block ${blockName(b)}`;
      if (pos.gaps.includes(b)) { lines.push(`${label}: the gap.`); continue; }
      const top = (b >> 2) * 16 + (b & 3) * 2;
      const pieces = [top, top + 1, top + 8, top + 9].filter(s => pos.squares[s])
        .map(s => `${name(pos.squares[s].c)} ${kinds[pos.squares[s].t]} ${sqName(s)}`);
      lines.push(`${label}: ${pieces.length ? pieces.join(', ') : 'empty'}.`);
    }
    return lines;
  }

  // Shows the description in a card (a screen reader reads it from there too)
  showDescription() {
    const body = document.createElement('div');
    body.className = 'description';
    for (const line of this.describeBoard()) {
      const p = document.createElement('p');
      p.textContent = line;
      body.appendChild(p);
    }
    this.dialogManager.showCard({ kind: 'describe', title: 'The board', body, buttons: [{ label: 'Close', primary: true }], onDismiss: () => {} });
  }

  // ---------- Bug reports ----------

  /**
   * A link that opens a new GitHub issue with the game filled in: its replay link and its
   * text record, so the report shows exactly what happened. The player sees it all before
   * sending, and sends it themselves.
   */
  bugReportURL() {
    const parts = ['**What happened?**', '', '', '**What should have happened?**', '', ''];
    const hasGame = this.gapSelected || this.replay;
    const tail = `Version: v${VERSION}`;
    const issues = this.platform.links.issues;
    if (!issues) return null; // a host with nowhere to report bugs
    const url = body => `${issues}?title=${encodeURIComponent('Rules bug: ')}&body=${encodeURIComponent(body)}`;
    if (!hasGame) return url([...parts, tail].join('\n'));
    const link = this.platform.links.gameLink ? `Game (open to replay it): ${this.gameLink()}` : `Game: ${encodeGame(this.replay ? this.replay.match : this.match)}`;
    const record = ['<details><summary>Game record</summary>', '', '```', this.notation.fullRecord(), '```', '</details>', ''];
    const full = url([...parts, link, '', ...record, tail].join('\n'));
    // Very long games: the link alone, so the address stays short enough for browsers
    return full.length <= 7500 ? full : url([...parts, link, '', tail].join('\n'));
  }

  reportBug() {
    const url = this.bugReportURL();
    if (url) this.platform.openExternal(url);
  }

  // ---------- Links and text records ----------

  /** The link that replays this game (the host makes it: js/platform/). */
  gameLink() {
    const code = encodeGame(this.replay ? this.replay.match : this.match);
    return this.platform.links.gameLink ? this.platform.links.gameLink(code) : '';
  }

  async copyGameLink() { await this.copyText(this.gameLink(), 'Game link'); }

  /** Where the host can share (the Reddit app): the game, its link and its record. Else the link is copied. */
  async shareGame() {
    const share = this.platform.share;
    const match = this.replay ? this.replay.match : this.match;
    const shared = share && await share({
      kind: 'game', code: encodeGame(match), link: this.platform.links.gameLink ? this.gameLink() : null,
      record: this.notation.fullRecord(), id: this.remote && this.remote.snap ? this.remote.snap.id : null,
    });
    if (shared) return;
    if (this.platform.links.gameLink) await this.copyGameLink(); else await this.copyRecordText();
  }

  // The end card's buttons: Rematch (online, through the server; not after an aborted game),
  // the game's link or Share, and View board
  endCardButtons() {
    const buttons = [];
    const r = this.match.result, remote = this.remote;
    if (!remote) { if (!this.hosted) buttons.push({ label: 'Rematch', primary: true, onClick: () => this.rematch() }); } // the host's own game has none
    else if (remote.side && r && r.reason !== 'aborted' && typeof remote.session.rematch === 'function') buttons.push({ label: 'Rematch', primary: true, onClick: () => remote.rematch() });
    if (this.platform.share) buttons.push({ label: 'Share', keepOpen: true, onClick: () => this.shareGame() });
    else if (this.platform.links.gameLink) buttons.push({ label: 'Copy game link', keepOpen: true, onClick: () => this.copyGameLink() });
    buttons.push({ label: 'View board', onClick: () => {} });
    return buttons;
  }

  // Under the end card's text: the rating change (online, once rated) and the host's extras
  // (game.endCardExtras = () => [elements], such as its share buttons)
  endCardBody() {
    const parts = [];
    const snap = this.remote && this.remote.snap;
    if (snap && snap.ratingChange && snap.status === 'over') {
      const p = document.createElement('p');
      p.className = 'rating-change';
      const signed = d => (d > 0 ? `+${d}` : d < 0 ? `−${-d}` : '±0');
      const side = this.remote.side;
      if (side) {
        const before = Math.round(this.remote.player(side).rating), d = Math.round(snap.ratingChange[side]);
        p.textContent = `Your rating: ${before} → ${before + d} (${signed(d)})`;
      } else {
        p.textContent = `Ratings: ${this.sideName('w')} ${signed(Math.round(snap.ratingChange.w))}, ${this.sideName('b')} ${signed(Math.round(snap.ratingChange.b))}`;
      }
      parts.push(p);
    }
    if (typeof this.endCardExtras === 'function') {
      const extra = this.endCardExtras();
      if (Array.isArray(extra)) parts.push(...extra.filter(Boolean));
    }
    if (!parts.length) return null;
    const box = document.createElement('div');
    box.className = 'end-extras';
    for (const el of parts) box.appendChild(el);
    return box;
  }

  async copyRecordText() { await this.copyText(this.notation.fullRecord(), 'Game record'); }

  // Copies text and says so. If the browser refuses the clipboard, the text is shown in
  // a box to copy by hand.
  async copyText(text, what) {
    let copied = false;
    try { copied = await this.platform.copy(text); } catch (e) { /* refused or unavailable */ }
    if (copied) { this.dialogManager.toast('Copied ✓'); return; }
    const box = document.createElement('textarea');
    box.className = 'copy-box';
    box.readOnly = true;
    box.value = text;
    box.textContent = text;
    const previous = this.dialogManager.card;
    this.dialogManager.showCard({
      kind: 'copy-by-hand',
      title: `${what}: copy it by hand`,
      message: 'Your browser didn\'t allow copying. Select the text below and copy it.',
      body: box,
      buttons: [{ label: 'Done', primary: true, onClick: () => { if (previous && previous.kind === 'end') this.dialogManager.showResult(); } }],
      onDismiss: () => {},
    });
    if (typeof box.select === 'function') box.select();
  }

  // ---------- Saving and resuming ----------

  // Saves the game on this device after every turn (only real games, never replays, and
  // never an online game: the server keeps that)
  save() {
    if (this.replay || !this.gapSelected || this.puzzles.current || this.remote || this.hosted) return; // never over a game with a puzzle
    this.storage.set('game', encodeGame(this.match));
  }

  /** The saved game, if there is an unfinished one with at least one action; else null. */
  savedGame() {
    const code = this.storage.get('game');
    if (!code) return null;
    const { match, error } = decodeGame(code);
    if (!match || error || match.over || !match.actions.length) return null;
    return match;
  }

  // Puts a saved or rebuilt game on the board, ready to play on
  resumeMatch(match) {
    this.match = match;
    this.startGap = match.startGap;
    this.pending = null;
    this.mode = STRINGS.MODE_MOVE;
    this.sel = null;
    this.selMoves = [];
    this.slidePreview = null;
    this.bannerNote = null;
    this.koExplained = false;
    this.rebuildFromRecord(match);
    this.gapSelected = true;
    this.notation.refresh();
    this.redraw();
  }

  // ---------- Starting and restarting ----------

  // A fresh game with the gap at block "e3" or "e5". Not playable until the gap is revealed.
  newMatch(gap, { position = null, rules } = {}) {
    if (this.remote) { this.detachRemote(); this.setFlipped(false); this.emit('left'); } // a game of one's own: the online one is left
    this.hosted = null;
    this.puzzles.leave();
    this.match = position ? new Match({ position, rules }) : new Match({ gap });
    this.startGap = gap;
    this.pending = null;
    this.mode = STRINGS.MODE_MOVE;
    this.sel = null;
    this.selMoves = [];
    this.lastMove = null;
    this.lastMoveSlide = null;
    this.slidePreview = null;
    this.bannerNote = null;
    this.koExplained = false;
    this.capturedPieces = { w: [], b: [] };
    this.dialogManager.closeResult();
    this.notation.reset();
  }

  /** The starting gap, drawn at random with equal chances. */
  drawGap() { return Math.random() < 0.5 ? 'e3' : 'e5'; }

  // The New game card: who's playing, where the gap starts, and Start
  showNewGameCard() {
    this.gapSelected = false;
    this.replay = null;
    const gap = this.drawGap();
    // Behind the card the board is full: the gap appears at the reveal, after Start
    this.newMatch(gap);
    this.revealing = true;
    this.redraw();
    const side = gap === 'e3' ? 'White\'s side' : 'Black\'s side';
    const body = document.createElement('div');
    body.className = 'new-game-body';
    const line = document.createElement('p');
    line.className = 'gap-line';
    line.textContent = `Starting gap: ${gap} (${side}), drawn at random`;
    body.appendChild(line);
    body.appendChild(this.miniMap(gap));
    const online = this.platform.online && typeof this.platform.online.start === 'function' ? this.platform.online : null;
    this.dialogManager.showCard({
      kind: 'new-game',
      // "Two players, one device" is what Start means; a host with online play offers more
      title: online ? 'New game' : 'Two players, one device',
      message: online ? 'Start is for two players on this device. Or play the computer, or someone online.' : 'Playing alone? You control both sides.',
      body,
      buttons: [
        { label: 'Start: White moves first', primary: true, onClick: () => { this.bot.stop(); this.beginGame(gap); } },
        { label: 'Play vs computer', onClick: () => this.showBotCard(gap) },
        // A host that can play online says so (platform.online.start opens its own screens)
        ...(online ? [{ label: 'Play online', onClick: () => online.start(this) }] : []),
        { label: 'Puzzles', onClick: () => this.puzzles.showHome() },
      ],
    });
    this.newGameGap = gap; // for tests and the reveal
  }

  // Against the computer: first the level, then the colour
  // `from`: { position, rules } to play on from a replayed position instead of a new game
  showBotCard(gap, level = null, from = null) {
    const dm = this.dialogManager;
    if (!level) {
      const remembered = this.storage.get('botLevel');
      dm.showCard({
        kind: 'bot-level', title: 'Play vs computer', message: 'How strong?',
        buttons: [
          ...Object.entries(LEVELS).map(([key, L]) => ({ label: `${L.name}: ${LEVEL_ABOUT[key]}`, primary: key === remembered, onClick: () => this.showBotCard(gap, key, from) })),
          { label: 'Back', onClick: () => (from ? this.playFromHere() : this.showNewGameCard()) },
        ],
      });
      return;
    }
    this.storage.set('botLevel', level);
    const begin = side => { this.bot.start(level, side); if (from) this.startFrom(from.position, from.rules); else this.beginGame(gap); };
    const toMove = from ? this.colourName(from.position.toMove) : 'White';
    dm.showCard({
      kind: 'bot-colour', title: `${LEVELS[level].name}: your colour`, message: `${toMove} moves first. If you play Black, the board turns round.`,
      buttons: [
        { label: 'White', primary: true, onClick: () => begin('b') },
        { label: 'Black', onClick: () => begin('w') },
        { label: 'Random', onClick: () => begin(Math.random() < 0.5 ? 'w' : 'b') },
        { label: 'Back', onClick: () => this.showBotCard(gap, null, from) },
      ],
    });
  }

  /** Turns the board round (Black at the bottom) or back, with the players' labels. */
  setFlipped(on) {
    this.renderer.flipped = on;
    const app = this.elements.app;
    if (app && app.classList) app.classList.toggle('flipped', on);
  }

  // A 4×4 map of the blocks with the starting gap marked
  miniMap(gap) {
    const g = blockFromName(gap);
    const map = document.createElement('div');
    map.className = 'mini-map';
    map.setAttribute('role', 'img');
    map.setAttribute('aria-label', `The board as 16 blocks; the gap starts at ${gap}`);
    for (let b = 0; b < 16; b++) {
      const cell = document.createElement('div');
      cell.className = 'mini-block' + (b === g ? ' mini-gap' : '');
      map.appendChild(cell);
    }
    return map;
  }

  // Starts play with the given gap: the gap reveal, then (the first time only) the coach
  beginGame(gap) {
    this.newMatch(gap);
    if (this.bot.active) this.setFlipped(this.bot.opponent.side === 'w');
    this.replay = null;
    this.gapSelected = false;
    this.revealGap(() => {
      this.gapSelected = true;
      this.save();
      this.redraw();
      if (!this.storage.get('coachSeen') && this.opponent.kind === 'local') this.showCoach(0);
      this.opponent.wake(); // the computer moves first if it plays White
    });
  }

  // The board appears full; blocks e3 and e5 pulse once; then the drawn one empties
  revealGap(done) {
    const reduced = typeof window !== 'undefined' && typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const finish = () => {
      this.revealing = false;
      this.redraw();
      this.audioManager.playReveal();
      this.dialogManager.toast('The gap starts here. Either player may slide a block into it.', 3500);
      done();
    };
    if (reduced || !this.renderer.pulseBlocks) { finish(); return; }
    this.revealing = true;
    this.redraw();
    this.renderer.pulseBlocks(['e3', 'e5'], finish);
  }

  // Short cards on the real board, the first time only: three tips, then a choice of look
  showCoach(step) {
    const cards = [
      'Two players, one device. Pass it across when it\'s the other player\'s turn.',
      'The gap blocks lines. Pieces can\'t move or attack through it.',
      'Tap Slide (or the gap) to slide a block into it. The blocks you slide can\'t be pushed back on your opponent\'s next turn.',
      'Choose a look. You can change it any time from the Menu, under Layout.',
    ];
    if (step >= cards.length) { this.storage.set('coachSeen', '1'); return; }
    const last = step + 1 === cards.length;
    this.dialogManager.showCard({
      kind: last ? 'coach-layout' : 'coach',
      title: `${step + 1} of ${cards.length}`,
      message: cards[step],
      body: last ? this.layoutChoices() : null,
      light: true,
      buttons: [{ label: last ? 'Play' : 'Next', primary: true, onClick: () => this.showCoach(step + 1) }],
      onDismiss: () => this.showCoach(step + 1),
    });
  }

  // New game from the menu: confirm first if a game is in progress. Online, the host
  // decides what that means (its 'new-game-request' listener); with none, the game is left.
  askNewGame() {
    if (this.isSliding || this.revealing || (this.pending && !(this.remote && this.remote.pendingSlide))) return;
    if (this.remote) { this.askLeaveOnline(); return; }
    if (this.replay) {
      // Looking back over the game in progress: return to it first. A shared game: leave it.
      const live = this.replay.live;
      this.exitReplay();
      if (!live) return;
    }
    if (this.playing && this.match.actions.length) {
      this.dialogManager.showCard({
        kind: 'confirm-new',
        title: 'Abandon this game?',
        buttons: [
          { label: 'New game', primary: true, onClick: () => this.showNewGameCard() },
          { label: 'Cancel' },
        ],
        onDismiss: () => {},
      });
      return;
    }
    this.showNewGameCard();
  }

  askLeaveOnline() {
    const remote = this.remote;
    if (this.replay && this.replay.live) this.exitReplay();
    if (this.emit('new-game-request', { snapshot: remote.snap })) return;
    const leave = () => { this.leaveOnline(); this.showNewGameCard(); };
    if (!this.playing || !remote.side) { leave(); return; }
    this.dialogManager.showCard({
      kind: 'confirm-leave',
      title: 'Leave this game?',
      message: 'It goes on without you, and your clock keeps running.',
      buttons: [
        { label: 'Leave', primary: true, onClick: leave },
        { label: 'Cancel' },
      ],
      onDismiss: () => {},
    });
  }

  // Rematch from the end card: a new random gap at once, no card (online: asked of the other player)
  rematch() {
    if (this.remote) { this.remote.rematch(); return; }
    this.beginGame(this.drawGap());
  }

  // Kept for older callers: a new game, starting from the New game card
  reset() { this.showNewGameCard(); }

  // ---------- Replays of shared games ----------

  // Opens a game from a link in the replay view, at its final position
  openReplay(code) {
    const { match, error } = decodeGame(code);
    if (!match) {
      this.dialogManager.showCard({
        kind: 'link-error', title: 'This link can\'t be opened', message: error,
        buttons: [{ label: 'New game', primary: true, onClick: () => this.exitReplay() }],
      });
      return false;
    }
    this.dialogManager.closeCard(); // whatever was open belongs to the game being left
    this.puzzles.leave();
    this.hosted = null;
    if (this.remote) { this.detachRemote(); this.setFlipped(false); this.emit('left'); }
    if (this.bot.active) { this.bot.opponent = null; this.bot.cancel(); this.setFlipped(false); }
    const positions = [match.start];
    for (const a of match.actions) positions.push(apply(positions[positions.length - 1], a, match.rules));
    this.match = match;
    this.startGap = match.startGap;
    this.replay = { match, positions, index: positions.length - 1 };
    this.gapSelected = false;
    this.notation.refresh();
    this.replayGo(positions.length - 1);
    if (error) this.dialogManager.toast(error, 5000);
    return true;
  }

  replayGo(index) {
    if (!this.replay) return;
    const r = this.replay;
    r.index = Math.max(0, Math.min(r.positions.length - 1, index));
    this.rebuildFromRecord(r.match, r.index);
    this.notation.refresh();
    this.redraw();
  }

  // An entry in the move list was tapped: show the board as it stood after that action,
  // with the action marked. The game itself is untouched; "Back to game" returns to it.
  // index: how many actions had been played.
  reviewAt(index) {
    if (this.isLocked() || this.pending || (!this.gapSelected && !this.replay)) return;
    if (!this.replay) {
      const match = this.match, positions = [match.start];
      for (const a of match.actions) positions.push(apply(positions[positions.length - 1], a, match.rules));
      this.replay = { match, positions, index, live: true };
      this.mode = STRINGS.MODE_MOVE;
      this.sel = null;
      this.selMoves = [];
      this.slidePreview = null;
    }
    this.replayGo(index);
  }

  // Leaves the replay: back to the game in progress, or (from a shared game) to a new
  // game of one's own
  exitReplay() {
    if (this.replay && this.replay.live) {
      this.replay = null;
      this.rebuildFromRecord(this.match);
      this.notation.refresh();
      this.redraw();
      return;
    }
    this.replay = null;
    this.platform.clearLink();
    this.showNewGameCard();
  }

  updateReplayBar() {
    const bar = this.elements.replayBar;
    if (!bar) return;
    bar.style.display = this.replay ? '' : 'none';
    if (!this.replay || !this.elements.replayStatus) return;
    const r = this.replay, total = r.positions.length - 1;
    const result = r.index === total && r.match.result ? ` · ${this.dialogManager.resultTitle()}` : '';
    this.elements.replayStatus.textContent = `Action ${r.index} of ${total}${result}`;
    if (this.elements.replayExit) this.elements.replayExit.textContent = r.live ? 'Back to game' : 'New game';
    // A past game or a shared one (not the game in progress, which has Undo)
    if (this.elements.replayPlay) this.elements.replayPlay.style.display = r.live ? 'none' : '';
  }

  // ---------- Playing on from a replayed position ----------

  /** From the position the replay shows: a new game, two players or against the computer. */
  playFromHere() {
    if (!this.replay || this.replay.live) return;
    const from = this.replay.positions[this.replay.index];
    if (positionStatus(from, this.replay.match.rules).over) {
      this.dialogManager.toast('The game is over at this point. Step back to play on from earlier.', 3500);
      return;
    }
    this.dialogManager.showCard({
      kind: 'play-from-here',
      title: 'Play from here',
      message: `A new game from this position, ${this.colourName(from.toMove)} to move.`,
      buttons: [
        { label: 'Two players', primary: true, onClick: () => { this.bot.stop(); this.startFrom(from, this.replay.match.rules); } },
        { label: 'Play vs computer', onClick: () => this.showBotCard(null, null, { position: from, rules: this.replay.match.rules }) },
        { label: 'Back' },
      ],
    });
  }

  /** Starts a new game from a position (the computer, if chosen, already set). */
  startFrom(position, rules) {
    this.newMatch(null, { position, rules });
    this.replay = null;
    this.platform.clearLink(); // leave the replay link
    this.setFlipped(this.bot.active && this.bot.opponent.side === 'w');
    this.resumeMatch(this.match);
    this.save();
    this.dialogManager.toast(`${this.colourName(position.toMove)} to move.`);
    this.opponent.wake(); // the computer moves first if it is its turn
  }

  // ---------- Captured pieces ----------

  // Each player's row shows the pieces they have captured, most valuable first
  updateCapturedPiecesDisplay() {
    const order = 'qrbnp';
    for (const [color, container] of [['b', this.elements.capturedBlack], ['w', this.elements.capturedWhite]]) {
      if (!container) continue;
      const pieces = [...this.capturedPieces[color]].sort((x, y) => order.indexOf(x.t) - order.indexOf(y.t));
      const icons = pieces.map((p, i) => {
        const icon = pieceIcon(p, this.renderer.set);
        if (i && pieces[i - 1].t !== p.t) icon.setAttribute('class', 'piece-icon new-kind');
        return icon;
      });
      if (container.replaceChildren) container.replaceChildren(...icons);
    }
    this.updateLayoutExtras();
  }

  // The page's own motion (fades, panels) follows the Animation setting: the stylesheets
  // scale their durations by --motion (1, 0.5 or 0)
  applyMotion() {
    const root = typeof document !== 'undefined' ? document.documentElement : null;
    if (root && root.style && root.style.setProperty) root.style.setProperty('--motion', String(this.settings.speed));
    if (root && root.dataset) root.dataset.motion = this.settings.get('animation');
  }

  // ---------- Layouts ----------

  /** The layouts as a list to choose from: each a button with a small picture of its look. */
  layoutChoices(onChoose) {
    const list = document.createElement('div');
    list.className = 'layout-list';
    const current = this.settings.get('layout');
    for (const l of LAYOUTS) {
      const b = document.createElement('button');
      b.className = 'btn layout-choice' + (l.id === current ? ' current' : '');
      b.setAttribute('aria-pressed', String(l.id === current));
      b.setAttribute('data-layout', l.id);
      const swatch = document.createElement('span');
      swatch.className = 'layout-swatch';
      swatch.setAttribute('aria-hidden', 'true');
      // The swatch's colours come from the layout's own description (js/layouts/<id>.js)
      if (l.swatch && swatch.style && swatch.style.setProperty) {
        for (const [key, value] of Object.entries(l.swatch)) swatch.style.setProperty(`--sw-${key}`, value);
      }
      const words = document.createElement('span');
      words.className = 'layout-words';
      const name = document.createElement('strong');
      name.textContent = l.name;
      const about = document.createElement('span');
      about.textContent = l.about;
      words.appendChild(name);
      words.appendChild(about);
      b.appendChild(swatch);
      b.appendChild(words);
      b.onclick = () => {
        this.audioManager.playClick();
        this.chooseLayout(l.id);
        for (const other of list.children) { const on = other === b; other.classList.toggle('current', on); other.setAttribute('aria-pressed', String(on)); }
        if (onChoose) onChoose(l.id);
      };
      list.appendChild(b);
    }
    return list;
  }

  chooseLayout(id) {
    if (this.settings.get('layout') === id) return;
    this.settings.set('layout', id);
    applyLayout(this, id, { animate: true });
  }

  showLayouts() {
    this.dialogManager.showCard({
      kind: 'layouts',
      title: 'Layout',
      message: 'How the game looks and where everything is. Every layout plays the same game.',
      body: this.layoutChoices(),
      buttons: [{ label: 'Done', primary: true }],
      onDismiss: () => {},
    });
  }

  // What some layouts show at a glance (js/Layouts.js; Classic hides them): each player's
  // material lead ("+3"), which side is to move, and the turn number
  updateLayoutExtras() {
    if (typeof document === 'undefined' || typeof document.getElementById !== 'function') return;
    const value = { q: 9, r: 5, b: 3, n: 3, p: 1 };
    const worth = c => this.capturedPieces[c].reduce((n, p) => n + (value[p.t] || 0), 0);
    const lead = worth('w') - worth('b');
    for (const [c, id] of [['w', 'material-white'], ['b', 'material-black']]) {
      const el = document.getElementById(id);
      const mine = c === 'w' ? lead : -lead;
      if (el) el.textContent = mine > 0 ? `+${mine}` : '';
    }
    const toMove = this.gapSelected && !this.over && !this.replay ? this.toMove : null;
    for (const [c, sel] of [['w', '.row-white'], ['b', '.row-black']]) {
      const row = typeof document.querySelector === 'function' ? document.querySelector(sel) : null;
      if (row && row.classList) row.classList.toggle('to-move', toMove === c);
    }
    const turn = document.getElementById('turnInfo');
    if (turn) turn.textContent = this.gapSelected && !this.replay ? `Turn ${this.match.position.fullmove}` : '';
  }

  // A link to the daily puzzle (#daily) or the puzzles (#puzzles)
  async openPuzzleLink(hash) {
    this.showNewGameCard();
    try { await this.puzzles.load(); } catch (e) { this.dialogManager.toast(e.message, 4000); return; }
    this.dialogManager.closeCard();
    if (hash === '#daily' && this.puzzles.dailyOn) { const { number, puzzle } = this.puzzles.dailyPuzzle(); this.puzzles.start(puzzle, { daily: number }); }
    else this.puzzles.showHome();
  }

  // ---------- Page start ----------

  // Draws the board, then opens what the page was loaded for (the host says: on the web, the
  // address): a shared game's replay, the puzzles, the saved game (asking first), or the
  // New game card. A host that opens an online game calls startOnline() instead.
  start() {
    // Developer switches, kept in this browser: ?dev=daily previews the daily puzzle before
    // its start date is set; ?dev=off ends that
    const dev = this.platform.query('dev');
    if (dev === 'daily') this.storage.set('devDaily', '1');
    if (dev === 'off') this.storage.remove('devDaily');
    this.redraw();
    const link = this.platform.startLink();
    if (link && link.game) { this.openReplay(link.game); return; }
    if (link && link.puzzles) { this.openPuzzleLink(link.puzzles === 'daily' ? '#daily' : '#puzzles'); return; }
    const saved = this.savedGame();
    if (saved) {
      this.dialogManager.showCard({
        kind: 'resume',
        title: 'Resume game?',
        message: `Your unfinished game is saved on this device (${saved.actions.length} ${saved.actions.length === 1 ? 'action' : 'actions'} played).`,
        buttons: [
          { label: 'Resume', primary: true, onClick: () => { if (this.storage.get('bot')) this.bot.restore(); else this.bot.stop(); this.resumeMatch(saved); this.opponent.wake(); } },
          { label: 'New game', onClick: () => this.showNewGameCard() },
        ],
      });
      return;
    }
    this.showNewGameCard();
  }
}
