// The expanded view: the browser game (its page is the root index.html, made into game.html
// by tools/build-game-html.mjs), the hub's screens above it, and both joined to the server.
//
//   1. /api/me is asked at once; the player's settings and progress from it fill the game's
//      storage (game/storage.ts) before the game starts, if it answers within a moment
//   2. the game boots with the Reddit platform (js/platform/README.md), opening nothing itself
//   3. the hub mounts, and acts on what the splash asked for (an intent) or shows Home
//
// The hub hides itself before it starts something in the game (HubHooks); Home in the
// game's Menu, or leaving an online game, shows it again.
import { bootGame as bootGameJs, whenReady } from '../../../../js/boot.js';
import { definePlatform } from '../../../../js/platform/platform.js';
import { createServices, errorText, type Api, type Services } from '../api';
import { mountHub, readIntent, type Hub, type HubHooks } from '../hub';
import type { Me } from '../hub/types';
import type { GameSnapshot } from '../../shared/game';
import { createSyncedStorage } from './storage';
import { DevvitSession } from './session';
import { createDaily, type DailyGame } from './daily';

// The game is plain JavaScript, whose options TypeScript can't see
const bootGame = bootGameJs as unknown as (options: { platform: unknown; start: boolean }) => unknown;

/** How long the game waits for the player's saved settings before it starts without them */
const ME_WAIT_MS = 2500;

// What main.ts uses of the browser game (js/Game.js); the game is plain JavaScript
interface GameApi extends DailyGame {
  platform: { storage: unknown };
  settings: { values: Record<string, unknown> };
  remote: { snap: GameSnapshot | null; side: 'w' | 'b' | null } | null;
  replay: unknown;
  gapSelected: boolean;
  newGameGap: string;
  playing: boolean;
  elements: Record<string, HTMLElement | null>;
  endCardExtras: (() => HTMLElement[]) | null;
  dialogManager: DailyGame['dialogManager'] & {
    showCard(card: { kind: string; title: string; message?: string; body?: HTMLElement | null; buttons: { label: string; primary?: boolean; keepOpen?: boolean; onClick?: () => void }[]; onDismiss?: (() => void) | null }): void;
    showHowToPlayDialog(): void;
    readonly cardOpen: boolean;
    cardDlg: HTMLElement;
  };
  applySetting(key: string, value: unknown): void;
  askNewGame(): void;
  start(): void;
  savedGame(): unknown;
  showBotCard(gap: string): void;
  showSettings(): void;
  showLayouts(): void;
  startOnline(session: DevvitSession): unknown;
  leaveOnline(): void;
  openReplay(code: string): boolean;
  copyText(text: string, what: string): Promise<void>;
  customizeMenu(fn: (items: MenuItem[], context: Record<string, unknown>) => MenuItem[]): () => void;
}
interface MenuItem { id: string; label: string; onClick: () => void; primary?: boolean; keepOpen?: boolean }

whenReady(() => { void main(); });

