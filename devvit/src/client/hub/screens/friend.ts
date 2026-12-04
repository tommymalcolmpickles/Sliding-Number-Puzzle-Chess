// Play a friend: challenge a Reddit user by name. The challenge waits in their hub and on
// their splash; the share sheet sends them the link as well.
import { errorText } from '../../api';
import * as I from '../../splash/icons';
import type { Ctx, Screen } from '../index';
import { btn, busy, card, h, note } from '../ui';
import type { ChallengeReply } from '../../../shared/match';
import { settingsForm } from './settings-form';
import { challengeTerms, incomingRow, outgoingRow } from './home';

const NAME = /^[A-Za-z0-9_-]{3,20}$/;

export function friendScreen(ctx: Ctx): Screen {
  const { services } = ctx;
  const el = h('div', { class: 'hub-friend' });
  const left = h('div', { class: 'hub-col' });
  const right = h('div', { class: 'hub-col' });
  el.append(left, right);

  const inputId = 'friend-' + Math.random().toString(36).slice(2, 7);
  const input = h('input', {
    id: inputId, type: 'text', class: 'hub-input', inputmode: 'text', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false',
    maxlength: '23', placeholder: 'username', 'aria-describedby': inputId + '-msg',
  }) as HTMLInputElement;
  const message = h('p', { class: 'hub-error', id: inputId + '-msg', role: 'alert' });
  const form = settingsForm(ctx, { color: true });
  const send = btn('Send challenge', e => void submit(e.currentTarget as HTMLButtonElement), { primary: true, icon: I.send });
  const explain = h('p', { class: 'hub-note' });
  const sendCard = card('Challenge someone', 'hub-send',
    h('label', { class: 'hub-field', for: inputId },
      h('span', { class: 'hub-field-label' }, 'Their Reddit username'),
      h('span', { class: 'hub-input-wrap' }, h('span', { class: 'hub-input-prefix', 'aria-hidden': 'true' }, 'u/'), input)),
    message, form.el, h('div', { class: 'card-buttons' }, send), explain);
  input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); void submit(send); } });

  const sentCard = card('Challenge sent', 'hub-sent');
  sentCard.hidden = true;
  const incomingHost = h('div');
  const outgoingHost = h('div');
  left.append(sendCard, sentCard);
  right.append(incomingHost, outgoingHost);

  let lastSent: ChallengeReply | null = null;

  async function submit(button: HTMLButtonElement): Promise<void> {
    const username = input.value.trim().replace(/^\/?u\//i, '');
    if (!NAME.test(username)) { message.textContent = 'Type a Reddit username: 3 to 20 letters, digits, - or _.'; input.focus(); return; }
    if (ctx.me?.user && username.toLowerCase() === ctx.me.user.name.toLowerCase()) { message.textContent = "That's you. Type someone else's username."; return; }
    message.textContent = '';
    const v = form.value();
    await busy(button, async () => {
      try {
        lastSent = await services.api.challenge({ username, mode: v.mode, tc: v.tc, rated: v.rated, color: v.color });
        input.value = '';
        drawSent();
        void ctx.refreshMe();
      } catch (e) { message.textContent = errorText(e); }
    });
  }

  function drawSent(): void {
    if (!lastSent) { sentCard.hidden = true; return; }
    const c = lastSent.challenge;
    const share = lastSent.share;
    // Once it has left the outgoing list it was accepted, declined or ran out
    const answered = !!ctx.me && !ctx.me.challenges.outgoing.some(x => x.id === c.id);
    sentCard.hidden = false;
    sentCard.replaceChildren(
      h('h3', {}, answered ? 'Challenge answered' : `Challenge sent to u/${c.to.name}`),
      h('p', { class: 'card-message' }, answered
        ? 'It is no longer waiting: they accepted (look in your games), declined, or it ran out.'
        : `${challengeTerms(c, false)}. They'll see it when they next open the game here${lastSent.messaged ? ', and the app sent them a message with the link' : ''}.`),
      h('div', { class: 'hub-waiting', role: 'status' }, answered ? null : h('span', { class: 'hub-pulse', 'aria-hidden': 'true' }), answered ? '' : 'Waiting for them to accept'),
      h('div', { class: 'card-buttons' },
        btn('Send them the link', () => void services.platform.share({ title: 'A game of Sliding Number Puzzle Chess', text: share.text, data: share.data }).catch(() => ctx.toast('Could not open the share sheet')), { primary: true, icon: I.share }),
        answered ? null : btn('Cancel challenge', e => void busy(e.currentTarget as HTMLButtonElement, async () => {
          try { await services.api.cancelChallenge(c.id); lastSent = null; drawSent(); ctx.toast('Challenge cancelled'); } catch (err) { ctx.toast(errorText(err)); }
          void ctx.refreshMe();
        })),
        btn('Challenge someone else', () => { lastSent = null; drawSent(); input.focus(); })));
  }

  function drawLists(): void {
    const me = ctx.me;
    const uid = ctx.userId;
    explain.textContent = me?.config.challengeMessages
      ? "They'll see the challenge next time they open the game here, and get one message from the app with the link."
      : "They'll see the challenge next time they open the game here. You can send them the link too.";
    incomingHost.replaceChildren();
    outgoingHost.replaceChildren();
    if (!uid) {
      sendCard.replaceChildren(h('h3', {}, 'Challenge someone'), h('p', { class: 'card-message' }, 'Log in to Reddit to challenge someone by name.'),
        h('div', { class: 'card-buttons' }, btn('Log in', () => services.platform.login(), { primary: true, icon: I.person })));
      return;
    }
    if (!me) return;
    const { incoming, outgoing } = me.challenges;
    if (incoming.length) {
      const list = h('ul', { class: 'hub-list' });
      incoming.forEach((c, i) => list.append(h('li', { style: `--i:${i}` }, incomingRow(ctx, c))));
      incomingHost.append(card(`Challenges to you (${incoming.length})`, 'hub-challenges', list));
    }
    const list = h('ul', { class: 'hub-list' });
    outgoing.forEach((c, i) => list.append(h('li', { style: `--i:${i}` }, outgoingRow(ctx, c))));
    if (!outgoing.length) list.append(h('li', {}, note('None waiting.')));
    outgoingHost.append(card('Your challenges', 'hub-challenges', list));
    drawSent();
  }

  drawLists();
  return { title: 'Play a friend', el, onMe: drawLists };
}
