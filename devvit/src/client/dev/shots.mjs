// Screenshots of the splash and the hub for checking by eye, in headless Chrome over CDP (no
// dependencies, like tools/screenshots.mjs). Needs dev/serve.mjs running and dev/build.mjs built.
//   node devvit/src/client/dev/shots.mjs <chrome.exe> [filter...]
// Writes devvit/shots-hub/<group>/<name>.png and prints any page errors, any content wider than
// the screen, and (for the splash) whether anything would scroll. `measure` times the splash.
import { spawn } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const [chrome, ...filters] = process.argv.slice(2);
if (!chrome) { console.error('usage: node shots.mjs <chrome path> [filter...]'); process.exit(2); }
const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.resolve(here, '../../../shots-hub');
const base = 'http://127.0.0.1:8091/devvit/src/client/dev/';
const port = Number(process.env.CDP_PORT) || 9371;
const profile = mkdtempSync(path.join(tmpdir(), 'snpc-hub-shots-'));
const proc = spawn(chrome, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--window-size=1366,900', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
const sleep = ms => new Promise(r => setTimeout(r, ms));

let target;
for (let i = 0; i < 50 && !target; i++) {
  await sleep(300);
  try { target = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find(t => t.type === 'page'); } catch {}
}
if (!target) { console.error('could not reach Chrome'); proc.kill(); process.exit(1); }
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise(r => ws.addEventListener('open', r));
let id = 0; const pend = new Map(); let errors = [];
ws.addEventListener('message', e => {
  const m = JSON.parse(e.data);
  if (pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); }
  if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
  if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map(a => a.value ?? a.description).join(' '));
  if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error' && !/favicon/.test(m.params.entry.url || '')) errors.push(m.params.entry.text + ' ' + (m.params.entry.url || ''));
});
const send = (method, params = {}) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const evaluate = async expression => (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result?.result?.value;
await send('Runtime.enable'); await send('Page.enable'); await send('Log.enable');

const SIZES = { phone: [390, 844, true], small: [320, 568, true], laptop: [1366, 768, false] };
const jobs = [];
// ----- The splash -----
for (const kind of ['hub', 'daily', 'share']) {
  for (const [w, h] of [[288, 320], [400, 512], [880, 512], [560, 320], [288, 512]]) {
    for (const scheme of ['light', 'dark']) {
      if ((w === 560 || (w === 288 && h === 512)) && scheme === 'dark') continue;
      jobs.push({ group: 'splash', name: `${kind}-${w}x${h}-${scheme}`, url: `splash.html?kind=${kind}`, w, h, mobile: w < 600, scheme, splash: true });
    }
  }
}
for (const layout of ['classic', 'wood', 'broadcast', 'focus']) jobs.push({ group: 'splash', name: `hub-400x512-${layout}`, url: `splash.html?kind=hub&layout=${layout}`, w: 400, h: 512, mobile: true, scheme: 'dark', splash: true });
jobs.push({ group: 'splash', name: 'hub-400x320-loggedout', url: 'splash.html?kind=hub&state=loggedout', w: 400, h: 320, mobile: true, scheme: 'light', splash: true });
jobs.push({ group: 'splash', name: 'hub-400x320-new', url: 'splash.html?kind=hub&state=new', w: 400, h: 320, mobile: true, scheme: 'light', splash: true });
// ----- The hub -----
const SCREENS = [
  ['home', 'screen=home'], ['home-new', 'screen=home&state=new'], ['home-loggedout', 'screen=home&state=loggedout'],
  ['play', 'screen=play'], ['searching', 'screen=play&state=offer,searching', 4200], ['banner', 'screen=home&state=searching'],
  ['friend', 'screen=friend'], ['leaderboards', 'screen=leaderboards'], ['profile', 'screen=profile'],
  ['achievements', 'screen=achievements'], ['daily', 'screen=daily'], ['gameover', 'screen=gameover&state=rematch', 1200],
  ['error', 'screen=home&state=error'],
];
for (const layout of ['studio', 'midnight', 'classic']) {
  for (const [name, q, wait] of SCREENS) {
    for (const size of ['phone', 'small', 'laptop']) {
      const [w, h, mobile] = SIZES[size];
      jobs.push({ group: `hub-${layout}`, name: `${size}-${name}`, url: `hub.html?layout=${layout}&${q}`, w, h, mobile, scheme: 'light', wait, full: size !== 'laptop' });
    }
  }
}
for (const layout of ['wood', 'broadcast', 'focus']) {
  for (const size of ['phone', 'small', 'laptop']) {
    const [w, h, mobile] = SIZES[size];
    jobs.push({ group: 'hub-home-all', name: `${layout}-${size}-home`, url: `hub.html?layout=${layout}&screen=home`, w, h, mobile, scheme: 'light', full: size !== 'laptop' });
    jobs.push({ group: 'hub-home-all', name: `${layout}-${size}-play`, url: `hub.html?layout=${layout}&screen=play`, w, h, mobile, scheme: 'light', full: size !== 'laptop' });
  }
}

const want = j => !filters.length || filters.some(f => `${j.group}/${j.name}`.includes(f));
const problems = [];
for (const j of jobs.filter(want)) {
  errors = [];
  await send('Emulation.setDeviceMetricsOverride', { width: j.w, height: j.h, deviceScaleFactor: 2, mobile: !!j.mobile });
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: j.scheme }] });
  await send('Page.navigate', { url: base + j.url });
  await sleep(j.wait || 900);
  const check = await evaluate(`(() => {
    const d = document.documentElement, hub = document.getElementById('hub');
    const wide = [...document.querySelectorAll('body *')].filter(e => { const r = e.getBoundingClientRect(); return r.width && r.right > innerWidth + 1 && getComputedStyle(e).position !== 'fixed'; }).slice(0, 3).map(e => e.className || e.tagName);
    return { overflowX: d.scrollWidth - d.clientWidth, overflowY: d.scrollHeight - d.clientHeight, hubX: hub ? hub.scrollWidth - hub.clientWidth : 0, hubH: hub ? hub.scrollHeight : 0, wide };
  })()`);
  if (j.splash && (check.overflowX > 0 || check.overflowY > 0)) problems.push(`${j.name}: splash overflows ${check.overflowX} x ${check.overflowY}`);
  if (check.hubX > 0 || (check.wide && check.wide.length)) problems.push(`${j.group}/${j.name}: wider than the screen: ${check.hubX} ${JSON.stringify(check.wide)}`);
  if (j.full && check.hubH > j.h) {
    await send('Emulation.setDeviceMetricsOverride', { width: j.w, height: Math.min(check.hubH, 3600), deviceScaleFactor: 2, mobile: !!j.mobile });
    await sleep(250);
  }
  const png = await send('Page.captureScreenshot', { format: 'png' });
  mkdirSync(path.join(out, j.group), { recursive: true });
  writeFileSync(path.join(out, j.group, j.name + '.png'), Buffer.from(png.result.data, 'base64'));
  if (errors.length && !j.url.includes('state=error')) problems.push(`${j.group}/${j.name}: ${errors.join(' | ')}`);
}

