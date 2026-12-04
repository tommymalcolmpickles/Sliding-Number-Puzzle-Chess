// Home: games waiting, challenges, the ways to play, ratings, and the rest.
import { errorText } from '../../api';
import * as I from '../../splash/icons';
import type { Ctx, Screen } from '../index';
import { btn, busy, card, h, note } from '../ui';
import { clockText, colourText, modeText, myMove, opponentOf, plural, ratingText, tcText, timeLeft } from '../format';
import type { ChallengeView, GameSnapshot, Me } from '../types';

export function homeScreen(ctx: Ctx): Screen {
  const el = h('div', { class: 'hub-home' });
  const games = h('div', { class: 'hub-slot hub-slot-games' });
  const challenges = h('div', { class: 'hub-slot hub-slot-challenges' });
  const play = h('div', { class: 'hub-slot hub-slot-play' });
  const ratings = h('div', { class: 'hub-slot hub-slot-ratings' });
  const more = h('nav', { class: 'hub-slot hub-slot-more', 'aria-label': 'More' });
  // Two groups: what waits for the player, and the ways to play (side by side on wide screens)
  el.append(h('div', { class: 'hub-col' }, games, challenges), h('div', { class: 'hub-col' }, play, ratings), more);

  const { hooks } = ctx;
  let tick: ReturnType<typeof setInterval> | null = null;

  // ----- Ways to play (always there, drawn at once) -----
  const playCard = card(null, 'hub-play-card');
  const grid = h('div', { class: 'hub-play-grid' });
  const friendBtn = btn('Play a friend', () => ctx.show('friend'), { icon: I.group, cls: 'hub-big' });
  grid.append(
    btn('Play online', () => ctx.show('play'), { primary: true, icon: I.bolt, cls: 'hub-big hub-big-main', sub: 'Live or correspondence' }),
    friendBtn,
    btn('vs Computer', () => ctx.launch(() => hooks.startComputer()), { icon: I.computer, cls: 'hub-big' }),
    btn('Two players here', () => ctx.launch(() => hooks.startLocal()), { icon: I.tablet, cls: 'hub-big' }),
    btn('Puzzles', () => ctx.launch(() => hooks.openPuzzles()), { icon: I.puzzle, cls: 'hub-big' }),
    btn('Daily', () => ctx.show('daily'), { icon: I.calendar, cls: 'hub-big' }),
  );
  playCard.append(grid);
  play.append(playCard);

  more.append(h('div', { class: 'hub-more' },
    btn('Leaderboards', () => ctx.show('leaderboards'), { icon: I.leaderboard }),
    btn('Achievements', () => ctx.show('achievements'), { icon: I.trophy }),
    btn('Profile', () => (ctx.userId ? ctx.show('profile') : ctx.services.platform.login()), { icon: I.person }),
    btn('How to play', () => ctx.launch(() => hooks.openHowTo()), { icon: I.help }),
    btn('Layout', () => ctx.launch(() => (hooks.openLayouts || hooks.openSettings)()), { icon: I.palette }),
  ));

  let drawn = '';
  function render(): void {
    const me = ctx.me;
    const uid = ctx.userId;
    // The 20-second refresh usually brings nothing new: then nothing is redrawn
    const sig = JSON.stringify([uid, ctx.meLoaded, me && [me.activeGames.map(g => [g.id, g.v]), me.challenges.incoming.map(c => c.id), me.challenges.outgoing.map(c => c.id), me.ratings, me.daily]]);
    if (sig === drawn) return;
    drawn = sig;
    if (tick) { clearInterval(tick); tick = null; }
    games.replaceChildren();
    challenges.replaceChildren();
    ratings.replaceChildren();

    if (!uid) {
      games.append(card('Play online', 'hub-login',
        h('p', { class: 'card-message' }, 'Log in to Reddit to play people online, keep a rating and join the daily boards. The computer, two players on one device and the puzzles work without an account.'),
        btn('Log in', () => ctx.services.platform.login(), { primary: true, icon: I.person })));
      return;
    }
    if (!me) {
      if (!ctx.meLoaded) games.append(card(null, 'hub-loading', note('Loading your games…')));
      el.classList.toggle('solo', ctx.meLoaded);
      return;
    }

    // ----- Your games -----
    const active = me.activeGames.filter(g => g.status !== 'over');
    const mine = active.filter(g => myMove(g, uid)).sort((a, b) => timeLeft(a, ctx.services.now()) - timeLeft(b, ctx.services.now()));
    const theirs = active.filter(g => !myMove(g, uid));
    if (active.length) {
      const list = h('ul', { class: 'hub-list' });
      const timers: { el: HTMLElement; g: GameSnapshot }[] = [];
      [...mine, ...theirs].forEach((g, i) => {
        const opp = opponentOf(g, uid);
        const yours = myMove(g, uid);
        const time = h('span', { class: 'hub-time' });
        timers.push({ el: time, g });
        const row = h('button', { type: 'button', class: `hub-row hub-game${yours ? ' yours' : ''}`, onclick: () => ctx.startOnline(g.id) },
          h('span', { class: 'hub-row-main' },
            h('span', { class: 'hub-row-title' }, opp.name, h('span', { class: 'hub-rating' }, ratingText(opp))),
            h('span', { class: 'hub-row-sub' }, `${modeText(g.mode)} · ${tcText(g.tc)}${g.rated ? ' · rated' : ''}`)),
          h('span', { class: 'hub-row-end' },
            h('span', { class: `hub-turn${yours ? ' yours' : ''}` }, yours ? (g.status === 'promo' ? 'Choose a piece' : 'Your move') : 'Their move'),
            time));
        list.append(h('li', { style: `--i:${i}` }, row));
      });
      const update = () => {
        const now = ctx.services.now();
        for (const t of timers) t.el.textContent = `${clockText(timeLeft(t.g, now))} left`;
      };
      update();
      if (active.some(g => g.mode === 'live')) tick = setInterval(update, 1000);
      games.append(card(mine.length ? `Your turn (${mine.length})` : 'Games in progress', 'hub-games', list));
    }

    // ----- Challenges -----
    const { incoming, outgoing } = me.challenges;
    setBadge(friendBtn, incoming.length);
    if (incoming.length || outgoing.length) {
      const list = h('ul', { class: 'hub-list' });
      incoming.forEach((c, i) => list.append(h('li', { style: `--i:${i}` }, incomingRow(ctx, c))));
      outgoing.forEach((c, i) => list.append(h('li', { style: `--i:${i + incoming.length}` }, outgoingRow(ctx, c))));
      challenges.append(card(incoming.length ? `Challenges (${incoming.length})` : 'Your challenges', 'hub-challenges', list));
    }

    el.classList.toggle('solo', !games.childElementCount && !challenges.childElementCount);

    // ----- Ratings -----
    const r = me.ratings;
    const daily = dailyOf(me);
    const streak = daily?.streaks.puzzle.current ?? 0;
    ratings.append(card('Your ratings', 'hub-ratings', h('dl', { class: 'hub-stats' },
      stat('Live', ratingText(r.live), r.live.provisional ? `${plural(r.live.games, 'game')}, provisional` : plural(r.live.games, 'game')),
      stat('Correspondence', ratingText(r.corr), r.corr.provisional ? `${plural(r.corr.games, 'game')}, provisional` : plural(r.corr.games, 'game')),
      stat('Puzzle streak', String(streak), streak ? (daily?.puzzle.done ? 'solved today' : 'solve today to keep it') : (daily ? 'start one today' : '')))));
  }

  render();
  return {
    title: 'Sliding Number Puzzle Chess',
    el,
    onMe: render,
    leave() { if (tick) clearInterval(tick); },
  };
}

