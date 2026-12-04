# Wiring: done, and what is left

Collected from each area's report while the areas were built in parallel, then joined in
`src/client/game/` (the expanded view's start-up). Each item is done when the code does it
and a test covers it.

## Done

- **Server hooks** (`src/server/index.ts` and each area's `register`): /api/me's parts
  (games, challenges, queue, daily), the game reader for histories, every forget handler
  (matchmaking, the daily area, and the game area's `forgetPlayer`, which ends a deleted
  player's games and renames them "[deleted]"), the minute cron (deadlines, matchmaking),
  the daily and purge crons, the daily area's achievements and boards.
- **The expanded view** (`src/client/game/main.ts`):
  - /api/me is asked once at the start; the player's settings and progress fill the game's
    storage before it starts, if they come within 2.5 s (applied when they come otherwise).
    The hub's first /api/me is the same request.
  - The Reddit platform for the game: storage synced with the server (`storage.ts`), assets
    from the webview's root, no game links (sharing is by post or comment), links opened
    through Reddit, "Play online" opening the hub.
  - Online games through `DevvitSession` (`session.ts`): the game's realtime channel, a sync
    on (re)connect, on coming back into view and every 8 s (live) or 60 s (correspondence);
    refusals carry the server's game (`ApiError.data.game`), which the page shows.
  - The hub mounted with its hooks; the splash's intent acted on; Home first in the game's
    Menu; leaving an online game asks first and returns to the hub; the end card offers New
    opponent and Home; a rematch opens the new game.
  - Daily puzzle and challenge played through the server (`daily.ts`); see below.
- **The daily puzzle**: the browser game's puzzles can be judged by the host
  (`js/Puzzles.js` `start(puzzle, { judge })`), so the answers stay on the server. Scored
  attempts use /step (resumed where they were left), practice uses /check; hints and the
  solution come from the server too.
- **The daily challenge**: the host runs the game (`game.startHosted`), the computer plays
  `CHALLENGE_LEVEL` exactly (`Bot` `exact`: no clock, no chance, no book or tables, no draws,
  no takebacks), the game is saved after every action and sent to be checked when it ends;
  the end card shows the server's verdict and rank.
- **The client's puzzles.json** leaves out the daily puzzles and their start date
  (`tools/sync-assets.mjs`).
- **The head script** (`js/platform/web-head.js`) is served at `/js/platform/` and sets the
  layout before the first paint; the synced storage writes through to localStorage for it.
- **Tests**: `src/client/game/game.test.ts` (storage, session), `online.test.ts` (two real
  games through the real /api/game routes and the client's real httpApi), root
  `tests/host-games.test.mjs` (judged puzzles, the host's game, the exact level).
  `tools/check-client.mjs` boots the built page in Chrome.

## Left

- **Playtest on Reddit** (`npx devvit login`, then `npm run dev`): the first run against the
  real platform. Things only a real run can show: Devvit's context and realtime in the
  webview, `requestExpandedMode` from the splash, posts and comments as the user (needs the
  `userGeneratedContent` review), the cron times (assumed UTC), `additionalSourceRoots`.
- Two-player realtime outside the tests: the online test delivers the server's messages
  directly; the real channel is only exercised in a playtest.
- The hub's leaderboard rows have no user id ("You" is matched by name).
- The hub's matchmaking poll is every 2 s; the server suggests 3 s.
- The splash calls /api/me on every feed view: a lighter endpoint would cost less.
- Not done: a challenge link's share data isn't acted on; no mini boards in game lists; an
  expanded-mode failure only shows a toast.
- "Download all" (Past games) may not work in the webview; "saved in this browser" wording.
- npm audit: 7 warnings, all inside Reddit's `devvit` command-line tool (a developer tool,
  not shipped in the app). Its own update must fix them; `npm audit fix --force` would
  install an ancient `devvit@1.0.0` and must not be run.
