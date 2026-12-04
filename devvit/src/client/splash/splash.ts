// The splash: what a post shows in the feed. It draws at once from the post's data and what
// this device remembers, then refines when /api/me answers (badges, "Your turn"). Every
// button writes an intent for the expanded view and asks for it in the same tick (Reddit
// accepts the request only from inside the tap).
import type { Platform, Api } from '../api';
import type { Me, PostData } from '../hub/types';
import { writeIntent, type IntentAction } from '../hub/intent';
import { boardMarkup, ensureSprite, START_FEN } from './board';
import * as I from './icons';

export interface SplashServices { api: Pick<Api, 'me'>; platform: Platform; now(): number }

const LAYOUTS = ['classic', 'studio', 'wood', 'midnight', 'broadcast', 'focus'];
const CACHE = 'snpc.splash';

interface Cached { user?: string; turns: number; turnGame?: string; turnOpp?: string; challenges: number; layout?: string; dailyDone?: string; at: number }

function readJSON<T>(key: string): T | null {
  try { return JSON.parse(localStorage.getItem(key) || 'null') as T; } catch { return null; }
}

/** The look: the player's layout if this device knows it, else the device's light or dark */
export function applyLook(root: HTMLElement = document.documentElement, cached?: Cached | null): void {
  const settings = readJSON<{ layout?: string; animation?: string }>('snpc.settings') || {};
  const layout = settings.layout || cached?.layout;
  if (layout && LAYOUTS.includes(layout)) root.setAttribute('data-l', layout);
  if (settings.animation === 'off') root.setAttribute('data-motion', 'off');
}

interface Button { action: IntentAction; label: string; icon: string; gameId?: string; day?: string; sub?: string; id?: string; aria?: string }

const today = (now: number) => new Date(now).toISOString().slice(0, 10);
function dayWords(day: string): string {
  const d = new Date(day + 'T12:00:00Z');
  return isNaN(+d) ? day : d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
}
const ENDINGS: Record<string, string> = {
  checkmate: 'by checkmate', resign: 'by resignation', timeout: 'on time', abandoned: 'on time',
  stalemate: 'by stalemate', insufficient: 'with too few pieces to mate', repetition: 'by repetition',
  moves: 'by the move limit', agreed: 'by agreement', claimed: 'on a claim',
};
export function resultWords(white: string, black: string, result: string, termination?: string): string {
  const how = termination && ENDINGS[termination] ? ' ' + ENDINGS[termination] : '';
  if (result === '1-0') return `${white} beat ${black}${how}`;
  if (result === '0-1') return `${black} beat ${white}${how}`;
  if (result === '1/2-1/2') return `${white} and ${black} drew${how}`;
  return `${white} against ${black}`;
}

