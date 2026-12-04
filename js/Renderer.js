// Draws the board. Everything here is a picture of what the Game says: the position, the
// last action, what is selected, which slides are possible. Nothing here decides a rule.
//
// The board is an 800 × 800 drawing (100 per square, 200 per block), scaled by the page.
// It is built in layers, bottom to top:
//   squares   the 64 squares, the gap, coordinates, block names and seams
//   under     highlights that sit under the pieces: last action, selection, check, legal moves
//   pieces    the pieces, drawn from the piece symbols in index.html
//   over      slide markers and the preview of a slide
//   anim      the blocks in flight during a slide
//   flash     short-lived lines and pulses (a check opened by a slide, the gap reveal)
import { slideOptions, slideChain, blockOf, blockFromName } from './rules/core.js';
import { slideDuration, FILES } from './Constants.js';
import { goalText } from './Puzzles.js';

const NS = 'http://www.w3.org/2000/svg';
const SQ = 100, BLOCK = 200, SIZE = 800;
// The board's colours. Each layout (js/Layouts.js) may set its own with setBoardColours();
// these are Classic's.
const CLASSIC = {
  light: '#f0d9b5', dark: '#b58863', gap: '#20232a', gapInk: '#5a6172',
  blue: '#1c6fb8', red: '#d93025', grey: '#9aa0aa', caption: '#0f1220',
  // Highlight colours: the standard set (as on Lichess) and the high-contrast set
  tints: {
    normal: { last: 'rgba(155,199,0,.41)', select: 'rgba(20,85,30,.5)', dot: 'rgba(20,85,30,.5)', trace: 'rgba(120,160,0,.9)', traceArrow: 'rgba(120,160,0,.45)' },
    high: { last: 'rgba(255,221,0,.62)', select: 'rgba(0,80,190,.62)', dot: 'rgba(0,60,160,.92)', trace: '#ffdd00', traceArrow: 'rgba(255,221,0,.7)' },
  },
};
let P = CLASSIC;
/** Sets the board's colours: any of CLASSIC's keys (tints.normal may be given alone); the rest stay Classic's. */
export function setBoardColours(colours = {}) {
  P = { ...CLASSIC, ...colours, tints: { normal: { ...CLASSIC.tints.normal, ...(colours.tints && colours.tints.normal) }, high: CLASSIC.tints.high } };
}

function make(tag, attrs = {}, parent = null, text = null) {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  if (text !== null) node.textContent = text;
  if (parent) parent.appendChild(node);
  return node;
}
function clear(node) {
  if (node.replaceChildren) node.replaceChildren();
  else while (node.firstChild) node.removeChild(node.firstChild);
}
// The board can be turned round, Black at the bottom (for puzzles with Black to move). Every
// drawing goes through these helpers, so turning the board only changes where things land;
// code that works with a direction multiplies it by turn().
let flipped = false;
const turn = () => (flipped ? -1 : 1);
const blockXY = b => (flipped ? { x: (3 - (b & 3)) * BLOCK, y: (3 - (b >> 2)) * BLOCK } : { x: (b & 3) * BLOCK, y: (b >> 2) * BLOCK });
const sqXY = s => (flipped ? { x: (7 - (s & 7)) * SQ, y: (7 - (s >> 3)) * SQ } : { x: (s & 7) * SQ, y: (s >> 3) * SQ });
const sqCentre = s => { const { x, y } = sqXY(s); return { x: x + SQ / 2, y: y + SQ / 2 }; };
const blockSquares = b => { const s = (b >> 2) * 16 + (b & 3) * 2; return [s, s + 1, s + 8, s + 9]; };
const blockLabel = b => FILES[(b & 3) * 2] + (7 - (b >> 2) * 2);
const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/** The address of a piece's symbol in the page: "#pc-standard-wK". */
export function pieceHref(piece, set = 'standard') { return `#pc-${set}-${piece.c}${piece.t.toUpperCase()}`; }

