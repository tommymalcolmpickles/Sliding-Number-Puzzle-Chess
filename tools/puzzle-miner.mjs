// Mines puzzle candidates from games: the computer plays itself (with some noise, so mistakes
// happen and tactics appear), and wherever the side to move has a forced mate in 1 or 2 that
// starts with something only this variant has (a slide, or a castle along a file or the
// wrong way, or a pawn moving where chess wouldn't let it),
// the position is proved by the same rules as the shipped puzzles (tools/puzzles.mjs: one
// first action, and one action at every step of the line). Positions from real play look
// more natural than the random ones of tools/puzzle-finder.mjs; both feed the daily puzzle.
//
//   node tools/puzzle-miner.mjs [minutes, default 10] [output, default shots/puzzle-mined.jsonl]
//
// Each candidate is one JSON line: fen, goal, tags, line, pieces, and special (true if the
// solution uses something only this variant has: a slide, an odd castle, a promoting slide...).
// Nothing here ships until a person picks it, adds it to puzzles/source.json and it is proved
// again by npm run puzzles.
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { cpus } from 'node:os';
import { appendFileSync, mkdirSync, existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { Match } from '../js/rules/match.js';
import { toFEN } from '../js/rules/fen.js';
import { chooseAction, LEVELS, MATE } from '../js/bot/engine.js';
import { prove } from './puzzles.mjs';
import { loadEndgames } from './bot-data-node.mjs';

// The tags that make a puzzle this variant's own (as in tools/puzzle-finder.mjs)
const SPECIAL = ['push', 'slide', 'elevator', 'their-pawn', 'kidnap', 'ko-lock', 'odd-castling', 'surprise-double-step', 'mate-by-slide', 'underpromotion', 'en-passant'];
const MAX_MATE = 2;

function miner(seed, until) {
  loadEndgames();
  let s = seed | 0;
  const random = () => { s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const seen = new Set();
  let games = 0, positions = 0;
  while (Date.now() < until) {
    games++;
    const match = new Match({ gap: random() < 0.5 ? 'e3' : 'e5' });
    // Each side a little different: casual or club, with noise, so games go astray
    const side = () => ({ ...LEVELS[random() < 0.5 ? 'casual' : 'club'], book: false, noise: 20 + Math.floor(random() * 60) });
    const levels = { w: side(), b: side() };
    while (!match.over && match.actions.length < 160 && Date.now() < until) {
      const pos = match.position;
      // A look for mates (4 plies sees a mate in 2)
      const look = chooseAction(pos, { level: { name: 'mine', depth: 4, settle: 99, ms: 800, theirSlides: 'all', noise: 0, tables: true }, rules: match.rules });
      positions++;
      if (look && look.score > MATE - 1000) {
        const n = Math.ceil((MATE - look.score) / 2);
        const fen = toFEN(pos);
        // Proving is slow on a full board: only keys that could make it this variant's puzzle
        const key = look.action, odd = key.type === 'slide' || key.castle || key.promo;
        if (n >= 1 && n <= MAX_MATE && odd && match.actions.length >= 8 && !seen.has(fen)) {
          seen.add(fen);
          try {
            const r = prove({ fen, goal: `mate ${n}` });
            const special = r.tags.some(t => SPECIAL.includes(t));
            // A mate in one is only worth keeping if it is this variant's own
            if (!r.problems.length && (special || n > 1)) {
              parentPort.postMessage({ found: { goal: `mate ${n}`, fen, tags: r.tags, line: r.line, special, pieces: pos.squares.filter(Boolean).length, ply: match.actions.length } });
            }
          } catch { /* not provable this way */ }
        }
      }
      match.play(chooseAction(pos, { level: levels[match.toMove], rules: match.rules, random }).action);
    }
  }
  parentPort.postMessage({ games, positions });
}

if (isMainThread) {
  const minutes = Number(process.argv[2]) || 10;
  const out = process.argv[3] || 'shots/puzzle-mined.jsonl';
  mkdirSync(path.dirname(out), { recursive: true });
  // Earlier finds in the same file are not written twice
  const known = new Set(existsSync(out) ? readFileSync(out, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l).fen) : []);
  const until = Date.now() + minutes * 60000, t0 = Date.now();
  const n = Math.max(1, cpus().length - 1);
  let found = 0, special = 0, games = 0, positions = 0, done = 0;
  const counts = {};
  const tick = setInterval(() => console.log(`${((Date.now() - t0) / 60000).toFixed(0)} min: ${found} new candidates (${special} this variant's own)`), 60000);
  for (let i = 0; i < n; i++) {
    const w = new Worker(fileURLToPath(import.meta.url), { workerData: { seed: (Date.now() + i * 7919) | 0, until } });
    w.on('message', m => {
      if (m.found) {
        if (known.has(m.found.fen)) return;
        known.add(m.found.fen);
        found++; if (m.found.special) special++;
        counts[m.found.goal] = (counts[m.found.goal] || 0) + 1;
        for (const t of m.found.tags) counts[t] = (counts[t] || 0) + 1;
        appendFileSync(out, JSON.stringify(m.found) + '\n');
      }
      if (m.games !== undefined) {
        games += m.games; positions += m.positions;
        if (++done === n) {
          clearInterval(tick);
          console.log(`${n} workers played ${games} games (${positions} positions) in ${minutes} min: ${found} new candidates, ${special} this variant's own (appended to ${out}).\n${JSON.stringify(counts)}`);
        }
      }
    });
    w.on('error', e => console.error(e));
  }
} else {
  miner(workerData.seed, workerData.until);
}
