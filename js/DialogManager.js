// The page's dialogs. One card dialog serves the New game card, Resume, the menu,
// confirmations, draw offers and the end card; separate dialogs remain for a refused
// slide, a draw warning and How to Play. Dialogs only report and ask: the rules
// (js/rules/) decide results.
export default class DialogManager {
  constructor(game, elements) {
    this.game = game;
    this.cardDlg = elements.cardDlg;
    this.cardTitle = elements.cardTitle;
    this.cardBody = elements.cardBody;
    this.cardButtons = elements.cardButtons;
    this.toastEl = elements.toast;
    this.illegalSlideDlg = elements.illegalSlideDlg;
    this.illegalSlideReason = elements.illegalSlideReason;
    this.closeIllegalSlide = elements.closeIllegalSlide;
    this.howToPlayDlg = elements.howToPlayDlg;
    this.closeHowToPlay = elements.closeHowToPlay;
    this.warnDlg = elements.warnDlg;
    this.warnMessage = elements.warnMessage;
    this.warnConfirm = elements.warnConfirm;
    this.warnCancel = elements.warnCancel;
    // What the card dialog shows now: { kind, title, message, buttons: [{ label, ... }] } or null
    this.card = null;

    this.closeIllegalSlide.addEventListener('click', () => { this.illegalSlideDlg.style.display = 'none'; });
    if (this.closeHowToPlay) {
      this.closeHowToPlay.addEventListener('click', () => this.hideHowToPlay());
    }
    // Tapping outside a card that may be dismissed closes it
    if (this.cardDlg) {
      this.cardDlg.addEventListener('click', (event) => {
        if (event.target === this.cardDlg && this.card && this.card.onDismiss) {
          const dismiss = this.card.onDismiss;
          this.closeCard();
          dismiss();
        }
      });
    }
  }

  // ---------- The card dialog ----------

  /**
   * Shows the card dialog.
   *   kind      a short name for what the card is ('new-game', 'end', 'menu', ...)
   *   title     the heading
   *   message   a paragraph of text (optional)
   *   body      an element to show under the message (optional)
   *   buttons   [{ label, onClick, primary }]: each closes the card, then runs onClick
   *   onDismiss called if the player taps outside the card; without it, they can't
   *   light     a lighter backdrop, so the board stays visible behind (the end card)
   */
  showCard({ kind, title, message = '', body = null, buttons = [], onDismiss = null, light = false }) {
    this.card = { kind, title, message, buttons, onDismiss };
    this.cardTitle.textContent = title;
    if (this.cardBody.replaceChildren) this.cardBody.replaceChildren(); else this.cardBody.innerHTML = '';
    if (message) {
      const p = document.createElement('p');
      p.className = 'card-message';
      p.textContent = message;
      this.cardBody.appendChild(p);
    }
    if (body) this.cardBody.appendChild(body);
    if (this.cardButtons.replaceChildren) this.cardButtons.replaceChildren(); else this.cardButtons.innerHTML = '';
    let first = null;
    for (const b of buttons) {
      const btn = document.createElement('button');
      btn.className = 'btn' + (b.primary ? ' btn-primary' : '');
      btn.textContent = b.label;
      btn.onclick = () => {
        this.game.audioManager.playClick();
        if (!b.keepOpen) this.closeCard();
        if (b.onClick) b.onClick();
      };
      this.cardButtons.appendChild(btn);
      if (b.primary || !first) first = btn; // focus the main button, else the first
    }
    this.cardDlg.classList.toggle('light', !!light);
    this.cardDlg.style.display = 'flex';
    if (first && typeof first.focus === 'function') first.focus();
  }

  closeCard() {
    this.card = null;
    this.cardDlg.style.display = 'none';
  }

  /** True while the card dialog is showing. */
  get cardOpen() { return this.cardDlg.style.display === 'flex'; }

