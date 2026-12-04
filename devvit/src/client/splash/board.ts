// A small picture of a position, drawn from the placement field of an SNPC-FEN (js/rules/fen.js:
// FEN with "*" for each gap square). Used by the splash and by the hub's lists, without the
// game code. Colours come from CSS: .mb-l, .mb-d, .mb-g, .mb-gi, .mb-h (see splash.css, hub.css).
import { PIECE_SPRITE } from './pieces';

export const START_FEN = 'rnbqkbnr/pppppppp/8/8/4**2/4**2/PPPPPPPP/RNBQKBNR w KQkq - - - 0 1';
const FILES = 'abcdefgh';

export interface Placement {
  squares: (string | null)[];   // 64, a8 first: 'wK', 'bP' ... or null
  gaps: number[];               // block numbers 0..15, row-major from the a8 corner
  toMove: 'w' | 'b';
}

/** Reads the placement and side to move; null if the text isn't a position */
export function readFen(fen: string | undefined): Placement | null {
  if (!fen || typeof fen !== 'string') return null;
  const [placement, side] = fen.trim().split(/\s+/);
  const rows = placement.split('/');
  if (rows.length !== 8) return null;
  const squares: (string | null)[] = [];
  const gapSquares = new Set<number>();
  for (const row of rows) {
    let n = 0;
    for (const ch of row) {
      if (/[1-8]/.test(ch)) { for (let i = 0; i < Number(ch); i++) squares.push(null); n += Number(ch); }
      else if (ch === '*') { gapSquares.add(squares.length); squares.push(null); n++; }
      else if (/[kqrbnpKQRBNP]/.test(ch)) { squares.push((ch === ch.toUpperCase() ? 'w' : 'b') + ch.toUpperCase()); n++; }
      else return null;
    }
    if (n !== 8) return null;
  }
  const gaps: number[] = [];
  for (const s of gapSquares) { const b = (s >> 4) * 4 + ((s & 7) >> 1); if (!gaps.includes(b)) gaps.push(b); }
  return { squares, gaps, toMove: side === 'b' ? 'b' : 'w' };
}

export const blockName = (b: number): string => FILES[(b & 3) * 2] + (7 - (b >> 2) * 2);
export const squareIndex = (name: string): number => (8 - Number(name[1])) * 8 + FILES.indexOf(name[0]);

/** Puts the piece shapes into the page once (a hidden <svg> at the end of <body>) */
export function ensureSprite(doc: Document = document): void {
  if (doc.getElementById('mb-sprite')) return;
  const holder = doc.createElement('div');
  holder.innerHTML = `<svg id="mb-sprite" width="0" height="0" style="position:absolute" aria-hidden="true" focusable="false">${PIECE_SPRITE}</svg>`;
  doc.body.appendChild(holder.firstChild as Node);
}

export interface BoardOptions {
  flip?: boolean;          // Black at the bottom
  highlight?: string[];    // squares to tint (the last action)
  label?: string;          // what a screen reader hears
  gapLabel?: boolean;      // the gap's block name (default true)
}

/** The board as SVG markup (800 x 800 units, scaled by its box) */
export function boardMarkup(fen: string | undefined, opts: BoardOptions = {}): string {
  const pos = readFen(fen) || readFen(START_FEN)!;
  const flip = !!opts.flip;
  const xy = (s: number) => flip ? { x: (7 - (s & 7)) * 100, y: (7 - (s >> 3)) * 100 } : { x: (s & 7) * 100, y: (s >> 3) * 100 };
  const isGap = (s: number) => pos.gaps.includes((s >> 4) * 4 + ((s & 7) >> 1));
  let out = '';
  for (let s = 0; s < 64; s++) {
    if (isGap(s) || ((s >> 3) + (s & 7)) % 2 === 0) continue;
    const { x, y } = xy(s);
    out += `<rect class="mb-d" x="${x}" y="${y}" width="100" height="100"/>`;
  }
  for (const name of opts.highlight || []) {
    const s = squareIndex(name);
    if (s < 0 || s > 63 || isGap(s)) continue;
    const { x, y } = xy(s);
    out += `<rect class="mb-h" x="${x}" y="${y}" width="100" height="100"/>`;
  }
  for (const b of pos.gaps) {
    const s = (b >> 2) * 16 + (b & 3) * 2;
    const a = xy(s), c = xy(s + 9);
    const x = Math.min(a.x, c.x), y = Math.min(a.y, c.y);
    out += `<rect class="mb-g" x="${x}" y="${y}" width="200" height="200"/>` +
      `<rect x="${x}" y="${y}" width="200" height="22" fill="#000" opacity=".28"/><rect x="${x}" y="${y + 22}" width="22" height="178" fill="#000" opacity=".28"/>`;
    if (opts.gapLabel !== false) out += `<text class="mb-gi" x="${x + 100}" y="${y + 112}" text-anchor="middle" font-size="40" font-weight="800">${blockName(b)}</text>`;
  }
  for (let s = 0; s < 64; s++) {
    const p = pos.squares[s];
    if (!p) continue;
    const { x, y } = xy(s);
    out += `<use href="#mb-${p}" x="${x}" y="${y}" width="100" height="100"/>`;
  }
  const label = opts.label ? ` role="img" aria-label="${escapeAttr(opts.label)}"` : ' aria-hidden="true"';
  return `<svg class="mb" viewBox="0 0 800 800"${label} focusable="false"><rect class="mb-l" width="800" height="800"/>${out}</svg>`;
}

function escapeAttr(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}