/** A small standalone picture of a piece, for the captured strips and the promotion dialog. */
export function pieceIcon(piece, set = 'standard') {
  const svg = make('svg', { viewBox: '0 0 45 45', class: 'piece-icon', 'aria-hidden': 'true', focusable: 'false' });
  make('use', { href: pieceHref(piece, set) }, svg);
  return svg;
}

export default class Renderer {
  constructor(boardSvg, phaseAbove, phaseBelow, game) {
    this.boardSvg = boardSvg;
    this.phaseAbove = phaseAbove;
    this.phaseBelow = phaseBelow;
    this.game = game;
    this.moving = null;        // the blocks lifted off the board while a slide animates
    this.marks = [];           // the slide markers now shown: [{ origin, status, distance }]
    this.pieceEls = new Map(); // square -> the element of the piece drawn there

    boardSvg.setAttribute('viewBox', `0 0 ${SIZE} ${SIZE}`);
    clear(boardSvg);
    const defs = make('defs', {}, boardSvg);
    // The check glow: red at the king, fading out by the square's edge
    const glow = make('radialGradient', { id: 'check-glow' }, defs);
    make('stop', { offset: '0%', 'stop-color': '#ff0000', 'stop-opacity': '1' }, glow);
    make('stop', { offset: '25%', 'stop-color': '#e70000', 'stop-opacity': '1' }, glow);
    make('stop', { offset: '89%', 'stop-color': '#a90000', 'stop-opacity': '0' }, glow);
    make('stop', { offset: '100%', 'stop-color': '#9e0000', 'stop-opacity': '0' }, glow);
    // The gap is a recess: shadow falls into it from its top and left edges
    for (const [id, x2, y2] of [['gap-shade-top', 0, 1], ['gap-shade-left', 1, 0]]) {
      const shade = make('linearGradient', { id, x1: 0, y1: 0, x2, y2 }, defs);
      make('stop', { offset: '0%', 'stop-color': '#000', 'stop-opacity': '.7' }, shade);
      make('stop', { offset: '100%', 'stop-color': '#000', 'stop-opacity': '0' }, shade);
    }
    for (const name of ['squares', 'under', 'pieces', 'over', 'anim', 'flash']) {
      this[name] = make('g', { class: 'layer-' + name }, boardSvg);
    }
    this.flash.setAttribute('pointer-events', 'none');
  }

  /** True when the board is turned round, Black at the bottom. */
  get flipped() { return flipped; }
  set flipped(value) { flipped = !!value; }

  /** The piece set in use: 'standard' or 'bold'. */
  get set() { return this.game.settings.get('pieceSet'); }
  get tints() { return P.tints[this.game.settings.get('highContrast') ? 'high' : 'normal']; }

  // ---------- The whole board ----------

