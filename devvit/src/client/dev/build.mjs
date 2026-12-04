// Bundles the dev pages (and the real splash, to measure it) into devvit/dev-dist/ with
// esbuild, fetched by npx so devvit/package.json needn't list it. The repo's static server
// then serves them: http://localhost:8080/devvit/src/client/dev/hub.html
//
//   node devvit/src/client/dev/build.mjs            build once
//   node devvit/src/client/dev/build.mjs --watch    rebuild on change
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { readFileSync, existsSync } from 'node:fs';

const devvit = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const watch = process.argv.includes('--watch');
const ESBUILD = 'esbuild@0.25.10';
const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';
const run = (args, opts = {}) => (watch && opts.watch !== false
  ? spawn(npx, ['--yes', ESBUILD, ...args, '--watch'], { cwd: devvit, stdio: 'inherit', shell: process.platform === 'win32' })
  : execFileSync(npx, ['--yes', ESBUILD, ...args], { cwd: devvit, stdio: 'inherit', shell: process.platform === 'win32' }));

const common = ['--bundle', '--format=esm', '--target=es2022', '--log-level=warning'];
// The dev pages: Reddit's client package replaced by a stub
run([...common, '--sourcemap', 'src/client/dev/hub.ts', 'src/client/dev/splash.ts', '--outdir=dev-dist',
  '--alias:@devvit/web/client=./src/client/mock/devvit-client.ts']);

// The real splash, minified as production would be, to measure what the feed loads
if (!watch) {
  const real = existsSync(path.join(devvit, 'node_modules/@devvit/web/client'));
  run([...common, '--minify', 'src/client/splash/main.ts', '--outdir=dev-dist/splash-real',
    ...(real ? [] : ['--alias:@devvit/web/client=./src/client/mock/devvit-client.ts'])], { watch: false });
  const size = f => { const b = readFileSync(path.join(devvit, 'dev-dist/splash-real', f)); return { raw: b.length, gzip: gzipSync(b, { level: 9 }).length }; };
  const html = readFileSync(path.join(devvit, 'src/client/splash/index.html'));
  const js = size('main.js'), css = size('main.css');
  const total = { raw: js.raw + css.raw + html.length, gzip: js.gzip + css.gzip + gzipSync(html).length };
  console.log(`splash (real, minified${real ? '' : ', Devvit stub'}): js ${js.raw} B (${js.gzip} gz), css ${css.raw} B (${css.gzip} gz), total ${total.raw} B (${total.gzip} gz)`);
}
