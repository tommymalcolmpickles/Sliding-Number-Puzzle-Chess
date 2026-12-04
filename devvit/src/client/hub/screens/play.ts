// Play online: choose a game and look for an opponent (live), or post a challenge on the open
// challenge board for anyone to accept (live or correspondence). The board lists everyone's.
import { errorText } from '../../api';
import { LOBBY_CHANNEL } from '../../../shared/game';
import * as I from '../../splash/icons';
import { fmtElapsed, type Ctx, type Screen } from '../index';
import { btn, busy, card, h, note } from '../ui';
import { ago, modeText, plural, ratingText, tcText } from '../format';
import type { SeekView } from '../types';
import type { LobbyMessage } from '../../../shared/match';
import { settingsForm } from './settings-form';

export function playScreen(ctx: Ctx, params: Record<string, string>): Screen {
  const { services, search } = ctx;
  const el = h('div', { class: 'hub-play' });
  const left = h('div', { class: 'hub-col' });
  const right = h('div', { class: 'hub-col' });
  el.append(left, right);

  // ----- Choosing -----
  const form = settingsForm(ctx, { onChange: () => drawChoose() });
  const allowCorr = h('input', { type: 'checkbox', checked: true }) as HTMLInputElement;
  const allowCorrRow = h('label', { class: 'setting hub-setting' },
    h('span', {}, h('span', { class: 'hub-setting-name' }, 'Allow correspondence'), h('span', { class: 'hub-field-hint' }, 'If someone accepts after you have left, play it as a correspondence game')),
    allowCorr);
  const chooseButtons = h('div', { class: 'card-buttons' });
  const formMessage = h('p', { class: 'hub-error', role: 'alert' });
  const chooseCard = card('Choose a game', 'hub-choose', form.el, allowCorrRow, chooseButtons, formMessage);

  function drawChoose(): void {
    const v = form.value();
    allowCorrRow.hidden = v.mode !== 'live';
    chooseButtons.replaceChildren();
    if (!ctx.userId) {
      chooseButtons.append(note('Log in to Reddit to play online.'), btn('Log in', () => services.platform.login(), { primary: true, icon: I.person }));
      return;
    }
    if (v.mode === 'live') {
      chooseButtons.append(
        btn('Find an opponent', () => { formMessage.textContent = ''; void search.start(v.tc, v.rated); }, { primary: true, icon: I.bolt }),
        btn('Post a challenge', e => void post(e.currentTarget as HTMLButtonElement), { icon: I.add }));
    } else {
      chooseButtons.append(btn('Post a challenge', e => void post(e.currentTarget as HTMLButtonElement), { primary: true, icon: I.add, sub: 'Anyone can accept it, now or later' }));
    }
  }

  async function post(button: HTMLButtonElement): Promise<void> {
    const v = form.value();
    await busy(button, async () => {
      try {
        await services.api.seek({ mode: v.mode, tc: v.tc, rated: v.rated, allowCorr: v.mode === 'live' && allowCorr.checked });
        formMessage.textContent = '';
        ctx.toast('Challenge posted on the board');
        await loadLobby();
        lobbyCard.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      } catch (e) { formMessage.textContent = errorText(e); }
    });
  }

  // ----- Searching -----
  const searchCard = card('Looking for an opponent', 'hub-searching');
  const elapsed = h('p', { class: 'hub-elapsed', 'aria-hidden': 'true' });
  const statusLine = h('p', { class: 'hub-search-status', role: 'status', 'aria-live': 'polite' });
  const rangeLine = h('p', { class: 'hub-search-range' });
  const offer = h('div', { class: 'hub-offer' });
  searchCard.append(h('div', { class: 'hub-search-head' }, h('span', { class: 'hub-pulse', 'aria-hidden': 'true' }), elapsed), statusLine, rangeLine, offer,
    h('div', { class: 'card-buttons' }, btn('Cancel', () => void search.cancel())));
  let lastSpoken = '';
  let timer: ReturnType<typeof setInterval> | null = null;

  function drawSearch(): void {
    const searching = search.active;
    chooseCard.hidden = searching;
    searchCard.hidden = !searching;
    if (!searching) {
      if (timer) { clearInterval(timer); timer = null; }
      formMessage.textContent = search.error;
      return;
    }
    const tickText = () => { elapsed.textContent = fmtElapsed(search.elapsed()); };
    tickText();
    if (!timer) timer = setInterval(tickText, 1000);
    const spoken = search.status === 'joining' ? 'Joining the queue…' : `Looking for a ${search.tc} ${search.rated ? 'rated' : 'unrated'} game.`;
    if (spoken !== lastSpoken) { statusLine.textContent = spoken; lastSpoken = spoken; }
    const range = search.range === 'anyone' ? 'Open to any rating now.'
      : search.range ? `Players rated ${search.range.min} to ${search.range.max}. The range widens the longer you wait.` : '';
    const others = search.waiting > 0 ? ` ${plural(search.waiting, 'other player')} searching at this time control.` : '';
    rangeLine.textContent = range + others;
    offer.replaceChildren();
    if (search.offerComputer) {
      offer.append(
        h('p', { class: 'card-message' }, 'Nobody yet. Play the computer while you wait? The search goes on, and your game starts as soon as someone is found.'),
        btn('Play the computer', () => ctx.launch(() => ctx.hooks.startComputer()), { icon: I.computer }));
    }
  }
  const offSearch = search.on(drawSearch);

  // ----- The open challenge board -----
  const lobbyList = h('ul', { class: 'hub-list hub-lobby-list', 'aria-live': 'polite' });
  const lobbyCard = card('Open challenges', 'hub-lobby', lobbyList);
  let seeks: SeekView[] | null = null;
  let lobbyError = '';

  function drawLobby(): void {
    lobbyList.replaceChildren();
    if (seeks === null) { lobbyList.append(h('li', {}, note(lobbyError || 'Loading…'))); return; }
    if (!seeks.length) { lobbyList.append(h('li', {}, note('No open challenges right now. Post one and anyone can accept it, now or later.'))); return; }
    const sorted = [...seeks].sort((a, b) => Number(b.mine) - Number(a.mine) || b.createdAt - a.createdAt);
    sorted.forEach((s, i) => {
      const mine = s.mine;
      const action = mine
        ? btn('Cancel', e => void busy(e.currentTarget as HTMLButtonElement, async () => {
          try { await services.api.cancelSeek(s.id); seeks = (seeks || []).filter(x => x.id !== s.id); drawLobby(); } catch (err) { ctx.toast(errorText(err)); }
        }))
        : btn('Accept', e => void busy(e.currentTarget as HTMLButtonElement, async () => {
          if (!ctx.userId) { services.platform.login(); return; }
          try { const r = await services.api.acceptSeek(s.id); ctx.startOnline(r.gameId); } catch (err) { ctx.toast(errorText(err)); void loadLobby(); }
        }), { primary: true });
      lobbyList.append(h('li', { style: `--i:${i}` }, h('div', { class: `hub-row hub-seek${mine ? ' mine' : ''}` },
        h('span', { class: 'hub-row-main' },
          h('span', { class: 'hub-row-title' }, mine ? 'Yours' : s.maker.name, mine ? null : h('span', { class: 'hub-rating' }, ratingText(s.maker))),
          h('span', { class: 'hub-row-sub' }, `${modeText(s.mode)} · ${tcText(s.tc)} · ${s.rated ? 'rated' : 'unrated'} · ${ago(s.createdAt, services.now())}`),
          s.away && !mine ? h('span', { class: 'hub-row-sub hub-away' }, s.allowCorr ? 'Away: accepting starts a correspondence game' : 'Away right now') : null),
        h('span', { class: 'hub-row-actions' }, action))));
    });
  }
  async function loadLobby(): Promise<void> {
    try { seeks = (await services.api.lobby()).seeks; lobbyError = ''; } catch (e) { lobbyError = errorText(e); }
    drawLobby();
  }
  let lobbyTimer: ReturnType<typeof setTimeout> | null = null;
  const soon = () => { if (lobbyTimer) clearTimeout(lobbyTimer); lobbyTimer = setTimeout(() => void loadLobby(), 300); };
  const unsubscribeLobby = services.subscribe(LOBBY_CHANNEL, m => {
    const msg = m as LobbyMessage;
    if (msg && msg.t === 'lobby' && msg.change === 'remove' && seeks) { seeks = seeks.filter(s => s.id !== msg.id); drawLobby(); } else soon();
  }, soon);
  const lobbyPoll = setInterval(() => { if (document.visibilityState !== 'hidden') void loadLobby(); }, 15_000);

  left.append(chooseCard, searchCard);
  right.append(lobbyCard);
  drawChoose();
  drawSearch();
  drawLobby();
  void loadLobby();
  if (params.focus === 'lobby') queueMicrotask(() => lobbyCard.scrollIntoView({ block: 'start' }));

  return {
    title: 'Play online',
    el,
    onMe: drawChoose,
    leave() {
      offSearch();
      unsubscribeLobby();
      clearInterval(lobbyPoll);
      if (timer) clearInterval(timer);
      if (lobbyTimer) clearTimeout(lobbyTimer);
    },
  };
}
