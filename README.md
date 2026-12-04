# Sliding Number Puzzle Chess

[![Tests](https://github.com/tommymalcolmpickles/Sliding-Number-Puzzle-Chess/actions/workflows/tests.yml/badge.svg)](https://github.com/tommymalcolmpickles/Sliding-Number-Puzzle-Chess/actions/workflows/tests.yml)

*Chess, but the board is a sliding puzzle. Each turn: move a piece, or shove a whole 2×2 block (king, bodyguards and all) into the gap.*

**[Play it here](https://tommymalcolmpickles.github.io/Sliding-Number-Puzzle-Chess/)** · Two players, one device · Based on [xkcd #3139](https://xkcd.com/3139/) · by [u/MrTommyPickles](https://www.reddit.com/user/MrTommyPickles) · [Changes](CHANGELOG.md)

![A short game: White pushes two blocks down into the gap, dragging Black's king into the queen's line. Every slide Black could make is then barred, three by ko and three because they would leave the king in check, so Black blocks with a pawn.](assets/demo.gif)

**New here?** Start with [Learn to play](#learn-to-play) below.
**Know the game already?** The exact rules, with every odd case, are in [RULES.md](RULES.md).

## Contents

- [Learn to play](#learn-to-play)
  - [The big idea](#the-big-idea)
  - [Moving pieces](#moving-pieces)
  - [Sliding a block](#sliding-a-block)
  - [Pushing a whole line](#pushing-a-whole-line)
  - [No pushing back](#no-pushing-back)
  - [Check and checkmate](#check-and-checkmate)
  - [Pawns](#pawns)
  - [Castling](#castling)
  - [How a game ends](#how-a-game-ends)
  - [Reading the move list](#reading-the-move-list)
- [Using the game](#using-the-game)
- [Tips](#tips)
- [Endgames are different here](#endgames-are-different-here)
- [More](#more)
- [Credits](#credits) · [Privacy](#privacy) · [Copyright](#copyright)

---

## Learn to play

You'll need to know how the chess pieces move. Everything else is explained here, including castling and en passant.

### The big idea

![The starting position. The board is cut into 16 blocks of 2×2 squares. The dark block in the middle of White's side is the gap.](assets/guide/board.svg)

This is a normal chessboard, cut into 16 **blocks** of 2×2 squares. One block is missing. That empty space is the **gap**.

On your turn, do **one** of these:
- **move a piece**, as in normal chess, or
- **slide a block** into the gap.

You win by **checkmating** the other king, as in normal chess.

White always goes first. At the start, the game picks where the gap is: on White's side (as here) or on Black's side.

### Moving pieces

Pieces move just as in chess. The only new thing is the gap. Think of it as a hole in the board:
- Nothing can stand on the gap.
- Rooks, bishops and queens can't move across it. They stop at its edge.
- Kings and pawns can't step onto it.
- Knights jump, so they can hop over the gap. They just can't land in it.

![A white rook on b4. It can move up and down the b-file, and along rank 4 as far as d4. The gap is in the way, so it can't reach the black queen on h4.](assets/guide/move-rook.svg) ![A white knight on d3, next to the gap. It can jump over the gap to e5, but it can't land on f4, which is part of the gap.](assets/guide/move-knight.svg)

*In the first picture, the gap stops the rook, so it can't reach the black queen. In the second, the knight jumps over the gap, but can't land in it.*

To move, tap one of your pieces. A **dot** marks each square it can move to. A **ring** marks each piece it can capture. Tap one to move there.

### Sliding a block

Instead of moving a piece, you can slide a block into the gap. The block must be right next to the gap: above, below, left or right.

![White slides the block at e1 up into the gap. The king, the bishop and two pawns on it move up with it, and the gap is now where the block was.](assets/guide/slide.svg)

- **Everything on the block comes along:** your pieces, your opponent's pieces, even kings. Here White's king rides up with its block.
- **You can slide any block,** even one with only your opponent's pieces on it.
- **The gap moves too.** It ends up where the block was.
- **Slides never capture.** Pieces only ride along.

To slide, tap **Slide** in the toolbar (or tap the gap). Arrows appear on the blocks you can slide. Tap one.

### Pushing a whole line

A block two or three away from the gap can push the whole line along, as in a real sliding puzzle. Every block between it and the gap moves one step.

![White pushes the block at e7 down. The whole line moves: e5 drops into the gap, e7 drops into e5, and Black's king goes with it. The gap ends up at e7.](assets/guide/push.svg)

Here White pushes the line down, and Black's king goes with it, out of its corner.

The number on each slide arrow says how many blocks will move. On a touch screen, the game first shows where everything would land: tap again to slide, or anywhere else to cancel.

### No pushing back

You can't push back the blocks your opponent just slid, on your very next turn. This is called **ko** (a word borrowed from the game of Go). After that turn, you can.

![White has just slid the block at e1 up. Black now has six slides: three are open (blue arrows), and the three that would push White's block back down are barred by ko (grey).](assets/guide/ko.svg)

White has just slid the e1 block up. Black may slide sideways (blue arrows), but not push White's block back down (grey).

Why this rule? Without it, every slide could be undone straight away, and the board could never be used to attack or to escape.

### Check and checkmate

These work just as in chess:
- Your king is **in check** when an enemy piece could capture it. You must get out of check at once.
- You can never make a move or a slide that leaves your own king in check.
- If you're in check and can't get out, that's **checkmate**, and you lose.

What's new:
- **The gap blocks attacks.** A queen, rook or bishop can't attack across it.
- **A slide can give check,** by opening a line or by carrying a king into one. It can even give checkmate.

![White's queen waits on b3. White pushes the e7 line down, which drags Black's king to e6, right into the queen's line: check.](assets/guide/check.svg)

White's queen waits on b3. White pushes the line down, and Black's king lands on e6, right in the queen's path: check.

You may get out of check with a move or a slide. In slide mode, the game marks every slide:
- a **blue arrow** is a slide you can make (its number is how many blocks move);
- a **red ✗** would leave your king in check, so you can't make it (tap it to see why);
- **grey** is barred by ko.

![Black is in check, and every slide is barred: three by ko (grey), and three because they would leave the king in check (red crosses). So Black blocks the check with a pawn, d7 to d5.](assets/guide/check-escape.svg)

Here every slide is barred, so Black blocks the check with a pawn instead.

### Pawns

A pawn moves one square straight forward, and captures one square diagonally forward. White's pawns always head up the board, toward rank 8. Black's head down, toward rank 1. That stays true wherever a slide carries them.

**The first move can be two squares.** A pawn that has never moved may move one square or two. Sliding a pawn doesn't count as moving it, so it keeps this two-square move wherever it's slid.

![A pawn that has never moved may step one square or two: the pawn on e2 can go to e3 or e4.](assets/guide/pawn-first.svg)

**En passant** (French for "in passing"). When a pawn moves two squares and lands right beside one of your pawns, your pawn may capture it as if it had moved only one square. You can do this only on your very next turn. After that, the chance is gone.

![Black's pawn moves two squares, from d7 to d5, landing beside White's pawn on e5. On the very next turn, White's pawn captures it as if it had moved only one square: it moves to d6, and the black pawn is removed.](assets/guide/en-passant.svg)

Black's pawn moves two squares, from d7 to d5, right past White's pawn. White captures it "in passing": White's pawn moves to d6, the square Black's pawn skipped, and Black's pawn is removed.

**Promotion.** When a pawn reaches the far side of the board, it turns into a queen, rook, bishop or knight. You choose. Most players pick a queen, the strongest piece.

![White's pawn moves from b7 to b8, the far side of the board, and becomes a queen.](assets/guide/promotion.svg) ![White slides the block at c5 up into the gap at c7. The pawn on c6 rides up to c8, the far side, and becomes a queen at once.](assets/guide/promotion-slide.svg)

*The first picture shows promotion by moving; the second, promotion by sliding.*

New here: **a slide can carry a pawn to the far side too.** It promotes at once. The pawn's owner always chooses the new piece, even when the other player made the slide.

### Castling

Castling is a special move that tucks your king away safely and brings a rook into play, both in one turn. The king moves two squares toward a rook, and the rook jumps over the king to land right beside it.

![Castling. The king moves two squares toward the rook, from e1 to g1, and the rook jumps over it to f1.](assets/guide/castling.svg)

You can castle only if:
- neither the king nor that rook has moved yet this game (slides don't count as moves);
- every square between them is empty;
- your king isn't in check, and doesn't pass through or land on a square an enemy piece attacks.

New here: slides can line up your king and rook in new ways. The rook can be on the other side of the king, or even in the same column. You can still castle, as long as the rook is 3 or 4 squares away and the rules above are met.

![Castling up the board. After slides, this king on e1 and rook on e5 are in the same column, and neither has moved. The king moves two squares toward the rook, to e3, and the rook jumps over it to e2.](assets/guide/castling-vertical.svg)

To castle, tap your king. If it can castle, the square it would land on is marked with a dot.

### How a game ends

**You win** by checkmate, or when your opponent resigns.

**It's a draw** (nobody wins) when:
- you both agree to a draw;
- the player to move isn't in check but has no legal move or slide (this is called **stalemate**, and it's rare here);
- neither player has enough pieces left to checkmate, for example king against king;
- the same position keeps coming back: after 3 times, either player may claim a draw; after 5, it's a draw automatically;
- both players make 50 turns each with no capture and no pawn move: either player may claim a draw; after 75 turns each, it's a draw automatically.

When you may claim a draw, a **Claim draw** button appears in the status line. The game also warns you before a move or slide that would repeat a position or run up the turn count, so you can choose another.

### Reading the move list

Tap **Moves** in the toolbar to see every move of the game.

Moves are written the usual chess way: the piece's letter, then the square it moved to.
- **K** king, **Q** queen, **R** rook, **B** bishop, **N** knight. Pawns have no letter: `e4` means a pawn moved to e4.
- **x** means a capture: `Nxd5` is a knight capturing on d5.
- `O-O` is castling toward the king's side, `O-O-O` toward the queen's side.
- **+** means check, and **#** means checkmate.

Slides start with **@**. Each block is named after its bottom-left square:

![Every block is named after its bottom-left square: a1, c1, e1 and g1 along the bottom, up to a7, c7, e7 and g7 along the top.](assets/guide/block-names.svg)

`@e5-e3` means "the block at e5 slides into the gap at e3". `@e7-e3` is a push: the block at e7 pushes the line toward the gap at e3.

You can also type a move or a slide in the box under the list, for example `Nf3` or `@e5-e3`.

---

## Using the game

### Starting a game

- The **New game** card shows where the gap starts. Tap **Start** for two players on one device.
- Playing alone? Tap **Play vs computer**, or play both sides yourself.
- Your game is saved in this browser after every turn. Come back later and the game offers to **resume** it.

### Playing the computer

Choose how strong it plays, then your colour (White, Black or random). If you play Black, the board turns round so your pieces are at the bottom.

- **Novice** forgets that you can slide. It's easy to surprise.
- **Casual** sees your slides, but not your long pushes.
- **Club** sees everything and answers quickly.
- **Strong** thinks deepest (up to 4 seconds), knows its openings, and plays king and queen (or rook) against a lone king perfectly.

It takes 1 to 4 seconds over each move, like a person would, and the status line says when it's thinking. With takebacks on in Settings, **Undo** takes back your move and its reply. Offer a draw from the Menu: it accepts only if it thinks it's worse. When it judges its game hopeless, it resigns.

### The screen

- **The board** comes first. Black's name is above it and White's below, each with the pieces that player has captured.
- **The status line** says whose turn it is ("White to move", or "White · Slide" while sliding), shows check, and shows the result at the end.
- **The toolbar** has **Move | Slide** (switch between moving and sliding), **New** (a new game), **Moves** (the move list) and **Menu**.
- **The last move** stays marked: tinted squares after a move, and green outlines with an arrow after a slide.
- On a wide, short screen (a laptop, or a phone turned sideways), the status line and toolbar sit beside the board.

### The Menu

New game, Puzzles, Past games, Resign, Offer draw, Copy game link, Copy as text, Describe board (reads the position out in words), How to Play, Layout and Settings.

### Layouts

**Layout** in the Menu changes the whole look of the game: where everything sits, the colours, the board, the type and the sounds. The game itself is the same in every one.

- **Classic:** the original. Dark and compact, the board first.
- **Studio:** light and calm, with the score sheet always in view on a wide screen.
- **Wood & felt:** a wooden board on green baize, with a score card beside it.
- **Midnight glass:** dark and luminous, with frosted glass panels.
- **Broadcast:** dark and bold, like chess on TV, with player nameplates.
- **Focus:** quiet and dark, with the board as large as the screen allows.

On your first visit the game starts in Studio if your device is set to a light appearance, or Midnight glass if it is set to dark (Classic if it can't tell). Change it any time.

The descriptions of the screen here are of Classic; the other layouts move some things. On a wide screen several keep the move list open beside the board.

### Settings

- **Piece set:** Standard, or Bold (easier to see on a small screen).
- **Sound** and **Animation** (Normal, Fast or Off).
- **Confirm slides:** show where the blocks will land before a slide is played: for pushes only, for every slide, or never.
- **Show block names**, **Show block seams** and **High-contrast highlights** change what's drawn on the board.
- **Show castling and double-step rights** marks the kings and rooks that may still castle (a small square) and the pawns that may still move two squares (a small dot).
- **Allow takebacks** adds an **Undo** button to the toolbar.
- **Clear saved data** removes your saved game and settings from this browser.

### Puzzles

Tap **Puzzles** on the New game card or in the Menu. They come in collections that run from easy to hard, and most are solved with a slide.

- The status line says what to find: for example "White to play · Mate in 2", or "Escape the mate".
- Make your move or slide, and the other side answers. You get as many moves as the puzzle says, even if your first one isn't the answer, so you can see how your idea plays out. If it doesn't mate in time, the game says why. Take your time: the message stays until you tap **Try again** (or the board), which takes you back to your last right move.
- Found a win that takes longer than the puzzle asks? The game tells you so, and asks you to find the faster one. It doesn't count as a miss.
- **Restart** starts the puzzle again from the beginning, at any time.
- **Hint** gives a clue, but only if you ask: first what kind of action it is, then which piece or block to look at.
- After three misses, **Solution** plays the answer for you.
- When Black is to play, the board turns round so that Black is at the bottom.
- The puzzles you've solved are remembered in this browser.

### After the game

The end card says who won and why. **Rematch** starts a new game with a new random gap. **Copy game link** gives you a link that replays the whole game, to keep or to share. **View board** hides the card so you can look at the final position; tap the board to bring the card back.

Every finished game is kept in **Past games** (in the Menu), in this browser only. Tap one to replay it, and step through it with the arrows. **Play from here** starts a new game from the position on the board: two players, or against the computer with you as either side. **Download all** saves your games as one text file of game records, and **Clear history** removes them.

---

## Tips

- **The gap is a wall.** Attacks stop at it. Keep it between your king and an enemy rook.
- **Watch your opponent's slides, not just their pieces.** A slide can open a line to your king from across the board.
- **Any block can move, even the one your opponent's king is hiding in.** Drag it out into the open.
- **Ko protects your slide for a turn.** A slide that drags the enemy king into the open can't be pushed straight back.
- **Pawns near the far side are dangerous.** A pawn two squares from the end is one slide away from promoting, and either player might make that slide.
- **Castling is flexible here.** Line up your king and rook with slides, then castle up the board or the other way.

## Endgames are different here

If you know chess endgames, some of what you know is wrong here, because a lone king can escape by sliding. These facts come from a computer check of every possible position:
- **King and queen against king** always wins, but it can take up to **18 moves** (10 in normal chess).
- **King and rook against king** is usually a draw. Only about 1% of positions are wins.
- **King and pawn against king** wins about 4 positions in 5 when it's the pawn's side to move, but the longest win takes **72 moves**.
- **King and bishop, or king and knight, against king** can never checkmate, as in normal chess.
- **Checkmate by slide** happens: sometimes a slide is the only winning move.

---

## More

- **[The full rules](RULES.md):** every rule, numbered, with all the odd cases. Quote a rule number when you report a bug.
- **[How it's made](DEVELOPMENT.md):** design notes, related chess variants, how the rules are tested, and how to run the game on your own computer.
- **[Changes](CHANGELOG.md):** what's new in each version.

## Credits

- Based on [xkcd #3139 "Chess Variant"](https://xkcd.com/3139/) by Randall Munroe. This is an unofficial fan project, not affiliated with xkcd. The rules are the comic's, plus two additions: multi-slide (pushing a whole line) and ko.
- Multi-slide idea: u/TooLateForMeTF.
- Chess pieces: the Cburnett set by Colin M.L. Burnett, used under the BSD licence. The Bold set is made from [Kenney](https://kenney.nl)'s Board Game Icons, CC0. See `LICENSES/`.
- Icons: [Material Symbols](https://fonts.google.com/icons) by Google, Apache License 2.0. See `LICENSES/`.
- Sounds: [Kenney](https://kenney.nl), CC0. See `LICENSES/`.
- Fonts in the layouts: Inter (Rasmus Andersson), EB Garamond (Georg Duffner and Octavio Pardo), Open Sans (Steve Matteson), Manrope (Mikhail Sharanda), Archivo (Omnibus-Type) and Commissioner (Kostas Bartsokas), all under the SIL Open Font License. See `LICENSES/`.
- Ideas and bug reports are welcome in [Issues](https://github.com/tommymalcolmpickles/Sliding-Number-Puzzle-Chess/issues). **Report a rules bug**, at the foot of the game page, opens a new issue with your game's replay link and record filled in. Pull requests are not accepted.

## Privacy

The current version saves your game in progress, your settings and a history of your finished games in this browser, and sends nothing anywhere. Game links keep the game after the `#` in the address, which browsers never send to the website. **Report a rules bug** opens a new GitHub issue with your game's replay link and record filled in; it's sent only if you submit it there. The host, GitHub Pages, logs IP addresses for security.

## Copyright

Copyright © 2025–2026 MrTommyPickles. All rights reserved. See `LICENSE`.

Third-party assets are licensed separately; see `LICENSES/`.
