# How it's made

Notes on the design and the code of [Sliding Number Puzzle Chess](README.md), for the curious and for anyone writing their own version. The rules themselves are in [RULES.md](RULES.md).

## Design notes

**The five pillars.** Every design decision is checked against these:
1. **Real chess, unbroken.** Every standard rule holds, and chess skill and square colours carry over intact.
2. **The board is a weapon either player can use.** Any block can be slid by either side, carrying anyone's pieces, and a slide can't be undone straight away.
3. **One choice per turn: move or slide.** The tension is what each option costs you.
4. **Readable at a glance, satisfying to touch.** The gap, the six slide options and the last slide are always visible, and a slide feels like pushing a real tile.
5. **An honest lineage.** The comic's rules plus two stated additions (multi-slide, credited to u/TooLateForMeTF, and ko). Everything else is a labelled variant.

- **One action per turn.** An early prototype allowed a move *and* a slide each turn. It favoured White too much, so each turn is now one or the other, and the tension is what each option costs you.
- **Why ko.** Without it, every slide could be undone on the next turn, so the board could never be a real weapon: no slide could deliver checkmate, and games drifted into repetition. The board is meant for sneak attacks and sneaky escapes, and undoing them makes no sense. Ko protects attacker and defender alike. Up to v1.2 ko forbade only the exact reverse slide, but in nearly half of slide-for-slide replies players simply pushed the blocks home by a longer route, so since v1.3 ko covers the whole line. Until v1.7 a slide that promoted a pawn created no ko, since pushing it back couldn't un-promote the pawn. But that let the defender escape a promoting check by sliding straight back, which made the most dramatic slide the least protected one, and it was one more exception to learn; since v1.7 (rule set `full-ko`) ko covers every slide.
- **Why multi-slide.** It's the real sliding-puzzle push: a whole row or column of tiles moves at once. Suggested by u/TooLateForMeTF.
- **What stays chess.** Every standard rule holds, blocks never change a square's colour, and the starting position is the real one.

## Related variants

- **Shifting Chess** (Howe, 1997): movable board sections.
- **Earthquake Chess** (Betza, 1996): a board that changes during play.
- **Duck Chess:** a shared blocker that either player moves. Here, the board itself is the duck, and you move it *instead of* a piece.

## How the rules are tested

The rules live in `js/rules/` as plain functions with no connection to the page, so the same code runs the game and the tests. Run them with `npm test` (Node 20 or newer, nothing to install).

- **Rule tests.** Each rule has tests: castling in every direction, en passant, sliding, ko, promotion by slide, checkmate and stalemate, the draw rules, and the game record. They include the positions where earlier versions went wrong, such as the checkmate a player reported on Reddit.
- **Two engines must agree.** The rules were rewritten once. The new code is played against a frozen copy of the old (which used the exact-reverse ko rule of v1.2) over about 1,400 random games, and at every turn both must list the same legal actions and reach the same position. Line ko is checked separately against the rule as players read it.
- **Records and links round-trip.** Game records, positions (SNPC-FEN) and game links are written out and read back over thousands of positions from random games, and must come back exactly the same.
- **The page is tested by clicks.** The real game code runs on a stand-in page and is driven by taps on squares and blocks.
- **Perft.** "Perft" counts every sequence of legal actions to a fixed depth from a fixed position. Chess programmers use it to catch move-generation mistakes: if a change to the rules alters any count, a test fails. A promotion counts once per choice of piece.

| Position | Depth 1 | Depth 2 | Depth 3 | Depth 4 |
|---|---|---|---|---|
| Start, gap on White's side (e3) | 21 | 528 | 11,935 | 317,548 |
| Start, gap on Black's side (e5) | 26 | 548 | 14,624 | 339,159 |

Depth 1 is 15 piece moves plus 6 slides with the gap on White's side, and 20 plus 6 with the gap on Black's side. The deeper counts come from this game's own engine; no independent program has confirmed them yet. If you write your own implementation of these rules and get different numbers, please open an issue.

## The computer opponent

