// Self-play comparison of ko rules: how do whole games change?
//
//   node tools/ko-selfplay.mjs [games per rule, default 200] [search depth, default 2] [none|exact|line|full|all]
//
// Two copies of a small search bot play each other under each rule, from both starting
// gaps, with the same seeds. The bot looks `depth` plies ahead on material, follows
// captures to the end, scores mate, and picks at random among equally good actions (so
// games differ). It is weak, but it plays the same way under every rule, so the
// differences between rules are what matter, not the absolute numbers.
//
// Reported per rule: how games end; game length; how often players slide; how often a
// slide is answered by pushing the same blocks back ("partial undo"); how often a slide
// gives check, and how often a slide delivers mate.
import { generate, apply, inCheck, EXACT_KO, LINE_KO, FULL_KO, NO_KO } from '../js/rules/core.js';
import { Match } from '../js/rules/match.js';

const GAMES = Number(process.argv[2]) || 200;
const DEPTH = Number(process.argv[3]) || 2;
const MAX_PLIES = 300;
const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const MATE = 10000;

function material(pos) {
  let v = 0;
  for (const p of pos.squares) if (p) v += p.c === 'w' ? VALUE[p.t] : -VALUE[p.t];
  return v;
}

function quiesce(pos, alpha, beta, depth, rules) {
  const stand = (pos.toMove === 'w' ? 1 : -1) * material(pos);
  if (depth === 0 || stand >= beta) return stand;
  if (stand > alpha) alpha = stand;
  for (const a of generate(pos, rules)) {
    if (a.type !== 'move' || (!pos.squares[a.to] && !a.ep)) continue;
    const v = -quiesce(apply(pos, a, rules), -beta, -alpha, depth - 1, rules);
    if (v >= beta) return v;
    if (v > alpha) alpha = v;
  }
  return alpha;
}

function search(pos, depth, alpha, beta, ply, rules) {
  const actions = generate(pos, rules);
  if (!actions.length) return inCheck(pos, pos.toMove) ? -(MATE - ply) : 0;
  if (depth === 0) return quiesce(pos, alpha, beta, 3, rules);
  for (const a of actions) {
    const v = -search(apply(pos, a, rules), depth - 1, -beta, -alpha, ply + 1, rules);
    if (v >= beta) return v;
    if (v > alpha) alpha = v;
  }
  return alpha;
}

function choose(match, random, rules) {
  const pos = match.position;
  let best = -Infinity, bestList = [];
  for (const a of match.legal) {
    const v = -search(apply(pos, a, rules), DEPTH - 1, -MATE, MATE, 1, rules);
    if (v > best) { best = v; bestList = [a]; } else if (v === best) bestList.push(a);
  }
  return bestList[Math.floor(random() * bestList.length)];
}

function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

const dirOf = (from, to) => [Math.sign((to >> 2) - (from >> 2)), Math.sign((to & 3) - (from & 3))].join();

function run(label, rules) {
  const t0 = Date.now();
  const s = { games: 0, plies: 0, slides: 0, slideChecks: 0, partialUndos: 0, answeredSlides: 0, endings: {}, slideMates: 0, whiteWins: 0, blackWins: 0, draws: 0 };
  for (let g = 0; g < GAMES; g++) {
    const random = rng(1000 + g);
    const match = new Match({ gap: g % 2 ? 'e5' : 'e3', rules });
    let last = null;
    while (!match.over && match.actions.length < MAX_PLIES) {
      // A draw that can be claimed is claimed only if the side to move isn't ahead
      const claims = match.claims();
      if (claims.length && (match.toMove === 'w' ? 1 : -1) * material(match.position) <= 0) { match.claimDraw(claims[0]); break; }
      const a = choose(match, random, rules);
      if (last && last.type === 'slide' && a.type === 'slide' && !last.promos) {
        s.answeredSlides++;
        // Same line, pushing the other way, into the gap the last slide left
        if (a.gap === last.origin && dirOf(a.origin, a.gap) === dirOf(last.gap, last.origin)) s.partialUndos++;
      }
      match.play(a);
      if (a.type === 'slide') { s.slides++; if (match.check) s.slideChecks++; }
      last = a;
    }
    s.games++;
    s.plies += match.actions.length;
    const reason = match.result ? match.result.reason + (match.result.reason === 'checkmate' && match.result.bySlide ? ' (by slide)' : '') : 'unfinished after ' + MAX_PLIES + ' plies';
    s.endings[reason] = (s.endings[reason] || 0) + 1;
    if (match.result && match.result.bySlide) s.slideMates++;
    if (match.result && match.result.winner === 'w') s.whiteWins++;
    else if (match.result && match.result.winner === 'b') s.blackWins++;
    else s.draws++;
  }
  const pct = (a, b) => (100 * a / Math.max(1, b)).toFixed(1) + '%';
  console.log(`\n===== ${label} =====  (${((Date.now() - t0) / 1000).toFixed(0)} s, ${GAMES} games, depth ${DEPTH})`);
  console.log(`results: White ${s.whiteWins}, Black ${s.blackWins}, drawn or unfinished ${s.draws}`);
  console.log('how games ended: ' + Object.entries(s.endings).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join('; '));
  console.log(`average length: ${(s.plies / s.games).toFixed(0)} plies; slides: ${pct(s.slides, s.plies)} of all actions`);
  console.log(`slides that gave check: ${pct(s.slideChecks, s.slides)}; games won by a mating slide: ${s.slideMates}`);
  console.log(`a slide answered by a slide: ${s.answeredSlides}; of those, pushing the same blocks back (partial undo): ${s.partialUndos} (${pct(s.partialUndos, s.answeredSlides)})`);
  return s;
}

const ONLY = process.argv[4] || 'all'; // none | exact | line | full | all
for (const [key, label, rules] of [['none', 'no ko (classic)', NO_KO], ['exact', 'exact ko (rules up to v1.2)', EXACT_KO], ['line', 'line ko (rules v1.3-v1.6)', LINE_KO], ['full', 'full ko (standard rules since v1.7)', FULL_KO]]) {
  if (ONLY === 'all' || ONLY === key) run(label, rules);
}
