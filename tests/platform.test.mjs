// The platform: what the game asks of the place it runs (js/platform/). The open web keeps
// things in localStorage; another host (the Reddit app) gives its own storage, links and
// sharing, and the game must then never touch the browser's storage itself. Also the default
// layout: a new player's follows the device, decided the same way by the head script (before
// the page draws) and by the game.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createGame, startPage, pressButton, cardButtons, clickSquare, FakeStorage, withGap } from './helpers/fake-page.mjs';
import { createMemoryPlatform, createMemoryStorage } from '../js/platform/memory.js';
import { definePlatform } from '../js/platform/platform.js';
import { webPlatform } from '../js/platform/web.js';
import { storage, useStorage } from '../js/Storage.js';
import { firstLayout, LAYOUTS } from '../js/Layouts.js';
import { encodeGame } from '../js/rules/record.js';

// A browser storage that records every use, to prove nobody used it
class TrapStorage extends FakeStorage {
  constructor() { super(); this.touched = []; }
  getItem(k) { this.touched.push(`get ${k}`); return super.getItem(k); }
  setItem(k, v) { this.touched.push(`set ${k}`); super.setItem(k, v); }
  removeItem(k) { this.touched.push(`remove ${k}`); super.removeItem(k); }
  get length() { this.touched.push('length'); return super.length; }
  key(i) { this.touched.push('key'); return super.key(i); }
}

const memoryPlatform = (initial = { coachSeen: '1' }, extra = {}) => createMemoryPlatform({ storage: createMemoryStorage(initial), ...extra });

test('a host\'s own storage: the game never touches localStorage, and keeps everything in the host\'s', () => {
  const trap = new TrapStorage();
  const platform = memoryPlatform();
  const game = createGame({ storage: trap, platform });
  withGap('e3', () => game.start());
  pressButton(game, 'Start');
  clickSquare(game, 'd2'); clickSquare(game, 'd4');
  game.applySetting('sound', false);
  game.toggleMoves(true);
  // A finished game goes to Past games
  game.resign();
  pressButton(game, 'Resign');
  assert.ok(game.over);
  assert.deepEqual(trap.touched, [], 'localStorage was used');
  const kept = platform.storage.keys();
  for (const key of ['game', 'settings', 'movesOpen', 'archive']) assert.ok(kept.includes(key), `"${key}" kept by the host: ${kept}`);
  assert.equal(JSON.parse(platform.storage.get('settings')).sound, false);
  assert.equal(game.archive.list().length, 1);
});

test('the next visit on the same host storage offers the saved game back', () => {
  const platform = memoryPlatform();
  const first = createGame({ storage: new TrapStorage(), platform });
  withGap('e3', () => first.start());
  pressButton(first, 'Start');
  clickSquare(first, 'd2'); clickSquare(first, 'd4');
  const again = createGame({ storage: new TrapStorage(), platform });
  again.start();
  assert.equal(again.dialogManager.card.kind, 'resume');
  pressButton(again, 'Resume');
  assert.equal(again.match.actions.length, 1);
});

test('Storage.js is a front: useStorage() points it at a host\'s storage', () => {
  const mem = createMemoryStorage({ a: '1' });
  try {
    useStorage(mem);
    assert.equal(storage.get('a'), '1');
    storage.set('b', 2);
    assert.equal(mem.get('b'), '2');
    storage.remove('a');
    assert.deepEqual(storage.keys(), ['b']);
  } finally {
    useStorage(null);
  }
  assert.equal(storage.get('b'), null, 'back on the web storage');
});

test('definePlatform requires storage and fills in safe defaults', () => {
  assert.throws(() => definePlatform({}), /storage/);
  const p = definePlatform({ storage: createMemoryStorage(), assetBase: 'https://cdn.example/game/' });
  assert.equal(p.asset('assets/puzzles.json'), 'https://cdn.example/game/assets/puzzles.json');
  assert.equal(p.links.gameLink, null);
  assert.equal(p.startLink(), null);
  assert.equal(p.share, null);
  assert.equal(p.online, null);
  assert.equal(definePlatform(p), p, 'defining twice changes nothing');
  assert.ok(webPlatform.asset('assets/puzzles.json').endsWith('/assets/puzzles.json'));
  assert.equal(webPlatform.links.issues, 'https://github.com/tommymalcolmpickles/Sliding-Number-Puzzle-Chess/issues/new');
});

