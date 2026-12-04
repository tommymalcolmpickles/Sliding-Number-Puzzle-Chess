# Changes

What changed in each version of [Sliding Number Puzzle Chess](https://tommymalcolmpickles.github.io/Sliding-Number-Puzzle-Chess/). The version is shown in the game's footer.

## 1.11.0 (2026-12-03)

- **A first look that suits your screen:** a new player starts in Studio on a device set to a light appearance, or Midnight glass on one set to dark. Anyone who has played before keeps the look they have.
- **Fixed: resigning while the computer was thinking resigned for the computer.** You now resign as yourself, whoever's turn it is.
- **The daily puzzle is set to begin on 1 January 2027:** from then, a new one each day under Puzzles.
- **Under the hood, ready for more places to play:** the game can run on another host (with its own storage, links and sharing) and against a player on another device, with names, ratings and clocks beside the board. Nothing changes on this site.

## 1.10.0 (2026-12-03)

- **Layouts:** choose a whole look for the game from the Menu, under Layout (new players choose one at the end of the introduction). Each layout has its own arrangement, colours, type, board colours and sounds; every feature works in all of them.
  - **Classic:** the original.
  - **Studio:** light and calm. On a wide screen the board sits beside one panel holding both players, the score sheet (always open), the replay controls and the buttons. On a phone the buttons sit in a dock at the bottom, and dialogs rise as sheets from the bottom edge.
  - **Wood & felt:** a maple and walnut board in a wooden frame on green baize, with a cream score card beside it and wooden sounds.
  - **Midnight glass:** dark and luminous: frosted glass panels over a slow, deep blue glow, with glassy sounds.
  - **Broadcast:** like chess on TV: player nameplates, a turn counter, the status as a strip and a score sheet with column heads, with crisp sounds.
  - **Focus:** quiet and dark, with the board as large as the screen allows. The buttons sit in a small dock, the moves open in a drawer, and the sounds are softer.
- **Smoother:** dialogs, the move list, the replay and puzzle bars, move dots and other markers now fade in and out. The Animation setting slows or stops all of it.
- **More at a glance** (in layouts that show it): material ahead, whose turn it is and the turn number.

## 1.9.2 (2026-12-03)

- **Less to download:** the computer fetches its king-and-pawn ending table (4.3 MB) only when a pawn ending is near, not as soon as the board thins out.
- **Daily puzzles, ready for launch:** 30 new puzzles of their own, kept apart from the collections, played one a day in a fixed order. Nine come from the computer's own games. The daily puzzle stays off until its start date is set.

## 1.9.1 (2026-12-03)

- **Strong knows king and pawn against king:** solved exactly under this game's rules, slides, double steps and promoting slides included. It queens and mates by the shortest way, and knows when the pawn can't be stopped (or can't win).
- **Fixed: the computer misjudged sliding your pawn to its last rank.** It thought it chose the new piece for you (so it might hand you a "knight"); you choose, so it now expects a queen.
- **Tidier replay buttons on a narrow phone:** the step buttons keep one row, and Play from here and New game share the next.

## 1.9.0 (2026-12-03)

- **A faster computer.** It now thinks on a board of its own built for speed, about eight times faster, so Strong sees further in the same time. A test checks it against the game's rules, action for action. The other levels play much as before.
- **Past games:** every finished game is kept in this browser (nothing is sent anywhere). Replay one from the Menu, or download them all as a text file of game records.
- **A sound of its own for the starting gap:** a soft "appear" as the drawn block empties (it used to be the slide sound, though nothing slides).
- **Play from here:** in a past game or a shared game link, step to any point and start a new game from there, two players or against the computer as either side.
- **Better opening sense:** the computer now values centre pawns and developing its knights and bishops, rather than pushing any pawn.
- **Strong knows its endings:** king and queen, or king and rook, against a lone king, solved exactly under this game's rules. It mates by the shortest way, and knows when a lone king can slide away from a rook for ever.
- **Strong knows its openings:** a book of the first turns from both gap starts, each position studied far longer than a game allows. It varies its choice among the best.

## 1.8.1 (2026-12-02)

- **Fixed: the computer stopped answering after its first move** ("… is thinking" for ever).
- **The computer takes its time like a person:** each reply comes 1 to 4 seconds after its turn starts, at every level.
- **It stops thinking once its choice is settled,** so it doesn't spend your device's power on a decided move. Strong now thinks for at most 4 seconds instead of 5, and plays better in that time: a search cut short by the clock now counts, instead of being thrown away.
- **A quieter status line:** plain text with no box, so the board has more room.

## 1.8.0 (2026-12-02)

- **Play vs computer.** Four levels: Novice forgets that you can slide, Casual misses your long pushes, Club sees everything and answers quickly, and Strong thinks for up to 5 seconds. Choose White, Black or random; playing Black turns the board round.
- The computer thinks in the background, so the page never freezes. With takebacks on, Undo takes back your move and its reply. It judges draw offers, and resigns a hopeless game.

## 1.7.1 (2026-12-02)

- **Two new puzzles in Rule tricks, where your slide promotes your opponent's pawn.** They choose the new piece, and you win anyway: 'Their pawn, your mate' and 'A gift on a1'.
- **Better answers to wrong tries.** When several replies would escape, the game now plays the one that shows the most: a capture, a slide that carries off your attacking piece or their king, or the gap moved into your line. Before, it could pick a slide that changed nothing you could see.

## 1.7.0 (2026-12-02)

- **Ko now covers promoting slides too.** A slide that carries a pawn to its last rank can no longer be pushed straight back on the next turn, so a promoting slide that gives check is as strong as any other. One rule, no exception. Games saved or shared under the old rules still replay as they were played.
- **Puzzles.** Collections that run from easy to hard, built on what only this game can do: pushes that mate, pawns lifted to promote, kings dragged out of their corners, castling up the board, mates that only work because of ko. Open them from the New game card or the Menu.
- **Every puzzle is proved** on the game's own rules to have exactly one solution. A wrong try is answered on the board with the reply that beats it, then the position comes back. Find a slower win instead, and the game says so: it wins too, but there's a faster mate.
- **Hints only when you ask:** a Hint button says what kind of action to look for, then which piece or block. After three misses, Solution plays the answer.
- **Play your idea out.** A wrong first move isn't cut short: you get all the puzzle's moves, the game defends, and the verdict stays on screen until you choose Try again. Restart starts a puzzle over at any time.
- **The board turns round** when a puzzle has Black to play.

## 1.6.0 (2026-12-01)

- **The board is the focus.** It's the largest thing on every screen, with Black's label just above it and White's just below.
- **One status line** under the board says whose turn it is, check, and the result. The players' labels now only name the players and show what they've captured.
- **On a short, wide screen** (a laptop, a tablet lying flat, a phone turned sideways) the board keeps the full height, and the labels, status line, toolbar and move list run down a column beside it.
- **A toolbar** under the status line: Move | Slide, New, Moves and Menu (and Undo when takebacks are on), with icons from Google's Material Symbols.
- **A new How to Play,** written for beginners: plain words, one idea at a time, with animated pictures drawn from real positions. It teaches castling, en passant and promotion from scratch, then what slides change. The numbered rules are still there for the odd cases (and in [RULES.md](RULES.md)).
- **The move list starts folded away.** Moves opens it, beside the board on a large screen, and shows how many actions have been played. The game remembers whether you left it open.

## 1.5.3 (2026-12-01)

- **A Bold piece set** (Settings → Piece set): solid shapes with a strong outline, easier to see on a small screen or with low vision. Made from Kenney's Board Game Icons.

## 1.5.2 (2026-12-01)

- **Describe board** (in the Menu, and a button just before the board for keyboard players) reads the position out in words: whose turn it is, check, the gap, any slides ko forbids, the last action, then every block and its pieces.
- **Report a rules bug** now opens a new issue with your game already filled in: its replay link and its record. You see it all, and add what went wrong, before you send it.
- The preview of a multi-slide covers the blocks it moves, so it shows only where they will land.
- A new picture for shared links, and an animation in the README.

## 1.5.1 (2026-12-01)

- **The layout follows your screen.** On a phone held upright, the controls are a bar along the bottom. On a tablet held upright they sit under the board. On a phone turned sideways, a tablet lying flat or a computer, the board fills the height of the screen, with the banners, the move list and the controls in a panel beside it.

## 1.5.0 (2026-12-01)

- **New pieces:** the Cburnett set, as used on Lichess.
- **A Move | Slide switch** under the board. Tapping the gap still switches too.
- **Clearer marks:** dots for moves, rings for captures, a glow under a king in check. Each possible slide shows an arrow with the number of blocks it moves, a red ✗ if it would leave your king in check, or a struck-out arrow if ko forbids it.
- **Multi-slides on a touch screen take two taps:** the first shows where the blocks will land.
- **The last slide stays marked:** the blocks that moved are outlined, with an arrow along the way they went. A slide that gives check draws the line it opened.
- **Refusals explain themselves.** A refused slide shows the check it would open. A piece with no moves says whether it's blocked, pinned, or your king is in check.
- **Settings** (in the Menu): sound, animation speed, slide confirmation, block names, castling and double-step marks, block seams, high-contrast highlights, and takebacks (off unless you turn them on).
- **Tap any action in the move list** to see the board as it stood then.
- The count toward the 50-move rule appears once it's in sight.

## 1.4.0 (2026-11-29)

- **A new game card:** two players, one device, with the starting gap drawn at random and shown.
- **The end card** says how the game ended and why, with Rematch and Copy game link.
- **A Menu** with Resign, Offer draw, Claim draw, Copy game link and Copy as text.
- **Your game is saved in this browser** and offered back when you return.
- **Game links** open a replay of the whole game.
- **New notation:** slides are written by block, `@e5-e3`. You can also type moves and slides instead of tapping.
- **How to Play** starts with a four-step quick start.

## 1.3.0 (2026-11-29)

- **Ko covers the whole line:** the blocks your opponent just slid can't be pushed back on your next turn, by a single slide or a longer push.

## 1.2.0 (2026-11-29)

- **The draw rules of chess:** stalemate, threefold and fivefold repetition, the 50- and 75-move rules, and insufficient material. Draws you can claim show a Claim draw button.
- A warning before a move or slide that would let your opponent claim a draw for a reason the board doesn't show (a repeated position, or the 50-move count).

## 1.1.0 (2026-11-29)

- **Rule fixes:** castling, en passant, and promotion when a slide carries a pawn to the last rank. The pawn's owner chooses the piece.
- **Ko:** a slide can't be undone on the very next turn.
- New sounds, and a full header on copied game records.

## 1.0 (2025-09-12)

- The first version: the comic's rules, with multi-slide (pushing a line of up to three blocks).