  drawBoard(game) {
    const pos = game.viewPosition;
    const gaps = game.revealing ? [] : pos.gaps;
    const moving = this.moving || new Set();
    const isFloor = b => gaps.indexOf(b) !== -1 || moving.has(b);
    const settings = game.settings;
    const tints = this.tints;

    // ----- Squares, the gap, coordinates -----
    clear(this.squares);
    for (let s = 0; s < 64; s++) {
      if (isFloor(blockOf(s))) continue;
      const { x, y } = sqXY(s);
      make('rect', { x, y, width: SQ, height: SQ, fill: ((s >> 3) + (s & 7)) % 2 === 0 ? P.light : P.dark, class: 'board-square' }, this.squares);
    }
    for (let b = 0; b < 16; b++) if (isFloor(b)) this.drawFloor(b);
    if (settings.get('seams')) {
      for (let i = 1; i < 4; i++) {
        make('line', { x1: i * BLOCK, y1: 0, x2: i * BLOCK, y2: SIZE, stroke: 'rgba(0,0,0,.45)', 'stroke-width': 3, class: 'seam' }, this.squares);
        make('line', { x1: 0, y1: i * BLOCK, x2: SIZE, y2: i * BLOCK, stroke: 'rgba(0,0,0,.45)', 'stroke-width': 3, class: 'seam' }, this.squares);
      }
    }
    // Coordinates, in the opposite tile colour: ranks down the left edge, files along the
    // bottom (the a-file and rank 1, or the h-file and rank 8 when the board is turned)
    for (let i = 0; i < 8; i++) {
      const rankSq = flipped ? (7 - i) * 8 + 7 : i * 8, fileSq = flipped ? 7 - i : 56 + i;
      const ink = s => (isFloor(blockOf(s)) ? P.gapInk : ((s >> 3) + (s & 7)) % 2 === 0 ? P.dark : P.light);
      make('text', { x: 6, y: i * SQ + 20, 'font-size': 18, 'font-weight': 700, fill: ink(rankSq), class: 'coord' }, this.squares, String(8 - (rankSq >> 3)));
      make('text', { x: i * SQ + 94, y: SIZE - 7, 'font-size': 18, 'font-weight': 700, 'text-anchor': 'end', fill: ink(fileSq), class: 'coord' }, this.squares, FILES[fileSq & 7]);
    }
    // The gap always shows its block name; the other blocks show theirs if asked
    for (const b of gaps) {
      const { x, y } = blockXY(b), hint = !!game.slideHint;
      const label = { 'text-anchor': 'middle', 'dominant-baseline': 'central', 'font-size': 34, 'font-weight': 800 };
      make('text', { ...label, x: x + 100, y: y + (hint ? 86 : 100) + 2, fill: '#0c0d10' }, this.squares, blockLabel(b));
      make('text', { ...label, x: x + 100, y: y + (hint ? 86 : 100), fill: P.gapInk, class: 'gap-label' }, this.squares, blockLabel(b));
      // Until the first slide on this device, the gap says what it is for
      if (hint) make('text', { ...label, x: x + 100, y: y + 126, 'font-size': 22, fill: '#63b3ed', class: 'slide-hint' }, this.squares, 'SLIDE');
    }
    if (settings.get('blockNames')) {
      for (let b = 0; b < 16; b++) {
        if (isFloor(b)) continue;
        const { x, y } = blockXY(b);
        make('text', { x: x + 100, y: y + 100, 'text-anchor': 'middle', 'dominant-baseline': 'central', 'font-size': 20, 'font-weight': 700,
          fill: 'rgba(0,0,0,.6)', stroke: 'rgba(255,255,255,.55)', 'stroke-width': 3, 'paint-order': 'stroke', class: 'block-name' }, this.squares, blockLabel(b));
      }
    }

    // ----- Under the pieces -----
    clear(this.under);
    if (!this.moving) {
      const tint = (s, fill, cls) => { const { x, y } = sqXY(s); make('rect', { x, y, width: SQ, height: SQ, fill, class: cls }, this.under); };
      if (!game.pending && game.lastMove) {
        tint(game.lastMove.from.r * 8 + game.lastMove.from.c, tints.last, 'last-move');
        tint(game.lastMove.to.r * 8 + game.lastMove.to.c, tints.last, 'last-move');
      }
      if (!game.pending && game.lastMoveSlide) this.drawTrace(game.lastMoveSlide, tints);
      if (game.check) tint(game.check.r * 8 + game.check.c, 'url(#check-glow)', 'check-glow');
      // A puzzle hint the player asked for: the piece or block to look at
      const mark = game.puzzles && game.puzzles.current && game.puzzles.current.hintMark;
      if (mark) {
        const at = mark.block !== undefined ? { ...blockXY(mark.block), size: BLOCK } : { ...sqXY(mark.square), size: SQ };
        make('rect', { x: at.x + 5, y: at.y + 5, width: at.size - 10, height: at.size - 10, rx: 6, fill: 'rgba(255,214,10,.18)', stroke: '#ffd60a', 'stroke-width': 8, class: 'hint-mark' }, this.under);
      }
      if (game.sel) {
        tint(game.sel.r * 8 + game.sel.c, tints.select, 'selection');
        for (const m of game.selMoves) {
          const c = sqCentre(m.r * 8 + m.c);
          // A dot for a move, a ring for a capture
          if (m.capture) make('circle', { cx: c.x, cy: c.y, r: 43, fill: 'none', stroke: tints.dot, 'stroke-width': 10, class: 'move-ring' }, this.under);
          else make('circle', { cx: c.x, cy: c.y, r: 16, fill: tints.dot, class: 'move-dot' }, this.under);
        }
      }
    }

    // ----- Pieces -----
    clear(this.pieces);
    this.pieceEls = new Map();
    const atEnd = !game.replay || game.replay.index === game.replay.positions.length - 1;
    const kingMayCastle = {};
    if (settings.get('rights')) {
      for (const c of ['w', 'b']) {
        const king = pos.squares.find(p => p && p.t === 'k' && p.c === c);
        kingMayCastle[c] = !!king && !king.moved && pos.squares.some(p => p && p.t === 'r' && p.c === c && !p.moved);
      }
    }
    for (let s = 0; s < 64; s++) {
      const p = pos.squares[s];
      if (!p || isFloor(blockOf(s))) continue;
      const { x, y } = sqXY(s);
      const use = make('use', { href: pieceHref(p, this.set), x, y, width: SQ, height: SQ, class: 'piece', 'pointer-events': 'none' }, this.pieces);
      // The losing king lies on its side (in a replay, only at the final position)
      if (game.winner && atEnd && p.t === 'k' && p.c !== game.winner) use.setAttribute('transform', `rotate(90 ${x + SQ / 2} ${y + SQ / 2})`);
      this.pieceEls.set(s, use);
      if (settings.get('rights')) {
        // A small square: may still castle. A small dot: a pawn that may still double-step.
        const mark = { fill: '#fff', stroke: '#111', 'stroke-width': 2, class: 'right-mark', 'pointer-events': 'none' };
        if ((p.t === 'k' || p.t === 'r') && !p.moved && kingMayCastle[p.c]) make('rect', { ...mark, x: x + 80, y: y + 8, width: 12, height: 12 }, this.pieces);
        if (p.t === 'p' && !p.moved) make('circle', { ...mark, cx: x + 86, cy: y + 14, r: 6 }, this.pieces);
      }
    }

    // ----- Over the pieces: the six slides, and the preview of one -----
    clear(this.over);
    this.marks = [];
    if (!this.moving && game.mode === 'slide' && game.playing && !game.pending) {
      const preview = game.slidePreview;
      for (const s of slideOptions(game.match.position, game.match.rules)) {
        const status = s.status === 'legal' ? 'legal' : s.status === 'ko' ? 'ko' : 'illegal';
        this.marks.push({ origin: s.origin, status, distance: s.distance });
        // The preview speaks for the blocks it moves; the other slides step back
        if (preview && slideChain(preview.origin, preview.gap).some(([, to]) => to === s.origin || s.origin === preview.origin)) continue;
        const marker = this.drawSlideMarker(s, status);
        if (preview) marker.setAttribute('opacity', 0.3); // the other slides step back while one is previewed
      }
      if (preview) this.drawPreview(game.match.position, preview);
    }
  }