test('links come from the host: the game link, the bug report, and Share where it can share', async () => {
  const platform = memoryPlatform();
  const game = startPage({ storage: new TrapStorage(), platform });
  clickSquare(game, 'd2'); clickSquare(game, 'd4');
  assert.ok(game.gameLink().startsWith('https://example.test/#g='));
  await game.copyGameLink();
  assert.equal(platform.copied.at(-1), game.gameLink());
  assert.ok(game.bugReportURL().startsWith('https://example.test/issues/new?'));
  game.reportBug();
  assert.equal(platform.opened.length, 1);
  game.showMenu();
  assert.ok(cardButtons(game).includes('Copy game link'));
  game.dialogManager.closeCard();

  // A host with nowhere to report bugs, no links, but its own sharing
  const shared = [];
  const reddit = memoryPlatform({ coachSeen: '1' }, { links: { page: '', gameLink: null, issues: null }, share: async what => { shared.push(what); return true; } });
  const other = startPage({ storage: new TrapStorage(), platform: reddit });
  clickSquare(other, 'd2'); clickSquare(other, 'd4');
  assert.equal(other.bugReportURL(), null);
  other.showMenu();
  assert.ok(cardButtons(other).includes('Share'));
  assert.ok(!cardButtons(other).includes('Copy game link'));
  pressButton(other, 'Share');
  await new Promise(r => setTimeout(r, 0));
  assert.equal(shared.length, 1);
  assert.equal(shared[0].kind, 'game');
  assert.equal(shared[0].link, null);
  assert.ok(shared[0].record.includes('d4'));
});

test('the page\'s start link comes from the host: a shared game opens in the replay view', () => {
  const game = createGame({ storage: new TrapStorage(), platform: memoryPlatform() });
  const code = (() => { const g = startPage(); clickSquare(g, 'd2'); clickSquare(g, 'd4'); return encodeGame(g.match); })();
  const host = memoryPlatform({ coachSeen: '1' }, { startLink: () => ({ game: code }) });
  const replay = createGame({ storage: new TrapStorage(), platform: host });
  replay.start();
  assert.ok(replay.replay);
  assert.equal(replay.replay.match.actions.length, 1);
  game.start();
  assert.equal(game.dialogManager.card.kind, 'new-game');
});

test('a host that plays online adds "Play online" to the New game card and the Menu', () => {
  const started = [];
  const host = memoryPlatform({ coachSeen: '1' }, { online: { start: g => started.push(g) } });
  const game = createGame({ storage: new TrapStorage(), platform: host });
  withGap('e3', () => game.start());
  assert.equal(game.dialogManager.card.title, 'New game');
  assert.ok(cardButtons(game).includes('Play online'));
  pressButton(game, 'Play online');
  assert.equal(started[0], game);
  game.showNewGameCard();
  pressButton(game, 'Start');
  game.showMenu();
  assert.ok(cardButtons(game).includes('Play online'));
  // The web has no online play: the card is as it always was
  const web = createGame();
  withGap('e3', () => web.start());
  assert.equal(web.dialogManager.card.title, 'Two players, one device');
  assert.ok(!cardButtons(web).includes('Play online'));
});

test('the host can change the Menu', () => {
  const game = startPage();
  const undo = game.customizeMenu((items, context) => {
    assert.equal(context.kind, 'local');
    assert.equal(context.playing, true);
    return [...items.filter(i => i.id !== 'past-games'), { id: 'leaderboards', label: 'Leaderboards', onClick: () => {} }];
  });
  game.showMenu();
  assert.ok(cardButtons(game).includes('Leaderboards'));
  assert.ok(!cardButtons(game).includes('Past games'));
  undo();
  game.showMenu();
  assert.ok(cardButtons(game).includes('Past games'));
});

// ---------- The default layout ----------

