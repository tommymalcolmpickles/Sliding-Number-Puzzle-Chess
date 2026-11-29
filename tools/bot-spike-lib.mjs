// Bot speed spike: how many positions per second can the rules core search?
//
// This is a measurement, not a bot. It runs three small jobs on the real rules core:
//   1. perft: generate and apply every action to a fixed depth (raw move-generation speed);
//   2. a random mover playing whole games (the simplest possible "bot");
//   3. a plain alpha-beta search on material from both starting positions, deepening until
//      a time budget runs out (what a first real bot would do each move).
// The same file runs in Node (tools/bot-spike.mjs) and in a Web Worker on a phone
// (tools/bot-spike.html), so the two can be compared.
import { startPosition, generate, apply, inCheck, perft } from '../js/rules/core.js';

const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const MATE = 1000;

function material(pos) {
  let v = 0;
  for (const p of pos.squares) if (p) v += p.c === 'w' ? VALUE[p.t] : -VALUE[p.t];
  return v;
}

/** now: a function returning milliseconds. budgetMs: time allowed for each search. */
export function runSpike(now, budgetMs = 1000) {
  const out = {};

  // 1. perft from the e3 start, depth 4 (332,363 action sequences)
  let t = now();
  const count = perft(startPosition('e3'), 4);
  let ms = now() - t;
  out.perft = { sequences: count, ms: Math.round(ms), perSecond: Math.round(count / (ms / 1000)) };

  // 2. random mover: whole games of up to 200 turns
  let seed = 12345;
  const random = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  let turns = 0, games = 0;
  t = now();
  while (now() - t < budgetMs) {
    let pos = startPosition(games % 2 ? 'e5' : 'e3');
    for (let i = 0; i < 200; i++) {
      const actions = generate(pos);
      if (!actions.length) break;
      pos = apply(pos, actions[Math.floor(random() * actions.length)]);
      turns++;
    }
    games++;
  }
  ms = now() - t;
  out.randomMover = { games, turns, turnsPerSecond: Math.round(turns / (ms / 1000)) };

  // 3. alpha-beta on material, deepening until the budget runs out
  out.search = [];
  for (const gap of ['e3', 'e5']) {
    let nodes = 0, stopped = false;
    const start = now(), deadline = start + budgetMs;
    const search = (pos, depth, alpha, beta) => {
      nodes++;
      if ((nodes & 1023) === 0 && now() > deadline) stopped = true;
      if (stopped) return 0;
      if (depth === 0) return (pos.toMove === 'w' ? 1 : -1) * material(pos);
      const actions = generate(pos);
      if (!actions.length) return inCheck(pos, pos.toMove) ? -MATE : 0;
      // Captures first: the cheapest ordering that makes alpha-beta cut
      actions.sort((a, b) => (b.type === 'move' && pos.squares[b.to] ? 1 : 0) - (a.type === 'move' && pos.squares[a.to] ? 1 : 0));
      for (const a of actions) {
        const v = -search(apply(pos, a), depth - 1, -beta, -alpha);
        if (stopped) return 0;
        if (v >= beta) return v;
        if (v > alpha) alpha = v;
      }
      return alpha;
    };
    let finished = 0;
    for (let depth = 1; depth <= 12 && !stopped; depth++) {
      search(startPosition(gap), depth, -MATE, MATE);
      if (!stopped) finished = depth;
    }
    const elapsed = now() - start;
    out.search.push({ gap, nodes, depthFinished: finished, ms: Math.round(elapsed), nodesPerSecond: Math.round(nodes / (elapsed / 1000)) });
  }
  return out;
}

export function describe(r) {
  const n = x => x.toLocaleString('en-GB');
  return [
    `perft depth 4:  ${n(r.perft.sequences)} sequences in ${n(r.perft.ms)} ms  (${n(r.perft.perSecond)} per second)`,
    `random mover:   ${n(r.randomMover.turns)} turns in ${n(r.randomMover.games)} games  (${n(r.randomMover.turnsPerSecond)} turns per second)`,
    ...r.search.map(s => `search, gap ${s.gap}: ${n(s.nodes)} positions in ${n(s.ms)} ms  (${n(s.nodesPerSecond)} per second), finished depth ${s.depthFinished}`),
  ].join('\n');
}