  // The gap, or the place a sliding block has left: a dark recess
  drawFloor(b) {
    const { x, y } = blockXY(b);
    make('rect', { x, y, width: BLOCK, height: BLOCK, fill: P.gap, class: 'gap-square' }, this.squares);
    make('rect', { x, y, width: BLOCK, height: 26, fill: 'url(#gap-shade-top)', class: 'gap-shade' }, this.squares);
    make('rect', { x, y, width: 26, height: BLOCK, fill: 'url(#gap-shade-left)', class: 'gap-shade' }, this.squares);
    make('rect', { x: x + 1, y: y + 1, width: BLOCK - 2, height: BLOCK - 2, fill: 'none', stroke: 'rgba(255,255,255,.07)', 'stroke-width': 2, class: 'gap-shade' }, this.squares);
  }

  // What the last slide did: an outline on each block that moved, where it now stands; a
  // faint mark where the gap was; and one arrow along the way the blocks went.
  drawTrace(slide, tints) {
    const origin = slide.sr * 4 + slide.sc, was = slide.originalGap.sr * 4 + slide.originalGap.sc;
    const step = Math.sign((origin >> 2) - (was >> 2)) * 4 + Math.sign((origin & 3) - (was & 3));
    for (let b = was; b !== origin; b += step) {
      const { x, y } = blockXY(b);
      make('rect', { x: x + 5, y: y + 5, width: BLOCK - 10, height: BLOCK - 10, fill: 'none', stroke: tints.trace, 'stroke-width': 8, rx: 4, class: 'trace-block' }, this.under);
    }
    const a = blockXY(origin), z = blockXY(was);
    const dx = Math.sign(z.x - a.x), dy = Math.sign(z.y - a.y);
    make('rect', { x: z.x + 70, y: z.y + 70, width: 60, height: 60, fill: 'none', stroke: tints.trace, 'stroke-width': 4, 'stroke-dasharray': '8 8', class: 'trace-gap' }, this.under);
    // The arrow starts at the edge of the new gap, so the gap's name stays readable
    this.arrow(this.under, a.x + 100 + dx * 70, a.y + 100 + dy * 70, z.x + 100, z.y + 100, { fill: tints.traceArrow, width: 20, head: 34, short: 44, cls: 'trace-arrow' });
  }

