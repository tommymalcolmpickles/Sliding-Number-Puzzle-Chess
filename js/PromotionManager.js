import { sqName } from './Constants.js';
import { pieceIcon } from './Renderer.js';

// The promotion dialog. It only collects choices: the rules (js/rules/) decide which pawns
// promote and whether the action that promotes them is legal.
export default class PromotionManager {
  constructor(game, promoEl, promoTitle, promoChoices, promoHint) {
    this.game = game;
    this.promoEl = promoEl;
    this.promoTitle = promoTitle;
    this.promoChoices = promoChoices;
    this.promoHint = promoHint;
  }

  // Asks for a piece for each pawn in turn. pawns: [{ r, c, color }], where color is the
  // pawn's OWNER, who may not be the player who just acted (a slide can promote the
  // opponent's pawn). Calls done(pieces) with one of 'q', 'r', 'b', 'n' per pawn.
  ask(pawns, done, chosen = []) {
    if (chosen.length === pawns.length) { done(chosen); return; }
    const pawn = pawns[chosen.length];
    this.showPromotion(pawn.color, pawn.r, pawn.c, piece => this.ask(pawns, done, [...chosen, piece]));
  }

  /** Closes the dialog without a choice (online, when the server has moved on without it). */
  cancel() {
    if (!this.promoEl) return;
    if (this.promoEl.style.display === 'flex') this.promoEl.style.display = 'none';
    if (this.promoChoices.replaceChildren) this.promoChoices.replaceChildren();
    else this.promoChoices.innerHTML = '';
  }

  showPromotion(color, r, c, cb) {
    if (this.promoChoices.replaceChildren) this.promoChoices.replaceChildren();
    else this.promoChoices.innerHTML = '';
    // Addressed to the pawn's owner, and placed on their side: White's at the bottom of
    // the screen, Black's at the top (the side of the board each player sits at). Online,
    // the owner is the player here, who always sits at the bottom.
    const online = !!this.game.remote;
    this.promoTitle.textContent = online
      ? `You choose: your pawn on ${sqName(r, c)} promotes.`
      : `${color === 'w' ? 'White' : 'Black'} chooses: your pawn on ${sqName(r, c)} promotes.`;
    this.promoEl.style.alignItems = online || color === 'w' ? 'flex-end' : 'flex-start';
    this.promoEl.setAttribute('aria-label', `${color === 'w' ? 'White' : 'Black'} chooses a piece`);
    this.promoHint.textContent = 'Choose the piece:';
    this.game.audioManager.playPrompt();
    // Four labelled buttons, drawn with the game's own pieces
    const names = { q: 'Queen', r: 'Rook', b: 'Bishop', n: 'Knight' };
    for (const t of ['q', 'r', 'b', 'n']) {
      const btn = document.createElement('button');
      btn.className = 'btn';
      btn.appendChild(pieceIcon({ c: color, t }, this.game.renderer.set));
      const label = document.createElement('span');
      label.textContent = names[t];
      btn.appendChild(label);
      btn.onclick = () => {
        this.promoEl.style.display = 'none';
        cb(t);
        this.game.redraw();
      };
      this.promoChoices.appendChild(btn);
    }
    this.promoEl.style.display = 'flex';
  }
}
