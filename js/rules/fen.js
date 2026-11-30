// SNPC-FEN: a position as one line of text (ideas/sliding-chess-v2/notation.md, section 5).
//
// Standard FEN can't express the gap, castling in four directions, double-step rights on
// pawns that slides have moved, or ko. SNPC-FEN is FEN with those added, in eight fields:
//
//   1 placement   rank 8 to rank 1, as FEN, with "*" for each gap square
//   2 to move     w or b
//   3 castling    every unmoved rook of a colour whose king is unmoved. K Q k q stand for
//                 rooks on h1 a1 h8 a8; any other rook by its square, with an uppercase file
//                 for White (E5) and lowercase for Black (d4). "-" if none
//   4 en passant  the en passant square, only if the capture can actually be played; else "-"
//   5 double step the pawns whose double-step right differs from the default (a pawn on its
//                 own second rank has it, any other pawn doesn't), as squares; else "-"
//   6 ko          the slide ko forbids, in machine form (@e3e5), only if ko really takes a
//                 slide away; else "-"
//   7 halfmove    turns since the last capture, pawn move or promotion (slides count)
//   8 fullmove    as FEN
//
// Fields 1-6 are exactly the repetition rule's "same position" (core.positionKey).
import { CANON, sqName, sqFromName, blockName, blockFromName, blockOf, kingSquare, slideOptions, positionKey } from './core.js';

const LETTER = { k: 'k', q: 'q', r: 'r', b: 'b', n: 'n', p: 'p' };

/** The position as an SNPC-FEN string. */
export function toFEN(pos, rules = CANON) {
  const S = pos.squares;
  const gapSq = i => pos.gaps.indexOf(blockOf(i)) !== -1;

  // 1. Placement
  const rows = [];
  for (let r = 0; r < 8; r++) {
    let row = '', empty = 0;
    for (let c = 0; c < 8; c++) {
      const i = r * 8 + c, p = S[i];
      if (p) { if (empty) { row += empty; empty = 0; } row += p.c === 'w' ? p.t.toUpperCase() : p.t; }
      else if (gapSq(i)) { if (empty) { row += empty; empty = 0; } row += '*'; }
      else empty++;
    }
    if (empty) row += empty;
    rows.push(row);
  }

  // 3. Castling: White's rooks, then Black's; shorthand first, then by square in board order
  let castling = '';
  for (const color of ['w', 'b']) {
    const k = kingSquare(pos, color);
    if (k < 0 || S[k].moved) continue;
    const short = color === 'w' ? { 63: 'K', 56: 'Q' } : { 7: 'k', 0: 'q' };
    const rooks = [];
    for (let i = 0; i < 64; i++) { const p = S[i]; if (p && p.t === 'r' && p.c === color && !p.moved) rooks.push(i); }
    const named = rooks.filter(i => short[i]).map(i => short[i]).sort((a, b) => 'KQkq'.indexOf(a) - 'KQkq'.indexOf(b));
    const others = rooks.filter(i => !short[i]).map(i => {
      const n = sqName(i);
      return (color === 'w' ? n[0].toUpperCase() : n[0]) + n[1];
    });
    castling += named.join('') + others.join('');
  }

  // 4. En passant: only if the capture is really available (positionKey decides the same way)
  const key = positionKey(pos, rules).split(' ');
  const ep = key[2];

  // 5. Double step: exceptions to the default
  let doubles = '';
  for (let i = 0; i < 64; i++) {
    const p = S[i];
    if (!p || p.t !== 'p') continue;
    const home = (i >> 3) === (p.c === 'w' ? 6 : 1);
    if (home === p.moved) doubles += sqName(i); // home but moved, or away but unmoved
  }

  // 6. Ko: written only when it takes a slide away from the side to move
  // Under line ko every push into the gap along the line is barred, however long, so the
  // ko is written in one standard form: the one-block push.
  let ko = '-';
  if (pos.ko && slideOptions(pos, rules).some(s => s.status === 'ko')) {
    let origin = pos.ko.origin;
    if (rules.ko === 'line') {
      const g = pos.ko.gap;
      origin = g + Math.sign((origin >> 2) - (g >> 2)) * 4 + Math.sign((origin & 3) - (g & 3));
    }
    ko = '@' + blockName(origin) + blockName(pos.ko.gap);
  }

  return [rows.join('/'), pos.toMove, castling || '-', ep, doubles || '-', ko, pos.halfmove, pos.fullmove].join(' ');
}

