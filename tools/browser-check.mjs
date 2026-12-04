// Opens the locally served game in headless Chrome, plays a few turns by real clicks and
// reports any page errors. It complements the Node tests: this is the real browser.
//
//   node tools/serve.mjs                       (in another terminal)
//   node tools/browser-check.mjs <path to chrome.exe> [screenshot.png]
//
// It uses Chrome's remote-debugging protocol directly, so it needs no dependencies.
//
// The page is served with a strict Content-Security-Policy, as hosts such as the Reddit app
// do (no inline scripts or styles), and any violation is an error. SCHEME=dark checks a
// device that prefers dark (default light): a new player's layout follows it.
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const [chrome, shot] = process.argv.slice(2);
if (!chrome) { console.error('usage: node tools/browser-check.mjs <chrome path> [screenshot.png]'); process.exit(2); }
const url = process.env.GAME_URL || 'http://localhost:8080/';
const port = Number(process.env.CDP_PORT) || 9338; // CDP_PORT: to run several at once
const scheme = process.env.SCHEME === 'dark' ? 'dark' : 'light';
const CSP = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; media-src 'self' blob: data:; worker-src 'self'";
const profile = mkdtempSync(path.join(tmpdir(), 'snpc-check-'));
const proc = spawn(chrome, ['--headless=new', '--disable-gpu', '--window-size=1280,1000',
  `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
const sleep = ms => new Promise(r => setTimeout(r, ms));

let target;
for (let i = 0; i < 50 && !target; i++) {
  await sleep(300);
  try { const l = await (await fetch(`http://127.0.0.1:${port}/json`)).json(); target = l.find(t => t.type === 'page'); } catch {}
}
if (!target) { console.error('could not reach Chrome'); proc.kill(); process.exit(1); }
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise(r => ws.addEventListener('open', r));
let id = 0; const pend = new Map(); const errors = [], requested = [];
ws.addEventListener('message', e => {
  const m = JSON.parse(e.data);
  if (pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); }
  if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
  if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map(a => a.value ?? a.description).join(' '));
  if (m.method === 'Network.requestWillBeSent') requested.push(m.params.request.url);
  // A Web Worker reports its own requests: listen to each one as it starts
  if (m.method === 'Target.attachedToTarget') {
    ws.send(JSON.stringify({ id: ++id, sessionId: m.params.sessionId, method: 'Network.enable', params: {} }));
    ws.send(JSON.stringify({ id: ++id, sessionId: m.params.sessionId, method: 'Runtime.runIfWaitingForDebugger', params: {} }));
  }
  if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') errors.push(m.params.entry.text + ' ' + (m.params.entry.url || ''));
  // The page itself: served with the strict policy
  if (m.method === 'Fetch.requestPaused') withPolicy(m.params);
});
async function withPolicy({ requestId, responseStatusCode = 200, responseHeaders = [] }) {
  if (responseStatusCode >= 300) { await send('Fetch.continueRequest', { requestId }); return; } // a redirect or "not modified"
  const r = await send('Fetch.getResponseBody', { requestId });
  const body = r.result.base64Encoded ? r.result.body : Buffer.from(r.result.body).toString('base64');
  const headers = [...responseHeaders.filter(h => h.name.toLowerCase() !== 'content-security-policy'), { name: 'Content-Security-Policy', value: CSP }];
  await send('Fetch.fulfillRequest', { requestId, responseCode: responseStatusCode, responseHeaders: headers, body });
}
const send = (method, params = {}) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const evaluate = async expression => (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result?.result?.value;

await send('Runtime.enable'); await send('Log.enable'); await send('Page.enable'); await send('Network.enable');
await send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
await send('Fetch.enable', { patterns: [{ resourceType: 'Document', requestStage: 'Response' }] });
await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
// Every frame until the page has settled: is a layout showing before its stylesheet has
// loaded (the Classic look flashing)? And any policy violation, as it happens.
await send('Page.addScriptToEvaluateOnNewDocument', { source: `
  window.__frames = []; window.__csp = [];
  document.addEventListener('securitypolicyviolation', e => __csp.push(e.violatedDirective + ' ' + (e.blockedURI || '') + ' ' + (e.sample || '')));
  (function watch() {
    requestAnimationFrame(() => {
      const root = document.documentElement, link = document.querySelector('link[data-layout-sheet]');
      __frames.push({ layout: root.getAttribute('data-layout') || 'classic', hidden: root.hasAttribute('data-layout-loading'), sheet: !!(link && link.sheet), body: !!document.body });
      if (__frames.length < 90) watch();
    });
  })();` });
await send('Page.navigate', { url });
await sleep(1500);

// Helpers that run inside the page: click a button by id, or a board square by name.
// A reload or navigation clears them, so they are added again after each one.
const HELPERS = `
  window.__click = id => document.getElementById(id).click();
  window.__sq = name => {
    const svg = document.getElementById('board'), r = svg.getBoundingClientRect();
    const c = 'abcdefgh'.indexOf(name[0]), row = 8 - Number(name[1]);
    svg.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: r.left + (c + 0.5) * r.width / 8, clientY: r.top + (row + 0.5) * r.height / 8 }));
  };
  window.__text = id => document.getElementById(id).textContent.trim();
  window.__shown = id => getComputedStyle(document.getElementById(id)).display !== 'none';
  // The card dialog: its title, and pressing the button whose label starts with a text
  window.__card = () => (__shown('cardDlg') ? __text('cardTitle') : null);
  window.__press = label => [...document.querySelectorAll('#cardButtons button')].find(b => b.textContent.startsWith(label)).click();
  true`;
await evaluate(HELPERS);

const report = {};
// A new player: the layout follows the device, from the very first frame drawn
report.firstVisit = await evaluate(`(() => {
  const shown = __frames.filter(f => f.body && !f.hidden);
  return {
    scheme: '${scheme}',
    layout: document.documentElement.getAttribute('data-layout'),
    saved: game.settings.get('layout'),
    framesHidden: __frames.filter(f => f.hidden).length,
    firstShown: shown.length ? shown[0].layout + (shown[0].sheet ? ' with its sheet' : ' WITHOUT its sheet') : 'none',
    flashes: shown.filter(f => f.layout !== 'classic' && !f.sheet).length,
    stillHidden: document.documentElement.hasAttribute('data-layout-loading'),
  };
})()`);
report.startCard = await evaluate(`__card()`);
// Every sound file must load and decode in this browser
report.soundsDecoded = await evaluate(`(async () => {
  const names = ['move-1','move-2','capture-1','capture-2','capture-3','check','slide','land','refuse','prompt','end','click','reveal'];
  const ctx = new OfflineAudioContext(1, 44100, 44100);
  let ok = 0;
  for (const n of names) {
    try { const r = await fetch('assets/sounds/' + n + '.wav'); if (r.ok) { await ctx.decodeAudioData(await r.arrayBuffer()); ok++; } } catch (e) {}
  }
  return ok + ' of ' + names.length;
})()`);
report.gapLine = await evaluate(`document.querySelector('.gap-line').textContent`);
// The pieces are drawn from the symbols in the page: all 32, each with a real size
report.pieces = await evaluate(`document.querySelectorAll('#board use.piece').length`);
report.pieceDrawn = await evaluate(`document.querySelector('#board use.piece').getBoundingClientRect().width > 10`);
await evaluate(`__press('Start')`); await sleep(1600);          // the gap reveal
// A fresh browser profile: the first-run coach shows four cards (the last offers the layouts)
report.coach = [];
for (const label of ['Next', 'Next', 'Next', 'Play']) { report.coach.push(await evaluate(`__card()`)); await evaluate(`__press('${label}')`); await sleep(150); }
const gapOnWhiteSide = /e3/.test(report.gapLine);
// The gap is e3-f4 or e5-f6. Play a knight move for each side (legal with either gap),
// then White slides the empty block on the far side of the gap into it, and Black tries
// to slide it straight back (ko).
await evaluate(`__sq('b1'); __sq('c3')`); await sleep(300);
await evaluate(`__sq('b8'); __sq('c6')`); await sleep(300);
report.afterMoves = await evaluate(`__text('movesText')`);
const gapSq = gapOnWhiteSide ? 'e3' : 'e5', otherSq = gapOnWhiteSide ? 'e5' : 'e3';
await evaluate(`__click('modeSlide')`); await sleep(200);       // slide mode, by the switch
report.slideBanner = await evaluate(`__text('status')`);
report.slideMarkers = await evaluate(`document.querySelectorAll('#board .slide-marker').length`);
await evaluate(`__sq('${otherSq}')`); await sleep(1200);       // push the empty block; wait for the animation
report.afterSlide = await evaluate(`__text('movesText')`);
await evaluate(`__sq('${otherSq}')`); await sleep(200);        // Black: slide mode (the gap is now here)
if (shot) {
  // The six slide markers, including the ko markers
  const png = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(shot, Buffer.from(png.result.data, 'base64'));
}
report.traceBlocks = await evaluate(`document.querySelectorAll('#board .trace-block').length`);
await evaluate(`__sq('${gapSq}')`); await sleep(300);          // try to push it back
report.koMessage = await evaluate(`__text('toast')`);
report.stillBlackToMove = await evaluate(`game.toMove === 'b'`);
// A typed move
await evaluate(`document.getElementById('typeInput').value = 'a6'; document.getElementById('typeForm').requestSubmit()`); await sleep(300);
report.afterTyped = await evaluate(`__text('movesText')`);

// A setting, to be found again after the reload
await evaluate(`game.applySetting('seams', true); true`);

// Reload: the game was saved, and is offered back
await send('Page.reload', {}); await sleep(1500); await evaluate(HELPERS);
report.onReload = await evaluate(`__card()`);
await evaluate(`__press('Resume')`); await sleep(300);
report.resumed = (await evaluate(`__text('movesText')`)) === report.afterTyped;
report.settingKept = await evaluate(`game.settings.get('seams') === true && document.querySelectorAll('#board .seam').length === 6`);
// Tap the first action in the move list: the board looks back; Back to game returns
await evaluate(`document.querySelector('#movesTableBody td.action').click()`); await sleep(200);
report.lookingBack = await evaluate(`__text('replayStatus') + ' / ' + __text('replayExit')`);
await evaluate(`__click('replayExit')`); await sleep(200);

// Every layout from the menu: its stylesheet, fonts, board colours and sounds; then back to Classic
await evaluate(`__click('menuBtn')`); await sleep(150);
await evaluate(`__press('Layout')`); await sleep(200);
report.layoutChoices = await evaluate(`[...document.querySelectorAll('.layout-choice')].map(b => b.getAttribute('data-layout'))`);
const movesBefore = await evaluate(`__text('movesText')`);
report.layouts = {};
for (const id of report.layoutChoices.filter(id => id !== 'classic')) {
  await evaluate(`document.querySelector('.layout-choice[data-layout="${id}"]').click()`); await sleep(1200);
  report.layouts[id] = await evaluate(`(async () => {
    await document.fonts.ready;
    return {
      layout: document.documentElement.getAttribute('data-layout'),
      sheetLoaded: !!document.querySelector('link[data-layout-sheet="${id}"]')?.sheet,
      otherSheets: document.querySelectorAll('link[data-layout-sheet]:not([data-layout-sheet="${id}"])').length,
      background: getComputedStyle(document.body).backgroundColor,
      font: getComputedStyle(document.body).fontFamily.split(',')[0],
      fontsLoaded: [...document.fonts].filter(f => f.status === 'loaded').map(f => f.family).join(', '),
      lightSquare: document.querySelector('#board .board-square').getAttribute('fill'),
      sounds: game.audioManager.set + ': ' + Object.keys(game.audioManager.buffers || {}).length,
      saved: game.settings.get('layout'),
      gameKept: __text('movesText') === ${JSON.stringify(movesBefore)},
    };
  })()`);
}
await evaluate(`__press('Done')`); await sleep(300);
await evaluate(`game.chooseLayout('classic'); true`); await sleep(1200);
report.backToClassic = await evaluate(`document.documentElement.getAttribute('data-layout') + ' / no sheet: ' + !document.querySelector('link[data-layout-sheet]') + ' / ' + document.querySelector('#board .board-square').getAttribute('fill')`);

// Resign from the menu: the end card
await evaluate(`__click('menuBtn')`); await sleep(150);
report.menu = await evaluate(`[...document.querySelectorAll('#cardButtons button')].map(b => b.textContent)`);
await evaluate(`__press('Resign')`); await sleep(150);
await evaluate(`__press('Resign')`); await sleep(700);
report.endCard = await evaluate(`__card()`);

// The game's link opens the replay view
const link = await evaluate(`game.gameLink()`);
await send('Page.navigate', { url: link }); await sleep(1500); await evaluate(HELPERS);
report.replay = await evaluate(`__text('replayStatus')`);

// Against the computer, thinking in its Web Worker: it must answer every turn (not just the
// first), each after a human pause of 1 to 4 seconds
await send('Page.navigate', { url }); await sleep(1500); await evaluate(HELPERS);
await evaluate(`game.showNewGameCard(); __press('Play vs computer'); __press('Club'); __press('Black'); true`);
const waitForMe = async () => {
  const t = Date.now();
  while (Date.now() - t < 9000) {
    if (await evaluate(`game.toMove === 'b' && !game.bot.thinking && !game.isLocked()`)) return Date.now() - t;
    await sleep(100);
  }
  return null;
};
report.computer = { flipped: await evaluate(`game.renderer.flipped`), replies: [] };
await sleep(1600); // the gap reveal
for (let turn = 0; turn < 4; turn++) {
  report.computer.replies.push(await waitForMe());
  if (turn < 3) {
    report.computer.thinking = await evaluate(`game.commit(game.match.legal.find(a => a.type === 'move')); __text('status')`);
    await sleep(50);
  }
}
report.computer.actions = await evaluate(`game.match.actions.length`);
// Strong's endgame tables, fetched by the worker when they could matter: a king and queen
// position with mate 17 moves away, then a king and pawn one with mate 33 away, both too
// deep for any search here, so a mate score can only come from a table
await evaluate(`(async () => {
  const { fromFEN } = await import('./js/rules/fen.js');
  window.__worker = new Worker('js/bot/worker.js', { type: 'module' });
  window.__ask = (id, fen) => new Promise(resolve => {
    __worker.onmessage = e => { const r = e.data; resolve(r.score > 99000 ? 'mate in ' + Math.ceil((100000 - r.score) / 2) + ' moves, from the table' : 'no table (score ' + r.score + ')'); };
    __worker.postMessage({ id, position: fromFEN(fen), level: 'strong', rulesId: 'full-ko', history: [] });
  });
  return true;
})()`);
const tablesFetched = () => requested.filter(u => u.endsWith('.bin')).map(u => u.split('/').pop());
report.endgameTables = { queen: await evaluate(`__ask(1, '**6/**6/8/4k3/8/8/8/K2Q4 w - - - - 0 1')`) };
report.endgameTables.fetchedForQueen = tablesFetched();
report.endgameTables.pawn = await evaluate(`__ask(2, '**6/**6/8/4k3/8/8/4P3/4K3 w - - - - 0 1')`);
report.endgameTables.fetchedAfterPawn = tablesFetched();
await evaluate(`__worker.terminate(); true`);
report.policyViolations = await evaluate(`__csp`);
if (report.policyViolations && report.policyViolations.length) errors.push(...report.policyViolations.map(v => 'CSP: ' + v));
report.errors = errors;
console.log(JSON.stringify(report, null, 2));
ws.close(); proc.kill();
await sleep(500);
try { rmSync(profile, { recursive: true, force: true }); } catch {}
process.exit(report.errors.length ? 1 : 0);
