import Renderer from './Renderer.js';
import InputHandler from './InputHandler.js';
import PromotionManager from './PromotionManager.js';
import DialogManager from './DialogManager.js';
import Notation from './Notation.js';
import AudioManager from './AudioManager.js';
import { BoardView, RulesView } from './GameView.js';
import { Match } from './rules/match.js';
import { inCheck, kingSquare, previewBeforePromotion, pawnsToPromote } from './rules/core.js';
import { displayNotation } from './rules/notation.js';
import { GLYPH } from './Constants.js';
import { STRINGS } from './Strings.js';

// The game as the page runs it: one Match (the rules and the record of play, in js/rules/)
// plus everything that belongs to the screen: what is selected, which dialog is open,
// sounds and the move list. This class never decides what is legal; it asks the Match.
export default class Game {
  constructor(elements) {
    this.elements = elements;
    this.match = new Match({ gap: 'e3' }); // replaced when the starting gap is drawn
    // While a player is choosing a promotion piece, the board shows the pawn already on its
    // last rank: { squares, gaps }. Null at all other times.
    this.pending = null;
    this.mode = STRINGS.MODE_MOVE; // 'move' or 'slide'
    this.sel = null;
    this.selMoves = [];
    this.lastMove = null;
    this.lastMoveSlide = null;
    this.capturedPieces = { [STRINGS.COLOR_WHITE]: [], [STRINGS.COLOR_BLACK]: [] }; // Track captured pieces
    this.gapSelected = false; // Track if gap position has been chosen
    this.startGap = null; // "e3" or "e5" once chosen
    this.isSliding = false; // Track if slide animation is in progress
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
    this.dialogManager = new DialogManager(this, {
      drawDlg: elements.drawDlg,
      drawReasons: elements.drawReasons,
      confirmDraw: elements.confirmDraw,
      winDlg: elements.winDlg,
      winMessage: elements.winMessage,
      closeWin: elements.closeWin,
      resetWin: elements.resetWin,
      illegalSlideDlg: elements.illegalSlideDlg,
      illegalSlideReason: elements.illegalSlideReason,
      closeIllegalSlide: elements.closeIllegalSlide,
      warnDlg: elements.warnDlg,
      warnMessage: elements.warnMessage,
      warnConfirm: elements.warnConfirm,
      warnCancel: elements.warnCancel,
      howToPlayDlg: elements.howToPlayDlg,
      closeHowToPlay: elements.closeHowToPlay,
    });
    this.audioManager = new AudioManager();
    this.inputHandler = new InputHandler(this, {
      boardSvg: elements.boardSvg,
      reset: elements.reset,
      copyLog: elements.copyLog,
      soundToggle: elements.soundToggle,
      claimDraw: elements.claimDraw,
    });
    this.isLocked = () => {
      return (
        elements.promo.style.display === 'flex' ||
        elements.drawDlg.style.display === 'flex' ||
        elements.winDlg.style.display === 'flex' ||
        elements.illegalSlideDlg.style.display === 'flex' ||
        (elements.warnDlg && elements.warnDlg.style.display === 'flex') ||
        this.isSliding
      );
    };
  }

  // ---------- What the rest of the page reads ----------

