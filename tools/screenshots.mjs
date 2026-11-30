// Takes screenshots of the game's screens in headless Chrome, for checking layout by eye:
// the New game card, the board in play, How to Play, the end card, and the replay view, each at a
// desktop and a phone size.
//
//   node tools/serve.mjs                       (in another terminal)
//   node tools/screenshots.mjs <path to chrome.exe> [output folder, default shots]
//
// It uses Chrome's remote-debugging protocol directly, so it needs no dependencies.
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const [chrome, outDir = 'shots'] = process.argv.slice(2);
if (!chrome) { console.error('usage: node tools/screenshots.mjs <chrome path> [output folder]'); process.exit(2); }
const url = process.env.GAME_URL || 'http://localhost:8080/';
const port = 9339;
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
const evaluate = async expression => (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result?.result?.value;
const press = label => evaluate(`[...document.querySelectorAll('#cardButtons button')].find(b => b.textContent.startsWith(${JSON.stringify(label)})).click()`);
async function shot(name) {
  const png = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(path.join(outDir, name + '.png'), Buffer.from(png.result.data, 'base64'));
}

await send('Runtime.enable'); await send('Page.enable');
const sizes = [['desktop', 1280, 1000, false], ['phone', 390, 844, true]];
for (const [label, width, height, mobile] of sizes) {
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
  await send('Page.navigate', { url }); await sleep(1500);
  await evaluate(`localStorage.clear(); localStorage.setItem('snpc.coachSeen', '1'); location.hash = ''; true`);
  await send('Page.reload', {}); await sleep(1500);
  await shot(`${label}-new-game`);
  await press('Start'); await sleep(1700);
  await evaluate(`['d4', 'd5', 'Nc3', 'Nc6', 'Bf4', 'Bf5', 'Qd2', 'Qd7'].forEach(t => game.playTyped(t)); true`);
  await sleep(400);
  await shot(`${label}-play`);
  await evaluate(`game.dialogManager.showHowToPlayDialog(); true`); await sleep(300);
  await shot(`${label}-howto`);
  await evaluate(`document.querySelector('.rules-part').open = true; document.querySelector('.rules-part').scrollIntoView(); true`); await sleep(300);
  await shot(`${label}-howto-rules`);
  await evaluate(`game.dialogManager.hideHowToPlay(); true`);
  await evaluate(`game.resign(); true`); await sleep(200); await press('Resign'); await sleep(1200);
  await shot(`${label}-end-card`);
  const link = await evaluate(`game.gameLink()`);
  await send('Page.navigate', { url: link }); await sleep(1500);
  await shot(`${label}-replay`);
}
console.log(JSON.stringify({ saved: outDir, errors }, null, 2));
ws.close(); proc.kill();
await sleep(500);
try { rmSync(profile, { recursive: true, force: true }); } catch {}