async function main(): Promise<void> {
  const base = createServices();
  const userId = base.platform.context.userId ?? null;

  // The first /api/me serves both the game's storage and the hub's first look
  const firstMe: Promise<Me | null> = userId ? base.api.me().catch(() => null) : Promise.resolve(null);
  let firstUsed = false;
  const api: Api = {
    ...base.api,
    me: () => {
      if (firstUsed) return base.api.me();
      firstUsed = true;
      return firstMe.then(me => me ?? base.api.me());
    },
  };
  const services: Services = { ...base, api };

  const storage = createSyncedStorage(userId ? api : null);
  const me = await Promise.race([firstMe, wait(ME_WAIT_MS).then(() => undefined)]);
  if (me) storage.adopt(me.settings, me.progress);

  let hub: Hub | null = null;
  let game: GameApi | null = null;

  const platform = definePlatform({
    id: 'reddit',
    storage,
    // The game's files (assets/, the layouts, the computer's book) are served from the root
    assetBase: new URL('/', location.href).href,
    links: { page: '', gameLink: null, issues: null, footer: [] },
    interceptLinks: true,
    openExternal: (url: string) => base.platform.navigate(url),
    online: { start: () => hub?.show('play') },
    share: (what: { kind: string; id?: string | null; record?: string }) => share(what),
  });

  game = bootGame({ platform, start: false }) as unknown as GameApi | null;
  if (!game) return;
  const g = game;
  // The checks that drive the built page from outside (tools/check-client.mjs) reach the game
  // here; only on this machine, never inside Reddit
  if (/^(127\.0\.0\.1|localhost)$/.test(location.hostname)) (window as unknown as { game: unknown }).game = g;

  // Settings that arrived after the game started: apply them now
  if (me === undefined) {
    void firstMe.then(late => {
      if (!late) return;
      const changed = storage.adopt(late.settings, late.progress);
      for (const [key, value] of Object.entries(changed)) g.applySetting(key, value);
    });
  }

  const daily = createDaily({
    api,
    game: g,
    signedIn: !!userId,
    showDaily: () => hub?.show('daily'),
    login: () => base.platform.login(),
  });

  // ---------- Online games ----------

  let session: DevvitSession | null = null;
  let opening = 0;

  async function openOnline(gameId: string): Promise<void> {
    const ticket = ++opening;
    try {
      const next = await DevvitSession.open(api, services.subscribe, gameId, userId);
      if (ticket !== opening) { next.close(); return; }
      session?.close();
      session = next;
      g.startOnline(next);
    } catch (error) {
      if (ticket !== opening) return;
      hub?.show('home');
      base.platform.toast(errorText(error));
    }
  }

  function leaveOnline(): void {
    session?.close();
    session = null;
    g.leaveOnline();
    hub?.show('home');
    void hub?.refresh();
  }

  g.on('left', () => { session?.close(); session = null; });
  g.on('rematch', data => { void openOnline((data as { id: string }).id); });
  g.on('over', () => { void hub?.refresh(); });
  g.on('new-game-request', () => {
    const remote = g.remote;
    if (!remote || !remote.side || !g.playing) { leaveOnline(); return; }
    g.dialogManager.showCard({
      kind: 'confirm-leave',
      title: 'Leave this game?',
      message: remote.snap?.mode === 'corr'
        ? 'It waits for you: open it again from Home.'
        : 'It goes on without you, and your clock keeps running. Open it again from Home.',
      buttons: [
        { label: 'Leave', primary: true, onClick: leaveOnline },
        { label: 'Cancel' },
      ],
      onDismiss: () => {},
    });
  });

  // ---------- The end card ----------

  g.endCardExtras = () => {
    if (g.hosted) return daily.endCardExtras();
    const remote = g.remote;
    if (!remote || !remote.snap || remote.snap.status !== 'over' || !remote.side) return [];
    const snap = remote.snap;
    const row = document.createElement('div');
    row.className = 'end-online';
    const button = (label: string, onClick: () => void) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'btn';
      b.textContent = label;
      b.addEventListener('click', onClick);
      return b;
    };
    row.append(
      button('New opponent', () => { leaveOnlineQuietly(); hub?.findOpponent(snap.mode === 'live' ? snap.tc : undefined, snap.rated); }),
      button('Home', () => { leaveOnlineQuietly(); hub?.show('home'); }),
    );
    return [row];
  };

  // Leaves a finished game (or one watched) without asking; leaveOnline closes the end card
  function leaveOnlineQuietly(): void {
    session?.close();
    session = null;
    g.leaveOnline();
  }

  // ---------- Sharing ----------

  // A finished online game: a new post, or a comment on this post. Anything else: copied.
  async function share(what: { kind: string; id?: string | null; record?: string }): Promise<boolean> {
    if (what.kind === 'daily-puzzle') {
      if (!userId) { base.platform.login(); return true; }
      if (!daily.day) return false;
      try {
        await api.shareComment({ daily: 'puzzle', day: daily.day, ...(base.platform.context.postId ? { postId: base.platform.context.postId } : {}) });
        g.dialogManager.toast('Your result is posted as a comment.', 3000);
      } catch (error) { g.dialogManager.toast(errorText(error), 3500); }
      return true;
    }
    if (what.kind !== 'game' || !what.id) return false;
    const gameId = what.id;
    if (!userId) { base.platform.login(); return true; }
    const post = async () => {
      try {
        const r = await api.sharePost(gameId);
        g.dialogManager.toast(r.already ? 'You shared this game already.' : 'Posted.', 3000);
        base.platform.navigate(r.url);
      } catch (error) { g.dialogManager.toast(errorText(error), 3500); }
    };
    const comment = async () => {
      try {
        await api.shareComment({ gameId, ...(base.platform.context.postId ? { postId: base.platform.context.postId } : {}) });
        g.dialogManager.toast('Comment posted.', 3000);
      } catch (error) { g.dialogManager.toast(errorText(error), 3500); }
    };
    g.dialogManager.showCard({
      kind: 'share',
      title: 'Share this game',
      message: 'As a new post in the community, or as a comment here. Either shows the whole game.',
      buttons: [
        { label: 'New post', primary: true, onClick: () => void post() },
        { label: 'Comment here', onClick: () => void comment() },
        ...(what.record ? [{ label: 'Copy as text', onClick: () => void g.copyText(what.record!, 'Game record') }] : []),
        { label: 'Cancel' },
      ],
      onDismiss: () => {},
    });
    return true;
  }

  // ---------- The Menu ----------

  // Home first: back to the hub. In an online game being played, the game asks first (the
  // 'new-game-request' above).
  g.customizeMenu((items, context) => {
    const home: MenuItem = {
      id: 'home',
      label: 'Home',
      onClick: () => {
        if (context.online && !context.spectator && context.playing) { g.askNewGame(); return; }
        if (context.online) leaveOnlineQuietly();
        hub?.show('home');
      },
    };
    return [home, ...items];
  });

  // ---------- The hub ----------

  // Shows a game card or dialog over the page, and the hub again once it is closed
  function overGame(open: () => void, dialog?: HTMLElement | null): void {
    open();
    if (dialog) {
      dialog.addEventListener('close', () => hub?.show(), { once: true });
      return;
    }
    const card = g.dialogManager.cardDlg;
    const watch = new MutationObserver(() => {
      if (g.dialogManager.cardOpen) return;
      watch.disconnect();
      if (!g.gapSelected && !g.remote && !g.replay && !g.hosted && !g.puzzles.current) hub?.show();
    });
    watch.observe(card, { attributes: true, attributeFilter: ['style'] });
  }

  const hooks: HubHooks = {
    startOnline: gameId => { void openOnline(gameId); },
    startComputer: () => { g.showNewGameCard(); g.showBotCard(g.newGameGap); },
    startLocal: () => { if (g.savedGame()) g.start(); else g.showNewGameCard(); },
    openPuzzles: () => { g.showNewGameCard(); void (g.puzzles as unknown as { showHome(): Promise<void> }).showHome(); },
    openDailyPuzzle: () => { void daily.puzzle(); },
    openDailyChallenge: () => { void daily.challenge(); },
    openReplay: idOrCode => { void openReplay(idOrCode); },
    openHowTo: () => overGame(() => g.dialogManager.showHowToPlayDialog(), g.elements.howToPlayDlg),
    openSettings: () => overGame(() => g.showSettings()),
    openLayouts: () => overGame(() => g.showLayouts()),
  };

  async function openReplay(idOrCode: string): Promise<void> {
    let code = idOrCode;
    if (/^[A-Za-z0-9_-]{4,40}$/.test(idOrCode)) {
      try { code = (await api.game(idOrCode)).game.code; } catch { /* not a game id: try it as a game code */ }
    }
    if (!g.openReplay(code)) hub?.show('home');
  }

  const root = document.getElementById('hub');
  if (!root) return;
  hub = mountHub(root, services, hooks);
  hub.handleIntent(readIntent());
}

function wait(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}
