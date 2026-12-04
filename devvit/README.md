# Sliding Number Puzzle Chess on Reddit

The Reddit version of the game, built with Devvit Web. The browser game at the repo root
(`index.html`, `chess.css`, `js/`, `assets/`) is the single source of the game: this folder
bundles it as the app's client and adds a server (online play, ratings, daily puzzles).
`DESIGN.md` is the build contract: decisions, platform facts, layout, Redis keys and the API.

Everything below runs inside `devvit/`. You need Node 24 and the Devvit CLI (`npm install -g
devvit`, or use the copy this folder installs through `npx devvit`).

## Install

```
cd devvit
npm install
```

## Test

```
npm test              # vitest, with in-memory fakes, no Reddit needed: the server, and the
                      # client's joins to it (two real games play through the real routes)
npm run typecheck     # TypeScript: server, client and build config
```

The root's own tests (`npm test` at the repo root) are separate and unchanged.

## Build

```
npm run build
```

This does three things:

1. `npm run sync-assets` copies the root `assets/` (all but `demo.gif` and `preview.png`),
   `chess.css` and the head script (`js/platform/web-head.js`) into `src/client/public/`,
   which Vite copies as-is into the build. Its `puzzles.json` leaves out the daily puzzles:
   their answers stay on the server.
2. `npm run game-html` makes `src/client/game.html` (the full-screen game) from the root
   `index.html`. Edit the root file, never the generated one.
3. `vite build` builds both halves with Devvit's Vite plugin (`@devvit/start`):
   - `dist/client/`: `splash/index.html` (the view in the feed), `game.html`, their scripts,
     the computer's Web Worker (`assets/worker-*.js`) and the synced assets;
   - `dist/server/index.cjs`: the whole server in one CommonJS file.

Both of these generated folders and `node_modules/` are git-ignored.

Checks after a build:

```
npm run check-config  # devvit.json against Devvit's schema, and every entry file exists
npm run check-client  # opens the built game.html in headless Chrome: no errors, the computer
                      # answers, the worker fetches its opening book and endgame tables
npm run check         # typecheck + test + build + check-config, in one go
```

`check-client` looks for Chrome at `C:/Program Files/Google/Chrome/Application/chrome.exe`;
give another path as its first argument (`node tools/check-client.mjs <chrome path>`).

## Try it on Reddit (playtest)

1. Log in once: `npx devvit login` (opens a browser to authorise the CLI).
2. The test subreddit is `dev.subreddit` in `devvit.json` (now `mydevvitsandbox`). Change it
   there if you use another one (you must moderate it). Nothing in the code names a
   subreddit: the server always uses the one it is running in.
3. `npm run dev` (that is `devvit playtest`). It builds, uploads a test version, installs it in
   the test subreddit and rebuilds on every change. It prints a link to the subreddit.
4. In the subreddit, open the mod menu (the subreddit's "..." menu) and choose
   **Sliding Chess: create the hub post**. Installing the app also creates one.
5. Stop with Ctrl+C. Playtest versions are private to you.

## Upload and publish

```
npx devvit upload     # a new private version of the app (runs the build first)
npx devvit publish    # submits it for Reddit's review, needed before others can install it
```

The app's name in `devvit.json` (`sliding-puzzle-chess`) must match the app registered on
developers.reddit.com.

## Settings for moderators

Moderators of the subreddit change these in the app's settings (Mod tools > Installed apps):
challenge messages on or off, messages per player per day, minimum account age for ranked
games, how long the queue waits before offering the computer, and the first day of the daily
puzzle. The server reads them at most every 30 seconds (`src/server/core/config.ts`).

## Folders

```
devvit.json            the app: entry points, server, permissions, schedule, menu, settings
vite.config.ts         the build (Devvit's Vite plugin); vitest.config.ts: the tests
tsconfig.json          server + shared code; src/client/tsconfig.json: the browser code
tools/                 sync-assets, build-game-html, check-config, check-client
src/server/index.ts    the server: wires the real Devvit services and registers every area
src/server/testing/    in-memory Redis, realtime, Reddit and scheduler for the tests
src/client/            splash/ (feed view), hub/ (online screens), game/ (full-screen game:
                       main.ts starts it; storage.ts, session.ts and daily.ts join it to
                       the server)
src/shared/            types used by both sides
```
