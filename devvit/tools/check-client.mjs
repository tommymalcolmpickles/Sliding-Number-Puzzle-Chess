// Proves the BUILT client works outside Reddit: serves dist/client at the site root (as the
// Devvit webview does: the built pages use root paths like /game.js), opens game.html in
// headless Chrome over the DevTools protocol (no dependencies), and reports:
//   - every console error and uncaught exception, and every failed request
//   - that the game booted (the board is drawn) and that a layout sheet and the sounds load
//   - a game against the computer: the bundled Web Worker answers, and fetches the opening book
//   - the bundled worker's endgame tables: asked about a king-and-queen ending too deep to
//     search, it answers with a mate score only if it fetched assets/endgames/*.bin
// Calls to /api/... fail here (there is no Devvit server); they are listed but not errors.
//
//   npm run build && node tools/check-client.mjs [chrome path] [screenshot.png]
// CDP_PORT (default 9361) and PORT (default 5181) let several runs share a machine.
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const devvit = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(devvit, 'dist/client');
const repo = path.resolve(devvit, '..');
const chrome = process.argv[2] || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const shot = process.argv[3];
const cdpPort = Number(process.env.CDP_PORT) || 9361;
const httpPort = Number(process.env.PORT) || 5181;
if (!existsSync(path.join(dist, 'game.html'))) { console.error('No dist/client/game.html: run npm run build first.'); process.exit(2); }

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.wav': 'audio/wav',
  '.woff2': 'font/woff2', '.bin': 'application/octet-stream', '.map': 'application/json',
};
// dist/client at the root. /__repo/js/ serves the root rules ONLY so this check can build a
// position for the worker (the bundle doesn't expose fromFEN); the game itself never uses it.
const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  let file;
  if (url.pathname.startsWith('/__repo/js/')) file = path.join(repo, decodeURIComponent(url.pathname.slice('/__repo/'.length)));
  else file = path.join(dist, decodeURIComponent(url.pathname));
  const base = url.pathname.startsWith('/__repo/') ? path.join(repo, 'js') : dist;
  if (!file.startsWith(base) || !existsSync(file) || statSync(file).isDirectory()) { res.writeHead(404); res.end('not found'); return; }
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' });
  res.end(readFileSync(file));
});
await new Promise(resolve => server.listen(httpPort, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${httpPort}`;

const profile = mkdtempSync(path.join(tmpdir(), 'spc-devvit-check-'));
const proc = spawn(chrome, ['--headless=new', '--disable-gpu', '--window-size=1100,900', '--autoplay-policy=no-user-gesture-required',
  `--remote-debugging-port=${cdpPort}`, `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const finish = async code => {
  try { ws?.close(); } catch {}
  proc.kill(); server.close();
  await sleep(500);
  try { rmSync(profile, { recursive: true, force: true }); } catch {}
  process.exit(code);
};

let target;
for (let i = 0; i < 50 && !target; i++) {
  await sleep(300);
  try { target = (await (await fetch(`http://127.0.0.1:${cdpPort}/json`)).json()).find(t => t.type === 'page'); } catch {}
}
if (!target) { console.error('could not reach Chrome'); await finish(1); }
var ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise(r => ws.addEventListener('open', r));

let id = 0;
const pending = new Map(), errors = [], requested = [], failed = [];
const requestUrls = new Map();
ws.addEventListener('message', event => {
  const m = JSON.parse(event.data);
  if (pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  const p = m.params;
  if (m.method === 'Runtime.exceptionThrown') errors.push(p.exceptionDetails.exception?.description || p.exceptionDetails.text);
  if (m.method === 'Runtime.consoleAPICalled' && p.type === 'error') errors.push(p.args.map(a => a.value ?? a.description).join(' '));
  if (m.method === 'Log.entryAdded' && p.entry.level === 'error') errors.push(`${p.entry.text} ${p.entry.url || ''}`.trim());
  if (m.method === 'Network.requestWillBeSent') { requested.push(p.request.url); requestUrls.set(p.requestId, p.request.url); }
  if (m.method === 'Network.responseReceived' && p.response.status >= 400) failed.push(`${p.response.status} ${p.response.url}`);
  if (m.method === 'Network.loadingFailed' && !p.canceled) failed.push(`${p.errorText} ${requestUrls.get(p.requestId) || ''}`);
  // A Web Worker reports its own requests and errors: listen to each as it starts
  if (m.method === 'Target.attachedToTarget') {
    for (const method of ['Network.enable', 'Runtime.enable', 'Runtime.runIfWaitingForDebugger']) {
      ws.send(JSON.stringify({ id: ++id, sessionId: p.sessionId, method, params: {} }));
    }
  }
});
const send = (method, params = {}) => new Promise(r => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const evaluate = async expression => {
  const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (result.result?.exceptionDetails) return 'EXCEPTION: ' + (result.result.exceptionDetails.exception?.description || result.result.exceptionDetails.text);
  return result.result?.result?.value;
};

await send('Runtime.enable'); await send('Log.enable'); await send('Page.enable'); await send('Network.enable');
await send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
await send('Page.navigate', { url: `${origin}/game.html` });
await sleep(2500);

const HELPERS = `
  window.__text = id => document.getElementById(id)?.textContent.trim();
  window.__shown = id => { const el = document.getElementById(id); return !!el && getComputedStyle(el).display !== 'none'; };
  window.__card = () => (__shown('cardDlg') ? __text('cardTitle') : null);
  window.__press = label => { const b = [...document.querySelectorAll('#cardButtons button')].find(b => b.textContent.startsWith(label)); if (!b) throw new Error('no button ' + label); b.click(); };
  true`;
await evaluate(HELPERS);

const report = {};
report.booted = await evaluate(`typeof window.game === 'object' && !!window.game`);
report.hubDiv = await evaluate(`document.body.firstElementChild?.id === 'hub'`);
report.boardSquares = await evaluate(`document.querySelectorAll('#board .board-square').length`);
report.stylesheet = await evaluate(`[...document.styleSheets].some(s => (s.href || '').endsWith('/chess.css') && s.cssRules.length > 0)`);
report.layout = await evaluate(`document.documentElement.getAttribute('data-layout') || 'classic'`);
report.startCard = await evaluate(`__card()`);
report.soundFetched = await evaluate(`fetch('/assets/sounds/move-1.wav').then(r => r.ok + ' ' + r.headers.get('content-type'))`);

// Against the computer: its worker must answer
if (report.booted === true) {
  report.computer = await evaluate(`(async () => {
    game.showNewGameCard(); __press('Play vs computer'); __press('Club'); __press('Black');
    const t = Date.now();
    await new Promise(r => setTimeout(r, 1600)); // the gap reveal
    while (Date.now() - t < 12000) {
      if (game.toMove === 'b' && !game.bot.thinking && !game.isLocked()) return { answeredAfterMs: Date.now() - t, actions: game.match.actions.length };
      await new Promise(r => setTimeout(r, 100));
    }
    return { answeredAfterMs: null, status: __text('status') };
  })()`);
}
const workerUrl = requested.find(u => /\/assets\/worker-[^/]+\.js$/.test(u))
  || (() => { const f = readdirSync(path.join(dist, 'assets')).find(n => /^worker-.*\.js$/.test(n)); return f && `${origin}/assets/${f}`; })();
report.workerScript = workerUrl ? new URL(workerUrl).pathname : null;
// The built worker's data files, asked of it directly (as the game's Strong level would):
//  - the starting position: Strong fetches the opening book first
//  - a king-and-queen ending: a mate score this deep can only come from an endgame table
if (workerUrl) {
  const ask = fen => evaluate(`(async () => {
    const { fromFEN } = await import('/__repo/js/rules/fen.js');
    const worker = new Worker(${JSON.stringify(workerUrl)}, { type: 'module' });
    const answer = await new Promise((resolve, reject) => {
      worker.onmessage = e => resolve(e.data);
      worker.onerror = e => reject(new Error('worker error: ' + e.message));
      worker.postMessage({ id: 1, position: fromFEN(${JSON.stringify(fen)}), level: 'strong', rulesId: 'full-ko', history: [] });
      setTimeout(() => reject(new Error('no answer in 20 s')), 20000);
    });
    worker.terminate();
    return answer;
  })()`);
  const opening = await ask('rnbqkbnr/pppppppp/8/8/4**2/4**2/PPPPPPPP/RNBQKBNR w KQkq - - - 0 1');
  report.openingAnswered = typeof opening === 'object' && opening !== null;
  report.bookFetched = requested.filter(u => u.endsWith('/book.json')).map(u => new URL(u).pathname);
  const ending = await ask('**6/**6/8/4k3/8/8/8/K2Q4 w - - - - 0 1');
  report.endgameTable = typeof ending === 'object' && ending
    ? (ending.score > 99000 ? 'mate in ' + Math.ceil((100000 - ending.score) / 2) + ' moves, from the table' : 'no table (score ' + ending.score + ')')
    : String(ending);
  report.tablesFetched = requested.filter(u => u.endsWith('.bin')).map(u => new URL(u).pathname);
}

if (shot) writeFileSync(shot, Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).result.data, 'base64'));

// /api/ calls have no server here; anything else that failed is a real problem
const apiFailures = failed.filter(f => f.includes('/api/'));
report.apiCallsWithoutServer = apiFailures;
// favicon.ico: Chrome asks for it by itself; a webview shows no icon
const incidental = f => f.includes('/api/') || f.endsWith('/favicon.ico');
report.failedRequests = failed.filter(f => !incidental(f));
// The console's own "Failed to load resource" line for those same requests is not an error either
report.errors = errors.filter(e => !(/^Failed to load resource/.test(e) && incidental(e.split(' ').pop())));
console.log(JSON.stringify(report, null, 2));

const ok = report.booted === true && report.boardSquares > 0 && report.errors.length === 0 && report.failedRequests.length === 0
  && report.computer?.answeredAfterMs != null && report.bookFetched?.length > 0 && /from the table/.test(report.endgameTable || '');
console.log(ok ? 'CLIENT CHECK PASSED' : 'CLIENT CHECK FAILED');
await finish(ok ? 0 : 1);
