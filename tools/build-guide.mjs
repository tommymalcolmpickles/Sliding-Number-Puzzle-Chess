// Draws the pictures in the guide (README.md, and the in-game How to Play made from it) as
// SVG files in assets/guide/. Each picture is a real position: its moves and slides are
// played by the game's own rules, and the dots, slide arrows, ko marks and check lines are
// worked out by them too, so a picture can never show something the game wouldn't allow.
//
//   npm run guide              rewrite the pictures
//   npm run guide -- --check   only report whether they are up to date (exit 1 if not)
//
// A picture with more than one step is animated with CSS inside the SVG: it shows each
// step, pauses, and starts again. With reduced motion asked for, it holds one still step.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import {
  startPosition, makePosition, generate, apply, slideOptions, slideChain, blockOf,
  blockFromName, sqFromName, kingSquare, attackers, inCheck, opponent, CANON,
} from '../js/rules/core.js';
import { matchTyped } from '../js/rules/notation.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(root, 'assets', 'guide');

// The board's own look (js/Renderer.js)
const SQ = 100, BLOCK = 200;
const LIGHT = '#f0d9b5', DARK = '#b58863', GAP = '#20232a', GAP_INK = '#5a6172';
const BLUE = '#1c6fb8', RED = '#d93025', GREY = '#9aa0aa';
const T = { last: 'rgba(155,199,0,.41)', select: 'rgba(20,85,30,.5)', dot: 'rgba(20,85,30,.5)', trace: 'rgba(120,160,0,.9)', traceArrow: 'rgba(120,160,0,.45)' };
const MOVE_ARROW = 'rgba(21,120,27,.8)';
const FILES = 'abcdefgh';
const PX = 44; // shown size of a square, in pixels

const light = s => ((s >> 3) + (s & 7)) % 2 === 0;
const sqXY = s => ({ x: (s & 7) * SQ, y: (s >> 3) * SQ });
const centre = s => ({ x: (s & 7) * SQ + 50, y: (s >> 3) * SQ + 50 });
const blockXY = b => ({ x: (b & 3) * BLOCK, y: (b >> 2) * BLOCK });
const blockTopLeft = b => (b >> 2) * 16 + (b & 3) * 2;
const fmt = n => Number(n.toFixed(2));

// ---------- The pieces, from the symbols the page already uses ----------

const SYMBOLS = {};
{
  const index = readFileSync(path.join(root, 'index.html'), 'utf8');
  for (const m of index.matchAll(/<symbol id="pc-standard-(\w\w)" viewBox="0 0 45 45">([\s\S]*?)<\/symbol>/g)) SYMBOLS[m[1]] = m[2];
  if (Object.keys(SYMBOLS).length !== 12) throw new Error('index.html should hold the 12 standard piece symbols');
}

// ---------- Drawing helpers ----------

function arrow(x1, y1, x2, y2, { fill, width = 20, head = 34, short = 0, stroke = 'none', strokeWidth = 0 }) {
  const length = Math.hypot(x2 - x1, y2 - y1) - short;
  const angle = Math.atan2(y2 - y1, x2 - x1) * 180 / Math.PI;
  const w = width / 2, neck = length - head * 1.3;
  const points = [[0, -w], [neck, -w], [neck, -head], [length, 0], [neck, head], [neck, w], [0, w]].map(p => p.map(fmt).join(',')).join(' ');
  return `<polygon points="${points}" fill="${fill}" stroke="${stroke}" stroke-width="${strokeWidth}" stroke-linejoin="round" transform="translate(${fmt(x1)} ${fmt(y1)}) rotate(${fmt(angle)})"/>`;
}

