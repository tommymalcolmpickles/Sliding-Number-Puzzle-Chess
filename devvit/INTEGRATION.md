# Wiring still to do (collected from each area's report)

Kept by the coordinator while the areas are built in parallel; each item is done when
`server/index.ts` (or the client) does it and a test covers it.

## Server

- [ ] **match** — `register` uses `realApi` (match/api.ts imports game/service.js and social).
  - createGame must send `matched` on BOTH players' user channels (contract says so; match relies on it for lobby seeks). Verify in game/service.ts.
  - `activeGamesOf` must include a live game as soon as `createGame` returns.
  - match uses social's `profileOf(deps, userId)` to mean "has used the app" (not in the contract).
  - Minute job: `cleanupMatchmaking(deps)`.
  - `onForgetUser(forgetMatchmaking)`.
  - `setMeParts`: `challengesOf`, `queueStateOf` from match/index.ts.
  - Optional: `touchSeeks(deps, userId)` on any request, so a live seek's maker counts as present.
  - Client: debounce lobby refetches (every change is broadcast on `lobby`).
  - No unblock endpoint yet.
- [ ] **social** — `register` calls `listen()` (adds the onGameEnded handler).
  - `setMeParts({ activeGamesOf: game, challengesOf: match, queueStateOf: match, dailyStateOf: daily })`.
  - `setGameReader(getGame)` from game/service.ts (else histories are empty).
  - `setExtraBoard('daily-puzzle' | 'daily-challenge' | ..., handler)` from daily's `boards` map.
  - `onForgetUser`: game must rewrite `g:<id>` for each id in `gameIds` to "[deleted]" and clear `u:<id>:active`; match: forgetMatchmaking; daily: `daily:u:<id>` and the day boards.
  - Game area: after `await emitGameEnded(...)`, read `ratingChangeOf(deps, gameId)` into the snapshot's `ratingChange`.
  - `/internal/cron/purge` (POST): `refreshBoards` then `purgeDeleted`. Daily; hourly if `purge:state.due` > 0.
  - Daily area awards via `award(deps, userId, id)`: `daily-puzzle`, `daily-challenge`, `daily-streak-3|7|30`.
  - `/api/me` `config` subset: add `dailyStart` if the client needs it.
  - `GET /api/games?before=` takes a game id (the previous page's `next`).
  - fair-play timing assumes `moveTimes` has one entry per action, White first.
- [ ] **game** — done; 46 tests, root npm test 264/264.
  - `register` from game/index.ts; minute job: `sweepDeadlines(deps)` (also re-announces `g:unfiled` ends after 5 min).
  - social: `setGameReader(getGame)`, `setMeParts({ activeGamesOf })`, `onForgetUser(forgetPlayer)` (forgetPlayer ends their games in progress and renames them "[deleted]").
  - Reads `ratingChangeOf` and `playerRef` from social directly (fine; import cycle game<->social? check build).
  - Confirmed: createGame sends `matched` on both user channels (service.ts:349).
  - Draw offers follow FIDE: the opponent's action declines; one offer per own turn (409 too-soon); offering against a pending offer = agree.
  - Promoting slide: during `status:'promo'`, code/ply/toMove are BEFORE the slide (toMove = the slider); `pending.slide` bare; `pending.moverPieces` when both colours promote.
  - Live: 60 s to make the first move (`firstMoveBy`) or the game aborts; correspondence too.
  - Errors on game routes are `{ error, game }`: the hub's client/api.ts drops `game` — the game client must use it on 409.
  - Rate limits/min: g-act 120, g-read 240, g-misc 30.
  - Gaps: no lag compensation; 'abandoned' never produced (running out of time is the rule).
- [ ] **daily / posts** — done; 57 tests; tsc clean at the time.
  - daily/index.ts `register` ALREADY wires: `hooks.award`, `setExtraBoard('daily-puzzle'|'daily-challenge')`, `setMeParts({ dailyStateOf })`, `onForgetUser(forgetDailyUser)`. posts/index.ts sets `hooks.getGame`. Don't wire twice; check setMeParts merges rather than replaces.
  - Menu route answers `{ showToast, navigateTo }` directly.
  - Extra endpoints: `/api/daily/puzzle/start|check|hint|solution`, `/api/daily/challenge/save`; `share/comment` takes `{ daily, day }` and an optional message.
  - Client MUST run the daily challenge's computer exactly as `CHALLENGE_LEVEL` in shared/daily.ts (depth 3, noise 0, no book/tables, `now: () => 0`), never let it offer/accept/claim draws, and save after each action.
  - Shapes differ from hub's assumptions: `DailyMeState`, `DailyBoardResponse` (`{ board, day, players, top, me, around }`), `PostData` superset → reconcile client/hub/types.ts.
  - **SECURITY: the Devvit client bundle must leave out the `daily` collection** from assets/puzzles.json (the answer trees are in it). Also the browser site's puzzles.json has them publicly — decide.
  - Data refresh: after `npm run puzzles`, run `node devvit/src/server/daily/data/build.mjs` (a test fails if stale).
  - Challenge score: a LONGER loss ranks above a shorter one (agent's call).
  - Who may share: anyone signed in, any finished game; 5 posts/day, 10 comments/day.
- [x] **scaffold** — done; 256 devvit tests, build OK, devvit.json valid (CLI's own parser), built game boots in Chrome with the worker, book and tables working.
  - index.ts already wires: setMeParts({activeGamesOf, challengesOf, queueStateOf}), setGameReader(getGame), onForgetUser(forgetMatchmaking), minute cron → sweepDeadlines + cleanupMatchmaking. daily wires its own hooks in its register (setMeParts merges: OK).
  - **NOT wired: `onForgetUser(forgetPlayer)` from game** → a deleted player's finished games keep their name. One line in index.ts.
  - Check the purge cron route exists (`/internal/cron/purge` → refreshBoards + purgeDeleted) and the daily cron route.
  - devvit.json has both `permissions.reddit.scope: "user"` and `asUser` (schema vs template disagree); `inline` left out; cron assumed UTC; `additionalSourceRoots: ["../js"]` unverified for publish.
  - The client must be served at the webview's root (worker and platform find assets by `import.meta.url`); else pass `assetBase`.
  - npm audit: 7 vulnerabilities in dependencies (2 low, 1 moderate, 4 high); look before release.
  - Client typecheck: 35 errors in hub's unfinished mock/dev files (re-check when hub reports).
  - `sliding-puzzle-chess/` (owner's template) is untracked and not ignored: keep it out of commits.

## Client

- [ ] **hub / splash** — done against the MOCK only; typechecks; splash 13.9 KB gzipped, first paint 80 ms local / ~500 ms slow 4G.
  - Game side: `const hub = mountHub(document.getElementById('hub'), createServices(), hooks); hub.handleIntent(readIntent())`. HubHooks: startOnline(gameId), startComputer, startLocal, openPuzzles, openDailyPuzzle(day), openDailyChallenge(day), openReplay(gameIdOrCode), openHowTo, openSettings, openLayouts?. Hub hides itself before a hook; game calls `hub.show()`. `html.hub-open` hides the page.
  - A match found during a computer game calls startOnline: the game must drop the computer game.
  - End of online game: `hub.gameOverActions({ game, userId, onRematch })` → place `.el`; call `actions.update(game, event, from)` on each game message.
  - Reconcile with the real server: /api/me shapes (activeGames: GameSnapshot[], queue: MatchState, challenges {incoming, outgoing}, config incl. offerComputerAfterSeconds/challengeMessages) — social's `config` subset; daily shapes (DailyMeState, DailyBoardResponse) vs hub/types.ts; leaderboard rows have no userId ("You" matched by name); mm poll 2 s vs server's 3 s suggestion; client api.ts drops `error.game` on 409.
  - Splash calls /api/me (touchUser) on every feed view → consider a light endpoint.
  - Not done: challenge-link share data isn't acted on; no mini boards in game lists; expand failure only toasts.
- [x] **root game** — done; root npm test 292/292; browser check clean in light and dark under a strict CSP (0 flashes).
  - Boot: serve the page markup, `bootGame({ platform, start: false })`, then `game.startOnline(session)`. Docs: js/platform/README.md, js/opponents/README.md, DEVELOPMENT.md "Hosts and online play".
  - Platform to provide: server-synced memory storage (localStorage is wiped per version), `assetBase`, `links` (page, gameLink: null, issues, footer), `interceptLinks: true` + `openExternal` → navigateTo, `share`, `online.start`, optional `colorScheme`.
  - Head script: game.html currently drops web-head.js → either include it or set data-layout + the layout link (with `data-layout-sheet`) ourselves.
  - Session: emit('snapshot', game, { event, from }) from realtime GameMessages; 'connection' events; requests resolve `{ game }`, refusals reject with Error(message) + `.snapshot` (from the 409 body's `game`).
  - `promo` sends `snap.ply` (excludes the pending slide) — matches the server.
  - Rematch: `game.on('rematch', { id })` → open the new game.
  - Static-site changes to release-note: default layout follows the device; fixed "resigning while the computer thinks resigned for the computer"; page hidden ≤ 1.5 s until the layout sheet loads.
  - Gaps: "Download all" (Blob) may not work in the webview; "saved in this browser" wording on every host; Game.js now ~1,535 lines.
- [ ] **Devvit platform + session for the game** (`src/client/game/main.ts`): NOT YET ASSIGNED. This is the piece that joins everything: platform (above), session over /api/game + realtime, the hub mounted with HubHooks, intents, end-card extras, daily puzzle/challenge play through the server, settings/progress sync.
