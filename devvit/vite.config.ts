// The build: @devvit/start's plugin reads devvit.json and builds both halves at once.
//   client: every post entrypoint (splash/index.html, game.html) from src/client into
//           dist/client, plus src/client/public/ (the synced game assets, npm run sync-assets)
//   server: src/server/index.ts into ONE CommonJS file, dist/server/index.cjs, with every
//           dependency bundled in (the server has no node_modules at run time)
// Run `npm run build`, not `vite build` alone: it first syncs the assets and makes game.html.
import { defineConfig } from 'vite';
import { devvit } from '@devvit/start/vite';

export default defineConfig({
  plugins: [devvit()],
  // The computer opponent runs in a module Worker (js/Bot.js); the worker imports the rules,
  // so it must be bundled as an ES module, not the default classic script.
  worker: { format: 'es' },
});
