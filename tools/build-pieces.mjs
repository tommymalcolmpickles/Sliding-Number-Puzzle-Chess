// Builds the piece artwork and the button icons into index.html, so every piece on the
// page (the board, the captured strips, the promotion dialog) and every icon is drawn
// from one copy with <use>.
//
//   npm run pieces              rewrite the piece symbols in index.html
//   npm run pieces -- --check   only report whether index.html is up to date (exit 1 if not)
//
// Each folder in assets/pieces/ is one piece set: twelve files, wK.svg ... bP.svg, each a
// 45 × 45 drawing. A set becomes twelve <symbol>s named pc-<set>-<piece>.
// Each file in assets/icons/ (Material Symbols, Rounded) becomes a <symbol> named
// ic-<file name>; buttons draw them in the text colour.
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const START = '<!-- PIECES:START';
const END = '<!-- PIECES:END -->';
export const PIECES = ['wK', 'wQ', 'wR', 'wB', 'wN', 'wP', 'bK', 'bQ', 'bR', 'bB', 'bN', 'bP'];

export function buildPieces(piecesDir = path.join(root, 'assets', 'pieces'), iconsDir = path.join(root, 'assets', 'icons')) {
  const sets = readdirSync(piecesDir, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name).sort();
  let html = `${START} (made from assets/pieces/ and assets/icons/ by tools/build-pieces.mjs: run npm run pieces) -->\n`;
  html += '<svg class="piece-sprite" width="0" height="0" aria-hidden="true" focusable="false">\n';
  for (const set of sets) {
    for (const piece of PIECES) {
      const file = readFileSync(path.join(piecesDir, set, piece + '.svg'), 'utf8').trim();
      const m = file.match(/^<svg\b([^>]*)>([\s\S]*)<\/svg>$/);
      if (!m) throw new Error(`${set}/${piece}.svg isn't a single <svg> element`);
      const viewBox = (m[1].match(/viewBox="([^"]+)"/) || [])[1] || '0 0 45 45';
      html += `<symbol id="pc-${set}-${piece}" viewBox="${viewBox}">${m[2]}</symbol>\n`;
    }
  }
  for (const file of readdirSync(iconsDir).filter(f => f.endsWith('.svg')).sort()) {
    const svg = readFileSync(path.join(iconsDir, file), 'utf8').trim();
    const m = svg.match(/^<svg\b([^>]*)>([\s\S]*)<\/svg>$/);
    if (!m) throw new Error(`icons/${file} isn't a single <svg> element`);
    const viewBox = (m[1].match(/viewBox="([^"]+)"/) || [])[1] || '0 0 24 24';
    html += `<symbol id="ic-${file.replace(/\.svg$/, '')}" viewBox="${viewBox}">${m[2]}</symbol>\n`;
  }
  return html + '</svg>\n' + END;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const indexPath = path.join(root, 'index.html');
  const index = readFileSync(indexPath, 'utf8');
  const crlf = index.includes('\r\n');
  const text = index.replace(/\r\n/g, '\n');
  const a = text.indexOf(START), b = text.indexOf(END);
  if (a < 0 || b < 0) { console.error('index.html has no PIECES markers'); process.exit(2); }
  const next = text.slice(0, a) + buildPieces() + text.slice(b + END.length);
  if (process.argv.includes('--check')) {
    const same = next === text;
    console.log(same ? 'The piece symbols are up to date.' : 'The piece symbols are out of date: run npm run pieces.');
    process.exit(same ? 0 : 1);
  }
  writeFileSync(indexPath, crlf ? next.replace(/\n/g, '\r\n') : next);
  console.log('Piece symbols rebuilt from assets/pieces/.');
}
