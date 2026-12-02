// The in-game How to Play is made from README.md and RULES.md (tools/build-howto.mjs), so
// the rules a player reads in the game and on GitHub are the same text. This fails if they
// drift apart.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildHowTo } from '../tools/build-howto.mjs';

const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
const rules = readFileSync(new URL('../RULES.md', import.meta.url), 'utf8');
const index = readFileSync(new URL('../index.html', import.meta.url), 'utf8').replace(/\r\n/g, '\n');

test('the How to Play in index.html is the one made from README.md and RULES.md (run npm run howto if not)', () => {
  const start = index.indexOf('<!-- HOWTO:START'), end = index.indexOf('<!-- HOWTO:END -->');
  assert.ok(start >= 0 && end > start, 'index.html has the HOWTO markers');
  assert.equal(index.slice(start, end + '<!-- HOWTO:END -->'.length), buildHowTo(readme, rules));
});

test('How to Play opens with the guide, the basics unfolded, and keeps the full rules below', () => {
  const html = buildHowTo(readme, rules);
  const summaries = [...html.matchAll(/<details class="rules-part"( open)?>\n<summary>([^<]+)<\/summary>/g)].map(m => [m[2], !!m[1]]);
  assert.deepEqual(summaries.slice(0, 4), [['The big idea', true], ['Moving pieces', true], ['Sliding a block', true], ['Pushing a whole line', false]]);
  for (const t of ['Castling', 'Pawns', 'Using the game', 'Tips', 'The full rules']) assert.ok(summaries.some(([s]) => s === t), t);
  assert.match(html, /7\.7\. <strong>Ko: no pushing back\.<\/strong>/, 'the numbered rules');
  assert.match(html, /<table>/, 'the odd-cases table');
  assert.match(html, /<img src="assets\/guide\/slide\.svg" alt="White slides the block at e1 up/, 'pictures, with their descriptions');
  assert.doesNotMatch(html, /href="[^"]*README\.md/, 'no links to the README: its guide is in the dialog');
  assert.match(html, /Start with Learn to play, which teaches/, 'the full rules point back to the guide, as text');
});
