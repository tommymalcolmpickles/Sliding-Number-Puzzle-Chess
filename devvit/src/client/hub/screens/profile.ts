// A player's profile: ratings, results, achievements, recent games (each opens its replay).
import { errorText } from '../../api';
import * as I from '../../splash/icons';
import type { Ctx, Screen } from '../index';
import { btn, card, h, ic, note } from '../ui';
import { ago, modeText, outcome, plural, ratingText, resultFor, signed, tcText } from '../format';
import type { AchievementDef, PoolStats, ProfileResponse, Side } from '../types';

export function profileScreen(ctx: Ctx, params: Record<string, string>): Screen {
  const { services } = ctx;
  const myName = ctx.me?.user?.name || services.platform.context.username || '';
  const name = params.name || myName;
  const own = !!name && name.toLowerCase() === myName.toLowerCase();
  const el = h('div', { class: 'hub-profile' });
  el.append(card(null, 'hub-loading', note('Loading…')));

  async function load(): Promise<void> {
    if (!name) { el.replaceChildren(card(null, '', note('Log in to Reddit to see your profile.'))); return; }
    let p: ProfileResponse;
    let defs: AchievementDef[] = [];
    try {
      const [prof, ach] = await Promise.all([services.api.profile(name), services.api.achievements().catch(() => null)]);
      p = prof;
      defs = ach?.all || [];
    } catch (e) {
      el.replaceChildren(card(null, '', note(errorText(e))));
      return;
    }
    draw(p, defs);
  }

  function draw(p: ProfileResponse, defs: AchievementDef[]): void {
    const left = h('div', { class: 'hub-col' });
    const right = h('div', { class: 'hub-col' });
    const since = p.profile.firstSeen ? `Playing here since ${new Date(p.profile.firstSeen).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}` : '';
    const pool = (r: ProfileResponse['ratings']['live'], s: PoolStats) =>
      r.provisional ? `provisional, ${plural(r.games, 'rated game')}` : s.peak ? `best ${Math.round(s.peak)}` : plural(r.games, 'rated game');
    left.append(card(null, 'hub-id',
      h('div', { class: 'hub-id-row' }, h('span', { class: 'hub-avatar', 'aria-hidden': 'true' }, ic(I.person)),
        h('div', {}, h('p', { class: 'hub-id-name' }, `u/${p.profile.name}`), since ? h('p', { class: 'hub-note' }, since) : null)),
      h('dl', { class: 'hub-stats' },
        stat('Live', ratingText(p.ratings.live), pool(p.ratings.live, p.stats.live)),
        stat('Correspondence', ratingText(p.ratings.corr), pool(p.ratings.corr, p.stats.corr)))));

    const best = Math.max(p.stats.all?.bestStreak || 0, p.stats.live.bestStreak || 0, p.stats.corr.bestStreak || 0);
    left.append(card('Results', 'hub-results', resultsTable(p.stats.live, p.stats.corr),
      best ? h('p', { class: 'hub-note' }, `Longest winning run: ${plural(best, 'game')}.`) : null));

    const named = new Map(defs.map(d => [d.id, d]));
    const earned = p.achievements.filter(a => named.has(a.id));
    const total = defs.filter(d => !d.secret).length;
    const achCard = card('Achievements', 'hub-ach-summary',
      h('p', { class: 'card-message' }, total ? achievementCount(p, defs, total) : plural(p.achievements.length, 'achievement') + ' unlocked'),
      earned.length ? h('ul', { class: 'hub-ach-chips' }, ...earned.slice(0, 6).map(a => h('li', { class: 'hub-ach-chip', title: named.get(a.id)!.description }, ic(I.trophy), named.get(a.id)!.name))) : null);
    if (own) achCard.append(h('div', { class: 'card-buttons' }, btn('See all achievements', () => ctx.show('achievements'), { icon: I.trophy })));
    right.append(achCard);

    const games = h('ul', { class: 'hub-list' });
    if (!p.recentGames.length) games.append(h('li', {}, note('No finished games yet.')));
    p.recentGames.forEach((g, i) => {
      const side: Side = g.white.name.toLowerCase() === p.profile.name.toLowerCase() ? 'w' : 'b';
      const opp = side === 'w' ? g.black : g.white;
      const res = outcome(g.result, side);
      const words = resultFor(g.result, g.termination || '', side);
      const change = g.ratingChange ? g.ratingChange[side] : undefined;
      games.append(h('li', { style: `--i:${i}` }, h('button', { type: 'button', class: `hub-row hub-past ${res}`, onclick: () => ctx.launch(() => ctx.hooks.openReplay(g.id)), 'aria-label': `Replay: ${words} against ${opp.name}` },
        h('span', { class: `hub-res-dot ${res}`, 'aria-hidden': 'true' }),
        h('span', { class: 'hub-row-main' },
          h('span', { class: 'hub-row-title' }, `vs ${opp.name}`),
          h('span', { class: 'hub-row-sub' }, [words, `${modeText(g.mode)} ${tcText(g.tc)}`, g.endedAt ? ago(g.endedAt, services.now()) : ''].filter(Boolean).join(' · '))),
        h('span', { class: 'hub-row-end' }, change !== undefined && g.rated ? h('span', { class: `hub-delta ${change >= 0 ? 'up' : 'down'}` }, signed(change)) : null, ic(I.replay)))));
    });
    right.append(card('Recent games', 'hub-recent', games));
    el.replaceChildren(left, right);
  }

  void load();
  return { title: own || !params.name ? 'Your profile' : `u/${name}`, el };
}

function achievementCount(p: ProfileResponse, defs: AchievementDef[], total: number): string {
  const secret = new Set(defs.filter(d => d.secret).map(d => d.id));
  const open = p.achievements.filter(a => !secret.has(a.id)).length;
  const hidden = p.achievements.length - open;
  return `${open} of ${total} unlocked${hidden ? `, and ${plural(hidden, 'secret one')}` : ''}`;
}

function stat(label: string, value: string, sub: string): HTMLElement {
  return h('div', { class: 'hub-stat' }, h('dt', {}, label), h('dd', {}, h('span', { class: 'hub-stat-value' }, value), h('span', { class: 'hub-stat-sub' }, sub)));
}

function resultsTable(live: PoolStats, corr: PoolStats): HTMLElement {
  const row = (name: string, s: PoolStats) => h('tr', {}, h('th', { scope: 'row' }, name), h('td', {}, String(s.games)), h('td', {}, String(s.wins)), h('td', {}, String(s.losses)), h('td', {}, String(s.draws)));
  return h('table', { class: 'hub-table' },
    h('thead', {}, h('tr', {}, h('th', {}, h('span', { class: 'visually-hidden' }, 'Kind')), h('th', { scope: 'col' }, 'Games'), h('th', { scope: 'col' }, 'Won'), h('th', { scope: 'col' }, 'Lost'), h('th', { scope: 'col' }, 'Drawn'))),
    h('tbody', {}, row('Live', live), row('Corresp.', corr)));
}
