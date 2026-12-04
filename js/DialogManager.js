// The page's dialogs. One card dialog serves the New game card, Resume, the menu,
// settings, confirmations, draw offers and the end card; separate dialogs remain for a draw
// warning and How to Play. Refusals and other short messages are toasts. Dialogs only report and ask: the rules
// (js/rules/) decide results.
export default class DialogManager {
  constructor(game, elements) {
    this.game = game;
    this.cardDlg = elements.cardDlg;
    this.cardTitle = elements.cardTitle;
    this.cardBody = elements.cardBody;
    this.cardButtons = elements.cardButtons;
    this.toastEl = elements.toast;
    this.howToPlayDlg = elements.howToPlayDlg;
    this.closeHowToPlay = elements.closeHowToPlay;
    this.warnDlg = elements.warnDlg;
    this.warnMessage = elements.warnMessage;
    this.warnConfirm = elements.warnConfirm;
    this.warnCancel = elements.warnCancel;
    // What the card dialog shows now: { kind, title, message, buttons: [{ label, ... }] } or null
    this.card = null;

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
    const wasOpen = this.cardOpen;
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
    if (this.cardDlg.setAttribute) this.cardDlg.setAttribute('data-kind', kind || '');
    // One card replacing another: the new content fades in (chess.css .swapping)
    const card = wasOpen && this.cardDlg.querySelector ? this.cardDlg.querySelector('.card') : null;
    if (card && card.classList) { card.classList.remove('swapping'); void card.offsetWidth; card.classList.add('swapping'); }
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
    if (this.toastTimer && this.toastTimer.unref) this.toastTimer.unref();
  }

  /** Closes the card as a tap outside it would, if it may be dismissed. Returns true if it did. */
  dismissCard() {
    if (!this.cardOpen || !this.card || !this.card.onDismiss) return false;
    const dismiss = this.card.onDismiss;
    this.closeCard();
    dismiss();
    return true;
  }

  // ---------- The end card ----------

  /** The end card's heading: the outcome and its cause. Online, the players are named. */
  resultTitle() {
    const result = this.game.match.result;
    if (!result) return '';
    const name = c => this.game.sideName(c);
    const late = this.lateSide();
    if (result.winner) {
      const loser = result.winner === 'w' ? 'b' : 'w';
      if (result.reason === 'resignation') return `${name(loser)} resigned: ${name(result.winner)} wins`;
      if (result.reason === 'timeout') return `${name(loser)} ${late && late.left ? 'left the game' : 'ran out of time'}: ${name(result.winner)} wins`;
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
      'timeout vs insufficient material': late && late.side ? `Draw: ${name(late.side)} ${late.left ? 'left the game' : 'ran out of time'}` : 'Draw: time ran out',
      'aborted': 'Game aborted',
    };
    return titles[result.reason] || 'Draw';
  }

  // Online, for a game ended on time: whose clock ran out, and whether they had left the
  // game (the server says so). Null elsewhere.
  lateSide() {
    const remote = this.game.remote, snap = remote && remote.snap;
    if (!snap || snap.status !== 'over') return null;
    return { side: remote.timedOut, left: snap.termination === 'abandoned' };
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
      'aborted': 'It ended before both players had moved: no result, and no rating change.',
    };
    if (result && result.reason === 'timeout vs insufficient material') {
      const late = this.lateSide();
      return late && late.side
        ? `${this.game.sideName(late.side === 'w' ? 'b' : 'w')} doesn't have the pieces left to give checkmate, so it's a draw.`
        : 'The other player doesn\'t have the pieces left to give checkmate, so it\'s a draw.';
    }
    return (result && explanations[result.reason]) || '';
  }

  // The game has ended: show the end card over the final position. Its buttons (Rematch,
  // the game's link or Share, View board) and anything under the text (a rating change
  // online, the host's extras) come from the game.
  showResult() {
    if (!this.game.match.result) return;
    this.showCard({
      kind: 'end',
      title: this.resultTitle(),
      message: this.resultExplanation(),
      body: this.game.endCardBody(),
      light: true,
      buttons: this.game.endCardButtons(),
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

  // ---------- How to Play ----------

  hideHowToPlay() {
    if (!this.howToPlayDlg) return;
    this.howToPlayDlg.style.display = 'none';
    if (this.howToPlayDlg._closeOnOutsideClick) this.howToPlayDlg.removeEventListener('click', this.howToPlayDlg._closeOnOutsideClick);
    if (this.howToPlayDlg._closeOnEscape) document.removeEventListener('keydown', this.howToPlayDlg._closeOnEscape);
  }

  showHowToPlayDialog() {
    if (!this.howToPlayDlg) return;
    this.howToPlayDlg.style.display = 'flex';
    const content = this.howToPlayDlg.querySelector('.rules-content');
    if (content) content.scrollTop = 0;
    const closeOnOutsideClick = (event) => { if (event.target === this.howToPlayDlg) this.hideHowToPlay(); };
    const closeOnEscape = (event) => { if (event.key === 'Escape') this.hideHowToPlay(); };
    this.howToPlayDlg.addEventListener('click', closeOnOutsideClick);
    document.addEventListener('keydown', closeOnEscape);
    this.howToPlayDlg._closeOnOutsideClick = closeOnOutsideClick;
    this.howToPlayDlg._closeOnEscape = closeOnEscape;
  }
}
