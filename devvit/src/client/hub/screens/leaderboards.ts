// Leaderboards: live, correspondence, today's (or yesterday's) daily puzzle and challenge.
// The top of each board, and the rows around the player when they are further down.
import { errorText } from '../../api';
import type { Ctx, Screen } from '../index';
import { card, h, note, segmented } from '../ui';
import { clockText, plural, todayUTC, yesterdayUTC } from '../format';
import type { Board, DailyBoardResponse, DailyBoardRow, LeaderboardResponse, LeaderboardRow } from '../types';

const TABS: { value: Board; text: string }[] = [
  { value: 'live', text: 'Live' },
  { value: 'corr', text: 'Correspondence' },
  { value: 'daily-puzzle', text: 'Daily puzzle' },
  { value: 'daily-challenge', text: 'Daily challenge' },
];

/** One row as shown, whichever board it came from */
interface Row { rank: number; name: string; value: string; sub: string }

function ratingRow(r: LeaderboardRow): Row {
  return { rank: r.rank, name: r.name, value: String(Math.round(r.rating)), sub: plural(r.games, 'game') };
}
function dailyRow(r: DailyBoardRow, board: Board): Row {
  if (board === 'daily-puzzle') {
    const extras = [r.mistakes ? plural(r.mistakes, 'mistake') : 'no mistakes', r.hints ? plural(r.hints, 'hint') : ''].filter(Boolean).join(', ');
    return { rank: r.rank, name: r.name, value: r.solved && r.seconds !== undefined ? clockText(r.seconds * 1000) : r.solved ? 'Solved' : 'Not solved', sub: r.solved ? extras : '' };
  }
  const word = r.result === 'win' ? 'Won' : r.result === 'draw' ? 'Drew' : r.result === 'loss' ? 'Lost' : '';
  return { rank: r.rank, name: r.name, value: r.turns !== undefined ? plural(r.turns, 'turn') : '', sub: word };
}

export function leaderboardsScreen(ctx: Ctx, params: Record<string, string>): Screen {
  const { services } = ctx;
  let board: Board = (TABS.some(t => t.value === params.board) ? params.board : 'live') as Board;
  let day: 'today' | 'yesterday' = params.day === 'yesterday' ? 'yesterday' : 'today';
  const el = h('div', { class: 'hub-boards' });
  const tabs = h('div', { class: 'hub-tabs', role: 'tablist', 'aria-label': 'Leaderboards' });
  const panelId = 'lb-' + Math.random().toString(36).slice(2, 7);
  const tabButtons = TABS.map(t => {
    const b = h('button', { type: 'button', role: 'tab', class: 'btn hub-tab', 'aria-controls': panelId, 'aria-selected': String(t.value === board), tabindex: t.value === board ? '0' : '-1' }, t.text);
    b.addEventListener('click', () => select(t.value));
    return b;
  });
  tabs.append(...tabButtons);
  tabs.addEventListener('keydown', e => {
    const i = TABS.findIndex(t => t.value === board);
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = (i + step + TABS.length) % TABS.length;
    select(TABS[next].value);
    tabButtons[next].focus();
  });
  const dayHost = h('div', { class: 'hub-day-switch' });
  const list = h('ol', { class: 'hub-list hub-board-list' });
  const foot = h('p', { class: 'hub-note hub-board-foot' });
  const panel = card(null, 'hub-board-card', dayHost, list, foot);
  panel.id = panelId;
  panel.setAttribute('role', 'tabpanel');
  el.append(tabs, panel);

  let seq = 0;
  function select(b: Board): void {
    board = b;
    tabButtons.forEach((x, i) => { const on = TABS[i].value === b; x.setAttribute('aria-selected', String(on)); x.tabIndex = on ? 0 : -1; });
    void load();
  }

  async function load(): Promise<void> {
    const mine = ++seq;
    const daily = board === 'daily-puzzle' || board === 'daily-challenge';
    dayHost.replaceChildren();
    if (daily) dayHost.append(segmented('Which day', [{ value: 'today', text: 'Today' }, { value: 'yesterday', text: 'Yesterday' }], day, v => { day = v; void load(); }));
    list.replaceChildren(h('li', {}, note('Loading…')));
    foot.textContent = '';
    try {
      const now = services.now();
      if (board === 'live' || board === 'corr') {
        const lb: LeaderboardResponse = await services.api.leaderboard(board, { around: !!ctx.userId });
        if (mine !== seq) return;
        draw(lb.top.map(ratingRow), (lb.around || []).map(ratingRow), lb.me ? ratingRow(lb.me) : null,
          lb.why || (lb.top.length ? '' : 'Nobody on this board yet. Players appear after 10 rated games.'));
      } else {
        const b = board;
        const lb: DailyBoardResponse = await services.api.dailyBoard(b, { around: !!ctx.userId, day: day === 'today' ? todayUTC(now) : yesterdayUTC(now) });
        if (mine !== seq) return;
        draw(lb.top.map(r => dailyRow(r, b)), (lb.around || []).map(r => dailyRow(r, b)), lb.me ? dailyRow(lb.me, b) : null,
          lb.top.length ? '' : 'Nobody on this board yet.');
        if (lb.players) foot.textContent = `${plural(lb.players, 'player')} ${day === 'today' ? 'so far today' : 'that day'}.`;
      }
    } catch (e) {
      if (mine === seq) list.replaceChildren(h('li', {}, note(errorText(e))));
    }
  }

  function draw(top: Row[], around: Row[], me: Row | null, empty: string): void {
    const myName = (ctx.me?.user?.name || services.platform.context.username || '').toLowerCase();
    const isMe = (r: Row) => !!myName && r.name.toLowerCase() === myName;
    list.replaceChildren();
    top.forEach((r, i) => list.append(row(r, i, isMe(r))));
    const shown = new Set(top.map(r => r.rank));
    const extra = (around.length ? around : me ? [me] : []).filter(r => !shown.has(r.rank));
    if (extra.length) {
      list.append(h('li', { class: 'hub-board-gap', 'aria-hidden': 'true' }, '⋯'));
      extra.forEach((r, i) => list.append(row(r, top.length + i, isMe(r))));
    }
    if (empty) list.append(h('li', {}, note(empty)));
    list.setAttribute('aria-label', `${TABS.find(t => t.value === board)?.text} leaderboard`);
  }

  function row(r: Row, i: number, you: boolean): HTMLElement {
    return h('li', { style: `--i:${Math.min(i, 20)}` },
      h('button', { type: 'button', class: `hub-row hub-board-row${you ? ' you' : ''}${r.rank <= 3 ? ' top' : ''}`, onclick: () => ctx.show('profile', { name: r.name }), 'aria-label': `${r.rank}. ${r.name}${you ? ' (you)' : ''}: ${r.value}${r.sub ? ', ' + r.sub : ''}` },
        h('span', { class: 'hub-rank' }, String(r.rank)),
        h('span', { class: 'hub-row-main' },
          h('span', { class: 'hub-row-title' }, r.name, you ? h('span', { class: 'hub-you' }, 'You') : null),
          r.sub ? h('span', { class: 'hub-row-sub' }, r.sub) : null),
        h('span', { class: 'hub-score' }, r.value)));
  }

  void load();
  return { title: 'Leaderboards', el };
}
