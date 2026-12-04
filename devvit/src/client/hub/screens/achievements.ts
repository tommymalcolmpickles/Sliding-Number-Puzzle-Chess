// Achievements: every one there is. Locked ones are dimmed; secret ones stay hidden until won
// (the server sends an unearned secret one as { name: 'Secret', secret: true }).
import { errorText } from '../../api';
import * as I from '../../splash/icons';
import type { Ctx, Screen } from '../index';
import { card, h, ic, note } from '../ui';
import { plural } from '../format';
import type { AchievementsResponse } from '../types';

export function achievementsScreen(ctx: Ctx): Screen {
  const el = h('div', { class: 'hub-achievements' });
  el.append(card(null, 'hub-loading', note('Loading…')));

  async function load(): Promise<void> {
    let a: AchievementsResponse;
    try { a = await ctx.services.api.achievements(); } catch (e) { el.replaceChildren(card(null, '', note(errorText(e)))); return; }
    const won = (id: string) => !!a.mine[id];
    const shown = a.all.filter(d => !d.secret || won(d.id));
    const secretLeft = a.all.filter(d => d.secret && !won(d.id)).length;
    const total = a.all.filter(d => !d.secret).length;
    const count = a.all.filter(d => !d.secret && won(d.id)).length;
    const secretWon = a.all.filter(d => d.secret && won(d.id)).length;
    const grid = h('ul', { class: 'hub-ach-grid' });
    shown.sort((x, y) => Number(won(y.id)) - Number(won(x.id)) || (a.mine[y.id] || 0) - (a.mine[x.id] || 0));
    shown.forEach((d, i) => {
      const got = won(d.id);
      grid.append(h('li', { class: `hub-ach${got ? ' won' : ' locked'}`, style: `--i:${Math.min(i, 24)}` },
        h('span', { class: 'hub-ach-icon', 'aria-hidden': 'true' }, ic(got ? I.trophy : I.lock)),
        h('span', { class: 'hub-ach-words' },
          h('span', { class: 'hub-ach-name' }, d.name, got ? null : h('span', { class: 'visually-hidden' }, ' (locked)')),
          h('span', { class: 'hub-ach-about' }, d.description),
          got ? h('span', { class: 'hub-ach-date' }, new Date(a.mine[d.id]).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })) : null)));
    });
    if (secretLeft) {
      grid.append(h('li', { class: 'hub-ach locked secret' },
        h('span', { class: 'hub-ach-icon', 'aria-hidden': 'true' }, '?'),
        h('span', { class: 'hub-ach-words' }, h('span', { class: 'hub-ach-name' }, plural(secretLeft, 'secret one') + ' to find'), h('span', { class: 'hub-ach-about' }, 'Found by playing.'))));
    }
    el.replaceChildren(card(ctx.userId ? `${count} of ${total} unlocked${secretWon ? `, and ${plural(secretWon, 'secret one')}` : ''}` : 'Achievements', 'hub-ach-card',
      ctx.userId ? null : h('p', { class: 'card-message' }, 'Log in to Reddit to earn these.'), grid));
  }

  void load();
  return { title: 'Achievements', el };
}
