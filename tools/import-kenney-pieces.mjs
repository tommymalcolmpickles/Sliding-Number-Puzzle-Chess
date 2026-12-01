// Makes the Bold piece set (assets/pieces/bold/) from Kenney's Board Game Icons (CC0).
//
//   node tools/import-kenney-pieces.mjs "<Kenney folder>/Icons/Board Game Icons/Vector/Icons"
//   npm run pieces
//
// Kenney draws each chess piece as one solid silhouette (chess_king.svg ... chess_pawn.svg),
// in white, around its own centre. This scales all six by the same amount (so the king
// stays taller than the pawn), stands them on one base line in a 45 × 45 square like the
// standard set, and makes two colours: white with a dark outline, and near-black with a
// light outline, so both read on light and dark squares.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const source = process.argv[2];
if (!source) { console.error('usage: node tools/import-kenney-pieces.mjs <folder with chess_king.svg ...>'); process.exit(2); }
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'assets', 'pieces', 'bold');
const names = { k: 'king', q: 'queen', r: 'rook', b: 'bishop', n: 'knight', p: 'pawn' };
const SIZE = 45, TALLEST = 37, BASE = 41.5;      // the king is 37 units tall; every piece stands on y = 41.5
const COLOURS = {
  w: { fill: '#ffffff', stroke: '#1d1f24' },
  b: { fill: '#1d1f24', stroke: '#e9ecf1' },
};
const OUTLINE = 1.6;                              // in the 45-unit square

// Each piece's path and its extent (every coordinate in it, control points included)
const shapes = {};
for (const [t, name] of Object.entries(names)) {
  const svg = readFileSync(path.join(source, `chess_${name}.svg`), 'utf8');
  const paths = [...svg.matchAll(/<path[^>]*\sd="([^"]+)"/g)].map(m => m[1]);
  if (paths.length !== 1) throw new Error(`chess_${name}.svg: expected one path, found ${paths.length}`);
  if (/[a-z]/.test(paths[0].replace(/e-?\d/g, ''))) throw new Error(`chess_${name}.svg: relative path commands aren't handled`);
  const numbers = paths[0].match(/-?\d*\.?\d+(?:e-?\d+)?/g).map(Number);
  const xs = numbers.filter((_, i) => i % 2 === 0), ys = numbers.filter((_, i) => i % 2 === 1);
  shapes[t] = { d: paths[0], minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
}
const scale = TALLEST / Math.max(...Object.values(shapes).map(s => s.maxY - s.minY));
const round = n => Math.round(n * 1000) / 1000;

mkdirSync(out, { recursive: true });
for (const [c, colour] of Object.entries(COLOURS)) {
  for (const [t, s] of Object.entries(shapes)) {
    const dx = SIZE / 2 - ((s.minX + s.maxX) / 2) * scale, dy = BASE - s.maxY * scale;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${SIZE} ${SIZE}">` +
      `<path transform="matrix(${round(scale)} 0 0 ${round(scale)} ${round(dx)} ${round(dy)})" fill="${colour.fill}" stroke="${colour.stroke}" ` +
      `stroke-width="${round(OUTLINE / scale)}" stroke-linejoin="round" paint-order="stroke" d="${s.d}"/></svg>\n`;
    writeFileSync(path.join(out, `${c}${t.toUpperCase()}.svg`), svg);
  }
}
console.log(`Wrote 12 pieces to ${path.relative(root, out)} (scale ${round(scale)}). Now run npm run pieces.`);
