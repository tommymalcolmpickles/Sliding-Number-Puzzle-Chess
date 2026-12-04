// Copies the browser game's static files into the client's public folder, which Vite copies
// as-is into dist/client: the root assets/ (sounds, fonts, layouts, guide pictures, puzzles,
// opening book, endgame tables) and chess.css. The root stays the single source; the copy
// (src/client/public/) is git-ignored and rebuilt by every `npm run build`.
// Left out: demo.gif and preview.png (README and link-preview media the app never loads).
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const devvit = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const repo = path.resolve(devvit, '..');
const out = path.join(devvit, 'src/client/public');
const SKIP = new Set(['demo.gif', 'preview.png']);

rmSync(path.join(out, 'assets'), { recursive: true, force: true });
rmSync(path.join(out, 'js'), { recursive: true, force: true });
mkdirSync(out, { recursive: true });
cpSync(path.join(repo, 'assets'), path.join(out, 'assets'), {
  recursive: true,
  filter: source => !SKIP.has(path.basename(source)),
});
cpSync(path.join(repo, 'chess.css'), path.join(out, 'chess.css'));
// The head script that puts the chosen layout's sheet in place before the first paint (it
// finds assets/ two folders up from itself, so it keeps its place: /js/platform/)
mkdirSync(path.join(out, 'js/platform'), { recursive: true });
cpSync(path.join(repo, 'js/platform/web-head.js'), path.join(out, 'js/platform/web-head.js'));

// The daily puzzles' answers stay on the server (src/server/daily/data/puzzles.ts judges
// them): the client's puzzles.json keeps only the collections, and no start date, so the
// game's own daily puzzle is off (the hub's daily screen plays the server's)
const puzzlesFile = path.join(out, 'assets/puzzles.json');
const puzzles = JSON.parse(readFileSync(puzzlesFile, 'utf8'));
const dailies = puzzles.puzzles.filter(p => p.collection === 'daily').length;
puzzles.puzzles = puzzles.puzzles.filter(p => p.collection !== 'daily');
puzzles.daily = { from: null };
writeFileSync(puzzlesFile, JSON.stringify(puzzles));
if (!dailies) console.warn('sync-assets: no daily puzzles found to leave out (has puzzles.json changed shape?)');

let files = 0, bytes = 0;
(function walk(dir) {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    const stat = statSync(full);
    if (stat.isDirectory()) walk(full); else { files++; bytes += stat.size; }
  }
})(out);
if (!existsSync(path.join(out, 'assets/book.json'))) throw new Error('sync-assets: assets/book.json is missing after the copy');
console.log(`sync-assets: ${files} files, ${(bytes / 1024 / 1024).toFixed(1)} MB in src/client/public`);