export function renderSplash(root: HTMLElement, services: SplashServices): { refresh(): Promise<void> } {
  const { platform } = services;
  const ctx = platform.context;
  const data = (ctx.postData || { kind: 'hub' }) as PostData;
  const user = ctx.userId;
  let cached = readJSON<Cached>(CACHE);
  if (cached && (cached.user !== user || services.now() - cached.at > 86_400_000)) cached = null;
  applyLook(document.documentElement, cached);
  ensureSprite();

  // ----- What this post is -----
  let fen = START_FEN, flip = false, title = 'Sliding Number Puzzle Chess', line = 'Chess, but the board is a sliding puzzle.';
  let boardLabel = 'A chessboard cut into 2 by 2 blocks, with one block missing: the gap.';
  let primary: Button;
  let secondary: Button[];
  const full: Button = { action: 'open', label: 'Full screen', icon: I.expand, id: 'full' };
  const quick: Button = { action: 'quick-match', label: 'Play', icon: I.bolt, sub: 'Quick match' };

  if (data.kind === 'daily') {
    fen = data.fen || START_FEN;
    flip = / b /.test(fen + ' ');
    const isToday = data.day === today(services.now());
    title = `Daily puzzle${data.n ? ' ' + data.n : ''} · ${dayWords(data.day)}`;
    line = data.goalText || data.title || 'A new puzzle every day.';
    boardLabel = `The daily puzzle position. ${line}`;
    primary = { action: 'daily-puzzle', day: data.day, label: isToday ? "Solve today's puzzle" : 'Solve this puzzle', icon: I.puzzle };
    secondary = [
      { action: 'daily-challenge', day: data.day, label: 'Challenge', icon: I.flag, aria: 'Daily challenge' },
      { ...quick, sub: undefined },
      { action: 'friend', label: 'Play a friend', icon: I.group, id: 'friend' },
      full,
    ];
  } else if (data.kind === 'share') {
    fen = data.fen || START_FEN;
    flip = data.result === '0-1';
    title = resultWords(data.white, data.black, data.result, data.termination);
    const bits = ['Sliding Number Puzzle Chess'];
    if (data.tc) bits.push(/^dd+$/.test(data.tc) ? 'correspondence' : data.tc);
    if (data.plies) bits.push(`${Math.ceil(data.plies / 2)} moves`);
    line = bits.join(' · ');
    boardLabel = `The final position. ${title}.`;
    primary = { action: 'replay', gameId: data.gameId, label: 'Watch the replay', icon: I.replay };
    secondary = [
      { ...quick, sub: undefined },
      { action: 'computer', label: 'vs Computer', icon: I.computer },
      { action: 'friend', label: 'Play a friend', icon: I.group, id: 'friend' },
      full,
    ];
  } else {
    primary = quick;
    secondary = [
      { action: 'daily-puzzle', label: 'Daily puzzle', icon: I.calendar },
      { action: 'friend', label: 'Play a friend', icon: I.group, id: 'friend' },
      { action: 'computer', label: 'vs Computer', icon: I.computer },
      full,
    ];
  }

  // ----- The page -----
  const main = document.createElement('main');
  main.className = 'sp';
  main.dataset.kind = data.kind;
  main.innerHTML =
    `<div class="sp-board">${boardMarkup(fen, { flip, label: boardLabel })}</div>` +
    `<div class="sp-side"><header class="sp-head"><h1 class="sp-title"></h1><p class="sp-line"></p></header>` +
    `<div class="sp-actions"><button type="button" class="sp-btn sp-primary"></button><div class="sp-row"></div></div></div>`;
  main.querySelector('.sp-title')!.textContent = title;
  main.querySelector('.sp-line')!.textContent = line;
  const primaryEl = main.querySelector<HTMLButtonElement>('.sp-primary')!;
  const row = main.querySelector('.sp-row')!;

  const buttons = new Map<HTMLButtonElement, Button>();
  const fill = (el: HTMLButtonElement, b: Button) => {
    buttons.set(el, b);
    el.innerHTML = `${I.icon(b.icon)}<span></span>${el === primaryEl ? '<span class="sp-sub"></span>' : ''}`;
    el.querySelector('span')!.textContent = b.label;
    const sub = el.querySelector('.sp-sub');
    if (sub) sub.textContent = b.sub || '';
    if (b.id === 'full') el.setAttribute('aria-label', 'Open full screen');
    if (b.aria) el.setAttribute('aria-label', b.aria);
  };
  fill(primaryEl, primary);
  for (const b of secondary) {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'sp-btn' + (b.id === 'full' ? ' sp-full' : '');
    if (b.id) el.dataset.id = b.id;
    fill(el, b);
    row.appendChild(el);
  }

  // One handler for every button: the intent, then expanded mode, in the same tick
  main.addEventListener('click', event => {
    const el = (event.target as Element).closest('button');
    const b = el && buttons.get(el as HTMLButtonElement);
    if (!b) return;
    writeIntent({ action: b.action, ...(b.gameId ? { gameId: b.gameId } : {}), ...(b.day ? { day: b.day } : {}) }, services.now());
    try { platform.expand(event as MouseEvent, 'game'); } catch { platform.toast('Could not open the game. Try again.'); }
  });
  root.replaceChildren(main);

  // ----- What the server knows about this player -----
  const show = (c: Cached | null) => {
    if (!c) return;
    let p = primary;
    if (c.turns > 0 && data.kind === 'hub') {
      p = {
        action: 'resume', icon: I.turn, label: `Your turn (${c.turns})`,
        gameId: c.turns === 1 ? c.turnGame : undefined,
        sub: c.turns === 1 && c.turnOpp ? `vs ${c.turnOpp}` : '',
      };
    }
    if (data.kind === 'daily' && c.dailyDone === data.day) p = { ...primary, label: 'Solved: see the results' };
    if (buttons.get(primaryEl)?.label !== p.label || buttons.get(primaryEl)?.sub !== p.sub) fill(primaryEl, p);
    const friend = row.querySelector<HTMLButtonElement>('[data-id="friend"]');
    if (friend) {
      friend.querySelector('.sp-badge')?.remove();
      if (c.challenges > 0) {
        const badge = document.createElement('span');
        badge.className = 'sp-badge';
        badge.textContent = String(Math.min(c.challenges, 99));
        friend.appendChild(badge);
        friend.setAttribute('aria-label', `Play a friend: ${c.challenges} challenge${c.challenges === 1 ? '' : 's'} waiting`);
      } else friend.removeAttribute('aria-label');
    }
  };
  show(cached);

  async function refresh(): Promise<void> {
    if (!user) return;   // logged out: no badges, and every button still opens the game
    let me: Me;
    try { me = await services.api.me(); } catch { return; }
    if (!me.user) return;
    const mine = (g: Me['activeGames'][number]) => (g.white.id === me.user!.id ? 'w' : 'b');
    const waiting = me.activeGames
      .filter(g => g.status !== 'over' && (g.status === 'promo' ? g.pending?.chooser === mine(g) : g.toMove === mine(g)))
      .sort((a, b) => a.clockAt + a.clock[a.toMove] - (b.clockAt + b.clock[b.toMove]));
    const first = waiting[0];
    const c: Cached = {
      user,
      turns: waiting.length,
      turnGame: first?.id,
      turnOpp: first ? (mine(first) === 'w' ? first.black.name : first.white.name) : undefined,
      challenges: me.challenges.incoming.length,
      layout: typeof me.settings?.layout === 'string' ? me.settings.layout : undefined,
      dailyDone: me.daily?.started && me.daily.puzzle.done ? me.daily.day : undefined,
      at: services.now(),
    };
    try { localStorage.setItem(CACHE, JSON.stringify(c)); } catch { /* fine */ }
    show(c);
  }
  return { refresh };
}
