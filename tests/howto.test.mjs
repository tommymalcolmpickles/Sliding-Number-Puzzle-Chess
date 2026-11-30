// The in-game How to Play is made from README.md (tools/build-howto.mjs), so the rules a
// player reads in the game and on GitHub are the same text. This fails if they drift apart.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildHowTo } from '../tools/build-howto.mjs';

const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
const index = readFileSync(new URL('../index.html', import.meta.url), 'utf8').replace(/\r\n/g, '\n');

test('the How to Play in index.html is the one made from README.md (run npm run howto if not)', () => {
  const start = index.indexOf('<!-- HOWTO:START'), end = index.indexOf('<!-- HOWTO:END -->');
  assert.ok(start >= 0 && end > start, 'index.html has the HOWTO markers');
  assert.equal(index.slice(start, end + '<!-- HOWTO:END -->'.length), buildHowTo(readme));
});

test('How to Play opens with the four-line quick start and keeps the full rules below', () => {
  const html = buildHowTo(readme);
  assert.equal((html.match(/<li><span>/g) || []).length, 4);
  assert.equal((html.match(/class="qs-diagram"/g) || []).length, 3, 'three diagrams');
  assert.match(html, /<summary>Full rules<\/summary>/);
  assert.match(html, /7\.7\. <strong>Ko: no pushing back\.<\/strong>/);
  assert.match(html, /<table>/, 'the odd-cases table');
  assert.doesNotMatch(html, /section 11|\[11\]/, 'no section numbers from v1.2');
});
