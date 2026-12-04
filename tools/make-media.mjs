// Makes the README's animation (assets/demo.gif) and the link-preview image
// (assets/preview.png) from the real game in headless Chrome.
//
//   node tools/serve.mjs                       (in another terminal)
//   node tools/make-media.mjs <path to chrome.exe>
//
// The animation plays a short real game: 1. c3 Nc6 2. Qb3 Nf6 3. @e7-e3+, where White's
// two-block push drags Black's king into the queen's line, and Black then finds all six
// slides barred (three by ko, three because they would leave the king in check) and
// blocks with 3... d5. The page's animations are stepped frame by frame, so every run
// gives the same frames.
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodePNG, encodeGIF } from './gif.mjs';

const [chrome] = process.argv.slice(2);
if (!chrome) { console.error('usage: node tools/make-media.mjs <chrome path>'); process.exit(2); }
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const url = process.env.GAME_URL || 'http://localhost:8080/';
const port = 9340;
const profile = mkdtempSync(path.join(tmpdir(), 'snpc-media-'));
const proc = spawn(chrome, ['--headless=new', '--disable-gpu', '--hide-scrollbars', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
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
await send('Runtime.enable'); await send('Page.enable');

// Opens the game with a fresh browser storage and the e3 gap, ready to play
async function freshGame(width, height) {
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url }); await sleep(800);
  await evaluate(`localStorage.clear();
    localStorage.setItem('snpc.coachSeen', '1');
    localStorage.setItem('snpc.slid', '1');
    localStorage.setItem('snpc.settings', JSON.stringify({ layout: 'classic', confirmSlides: 'multi', animation: 'normal' }));
    location.hash = ''; true`);
  await send('Page.reload', {});
  for (let i = 0; i < 40; i++) { await sleep(150); if (await evaluate(`typeof game === 'object' && !!game.match`)) break; }
  await evaluate(`Math.random = () => 0.1; game.showNewGameCard(); [...document.querySelectorAll('#cardButtons button')].find(b => b.textContent.startsWith('Start')).click(); true`);
  await sleep(1400);                                                    // the gap reveal
  await evaluate(`document.getElementById('toast').classList.remove('show'); true`);
  await sleep(300);
}
// Taps a square of the board by name
const tap = square => evaluate(`(() => {
  const svg = document.getElementById('board'), r = svg.getBoundingClientRect();
  const c = 'abcdefgh'.indexOf('${square}'[0]), row = 8 - Number('${square}'[1]);
  svg.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: r.left + (c + 0.5) * r.width / 8, clientY: r.top + (row + 0.5) * r.height / 8 }));
  return true; })()`);

// ---------- The animation ----------

await freshGame(800, 460);
// From here the page's animation frames run only when the script steps them
await evaluate(`window.__queue = []; window.__clock = 0;
  window.requestAnimationFrame = f => { __queue.push(f); return __queue.length; };
  window.__step = ms => { __clock += ms; const q = __queue; __queue = []; q.forEach(f => f(__clock)); return __queue.length; };
  true`);
const frames = [];
// Long-held frames are also saved to shots/ (not committed), to check the GIF by eye
mkdirSync(path.join(root, 'shots'), { recursive: true });
async function frame(delay) {
  const png = Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).result.data, 'base64');
  frames.push({ ...decodePNG(png), delay });
  if (delay >= 1500) writeFileSync(path.join(root, 'shots', `demo-${String(frames.length).padStart(2, '0')}.png`), png);
}
// Runs the page's animation to its end, one 40 ms frame at a time
async function animate() {
  for (let i = 0; i < 40; i++) {
    const more = await evaluate(`__step(40)`);
    await frame(40);
    if (!more) return;
  }
}
async function move(from, to) {
  await tap(from); await frame(550);                  // the piece selected: its moves marked
  await tap(to); await animate(); await frame(650);
}

await frame(1300);
await move('c2', 'c3');
await move('b8', 'c6');
await move('d1', 'b3');
await move('g8', 'f6');
await evaluate(`document.getElementById('modeSlide').click(); true`); await frame(1700);   // White's six slides
await tap('e7'); await frame(1700);                                                         // the two-block push, previewed
await tap('e7'); await animate();                                                           // and played
for (let i = 0; i < 4; i++) { await sleep(90); await frame(90); }                            // the check line draws itself
await frame(700);
await sleep(1300);                                                                          // and fades, as in the game
await frame(1500);
await evaluate(`document.getElementById('modeSlide').click(); true`); await frame(2400);   // Black: every slide barred
await evaluate(`document.getElementById('modeMove').click(); true`);
await move('d7', 'd5');
await frame(2600);

const gif = encodeGIF(frames);
writeFileSync(path.join(root, 'assets', 'demo.gif'), gif);

// The browser must be able to show it
const check = await evaluate(`new Promise(resolve => {
  const img = new Image();
  img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
  img.onerror = () => resolve(null);
  img.src = 'assets/demo.gif?' + Date.now();
})`);

// ---------- The link-preview image ----------

await freshGame(1200, 630);
// The image is wide and short (the laptop layout): no title bar, and the move list open in
// the column beside the board
await evaluate(`['c3', 'Nc6', 'Qb3', 'Nf6'].forEach(t => game.playTyped(t)); game.toggleMoves(true); game.setMode('slide');
  document.querySelector('.top-bar').style.display = 'none';
  document.querySelector('.page-footer').style.visibility = 'hidden';
  document.documentElement.style.setProperty('--top', '24px');
  document.getElementById('app').style.paddingTop = '12px'; true`);
await sleep(600);
const preview = await send('Page.captureScreenshot', { format: 'png' });
writeFileSync(path.join(root, 'assets', 'preview.png'), Buffer.from(preview.result.data, 'base64'));

console.log(JSON.stringify({ frames: frames.length, gifBytes: gif.length, gifInBrowser: check, previewBytes: Buffer.from(preview.result.data, 'base64').length, errors }, null, 1));
ws.close(); proc.kill();
await sleep(500);
try { rmSync(profile, { recursive: true, force: true }); } catch {}