  // A straight arrow from (x1, y1) toward (x2, y2), stopping `short` before the end
  arrow(parent, x1, y1, x2, y2, { fill, width = 20, head = 34, short = 0, stroke = 'none', strokeWidth = 0, cls = '' }) {
    const length = Math.hypot(x2 - x1, y2 - y1) - short;
    const angle = Math.atan2(y2 - y1, x2 - x1) * 180 / Math.PI;
    const w = width / 2, neck = length - head * 1.3;
    const points = [[0, -w], [neck, -w], [neck, -head], [length, 0], [neck, head], [neck, w], [0, w]].map(p => p.join(',')).join(' ');
    return make('polygon', { points, fill, stroke, 'stroke-width': strokeWidth, 'stroke-linejoin': 'round', transform: `translate(${x1} ${y1}) rotate(${angle})`, class: cls, 'pointer-events': 'none' }, parent);
  }

  // One of the six possible slides, marked on the block that would be pushed:
  //   an arrow with the number of blocks it moves (legal), a red cross (it would leave your
  //   king in check), or a grey dashed outline with a struck-out arrow (ko)
  drawSlideMarker(s, status) {
    const { x, y } = blockXY(s.origin), cx = x + 100, cy = y + 100;
    const dr = Math.sign((s.gap >> 2) - (s.origin >> 2)) * turn(), dc = Math.sign((s.gap & 3) - (s.origin & 3)) * turn();
    const g = make('g', { class: 'slide-marker ' + status, 'pointer-events': 'none' }, this.over);
    if (status === 'legal') {
      this.arrow(g, cx - dc * 62, cy - dr * 62, cx + dc * 76, cy + dr * 76, { fill: P.blue, width: 30, head: 40, stroke: '#fff', strokeWidth: 5 });
      make('circle', { cx: cx - dc * 62, cy: cy - dr * 62, r: 25, fill: '#fff', stroke: P.blue, 'stroke-width': 5 }, g);
      make('text', { x: cx - dc * 62, y: cy - dr * 62 + 1, 'text-anchor': 'middle', 'dominant-baseline': 'central', 'font-size': 30, 'font-weight': 800, fill: '#0d2f52', class: 'chip' }, g, String(s.distance));
    } else if (status === 'illegal') {
      for (const [stroke, width] of [['#fff', 28], [P.red, 17]]) {
        make('line', { x1: cx - 38, y1: cy - 38, x2: cx + 38, y2: cy + 38, stroke, 'stroke-width': width, 'stroke-linecap': 'round' }, g);
        make('line', { x1: cx - 38, y1: cy + 38, x2: cx + 38, y2: cy - 38, stroke, 'stroke-width': width, 'stroke-linecap': 'round' }, g);
      }
    } else {
      make('rect', { x: x + 10, y: y + 10, width: BLOCK - 20, height: BLOCK - 20, rx: 6, fill: 'rgba(32,35,42,.28)', stroke: P.grey, 'stroke-width': 6, 'stroke-dasharray': '16 12' }, g);
      this.arrow(g, cx - dc * 56, cy - dr * 56, cx + dc * 60, cy + dr * 60, { fill: P.grey, width: 24, head: 32, stroke: '#2b2f38', strokeWidth: 4 });
      // The strike runs across the arrow
      for (const [stroke, width] of [['#fff', 20], ['#3b404b', 10]]) {
        make('line', { x1: cx - 46, y1: cy - 46, x2: cx + 46, y2: cy + 46, stroke, 'stroke-width': width, 'stroke-linecap': 'round' }, g);
      }
    }
    return g;
  }

