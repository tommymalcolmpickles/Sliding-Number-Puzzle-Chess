// Tests an opening idea by self-play: Strong plays both sides from given first actions, and
// White's score is compared between them.
//
//   node tools/opening-test.mjs <gap> <games per opening> <ms per move> <action> [action...]
//   e.g. node tools/opening-test.mjs e3 50 600 @e1e3 d2d4
//
// After the forced first action, the next six actions are chosen with some noise (Strong
// choosing among its near-best, like a person's variety) so games differ; then both sides play
// Strong's best. No opening book (it would decide the question for us); the endgame tables are
// on. A game ends by the rules or is adjudicated a draw after 200 turns.
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { cpus } from 'node:os';
import { fileURLToPath } from 'node:url';
import { Match } from '../js/rules/match.js';
import { actionCode } from '../js/rules/core.js';
import { chooseAction, LEVELS } from '../js/bot/engine.js';
import { loadEndgames } from './bot-data-node.mjs';

loadEndgames();

function playGame({ gap, first, ms, seed }) {
  let s = seed | 0;
  const random = () => { s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const match = new Match({ gap });
  match.play(match.legal.find(a => actionCode(a) === first));
  const varied = { ...LEVELS.strong, book: false, ms, noise: 30 };
  const best = { ...LEVELS.strong, book: false, ms };
  for (let ply = 1; ply < 400 && !match.over; ply++) {
    match.play(chooseAction(match.position, { level: ply <= 6 ? varied : best, rules: match.rules, random }).action);
  }
  const r = match.result;
  return { winner: r ? r.winner : null, reason: r ? r.reason : '200 turns', plies: match.actions.length };
}

if (isMainThread) {
  const [gap, games, ms, ...openings] = process.argv.slice(2);
  if (!openings.length) { console.error('usage: node tools/opening-test.mjs <gap> <games> <ms> <action> [action...]'); process.exit(2); }
  const jobs = [];
  openings.forEach((first, i) => { for (let g = 0; g < Number(games); g++) jobs.push({ gap, first, ms: Number(ms), seed: 7919 * g + 104729 * i + 1 }); });
  const results = [];
  let next = 0, running = 0;
  const t0 = Date.now();
  const start = () => {
    if (next >= jobs.length) { if (!running) report(); return; }
    const job = jobs[next++];
    running++;
    const w = new Worker(fileURLToPath(import.meta.url), { workerData: job });
    w.on('message', r => {
      results.push({ ...job, ...r }); running--;
      if (results.length % 10 === 0) console.log(`${results.length}/${jobs.length} games (${((Date.now() - t0) / 60000).toFixed(1)} min)`);
      start();
    });
    w.on('error', e => { console.error(e); running--; start(); });
  };
  const report = () => {
    for (const first of openings) {
      const rs = results.filter(r => r.first === first);
      const n = rs.length;
      const wins = rs.filter(r => r.winner === 'w').length, losses = rs.filter(r => r.winner === 'b').length, draws = n - wins - losses;
      const score = (wins + draws / 2) / n;
      // A rough 95% margin for the score
      const margin = 1.96 * Math.sqrt(rs.reduce((v, r) => v + ((r.winner === 'w' ? 1 : r.winner === 'b' ? 0 : 0.5) - score) ** 2, 0) / n / n);
      const reasons = {};
      rs.forEach(r => { reasons[r.reason] = (reasons[r.reason] || 0) + 1; });
      console.log(`${first}: White scored ${(score * 100).toFixed(0)}% ± ${(margin * 100).toFixed(0)} (+${wins} =${draws} -${losses})  ${JSON.stringify(reasons)}`);
    }
    console.log(`${results.length} games in ${((Date.now() - t0) / 60000).toFixed(1)} min`);
  };
  for (let i = 0; i < Math.max(1, cpus().length - 1); i++) start();
} else {
  parentPort.postMessage(playGame(workerData));
}