function slideMarker(s) {
  const { x, y } = blockXY(s.origin), cx = x + 100, cy = y + 100;
  const dr = Math.sign((s.gap >> 2) - (s.origin >> 2)), dc = Math.sign((s.gap & 3) - (s.origin & 3));
  if (s.status === 'legal') {
    return arrow(cx - dc * 62, cy - dr * 62, cx + dc * 76, cy + dr * 76, { fill: BLUE, width: 30, head: 40, stroke: '#fff', strokeWidth: 5 })
      + `<circle cx="${cx - dc * 62}" cy="${cy - dr * 62}" r="25" fill="#fff" stroke="${BLUE}" stroke-width="5"/>`
      + `<text x="${cx - dc * 62}" y="${cy - dr * 62 + 1}" text-anchor="middle" dominant-baseline="central" font-size="30" font-weight="800" fill="#0d2f52">${s.distance}</text>`;
  }
  if (s.status === 'ko') {
    return `<rect x="${x + 10}" y="${y + 10}" width="180" height="180" rx="6" fill="rgba(32,35,42,.28)" stroke="${GREY}" stroke-width="6" stroke-dasharray="16 12"/>`
      + arrow(cx - dc * 56, cy - dr * 56, cx + dc * 60, cy + dr * 60, { fill: GREY, width: 24, head: 32, stroke: '#2b2f38', strokeWidth: 4 })
      + [['#fff', 20], ['#3b404b', 10]].map(([c, w]) => `<line x1="${cx - 46}" y1="${cy - 46}" x2="${cx + 46}" y2="${cy + 46}" stroke="${c}" stroke-width="${w}" stroke-linecap="round"/>`).join('');
  }
  // It would leave the slider's own king in check
  return [['#fff', 28], [RED, 17]].map(([c, w]) =>
    `<line x1="${cx - 38}" y1="${cy - 38}" x2="${cx + 38}" y2="${cy + 38}" stroke="${c}" stroke-width="${w}" stroke-linecap="round"/>`
    + `<line x1="${cx - 38}" y1="${cy + 38}" x2="${cx + 38}" y2="${cy - 38}" stroke="${c}" stroke-width="${w}" stroke-linecap="round"/>`).join('');
}

function cross(s) {
  const { x, y } = centre(s);
  return [['#fff', 16], [RED, 9]].map(([c, w]) =>
    `<line x1="${x - 18}" y1="${y - 18}" x2="${x + 18}" y2="${y + 18}" stroke="${c}" stroke-width="${w}" stroke-linecap="round"/>`
    + `<line x1="${x - 18}" y1="${y + 18}" x2="${x + 18}" y2="${y - 18}" stroke="${c}" stroke-width="${w}" stroke-linecap="round"/>`).join('');
}

// What an action looks like before it's played: an arrow for a move; for a slide, a dashed
// outline on each block that will move and a see-through arrow into the gap, so the pieces
// on the blocks stay visible
function nextMark(state, a) {
  if (a.type === 'slide') {
    let out = '';
    for (const [from] of slideChain(a.origin, a.gap)) {
      const { x, y } = blockXY(from);
      out += `<rect x="${x + 6}" y="${y + 6}" width="188" height="188" rx="5" fill="none" stroke="${BLUE}" stroke-width="7" stroke-dasharray="16 10"/>`;
    }
    const o = blockXY(a.origin), g = blockXY(a.gap);
    return out + arrow(o.x + 100, o.y + 100, g.x + 100, g.y + 100, { fill: 'rgba(28,111,184,.62)', width: 34, head: 44, short: 30, stroke: 'rgba(255,255,255,.8)', strokeWidth: 3 });
  }
  const marks = [[a.from, a.to]];
  if (a.castle) marks.push([a.castle.rookFrom, a.castle.rookTo]);
  // A castle's two arrows run along the same line, so they sit either side of it
  const side = a.castle ? 20 : 0;
  const k0 = centre(a.from), k1 = centre(a.to), klen = Math.hypot(k1.x - k0.x, k1.y - k0.y);
  const px = -(k1.y - k0.y) / klen, py = (k1.x - k0.x) / klen; // across the king's path
  return marks.map(([f, t], i) => {
    const p = centre(f), q = centre(t), nx = px * side * (i ? 1 : -1), ny = py * side * (i ? 1 : -1);
    return arrow(p.x + nx, p.y + ny, q.x + nx, q.y + ny, { fill: MOVE_ARROW, width: 16, head: 24, short: 18 });
  }).join('');
}

