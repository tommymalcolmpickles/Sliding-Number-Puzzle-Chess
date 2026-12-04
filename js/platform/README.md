# The platform: where the game runs

The game asks the place it runs for a few things: where to keep a player's data, where its
files are, how links and sharing work, and what else the host can do (sign-in, online
play). All of that is one object, the platform, given to the game when it is made:

```js
import Game from '../Game.js';
const game = new Game(elements, { platform });   // default: the open web (web.js)
```

or, for a whole page laid out like `index.html`, through the shared start-up in
`js/boot.js`:

```js
import { bootGame, whenReady } from '../boot.js';
whenReady(() => bootGame({ platform, start: false }));   // start: false if the host opens the game itself
```

## Files

| File | What it is |
| --- | --- |
| `platform.js` | `definePlatform(p)`: fills in what a host leaves out with safe defaults. Also `deviceColorScheme()` and `clipboardCopy()`. |
| `web.js` | The open web, as the static site has always behaved. The only module that touches `localStorage`. |
| `web-head.js` | A plain script for the page's `<head>`: links the chosen layout's stylesheet before the first paint (no Classic flash), hiding the page until it loads or 1.5 s pass. Web only: it reads `localStorage`. |
| `memory.js` | Storage and a whole platform kept in memory: for tests, and a starting point for a host whose real storage is on its server. Never touches `localStorage`. |

## Members

Only `storage` is required; `definePlatform` gives every other member a default.

| Member | Type | Default | Web |
| --- | --- | --- | --- |
| `id` | string | `'custom'` | `'web'` |
| `storage` | `{ get(key), set(key, value), remove(key), keys()? }`, values are strings | required | `localStorage` under `snpc.` |
| `assetBase` | URL of the folder holding `assets/` | the folder above `js/` | same |
| `asset(path)` | `'assets/puzzles.json'` to a full URL | `new URL(path, assetBase)` | same |
| `colorScheme()` | `'light'`, `'dark'` or `null` | the device's `prefers-color-scheme` | same |
| `links.page` | the game's public address, for shared texts (`''`: none) | `''` | the GitHub Pages address |
| `links.gameLink(code)` | a link that replays a game, or `null` for none | `null` | `<this page>#g=<code>` |
| `links.issues` | where bug reports go (a GitHub "new issue" URL), or `null` | `null` | the repository's issues |
| `links.footer` | `[{ label, href }]` to replace the footer's links, or `null` | `null` | `null` (the page's own) |
| `startLink()` | what the page was opened for: `{ game: code }`, `{ puzzles: 'daily' \| 'home' }` or `null` | `() => null` | from the address's `#g=`, `#daily`, `#puzzles` |
| `clearLink()` | forget that link (after leaving a shared game) | nothing | `history.replaceState` |
| `onLink(fn)` | call `fn(link)` when a new link arrives; returns an unsubscribe | nothing | `hashchange` |
| `query(name)` | a developer switch (`?dev=daily`) | `null` | the address's query |
| `openExternal(url)` | open a page outside the game | nothing | `window.open(url, '_blank', 'noopener')` |
| `interceptLinks` | `true`: `boot.js` sends every `http(s)` link click to `openExternal` | `false` | `false` |
| `copy(text)` | copy to the clipboard; resolves `true` if it did | the browser clipboard | same |
| `identity` | the signed-in player, if any (not read by the game yet) | `null` | `null` |
| `online` | `{ start(game) }`: adds "Play online" to the New game card and the Menu; `start` opens the host's own screens | `null` | `null` |
| `share(what)` | share instead of copying a link; resolves `true` if shared. `what` is `{ kind: 'game', code, link, record, id }` or `{ kind: 'daily-puzzle', text, daily }` | `null` | `null` |

With `share`, the Menu and the end card say "Share" instead of "Copy game link", and the
solved daily puzzle says "Share result". Without `links.gameLink`, there is no game link at
all (Share falls back to copying the text record). Without `links.issues`, the footer's
"Report a rules bug" is removed.

## What the game keeps

All under the platform's storage, as strings: `game` (the game in progress, for Resume),
`settings` (JSON), `archive` (Past games, JSON), `puzzles` (progress), `bot`, `botLevel`,
`coachSeen`, `slid`, `movesOpen`, `devDaily`. A host that keeps a player's data on its
server can give a storage that writes through to it (see `memory.js`: `dump()` gives
everything as one object).

## The layout before the first paint

A new player's layout follows the device: Studio for a light screen, Midnight glass for a
dark one, worked out at the first visit and saved (`firstLayout()` in `js/Layouts.js`). A
player with anything already saved who never chose a layout keeps Classic. On the web,
`web-head.js` makes the same choice before the page draws (a test checks they agree). A
host without `web-head.js` can link the stylesheet itself
(`assets/layouts/<id>.css`, with `data-layout-sheet="<id>"` and `data-layout="<id>"` on
`<html>`), or let the game link it, accepting a moment of the Classic look.

## Content-Security-Policy

`index.html` has no inline script, no inline `style` attributes and no `document.write`:
the page runs under `script-src 'self'; style-src 'self'` (`tools/browser-check.mjs`
serves it that way). Elements that start hidden carry `data-start-hidden`; the game turns
that into `style.display = 'none'` from script at start (`applyStartState` in
`js/Elements.js`), which a policy allows.
