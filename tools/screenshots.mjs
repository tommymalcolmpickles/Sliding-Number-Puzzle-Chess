// Takes screenshots of the game's screens in headless Chrome, for checking layout by eye:
// the New game card, the board in play, the move list opened, a selected piece, slide mode, a slide preview, the
// slide trace, settings, How to Play, the end card and the replay view, at every screen
// shape the layout handles: phones and tablets either way up, laptops, desktops and
// ultrawide monitors. For each it reports whether the board and the controls fit on the
// screen without scrolling, and how big the board is.
//
//   node tools/serve.mjs                       (in another terminal)
//   node tools/screenshots.mjs <path to chrome.exe> [output folder, default shots] [size names...]
//   LAYOUT=studio node tools/screenshots.mjs ...   (any layout from js/Layouts.js; default Classic)
//   ONLINE=1 ...   also an online game (js/opponents/FakeSession.js): names, ratings, clocks
//   ONLINE=corr ...   the same as a correspondence game (days a move)
//
// It uses Chrome's remote-debugging protocol directly, so it needs no dependencies.
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const [chrome, outDir = 'shots', ...only] = process.argv.slice(2);
if (!chrome) { console.error('usage: node tools/screenshots.mjs <chrome path> [output folder]'); process.exit(2); }
const url = process.env.GAME_URL || 'http://localhost:8080/';
const layout = process.env.LAYOUT || 'classic';
const port = Number(process.env.CDP_PORT) || 9339; // CDP_PORT: to run several at once
const profile = mkdtempSync(path.join(tmpdir(), 'snpc-shots-'));
mkdirSync(outDir, { recursive: true });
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
let id = 0; const pend = new Map(); const errors = [];
ws.addEventListener('message', e => {
  const m = JSON.parse(e.data);
  if (pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); }
  if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
});
const send = (method, params = {}) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const evaluate = async expression => {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (r.result?.exceptionDetails) errors.push(expression.slice(0, 60) + ': ' + (r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text));
  return r.result?.result?.value;
};
const press = label => evaluate(`[...document.querySelectorAll('#cardButtons button')].find(b => b.textContent.startsWith(${JSON.stringify(label)})).click()`);
// Taps a square of the board by name, as a finger would
const tap = square => evaluate(`(() => {
  const svg = document.getElementById('board'), r = svg.getBoundingClientRect();
  const c = 'abcdefgh'.indexOf('${square}'[0]), row = 8 - Number('${square}'[1]);
  svg.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: r.left + (c + 0.5) * r.width / 8, clientY: r.top + (row + 0.5) * r.height / 8 }));
  return true; })()`);
// Waits until the page's game has started (after a navigation or reload)
async function ready() {
  for (let i = 0; i < 40; i++) { if (await evaluate(`typeof game === 'object' && !!game.match`)) return; await sleep(150); }
}
async function shot(name) {
  const png = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(path.join(outDir, name + '.png'), Buffer.from(png.result.data, 'base64'));
}