  /** The position the board should show. */
  get viewPosition() { return this.pending || this.match.position; }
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
    const pos = this.match.position;
    if (!inCheck(pos, pos.toMove)) return null;
    const k = kingSquare(pos, pos.toMove);
    return { r: k >> 3, c: k & 7 };
  }

  redraw() {
    this.renderer.drawBoard(this);
    this.renderer.setPhaseText(this);
    this.updateCapturedPiecesDisplay();
    this.updateClaimButton();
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

  // Plays a legal action and updates everything on the page that follows from it.
  commit(action) {
    const before = this.match.position;
    const legal = this.match.legal;
    const mover = before.toMove;
    const played = this.match.play(action);
    const after = this.match.position;

    if (played.type === 'move') {
      const victim = before.squares[played.to] || (played.ep ? before.squares[played.to + (mover === 'w' ? 8 : -8)] : null);
      if (victim) this.capturedPieces[mover].push({ t: victim.t, c: victim.c });
      this.lastMove = {
        from: { r: played.from >> 3, c: played.from & 7 },
        to: { r: played.to >> 3, c: played.to & 7 },
        castle: !!played.castle,
      };
      this.lastMoveSlide = null;
      this.audioManager.playMove({ capture: !!victim, castle: !!played.castle });
    } else {
      this.lastMove = null;
      this.lastMoveSlide = {
        sr: played.origin >> 2, sc: played.origin & 3,
        originalGap: { sr: played.gap >> 2, sc: played.gap & 3 },
      };
    }
    this.mode = STRINGS.MODE_MOVE;
    this.sel = null;
    this.selMoves = [];

    const mate = this.match.over && this.match.result.reason === 'checkmate';
    const check = inCheck(after, after.toMove);
    this.notation.append(displayNotation(before, played, { legal, check, mate }));

    if (this.match.over) this.announceResult();
    else if (check) this.audioManager.playCheck(); // a bright accent on top of the action's own sound
    this.redraw();
  }

  // The game has just ended, by any route: write the result and tell the players.
  announceResult() {
    this.notation.appendResultIfNeeded();
    this.dialogManager.showResult();
    this.audioManager.playEnd();
  }

  // ---------- Draw claims ----------

  // "Claim draw" is offered only while a claim is available to the side to move
  updateClaimButton() {
    const button = this.elements.claimDraw;
    if (!button) return;
    const claims = this.gapSelected ? this.match.claims() : [];
    button.style.display = claims.length ? '' : 'none';
    if (claims.length) button.textContent = `Claim draw: ${claims[0]}`;
  }

  claimDraw() {
    const claims = this.match.claims();
    if (!claims.length || this.isLocked()) return;
    this.match.claimDraw(claims[0]);
    this.announceResult();
    this.redraw();
  }

  // ---------- Captured pieces ----------

  updateCapturedPiecesDisplay() {

    // Update black captured pieces (left side) - shows white pieces that black captured
    const blackCapturedContainer = this.elements.capturedBlack;
    const blackCapturedPill = blackCapturedContainer?.querySelector('.captured-pill');
    if (blackCapturedContainer && blackCapturedPill) {
      const blackPiecesHtml = this.formatCapturedPieces(this.capturedPieces.b);
      blackCapturedPill.innerHTML = `<div class="glyph-content">${blackPiecesHtml}</div>`;

      // Hide/show the entire container based on whether there are captured pieces
      if (this.capturedPieces.b.length > 0) {
        blackCapturedContainer.style.visibility = 'visible';
      } else {
        blackCapturedContainer.style.visibility = 'hidden';
      }
    }

    // Update white captured pieces (right side) - shows black pieces that white captured
    const whiteCapturedContainer = this.elements.capturedWhite;
    const whiteCapturedPill = whiteCapturedContainer?.querySelector('.captured-pill');
    if (whiteCapturedContainer && whiteCapturedPill) {
      const whitePiecesHtml = this.formatCapturedPieces(this.capturedPieces.w);
      whiteCapturedPill.innerHTML = `<div class="glyph-content">${whitePiecesHtml}</div>`;

      // Hide/show the entire container based on whether there are captured pieces
      if (this.capturedPieces.w.length > 0) {
        whiteCapturedContainer.style.visibility = 'visible';
      } else {
        whiteCapturedContainer.style.visibility = 'hidden';
      }
    }
  }

  formatCapturedPieces(pieces) {
    if (pieces.length === 0) return '';

    // Sort pieces by type: pawns, knights, bishops, rooks, queen
    const pieceOrder = { 'p': 0, 'n': 1, 'b': 2, 'r': 3, 'q': 4 };
    const sortedPieces = [...pieces].sort((a, b) => pieceOrder[a.t] - pieceOrder[b.t]);

    // Group by piece type
    const groups = { p: [], n: [], b: [], r: [], q: [] };
    sortedPieces.forEach(piece => {
      groups[piece.t].push(piece);
    });

    const result = [];
    const pieceTypes = ['p', 'n', 'b', 'r', 'q'];

    // Process each piece type in order
    pieceTypes.forEach((pieceType) => {
      const groupPieces = groups[pieceType];
      if (groupPieces.length === 0) return;

      if (pieceType === 'p') {
        // Special handling for pawns: groups of 2, all on separate lines
        for (let i = 0; i < groupPieces.length; i += 2) {
          const pair = groupPieces.slice(i, i + 2);
          result.push(pair.map(p => GLYPH[p.c][p.t]).join(''));
        }
      } else {
        // Other pieces: all together on one line
        result.push(groupPieces.map(p => GLYPH[p.c][p.t]).join(''));
      }
    });

    return result.join('\n');
  }

  // ---------- Starting and restarting ----------

  // Begins a fresh game with the gap at block "e3" or "e5". Nothing is playable until
  // the players have seen where the gap is (confirmGapSelection).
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
    this.notation.reset();
  }

  showHandSelectionDialog() {
    // Disable board interaction
    this.elements.boardSvg.parentElement.classList.add(STRINGS.CSS_CLASS_BOARD_MODAL_DISABLED);

    // Show hand selection dialog
    this.elements.handSelectionDlg.style.display = 'flex';

    // Set up button event listeners
    this.elements.leftHandBtn.onclick = () => this.handleHandChoice(STRINGS.HAND_LEFT);
    this.elements.rightHandBtn.onclick = () => this.handleHandChoice(STRINGS.HAND_RIGHT);
  }

  handleHandChoice(hand) {
    // Hide hand selection dialog
    this.elements.handSelectionDlg.style.display = 'none';

    // The gap starts at one of two blocks, drawn at random with equal chances
    const whiteSide = Math.floor(Math.random() * 2) === 0;
    this.newMatch(whiteSide ? 'e3' : 'e5');

    // Clear any existing classes
    this.elements.gapResultPawn.className = '';
    if (whiteSide) {
      this.elements.gapResultPawn.textContent = GLYPH.w.p; // White pawn
      this.elements.gapResultMessage.textContent = STRINGS.DIALOG_GAP_RESULT_WHITE_MESSAGE;
    } else {
      this.elements.gapResultPawn.textContent = GLYPH.b.p; // Black pawn
      this.elements.gapResultPawn.className = STRINGS.CSS_CLASS_BLACK_PAWN_GLYPH; // Apply styling
      this.elements.gapResultMessage.textContent = STRINGS.DIALOG_GAP_RESULT_BLACK_MESSAGE;
    }

    // Show gap result dialog
    this.elements.gapResultDlg.style.display = 'flex';

    // Set up confirm button
    this.elements.confirmGapBtn.onclick = () => this.confirmGapSelection();

    // Set up click outside to close dialog
    const closeDialogOnOutsideClick = (event) => {
      if (event.target === this.elements.gapResultDlg) {
        this.confirmGapSelection();
        this.elements.gapResultDlg.removeEventListener('click', closeDialogOnOutsideClick);
      }
    };
    this.elements.gapResultDlg.addEventListener('click', closeDialogOnOutsideClick);
  }

  confirmGapSelection() {
    // Hide gap result dialog
    this.elements.gapResultDlg.style.display = 'none';

    // Enable board interaction
    this.elements.boardSvg.parentElement.classList.remove(STRINGS.CSS_CLASS_BOARD_MODAL_DISABLED);

    // Mark gap as selected and allow game to start
    this.gapSelected = true;

    // Redraw to show new gap position
    this.redraw();
  }

  // Draw the board first, then show the hand selection dialog
  start() {
    // First, draw the initial board state
    this.redraw();

    // Add window resize listener to handle dynamic scaling
    window.addEventListener('resize', () => {
      // Debounce the resize event to avoid excessive redraws
      clearTimeout(this.resizeTimeout);
      this.resizeTimeout = setTimeout(() => {
        this.redraw();
      }, 100);
    });

    // Then show the hand selection dialog as a modal
    this.showHandSelectionDialog();
  }

  // Throws the current game away and starts again from the hand selection
  reset() {
    this.gapSelected = false;
    this.dialogManager.closeResult();
    this.newMatch('e3');
    this.redraw();
    this.showHandSelectionDialog();
  }
}
