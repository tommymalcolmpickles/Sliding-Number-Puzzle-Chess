// The hub: every screen outside a game, inside the expanded view. It renders into the
// <div id="hub"> that sits above the game page and hands off to the game through HubHooks.
//
//   const hub = mountHub(document.getElementById('hub')!, createServices(), hooks);
//   hub.handleIntent(readIntent());      // what the splash asked for, or Home
//   ...the game calls hub.show() to come back here, hub.hide() when it takes over.
//
// Looks: the game's own classes (.card, .btn, .btn-primary, .setting, .toast) and CSS
// variables, so whichever layout is active dresses the hub too. See hub.css.
import './hub.css';
import { errorText, type Services } from '../api';
import { userChannel, type UserMessage } from '../../shared/game';
import { ensureSprite } from '../splash/board';
import * as I from '../splash/icons';
import type { Intent } from './intent';
import { Search } from './search';
import { h, ic } from './ui';
import { todayUTC } from './format';
import type { Me, TimeControl } from './types';
import { gameOverActions, type GameOverOptions, type GameOverActions } from './gameover';
import { homeScreen } from './screens/home';
import { playScreen } from './screens/play';
import { friendScreen } from './screens/friend';
import { leaderboardsScreen } from './screens/leaderboards';
import { profileScreen } from './screens/profile';
import { achievementsScreen } from './screens/achievements';
import { dailyScreen } from './screens/daily';

export interface HubHooks {
  startOnline(gameId: string): void;
  startComputer(): void;
  startLocal(): void;
  openPuzzles(): void;
  openDailyPuzzle(day: string): void;
  openDailyChallenge(day: string): void;
  openReplay(gameIdOrCode: string): void;
  openHowTo(): void;
  openSettings(): void;
  /** The layout picker; Settings if not given */
  openLayouts?(): void;
}

export type ScreenName = 'home' | 'play' | 'lobby' | 'friend' | 'leaderboards' | 'profile' | 'achievements' | 'daily';

export interface Hub {
  /** Shows the hub (Home unless a screen is named). params: profile { name }, leaderboards { board } */
  show(screen?: ScreenName, params?: Record<string, string>): void;
  hide(): void;
  readonly visible: boolean;
  /** Acts on the splash's intent: starts something through the hooks, or shows a screen */
  handleIntent(intent: Intent | null): void;
  /** Re-reads /api/me (after a game ends, say) */
  refresh(): Promise<void>;
  /** Starts looking for an opponent at once (the end card's "New opponent") */
  findOpponent(tc?: TimeControl, rated?: boolean): void;
  /** The end card's buttons: Rematch, Share as post, Share as comment, New opponent */
  gameOverActions(opts: Omit<GameOverOptions, 'services' | 'onNewOpponent'> & { onNewOpponent?: GameOverOptions['onNewOpponent'] }): GameOverActions;
  destroy(): void;
}

/** What a screen gets */
export interface Ctx {
  services: Services;
  hooks: HubHooks;
  me: Me | null;
  /** false until the first /api/me has answered (or failed) */
  meLoaded: boolean;
  userId: string | null;
  search: Search;
  show(screen: ScreenName, params?: Record<string, string>): void;
  back(): void;
  toast(text: string): void;
  refreshMe(): Promise<void>;
  /** Hides the hub, then runs a hook that starts something in the game */
  launch(run: () => void): void;
  startOnline(gameId: string): void;
  /** The play settings the player chose last time */
  prefs: PlayPrefs;
  savePrefs(p: Partial<PlayPrefs>): void;
}

export interface PlayPrefs { mode: 'live' | 'corr'; live: TimeControl; corr: TimeControl; rated: boolean; color: 'w' | 'b' | 'random' }

export interface Screen {
  title: string;
  el: HTMLElement;
  /** Called when /api/me brings news */
  onMe?(): void;
  leave?(): void;
}
export type ScreenFactory = (ctx: Ctx, params: Record<string, string>) => Screen;

const SCREENS: Record<ScreenName, ScreenFactory> = {
  home: homeScreen,
  play: playScreen,
  lobby: (ctx, p) => playScreen(ctx, { ...p, focus: 'lobby' }),
  friend: friendScreen,
  leaderboards: leaderboardsScreen,
  profile: profileScreen,
  achievements: achievementsScreen,
  daily: dailyScreen,
};

const PREFS_KEY = 'snpc.hub.play';
const DEFAULT_PREFS: PlayPrefs = { mode: 'live', live: '5+5', corr: 'd3', rated: true, color: 'random' };

