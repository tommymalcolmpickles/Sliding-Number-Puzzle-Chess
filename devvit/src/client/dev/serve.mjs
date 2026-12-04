// Serves the hub's dev pages and what they load (the root chess.css and assets/, the dev
// bundles) on http://127.0.0.1:8091. The repo's own server (tools/serve.mjs, port 8080) serves
// only the game, so the dev pages need this one. Gzips when asked, like a real CDN, so the
// splash's transfer size can be measured.
//   node devvit/src/client/dev/serve.mjs     then open http://127.0.0.1:8091/devvit/src/client/dev/hub.html
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const port = Number(process.env.PORT) || 8091;
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.map': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.json': 'application/json' };
const ALLOWED = [/^chess\.css$/, /^assets\//, /^devvit\/src\/client\/dev\/[^/]+\.html$/, /^devvit\/dev-dist\//];

http.createServer((req, res) => {
  let rel;
  try { rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/+/, ''); } catch { res.writeHead(400).end(); return; }
  const file = path.resolve(root, rel);
  const relPosix = path.relative(root, file).split(path.sep).join('/');
  if (!file.startsWith(root + path.sep) || relPosix.split('/').some(p => p.startsWith('.')) || !ALLOWED.some(rx => rx.test(relPosix))) {
    res.writeHead(404).end('Not found');
    return;
  }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404).end('Not found'); return; }
    const type = TYPES[path.extname(file)] || 'application/octet-stream';
    const gzip = /\bgzip\b/.test(req.headers['accept-encoding'] || '') && !/woff2|png/.test(type);
    const body = gzip ? zlib.gzipSync(data, { level: 9 }) : data;
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store', ...(gzip ? { 'Content-Encoding': 'gzip' } : {}) });
    res.end(body);
  });
}).listen(port, '127.0.0.1', () => console.log(`dev pages: http://127.0.0.1:${port}/devvit/src/client/dev/hub.html`));
