import { N, squareToSection } from './Constants.js';
import { STRINGS } from './Strings.js';

// Taps and clicks. Every action is two taps at most: a piece then a square, or Slide (or
// the gap) then a block. A tap that does nothing says why.
export default class InputHandler {
  constructor(game, elements) {
    this.game = game;
    this.boardElement = elements.boardSvg;
    this.boardElement.addEventListener('click', (evt) => this.onBoardClick(evt));
    const press = (el, action) => { if (el) el.addEventListener('click', () => { this.game.audioManager.playClick(); action(); }); };
    press(elements.menuBtn, () => this.game.showMenu());
    press(elements.newGameBtn, () => this.game.askNewGame());
    press(elements.takeBack, () => this.game.takeBack());
    press(elements.modeMove, () => this.game.setMode(STRINGS.MODE_MOVE));
    press(elements.modeSlide, () => this.game.setMode(STRINGS.MODE_SLIDE));
    press(elements.claimDraw, () => this.game.claimDraw());
    press(elements.describeBtn, () => this.game.showDescription());
    press(elements.movesBtn, () => this.game.toggleMoves());
    // The bug link opens a report with the current game filled in
    if (elements.bugLink) elements.bugLink.addEventListener('click', () => { elements.bugLink.href = this.game.bugReportURL(); });
    // The typed-move box
    if (elements.typeForm) {
      elements.typeForm.addEventListener('submit', (evt) => {
        if (evt && evt.preventDefault) evt.preventDefault();
        const input = elements.typeInput;
        const message = this.game.playTyped(input.value);
        elements.typeMessage.textContent = message;
        if (!message) input.value = '';
      });
    }
    // Replay controls
    const replay = { replayStart: () => 0, replayBack: i => i - 1, replayForward: i => i + 1, replayEnd: () => Infinity };
    for (const [id, step] of Object.entries(replay)) {
      if (elements[id]) elements[id].addEventListener('click', () => { if (this.game.replay) this.game.replayGo(step(this.game.replay.index)); });
    }
    if (elements.replayExit) elements.replayExit.addEventListener('click', () => this.game.exitReplay());
  }

  boardCoords(evt) {
    const rect = this.boardElement.getBoundingClientRect();
    const x = evt.clientX - rect.left, y = evt.clientY - rect.top;
    const c = Math.max(0, Math.min(N - 1, Math.floor((x / rect.width) * N)));
    const r = Math.max(0, Math.min(N - 1, Math.floor((y / rect.height) * N)));
    return { r, c };
  }

  onBoardClick(evt) {
    const game = this.game;
    if (game.replay) return; // a replay is watched, not played
    // After the game, a tap on the board brings the end card back
    if (game.winner || game.draw) {
      if (game.gapSelected && !game.isLocked()) game.dialogManager.showResult();
      return;
    }
    if (game.isLocked() || !game.gapSelected) return;
    const { r, c } = this.boardCoords(evt);
    const { sr, sc } = squareToSection(r, c);

    // Whatever was being previewed, another tap ends the preview. A second tap on the
    // same block is the confirmation, handled below.
    const previewed = game.slidePreview && !game.slidePreview.refused ? game.slidePreview.origin : null;
    game.slidePreview = null;

    // The gap is a shortcut for the Move | Slide switch
    if (sr === game.board.gap.sr && sc === game.board.gap.sc) {
      game.setMode(game.mode === STRINGS.MODE_MOVE ? STRINGS.MODE_SLIDE : STRINGS.MODE_MOVE);
      return;
    }
    if (game.mode === STRINGS.MODE_SLIDE) this.slideTap(r, c, sr, sc, previewed);
    else this.moveTap(r, c);
  }

  // A tap in Move mode: choose a piece, or move the chosen one
  moveTap(r, c) {
    const game = this.game;
    const piece = game.board.pieceAt({ r, c });
    if (game.sel) {
      const target = game.selMoves.some(m => m.r === r && m.c === c);
      if (target && game.tryMakeMove(game.sel, { r, c })) return; // played, or waiting for a choice
      const same = game.sel.r === r && game.sel.c === c;
      game.sel = null;
      game.selMoves = [];
      if (same || !piece || piece.c !== game.toMove) { game.redraw(); return; }
    }
    if (piece && piece.c === game.toMove) {
      game.sel = { r, c };
      game.selMoves = game.moveGenerator.legalMoves({ r, c });
      // A piece with nowhere to go says why
      if (!game.selMoves.length) game.dialogManager.toast(game.moveGenerator.whyNoMoves({ r, c }));
    } else if (piece) {
      game.nudge(); // the other player's piece: say whose turn it is
    }
    game.redraw();
  }

  // A tap in Slide mode: on one of the six blocks that could be pushed, or anywhere else
  slideTap(r, c, sr, sc, previewed) {
    const game = this.game;
    const origin = sr * 4 + sc;
    const option = game.moveGenerator.slideOption(origin);
    if (!option) {
      // Not a block that can be pushed: back to moving, and if it's one of the player's
      // own pieces, select it in the same tap
      game.mode = STRINGS.MODE_MOVE;
      const piece = game.board.pieceAt({ r, c });
      if (piece && piece.c === game.toMove) { this.moveTap(r, c); return; }
      game.redraw();
      return;
    }
    if (option.status !== 'legal') { game.refuseSlide(option); return; }
    // A slide that needs confirming is previewed on the first tap and played on the second
    const confirm = game.settings.get('confirmSlides');
    const needsConfirm = confirm === 'all' || (confirm === 'multi' && option.distance > 1);
    if (needsConfirm && previewed !== origin) {
      game.slidePreview = { origin, gap: option.gap };
      game.redraw();
      return;
    }
    game.redraw();
    game.confirmSlide(sr, sc, (done) => game.animateSlide(sr, sc, done));
  }
}
