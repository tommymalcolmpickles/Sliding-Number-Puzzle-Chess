// A tiny local web server for playing the game on this computer.
// The game is a static page, but browsers refuse to load its JavaScript modules from a
// file:// address, so it needs to be served over http.
//
//   node tools/serve.mjs          then open http://localhost:8080
//   PORT=3000 node tools/serve.mjs
//   HOST=0.0.0.0 node tools/serve.mjs   lets other devices on your network open it
//
// It has no dependencies and serves only the files the game needs. Unless HOST is set,
// it listens on this computer only (127.0.0.1).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = Number(process.env.PORT) || 8080;
// Set HOST=0.0.0.0 to let a phone on the same Wi-Fi open the page (for the speed test in
// tools/bot-spike.html), and stop the server afterwards.
const host = process.env.HOST || '127.0.0.1';
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
  '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.mp3': 'audio/mpeg', '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};
// Only the game itself is served: not the audits, the design notes, git data or dotfiles.
const ALLOWED = [/^index\.html$/, /^chess\.css$/, /^favicon\.[a-z]+$/, /^js\//, /^assets\//, /^LICENSES\//, /^LICENSE$/,
  /^tools\/bot-spike[a-z-]*\.(html|mjs)$/]; // the bot speed test page

http.createServer((req, res) => {
  let rel;
  try { rel = decodeURIComponent(new URL(req.url, 'http://localhost').pathname).replace(/^\/+/, '') || 'index.html'; }
  catch { res.writeHead(400).end('Bad request'); return; }
  const file = path.resolve(root, rel);
  const inside = file === root || file.startsWith(root + path.sep);
  const relPosix = path.relative(root, file).split(path.sep).join('/');
  if (!inside || relPosix.split('/').some(part => part.startsWith('.')) || !ALLOWED.some(rx => rx.test(relPosix))) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not found');
    return;
  }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not found'); return; }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(data);
  });
}).listen(port, host, () => {
  console.log(`Sliding Number Puzzle Chess is running at http://localhost:${port}`);
  if (host !== '127.0.0.1') console.log(`Other devices on this network can reach it too (HOST=${host}). Stop the server when you are done.`);
  console.log('Press Ctrl+C to stop.');
});