function stat(label: string, value: string, sub: string): HTMLElement {
  return h('div', { class: 'hub-stat' }, h('dt', {}, label), h('dd', {}, h('span', { class: 'hub-stat-value' }, value), sub ? h('span', { class: 'hub-stat-sub' }, sub) : null));
}

function setBadge(button: HTMLElement, n: number): void {
  button.querySelector('.hub-badge')?.remove();
  if (n > 0) {
    button.append(h('span', { class: 'hub-badge', 'aria-hidden': 'true' }, String(n)));
    button.setAttribute('aria-label', `Play a friend: ${plural(n, 'challenge')} waiting`);
  } else button.removeAttribute('aria-label');
}

/** Today's daily status from /api/me, once the dailies have started */
export function dailyOf(me: Me | null) {
  const d = me?.daily;
  return d && d.started ? d : null;
}

export function challengeTerms(c: ChallengeView, forRecipient: boolean): string {
  const colour = c.color === 'random' ? 'colours drawn at random'
    : forRecipient ? `you play ${colourText(c.color === 'w' ? 'b' : 'w')}` : `you play ${colourText(c.color)}`;
  return `${modeText(c.mode)} · ${tcText(c.tc)} · ${c.rated ? 'rated' : 'unrated'} · ${colour}`;
}

export function incomingRow(ctx: Ctx, c: ChallengeView): HTMLElement {
  const row = h('div', { class: 'hub-row hub-challenge' },
    h('span', { class: 'hub-row-main' },
      h('span', { class: 'hub-row-title' }, c.from.name),
      h('span', { class: 'hub-row-sub' }, challengeTerms(c, true))));
  const actions = h('span', { class: 'hub-row-actions' },
    btn('Accept', e => void busy(e.currentTarget as HTMLButtonElement, async () => {
      try { const r = await ctx.services.api.acceptChallenge(c.id); ctx.startOnline(r.gameId); } catch (err) { ctx.toast(errorText(err)); void ctx.refreshMe(); }
    }), { primary: true }),
    btn('Decline', e => void busy(e.currentTarget as HTMLButtonElement, async () => {
      try { await ctx.services.api.declineChallenge(c.id); ctx.toast('Declined'); } catch (err) { ctx.toast(errorText(err)); }
      void ctx.refreshMe();
    })),
    h('button', { type: 'button', class: 'hub-link hub-block', onclick: (e: Event) => void busy(e.currentTarget as HTMLButtonElement, async () => {
      try { await ctx.services.api.declineChallenge(c.id, true); ctx.toast(`Declined. ${c.from.name} can't challenge you again.`); } catch (err) { ctx.toast(errorText(err)); }
      void ctx.refreshMe();
    }) }, 'Block'));
  row.append(actions);
  return row;
}

export function outgoingRow(ctx: Ctx, c: ChallengeView): HTMLElement {
  return h('div', { class: 'hub-row hub-challenge out' },
    h('span', { class: 'hub-row-main' },
      h('span', { class: 'hub-row-title' }, h('span', { class: 'hub-to' }, 'To '), c.to.name),
      h('span', { class: 'hub-row-sub' }, `${challengeTerms(c, false)} · waiting`)),
    h('span', { class: 'hub-row-actions' },
      btn('Cancel', e => void busy(e.currentTarget as HTMLButtonElement, async () => {
        try { await ctx.services.api.cancelChallenge(c.id); ctx.toast('Challenge cancelled'); } catch (err) { ctx.toast(errorText(err)); }
        void ctx.refreshMe();
      }))));
}

