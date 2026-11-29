import { inBounds, FILES, RANKS } from './Constants.js';

export default class RepetitionManager {
  constructor(game) {
    this.game = game;
    this.repetitionCounts = new Map(); // Combined position + section state
  }

  bumpRepetitionCounts() {
    const combinedKey = this.combinedGameStateKey();
    this.repetitionCounts.set(combinedKey, (this.repetitionCounts.get(combinedKey) || 0) + 1);
  }

  combinedGameStateKey() {
    return this.positionKey();
  }

  // Two positions are the same when all of these match: the pieces on every square, where
  // the gap is, who is to move, the castling rights, which pawns still have their double
  // step, the en passant possibility and the ko restriction. Which physical tile is where
  // doesn't matter, only what the board shows.
  positionKey() {
    const board = this.game.board;
    // A king's unmoved status only matters while it still has an unmoved rook to castle with,
    // and a rook's only while its king is unmoved.
    const canStillCastle = {};
    for (const col of ['w', 'b']) {
      const k = board.findKing(col);
      const kingUnmoved = !!k && !board.pieceAt(k).moved;
      let rookUnmoved = false;
      for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
        const p = board.pieceAt({ r, c });
        if (p && p.t === 'r' && p.c === col && !p.moved) rookUnmoved = true;
      }
      canStillCastle[col] = kingUnmoved && rookUnmoved;
    }
    const rows = [];
    for (let r = 0; r < 8; r++) {
      let row = '';
      for (let c = 0; c < 8; c++) {
        if (board.isGapSquare(r, c)) { row += '*'; continue; }
        const p = board.pieceAt({ r, c });
        if (!p) { row += '.'; continue; }
        row += p.c === 'w' ? p.t.toUpperCase() : p.t;
        // "'" marks a right that is still alive: castling for kings and rooks,
        // the double step for pawns
        const hasRight = p.t === 'p' ? !p.moved : (p.t === 'k' || p.t === 'r') ? (!p.moved && canStillCastle[p.c]) : false;
        if (hasRight) row += "'";
      }
      rows.push(row);
    }
    const side = this.game.toMove;

    // En passant counts only if the capture can actually be played
    let epKey = '-';
    const ep = this.game.enPassantManager.getTarget();
    if (ep && ep.by !== side) {
      const dir = side === 'w' ? 1 : -1; // the capturing pawn stands one rank behind the target
      for (const dc of [-1, 1]) {
        const from = { r: ep.r + dir, c: ep.c + dc };
        if (!inBounds(from.r, from.c)) continue;
        const p = board.pieceAt(from);
        if (p && p.t === 'p' && p.c === side && this.game.moveGenerator.legalMoves(from).some(m => m.r === ep.r && m.c === ep.c)) {
          epKey = FILES[ep.c] + RANKS[ep.r];
        }
      }
    }

    // Ko counts only if it actually takes a slide away from the side to move
    const { ko } = this.game.moveGenerator.legalSlideTargets(side);
    const koKey = ko.length ? `${ko[0].sr}${ko[0].sc}` : '-';

    return rows.join('/') + ' ' + side + ' ' + epKey + ' ' + koKey;
  }

  canClaimDraw() {
    for (const v of this.repetitionCounts.values()) if (v >= 3) return true;
    return false;
  }

  snapshot() {
    return {
      repetitionCounts: new Map(this.repetitionCounts),
    };
  }

  clear() {
    this.repetitionCounts = new Map();
  }

  restore(snap) {
    if (!snap) {
      this.repetitionCounts = new Map();
      return;
    }
    this.repetitionCounts = new Map(snap.repetitionCounts || []);
  }
}
