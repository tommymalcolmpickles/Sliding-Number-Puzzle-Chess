// The piece artwork in index.html is built from assets/pieces/ (tools/build-pieces.mjs).
// This fails if a piece file was changed without rebuilding, or a licence notice is missing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { buildPieces, PIECES } from '../tools/build-pieces.mjs';

const index = readFileSync(new URL('../index.html', import.meta.url), 'utf8').replace(/\r\n/g, '\n');

test('the piece symbols in index.html are the ones made from assets/pieces/ (run npm run pieces if not)', () => {
  const start = index.indexOf('<!-- PIECES:START'), end = index.indexOf('<!-- PIECES:END -->');
  assert.ok(start >= 0 && end > start, 'index.html has the PIECES markers');
  assert.equal(index.slice(start, end + '<!-- PIECES:END -->'.length), buildPieces());
});

test('both sets, Standard and Bold, have all twelve pieces, each a 45 × 45 symbol', () => {
  for (const set of ['standard', 'bold']) {
    for (const piece of PIECES) {
      assert.match(index, new RegExp(`<symbol id="pc-${set}-${piece}" viewBox="0 0 45 45">`), set + ' ' + piece);
    }
  }
});

test('the pieces ship with their licence notice', () => {
  assert.ok(existsSync(new URL('../LICENSES/cburnett-BSD.txt', import.meta.url)));
  const notice = readFileSync(new URL('../LICENSES/cburnett-BSD.txt', import.meta.url), 'utf8');
  assert.match(notice, /Colin M\.L\. Burnett/);
  assert.match(notice, /Redistributions in binary form must reproduce the above copyright notice/);
});
