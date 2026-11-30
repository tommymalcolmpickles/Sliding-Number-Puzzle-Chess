// What the page needs to know about the position, in the shapes the page code uses
// (rows and columns, block rows and columns). All the rules come from js/rules/core.js;
// nothing here decides what is legal.
import { slideOptions, slideChain, inCheck, blockOf } from './rules/core.js';

/** The board as the renderer reads it. */
export class BoardView {
  constructor(game) { this.game = game; }

  /** The gap's block position { sr, sc }. (The standard game has one gap.) */
  get gap() {
    // During the gap reveal the board is drawn full, as if there were no gap yet
    if (this.game.revealing) return { sr: -1, sc: -1 };
    const b = this.game.viewPosition.gaps[0];
    return { sr: b >> 2, sc: b & 3 };
  }

  /** The piece on a square, or null: { id, t, c, moved }. */
  pieceAt(pos) {
    if (pos.r < 0 || pos.r > 7 || pos.c < 0 || pos.c > 7) return null;
    return this.game.viewPosition.squares[pos.r * 8 + pos.c] || null;
  }

  isGapSquare(r, c) {
    return this.game.viewPosition.gaps.indexOf(blockOf(r * 8 + c)) !== -1;
  }
}

/** Questions the page asks about what can be played. */
export class RulesView {
  constructor(game) { this.game = game; }

  /** The squares the piece on `from` may move to, for the side to move. */
  legalMoves(from) {
    const f = from.r * 8 + from.c, seen = new Set(), out = [];
    for (const a of this.game.match.legal) {
      if (a.type !== 'move' || a.from !== f || seen.has(a.to)) continue;
      seen.add(a.to); // a promotion is listed once per piece; the page needs the square once
      out.push({ r: a.to >> 3, c: a.to & 7 });
    }
    return out;
  }

  /**
   * The six possible slides, sorted into three lists of { sr, sc } (the pushed block):
   *   legal, illegal (each with a reason: 'check' or 'promotion') and ko.
   */
  legalSlideTargets(color = this.game.toMove) {
    const legal = [], illegal = [], ko = [];
    for (const s of slideOptions(this.game.match.position, this.game.match.rules, color)) {
      const at = { sr: s.origin >> 2, sc: s.origin & 3 };
      if (s.status === 'legal') legal.push(at);
      else if (s.status === 'ko') ko.push(at);
      else illegal.push({ ...at, reason: s.status });
    }
    return { legal, illegal, ko };
  }

  /** Every block that is in line with the gap and could be pushed: { sr, sc, distance }. */
  findValidSlideOrigins() {
    return slideOptions(this.game.match.position, this.game.match.rules)
      .map(s => ({ sr: s.origin >> 2, sc: s.origin & 3, distance: s.distance }));
  }

  /** The blocks a slide moves, starting with the pushed block: { fromSr, fromSc, toSr, toSc }. */
  determineSlideChain(sr, sc) {
    const origin = sr * 4 + sc;
    const option = slideOptions(this.game.match.position, this.game.match.rules).find(s => s.origin === origin);
    if (!option) return [];
    return slideChain(origin, option.gap).reverse()
      .map(([from, to]) => ({ fromSr: from >> 2, fromSc: from & 3, toSr: to >> 2, toSc: to & 3 }));
  }

  isKingInCheck(color) { return inCheck(this.game.match.position, color); }
}