The bot's engine is `js/bot/engine.js`. It searches on its own fast board, `js/bot/board.js`: typed arrays, lookup tables made once (each square's knight and king jumps and its eight rays, which squares line up with which, each gap's slides), actions packed into integers, and make/unmake instead of copying, about eight times faster than searching on the rules core's positions. `tests/bot-board.test.mjs` checks it against the rules core action for action (thousands of positions from random games under all four rule sets, every puzzle position two plies deep, perft from both starts), and the action the engine returns is always taken from the rules core's own legal list, so the bot can never play an illegal action. It searches by iterative deepening with alpha-beta, a capture search at the leaves, a transposition table and move ordering, within a time limit; its evaluation counts material valued for this variant (the rook is worth less than in chess, because a lone king slides away from it), the gap around both kings, a king that has left home while the opponent can still attack, and pawns and development by the phase of the game: with the pieces still on, centre pawns' steps and developed knights and bishops count (wing pawns' early steps cost a little); as the board empties, a pawn counts for how near it is to promoting. The search carries ko and treats a repeated position as a draw.

Time and depth: Novice looks 2 plies ahead, Casual 3 and Club 4 (each within a time limit); Strong deepens for up to 4 s. Club's depth is capped rather than timed so the faster engine didn't make it much stronger: the levels stay spaced (self-play, at 0.3× time: Casual beats Novice about 80%, Club beats Casual about 95%, Strong beats Club about 90%). Every level stops sooner once its choice is *settled*, but not before depth 5 for Strong (a choice can look settled before a mate three moves deep comes into view). Settled means: the best action is at least 1.5 pawns ahead of every other (the others are searched just wide enough to tell), or it has held for three depths, counting a change of mind worth under 0.15 of a pawn as holding, and its score hasn't fallen by half a pawn against the depth two before (scores swing a little between odd and even depths). Any level stops at once with one legal action or a forced mate. A depth cut off by the clock still counts: the actions it finished were searched best-first in full, so the best of them is kept. In practice Strong settles early in simple positions and endgames; in a busy middlegame depth 5 takes most of its 4 seconds.

Pacing (`js/Bot.js`): the page plays the computer's reply a random 1 to 4 seconds after its turn began, or as soon as the search ends if that is later (no search runs past 4 s), so it feels like a person thinking rather than an instant answer. The worker lives for the whole game; each answer carries its turn's number, and an answer to a turn since taken back or left is ignored.

Strong's data, fetched by the worker only when it could matter (if a fetch fails, it simply searches):

- **Endgame tables** (`assets/endgames/`, built by `npm run endgames`, about 2 minutes): king and queen, and king and rook, against a lone king, solved exactly under line ko with slides of up to three blocks, by working backwards from every checkmate (the solver from `tools/endgame-tables.mjs`, with a forward-consistency check over every state). One byte per state: the stronger side's moves to mate, or no forced mate. The board and its 4×4 grid of blocks look the same turned or mirrored, so a position is turned until the stronger king stands in the triangle a1-d1-d4, and only those states are stored; gzipped, K+Q v K is 0.7 MB and K+R v K 16 KB (only 26,279 winning states: here a lone king can nearly always slide away from a rook). King and pawn against king (`tools/build-kpk.mjs`, on all cores, after the other two, which a promotion leads into) is solved forwards, level by level, with the rules that matter for a pawn: it moves up the board wherever slides carry it, double-steps from any square if it has never moved, and promotes when a slide carries it to its last rank, its owner choosing the piece (so the slide must be safe whatever they choose). Only mirroring left to right keeps a pawn's direction, so it is stored for a White pawn on files a-d, with whether it has moved: 4.3 MB gzipped; the longest win is 72 moves. The queen and rook tables are fetched once seven or fewer pieces are left, the pawn table only once five or fewer are, one of them a pawn. `tests/bot-endgames.test.mjs` checks the queen and rook tables against the search's own mates, after moves and after slides, and the pawn table against the rules core itself: in thousands of random positions, every legal action is played and the value of each position must be the best of its actions' values. Lookup: `js/bot/endgames.js`.
- **Opening book** (`assets/book.json`, built by `npm run book [seconds per position] [plies]`): the first turns from both gap starts, each position searched for far longer than a game allows, on every CPU core. It follows the best few actions for both sides (five at the first ply, then four, three, three, two...), since the player's replies must be covered too. Positions are keyed by the rules core's repetition key, which doesn't change when the engine does. Strong plays a book action at once, choosing at random among those within 0.2 of a pawn of the best. Searches are cached in `shots/book-cache.json`, so a longer run continues a shorter one.

The four levels differ in time, depth and what they imagine their opponent can do: Novice never considers the opponent's slides, Casual misses their multi-slides, Club and Strong see everything. The weaker two choose among their near-best moves with some randomness, so they vary like people, but never when they see a forced mate. In the page the bot thinks in a Web Worker (`js/bot/worker.js`); `js/Bot.js` connects it to the game.

`node tools/bot-lab.mjs [games per pairing] [time scale] [levels...]` is the self-play lab: neighbouring levels play each other from both gap starts with colours alternating, and it prints each pairing's score and White's score per gap start. The proven puzzles are the bot's exam: Club must solve every one (a test checks it).

## Puzzles

The puzzles are written in `puzzles/source.json`. Each has a position (pieces and gap, or SNPC-FEN), a goal (`mate N`, or `survive N` for a defence), a title and a short explanation shown once it's solved.

`npm run puzzles` proves every puzzle on the real rules and writes `assets/puzzles.json`, which the game loads. A puzzle is refused unless it is mate in exactly the number of moves it states (no faster mate), and at every step of the line the game plays, exactly one action keeps the mate on time: one key, one finish (for a defence, exactly one escape). Where the defender has several equally long defences, the game plays one after which the finish is unique. Slower wins may exist in the position; the player is told about them but never plays them out. For each puzzle the file holds an answer tree:
- every action the game accepts, with the reply it then plays (the longest defence) and what follows;
- every other legal action, with the reply that shows why it fails;
- a first action that still forces mate, only a little more slowly (within two extra moves for a mate in one, one otherwise), is marked as a slower win instead: the page welcomes it as a solution and asks for the faster one.

So the page only looks answers up; it never searches. When a slide promotes the opponent's pawn, the opponent chooses the piece (rule 5.5): the tool treats those versions as one decision, which must win whatever they choose, and marks the choice the game should play for them. A test fails if `assets/puzzles.json` is out of date.

`node tools/puzzle-finder.mjs [seconds] [file]` looks for candidates on every CPU core: random positions biased toward puzzles (a king near an edge, attackers close by, pawns near promotion on both sides, an unmoved king and rook lined up for an odd castle, a pawn that has just double-stepped). Each candidate is proved as above and tagged with what makes it special (`push`, `elevator`, `kidnap`, `ko-lock`, `odd-castling`, `surprise-double-step`, `their-pawn`, ...). It writes to `shots/` (not committed); a person chooses which ones join `puzzles/source.json`.

`node tools/puzzle-miner.mjs [minutes] [file]` finds candidates in real play instead: the computer plays itself with some noise, and wherever the side to move has a forced mate in 1 or 2 that starts with something only this variant has (a slide, an odd castle, a promotion), the position is proved the same way. These look like positions from a game, not set-ups; it finds a few a minute.

**The daily puzzle** is off until a start date is set: `"daily": { "from": "YYYY-MM-DD" }` in `puzzles/source.json`. Day 1 is that date, and everyone gets the same puzzle on the same day. The daily puzzles are a list of their own: puzzles with `"collection": "daily"`, which aren't shown among the collections, played in the order they appear in the file (then round again). Add new ones at the end: a past day's puzzle never changes. To preview it in one browser before then, open the page with `?dev=daily`; `?dev=off` ends the preview.

## Layouts

A layout is a whole look for the game, chosen from the Menu (and offered once, on the last card of the first-visit introduction). `js/Layouts.js` lists them; each is described in `js/layouts/<id>.js` (its name, a line about it, the browser-bar colour, the picker's swatch colours, its board colours and sound set). Each one has:
- a stylesheet, `assets/layouts/<id>.css`. Every rule starts `html[data-layout="<id>"]`, so a layout restyles the same page Classic uses: the arrangement, colours, type, how dialogs appear, its own motion. It may move controls and show more (Studio keeps the score sheet open beside the board on wide screens), but every element and feature stays;
- the board's colours (`board` in its `js/layouts/<id>.js`, passed to `setBoardColours` in `js/Renderer.js`). Anything not given stays Classic's, and High-contrast highlights still override the tints;
- a sound set, `assets/sounds/<id>/`, listed in `tools/sound-sets/<id>.json` and made with `node tools/convert-sounds.mjs <path to Chrome> --set <id>`. A sound the set lacks falls back to Classic's. To hear the sets side by side, serve the game and open `/tools/sounds.html`;
- any fonts, in `assets/fonts/` and credited in `LICENSES/`. A layout's stylesheet loads them, so a player only downloads the chosen layout's fonts.

Classic is the original look and needs no stylesheet. A small script in the page's head (`js/platform/web-head.js`, a file so that hosts forbidding inline scripts can run it) links the chosen layout's stylesheet before the page first draws, and keeps the page hidden until it has loaded (at most 1.5 s), so it never flashes Classic. Switching later cross-fades (a view transition, where the browser has them).

A new player's layout follows the device: Studio for a light appearance, Midnight glass for a dark one, Classic if it can't be read. It is decided once, at the first visit (nothing saved yet), and saved; anyone who has played before and never chose keeps Classic. `firstLayout()` in `js/Layouts.js` and the head script make the same choice, and a test checks they agree.

Things appearing and disappearing fade (`--fade` in `chess.css`, using `@starting-style` and `transition-behavior: allow-discrete`). Every duration is scaled by `--motion`, which the Animation setting sets; with Animation off nothing moves.

The guide's pictures (`assets/guide/`) are drawn in Classic's colours in every layout.

To check a layout at every screen size: `LAYOUT=<id> node tools/screenshots.mjs <path to Chrome> shots/<id>`. The browser tools take `CDP_PORT=<n>` to run several at once.

## Hosts and online play

The page can run somewhere other than the open web (the Reddit app, `devvit/`), and against someone on another device. Two seams keep that out of the rest of the code:

- **The platform** (`js/platform/`, described in its README): where data is kept, where the files are, links, sharing, opening pages outside the game, and optional online play. `new Game(elements, { platform })`; the default is the web's, which behaves as the static site always has. Only `js/platform/web.js` and the head script touch `localStorage`; every module reads storage through `game.storage`. `js/boot.js` is the page start-up any host can share.
- **The opponent** (`js/opponents/`, described in its README): nobody (two players on one device), the computer (`js/Bot.js`) or a remote player (`js/opponents/Remote.js`). Every control asks `game.mayAct(side)` before acting, so on the other player's turn online, or when watching, nothing can be played. A remote game follows the server's snapshots: the newest wins, one action ahead is animated, anything else jumps, and the player's own action shows at once and is taken back if refused.

A host can also run things of its own on the board (the Reddit app's daily puzzle and daily challenge, judged and scored on its server):

- **A judged puzzle:** `game.puzzles.start(puzzle, { judge })` takes a puzzle with no answer tree, and asks the host's judge about each action, for hints and for the solution (`js/Puzzles.js`, `start`). The answers never reach the page.
- **The host's own game:** `game.startHosted({ match, side, level, onAction })` plays the computer at an exact level (`Bot` `exact`: no clock and no chance, so the host's server can replay every reply), reports every action, is never saved as the device's own game, and has no takebacks or rematch. `tests/host-games.test.mjs` covers both.

`js/opponents/FakeSession.js` is a whole online game in memory, refereed with the real rules (`js/rules/online.js`). `tests/remote-play.test.mjs` plays two Games against each other through it (promoting slides, refusals, late and repeated messages, draws, resigning, clocks, timeouts, a spectator); `tests/platform.test.mjs` runs the game on a memory platform and checks it never touches `localStorage`. `ONLINE=1 node tools/screenshots.mjs ...` (or `ONLINE=corr`) adds screenshots of an online game, with names, ratings and clocks, in any layout.

`index.html` has no inline scripts or `style` attributes, so it runs under a strict Content-Security-Policy; `tools/browser-check.mjs` serves it with one and fails on any violation.

## Running it locally

The game is a static page with no dependencies and no build step. Browsers won't load its scripts from a file, so serve it:

```
npm start
```

Then open http://localhost:8080.

The in-game How to Play is generated from README.md (Learn to play, Using the game, Tips, Endgames) and RULES.md: after editing them, run `npm run howto`. A test fails if they differ.

The guide's pictures in `assets/guide/` are drawn by `tools/build-guide.mjs` from real positions, played by the game's own rules, so a picture can't show an illegal move. After changing a picture's position or the board's look, run `npm run guide`. A test fails if they're out of date.

The pieces are drawn from `assets/pieces/`: after changing a piece file, run `npm run pieces`.

The README's animation and the link-preview image are recorded from the game itself: with the game served, run `node tools/make-media.mjs <path to Chrome>`.
