// Makes src/client/game.html (the expanded view) from the browser game's index.html, so the
// game's markup has one source: edit the root index.html, never the generated file.
//
// What changes, and why:
//  - the head's plain <script> (js/platform/web-head.js) gets a root path: npm run sync-assets
//    copies it to the public folder. It puts the chosen layout's sheet in place before the
//    first paint, reading localStorage, which the app's storage writes through to
//    (src/client/game/storage.ts)
//  - the root module script (js/main.js) goes; the bundled entry src/client/game/main.ts comes
//  - the favicon and touch icon go (a webview has no tab or home-screen icon)
//  - chess.css and assets/... become root paths (/chess.css, /assets/...): they are served from
//    the public folder (npm run sync-assets), and a root path tells Vite to leave them alone
//  - <div id="hub"></div> becomes the body's first child: the online screens live there
// Every step must find what it expects, so a change to index.html fails the build loudly
// instead of shipping a broken page.
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const devvit = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = path.resolve(devvit, '../index.html');
const target = path.join(devvit, 'src/client/game.html');

let html = readFileSync(source, 'utf8');

function replace(pattern, replacement, what, { all = false } = {}) {
  const regex = new RegExp(pattern.source, pattern.flags.includes('g') || !all ? pattern.flags : pattern.flags + 'g');
  if (!regex.test(html)) throw new Error(`build-game-html: could not find ${what} in index.html`);
  regex.lastIndex = 0;
  html = html.replace(regex, replacement);
}

replace(/<script src="js\/platform\/web-head\.js"><\/script>/, '<script src="/js/platform/web-head.js"></script>', 'the head script');
replace(/[ \t]*<script type="module" src="js\/main\.js"><\/script>\n?/, '', 'the module script');
replace(/[ \t]*<link rel="icon"[^>]*>\n?/, '', 'the favicon link');
replace(/[ \t]*<link rel="apple-touch-icon"[^>]*>\n?/, '', 'the touch icon link');
replace(/href="chess\.css"/, 'href="/chess.css"', 'the stylesheet link');
replace(/(src|href)="assets\//g, '$1="/assets/', 'asset paths', { all: true });
replace(/<body([^>]*)>\n?/, '<body$1>\n<div id="hub"></div>\n', 'the body tag');
replace(/<\/body>/, '  <script type="module" src="./game/main.ts"></script>\n</body>', 'the end of the body');

if (/<script(?![^>]*(type="module" src="\.\/game\/main\.ts"|src="\/js\/platform\/web-head\.js"))/.test(html)) {
  throw new Error('build-game-html: index.html has a <script> this script does not know about; Devvit allows no inline scripts');
}

html = html.replace(/<!DOCTYPE html>\n?/i, match =>
  match.trimEnd() + '\n<!-- GENERATED from ../../../index.html by tools/build-game-html.mjs (npm run build). Do not edit. -->\n');

writeFileSync(target, html);
console.log(`build-game-html: wrote ${path.relative(devvit, target)} (${html.length} bytes)`);