  // The preview of a slide: every block of the chain outlined where it would land, with
  // its pieces shown faintly there. For a refused slide, in red, with the line of the
  // check it would open.
  drawPreview(pos, preview) {
    const colour = preview.refused ? P.red : P.blue;
    const g = make('g', { class: 'slide-preview' + (preview.refused ? ' refused' : ''), 'pointer-events': 'none' }, this.over);
    // Each block lands where it will be: its squares cover what is there now, and its
    // pieces are shown a little faded, inside an outline
    for (const [from, to] of slideChain(preview.origin, preview.gap)) {
      const dest = blockXY(to);
      const fromSquares = blockSquares(from), toSquares = blockSquares(to);
      fromSquares.forEach((s, i) => {
        const { x, y } = sqXY(toSquares[i]);
        make('rect', { x, y, width: SQ, height: SQ, fill: ((s >> 3) + (s & 7)) % 2 === 0 ? P.light : P.dark }, g);
        const p = pos.squares[s];
        if (p) make('use', { href: pieceHref(p, this.set), x, y, width: SQ, height: SQ, opacity: 0.72, class: 'ghost-piece' }, g);
      });
      make('rect', { x: dest.x + 5, y: dest.y + 5, width: BLOCK - 10, height: BLOCK - 10, rx: 4, fill: preview.refused ? 'rgba(217,48,37,.14)' : 'rgba(28,111,184,.12)', stroke: colour, 'stroke-width': 9 }, g);
    }
    if (preview.line) {
      const a = sqCentre(preview.line.from), z = sqCentre(preview.line.to);
      make('line', { x1: a.x, y1: a.y, x2: z.x, y2: z.y, stroke: P.red, 'stroke-width': 12, 'stroke-linecap': 'round', opacity: 0.9, class: 'attack-line' }, g);
    }
    if (!preview.refused) {
      const { x, y } = blockXY(preview.origin);
      make('rect', { x: x + 6, y: y + 76, width: 188, height: 48, rx: 24, fill: P.caption, opacity: 0.93, stroke: P.blue, 'stroke-width': 3 }, g);
      make('text', { x: x + 100, y: y + 101, 'text-anchor': 'middle', 'dominant-baseline': 'central', 'font-size': 22, 'font-weight': 700, fill: '#fff', class: 'preview-caption' }, g, 'Tap again to slide');
    }
  }

  // ---------- The turn banners ----------

