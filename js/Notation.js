import { VERSION } from './Constants.js';
import { apply, generate, inCheck } from './rules/core.js';
import { displayNotation } from './rules/notation.js';
import { recordText, resultToken } from './rules/record.js';

// The move list. Everything it shows is worked out from the game itself (the Match: its
// start and its actions), so it is right after a resume, a replay or a takeback, not just
// after a turn played on this page. The text of each action comes from js/rules/notation.js.
export default class Notation {
  constructor(game, elements) {
    if (!game) throw new Error('Notation constructor: game is undefined');
    this.game = game;
    this.elements = elements;
    this.forMatch = null; // the Match the cached texts belong to
    this.texts = [];      // the display text of each action played so far
    this.after = null;    // the position after the last cached action
  }

  // Brings the cached texts up to date with the game, working out only what's new
  sync() {
    const m = this.game.match;
    if (this.forMatch !== m || this.texts.length > m.actions.length) {
      this.forMatch = m;
      this.texts = [];
      this.after = m.start;
    }
    while (this.texts.length < m.actions.length) {
      const a = m.actions[this.texts.length], before = this.after;
      const legal = generate(before, m.rules);
      const next = apply(before, a, m.rules);
      const check = inCheck(next, next.toMove);
      const mate = check && generate(next, m.rules).length === 0;
      this.texts.push(displayNotation(before, a, { legal, check, mate }));
      this.after = next;
    }
  }

  /** The moves as numbered turns, then the result once the game is over: ["1. e4 d5", "2. @e5-e3", "1-0"]. */
  get plainMoves() {
    this.sync();
    const m = this.game.match;
    const out = [];
    let number = m.start.fullmove, black = m.start.toMove === 'b';
    this.texts.forEach((t, i) => {
      if (!black) out.push(`${number}. ${t}`);
      else { if (i === 0) out.push(`${number}... ${t}`); else out[out.length - 1] += ' ' + t; number++; }
      black = !black;
    });
    if (m.result) out.push(resultToken(m));
    return out;
  }

  /** The rows of the move table: { number, white, black }, then the result as a string. */
  rows() {
    this.sync();
    const m = this.game.match;
    const rows = [];
    let number = m.start.fullmove, black = m.start.toMove === 'b';
    this.texts.forEach((t, i) => {
      if (!black) rows.push({ number, white: t, black: null });
      else {
        if (i === 0) rows.push({ number, white: '…', black: t });
        else rows[rows.length - 1].black = t;
        number++;
      }
      black = !black;
    });
    if (m.result) rows.push(resultToken(m));
    return rows;
  }

  /** Redraws the move table from the game. */
  refresh() {
    const body = this.elements.movesTableBody;
    body.innerHTML = '';
    for (const row of this.rows()) {
      const tr = body.insertRow();
      const [n, w, b] = [tr.insertCell(), tr.insertCell(), tr.insertCell()];
      if (typeof row === 'string') {
        n.textContent = ''; w.textContent = row; b.textContent = ''; b.className = 'empty-cell';
      } else {
        n.textContent = row.number; w.textContent = row.white || ''; b.textContent = row.black || '';
        if (!row.black) b.className = 'empty-cell';
      }
    }
    this.elements.movesText.textContent = this.plainMoves.join(' ');
    const container = this.elements.movesContainer;
    if (container && 'scrollTop' in container) container.scrollTop = container.scrollHeight;
  }

  reset() { this.refresh(); }

  /** The whole game as text, with the header (rules, starting gap, build, result). */
  fullRecord() {
    return recordText(this.game.match, { build: 'v' + VERSION });
  }

  // Copies the full record. Resolves to true if the clipboard took it, false if the
  // browser refused (the caller then shows the text for copying by hand).
  async copyLogToClipboard() {
    try {
      await navigator.clipboard.writeText(this.fullRecord());
      return true;
    } catch (error) {
      return false;
    }
  }
}
