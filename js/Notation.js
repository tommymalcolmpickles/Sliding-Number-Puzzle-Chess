import { GLYPH, opponent, sqName, secIndex, VERSION, RULES_ID } from './Constants.js';
import { STRINGS } from './Strings.js';

export default class Notation {
  constructor(game, elements) {
    if (!game) throw new Error('Notation constructor: game is undefined');
    this.game = game;
    this.elements = elements;
    this.moves = []; // Array of move objects: { white: move, black: move, number: n }
    this.plainMoves = []; // For copying - plain text format
    this.resultAppended = false;
    this.currentMoveNumber = 1; // Track current move number
    this.isWhiteToMove = true; // Track whose turn it is
  }


  reset() {
    // Clear all notation state
    this.moves = [];
    this.plainMoves = [];
    this.currentMoveNumber = 1;
    this.isWhiteToMove = true;
    this.resultAppended = false;

    // Force clear the table and text content
    this.elements.movesTableBody.innerHTML = '';
    this.elements.movesText.textContent = '';

    // Render empty state
    this.renderMoves();
  }

  appendResultIfNeeded() {
    if (this.resultAppended) return;

    // Don't append result if the game is being reset (moves array is empty but resultAppended is false)
    if (this.moves.length === 0 && !this.game.winner && !this.game.draw) return;

    const result = this.game.winner === 'w' ? STRINGS.RESULT_WHITE_WINS :
                   this.game.winner === 'b' ? STRINGS.RESULT_BLACK_WINS :
                   this.game.draw ? STRINGS.RESULT_DRAW : null;

    if (result) {
      this.moves.push(result);
      this.plainMoves.push(result);
    }

    this.resultAppended = !!this.game.winner || this.game.draw;
    this.renderMoves();
  }

  appendMove(preMoveBoardSnap) {
    if (!this.game) {
      return;
    }

    const move = this.moveToSAN(preMoveBoardSnap);
    if (move) {
      this.addMoveToNotation(move);
      this.renderMoves();
    }
  }

  addMoveToNotation(move) {
    if (this.isWhiteToMove) {
      // White's move - create new move pair
      this.moves.push({ number: this.currentMoveNumber, white: move, black: null });
      this.plainMoves.push(`${this.currentMoveNumber}.${move}`);
      this.isWhiteToMove = false;
    } else {
      // Black's move - update last move pair
      const lastMove = this.moves[this.moves.length - 1];
      lastMove.black = move;
      this.plainMoves[this.plainMoves.length - 1] = `${this.currentMoveNumber}.${lastMove.white} ${move}`;
      this.isWhiteToMove = true;
      this.currentMoveNumber++;
    }
  }

  appendSlide(slide, originalGap) {
    if (!this.game) {
      return;
    }

    if (slide) {
      // Calculate direction from section to original gap position (where section moves)
      const dr = originalGap.sr - slide.sr;
      const dc = originalGap.sc - slide.sc;

      let arrow = '';
      if (dr > 0) arrow = '↓';      // section moves down to fill gap
      else if (dr < 0) arrow = '↑'; // section moves up to fill gap
      else if (dc > 0) arrow = '→'; // section moves right to fill gap
      else if (dc < 0) arrow = '←'; // section moves left to fill gap

      const sectionNum = secIndex(slide.sr, slide.sc);
      let slideNot = `[${sectionNum}]${arrow}`;

      // Promotions made by the slide, with the square so the reader can see whose pawn it was
      for (const promo of slide.promotions || []) {
        slideNot += STRINGS.NOTATION_PROMOTION + sqName(promo.r, promo.c) + promo.piece.toUpperCase();
      }

      // Check or checkmate. The turn has already passed, so the game's own flags describe
      // the opponent's situation (including the ko restriction they are under).
      if (this.game.winner) slideNot += STRINGS.NOTATION_CHECKMATE;
      else if (this.game.check) slideNot += STRINGS.NOTATION_CHECK;

      // Add slide as a separate entry
      this.addMoveToNotation(slideNot);
      this.renderMoves();
    }
  }

