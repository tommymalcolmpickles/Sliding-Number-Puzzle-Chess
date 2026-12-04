# Sliding Number Puzzle Chess on Reddit: the build contract

This file is the contract between the people (and agents) building the Devvit Web version in
parallel. If your area needs something another area owns, code against what is written here
and say so in your report; don't edit another area's files.

## What we are building

The browser game (repo root: `index.html`, `chess.css`, `js/`, `assets/`) stays a static page
with no build step. `devvit/` is a Devvit Web app (devvit 0.15.x) that bundles the same game
code as its client and adds a server. It is installed in ONE subreddit.

Decided with the owner (2026-12-03):
- **Inline view = a splash screen** that gets a player into a game fast. Tap-only, no
  scrolling, loads in under a second. Every button opens expanded mode (must be called
  synchronously from the click). There is always a plain "Open full screen" button.
- **Play modes:** live games with clocks (both online, realtime channel) AND correspondence
  games (days per move). Plus everything the browser game has: two players on one device,
  the computer (client-side Web Worker), puzzles.
- **Challenges:** any Reddit user by name. The invite always exists as an in-app challenge
  (shown on their splash and hub) and as a share link the challenger can send themselves; if
  `config.challengeMessages` is on, the app account also sends ONE private message with the
  link (rate-limited per sender, never repeated to someone who declined or blocked).
- **Matchmaking:** live queue per time control; the rating window widens the longer you wait;
  after `config.offerComputerAfterSeconds` the client offers an unrated computer game while
  the search goes on; an **open challenge board** (lobby) lists seeks anyone can accept later
  (a seek accepted after its maker left becomes a correspondence game if the maker allowed it).
  Must behave well with 2 players online and with 2,000.
- **Ranked:** open to every account. Elo, separate pools for live and correspondence,
  provisional for the first 10 rated games in a pool (K=40, then K=24, K=16 from 2000 up),
  start 1200. Provisional players are left off the top of the leaderboards. Fair-play signals
  recorded in the background (no automatic bans).
- **Every game is recorded** in Redis for analysis: the game code, players, ratings, result,
  how it ended, time per action.
- **Daily:** each day (00:00 UTC) the app posts the day's puzzle and a daily challenge (a
  fixed position to play out against the computer); leaderboards and streaks for both.
- **Social:** leaderboards (live, correspondence, daily, puzzles), achievements, profiles
  with game history, sharing a finished game as a new post (as the user, inline preview of
  the final position, replay in expanded mode) or as a comment.
- **Default look:** follow the device (Studio in light mode, Midnight glass in dark); all six
  layouts stay selectable.
- **No free-text chat** (Devvit rules). No external servers.

## Platform facts that shape the code (verified 2026-12-03)

- Server: serverless Node, each request <= 30 s, 4 MB in, 10 MB out, no websockets or
  streaming, no `fs`. Bundle is CommonJS. Client reaches it with `fetch('/api/...')`.
  Scheduler, triggers and menu actions call `/internal/...`. **`/api/` is not private:
  every endpoint authorises the caller from `context.userId`, never from the request body.**
- Realtime: ONLY the server can send (`realtime.send(channel, json)`); clients subscribe
  (`connectRealtime`). No ordering, replay or presence guarantees: Redis is the truth, every
  message carries the whole snapshot with a version `v`, clients resync on connect and poll
  `/api/game/:id/sync` as a fallback. Channel names: `[A-Za-z0-9_]` only. 100 messages/s per
  installation, so never broadcast per-second clock ticks.
- Redis: strings, hashes, sorted sets, bitfields, expire, transactions
  (`watch` -> `multi` -> `exec`). No lists, sets, scan, pipelining, pub/sub, Lua. 20
  concurrent transactions, 5 s exec timeout, zRange by score <= 1000 items. 5 GB when
  published. Data is per subreddit installation.
- Scheduler: <= 10 recurring jobs; one-off `runJob` <= 60/min. Don't schedule a job per game:
  one sweep job per minute handles all deadlines.