// Runs js/platform/web-head.js against a page with this storage and colour preference, and
// says which layout it put in place ('classic' if none)
function headLayout(store, scheme) {
  const attrs = {};
  const root = {
    setAttribute: (k, v) => { attrs[k] = v; },
    removeAttribute: k => { delete attrs[k]; },
    style: { removeProperty() {} },
  };
  const links = [];
  const context = {
    window: { localStorage: store, matchMedia: q => ({ matches: !!scheme && q === `(prefers-color-scheme: ${scheme})` }) },
    document: {
      documentElement: root,
      currentScript: { src: 'https://example.test/game/js/platform/web-head.js' },
      createElement: () => ({ setAttribute(k, v) { this[k] = v; } }),
      head: { appendChild: l => links.push(l) },
    },
    setTimeout: () => 0,
    URL,
  };
  vm.runInNewContext(readFileSync(new URL('../js/platform/web-head.js', import.meta.url), 'utf8'), context);
  if (attrs['data-layout']) {
    assert.equal(links.length, 1);
    assert.equal(links[0].href, `https://example.test/game/assets/layouts/${attrs['data-layout']}.css`);
    assert.ok('data-layout-loading' in attrs, 'the page waits for the sheet');
  }
  return attrs['data-layout'] || 'classic';
}

const storeWith = entries => { const s = new FakeStorage(); for (const [k, v] of Object.entries(entries)) s.setItem(k, v); return s; };

test('a new player\'s layout follows the device (light: Studio, dark: Midnight glass), and is kept', () => {
  assert.equal(firstLayout('light'), 'studio');
  assert.equal(firstLayout('dark'), 'midnight');
  assert.equal(firstLayout(null), 'classic');
  for (const [scheme, want] of [['light', 'studio'], ['dark', 'midnight'], [null, 'classic']]) {
    const store = new FakeStorage();
    const game = createGame({ storage: store, scheme });
    assert.equal(game.settings.get('layout'), want, `scheme ${scheme}`);
    // Resolved once and saved: the next visit keeps it whatever the device says then
    assert.equal(JSON.parse(store.getItem('snpc.settings')).layout, want);
    const later = createGame({ storage: store, scheme: scheme === 'dark' ? 'light' : 'dark' });
    assert.equal(later.settings.get('layout'), want);
  }
});

test('anyone who has been here before and never chose a layout stays on Classic', () => {
  for (const scheme of ['light', 'dark']) {
    const store = storeWith({ 'snpc.coachSeen': '1' });
    const game = createGame({ storage: store, scheme });
    assert.equal(game.settings.get('layout'), 'classic');
    assert.equal(store.getItem('snpc.settings'), null, 'nothing new saved');
  }
  const chosen = createGame({ storage: storeWith({ 'snpc.settings': JSON.stringify({ layout: 'wood' }) }), scheme: 'light' });
  assert.equal(chosen.settings.get('layout'), 'wood');
});

test('the first-run coach\'s last card shows the device\'s layout chosen', () => {
  const game = createGame({ coachSeen: false, scheme: 'dark' });
  withGap('e3', () => game.start());
  pressButton(game, 'Start');
  for (let i = 0; i < 3; i++) pressButton(game, 'Next');
  assert.equal(game.dialogManager.card.kind, 'coach-layout');
  const list = game.elements.cardBody.children.find(c => c.className === 'layout-list');
  const current = list.children.filter(b => b.className.split(' ').includes('current')).map(b => b.getAttribute('data-layout'));
  assert.deepEqual(current, ['midnight']);
});

test('the head script and the game choose the same layout, and wait on the layout\'s own page colour', () => {
  const cases = [
    [{}, 'dark'], [{}, 'light'], [{}, null],
    [{ 'snpc.coachSeen': '1' }, 'dark'],
    [{ 'snpc.archive': '[]' }, 'light'],
    [{ 'snpc.settings': JSON.stringify({ layout: 'broadcast' }) }, 'light'],
    [{ 'snpc.settings': JSON.stringify({ sound: false }) }, 'dark'],
    [{ 'snpc.settings': '{damaged' }, 'dark'],
    [{ 'other.app': 'x' }, 'dark'],
  ];
  for (const [entries, scheme] of cases) {
    const head = headLayout(storeWith(entries), scheme);
    const game = createGame({ storage: storeWith(entries), scheme });
    assert.equal(head, game.settings.get('layout'), `${JSON.stringify(entries)} with ${scheme}`);
  }
  // The colour the page shows while the sheet loads is each layout's themeColor
  const source = readFileSync(new URL('../js/platform/web-head.js', import.meta.url), 'utf8');
  const page = Function(`return (${/var PAGE = (\{[^}]*\})/.exec(source)[1]})`)();
  for (const l of LAYOUTS) if (l.id !== 'classic') assert.equal(page[l.id], l.themeColor, l.id);
});
