// Builds the game's sound files from the Kenney "All-in-1" bundle.
//
// The bundle's sounds are Ogg files, which older iPhone browsers can't play, and several
// start with a stretch of silence. This script decodes each chosen file in headless Chrome,
// skips the leading silence, trims the tail and writes a small mono WAV that every browser
// plays. It needs the bundle in a folder next to this repo; the game only needs the output.
//
//   node tools/convert-sounds.mjs <path to chrome.exe> [path to the Kenney bundle]
//
// The sounds are by Kenney (kenney.nl), licensed CC0. Only these 13 files are shipped.
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const [chrome, bundleArg] = process.argv.slice(2);
if (!chrome) { console.error('usage: node tools/convert-sounds.mjs <chrome path> [Kenney bundle path]'); process.exit(2); }
const bundle = path.resolve(bundleArg || path.join(here, '..', '..', 'kenney.nl'));
const outDir = path.join(here, '..', 'assets', 'sounds');

// output name, file in the bundle, leading silence to skip (ms, measured in the v1 audit)
export const SOUNDS = [
  ['move-1', 'Audio/Impact Sounds/Audio/impactWood_light_000.ogg', 0],
  ['move-2', 'Audio/Impact Sounds/Audio/impactWood_light_002.ogg', 0],
  ['capture-1', 'Audio/RPG Audio/Audio/bookPlace1.ogg', 21],
  ['capture-2', 'Audio/RPG Audio/Audio/bookPlace2.ogg', 30],
  ['capture-3', 'Audio/RPG Audio/Audio/bookPlace3.ogg', 8],
  ['check', 'Audio/Interface Sounds/Audio/glass_002.ogg', 0],
  ['slide', 'Audio/Foley Sounds/Audio/Plating/platesslide1.ogg', 30],
  ['land', 'Audio/Casino Audio/Audio/chip-lay-3.ogg', 83],
  ['refuse', 'Audio/Interface Sounds/Audio/error_004.ogg', 0],
  ['prompt', 'Audio/Interface Sounds/Audio/question_002.ogg', 0],
  ['end', 'Audio/Music Jingles/Audio (Pizzicato)/jingles-pizzicato_14.ogg', 3],
  ['click', 'Audio/Interface Sounds/Audio/toggle_002.ogg', 0],
  ['reveal', 'Audio/Interface Sounds/Audio/maximize_006.ogg', 0],
];

function wav(pcm, rate) {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVE', 8);
  h.write('fmt ', 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write('data', 36); h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

for (const [, file] of SOUNDS) {
  if (!existsSync(path.join(bundle, file))) { console.error('missing in the bundle: ' + file); process.exit(1); }
}

const port = 9339;
const profile = mkdtempSync(path.join(tmpdir(), 'snpc-sounds-'));
const proc = spawn(chrome, ['--headless=new', '--disable-gpu', '--allow-file-access-from-files',
  `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, pathToFileURL(path.join(here, 'convert-sounds.html')).href], { stdio: 'ignore' });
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
const send = (method, params) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
for (let i = 0; i < 30; i++) {
  const r = await send('Runtime.evaluate', { expression: 'document.title', returnByValue: true });
  if (r.result?.result?.value === 'ready') break;
  await sleep(200);
}

mkdirSync(outDir, { recursive: true });
let total = 0, failed = 0;
for (const [name, file, startMs] of SOUNDS) {
  const url = pathToFileURL(path.join(bundle, file)).href;
  const r = await send('Runtime.evaluate', { expression: `convert(${JSON.stringify(url)}, ${startMs})`, awaitPromise: true, returnByValue: true });
  const value = r.result?.result?.value;
  if (!value) { console.error(`FAILED ${name}: ${JSON.stringify(r.result?.exceptionDetails?.exception?.description || r)}`); failed++; continue; }
  const info = JSON.parse(value);
  const data = wav(Buffer.from(info.b64, 'base64'), info.rate);
  writeFileSync(path.join(outDir, name + '.wav'), data);
  total += data.length;
  console.log(`${(name + '.wav').padEnd(16)} ${String(info.ms).padStart(4)} ms  ${String(data.length).padStart(6)} bytes  peak ${info.peak}`);
}
console.log(`total ${total} bytes in ${outDir}`);
ws.close(); proc.kill();
await sleep(500);
try { rmSync(profile, { recursive: true, force: true }); } catch {}
process.exit(failed ? 1 : 0);
