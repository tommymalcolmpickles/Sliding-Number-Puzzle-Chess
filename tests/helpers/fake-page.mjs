// A minimal stand-in for the web page, so the REAL Game, InputHandler, Renderer and
// DialogManager can run in Node and be driven by clicks. Only the slide animation is
// skipped. Import this module before anything from ../../js.
class FakeClassList {
  constructor() { this.s = new Set(); }
  add(...c) { c.forEach(x => this.s.add(x)); }
  remove(...c) { c.forEach(x => this.s.delete(x)); }
  contains(c) { return this.s.has(c); }
  toggle(c) { this.s.has(c) ? this.s.delete(c) : this.s.add(c); }
}

export class FakeEl {
  constructor(tag = 'div') {
    this.tagName = tag;
    this.style = {};
    this.classList = new FakeClassList();
    this.attrs = {};
    this.children = [];
    this.listeners = {};
    this.textContent = '';
    this.innerHTML = '';
    this.className = '';
    this.parentNode = null;
    this._q = {};
  }
  setAttribute(k, v) {
    this.attrs[k] = String(v);
    if (k === 'class') { this.classList = new FakeClassList(); String(v).split(/\s+/).forEach(c => c && this.classList.add(c)); }
  }
  getAttribute(k) { return this.attrs[k] ?? null; }
  appendChild(ch) { ch.parentNode = this; this.children.push(ch); return ch; }
  removeChild(ch) { const i = this.children.indexOf(ch); if (i >= 0) this.children.splice(i, 1); ch.parentNode = null; return ch; }
  addEventListener(t, f) { (this.listeners[t] ||= []).push(f); }
  removeEventListener(t, f) { this.listeners[t] = (this.listeners[t] || []).filter(x => x !== f); }
  /** Fire an event the way the browser would: listeners, then the onclick property. */
  dispatch(t, evt = {}) {
    (this.listeners[t] || []).slice().forEach(f => f({ target: this, ...evt }));
    if (t === 'click' && this.onclick) this.onclick(evt);
  }
  getBoundingClientRect() { return { left: 0, top: 0, width: 800, height: 800 }; }
  get parentElement() { return this._parent ||= new FakeEl('div'); }
  querySelector(sel) { return this._q[sel] ||= new FakeEl('div'); }
  querySelectorAll(sel) {
    if (sel.startsWith('.')) { const c = sel.slice(1); return this.children.filter(ch => ch.classList.contains(c)); }
    return [];
  }
  insertRow() { return this.appendChild(new FakeEl('tr')); }
  insertCell() { return this.appendChild(new FakeEl('td')); }
}

const byId = {};
globalThis.document = {
  readyState: 'complete',
  documentElement: new FakeEl('html'),
  getElementById: id => (byId[id] ||= new FakeEl(id === 'board' ? 'svg' : 'div')),
  createElementNS: (_ns, tag) => new FakeEl(tag),
  createElement: tag => new FakeEl(tag),
  addEventListener() {}, removeEventListener() {},
};
globalThis.window = { addEventListener() {}, removeEventListener() {} }; // no AudioContext: sound switches itself off
globalThis.getComputedStyle = () => ({ getPropertyValue: () => '' });
globalThis.requestAnimationFrame = f => setTimeout(f, 0);

const { default: Game } = await import('../../js/Game.js');

const ELEMENT_IDS = {
  boardSvg: 'board', phaseAbove: 'phase-above', phaseBelow: 'phase-below',
  capturedBlack: 'captured-black', capturedWhite: 'captured-white', reset: 'reset',
  copyLog: 'copyLog', soundToggle: 'soundToggle', movesContainer: 'movesContainer',
  movesTable: 'movesTable', movesTableBody: 'movesTableBody', movesText: 'movesText',
  handSelectionDlg: 'handSelectionDlg', leftHandBtn: 'leftHandBtn', rightHandBtn: 'rightHandBtn',
  gapResultDlg: 'gapResultDlg', gapResultPawn: 'gapResultPawn', gapResultMessage: 'gapResultMessage',
  confirmGapBtn: 'confirmGapBtn', drawDlg: 'drawDlg', drawReasons: 'drawReasons',
  confirmDraw: 'confirmDraw', winDlg: 'winDlg', winMessage: 'winMessage', closeWin: 'closeWin',
  resetWin: 'resetWin', illegalSlideDlg: 'illegalSlideDlg', illegalSlideReason: 'illegalSlideReason',
  closeIllegalSlide: 'closeIllegalSlide', howToPlayDlg: 'howToPlayDlg', closeHowToPlay: 'closeHowToPlay',
  promo: 'promo', promoTitle: 'promoTitle', promoChoices: 'promoChoices', promoHint: 'promoBoardHint',
};

const FILES = 'abcdefgh';
const sq = n => ({ r: 8 - Number(n[1]), c: FILES.indexOf(n[0]) });

/** Start a real game on a fresh fake page. gap: "e3" (White's side) or "e5" (Black's side). */
export function startPage({ gap = 'e3' } = {}) {
  for (const k of Object.keys(byId)) delete byId[k];
  const elements = {};
  for (const [key, id] of Object.entries(ELEMENT_IDS)) elements[key] = document.getElementById(id);
  const game = new Game(elements);
  game.renderer.animateMultiSlide = (chain, cb) => cb(); // skip the animation only
  game.start();
  chooseGap(game, gap);
  return game;
}

/** Answer the two start dialogs so the gap lands where the test wants it. */
export function chooseGap(game, gap) {
  const realRandom = Math.random;
  Math.random = () => (gap === 'e3' ? 0.1 : 0.9);
  game.elements.leftHandBtn.onclick();
  Math.random = realRandom;
  game.elements.confirmGapBtn.onclick();
}

/** Replace the position. pieces: "wKe1 bP*e3 ..." ("*" = has already moved). gap: { sr, sc }. */
export function setPosition(game, pieces, { gap, toMove = 'w' }) {
  const b = game.board;
  b.board = Array.from({ length: 8 }, () => Array(8).fill(null));
  for (const tok of pieces.trim().split(/\s+/)) {
    const m = tok.match(/^([wb])([KQRBNP])(\*?)([a-h][1-8])$/);
    const p = sq(m[4]);
    b.board[p.r][p.c] = { t: m[2].toLowerCase(), c: m[1], moved: m[3] === '*' };
  }
  b.gap = { ...gap };
  b.sectionIdAt = Array.from({ length: 4 }, (_, sr) => Array.from({ length: 4 }, (_, sc) => sr * 4 + sc + 1));
  b.sectionIdAt[gap.sr][gap.sc] = 0;
  game.toMove = toMove;
  game.mode = 'move';
  game.winner = null; game.draw = false; game.drawReason = null; game.wonBySlide = false; game.ko = null;
  game.check = null; game.sel = null; game.selMoves = [];
  game.enPassantManager.clearTarget();
  game.notation.reset();
  game.repetitionManager.clear();
  game.repetitionManager.bumpRepetitionCounts();
  game.redraw();
}

function click(game, r, c) {
  game.elements.boardSvg.dispatch('click', { clientX: c * 100 + 50, clientY: r * 100 + 50 });
}
/** Click a square by name. */
export function clickSquare(game, square) { const p = sq(square); click(game, p.r, p.c); }
/** Click the gap (toggles between moving and sliding). */
export function clickGap(game) { click(game, game.board.gap.sr * 2, game.board.gap.sc * 2); }
/** Click a block by its { sr, sc } position. */
export function clickBlock(game, b) { click(game, b.sr * 2, b.sc * 2); }
/** True if the given dialog element is showing. */
export function showing(el) { return el.style.display === 'flex'; }