// What the last action did, as the game marks it
function lastMark(before, a) {
  if (a.type === 'move') return [a.from, a.to].map(s => { const { x, y } = sqXY(s); return `<rect x="${x}" y="${y}" width="100" height="100" fill="${T.last}"/>`; }).join('');
  let out = '';
  const step = Math.sign((a.origin >> 2) - (a.gap >> 2)) * 4 + Math.sign((a.origin & 3) - (a.gap & 3));
  for (let b = a.gap; b !== a.origin; b += step) {
    const { x, y } = blockXY(b);
    out += `<rect x="${x + 5}" y="${y + 5}" width="190" height="190" rx="4" fill="none" stroke="${T.trace}" stroke-width="8"/>`;
  }
  const o = blockXY(a.origin), g = blockXY(a.gap);
  const dx = Math.sign(g.x - o.x), dy = Math.sign(g.y - o.y);
  out += `<rect x="${g.x + 70}" y="${g.y + 70}" width="60" height="60" fill="none" stroke="${T.trace}" stroke-width="4" stroke-dasharray="8 8"/>`;
  return out + arrow(o.x + 100 + dx * 70, o.y + 100 + dy * 70, g.x + 100, g.y + 100, { fill: T.traceArrow, width: 20, head: 34, short: 44 });
}

// The legal moves of the piece on `from`: a tint on it, a dot for a move, a ring for a capture
function movesMark(state, from) {
  const { x, y } = sqXY(from);
  let out = `<rect x="${x}" y="${y}" width="100" height="100" fill="${T.select}"/>`;
  const seen = new Set();
  for (const a of generate(state.pos, CANON)) {
    if (a.type !== 'move' || a.from !== from || seen.has(a.to)) continue;
    seen.add(a.to);
    const c = centre(a.to);
    out += state.pos.squares[a.to] || a.ep
      ? `<circle cx="${c.x}" cy="${c.y}" r="43" fill="none" stroke="${T.dot}" stroke-width="10"/>`
      : `<circle cx="${c.x}" cy="${c.y}" r="16" fill="${T.dot}"/>`;
  }
  return out;
}

// The red line from each piece giving check to the king it attacks
function checkMark(pos) {
  const me = pos.toMove, k = kingSquare(pos, me);
  if (k < 0 || !inCheck(pos, me)) return '';
  const z = centre(k);
  return attackers(pos, k, opponent(me)).map(s => {
    const a = centre(s);
    return `<line x1="${a.x}" y1="${a.y}" x2="${z.x}" y2="${z.y}" stroke="${RED}" stroke-width="12" stroke-linecap="round" opacity=".9"/>`;
  }).join('');
}

function blockLabel(b, onGap) {
  const { x, y } = blockXY(b);
  const name = FILES[(b & 3) * 2] + (7 - (b >> 2) * 2);
  return onGap
    ? `<text x="${x + 100}" y="${y + 100}" text-anchor="middle" dominant-baseline="central" font-size="40" font-weight="800" fill="${GAP_INK}">${name}</text>`
    : `<text x="${x + 100}" y="${y + 100}" text-anchor="middle" dominant-baseline="central" font-size="38" font-weight="800" fill="rgba(0,0,0,.6)" stroke="rgba(255,255,255,.6)" stroke-width="3" paint-order="stroke">${name}</text>`;
}

// ---------- Playing a picture's steps ----------

// state: { pos, tiles } where tiles[b] is the id of the tile now at block b (null: the gap)
function play(spec) {
  const pos0 = spec.start === 'standard' ? startPosition(spec.gap)
    : spec.start === 'empty' ? { ...startPosition(spec.gap), squares: Array(64).fill(null) }
    : makePosition({ pieces: spec.start, gap: spec.gap, toMove: spec.toMove || 'w' });
  const tiles = Array.from({ length: 16 }, (_, b) => (pos0.gaps.includes(b) ? null : b));
  const states = [{ pos: pos0, tiles }];
  const actions = [];
  for (const text of spec.play || []) {
    const st = states[states.length - 1];
    const found = matchTyped(st.pos, text, CANON);
    if (!found.action) throw new Error(`${spec.name}: "${text}" isn't legal here (${found.error})`);
    const a = found.action;
    const nextTiles = st.tiles.slice();
    if (a.type === 'slide') {
      for (const [from, to] of slideChain(a.origin, a.gap)) nextTiles[to] = st.tiles[from];
      nextTiles[a.origin] = null;
    }
    actions.push(a);
    states.push({ pos: apply(st.pos, a, CANON), tiles: nextTiles });
  }
  return { states, actions };
}