/** Reads an SNPC-FEN string into a position. Throws on anything malformed. */
export function fromFEN(text) {
  const fields = String(text).trim().split(/\s+/);
  if (fields.length !== 8) throw new Error('SNPC-FEN needs 8 fields, found ' + fields.length);
  const [placement, toMove, castling, epField, doubleField, koField, halfField, fullField] = fields;

  const squares = Array(64).fill(null), gapSquares = [];
  const rows = placement.split('/');
  if (rows.length !== 8) throw new Error('the placement needs 8 ranks');
  let id = 0;
  rows.forEach((row, r) => {
    let c = 0;
    for (const ch of row) {
      if (/[1-8]/.test(ch)) { c += Number(ch); continue; }
      if (c > 7) throw new Error(`rank ${8 - r} is too long`);
      if (ch === '*') gapSquares.push(r * 8 + c);
      else {
        const t = LETTER[ch.toLowerCase()];
        if (!t) throw new Error('unknown piece letter: ' + ch);
        const color = ch === ch.toUpperCase() ? 'w' : 'b';
        // Kings and rooks are fixed by the castling field; pawns by the double-step field
        squares[r * 8 + c] = { id: ++id, t, c: color, moved: t !== 'p' };
      }
      c++;
    }
    if (c !== 8) throw new Error(`rank ${8 - r} doesn't have 8 squares`);
  });

  // The gap: whole blocks only
  const gaps = [...new Set(gapSquares.map(blockOf))].sort((a, b) => a - b);
  if (!gaps.length) throw new Error('there is no gap');
  for (const b of gaps) {
    const top = (b >> 2) * 16 + (b & 3) * 2;
    for (const off of [0, 1, 8, 9]) if (!gapSquares.includes(top + off)) throw new Error('the gap must cover whole blocks: ' + blockName(b));
  }

  if (toMove !== 'w' && toMove !== 'b') throw new Error('side to move must be w or b');

  // Pawns: unmoved on their own second rank, unless listed
  for (let i = 0; i < 64; i++) {
    const p = squares[i];
    if (p && p.t === 'p') p.moved = (i >> 3) !== (p.c === 'w' ? 6 : 1);
  }
  if (doubleField !== '-') {
    const list = doubleField.match(/[a-h][1-8]/g) || [];
    if (list.join('') !== doubleField) throw new Error('bad double-step field: ' + doubleField);
    for (const n of list) {
      const p = squares[sqFromName(n)];
      if (!p || p.t !== 'p') throw new Error('double-step field names a square without a pawn: ' + n);
      p.moved = !p.moved;
    }
  }

  // Castling: the listed rooks and their kings are unmoved
  if (castling !== '-') {
    const short = { K: 'h1', Q: 'a1', k: 'h8', q: 'a8' };
    const tokens = castling.match(/[KQkq](?![1-8])|[A-Ha-h][1-8]/g) || [];
    if (tokens.join('') !== castling) throw new Error('bad castling field: ' + castling);
    for (const tok of tokens) {
      const color = short[tok] ? (tok === tok.toUpperCase() ? 'w' : 'b') : (tok[0] === tok[0].toUpperCase() ? 'w' : 'b');
      const sq = sqFromName(short[tok] || tok.toLowerCase());
      const rook = squares[sq];
      if (!rook || rook.t !== 'r' || rook.c !== color) throw new Error('castling field names a square without that rook: ' + tok);
      rook.moved = false;
      const k = squares.findIndex(p => p && p.t === 'k' && p.c === color);
      if (k < 0) throw new Error('castling field for a side without a king');
      squares[k].moved = false;
    }
  }

  const ep = epField === '-' ? null : { sq: sqFromName(epField), by: toMove === 'w' ? 'b' : 'w' };

  let ko = null;
  if (koField !== '-') {
    const m = koField.match(/^@([a-h][1-8])([a-h][1-8])$/);
    if (!m) throw new Error('bad ko field: ' + koField);
    ko = { origin: blockFromName(m[1]), gap: blockFromName(m[2]) };
  }

  const halfmove = Number(halfField), fullmove = Number(fullField);
  if (!Number.isInteger(halfmove) || halfmove < 0) throw new Error('bad halfmove clock: ' + halfField);
  if (!Number.isInteger(fullmove) || fullmove < 1) throw new Error('bad fullmove number: ' + fullField);

  for (const sq of gapSquares) if (squares[sq]) throw new Error('a piece stands in the gap');
  return { squares, gaps, toMove, ep, ko, halfmove, fullmove };
}
