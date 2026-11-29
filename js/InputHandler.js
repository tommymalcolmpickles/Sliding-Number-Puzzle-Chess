import { N, SECTION, squareToSection, secIndex, opponent } from './Constants.js';
import { STRINGS } from './Strings.js';

export default class InputHandler {
  constructor(game, elements) {
    this.game = game;
    this.boardElement = elements.boardSvg;
    this.resetBtn = elements.reset;
    this.copyBtn = elements.copyLog;
    this.soundToggleBtn = elements.soundToggle;
    this.boardElement.addEventListener('click', (evt) => this.onBoardClick(evt));
    this.resetBtn.addEventListener('click', () => { this.game.audioManager.playClick(); this.onResetClick(); });
    this.copyBtn.addEventListener('click', () => { this.game.audioManager.playClick(); this.onCopyClick(); });
    this.soundToggleBtn.addEventListener('click', () => this.toggleSound());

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
    // Block all board interaction when game has ended (except reset)
    if (this.game.winner || this.game.draw) {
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
          this.game.sel = null;
          this.game.selMoves = [];
          this.game.redraw();
          // Don't call finishTurnAfterMove() if promotion is pending - the promotion callback will handle it
          if (this.game.needPromos.length === 0) {
            this.game.finishTurnAfterMove();
          }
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

        // Animate first, then let the game apply the slide and end the turn
        const slideChain = this.game.moveGenerator.determineSlideChain(sr, sc);
        this.game.renderer.animateMultiSlide(slideChain, () => {
          this.game.executeSlide(sr, sc);
        });
      } else if (ko.some(t => t.sr === sr && t.sc === sc)) {
        this.game.dialogManager.showIllegalSlideDialog(STRINGS.REFUSAL_KO);
      } else if (refused) {
        const sectionNum = secIndex(sr, sc);
        const reason = refused.reason === 'promotion'
          ? `Sliding section ${sectionNum} would promote a pawn, and one of the pieces it could become would check your king.`
          : `Sliding section ${sectionNum} would put your king in check.`;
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

  // Reset throws the game away, so ask first when a game is in progress
  onResetClick() {
    const inProgress = this.game.notation.plainMoves.length > 0 && !this.game.winner && !this.game.draw;
    if (inProgress && typeof window.confirm === 'function' && !window.confirm(STRINGS.CONFIRM_RESET)) return;
    this.game.reset();
  }

  // Copy the game record and say that it happened
  async onCopyClick() {
    const copied = await this.game.notation.copyLogToClipboard();
    if (copied) {
      this.copyBtn.textContent = STRINGS.BUTTON_COPIED;
      clearTimeout(this.copyLabelTimer);
      this.copyLabelTimer = setTimeout(() => { this.copyBtn.textContent = STRINGS.BUTTON_COPY; }, 1500);
    } else if (typeof window.prompt === 'function') {
      // The browser refused clipboard access: show the record so it can be copied by hand
      window.prompt(STRINGS.PROMPT_COPY_MANUALLY, this.game.notation.fullRecord());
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