  /** A short message that fades by itself. */
  toast(text, ms = 2200) {
    if (!this.toastEl) return;
    this.toastEl.textContent = text;
    this.toastEl.classList.add('show');
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => this.toastEl.classList.remove('show'), ms);
  }

  // ---------- The end card ----------

  /** The end card's heading: the outcome and its cause. */
  resultTitle() {
    const result = this.game.match.result;
    if (!result) return '';
    const name = c => (c === 'w' ? 'White' : 'Black');
    if (result.winner) {
      if (result.reason === 'resignation') return `${name(result.winner === 'w' ? 'b' : 'w')} resigned: ${name(result.winner)} wins`;
      return `${result.bySlide ? 'Checkmate by slide' : 'Checkmate'}: ${name(result.winner)} wins`;
    }
    const titles = {
      'stalemate': `Stalemate: ${name(this.game.toMove)} has no legal move or slide`,
      'fivefold repetition': 'Draw: fivefold repetition',
      '75-move rule': 'Draw: 75-move rule',
      'insufficient material': 'Draw: insufficient material',
      'threefold repetition (claimed)': 'Draw: threefold repetition claimed',
      '50-move rule (claimed)': 'Draw: 50-move rule claimed',
      'agreed draw': 'Draw: agreed',
    };
    return titles[result.reason] || 'Draw';
  }

  /** A sentence explaining the result, for players who don't know the rule. */
  resultExplanation() {
    const result = this.game.match.result;
    const explanations = {
      'stalemate': 'They are not in check, so the game is a draw.',
      'fivefold repetition': 'The same position has appeared five times.',
      '75-move rule': '75 turns each have passed without a capture, a pawn move or a promotion.',
      'insufficient material': 'Neither side has enough pieces left to give checkmate.',
      'threefold repetition (claimed)': 'The same position had appeared three times.',
      '50-move rule (claimed)': '50 turns each had passed without a capture, a pawn move or a promotion.',
    };
    return (result && explanations[result.reason]) || '';
  }

  // The game has ended: show the end card over the final position.
  showResult() {
    if (!this.game.match.result) return;
    this.showCard({
      kind: 'end',
      title: this.resultTitle(),
      message: this.resultExplanation(),
      light: true,
      buttons: [
        { label: 'Rematch', primary: true, onClick: () => this.game.rematch() },
        { label: 'Copy game link', keepOpen: true, onClick: () => this.game.copyGameLink() },
        { label: 'View board', onClick: () => {} },
      ],
      onDismiss: () => {},
    });
  }

  // Hides the end card (when a new game starts)
  closeResult() {
    if (this.card && this.card.kind === 'end') this.closeCard();
  }

  // ---------- Warnings and refusals ----------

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

  showIllegalSlideDialog(reason) {
    this.illegalSlideReason.textContent = reason;
    this.illegalSlideDlg.style.display = 'flex';
    this.game.audioManager.playRefusal();
  }

  // ---------- How to Play ----------

  initializeTableOfContents() {
    const tocToggle = this.howToPlayDlg.querySelector('#tocToggle');
    const tocContent = this.howToPlayDlg.querySelector('#tocContent');
    const tocIcon = this.howToPlayDlg.querySelector('.toc-icon');
    if (!tocToggle || !tocContent || !tocIcon) return;
    tocToggle.removeEventListener('click', this.handleTocToggle);
    this.handleTocToggle = () => {
      const expanded = tocContent.classList.contains('expanded');
      tocContent.classList.toggle('expanded', !expanded);
      tocIcon.textContent = expanded ? '▼' : '▲';
    };
    tocToggle.addEventListener('click', this.handleTocToggle);
  }

  hideHowToPlay() {
    if (!this.howToPlayDlg) return;
    this.howToPlayDlg.style.display = 'none';
    if (this.howToPlayDlg._closeOnOutsideClick) this.howToPlayDlg.removeEventListener('click', this.howToPlayDlg._closeOnOutsideClick);
    if (this.howToPlayDlg._closeOnEscape) document.removeEventListener('keydown', this.howToPlayDlg._closeOnEscape);
  }

  showHowToPlayDialog() {
    if (!this.howToPlayDlg) return;
    this.howToPlayDlg.style.display = 'flex';
    const card = this.howToPlayDlg.querySelector('.card');
    if (card) card.scrollTop = 0;
    this.initializeTableOfContents();
    const closeOnOutsideClick = (event) => { if (event.target === this.howToPlayDlg) this.hideHowToPlay(); };
    const closeOnEscape = (event) => { if (event.key === 'Escape') this.hideHowToPlay(); };
    this.howToPlayDlg.addEventListener('click', closeOnOutsideClick);
    document.addEventListener('keydown', closeOnEscape);
    this.howToPlayDlg._closeOnOutsideClick = closeOnOutsideClick;
    this.howToPlayDlg._closeOnEscape = closeOnEscape;
  }
}
