// A minimal stand-in for the web page, so the REAL Game, InputHandler, Renderer and
// DialogManager can run in Node and be driven by clicks. Only the slide animation is
// skipped. Import this module before anything from ../../js that touches the page.
import { makePosition } from '../../js/rules/core.js';
import { Match } from '../../js/rules/match.js';

class FakeClassList {
  constructor() { this.s = new Set(); }
  add(...c) { c.forEach(x => this.s.add(x)); }
  remove(...c) { c.forEach(x => this.s.delete(x)); }
  contains(c) { return this.s.has(c); }
  toggle(c, force) { const on = force === undefined ? !this.s.has(c) : !!force; on ? this.s.add(c) : this.s.delete(c); return on; }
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
  removeAttribute(k) { delete this.attrs[k]; }
  appendChild(ch) { ch.parentNode = this; this.children.push(ch); return ch; }
  removeChild(ch) { const i = this.children.indexOf(ch); if (i >= 0) this.children.splice(i, 1); ch.parentNode = null; return ch; }
  replaceChildren(...nodes) { this.children = []; nodes.forEach(n => this.appendChild(n)); }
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
// A browser storage that forgets between games (see createGame)
export class FakeStorage {
  constructor() { this.m = new Map(); }
  getItem(k) { return this.m.has(k) ? this.m.get(k) : null; }
  setItem(k, v) { this.m.set(k, String(v)); }
  removeItem(k) { this.m.delete(k); }
  get length() { return this.m.size; }
  key(i) { return [...this.m.keys()][i] ?? null; }
}
globalThis.window = { addEventListener() {}, removeEventListener() {}, localStorage: new FakeStorage() }; // no AudioContext: sound switches itself off
globalThis.getComputedStyle = () => ({ getPropertyValue: () => '' });
globalThis.requestAnimationFrame = f => setTimeout(f, 0);

const { default: Game } = await import('../../js/Game.js');
const { ELEMENT_IDS } = await import('../../js/Elements.js');


const FILES = 'abcdefgh';
const sq = n => ({ r: 8 - Number(n[1]), c: FILES.indexOf(n[0]) });

/**
 * A real Game on a fresh fake page, not yet started. The browser storage starts empty
 * except that the first-run coach counts as seen (pass coachSeen: false to see it), or
 * pass a storage to share one between page loads.
 * scheme: the device's colour preference, 'light' or 'dark' (default: none to be read).
 * platform: a host's platform (js/platform/) instead of the web's.
 */
export function createGame({ coachSeen = true, storage = null, touch = false, scheme = null, platform = null } = {}) {
  for (const k of Object.keys(byId)) delete byId[k];
  if (storage) window.localStorage = storage;
  else {
    window.localStorage = new FakeStorage();
    if (coachSeen) window.localStorage.setItem('snpc.coachSeen', '1');
  }
  // touch: a phone (a coarse pointer); otherwise a mouse
  window.matchMedia = query => ({
    matches: (touch && query === '(pointer: coarse)') || (!!scheme && query === `(prefers-color-scheme: ${scheme})`),
  });
  const elements = {};
  for (const [key, id] of Object.entries(ELEMENT_IDS)) elements[key] = document.getElementById(id);
  const game = new Game(elements, platform ? { platform } : undefined);
  game.renderer.animateMultiSlide = (chain, cb) => cb(); // skip the animations only
  game.renderer.animateMove = () => {};
  game.renderer.pulseBlocks = null;
  return game;
}

/** Start a real game on a fresh fake page. gap: "e3" (White's side) or "e5" (Black's side). */
export function startPage({ gap = 'e3', ...options } = {}) {
  const game = createGame(options);
  withGap(gap, () => game.start());
  pressButton(game, 'Start');
  return game;
}

/** Runs fn with the random starting gap forced to the one a test wants. */
export function withGap(gap, fn) {
  const realRandom = Math.random;
  Math.random = () => (gap === 'e3' ? 0.1 : 0.9);
  try { return fn(); } finally { Math.random = realRandom; }
}

/** The labels of the buttons on the card dialog, or [] if it's closed. */
export function cardButtons(game) {
  return game.dialogManager.cardOpen ? game.elements.cardButtons.children.map(b => b.textContent) : [];
}

/** Presses the card dialog's button whose label starts with `label`. Throws if there's none. */
export function pressButton(game, label) {
  const btn = game.dialogManager.cardOpen && game.elements.cardButtons.children.find(b => b.textContent.startsWith(label));
  if (!btn) throw new Error(`no "${label}" button; the card shows: ${JSON.stringify(cardButtons(game))}`);
  btn.onclick();
}

/**
 * Replace the position.
 *   pieces: "wKe1 bP*e3 ..." ("*" = has already moved), or null for the standard start.
 *   gap: a block name such as "e3".
 */
export function setPosition(game, pieces, { gap = 'e3', toMove = 'w' } = {}) {
  game.newMatch(gap);
  if (pieces !== null) game.match = new Match({ position: makePosition({ pieces, gap, toMove }) });
  game.gapSelected = true;
  game.redraw();
}

// A tap on the square at row r, column c (from a8), wherever the board shows it: on a board
// turned round, a8 is at the bottom right
function click(game, r, c) {
  if (game.renderer.flipped) { r = 7 - r; c = 7 - c; }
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