// ---------- One picture ----------

export function build(spec) {
  // skip: the first actions only reach the position the picture starts from
  const played = play(spec), skip = spec.skip || 0;
  const states = played.states.slice(skip), actions = played.actions.slice(skip);
  const n = states.length;
  const [fromSq, toSq] = (spec.view || 'a1:h8').split(':').map(sqFromName);
  const x0 = Math.min(fromSq & 7, toSq & 7) * SQ, x1 = (Math.max(fromSq & 7, toSq & 7) + 1) * SQ;
  const y0 = Math.min(fromSq >> 3, toSq >> 3) * SQ, y1 = (Math.max(fromSq >> 3, toSq >> 3) + 1) * SQ;
  const W = x1 - x0, H = y1 - y0;
  if (x0 % BLOCK || y0 % BLOCK || W % BLOCK || H % BLOCK) throw new Error(`${spec.name}: the view must cover whole blocks`);

  // Timing: each step is held, then the next action plays
  const hold = i => (spec.holds && spec.holds[i]) || (i === n - 1 ? 2.6 : 1.8);
  const MOVE = 0.55, FADE = 0.35;
  const starts = [];
  let t = FADE;
  for (let i = 0; i < n; i++) { starts.push(t); t += hold(i) + (i < n - 1 ? MOVE : 0); }
  const total = t + FADE * 2; // fade out, jump back, fade in (the first FADE)
  const animated = n > 1;
  const still = spec.still ?? 0;
  const pct = s => fmt((s / total) * 100) + '%';

  const css = [];
  let uid = 0;
  // An element whose value (a transform or an opacity) is given for each step
  const track = (prop, values) => {
    const base = `${prop}:${values[still]}`;
    if (!animated || values.every(v => v === values[0])) return { style: base, cls: '' };
    const name = 'k' + (++uid);
    const frames = [];
    for (let i = 0; i < n; i++) {
      frames.push([starts[i], values[i]], [starts[i] + hold(i), values[i]]);
    }
    frames.push([total - FADE, values[n - 1]], [total - FADE + 0.01, values[0]], [total, values[0]]);
    frames.unshift([0, values[0]]);
    css.push(`@keyframes ${name}{${frames.map(([s, v]) => `${pct(s)}{${prop}:${v}}`).join('')}}.${name}{animation:${name} ${fmt(total)}s ease-in-out infinite}`);
    return { style: base, cls: name };
  };
  // An overlay shown only while step i is held
  const during = i => {
    const values = states.map((_, j) => (j === i ? 1 : 0));
    if (!animated) return { style: 'opacity:1', cls: '' };
    const name = 'k' + (++uid);
    const on = starts[i], off = starts[i] + hold(i);
    const frames = [[0, 0], [Math.max(0, on), 0], [on + 0.15, 1], [off - 0.1, 1], [off + 0.05, 0], [total, 0]];
    if (i === 0) frames.splice(0, 2, [0, 0], [FADE, 1]);
    css.push(`@keyframes ${name}{${frames.map(([s, v]) => `${pct(s)}{opacity:${v}}`).join('')}}.${name}{animation:${name} ${fmt(total)}s linear infinite}`);
    return { style: `opacity:${values[still]}`, cls: name };
  };
  const attrs = ({ style, cls }) => (cls ? ` class="${cls}"` : '') + ` style="${style}"`;

  // Layer 1: the floor of every block that is the gap at some step
  let floor = '';
  const floors = new Set();
  states.forEach(s => s.tiles.forEach((id, b) => { if (id === null) floors.add(b); }));
  for (const b of floors) {
    const { x, y } = blockXY(b);
    floor += `<rect x="${x}" y="${y}" width="200" height="200" fill="${GAP}"/>`
      + `<rect x="${x}" y="${y}" width="200" height="26" fill="url(#shade-top)"/><rect x="${x}" y="${y}" width="26" height="200" fill="url(#shade-left)"/>`;
    if (spec.gapLabel !== false) floor += blockLabel(b, true);
  }

  // Layer 2: the tiles (each block's four squares), which move when slid
  let tiles = '';
  for (let id = 0; id < 16; id++) {
    if (states[0].tiles.indexOf(id) < 0) continue;
    const home = blockXY(id);
    const values = states.map(s => { const at = blockXY(s.tiles.indexOf(id)); return `translate(${at.x - home.x}px,${at.y - home.y}px)`; });
    const s0 = blockTopLeft(id);
    let inner = '';
    for (const off of [0, 1, 8, 9]) { const { x, y } = sqXY(s0 + off); inner += `<rect x="${x}" y="${y}" width="100" height="100" fill="${light(s0 + off) ? LIGHT : DARK}"/>`; }
    inner += `<rect x="${home.x + 1.5}" y="${home.y + 1.5}" width="197" height="197" fill="none" stroke="rgba(0,0,0,${spec.seams ? '.55' : '.3'})" stroke-width="${spec.seams ? 5 : 3}"/>`;
    if (spec.blockNames) inner += blockLabel(id, false);
    tiles += `<g${attrs(track('transform', values))}>${inner}</g>`;
  }

  // Layer 3: coordinates, fixed to places as on the board
  let coords = '';
  const left = x0 / SQ, bottom = y1 / SQ - 1;
  for (let r = y0 / SQ; r < y1 / SQ; r++) {
    const s = r * 8 + left;
    coords += `<text x="${left * SQ + 6}" y="${r * SQ + 27}" font-size="26" font-weight="700" fill="${light(s) ? DARK : LIGHT}">${8 - r}</text>`;
  }
  for (let c = left; c < x1 / SQ; c++) {
    const s = bottom * 8 + c;
    coords += `<text x="${c * SQ + 94}" y="${bottom * SQ + 93}" font-size="26" font-weight="700" text-anchor="end" fill="${light(s) ? DARK : LIGHT}">${FILES[c]}</text>`;
  }

  // Layer 4: what each step shows under the pieces (last action, selection, dots, check)
  const under = [], over = [];
  states.forEach((st, i) => {
    const step = (spec.steps && spec.steps[i]) || {};
    let u = '', o = '';
    if (i > 0 && step.last !== false) u += lastMark(states[i - 1].pos, actions[i - 1]);
    if (step.moves) u += movesMark(st, sqFromName(step.moves));
    const k = kingSquare(st.pos, st.pos.toMove);
    if (k >= 0 && inCheck(st.pos, st.pos.toMove)) { const c = centre(k); u += `<circle cx="${c.x}" cy="${c.y}" r="50" fill="url(#glow)"/>`; }
    if (step.checkLine !== false) o += checkMark(st.pos);
    if (step.slides) o += slideOptions(st.pos, CANON).map(slideMarker).join('');
    if (i < n - 1 && step.next !== false) o += nextMark(st, actions[i]);
    for (const s of step.crosses || []) o += cross(sqFromName(s));
    if (u) under.push(`<g${attrs(during(i))}>${u}</g>`);
    if (o) over.push(`<g${attrs(during(i))}>${o}</g>`);
  });

  // Layer 5: the pieces. A piece that changes (a promotion) is a new piece in its place.
  let pieces = '';
  const used = new Set();
  const keys = new Map(); // "id:type:colour" -> square at each step (or -1)
  states.forEach((st, i) => st.pos.squares.forEach((p, s) => {
    if (!p) return;
    const key = `${p.id}:${p.c}${p.t.toUpperCase()}`;
    if (!keys.has(key)) keys.set(key, Array(n).fill(-1));
    keys.get(key)[i] = s;
  }));
  for (const [key, at] of keys) {
    const sym = key.split(':')[1];
    used.add(sym);
    const first = at.find(s => s >= 0);
    const home = sqXY(first);
    // Where it is at each step; while absent it stays where it was last (or will be next)
    const where = at.map((s, i) => (s >= 0 ? s : (at.slice(0, i).reverse().find(q => q >= 0) ?? first)));
    const moveVals = where.map(s => { const p = sqXY(s); return `translate(${p.x - home.x}px,${p.y - home.y}px)`; });
    const opVals = at.map(s => (s >= 0 ? 1 : 0));
    const mv = track('transform', moveVals), op = track('opacity', opVals);
    const use = `<use href="#${sym}" x="${home.x}" y="${home.y}" width="100" height="100"/>`;
    pieces += `<g${attrs(mv)}><g${attrs(op)}>${use}</g></g>`;
  }

  // The whole board fades out and back in when the animation starts again
  let fade = { style: 'opacity:1', cls: '' };
  if (animated) {
    css.push(`@keyframes fade{0%{opacity:0}${pct(FADE)}{opacity:1}${pct(total - FADE * 2)}{opacity:1}${pct(total - FADE)}{opacity:0}100%{opacity:0}}.fade{animation:fade ${fmt(total)}s linear infinite}`);
    fade = { style: 'opacity:1', cls: 'fade' };
  }

  const defs = [...used].sort().map(s => `<symbol id="${s}" viewBox="0 0 45 45">${SYMBOLS[s]}</symbol>`).join('')
    + `<linearGradient id="shade-top" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#000" stop-opacity=".7"/><stop offset="1" stop-color="#000" stop-opacity="0"/></linearGradient>`
    + `<linearGradient id="shade-left" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#000" stop-opacity=".7"/><stop offset="1" stop-color="#000" stop-opacity="0"/></linearGradient>`
    + `<radialGradient id="glow"><stop offset="0" stop-color="#ff0000"/><stop offset=".25" stop-color="#e70000"/><stop offset=".89" stop-color="#a90000" stop-opacity="0"/><stop offset="1" stop-color="#9e0000" stop-opacity="0"/></radialGradient>`;
  const style = css.length ? `<style>${css.join('')}@media (prefers-reduced-motion:reduce){*{animation:none!important}}</style>` : '';
  const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x0} ${y0} ${W} ${H}" width="${(W / SQ) * PX}" height="${(H / SQ) * PX}" role="img" font-family="system-ui,-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif">`
    + `<title>${esc(spec.title)}</title>${style}<defs>${defs}</defs>`
    + `<clipPath id="view"><rect x="${x0}" y="${y0}" width="${W}" height="${H}" rx="8"/></clipPath>`
    + `<g clip-path="url(#view)"><rect x="${x0}" y="${y0}" width="${W}" height="${H}" fill="${GAP}"/>`
    + `<g${attrs(fade)}>${floor}${tiles}${coords}${under.join('')}${pieces}${over.join('')}</g></g></svg>\n`;
}

