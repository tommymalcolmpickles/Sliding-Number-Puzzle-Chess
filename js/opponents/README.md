# Opponents: who the other player is

A game has one opponent at a time, `game.opponent`:

| Kind | Class | Who plays | `game.localSide` |
| --- | --- | --- | --- |
| `local` | `Local.js` | nobody else: two players share the device | `null` (both sides) |
| `bot` | `../Bot.js` | the computer, in a Web Worker | the human's side |
| `remote` | `Remote.js` | someone on another device, refereed by a server | the player's side, or `null` for a spectator |

`game.opponent` is the remote one while `game.remote` is set (`startOnline`), else the
computer while `game.bot.active`, else the local one. The rest of the game asks it, rather
than checking which kind it is.

## The interface

Every opponent has these (see `Local.js` for the simplest answers):

| Member | Meaning |
| --- | --- |
| `kind` | `'local'`, `'bot'` or `'remote'` |
| `localSide` | the side played on this device, or `null` |
| `busy` | the board waits (the computer thinking, a slide from the server gliding in) |
| `canTakeBack` | Take back is allowed (not online) |
| `mayResign` | Resign and Offer draw are allowed now (online: either player, on either turn; never a spectator) |
| `mayAct(side)` | may the player here act for `side`: move, slide, the Move/Slide switch, typed moves, claims. The input gate: every control asks `game.mayAct(game.toMove)` |
| `sideName(side)` | the side in words: "White", or a player's name online |
| `label(side)` | the player's label beside the board |
| `modeLabel` | the top bar's label: "Local · 2 players", "vs computer · Club", "Live · 5+5 · rated" |
| `turnText(side, mode)` | the status line while `side` is to move: "White to move", "Club is thinking…", "Your move" |
| `nudgeText()` | said when a piece of the wrong side is tapped (only the local one says "two players, one device") |
| `wake()` | after a game starts or resumes (the computer moves if it is its turn) |
| `afterAction(played, mover, before)` | after every action on the board (the computer's turn; online, the player's own action is sent) |
| `promoteFor({ options, pawns, mover, ownPieces })` | the player's slide promotes the opponent's pawn: returns the chosen action, or `null` if the choice comes later (online) |
| `offerDraw()` | the player offers a draw |
| `archiveNames()` | `{ white, black, mode }` for Past games, or `null` to keep nothing |
| `outcome()` | `'win'`, `'loss'`, `'draw'` or `null`, for the end sound (`AudioManager.playEnd`) |

`Remote` adds `rating(side)` and `avatar(side)` for the players' rows (`js/PlayerRows.js`).

## Online: the host's session

The host (the Reddit app) connects to its server and hands the game a session:

```js
const remote = game.startOnline(session);   // the board follows the server from now on
game.leaveOnline();                        // stop following; the board stays, not playable
```

### The session

| Member | |
| --- | --- |
| `snapshot` | the newest `GameSnapshot` the host has, or `null` (shown at once by `startOnline`) |
| `side` | `'w'`, `'b'`, or `null` for a spectator |
| `on('snapshot', fn)` | `fn(snapshot, info)` for every snapshot from the server (the realtime channel, a sync after reconnecting...). `info` is `{ event, from }` when the host knows why it was sent (the `GameMessage`'s `event`, `from`). Returns an unsubscribe function |
| `on('connection', fn)` | `fn({ connected })` or `fn(true/false)` when the line to the server drops or returns |
| `action(ply, code)` | the player's action. `ply`: how many actions were played before it. `code`: `moverCode()` of `js/rules/online.js` (a promoting slide carries only the mover's own pieces; the bare slide if none) |
| `promo(ply, pieces)` | the pawn owner's choice after a promoting slide (`'n'`, or `'qn'` for two pawns) |
| `resign()`, `abort()` | |
| `draw(action, kind?)` | `'offer'`, `'accept'`, `'decline'`, or `'claim'` with `'threefold'` or `'fifty'` |
| `rematch(action)` | `'offer'`, `'accept'`, `'decline'` |

Every request returns a promise. It may resolve with `{ game: snapshot }` (or the snapshot
itself), which is shown like any other. It rejects when the server refuses: the error's
`message` is shown to the player as it is (write it for players), and its `snapshot`, if
any, is the game as the server has it.

`FakeSession.js` is a complete session with a server in memory that referees with the real
rules: `tests/remote-play.test.mjs` plays whole games through it, two Games against each
other, and a spectator.

### What the game does with snapshots (`Remote.js`)

- The newest wins: a snapshot whose `v` is not above the one shown is ignored (repeats,
  late arrivals).
- The game is rebuilt from `code` (`decodeGame`). Exactly one action further than the board:
  that action is played as if tapped, with its animation and sound. Anything else: the board
  jumps there.
- The player's own action is shown at once and sent. Until the answer comes, a snapshot that
  doesn't have it yet doesn't take it back; a refusal does (with the server's message).
- `status: 'promo'`: the slide is shown with the pawn on its last rank. If `pending.chooser`
  is the player here, the promotion dialog asks them, even on the other player's turn, and
  the answer goes to `promo()`. Nobody acts on the board meanwhile. The snapshot's `code`
  must not include the pending slide, and `pending.slide` is the bare slide code. If the
  server also gives `pending.moverPieces` (the slider's own letters), the chooser's answer
  shows at once; without it, it shows when the server confirms.
- `status: 'over'`: the result comes from the code (`tw`, `tb`, `td`, `x` and the older
  endings), or from `result` and `termination` if the code has no ending. Titles: "bob
  resigned: alice wins", "alice ran out of time: bob wins", "Draw: alice ran out of time"
  (the other side can't mate), "Game aborted"; `termination: 'abandoned'` says "left the
  game".
- Clocks (`js/ClockView.js`): counted down from `clock`, `clockAt` and `running`, corrected
  by the server's `now`. Live: "4:05", tenths under 10 s, low under 20 s. Correspondence:
  "2 days 4 hours" for the side to move, "3 days a move" for the other, low under 12 hours.
- `drawOffer`: the opponent's offer is put to the player once as a card (Accept, Decline)
  and stays in the Menu; the player's own shows as "Draw offered" in the status line. A
  decline (`info.event === 'draw-declined'`) is said in a toast.
- `ratingChange`: shown on the end card ("Your rating: 1200 → 1208 (+8)").
- Rematch: the end card's Rematch calls `rematch('offer')`. The other player sees the offer
  when a snapshot arrives with `info = { event: 'rematch-offer', from }` (or a
  `rematchOffer: 'w' | 'b'` field, if the host adds one). When `rematch` (the new game's id)
  appears, the game emits `'rematch'`: the host opens the new game.
- Online, there is no Take back, no saving of the game as this device's own, no Puzzles or
  Past games in the Menu, and looking back over the moves is only looking: the next
  snapshot brings the board back. Before both players have moved, the Menu offers "Abort
  game".

### Hooks for the host

```js
game.on('new-game-request', ({ snapshot }) => ...)  // New game pressed while online: the host decides
game.on('rematch', ({ id, snapshot }) => ...)        // a rematch was agreed: open game `id`
game.on('over', ({ snapshot }) => ...)               // the online game has ended
game.on('left', () => ...)                           // the online game was left
game.on('game-end', ({ result }) => ...)             // any game ended on this device
game.customizeMenu((items, context) => items)        // add, remove or replace Menu items (js/Menu.js)
game.endCardExtras = () => [element, ...]            // more on the end card (share buttons...)
```

With no `new-game-request` listener, New game asks "Leave this game?" and then shows the
New game card.