  // Black's banner is above the board and White's below, where each player sits. The
  // banner of the player to move is lit and says what they are doing.
  // The players' labels (Black above the board, White below) only name the players. The
  // state of the game is in one place, the status line under the board, with a chip in
  // the colour of the player to move.
  setPhaseText(game) {
    const name = c => (c === 'w' ? 'White' : 'Black');
    // The opponent names the players: colours on one device; against the computer, its label
    // says which level it is; online, the players' names (js/opponents/README.md)
    const opp = game.opponent;
    const puzzle = game.puzzles && game.puzzles.current;
    if (game.elements.modeLabel) game.elements.modeLabel.textContent = puzzle && opp.kind === 'local' ? 'Puzzle' : opp.modeLabel;
    const above = opp.label('b'), below = opp.label('w');
    if (this.phaseAbove.textContent !== above) this.phaseAbove.textContent = above;
    if (this.phaseBelow.textContent !== below) this.phaseBelow.textContent = below;
    const { status, statusChip } = game.elements;
    if (!status) return;
    let text, chip = null;
    const classes = ['status'];
    if (puzzle) {
      // A puzzle: who plays and what to find, who is replying, or what just happened
      const me = chip = game.toMove;
      if (puzzle.solved) { text = puzzle.gaveUp ? 'The solution' : 'Solved!'; chip = puzzle.player; }
      else if (game.bannerNote) { text = game.bannerNote; classes.push('nudge'); }
      else if (me !== puzzle.player) text = `${name(me)} replies…`;
      else if (puzzle.offLine) { const left = game.puzzles.movesLeft; text = `${name(me)} to play · ${left === 1 ? 'your last move' : left + ' moves left'}`; }
      else text = `${name(me)} to play · ${goalText(puzzle.puzzle)}`;
      if (game.check && !puzzle.solved) classes.push('in-check');
    } else if (game.replay) text = game.replay.live ? 'Looking back' : 'Replay';
    else if (!game.gapSelected) text = game.revealing ? 'The gap starts here' : game.remote ? game.remote.turnText(null) : 'New game';
    else if (game.winner || game.draw) { text = game.dialogManager.resultTitle(); chip = game.winner; }
    else {
      const me = chip = game.toMove;
      const doing = opp.turnText(me, game.mode); // "White to move", "Novice is thinking…", "Your move"
      if (game.bannerNote) { text = game.bannerNote; classes.push('nudge'); }
      else if (game.check) { text = `Check · ${doing}`; classes.push('in-check'); }
      else text = doing;
    }
    status.textContent = text;
    status.className = classes.join(' ');
    if (statusChip) statusChip.className = 'status-chip' + (chip ? ' chip-' + chip : '');
  }

  // ---------- Motion ----------

  // The blocks of a slide move as one rigid group, lifted slightly off the board (a soft
  // shadow under them), and settle with the landing sound. chain: the blocks that move,
  // as { fromSr, fromSc, toSr, toSc }. callback runs when they have arrived.
  animateMultiSlide(chain, callback) {
    const game = this.game, speed = game.settings.speed;
    if (!chain.length || !speed || typeof requestAnimationFrame !== 'function') { if (callback) callback(); return; }
    game.isSliding = true;
    game.audioManager.playSlide(chain.length);
    const pos = game.match.position;
    const blocks = chain.map(m => m.fromSr * 4 + m.fromSc);
    const dx = (chain[0].toSc - chain[0].fromSc) * BLOCK * turn(), dy = (chain[0].toSr - chain[0].fromSr) * BLOCK * turn();
    this.moving = new Set(blocks);
    this.drawBoard(game); // the board without the lifted blocks
    const group = make('g', { class: 'sliding', 'pointer-events': 'none' }, this.anim);
    for (const b of blocks) {
      const { x, y } = blockXY(b);
      make('rect', { x: x + 7, y: y + 10, width: BLOCK, height: BLOCK, rx: 5, fill: 'rgba(0,0,0,.42)', class: 'lift-shadow' }, group);
    }
    for (const b of blocks) {
      for (const s of blockSquares(b)) {
        const { x, y } = sqXY(s);
        make('rect', { x, y, width: SQ, height: SQ, fill: ((s >> 3) + (s & 7)) % 2 === 0 ? P.light : P.dark }, group);
      }
    }
    for (const b of blocks) {
      for (const s of blockSquares(b)) {
        const p = pos.squares[s];
        if (!p) continue;
        const { x, y } = sqXY(s);
        make('use', { href: pieceHref(p, this.set), x, y, width: SQ, height: SQ }, group);
      }
    }
    const duration = slideDuration(chain.length) * speed;
    let start = null;
    const frame = (stamp) => {
      const t = stamp === undefined ? now() : stamp;
      if (start === null) start = t;
      const progress = Math.min((t - start) / duration, 1);
      const eased = 1 - Math.pow(1 - progress, 3); // ease out: a push that settles
      group.setAttribute('transform', `translate(${dx * eased} ${dy * eased})`);
      if (progress < 1) { requestAnimationFrame(frame); return; }
      this.moving = null;
      clear(this.anim);
      game.isSliding = false;
      game.audioManager.playLanding();
      if (callback) callback();
    };
    requestAnimationFrame(frame);
  }

