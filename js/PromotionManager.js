import { GLYPH, sqName } from './Constants.js';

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

  showPromotion(color, r, c, cb) {
    if (this.promoChoices.replaceChildren) this.promoChoices.replaceChildren();
    else this.promoChoices.innerHTML = '';
    // Addressed to the pawn's owner, and placed on their side: White's at the bottom of
    // the screen, Black's at the top (the side of the board each player sits at)
    this.promoTitle.textContent = `${color === 'w' ? 'White' : 'Black'} chooses: your pawn on ${sqName(r, c)} promotes.`;
    this.promoEl.style.alignItems = color === 'w' ? 'flex-end' : 'flex-start';
    this.promoEl.style.padding = '24px 0';
    this.promoEl.setAttribute('aria-label', `${color === 'w' ? 'White' : 'Black'} chooses a piece`);
    this.promoHint.textContent = 'Choose the piece:';
    this.game.audioManager.playPrompt();
    const pieces = ['q', 'r', 'b', 'n'];
    for (const t of pieces) {
      const btn = document.createElement('button');
      btn.className = 'btn';
      btn.style.fontSize = '28px';
      btn.style.width = '100%';
      btn.style.padding = '10px 6px';
      btn.textContent = GLYPH[color][t];
      btn.setAttribute('aria-label', { q: 'Queen', r: 'Rook', b: 'Bishop', n: 'Knight' }[t]);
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
