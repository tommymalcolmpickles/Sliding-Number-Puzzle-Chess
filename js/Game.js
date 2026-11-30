import Renderer from './Renderer.js';
import InputHandler from './InputHandler.js';
import PromotionManager from './PromotionManager.js';
import DialogManager from './DialogManager.js';
import Notation from './Notation.js';
import AudioManager from './AudioManager.js';
import { BoardView, RulesView } from './GameView.js';
import { Match } from './rules/match.js';
import { inCheck, kingSquare, previewBeforePromotion, pawnsToPromote, apply, blockFromName } from './rules/core.js';
import { matchTyped } from './rules/notation.js';
import { encodeGame, decodeGame } from './rules/record.js';
import { storage } from './Storage.js';
import { GLYPH } from './Constants.js';
import { STRINGS } from './Strings.js';

// The game as the page runs it: one Match (the rules and the record of play, in js/rules/)
// plus everything that belongs to the screen: what is selected, which dialog is open,
// sounds, the move list, saving and replays. This class never decides what is legal; it
// asks the Match.
export default class Game {
  constructor(elements) {
    this.elements = elements;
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
    this.replay = null;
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
    this.audioManager = new AudioManager();
    this.inputHandler = new InputHandler(this, elements);
    this.isLocked = () => (
      elements.promo.style.display === 'flex' ||
      this.dialogManager.cardOpen ||
      elements.illegalSlideDlg.style.display === 'flex' ||
      (elements.warnDlg && elements.warnDlg.style.display === 'flex') ||
      this.isSliding || this.revealing
    );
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

  redraw() {
    this.renderer.drawBoard(this);
    this.renderer.setPhaseText(this);
    this.updateCapturedPiecesDisplay();
    this.updateClaimButton();
    this.updateReplayBar();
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

    const victim = this.noteAction(before, played);
    if (played.type === 'move') this.audioManager.playMove({ capture: !!victim, castle: !!played.castle });
    this.mode = STRINGS.MODE_MOVE;
    this.sel = null;
    this.selMoves = [];

    const check = inCheck(after, after.toMove);
    this.notation.refresh();
    this.save();

    if (this.match.over) this.announceResult();
    else if (check) this.audioManager.playCheck(); // a bright accent on top of the action's own sound
    this.redraw();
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
    this.save();
    this.dialogManager.showResult();
    this.audioManager.playEnd();
  }

  // ---------- Draws and resigning ----------

  // "Claim draw" is offered only while a claim is available to the side to move
  updateClaimButton() {
    const button = this.elements.claimDraw;
    if (!button) return;
    const claims = this.playing ? this.match.claims() : [];
    button.style.display = claims.length ? '' : 'none';
    if (claims.length) button.textContent = `Claim draw: ${claims[0]}`;
  }

  claimDraw() {
    const claims = this.match.claims();
    if (!claims.length || this.isLocked() || !this.playing) return;
    this.match.claimDraw(claims[0]);
    this.announceResult();
    this.redraw();
  }

  colourName(c) { return c === 'w' ? 'White' : 'Black'; }

  // The player to move resigns, after confirming
  resign() {
    if (!this.playing) return;
    const me = this.toMove;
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

  // The player to move offers a draw; the device is handed to the other player to answer
  offerDraw() {
    if (!this.playing) return;
    const me = this.colourName(this.toMove), them = this.colourName(this.toMove === 'w' ? 'b' : 'w');
    this.dialogManager.showCard({
      kind: 'draw-offer',
      title: `${me} offers a draw`,
      message: `${them}: do you accept?`,
      buttons: [
        { label: 'Accept', onClick: () => { this.match.agreeDraw(); this.announceResult(); this.redraw(); } },
        { label: 'Decline', primary: true, onClick: () => this.dialogManager.toast(`${them} declined the draw.`) },
      ],
    });
  }

  // ---------- The menu ----------

  showMenu() {
    if (this.isSliding || this.revealing || this.pending) return;
    const items = [];
    if (this.replay) {
      items.push({ label: 'New game', primary: true, onClick: () => this.exitReplay() });
      items.push({ label: 'Copy game link', keepOpen: true, onClick: () => this.copyGameLink() });
      items.push({ label: 'Copy as text', keepOpen: true, onClick: () => this.copyRecordText() });
    } else {
      items.push({ label: 'New game', onClick: () => this.askNewGame() });
      if (this.playing) {
        items.push({ label: 'Resign', onClick: () => this.resign() });
        items.push({ label: 'Offer draw', onClick: () => this.offerDraw() });
        const claims = this.match.claims();
        if (claims.length) items.push({ label: `Claim draw: ${claims[0]}`, onClick: () => this.claimDraw() });
      }
      if (this.gapSelected) {
        items.push({ label: 'Copy game link', keepOpen: true, onClick: () => this.copyGameLink() });
        items.push({ label: 'Copy as text', keepOpen: true, onClick: () => this.copyRecordText() });
      }
    }
    items.push({ label: 'How to Play', onClick: () => this.dialogManager.showHowToPlayDialog() });
    items.push({ label: 'Close' });
    this.dialogManager.showCard({ kind: 'menu', title: 'Menu', buttons: items, onDismiss: () => {} });
  }

  // ---------- Links and text records ----------

  /** The link that replays this game. */
  gameLink() {
    const loc = typeof location !== 'undefined' ? location : { origin: '', pathname: '/' };
    return `${loc.origin}${loc.pathname}#g=${encodeGame(this.replay ? this.replay.match : this.match)}`;
  }

  async copyGameLink() { await this.copyText(this.gameLink(), 'Game link'); }

  async copyRecordText() { await this.copyText(this.notation.fullRecord(), 'Game record'); }

  // Copies text and says so. If the browser refuses the clipboard, the text is shown in
  // a box to copy by hand.
  async copyText(text, what) {
    let copied = false;
    try {
      await navigator.clipboard.writeText(text);
      copied = true;
    } catch (e) { /* refused or unavailable */ }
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

  // Saves the game on this device after every turn (only real games, never replays)
  save() {
    if (this.replay || !this.gapSelected) return;
    storage.set('game', encodeGame(this.match));
  }

  /** The saved game, if there is an unfinished one with at least one action; else null. */
  savedGame() {
    const code = storage.get('game');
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
    this.rebuildFromRecord(match);
    this.gapSelected = true;
    this.notation.refresh();
    this.redraw();
  }

  // ---------- Starting and restarting ----------

  // A fresh game with the gap at block "e3" or "e5". Not playable until the gap is revealed.
  newMatch(gap) {
    this.match = new Match({ gap });
    this.startGap = gap;
    this.pending = null;
    this.mode = STRINGS.MODE_MOVE;
    this.sel = null;
    this.selMoves = [];
    this.lastMove = null;
    this.lastMoveSlide = null;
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
    // Show the board without a game in progress behind the card
    this.newMatch(gap);
    this.redraw();
    const side = gap === 'e3' ? 'White\'s side' : 'Black\'s side';
    const body = document.createElement('div');
    body.className = 'new-game-body';
    const line = document.createElement('p');
    line.className = 'gap-line';
    line.textContent = `Starting gap: ${gap} (${side}), drawn at random`;
    body.appendChild(line);
    body.appendChild(this.miniMap(gap));
    this.dialogManager.showCard({
      kind: 'new-game',
      title: 'Two players, one device',
      message: 'Playing alone? You control both sides.',
      body,
      buttons: [{ label: 'Start: White moves first', primary: true, onClick: () => this.beginGame(gap) }],
    });
    this.newGameGap = gap; // for tests and the reveal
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
    this.replay = null;
    this.gapSelected = false;
    this.revealGap(() => {
      this.gapSelected = true;
      this.save();
      this.redraw();
      if (!storage.get('coachSeen')) this.showCoach(0);
    });
  }

  // The board appears full; blocks e3 and e5 pulse once; then the drawn one empties
  revealGap(done) {
    const reduced = typeof window !== 'undefined' && typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const finish = () => {
      this.revealing = false;
      this.redraw();
      this.audioManager.playSlide();
      this.dialogManager.toast('The gap starts here. Either player may slide a block into it.', 3500);
      done();
    };
    if (reduced || !this.renderer.pulseBlocks) { finish(); return; }
    this.revealing = true;
    this.redraw();
    this.renderer.pulseBlocks(['e3', 'e5'], finish);
  }

  // Three short cards on the real board, the first time only
  showCoach(step) {
    const cards = [
      'Two players, one device. Pass it across when it\'s the other player\'s turn.',
      'The gap blocks lines. Pieces can\'t move or attack through it.',
      'Tap the gap to slide a block into it. The blocks you slide can\'t be pushed back on your opponent\'s next turn.',
    ];
    if (step >= cards.length) { storage.set('coachSeen', '1'); return; }
    this.dialogManager.showCard({
      kind: 'coach',
      title: `${step + 1} of ${cards.length}`,
      message: cards[step],
      light: true,
      buttons: [{ label: step + 1 < cards.length ? 'Next' : 'Play', primary: true, onClick: () => this.showCoach(step + 1) }],
      onDismiss: () => this.showCoach(step + 1),
    });
  }

  // New game from the menu: confirm first if a game is in progress
  askNewGame() {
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

  // Rematch from the end card: a new random gap at once, no card
  rematch() { this.beginGame(this.drawGap()); }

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
    this.redraw();
  }

  // Leaves the replay for a new game of one's own
  exitReplay() {
    this.replay = null;
    if (typeof history !== 'undefined' && typeof location !== 'undefined' && history.replaceState) {
      history.replaceState(null, '', location.pathname + location.search);
    }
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
  }

  // ---------- Captured pieces ----------

  updateCapturedPiecesDisplay() {
    for (const [color, container] of [['b', this.elements.capturedBlack], ['w', this.elements.capturedWhite]]) {
      const pill = container?.querySelector('.captured-pill');
      if (!container || !pill) continue;
      pill.innerHTML = `<div class="glyph-content">${this.formatCapturedPieces(this.capturedPieces[color])}</div>`;
      container.style.visibility = this.capturedPieces[color].length > 0 ? 'visible' : 'hidden';
    }
  }

  formatCapturedPieces(pieces) {
    if (pieces.length === 0) return '';
    // Pawns in pairs, then knights, bishops, rooks and queens, each kind on its own line
    const groups = { p: [], n: [], b: [], r: [], q: [] };
    for (const piece of pieces) groups[piece.t].push(piece);
    const lines = [];
    for (const t of ['p', 'n', 'b', 'r', 'q']) {
      const list = groups[t];
      if (!list.length) continue;
      if (t === 'p') for (let i = 0; i < list.length; i += 2) lines.push(list.slice(i, i + 2).map(p => GLYPH[p.c][p.t]).join(''));
      else lines.push(list.map(p => GLYPH[p.c][p.t]).join(''));
    }
    return lines.join('\n');
  }

  // ---------- Page start ----------

  // Draws the board, then opens what the page was loaded for: a shared game's replay,
  // the saved game (asking first), or the New game card.
  start() {
    this.redraw();
    if (typeof window !== 'undefined' && window.addEventListener) {
      window.addEventListener('resize', () => {
        clearTimeout(this.resizeTimeout);
        this.resizeTimeout = setTimeout(() => this.redraw(), 100);
      });
    }
    const hash = typeof location !== 'undefined' ? location.hash || '' : '';
    if (hash.startsWith('#g=')) { this.openReplay(decodeURIComponent(hash.slice(3))); return; }
    const saved = this.savedGame();
    if (saved) {
      this.dialogManager.showCard({
        kind: 'resume',
        title: 'Resume game?',
        message: `Your unfinished game is saved on this device (${saved.actions.length} ${saved.actions.length === 1 ? 'action' : 'actions'} played).`,
        buttons: [
          { label: 'Resume', primary: true, onClick: () => this.resumeMatch(saved) },
          { label: 'New game', onClick: () => this.showNewGameCard() },
        ],
      });
      return;
    }
    this.showNewGameCard();
  }
}