// ---------- The pictures ----------

export const PICTURES = [
  { name: 'board', title: 'The starting position. The board is cut into 16 blocks of 2×2 squares; the dark block in the middle of White\'s side is the gap.',
    start: 'standard', gap: 'e3', seams: true },
  { name: 'block-names', title: 'Every block is named after its bottom-left square: a1, c1, e1 and g1 along the bottom, up to a7, c7, e7 and g7 along the top.',
    start: 'empty', gap: 'e3', blockNames: true, seams: true, gapLabel: false },
  { name: 'move-rook', title: 'A white rook on b4. It can move along the b-file and along rank 4 as far as d4, but no further: the gap on e3 is in the way, so it can\'t reach the black queen on h4.',
    start: 'wKa1 wRb4 bQh4 bKh8', gap: 'e3', steps: [{ moves: 'b4' }] },
  { name: 'move-knight', title: 'A white knight on d3, next to the gap. It can jump over the gap to e5, but it can\'t land on f4, which is part of the gap.',
    start: 'wKa1 wNd3 bKh8', gap: 'e3', steps: [{ moves: 'd3', crosses: ['f4'] }] },
  { name: 'slide', title: 'White slides the block e1 up into the gap. The king, bishop and two pawns on it move up with it, and the gap is now where the block was.',
    start: 'standard', gap: 'e3', play: ['@e1-e3'] },
  { name: 'push', title: 'White pushes the block e7 down. It moves the whole line: e5 drops into the gap, e7 drops into e5, and Black\'s king goes with it. The gap ends up at e7.',
    start: 'standard', gap: 'e3', play: ['@e7-e3'] },
  { name: 'ko', title: 'White has just slid the block e1 up. Black now has six slides: three are open (blue arrows), and the three that would push White\'s block back down are barred by ko (grey).',
    start: 'standard', gap: 'e3', play: ['@e1-e3'], steps: [{}, { slides: true }], still: 1, holds: [1.4, 3.6] },
  { name: 'check', title: 'White\'s queen waits on b3. White pushes the e7 line down, which drags Black\'s king to e6, right into the queen\'s line: check.',
    start: 'standard', gap: 'e3', play: ['c3', 'Nc6', 'Qb3', 'Nf6', '@e7-e3'], skip: 4, still: 1, holds: [1.8, 3] },
  { name: 'check-escape', title: 'Black is in check, and every slide is barred: three by ko (grey) and three because they would leave the king in check (red crosses). So Black blocks the check with a pawn, d7 to d5.',
    start: 'standard', gap: 'e3', play: ['c3', 'Nc6', 'Qb3', 'Nf6', '@e7-e3', 'd5'], skip: 5, steps: [{ slides: true, last: false }], holds: [3.4, 2.4] },
  { name: 'pawn-first', title: 'A pawn that has never moved may step one square or two: the pawn on e2 can go to e3 or e4.',
    start: 'standard', gap: 'e5', steps: [{ moves: 'e2' }] },
  { name: 'en-passant', title: 'En passant. Black\'s pawn steps two squares, from d7 to d5, landing beside White\'s pawn on e5. On the very next turn White\'s pawn captures it as if it had stepped only one square: it moves to d6 and the black pawn is removed.',
    start: 'wKe1 wP*e5 bPd7 bKe8', gap: 'g1', toMove: 'b', view: 'a3:h8', play: ['d5', 'exd6'], steps: [{}, { moves: 'e5', next: false }, {}], still: 1, holds: [1.6, 2.4, 2.6] },
  { name: 'promotion', title: 'Promotion. White\'s pawn reaches the far end of the board and becomes a queen.',
    start: 'wKe1 wP*b7 bKh8', gap: 'e3', view: 'a5:h8', play: ['b8=Q'] },
  { name: 'promotion-slide', title: 'Promotion by slide. White slides the block c5 up into the gap at c7. The pawn on c6 rides up to c8, the far end, and becomes a queen at once.',
    start: 'wKg1 wP*c6 bKh6', gap: 'c7', view: 'a5:h8', play: ['@c5-c7=Q'] },
  { name: 'castling', title: 'Castling. The king moves two squares toward the rook, from e1 to g1, and the rook jumps over it to f1.',
    start: 'wKe1 wRh1 wPf2 wPg2 wPh2 bKe8', gap: 'c3', view: 'a1:h4', play: ['O-O'] },
  { name: 'castling-vertical', title: 'Castling up the board. After slides, this king on e1 and rook on e5 are in the same column, and neither has moved. The king moves two squares toward the rook, to e3, and the rook jumps over it to e2.',
    start: 'wKe1 wRe5 bKh8', gap: 'a7', view: 'a1:h6', play: ['Ke1-e3'] },
];

export function buildAll() {
  const out = {};
  for (const spec of PICTURES) out[`${spec.name}.svg`] = build(spec);
  return out;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const files = buildAll();
  if (process.argv.includes('--check')) {
    // Git may check files out with Windows line endings; only the content matters
    const stale = Object.entries(files).filter(([f, svg]) => !existsSync(path.join(OUT, f)) || readFileSync(path.join(OUT, f), 'utf8').replace(/\r\n/g, '\n') !== svg).map(([f]) => f);
    console.log(stale.length ? `The guide's pictures are out of date (${stale.join(', ')}): run npm run guide.` : 'The guide\'s pictures are up to date.');
    process.exit(stale.length ? 1 : 0);
  }
  mkdirSync(OUT, { recursive: true });
  for (const [f, svg] of Object.entries(files)) writeFileSync(path.join(OUT, f), svg);
  console.log(`Drew ${Object.keys(files).length} pictures in assets/guide/.`);
}
