// The guide's pictures (assets/guide/, drawn by tools/build-guide.mjs from positions played by
// the real rules). They must be up to date, every one must be used, and every picture the
// README shows must exist and be described for people who can't see it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { buildAll } from '../tools/build-guide.mjs';

const dir = new URL('../assets/guide/', import.meta.url);
const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
const shown = [...readme.matchAll(/!\[([^\]]*)\]\(assets\/guide\/([^)]+)\)/g)].map(m => ({ alt: m[1], file: m[2] }));

test('the pictures in assets/guide are the ones the tool draws (run npm run guide if not)', () => {
  const built = buildAll();
  assert.deepEqual(readdirSync(dir).sort(), Object.keys(built).sort());
  for (const [file, svg] of Object.entries(built)) assert.equal(readFileSync(new URL(file, dir), 'utf8').replace(/\r\n/g, '\n'), svg, file);
});

test('the README shows every picture, each with a description', () => {
  const files = readdirSync(dir);
  assert.deepEqual([...new Set(shown.map(s => s.file))].sort(), files.sort());
  for (const { alt, file } of shown) assert.ok(alt.length > 40, `${file} needs a description`);
});

test('animated pictures hold still when reduced motion is asked for', () => {
  for (const [file, svg] of Object.entries(buildAll())) {
    if (svg.includes('@keyframes')) assert.match(svg, /prefers-reduced-motion:reduce\)\{\*\{animation:none!important\}\}/, file);
  }
});