- localStorage is wiped on every app version: settings, progress and games live in Redis by
  user id; localStorage is only a cache. Logged-out visitors can play offline modes only.
- Inline view: no scroll traps (`touch-action: none`, wheel/touchmove preventDefault on the
  page are rejected), audio only after a tap, mute on `visibilitychange`.
- No inline `<script>`; no `document.write`; no `alert`/popups; external links only through
  `navigateTo` (shows a confirmation).
- Posts: `reddit.submitCustomPost({ entry, postData (<= 2 KB JSON), runAs, userGeneratedContent })`.
  `runAs: 'USER'` needs approval and falls back to the app account in playtest.
- Private messages are sent by the app account; rules forbid unsolicited or repeated ones.
- Push notifications are a gated beta: not used. "Your turn" is shown in the app; nothing else.
- Account deletion: no trigger. A daily job checks stored users still exist and removes
  everything about those who don't (rules: within 30 days).

## Layout of `devvit/`

```
devvit/
  devvit.json  package.json  vite configs        (owner: scaffold)
  DESIGN.md                                     (this file)
  src/shared/      types used by both sides: game.ts (written), one file per area
  src/server/
    index.ts       creates the app, wires real deps, registers every area  (scaffold)
    core/          deps.ts, events.ts (written), config.ts, http.ts, ids.ts (scaffold)
    testing/       fakes.ts: in-memory Redis/realtime/reddit/scheduler, makeDeps() (scaffold)
    game/          referee, clocks, game store, realtime, timeouts sweep      (area: game)
    match/         live queue, lobby seeks, challenges, rematch pairing       (area: match)
    social/        users/profiles, Elo, leaderboards, achievements, history, fair play, purge (area: social)
    daily/         daily puzzle and daily challenge, their boards and streaks (area: daily)
    posts/         hub post, daily posts, shared-game posts and comments, menu actions, install trigger (area: daily)
  src/client/
    splash/        the inline view                                          (area: hub)
    hub/           screens outside a game: home, play online, lobby, challenges, leaderboards, profile, achievements, daily (area: hub)
    game/          the expanded game: boots the root game code with the Devvit platform and the remote opponent (area: online-client, later)
    api.ts         typed fetch wrapper + realtime subscription helper        (area: hub)
```

The root game code is imported by relative path from `devvit/src` (e.g.
`../../../js/rules/match.js`); the rules are plain ES modules with no dependencies.

## Server conventions

- Every area exports `register(app: Hono, deps: () => Deps, ctx: (c) => Ctx)` from its
  `index.ts` and keeps its logic in plain async functions `(deps: Deps, ctx: Ctx, input)`
  that the tests call directly with `makeDeps()` from `testing/fakes.ts`. No area imports
  `@devvit/web/server` (only `server/index.ts` does).
- Time only from `deps.now()`, randomness only from `deps.random()`.
- Errors: `throw new ApiError(status, code, message)` (core/deps.ts); `http.ts` turns it into
  `{ error: { code, message } }`. Messages are shown to players: plain, short English.
- Any change that reads then writes shared state uses `watch`/`multi`/`exec` with a small
  retry loop (helper `withRetry` in core/http.ts or your own): two requests can and will race
  (both players acting at once, two people accepting one seek, the sweep and a move).
- Validate every input (types, lengths, enums). Rate-limit writes per user with a counter key
  that expires (helper `rateLimit(deps, userId, name, max, seconds)` in core).
- Ids: `newId(deps)` in core/ids.ts gives 10 characters of `[a-z0-9]`.
- Tests: vitest, files `*.test.ts` beside the code. Cover the races and the unhappy paths.

## Redis keys (owner in brackets; others read through the owner's functions, not the key)

