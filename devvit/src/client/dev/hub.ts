// The hub on the mock server, in the browser, with the root chess.css and a layout's stylesheet.
//   dev/hub.html?layout=midnight&screen=play&state=offer,searching
// layout: classic | studio | wood | midnight | broadcast | focus (default studio)
// screen: home | play | lobby | friend | leaderboards | profile | achievements | daily | gameover
// state:  any of new, busy, offer, match, error, nolobby, solved (the mock's world), plus
//         loggedout, searching (starts a search), challenge (one arrives after 1.5 s),
//         intent:<action> (as if the splash had sent it)
// also:   motion=off, delay=<ms>
import './dev.css';
import { createMockServices } from '../mock/services';
import { mountHub, type HubHooks, type ScreenName } from '../hub/index';
import { readIntent, writeIntent, type IntentAction } from '../hub/intent';
import type { GameSnapshot } from '../hub/types';

const q = new URLSearchParams(location.search);
const layout = q.get('layout') || 'studio';
const states = (q.get('state') || '').split(',').filter(Boolean);
const root = document.documentElement;
root.dataset.layout = layout;
if (layout !== 'classic') {
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = `../../../../assets/layouts/${layout}.css`;
  document.head.appendChild(link);
}
const motionOff = q.get('motion') === 'off';
root.style.setProperty('--motion', motionOff ? '0' : '1');
root.dataset.motion = motionOff ? 'off' : 'normal';

const services = createMockServices({
  variants: states,
  loggedOut: states.includes('loggedout'),
  delay: q.has('delay') ? Number(q.get('delay')) : 200,
});

const gamePage = document.getElementById('devGame')!;
const gameText = document.getElementById('devGameText')!;
const endCard = document.getElementById('devEndCard')!;
function hook(name: string) {
  return (...args: unknown[]) => {
    gameText.textContent = `The hub is hidden. The game would now run ${name}(${args.map(a => JSON.stringify(a)).join(', ')}).`;
    gamePage.dataset.on = '1';
  };
}
const hooks: HubHooks = {
  startOnline: hook('startOnline'),
  startComputer: hook('startComputer'),
  startLocal: hook('startLocal'),
  openPuzzles: hook('openPuzzles'),
  openDailyPuzzle: hook('openDailyPuzzle'),
  openDailyChallenge: hook('openDailyChallenge'),
  openReplay: hook('openReplay'),
  openHowTo: hook('openHowTo'),
  openSettings: hook('openSettings'),
  openLayouts: hook('openLayouts'),
};

const hub = mountHub(document.getElementById('hub')!, services, hooks);
document.getElementById('devBack')!.addEventListener('click', () => { endCard.replaceChildren(); hub.show(); });
(window as unknown as { hub: typeof hub; services: typeof services }).hub = hub;
(window as unknown as { services: typeof services }).services = services;

const screen = q.get('screen') || '';
const intentState = states.find(s => s.startsWith('intent:'));
const fromSplash = readIntent();   // dev/splash.html's buttons come here
if (fromSplash && !screen && !intentState) {
  hub.handleIntent(fromSplash);
} else if (intentState) {
  writeIntent({ action: intentState.slice(7) as IntentAction });
  hub.handleIntent(readIntent());
} else if (screen === 'gameover') {
  // The end card of an online game, with the hub's buttons on it
  hub.hide();
  gamePage.dataset.on = '1';
  gameText.textContent = 'The end card of an online game (the game code places these buttons):';
  void services.api.me().then(me => {
    const g: GameSnapshot = { ...me.activeGames[0], status: 'over', result: '1-0', termination: 'checkmate' };
    const card = document.createElement('div');
    card.className = 'card';
    card.innerHTML = '<h3>You won by checkmate</h3><p class="card-message">Rated game: +9.</p>';
    const actions = hub.gameOverActions({ game: g, userId: 't2_me', onRematch: hook('onRematch') });
    card.append(actions.el);
    endCard.replaceChildren(card);
    if (states.includes('rematch')) setTimeout(() => actions.update(g, 'rematch-offer', g.white.id === 't2_me' ? 'b' : 'w'), 600);
  });
} else {
  hub.show((screen || 'home') as ScreenName, q.get('name') ? { name: q.get('name')! } : {});
}
if (states.includes('searching')) {
  hub.findOpponent('5+5', true);
  if (screen && screen !== 'play') hub.show(screen as ScreenName);
}
if (states.includes('challenge')) setTimeout(() => services.server.incomingChallenge(), 1500);
