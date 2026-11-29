import { GLYPH, sqName } from './Constants.js';

export default class PromotionManager {
  constructor(game, promoEl, promoTitle, promoChoices, promoHint) {
    this.game = game;
    this.promoEl = promoEl;
    this.promoTitle = promoTitle;
    this.promoChoices = promoChoices;
    this.promoHint = promoHint;
    this.promotingSq = null;
  }

  // After a slide: every pawn the slide carried to its last rank promotes, and the pawn's
  // OWNER chooses the piece, even when the opponent made the slide.
  // Calls done(promotions), where promotions is a list of { r, c, color, piece }.
  handleSlidePromotions(done) {
    const promos = this.game.board.findBackRankPromos();
    if (promos.length) {
      this.game.needPromos.push(...promos);
      const made = [];
      this.askPromotionQueue(() => {
        done(made);
      }, made);
    } else done([]);
  }

  askPromotionQueue(done, made = []) {
    const next = this.game.needPromos[0]; // Peek instead of shift
    if (!next) { done(); return; }
    this.promotingSq = { r: next.r, c: next.c };
    this.showPromotion(next.color, next.r, next.c, piece => {
      // A promoted piece counts as having moved, so a promoted rook can never castle
      this.game.board.board[next.r][next.c] = { t: piece, c: next.color, moved: true };
      made.push({ r: next.r, c: next.c, color: next.color, piece });
      this.promotingSq = null;
      // Now actually remove the processed promotion
      this.game.needPromos.shift();
      this.askPromotionQueue(done, made);
    });
  }

  showPromotion(color, r, c, cb) {
    this.promoChoices.innerHTML = '';
    // Addressed to the pawn's owner, who may not be the player who just acted
    this.promoTitle.textContent = `${color === 'w' ? 'White' : 'Black'} chooses: your pawn on ${sqName(r, c)} promotes`;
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