```
g:<id>                 hash   the game (GameSnapshot fields + moveTimes, source)          [game]
g:active               zset   gameId -> deadline ms (when the running clock runs out)     [game]
g:done                 zset   gameId -> endedAt (every finished game, for analysis)       [game]
u:<userId>             hash   name, firstSeen, lastSeen, settings (JSON), progress (JSON) [social]
u:<userId>:active      zset   gameId -> last change ms (games in progress)                [game]
u:<userId>:games       zset   gameId -> endedAt (history)                                 [social]
names                  hash   lowercased username -> userId                               [social]
users                  zset   userId -> lastSeen (the purge job walks this)               [social]
r:<pool>               zset   userId -> rating, pool = live | corr (everyone rated)       [social]
lb:<pool>              zset   userId -> rating, established players only                  [social]
st:<userId>            hash   counters: games, wins, losses, draws per pool, streaks...   [social]
ach:<userId>           hash   achievementId -> unlockedAt                                 [social]
fp:<userId>            hash   fair-play signals                                           [social]
mm:<tc>:<rated>        zset   userId -> joinedAt (live queue)                             [match]
mm:t:<userId>          hash   the queue ticket (rating, tc, rated, joinedAt, lastSeen)    [match]
seeks                  zset   seekId -> createdAt (open challenge board)                  [match]
seek:<id>              hash                                                               [match]
ch:<id>                hash   a challenge                                                 [match]
u:<userId>:ch          zset   challengeId -> createdAt (incoming and outgoing)            [match]
daily:<yyyy-mm-dd>     hash   puzzleId, challengeId, post ids                             [daily]
daily:<day>:p          zset   userId -> puzzle score                                      [daily]
daily:<day>:c          zset   userId -> challenge score                                   [daily]
daily:u:<userId>       hash   per-day results, streak (bitfield or fields)                [daily]
post:<postId>          hash   what a post is: kind (hub|daily|share), day or gameId       [daily]
rl:<name>:<userId>     string rate-limit counters (expire)                                [core]
```

## Functions other areas call (signatures are the contract)

```ts
// game/service.ts  [game]
createGame(deps, spec: GameSpec): Promise<GameSnapshot>        // draws gap and colours, stores, indexes, sends 'start' + user 'matched'
getGame(deps, id): Promise<GameSnapshot | undefined>
activeGamesOf(deps, userId): Promise<GameSnapshot[]>
sweepDeadlines(deps): Promise<number>                         // ends games whose clock ran out; called by the per-minute job

// social/users.ts  [social]
touchUser(deps, ctx): Promise<Profile>                        // creates/updates u:<id>, names, users; call on every /api/me
playerRef(deps, userId, mode): Promise<PlayerRef>             // name + rating + provisional for a pool
findUserByName(deps, username): Promise<{ id, name } | undefined>   // known players first, then reddit.getUserByUsername
ratingOf(deps, userId, mode): Promise<{ rating, provisional, games }>
// social listens to onGameEnded (core/events.ts) to rate, count, award and file the game.

// match/* [match] calls createGame and playerRef. daily/* and posts/* call getGame.
```

## HTTP API (all JSON; `GET` unless marked)

