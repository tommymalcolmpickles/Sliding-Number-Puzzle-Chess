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

  /**
   * Redraws the move table from the game. Each action can be tapped (or chosen with the
   * keyboard) to see the board as it stood after it; while looking back, that action is marked.
   */
  refresh() {
    const body = this.elements.movesTableBody;
    if (body.replaceChildren) body.replaceChildren(); else body.innerHTML = '';
    const m = this.game.match;
    const shown = this.game.replay ? this.game.replay.index : null; // actions played at the position on show
    let played = 0, current = null;
    const action = (cell, text) => {
      cell.textContent = text;
      if (!text || text === '…') return;
      const index = ++played;
      cell.className = 'action' + (index === shown ? ' current' : '');
      cell.tabIndex = 0;
      cell.setAttribute('role', 'button');
      cell.onclick = () => this.game.reviewAt(index);
      cell.onkeydown = (evt) => { if (evt.key === 'Enter' || evt.key === ' ') { evt.preventDefault(); this.game.reviewAt(index); } };
      if (index === shown) current = cell;
    };
    for (const row of this.rows()) {
      const tr = body.insertRow();
      const [n, w, b] = [tr.insertCell(), tr.insertCell(), tr.insertCell()];
      if (typeof row === 'string') { w.textContent = row; continue; }
      n.textContent = row.number + '.';
      action(w, row.white || '');
      action(b, row.black || '');
    }
    this.elements.movesText.textContent = this.plainMoves.join(' ');
    // Keep the newest action in view; while looking back, the action on show
    const container = this.elements.movesContainer;
    if (current && typeof current.scrollIntoView === 'function') current.scrollIntoView({ block: 'nearest' });
    else if (container && 'scrollTop' in container && shown === null) container.scrollTop = container.scrollHeight;
    void m;
  }

  reset() { this.refresh(); }

  /** The whole game as text, with the header (rules, starting gap, build, result; the players, online). */
  fullRecord() {
    const tags = typeof this.game.recordTags === 'function' ? this.game.recordTags() : {};
    return recordText(this.game.match, { build: 'v' + VERSION, ...tags });
  }

  // Copies the full record. Resolves to true if the clipboard took it, false if the
  // browser refused (the caller then shows the text for copying by hand).
  async copyLogToClipboard() {
    try {
      return await this.game.platform.copy(this.fullRecord());
    } catch (error) {
      return false;
    }
  }
}