  // After a move has been played and the board redrawn: the piece glides in from where
  // it came, the rook too in castling, and a captured piece fades out.
  //   move: { from, to, rookFrom?, rookTo?, victim?: { piece, sq } }
  animateMove(move) {
    const speed = this.game.settings.speed;
    if (!speed || typeof requestAnimationFrame !== 'function') return;
    const items = [];
    const glide = (from, to) => {
      const el = this.pieceEls.get(to);
      if (!el || el.getAttribute('transform')) return;
      const a = sqXY(from), z = sqXY(to);
      items.push({ el, dx: a.x - z.x, dy: a.y - z.y });
    };
    glide(move.from, move.to);
    if (move.rookFrom !== undefined) glide(move.rookFrom, move.rookTo);
    let ghost = null;
    if (move.victim) {
      const { x, y } = sqXY(move.victim.sq);
      ghost = make('use', { href: pieceHref(move.victim.piece, this.set), x, y, width: SQ, height: SQ, class: 'captured-ghost', 'pointer-events': 'none' }, this.under);
    }
    if (!items.length && !ghost) return;
    for (const it of items) it.el.setAttribute('transform', `translate(${it.dx} ${it.dy})`);
    const duration = 180 * speed;
    let start = null;
    const frame = (stamp) => {
      const t = stamp === undefined ? now() : stamp;
      if (start === null) start = t;
      const progress = Math.min((t - start) / duration, 1);
      const left = Math.pow(1 - progress, 3);
      for (const it of items) it.el.setAttribute('transform', `translate(${it.dx * left} ${it.dy * left})`);
      if (ghost) ghost.setAttribute('opacity', String(1 - progress));
      if (progress < 1) { requestAnimationFrame(frame); return; }
      for (const it of items) it.el.removeAttribute('transform');
      if (ghost && ghost.parentNode) ghost.parentNode.removeChild(ghost);
    };
    requestAnimationFrame(frame);
  }

  // Lines that draw themselves and then go: the check a slide has just opened, from each
  // attacker to the king. lines: [{ from, to }] (squares).
  flashLines(lines, ms = 1100) {
    const drawn = lines.map(({ from, to }) => {
      const a = sqCentre(from), z = sqCentre(to);
      return make('line', { x1: a.x, y1: a.y, x2: z.x, y2: z.y, stroke: P.red, 'stroke-width': 12, 'stroke-linecap': 'round', pathLength: 1, class: 'signature-line' }, this.flash);
    });
    const timer = setTimeout(() => drawn.forEach(l => { if (l.parentNode) l.parentNode.removeChild(l); }), ms);
    if (timer && timer.unref) timer.unref();
  }

  // The gap reveal: the named blocks pulse once, then done() runs
  pulseBlocks(names, done) {
    const rects = names.map(name => {
      const { x, y } = blockXY(blockFromName(name));
      return make('rect', { x: x + 4, y: y + 4, width: BLOCK - 8, height: BLOCK - 8, rx: 4, class: 'reveal-pulse' }, this.flash);
    });
    setTimeout(() => {
      rects.forEach(r => { if (r.parentNode) r.parentNode.removeChild(r); });
      done();
    }, 1100);
  }
}
