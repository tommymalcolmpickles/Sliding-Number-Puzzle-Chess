import { VERSION } from './Constants.js';
import { STRINGS } from './Strings.js';

// The move list: keeps the text of each turn, draws the table and builds the record that
// Copy puts on the clipboard. The text of each action comes from js/rules/notation.js.
export default class Notation {
  constructor(game, elements) {
    if (!game) throw new Error('Notation constructor: game is undefined');
    this.game = game;
    this.elements = elements;
    this.moves = []; // Array of move objects: { white: move, black: move, number: n }, then the result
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

  /** The result as written in records: "1-0", "0-1", "1/2-1/2", or "*" while the game is on. */
  resultToken() {
    const result = this.game.match.result;
    if (!result) return '*';
    return result.winner === 'w' ? STRINGS.RESULT_WHITE_WINS : result.winner === 'b' ? STRINGS.RESULT_BLACK_WINS : STRINGS.RESULT_DRAW;
  }

  /** How the game ended, as written in records: "Checkmate by slide", "75-move rule", ... */
  termination() {
    const result = this.game.match.result;
    if (!result) return 'Unfinished';
    if (result.reason === 'checkmate') return result.bySlide ? 'Checkmate by slide' : 'Checkmate';
    return result.reason[0].toUpperCase() + result.reason.slice(1);
  }

  appendResultIfNeeded() {
    if (this.resultAppended || !this.game.match.result) return;
    const token = this.resultToken();
    this.moves.push(token);
    this.plainMoves.push(token);
    this.resultAppended = true;
    this.renderMoves();
  }

  /** Adds one turn's text (a move or a slide) to the list. */
  append(text) {
    if (this.isWhiteToMove) {
      // White's turn - create new move pair
      this.moves.push({ number: this.currentMoveNumber, white: text, black: null });
      this.plainMoves.push(`${this.currentMoveNumber}.${text}`);
      this.isWhiteToMove = false;
    } else {
      // Black's turn - update last move pair
      const lastMove = this.moves[this.moves.length - 1];
      lastMove.black = text;
      this.plainMoves[this.plainMoves.length - 1] = `${this.currentMoveNumber}.${lastMove.white} ${text}`;
      this.isWhiteToMove = true;
      this.currentMoveNumber++;
    }
    this.renderMoves();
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
        // Game result (1-0, 0-1, 1/2-1/2)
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
    const result = this.resultToken();
    const now = new Date();
    const date = `${now.getFullYear()}.${String(now.getMonth() + 1).padStart(2, '0')}.${String(now.getDate()).padStart(2, '0')}`;
    const header = [
      ['Event', 'Casual game'],
      ['Date', date],
      ['Variant', 'Sliding Number Puzzle Chess'],
      ['Rules', g.match.rules.id],
      ['GapStart', g.startGap || '?'],
      ['Build', 'v' + VERSION],
      ['Result', result],
      ['Termination', this.termination()],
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
}
