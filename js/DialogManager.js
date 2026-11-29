// The page's dialogs: how the game ended, why a slide was refused, and How to Play.
// It only reports; the rules (js/rules/) decide results.
export default class DialogManager {
  constructor(game, elements) {
    this.game = game;
    this.drawDlg = elements.drawDlg;
    this.drawReasons = elements.drawReasons;
    this.confirmDraw = elements.confirmDraw;
    this.winDlg = elements.winDlg;
    this.winMessage = elements.winMessage;
    this.closeWin = elements.closeWin;
    this.resetWin = elements.resetWin;
    this.illegalSlideDlg = elements.illegalSlideDlg;
    this.illegalSlideReason = elements.illegalSlideReason;
    this.closeIllegalSlide = elements.closeIllegalSlide;
    this.howToPlayDlg = elements.howToPlayDlg;
    this.closeHowToPlay = elements.closeHowToPlay;
    this.warnDlg = elements.warnDlg;
    this.warnMessage = elements.warnMessage;
    this.warnConfirm = elements.warnConfirm;
    this.warnCancel = elements.warnCancel;

    this.confirmDraw.addEventListener('click', () => { this.drawDlg.style.display = 'none'; });
    this.closeIllegalSlide.addEventListener('click', () => { this.illegalSlideDlg.style.display = 'none'; });
    this.closeWin.addEventListener('click', () => { this.winDlg.style.display = 'none'; });
    this.resetWin.addEventListener('click', () => {
      this.winDlg.style.display = 'none';
      this.game.reset(); // a full new game, including choosing the gap again
    });
    if (this.closeHowToPlay) {
      this.closeHowToPlay.addEventListener('click', () => {
        this.howToPlayDlg.style.display = 'none';
        // Clean up event listeners
        if (this.howToPlayDlg._closeOnOutsideClick) {
          this.howToPlayDlg.removeEventListener('click', this.howToPlayDlg._closeOnOutsideClick);
        }
        if (this.howToPlayDlg._closeOnEscape) {
          document.removeEventListener('keydown', this.howToPlayDlg._closeOnEscape);
        }
      });
    }
  }

  // The game has ended: say who won, or that it's a draw, and why.
  showResult() {
    const result = this.game.match.result;
    if (!result) return;
    const name = c => (c === 'w' ? 'White' : 'Black');
    if (result.winner) {
      const loser = result.winner === 'w' ? 'b' : 'w';
      this.winMessage.textContent = result.reason === 'resignation'
        ? `${name(loser)} resigned: ${name(result.winner)} wins!`
        : `${result.bySlide ? 'Checkmate by slide' : 'Checkmate'}: ${name(result.winner)} wins!`;
      this.winDlg.style.display = 'flex';
      return;
    }
    const reasons = {
      'stalemate': `Stalemate: ${name(this.game.toMove)} has no legal move or slide, and is not in check.`,
      'fivefold repetition': 'Draw: the same position has appeared five times.',
      '75-move rule': 'Draw: 75 turns each have passed without a capture, a pawn move or a promotion.',
      'insufficient material': 'Draw: neither side has enough pieces left to give checkmate.',
      'threefold repetition (claimed)': 'Draw claimed: the same position has appeared three times.',
      '50-move rule (claimed)': 'Draw claimed: 50 turns each have passed without a capture, a pawn move or a promotion.',
      'agreed draw': 'Draw agreed.',
    };
    this.drawReasons.innerHTML = reasons[result.reason] || 'Draw.';
    this.drawDlg.style.display = 'flex';
  }

  // Before an action that would end the game in a draw, or let the opponent claim one:
  // say so, and let the player go ahead or choose something else.
  showWarning(message, onPlay, onCancel) {
    if (!this.warnDlg) { onPlay(); return; }
    this.warnMessage.textContent = message;
    this.warnDlg.style.display = 'flex';
    const close = () => { this.warnDlg.style.display = 'none'; this.warnConfirm.onclick = null; this.warnCancel.onclick = null; };
    this.warnConfirm.onclick = () => { close(); onPlay(); };
    this.warnCancel.onclick = () => { close(); onCancel(); };
  }

  // Hides the result dialogs (when a new game starts)
  closeResult() {
    this.winDlg.style.display = 'none';
    this.drawDlg.style.display = 'none';
  }

  showIllegalSlideDialog(reason) {
    this.illegalSlideReason.textContent = reason;
    this.illegalSlideDlg.style.display = 'flex';
    this.game.audioManager.playRefusal();
  }

  initializeTableOfContents() {
    const tocToggle = this.howToPlayDlg.querySelector('#tocToggle');
    const tocContent = this.howToPlayDlg.querySelector('#tocContent');
    const tocIcon = this.howToPlayDlg.querySelector('.toc-icon');

    if (!tocToggle || !tocContent || !tocIcon) return;

    // Remove any existing event listener to avoid duplicates
    tocToggle.removeEventListener('click', this.handleTocToggle);

    // Create the toggle handler
    this.handleTocToggle = () => {
      const isExpanded = tocContent.classList.contains('expanded');

      if (isExpanded) {
        tocContent.classList.remove('expanded');
        tocIcon.textContent = '▼';
      } else {
        tocContent.classList.add('expanded');
        tocIcon.textContent = '▲';
      }
    };

    // Add the event listener
    tocToggle.addEventListener('click', this.handleTocToggle);
  }

  showHowToPlayDialog() {
    if (this.howToPlayDlg) {
      this.howToPlayDlg.style.display = 'flex';

      // Scroll to top of content
      const card = this.howToPlayDlg.querySelector('.card');
      if (card) {
        card.scrollTop = 0;
      }

      // Initialize table of contents toggle
      this.initializeTableOfContents();

      // Add click outside to close functionality
      const closeOnOutsideClick = (event) => {
        if (event.target === this.howToPlayDlg) {
          this.howToPlayDlg.style.display = 'none';
          // Clean up event listeners
          this.howToPlayDlg.removeEventListener('click', closeOnOutsideClick);
          if (this.howToPlayDlg._closeOnEscape) {
            document.removeEventListener('keydown', this.howToPlayDlg._closeOnEscape);
          }
        }
      };
      this.howToPlayDlg.addEventListener('click', closeOnOutsideClick);

      // Add escape key to close functionality
      const closeOnEscape = (event) => {
        if (event.key === 'Escape') {
          this.howToPlayDlg.style.display = 'none';
          // Clean up event listeners
          document.removeEventListener('keydown', closeOnEscape);
          if (this.howToPlayDlg._closeOnOutsideClick) {
            this.howToPlayDlg.removeEventListener('click', this.howToPlayDlg._closeOnOutsideClick);
          }
        }
      };
      document.addEventListener('keydown', closeOnEscape);

      // Store the event listeners to remove them when dialog closes
      this.howToPlayDlg._closeOnOutsideClick = closeOnOutsideClick;
      this.howToPlayDlg._closeOnEscape = closeOnEscape;
    }
  }
}