// ----- How fast the production splash draws -----
if (!filters.length || filters.includes('measure')) {
  await send('Network.enable');
  for (const [label, net] of [['local', null], ['slow 4G (150 ms, 1.6 Mbps)', { latency: 150, downloadThroughput: 1.6e6 / 8, uploadThroughput: 750e3 / 8 }]]) {
    await send('Network.setCacheDisabled', { cacheDisabled: true });
    await send('Network.emulateNetworkConditions', net ? { offline: false, ...net } : { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    await send('Emulation.setDeviceMetricsOverride', { width: 400, height: 512, deviceScaleFactor: 2, mobile: true });
    let bytes = 0;
    const onData = e => { const m = JSON.parse(e.data); if (m.method === 'Network.loadingFinished') bytes += m.params.encodedDataLength; };
    ws.addEventListener('message', onData);
    await send('Page.navigate', { url: base + 'splash-real.html' });
    await sleep(net ? 3500 : 1200);
    ws.removeEventListener('message', onData);
    const t = await evaluate(`(() => { const p = performance.getEntriesByType('paint'); const n = performance.getEntriesByType('navigation')[0];
      return { fcp: Math.round((p.find(x => x.name === 'first-contentful-paint') || {}).startTime || -1), load: Math.round(n.loadEventEnd), buttons: document.querySelectorAll('button').length }; })()`);
    console.log(`splash ${label}: first contentful paint ${t.fcp} ms, load ${t.load} ms, ${bytes} bytes transferred, ${t.buttons} buttons`);
  }
}

console.log(problems.length ? 'Problems:\n  ' + problems.join('\n  ') : 'No page errors or overflow.');
ws.close();
proc.kill();
