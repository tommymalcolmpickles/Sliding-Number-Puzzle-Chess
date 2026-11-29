// Makes the two images the page's link preview and home-screen icon need:
//   assets/preview.png   1200 x 630, a real position with the slide arrows showing
//   assets/icon-180.png  180 x 180, the favicon as a PNG (for iPhones)
//
//   node tools/serve.mjs                       (in another terminal)
//   node tools/make-preview.mjs <path to chrome.exe>
//
// Re-run it whenever the look of the board changes.
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const [chrome] = process.argv.slice(2);
if (!chrome) { console.error('usage: node tools/make-preview.mjs <chrome path>'); process.exit(2); }
const url = process.env.GAME_URL || 'http://localhost:8080/';
const out = path.join(here, '..', 'assets');
mkdirSync(out, { recursive: true });

const port = 9340;
const profile = mkdtempSync(path.join(tmpdir(), 'snpc-preview-'));
const proc = spawn(chrome, ['--headless=new', '--disable-gpu', '--hide-scrollbars',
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
let id = 0; const pend = new Map();
ws.addEventListener('message', e => { const m = JSON.parse(e.data); if (pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } });
const send = (method, params = {}) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const evaluate = async expression => (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result?.result?.value;
const shoot = async (file, clip) => {
  const png = await send('Page.captureScreenshot', { format: 'png', ...(clip ? { clip: { ...clip, scale: 1 } } : {}) });
  writeFileSync(path.join(out, file), Buffer.from(png.result.data, 'base64'));
  console.log('wrote assets/' + file);
};

await send('Page.enable');

// ---- 1. The link preview: the board alone, mid-game, in slide mode ----
await send('Emulation.setDeviceMetricsOverride', { width: 1200, height: 1400, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url });
await sleep(1500);
await evaluate(`
  window.__sq = name => {
    const svg = document.getElementById('board'), r = svg.getBoundingClientRect();
    const c = 'abcdefgh'.indexOf(name[0]), row = 8 - Number(name[1]);
    svg.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: r.left + (c + 0.5) * r.width / 8, clientY: r.top + (row + 0.5) * r.height / 8 }));
  };
  // Make the random gap draw land on White's side (e3), so the picture is always the same
  Math.random = () => 0.1;
  document.getElementById('leftHandBtn').click();
  document.getElementById('confirmGapBtn').click();
  true`);
await sleep(300);
// A short opening, then Black looks at the six slides
for (const [a, b] of [['d2', 'd4'], ['g8', 'f6'], ['b1', 'c3'], ['d7', 'd5']]) {
  await evaluate(`__sq('${a}'); __sq('${b}')`); await sleep(250);
}
await evaluate(`__sq('e3')`); await sleep(300);   // tap the gap: slide mode
// Frame the board in a 1200 x 630 picture on the page's own background colour
const box = JSON.parse(await evaluate(`(() => { const r = document.getElementById('board').getBoundingClientRect(); return JSON.stringify({ x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height }); })()`));
await evaluate(`(() => {
  const svg = document.getElementById('board');
  const stage = document.createElement('div');
  stage.id = '__stage';
  stage.style.cssText = 'position:fixed;left:0;top:0;width:1200px;height:630px;z-index:9999;display:flex;align-items:center;justify-content:center;gap:56px;background:' + getComputedStyle(document.body).backgroundColor + ';';
  const pic = svg.cloneNode(true);
  pic.removeAttribute('id');
  pic.style.cssText = 'width:570px;height:570px;flex:none;border-radius:6px;';
  const text = document.createElement('div');
  text.style.cssText = 'width:470px;color:#eef2ff;font-family:system-ui,Segoe UI,Arial,sans-serif;';
  text.innerHTML = '<div style="font-size:44px;font-weight:700;line-height:1.15;">Sliding Number Puzzle Chess</div>'
    + '<div style="font-size:25px;line-height:1.4;margin-top:22px;color:#cbd5e0;">Chess, but the board is a sliding puzzle.</div>'
    + '<div style="font-size:25px;line-height:1.4;margin-top:14px;color:#cbd5e0;">Each turn: move a piece, or shove a whole 2×2 block into the gap.</div>'
    + '<div style="font-size:19px;margin-top:26px;color:#9fb3d9;">Free · two players, one device · based on xkcd #3139</div>';
  stage.appendChild(pic); stage.appendChild(text);
  document.body.appendChild(stage);
})()`);
void box;
await sleep(300);
await shoot('preview.png', { x: 0, y: 0, width: 1200, height: 630 });

// ---- 2. The icon: the favicon drawn at 180 x 180 ----
const svgText = readFileSync(path.join(here, '..', 'favicon.svg'), 'utf8');
await send('Emulation.setDeviceMetricsOverride', { width: 180, height: 180, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: 'data:text/html;charset=utf-8,' + encodeURIComponent(`<body style="margin:0;background:#1d1f24">${svgText.replace('<svg ', '<svg width="180" height="180" ')}</body>`) });
await sleep(700);
await shoot('icon-180.png', { x: 0, y: 0, width: 180, height: 180 });

ws.close(); proc.kill();
await sleep(500);
try { rmSync(profile, { recursive: true, force: true }); } catch {}