```
/api/me                         -> { user, ratings, activeGames, challenges, daily, settings, config }   [social; aggregates]
PUT  /api/me/settings           { settings }                                                              [social]
PUT  /api/me/progress           { puzzles, coachSeen, ... }  (what the browser kept in localStorage)      [social]
POST /api/me/forget             delete everything stored about me                                        [social]

POST /api/mm/join               { tc, rated } -> { state: 'queued' | 'matched', gameId?, waited, window } [match]
POST /api/mm/poll               heartbeat while searching -> same shape (+ offerComputer: true once due)  [match]
POST /api/mm/leave                                                                                       [match]
GET  /api/lobby                 -> { seeks: [...] }                                                       [match]
POST /api/lobby/seek            { mode, tc, rated, allowCorr } -> { seek }                                [match]
POST /api/lobby/accept          { seekId } -> { gameId }                                                  [match]
POST /api/lobby/cancel          { seekId }                                                               [match]
POST /api/challenge             { username, mode, tc, rated, color: 'w'|'b'|'random' } -> { challenge, share: { text, data } } [match]
POST /api/challenge/accept      { id } -> { gameId }                                                      [match]
POST /api/challenge/decline     { id, block?: boolean }                                                   [match]
POST /api/challenge/cancel      { id }                                                                   [match]

GET  /api/game/:id              -> { game: GameSnapshot }   (anyone may watch)                             [game]
POST /api/game/:id/sync         { v } -> { game } (also applies a due timeout)                            [game]
POST /api/game/:id/action       { ply, code } code = actionCode(action) of js/rules/core.js, e.g. 'e2e4', 'e7e8q', '@e5e3' [game]
POST /api/game/:id/promo        { ply, pieces: 'q' | 'qn'... }  the pawn owner's choice after a promoting slide       [game]
POST /api/game/:id/resign                                                                                [game]
POST /api/game/:id/abort        (before each side has moved)                                             [game]
POST /api/game/:id/draw         { action: 'offer' | 'accept' | 'decline' | 'claim', kind? }               [game]
POST /api/game/:id/rematch      { action: 'offer' | 'accept' | 'decline' } -> { gameId? }                 [game]

GET  /api/leaderboard           ?board=live|corr|daily-puzzle|daily-challenge|puzzles&day=&around=1       [social + daily]
GET  /api/profile/:username     -> { profile, ratings, stats, achievements, recentGames }                [social]
GET  /api/games                 ?user=&before=&limit= -> { games: GameSummary-ish[] }                    [social]
GET  /api/achievements          -> { all: [...definitions], mine: {...} }                                [social]

GET  /api/daily                 -> { day, puzzle: {...state}, challenge: {...state}, streaks }            [daily]
POST /api/daily/puzzle/step     { day, step, action } -> the reply and whether it was right (the server holds the answer tree) [daily]
POST /api/daily/challenge/start { day } / POST /api/daily/challenge/finish { day, code }  (the game code is replayed and checked) [daily]
POST /api/share/post            { gameId, title? } -> { postId, url }   (runAs USER)                      [daily/posts]
POST /api/share/comment         { gameId, postId? } -> { commentId, url }                                [daily/posts]

/internal/cron/minute           sweepDeadlines, queue and seek clean-up                                  [scaffold wires; game + match provide the functions]
/internal/cron/daily            make the day's posts, roll streaks                                       [daily]
/internal/cron/purge            remove deleted accounts                                                  [social]
/internal/menu/create-hub       moderator menu: create the hub post                                      [daily/posts]
/internal/triggers/install      create the first hub post                                                [daily/posts]
```

## The referee (area: game), in short

- A game is stored as its code (`encodeGame`) plus bookkeeping. To act: load `g:<id>` under
  `watch`, rebuild with `decodeGame`, check the caller is the side to move and `ply` matches,
  find the legal action whose `actionCode` equals `code`, play it, settle clocks, store,
  `exec`, then send the snapshot on the game channel (and `your-turn` on the other player's
  user channel). A repeated request with the same `ply` and `code` returns the current
  snapshot (idempotent), anything else stale is `409 stale` with the snapshot.
- **A promoting slide:** when a slide carries a pawn to its last rank, its OWNER chooses the
  piece, even on the opponent's turn. The mover's action is the bare slide; the server
  stores it as pending (`status: 'promo'`), runs the OWNER's clock, and waits for
  `/promo` from the owner (several pawns: one letter each, in the order of `pending.squares`).
  If the mover owns every promoting pawn, they send the choice with the action and nothing
  is pending. Helpers for this live in `js/rules/online.js` (area: rules).
- **Clocks:** live = total time + increment, the clock starts after each side's first move
  (aborting before that costs nothing); a deadline is `clockAt + clock[running]`. Correspondence
  = `d<N>` days per move, no banked time. Timeouts are applied lazily by any request that
  touches the game and by the minute sweep. Timeout loses, unless the other side has no way
  to mate (then a draw).
- **Leaving a live game:** no presence. A player whose clock runs out loses; that is the
  whole abandonment rule for now.
- Draw offers: one pending at a time, cleared by the offerer's next action; claims
  (`threefold`, `fifty`) only by the side to move, checked with `Match.claims()`.
- New endings need codes in the game code: `tw`/`tb` (White/Black lost on time), `td`
  (timeout, drawn), `x` (aborted) (area: rules).