export function mountHub(root: HTMLElement, services: Services, hooks: HubHooks): Hub {
  ensureSprite();
  if (!root.id) root.id = 'hub';   // hub.css is written for #hub
  root.classList.add('hub');
  root.hidden = true;

  let prefs: PlayPrefs = { ...DEFAULT_PREFS };
  try { prefs = { ...prefs, ...JSON.parse(localStorage.getItem(PREFS_KEY) || '{}') }; } catch { /* defaults */ }

  const titleEl = h('h2', { class: 'hub-title', tabindex: '-1' });
  const backBtn = h('button', { type: 'button', class: 'btn icon-only hub-back', 'aria-label': 'Back' }, ic(I.back));
  const userBtn = h('button', { type: 'button', class: 'btn hub-user' });
  const banner = h('div', { class: 'card hub-banner', hidden: true, role: 'status' });
  const screenHost = h('main', { class: 'hub-main' });
  const toastEl = h('div', { class: 'toast hub-toast', role: 'status', 'aria-live': 'polite' });
  root.replaceChildren(h('div', { class: 'hub-wrap' },
    h('header', { class: 'hub-top' }, backBtn, titleEl, userBtn),
    banner, screenHost), toastEl);

  let visible = false;
  let current: { name: ScreenName; params: Record<string, string>; screen: Screen } | null = null;
  const history: { name: ScreenName; params: Record<string, string> }[] = [];
  let unsubscribeUser: (() => void) | null = null;
  let mePoll: ReturnType<typeof setInterval> | null = null;
  let bannerTick: ReturnType<typeof setInterval> | null = null;
  // The same game can be announced several ways at once (matched, the poll, an accepted challenge)
  const launched = new Map<string, number>();

  const ctx: Ctx = {
    services,
    hooks,
    me: null,
    meLoaded: false,
    userId: services.platform.context.userId || null,
    search: null as unknown as Search,
    show: (name, params) => go(name, params || {}, true),
    back,
    toast,
    refreshMe,
    launch(run) { hide(); run(); },
    startOnline(gameId) {
      const at = launched.get(gameId);
      if (at && services.now() - at < 10_000) return;
      launched.set(gameId, services.now());
      ctx.launch(() => hooks.startOnline(gameId));
    },
    get prefs() { return prefs; },
    savePrefs(p) {
      prefs = { ...prefs, ...p };
      try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch { /* fine */ }
    },
  };
  ctx.search = new Search(services, gameId => ctx.startOnline(gameId), () => ctx.me?.ratings.live.rating ?? 1200);
  ctx.search.on(() => { renderBanner(); syncSubscription(); });

  backBtn.addEventListener('click', back);
  userBtn.addEventListener('click', () => {
    if (ctx.userId) go('profile', {}, true); else services.platform.login();
  });
  root.addEventListener('keydown', e => {
    if (e.key === 'Escape' && current && current.name !== 'home') { e.preventDefault(); back(); }
  });

  // ----- Screens -----
  function go(name: ScreenName, params: Record<string, string>, push: boolean): void {
    if (!SCREENS[name]) name = 'home';
    if (push && current && !(current.name === name && JSON.stringify(current.params) === JSON.stringify(params))) {
      history.push({ name: current.name, params: current.params });
    }
    if (name === 'home') history.length = 0;
    current?.screen.leave?.();
    const screen = SCREENS[name](ctx, params);
    current = { name, params, screen };
    screen.el.classList.add('hub-screen');
    screen.el.dataset.screen = name;
    screenHost.replaceChildren(screen.el);
    titleEl.textContent = screen.title;
    root.dataset.screen = name;
    backBtn.hidden = name === 'home';
    renderUser();
    renderBanner();
    syncPolling();
    if (push && visible) titleEl.focus({ preventScroll: true });
    root.scrollTop = 0;
  }
  function back(): void {
    const prev = history.pop();
    go(prev ? prev.name : 'home', prev ? prev.params : {}, false);
  }

  function renderUser(): void {
    const me = ctx.me;
    userBtn.replaceChildren();
    if (!ctx.userId) {
      userBtn.append(ic(I.person), h('span', {}, 'Log in'));
      userBtn.setAttribute('aria-label', 'Log in to Reddit');
      return;
    }
    const name = me?.user?.name || services.platform.context.username || '';
    userBtn.append(ic(I.person), h('span', { class: 'hub-user-name' }, name ? `u/${name}` : 'Profile'));
    if (me) userBtn.append(h('span', { class: 'hub-user-rating' }, String(Math.round(me.ratings.live.rating)) + (me.ratings.live.provisional ? '?' : '')));
    userBtn.setAttribute('aria-label', `Your profile${name ? ', u/' + name : ''}`);
    userBtn.hidden = current?.name === 'profile' && !current.params.name;
  }

  // While searching, every screen but Play online shows a strip saying so
  function renderBanner(): void {
    const s = ctx.search;
    const show = s.active && current?.name !== 'play' && current?.name !== 'lobby';
    banner.hidden = !show;
    if (bannerTick) { clearInterval(bannerTick); bannerTick = null; }
    if (!show) return;
    const time = h('span', { class: 'hub-banner-time' });
    const tick = () => { time.textContent = fmtElapsed(s.elapsed()); };
    tick();
    bannerTick = setInterval(tick, 1000);
    banner.replaceChildren(
      h('span', { class: 'hub-pulse', 'aria-hidden': 'true' }),
      h('span', { class: 'hub-banner-text' }, `Looking for a ${s.tc} ${s.rated ? 'rated' : 'unrated'} game`),
      time,
      h('button', { type: 'button', class: 'btn hub-banner-btn', onclick: () => go('play', {}, true) }, 'View'),
      h('button', { type: 'button', class: 'btn hub-banner-btn', onclick: () => void s.cancel() }, 'Cancel'));
  }

  // ----- The player, from the server -----
  let meInFlight: Promise<void> | null = null;
  async function refreshMe(): Promise<void> {
    if (!ctx.userId) { ctx.meLoaded = true; current?.screen.onMe?.(); renderUser(); return; }
    if (meInFlight) return meInFlight;
    meInFlight = (async () => {
      try {
        const me = await services.api.me();
        ctx.me = me;
        if (me.user) ctx.userId = me.user.id;
        // A search this player started earlier (another tab, before a reload) goes on here
        const q = me.queue;
        if (q?.matchedGameId && ctx.search.active) ctx.search.matched(q.matchedGameId);
        else if (q?.queue && !ctx.search.active) ctx.search.resume(q.queue.tc, q.queue.rated, q.queue.joinedAt);
      } catch (e) {
        if (!ctx.me) toast(errorText(e));
      } finally {
        ctx.meLoaded = true;
        meInFlight = null;
      }
      renderUser();
      current?.screen.onMe?.();
      syncSubscription();
    })();
    return meInFlight;
  }

  // ----- Realtime and polling -----
  function onUserMessage(raw: unknown): void {
    const m = raw as UserMessage;
    if (!m || typeof m !== 'object') return;
    if (m.t === 'matched') {
      if (ctx.search.active) ctx.search.matched(m.gameId);
      else if (visible) ctx.startOnline(m.gameId);
    } else if (m.t === 'challenge') {
      toast(`${m.from} challenged you to a game`);
      void refreshMe();
    } else if (m.t === 'challenge-answer') {
      if (m.accepted && m.gameId) { if (visible || ctx.search.active) ctx.startOnline(m.gameId); }
      else { toast('Your challenge was declined'); void refreshMe(); }
    } else if (m.t === 'your-turn') {
      void refreshMe();
    } else if (m.t === 'achievement') {
      toast('New achievement unlocked');
    }
  }
  function syncSubscription(): void {
    const want = !!ctx.userId && (visible || ctx.search.active);
    if (want && !unsubscribeUser) {
      unsubscribeUser = services.subscribe(userChannel(ctx.userId!), onUserMessage, () => { if (visible) void refreshMe(); });
    } else if (!want && unsubscribeUser) {
      unsubscribeUser();
      unsubscribeUser = null;
    }
  }
  function syncPolling(): void {
    const want = visible && !!ctx.userId && current?.name === 'home';
    if (want && !mePoll) mePoll = setInterval(() => { if (document.visibilityState !== 'hidden') void refreshMe(); }, 20_000);
    else if (!want && mePoll) { clearInterval(mePoll); mePoll = null; }
  }

  // ----- Toasts -----
  let toastTimer: ReturnType<typeof setTimeout> | null = null;
  function toast(text: string): void {
    toastEl.textContent = text;
    toastEl.classList.add('show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), 3200);
  }

  // ----- Showing and hiding -----
  function show(name: ScreenName = 'home', params: Record<string, string> = {}): void {
    const wasVisible = visible;
    visible = true;
    root.hidden = false;
    document.documentElement.classList.add('hub-open');
    go(name, params, wasVisible);
    syncSubscription();
    syncPolling();
    if (!wasVisible) void refreshMe();
  }
  function hide(): void {
    if (!visible) return;
    visible = false;
    current?.screen.leave?.();
    root.hidden = true;
    document.documentElement.classList.remove('hub-open');
    syncSubscription();
    syncPolling();
    renderBanner();
  }

  function findOpponent(tc: TimeControl = prefs.live, rated = prefs.rated): void {
    ctx.savePrefs({ mode: 'live', live: tc, rated });
    show('play');
    if (ctx.userId) void ctx.search.start(tc, rated);
  }

  function handleIntent(intent: Intent | null): void {
    const day = intent?.day || todayUTC(services.now());
    switch (intent?.action) {
      case 'quick-match': findOpponent(); return;
      case 'daily-puzzle': hooks.openDailyPuzzle(day); return;
      case 'daily-challenge': hooks.openDailyChallenge(day); return;
      case 'friend': show('friend'); return;
      case 'computer': hooks.startComputer(); return;
      case 'resume': if (intent.gameId) { ctx.startOnline(intent.gameId); void refreshMe(); } else show('home'); return;
      case 'replay': if (intent.gameId) hooks.openReplay(intent.gameId); else show('home'); return;
      default: show('home');
    }
  }

  return {
    show,
    hide,
    get visible() { return visible; },
    handleIntent,
    refresh: refreshMe,
    findOpponent,
    gameOverActions: opts => gameOverActions({
      ...opts,
      services,
      onNewOpponent: opts.onNewOpponent || ((tc, rated) => findOpponent(tc, rated)),
    }),
    destroy() {
      hide();
      void ctx.search.cancel();
      if (bannerTick) clearInterval(bannerTick);
      root.replaceChildren();
    },
  };
}

export function fmtElapsed(ms: number): string {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export { readIntent } from './intent';
export type { Intent } from './intent';
export type { GameOverActions, GameOverOptions } from './gameover';