  moveToSAN(preMoveBoardSnap) {
    if (!this.game) {
      return '';
    }
    const snap = this.game.snapshot();
    if (!snap || !this.game.lastMove) return '';
    const origPhase = this.game.phase;
    this.game.phase = 'move';
    const p = this.game.board.pieceAt(this.game.lastMove.to);
    if (!p) {
      this.game.phase = origPhase;
      this.game.restore(snap);
      return '';
    }
    let move = '';
    // What stood on the from-square before the move. It differs from the piece now on the
    // to-square only when a pawn has promoted.
    const before = preMoveBoardSnap.board[this.game.lastMove.from.r][this.game.lastMove.from.c];
    const promotedTo = before && before.t === 'p' && p.t !== 'p' ? p.t : null;
    const mover = before || p;
    if (mover.t === 'k' && (Math.abs(this.game.lastMove.to.c - this.game.lastMove.from.c) > 1 || Math.abs(this.game.lastMove.to.r - this.game.lastMove.from.r) > 1)) {
      // Castling. O-O and O-O-O are the standard castles, named by where the king lands:
      // e1-g1 / e8-g8 and e1-c1 / e8-c8. Every other castle (vertical, mirrored, or from
      // another square) is written as the king's two-square move, e.g. Ke1-e3.
      const from = this.game.lastMove.from;
      const to = this.game.lastMove.to;
      const homeRank = mover.c === 'w' ? 7 : 0;
      if (from.r === homeRank && to.r === homeRank && from.c === 4 && to.c === 6) {
        move = STRINGS.NOTATION_CASTLE_KINGSIDE;
      } else if (from.r === homeRank && to.r === homeRank && from.c === 4 && to.c === 2) {
        move = STRINGS.NOTATION_CASTLE_QUEENSIDE;
      } else {
        move = STRINGS.PIECE_KING + sqName(from.r, from.c) + '-' + sqName(to.r, to.c);
      }
    } else {
      // Short notation logic
      let disambiguator = '';
      const from = this.game.lastMove.from;
      const to = this.game.lastMove.to;
      const sameType = [];
      // Work on the position BEFORE the move: that's where captures and rivals are decided.
      // The en passant target the mover could use was cleared by the move, so nothing stale
      // can leak into the rivals' legal moves except an en passant capture by a second pawn,
      // which pawn notation never needs (pawn captures always name the file).
      this.game.board.restore(preMoveBoardSnap);
      const isCapture = !!this.game.board.pieceAt(to) || (mover.t === 'p' && to.c !== from.c);
      if (mover.t !== 'p') {
        // Other pieces of the same type and colour that could also have moved to this square
        for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
          if (r === from.r && c === from.c) continue;
          const q = this.game.board.pieceAt({ r, c });
          if (!q || q.t !== mover.t || q.c !== mover.c) continue;
          if (this.game.moveGenerator.legalMoves({ r, c }).some(m => m.r === to.r && m.c === to.c)) {
            sameType.push({ r, c });
          }
        }
      }
      // Restore current board state
      this.game.board.restore(snap.board);
      if (sameType.length) {
        // Standard rule: the file if that settles it, else the rank, else the whole square
        const sameFile = sameType.some(q => q.c === from.c);
        const sameRank = sameType.some(q => q.r === from.r);
        if (!sameFile) disambiguator = String.fromCharCode(97 + from.c);
        else if (!sameRank) disambiguator = String(8 - from.r);
        else disambiguator = sqName(from.r, from.c);
      }
      if (mover.t === 'p') {
        if (isCapture) move += String.fromCharCode(97 + from.c) + STRINGS.NOTATION_CAPTURE;
      } else {
        move += mover.t.toUpperCase() + disambiguator;
        if (isCapture) move += STRINGS.NOTATION_CAPTURE;
      }
      move += sqName(to.r, to.c);
      if (promotedTo) move += STRINGS.NOTATION_PROMOTION + promotedTo.toUpperCase();
    }
    this.game.restore(snap);
    if (this.game.moveGenerator.isKingInCheck(opponent(this.game.toMove))) {
      move += this.game.moveGenerator.hasAnyLegalMove(opponent(this.game.toMove)) ? STRINGS.NOTATION_CHECK : STRINGS.NOTATION_CHECKMATE;
    }
    this.game.phase = origPhase;
    return move;
  }

  renderMoves() {
    // Clear existing table content
    this.elements.movesTableBody.innerHTML = '';

    // If no moves, just update plain text and return
    if (this.moves.length === 0) {
      this.elements.movesText.textContent = '';
      return;
    }

    // Render moves in table format
    for (let i = 0; i < this.moves.length; i++) {
      const move = this.moves[i];

      if (typeof move === 'string') {
        // Game result (1-0, 0-1, ½-½)
        const row = this.elements.movesTableBody.insertRow();
        const numberCell = row.insertCell();
        const whiteCell = row.insertCell();
        const blackCell = row.insertCell();

        numberCell.textContent = '';
        whiteCell.textContent = move;
        blackCell.textContent = '';
        blackCell.className = 'empty-cell';
        break; // Don't render any moves after the result
      } else {
        // Regular move pair
        const row = this.elements.movesTableBody.insertRow();
        const numberCell = row.insertCell();
        const whiteCell = row.insertCell();
        const blackCell = row.insertCell();

        numberCell.textContent = move.number;
        whiteCell.textContent = move.white || '';
        blackCell.textContent = move.black || '';

        if (!move.black) {
          blackCell.className = 'empty-cell';
        }
      }
    }

    // Update plain text for copying
    this.elements.movesText.textContent = this.plainMoves.join(' ');
  }

  // The whole game as text: a header that says which game, rules, starting gap and build
  // this is, then the moves. With the header, a record can be replayed and compared.
  fullRecord() {
    const g = this.game;
    const result = g.winner === 'w' ? STRINGS.RESULT_WHITE_WINS : g.winner === 'b' ? STRINGS.RESULT_BLACK_WINS : g.draw ? STRINGS.RESULT_DRAW : '*';
    const termination = g.winner ? (g.wonBySlide ? 'Checkmate by slide' : 'Checkmate')
      : g.draw ? (g.drawReason === 'stalemate' ? 'Stalemate' : 'Threefold repetition')
      : 'Unfinished';
    const now = new Date();
    const date = `${now.getFullYear()}.${String(now.getMonth() + 1).padStart(2, '0')}.${String(now.getDate()).padStart(2, '0')}`;
    const startGap = g.startGap || '?';
    const header = [
      ['Event', 'Casual game'],
      ['Date', date],
      ['Variant', 'Sliding Number Puzzle Chess'],
      ['Rules', RULES_ID],
      ['GapStart', startGap],
      ['Build', 'v' + VERSION],
      ['Result', result],
      ['Termination', termination],
    ].map(([tag, value]) => `[${tag} "${value}"]`).join('\n');
    const moves = this.plainMoves.join(' ') + (result === '*' ? (this.plainMoves.length ? ' *' : '*') : '');
    return header + '\n\n' + moves + '\n';
  }

  // Copies the full record. Resolves to true if the clipboard took it, false if the
  // browser refused (the caller then shows the text for copying by hand).
  async copyLogToClipboard() {
    const text = this.fullRecord();
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (error) {
      return false;
    }
  }

  snapshot() {
    return {
      moves: [...this.moves],
      plainMoves: [...this.plainMoves],
      resultAppended: this.resultAppended,
      currentMoveNumber: this.currentMoveNumber,
      isWhiteToMove: this.isWhiteToMove
    };
  }

  restore(snap) {
    this.moves = [...snap.moves];
    this.plainMoves = [...(snap.plainMoves || [])];
    this.resultAppended = snap.resultAppended;
    this.currentMoveNumber = snap.currentMoveNumber || 1;
    this.isWhiteToMove = snap.isWhiteToMove !== false; // Default to true if not specified

    this.renderMoves();
  }
}