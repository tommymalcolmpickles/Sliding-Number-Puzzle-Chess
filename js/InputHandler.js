import { N, squareToSection, blockName } from './Constants.js';
import { STRINGS } from './Strings.js';

export default class InputHandler {
  constructor(game, elements) {
    this.game = game;
    this.boardElement = elements.boardSvg;
    this.soundToggleBtn = elements.soundToggle;
    this.boardElement.addEventListener('click', (evt) => this.onBoardClick(evt));
    this.soundToggleBtn.addEventListener('click', () => this.toggleSound());
    if (elements.menuBtn) {
      elements.menuBtn.addEventListener('click', () => { this.game.audioManager.playClick(); this.game.showMenu(); });
    }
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
    if (elements.claimDraw) {
      elements.claimDraw.addEventListener('click', () => { this.game.audioManager.playClick(); this.game.claimDraw(); });
    }

    // Initialize sound toggle button state
    this.updateSoundToggleButton();
  }

  boardCoords(evt) {
    const rect = this.boardElement.getBoundingClientRect();
    const x = evt.clientX - rect.left, y = evt.clientY - rect.top;
    const c = Math.floor((x / rect.width) * N);
    const r = Math.floor((y / rect.height) * N);
    return { r, c };
  }

  onBoardClick(evt) {
    if (this.game.replay) return; // a replay is watched, not played
    // After the game, a tap on the board brings the end card back
    if (this.game.winner || this.game.draw) {
      if (this.game.gapSelected && !this.game.isLocked()) this.game.dialogManager.showResult();
      return;
    }
    if (this.game.isLocked()) {
      return;
    }
    if (!this.game.gapSelected) {
      return;
    }
    const { r, c } = this.boardCoords(evt);

    // Check if clicked on gap to toggle mode (works in any mode)
    const { sr, sc } = squareToSection(r, c);
    if (sr === this.game.board.gap.sr && sc === this.game.board.gap.sc) {
      this.game.mode = this.game.mode === STRINGS.MODE_MOVE ? STRINGS.MODE_SLIDE : STRINGS.MODE_MOVE;
      this.game.sel = null;
      this.game.selMoves = [];
      this.game.redraw();
      return; // Exit early after mode toggle
    }

    if (this.game.mode === STRINGS.MODE_MOVE) {
      const p = this.game.board.pieceAt({ r, c });
      if (this.game.sel) {
        const from = this.game.sel, to = { r, c };
        const ok = this.game.selMoves.some(m => m.r === to.r && m.c === to.c);
        if (ok && this.game.tryMakeMove(from, to)) {
          // The game has played the move (or is waiting for a promotion choice)
        } else {
          if (p && p.c === this.game.toMove) {
            this.game.sel = { r, c };
            this.game.selMoves = this.game.moveGenerator.legalMoves({ r, c });
          } else {
            this.game.sel = null;
            this.game.selMoves = [];
          }
        }
        this.game.redraw();
      } else {
        if (p && p.c === this.game.toMove) {
          this.game.sel = { r, c };
          this.game.selMoves = this.game.moveGenerator.legalMoves({ r, c });
        }
      }
      this.game.redraw();
    } else if (this.game.mode === STRINGS.MODE_SLIDE) {
      const { sr, sc } = squareToSection(r, c);

      // Clear any existing slide indicators when clicking in slide mode
      this.game.renderer.clearSlideIndicators();

      const { legal, illegal, ko } = this.game.moveGenerator.legalSlideTargets();
      const refused = illegal.find(t => t.sr === sr && t.sc === sc);

      if (legal.some(t => t.sr === sr && t.sc === sc)) {
        this.game.sel = null;
        this.game.selMoves = [];
        this.game.redraw();

        // Warn first if the slide would draw, then animate, then play it
        const slideChain = this.game.moveGenerator.determineSlideChain(sr, sc);
        this.game.confirmSlide(sr, sc, (done) => this.game.renderer.animateMultiSlide(slideChain, done));
      } else if (ko.some(t => t.sr === sr && t.sc === sc)) {
        this.game.dialogManager.showIllegalSlideDialog(STRINGS.REFUSAL_KO);
      } else if (refused) {
        const name = blockName(sr, sc);
        const reason = refused.reason === 'promotion'
          ? `Sliding block ${name} would promote a pawn, and one of the pieces it could become would check your king.`
          : `Sliding block ${name} would put your king in check.`;
        this.game.dialogManager.showIllegalSlideDialog(reason);
      } else {
        // Clicked on a section that's not a valid slide origin - switch back to move mode
        this.game.mode = STRINGS.MODE_MOVE;
        this.game.sel = null;
        this.game.selMoves = [];
        this.game.redraw();
      }
    }
  }

  async toggleSound() {
    // Resume audio context on user gesture (required for HTTPS sites like GitHub Pages)
    await this.game.audioManager.resume();
    const isEnabled = this.game.audioManager.toggleSound();
    if (isEnabled) this.game.audioManager.playClick(); // confirms that sound is back on
    this.updateSoundToggleButton();
  }

  updateSoundToggleButton() {
    const isEnabled = this.game.audioManager.getSoundEnabled();
    this.soundToggleBtn.textContent = isEnabled ? '🔊 ON' : '🔇 OFF';
    this.soundToggleBtn.title = isEnabled ? 'Click to turn sound off' : 'Click to turn sound on';
  }
}


