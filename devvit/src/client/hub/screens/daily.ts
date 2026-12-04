// Daily: today's puzzle and challenge, streaks, and yesterday's top players.
import { errorText } from '../../api';
import * as I from '../../splash/icons';
import { boardMarkup } from '../../splash/board';
import type { Ctx, Screen } from '../index';
import { btn, card, h, ic, note } from '../ui';
import { clockText, dayText, plural, yesterdayUTC } from '../format';
import type { DailyBoardResponse, DailyResponse } from '../types';

export function dailyScreen(ctx: Ctx): Screen {
  const { services, hooks } = ctx;
  const el = h('div', { class: 'hub-daily' });
  el.append(card(null, 'hub-loading', note('Loading…')));

  async function load(): Promise<void> {
    let d: Awaited<ReturnType<typeof services.api.daily>>;
    try { d = await services.api.daily(); } catch (e) { el.replaceChildren(card(null, '', note(errorText(e)))); return; }
    if (!d.started) {
      el.replaceChildren(card('Daily', '', h('p', { class: 'card-message' },
        d.startsOn ? `The daily puzzle and challenge start on ${dayText(d.startsOn)}.` : 'The daily puzzle and challenge have not started yet.')));
      return;
    }
    draw(d);
    void loadYesterday();
  }

  function board(fen: string | undefined, flip: boolean, label: string): HTMLElement {
    return h('div', { class: 'hub-mini-board', html: boardMarkup(fen, { flip, label }) });
  }

  const yesterdayCol = h('div', { class: 'hub-col' });

  function draw(d: DailyResponse): void {
    const logged = !!ctx.userId;
    const p = d.puzzle, c = d.challenge;
    const pa = p.attempt, ca = c.attempt;
    const solved = pa?.state === 'solved';
    const finished = ca?.state === 'finished';
    const puzzleStatus = !logged ? 'Log in to keep a streak and join the board.'
      : solved ? ['Solved', pa?.ms !== undefined ? `in ${clockText(pa.ms)}` : '', pa?.mistakes ? plural(pa.mistakes, 'mistake') : '', pa?.rank ? `${ordinal(pa.rank)} today` : ''].filter(Boolean).join(' · ')
        : pa?.state === 'gave-up' ? 'Solution shown' : pa?.state === 'playing' ? 'Started' : 'Not solved yet';
    const result = ca?.result === 'win' ? 'Won' : ca?.result === 'draw' ? 'Drawn' : ca?.result === 'loss' ? 'Lost' : 'Played';
    const challengeStatus = !logged ? 'Log in to keep a streak and join the board.'
      : finished ? [result, ca?.turns !== undefined ? `in ${plural(ca.turns, 'turn')}` : '', ca?.rank ? `${ordinal(ca.rank)} today` : ''].filter(Boolean).join(' · ')
        : ca?.state === 'playing' ? 'In progress' : 'Not played yet';
    const sideWord = c.side === 'w' ? 'White' : 'Black';

    const puzzleCard = card(`Puzzle ${d.number}: ${p.title}`, 'hub-daily-card',
      h('div', { class: 'hub-daily-body' },
        board(p.fen, / b /.test(p.fen + ' '), `The daily puzzle position. ${p.goalText}`),
        h('div', { class: 'hub-daily-words' },
          h('p', { class: 'hub-daily-goal' }, p.goalText),
          h('p', { class: `hub-daily-status${solved ? ' done' : ''}` }, solved ? ic(I.check) : null, puzzleStatus),
          h('div', { class: 'card-buttons' }, btn(solved ? 'See it again' : pa?.state === 'playing' ? 'Carry on' : "Solve today's puzzle", () => ctx.launch(() => hooks.openDailyPuzzle(d.day)), { primary: !solved, icon: I.puzzle })))));

    const challengeCard = card('Daily challenge', 'hub-daily-card',
      h('div', { class: 'hub-daily-body' },
        board(c.fen, c.side === 'b', `The daily challenge position. You play ${sideWord}.`),
        h('div', { class: 'hub-daily-words' },
          h('p', { class: 'hub-daily-goal' }, `Play ${sideWord} against the computer from here. The best result in the fewest turns ranks highest.`),
          h('p', { class: `hub-daily-status${finished ? ' done' : ''}` }, finished ? ic(I.check) : null, challengeStatus),
          h('div', { class: 'card-buttons' }, btn(finished ? 'Play it again' : ca?.state === 'playing' ? 'Carry on' : 'Play the challenge', () => ctx.launch(() => hooks.openDailyChallenge(d.day)), { primary: !finished && solved, icon: I.flag })))));

    const cols = [h('div', { class: 'hub-col' }, puzzleCard, challengeCard), yesterdayCol];
    const s = d.streaks;
    if (s) {
      yesterdayCol.append(card('Streaks', 'hub-streaks', h('dl', { class: 'hub-stats' },
        h('div', { class: 'hub-stat' }, h('dt', {}, 'Puzzle'), h('dd', {}, h('span', { class: 'hub-stat-value' }, ic(I.fire, 'hub-ic hub-fire'), plural(s.puzzle.current, 'day')), h('span', { class: 'hub-stat-sub' }, `best ${plural(s.puzzle.best, 'day')}`))),
        h('div', { class: 'hub-stat' }, h('dt', {}, 'Challenge'), h('dd', {}, h('span', { class: 'hub-stat-value' }, ic(I.fire, 'hub-ic hub-fire'), plural(s.challenge.current, 'day')), h('span', { class: 'hub-stat-sub' }, `best ${plural(s.challenge.best, 'day')}`))))));
    }
    const next = d.nextIn > 0 ? ` The next ones in ${clockText(d.nextIn)}.` : '';
    el.replaceChildren(h('p', { class: 'hub-lead' }, `${dayText(d.day)}.${next}`), ...cols);
  }

  async function loadYesterday(): Promise<void> {
    const day = yesterdayUTC(services.now());
    let boards: [DailyBoardResponse, DailyBoardResponse];
    try {
      boards = await Promise.all([services.api.dailyBoard('daily-puzzle', { day }), services.api.dailyBoard('daily-challenge', { day })]);
    } catch { return; }
    if (!boards[0].top.length && !boards[1].top.length) return;
    const top = (b: DailyBoardResponse) => {
      const ol = h('ol', { class: 'hub-list hub-podium' });
      if (!b.top.length) ol.append(h('li', {}, note('Nobody played.')));
      b.top.slice(0, 3).forEach((r, i) => ol.append(h('li', { style: `--i:${i}` }, h('span', { class: 'hub-rank' }, String(r.rank)), h('span', { class: 'hub-row-title' }, r.name),
        h('span', { class: 'hub-score' }, b.board === 'daily-puzzle' ? (r.seconds !== undefined ? clockText(r.seconds * 1000) : '') : (r.turns !== undefined ? plural(r.turns, 'turn') : '')))));
      return ol;
    };
    yesterdayCol.append(card(`Yesterday · ${dayText(day)}`, 'hub-yesterday',
      h('h4', { class: 'hub-sub' }, 'Puzzle'), top(boards[0]),
      h('h4', { class: 'hub-sub' }, 'Challenge'), top(boards[1]),
      h('div', { class: 'card-buttons' }, btn('See the full boards', () => ctx.show('leaderboards', { board: 'daily-puzzle', day: 'yesterday' }), { icon: I.leaderboard }))));
  }

  void load();
  return { title: 'Daily', el };
}

function ordinal(n: number): string {
  const s = n % 100 >= 11 && n % 100 <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] || 'th';
  return n + s;
}
