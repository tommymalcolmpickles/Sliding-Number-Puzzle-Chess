// Builds the Strong level's opening book (assets/book.json): the first turns from both gap
// starts, each position searched for much longer than a game allows, on every CPU core.
//
//   node tools/build-book.mjs [seconds per position, default 6] [plies, default 6]
//
// From each start it explores the best few actions for BOTH sides (a game against the
// computer can be either colour, and the player's replies must be covered too): the five
// best at the first ply, then four, three, three, two, two... Every position reached is
// searched, the last ply included, and the book keeps the actions within reach of the best.
// Searches are cached in shots/book-cache.json (not committed), so a longer run picks up
// where a shorter one stopped.
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { cpus } from 'node:os';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { startPosition, generate, apply, actionCode, positionKey, CANON } from '../js/rules/core.js';
import { chooseAction } from '../js/bot/engine.js';

const KEEP = 60;            // centipawns: actions this close to the best are kept in the book
const BREADTH = [5, 4, 3, 3, 2, 2, 2, 2, 2, 2];

if (!isMainThread) {
  // A worker: search the positions it is sent
  const { ms } = workerData;
  parentPort.on('message', ({ key, pos }) => {
    const r = chooseAction(pos, { level: { name: 'Book', depth: 64, ms, settle: 99, theirSlides: 'all', noise: 0 }, rules: CANON });
    parentPort.postMessage({ key, depth: r.depth, lines: r.lines });
  });
} else {
  const ms = Number(process.argv[2] || 6) * 1000;
  const plies = Number(process.argv[3] || 6);
  mkdirSync('shots', { recursive: true });
  const cacheFile = 'shots/book-cache.json';
  const cache = existsSync(cacheFile) ? JSON.parse(readFileSync(cacheFile, 'utf8')) : {};
  const threads = Math.max(1, cpus().length - 1);
  const workers = Array.from({ length: threads }, () => new Worker(fileURLToPath(import.meta.url), { workerData: { ms } }));
  const idle = [...workers];
  const waiting = [];
  let done = 0, asked = 0;
  const t0 = Date.now();
  // Search a position (or take it from the cache, if it was searched at least as long)
  const analyse = (key, pos) => new Promise(resolve => {
    const hit = cache[key];
    if (hit && hit.ms >= ms) { resolve(hit.lines); return; }
    asked++;
    const run = w => {
      w.once('message', m => {
        cache[key] = { ms, depth: m.depth, lines: m.lines };
        done++;
        if (done % 25 === 0) {
          writeFileSync(cacheFile, JSON.stringify(cache));
          console.log(`${done}/${asked} searched (${((Date.now() - t0) / 60000).toFixed(1)} min)`);
        }
        resolve(m.lines);
        const next = waiting.shift();
        if (next) next(w); else idle.push(w);
      });
      w.postMessage({ key, pos });
    };
    const w = idle.pop();
    if (w) run(w); else waiting.push(run);
  });

  const book = {};
  const seen = new Set();
  // Explore from a position: search it, keep its near-best actions, follow the best few
  async function explore(pos, ply) {
    const key = positionKey(pos, CANON);
    if (seen.has(key)) return;
    seen.add(key);
    const lines = await analyse(key, pos);
    if (!lines || !lines.length) return;
    const best = lines[0][1];
    book[key] = lines.filter(([, s]) => s >= best - KEEP).slice(0, 6);
    if (ply >= plies || Math.abs(best) > 50000) return;
    const legal = generate(pos, CANON);
    const next = lines.slice(0, BREADTH[ply]).map(([code]) => legal.find(a => actionCode(a) === code)).filter(Boolean);
    await Promise.all(next.map(a => explore(apply(pos, a, CANON), ply + 1)));
  }
  await Promise.all(['e3', 'e5'].map(gap => explore(startPosition(gap), 0)));
  writeFileSync(cacheFile, JSON.stringify(cache));
  writeFileSync('assets/book.json', JSON.stringify({ rules: CANON.id, plies, ms, positions: book }));
  console.log(`book: ${Object.keys(book).length} positions, ${(JSON.stringify(book).length / 1024).toFixed(0)} KB, ${((Date.now() - t0) / 60000).toFixed(1)} min`);
  for (const w of workers) w.terminate();
}