await send('Runtime.enable'); await send('Page.enable');
const sizes = [
  ['phone', 390, 844, true], ['small', 320, 568, true],                       // phones held upright
  ['phone-landscape', 844, 390, true], ['small-landscape', 568, 320, true],   // phones turned sideways
  ['tablet', 820, 1180, true], ['tablet-landscape', 1180, 820, true],
  ['window', 1000, 900, false],                                               // a near-square desktop window
  ['laptop-small', 1280, 720, false], ['laptop', 1366, 768, false], ['laptop-tall', 1440, 900, false],
  ['desktop', 1920, 1080, false], ['ultrawide', 2560, 1080, false],
].filter(([label]) => !only.length || only.includes(label));
const fit = {};
for (const [label, width, height, mobile] of sizes) {
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: mobile ? 2 : 1, mobile });
  await send('Emulation.setTouchEmulationEnabled', { enabled: mobile });
  await send('Page.navigate', { url }); await sleep(600); await ready();
  await evaluate(`localStorage.clear(); localStorage.setItem('snpc.coachSeen', '1'); localStorage.setItem('snpc.settings', JSON.stringify({ layout: '${layout}' })); location.hash = ''; true`);
  await send('Page.reload', {}); await sleep(600); await ready();
  await evaluate(`Math.random = () => 0.1; game.showNewGameCard(); true`); // always the e3 gap, so the script's moves fit
  await shot(`${label}-new-game`);
  await press('Start'); await sleep(1700);
  await evaluate(`['d4', 'd5', 'Nc3', 'Nc6', 'Qd3', 'Qd6', 'Nxd5', 'Qxd5', 'Qb5'].forEach(t => game.playTyped(t)); true`);
  await sleep(500);
  await shot(`${label}-play`);
  await evaluate(`game.toggleMoves(true); true`); await sleep(200); // the move list, opened
  await shot(`${label}-moves`);
  await evaluate(`game.toggleMoves(false); true`);
  await tap('d5'); await sleep(200);                              // a selected piece: dots and rings
  await shot(`${label}-select`);
  await tap('d5'); await evaluate(`document.getElementById('modeSlide').click(); true`); await sleep(200);
  await shot(`${label}-slide-mode`);
  await evaluate(`game.applySetting('confirmSlides', 'multi'); game.setMode('slide'); true`);
  await tap('e7'); await sleep(200);                              // a two-block push: previewed first
  await shot(`${label}-preview`);
  await tap('e7'); await sleep(900);                              // confirmed: the trace
  await shot(`${label}-trace`);
  await evaluate(`game.setMode('slide'); true`); await sleep(200); // White: the ko markers
  await shot(`${label}-ko`);
  await evaluate(`game.setMode('move'); game.showSettings(); true`); await sleep(200);
  await shot(`${label}-settings`);
  await press('Done');
  await evaluate(`game.showLayouts(); true`); await sleep(400);
  await shot(`${label}-layouts`);
  await press('Done');
  await evaluate(`game.dialogManager.showHowToPlayDialog(); true`); await sleep(300);
  await shot(`${label}-howto`);
  await evaluate(`game.dialogManager.hideHowToPlay(); true`);
  // Nothing may be wider than the screen; the board and the controls must be on it
  fit[label] = await evaluate(`(() => {
    scrollTo(0, 0);
    const board = document.querySelector('.board-wrap').getBoundingClientRect();
    const controls = document.getElementById('controls').getBoundingClientRect();
    const overflow = document.documentElement.scrollWidth - document.documentElement.clientWidth;
    const onScreen = r => r.top >= 0 && r.bottom <= innerHeight + 0.5 && r.right <= innerWidth + 0.5;
    return { board: Math.round(board.width), boardOnScreen: onScreen(board), controlsOnScreen: onScreen(controls), overflow };
  })()`);
  await evaluate(`game.resign(); true`); await sleep(200); await press('Resign'); await sleep(1200);
  await shot(`${label}-end-card`);
  const link = await evaluate(`game.gameLink()`);
  await send('Page.navigate', { url: link }); await sleep(600); await ready(); await sleep(300);
  await shot(`${label}-replay`);
  if (process.env.ONLINE) {
    // An online game against a server in the page: White's view, Black's clock running low
    await send('Page.navigate', { url }); await sleep(600); await ready();
    await evaluate(`(async () => {
      const { FakeServer } = await import('./js/opponents/FakeSession.js');
      const server = new FakeServer({ mode: '${process.env.ONLINE === 'corr' ? 'corr' : 'live'}', white: { name: 'alice_plays', rating: 1432, provisional: false }, black: { name: 'BobTheBuilder', rating: 1388, provisional: true } });
      game.startOnline(server.session('w'));
      for (const [side, ply, code] of [['w', 0, 'd2d4'], ['b', 1, 'd7d5'], ['w', 2, 'b1c3']]) server.action(side, ply, code);
      server.clock.b = server.mode === 'corr' ? 5 * 3600e3 + 12 * 60e3 : 14200;
      server.changed('sync');
      window.__server = server;
      await new Promise(r => setTimeout(r, 300));
      return true;
    })()`);
    await sleep(400);
    await shot(`${label}-online`);
    // Black resigns: the end card, with the rating change
    await evaluate(`__server.resign('b'); true`); await sleep(1200);
    await shot(`${label}-online-end`);
  }
}
console.log(JSON.stringify({ saved: outDir, fit, errors }, null, 1));
ws.close(); proc.kill();
await sleep(500);
try { rmSync(profile, { recursive: true, force: true }); } catch {}
