// The self-play lab: the bot's levels play each other, to show that each level clearly beats
// the one below, and (as a side effect) how the game itself is balanced.
//
//   node tools/bot-lab.mjs [games per pairing, default 24] [time scale, default 0.3] [levels...]
//
// Every pairing of neighbouring levels plays the given number of games, half from each gap
// start and with colours swapped each game. The first two actions of each game are chosen at
// random among the legal ones, so games differ. Thinking time is the level's own, times the
// scale (the lab plays thousands of moves; a scale of 1 is the real game). A game ends by the
// rules (mate, stalemate, repetition, the 75-move rule, insufficient material) or is
// adjudicated a draw after 200 turns.
//
// Prints each pairing's score (the stronger level's share of the points), and White's score
// for each gap start.
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { cpus } from 'node:os';
import { fileURLToPath } from 'node:url';
import { Match } from '../js/rules/match.js';
import { chooseAction, LEVELS } from '../js/bot/engine.js';
import { loadBotData } from './bot-data-node.mjs';

loadBotData(); // Strong's opening book and endgame tables, as in the page

function playGame({ white, black, gap, scale, seed }) {
  let s = seed | 0;
  const random = () => { s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const match = new Match({ gap });
  for (let ply = 0; ply < 400 && !match.over; ply++) {
    let action;
    if (ply < 2) action = match.legal[Math.floor(random() * match.legal.length)];
    else {
      const name = match.toMove === 'w' ? white : black;
      const L = LEVELS[name];
      action = chooseAction(match.position, { level: L, rules: match.rules, random, ms: L.ms * scale }).action;
    }
    match.play(action);
  }
  const r = match.result;
  return { winner: r ? r.winner : null, reason: r ? r.reason : '200 turns', plies: match.actions.length };
}

if (isMainThread) {
  const games = Number(process.argv[2]) || 24;
  const scale = Number(process.argv[3]) || 0.3;
  const levels = process.argv.slice(4).length ? process.argv.slice(4) : ['novice', 'casual', 'club', 'strong'];
  const jobs = [];
  for (let i = 0; i + 1 < levels.length; i++) {
    const [weak, strong] = [levels[i], levels[i + 1]];
    for (let g = 0; g < games; g++) {
      const strongIsWhite = g % 2 === 0, gap = Math.floor(g / 2) % 2 ? 'e5' : 'e3';
      jobs.push({ pair: `${strong} v ${weak}`, strong, white: strongIsWhite ? strong : weak, black: strongIsWhite ? weak : strong, gap, scale, seed: 1000 + g * 7 + i * 1001 });
    }
  }
  const results = [];
  let next = 0, running = 0;
  const t0 = Date.now();
  const start = () => {
    if (next >= jobs.length) { if (!running) report(); return; }
    const job = jobs[next++];
    running++;
    const w = new Worker(fileURLToPath(import.meta.url), { workerData: job });
    w.on('message', r => { results.push({ ...job, ...r }); running--; start(); });
    w.on('error', e => { console.error(e); running--; start(); });
  };
  const report = () => {
    const pairs = [...new Set(results.map(r => r.pair))];
    for (const pair of pairs) {
      const rs = results.filter(r => r.pair === pair);
      const points = rs.reduce((n, r) => n + (r.winner === null ? 0.5 : (r.winner === 'w') === (r.white === r.strong) ? 1 : 0), 0);
      const reasons = {};
      rs.forEach(r => { reasons[r.reason] = (reasons[r.reason] || 0) + 1; });
      console.log(`${pair}: the stronger level scored ${points}/${rs.length} (${Math.round(points / rs.length * 100)}%)  ${JSON.stringify(reasons)}`);
    }
    for (const gap of ['e3', 'e5']) {
      const rs = results.filter(r => r.gap === gap);
      const w = rs.reduce((n, r) => n + (r.winner === 'w' ? 1 : r.winner === null ? 0.5 : 0), 0);
      console.log(`gap ${gap}: White scored ${w}/${rs.length}`);
    }
    console.log(`${results.length} games in ${Math.round((Date.now() - t0) / 1000)} s, average ${Math.round(results.reduce((n, r) => n + r.plies, 0) / results.length)} turns`);
  };
  for (let i = 0; i < cpus().length; i++) start();
} else {
  parentPort.postMessage(playGame(workerData));
}
