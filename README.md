# Sliding Number Puzzle Chess

[![Tests](https://github.com/tommymalcolmpickles/Sliding-Number-Puzzle-Chess/actions/workflows/tests.yml/badge.svg)](https://github.com/tommymalcolmpickles/Sliding-Number-Puzzle-Chess/actions/workflows/tests.yml)

*Chess, but the board is a sliding puzzle. Each turn: move a piece, or shove a whole 2×2 block (king, bodyguards and all) into the gap.*

**[Play it here](https://tommymalcolmpickles.github.io/Sliding-Number-Puzzle-Chess/)** · Two players, one device · Based on [xkcd #3139](https://xkcd.com/3139/) · by [u/MrTommyPickles](https://www.reddit.com/user/MrTommyPickles) · [Changes](CHANGELOG.md)

![A short game: White pushes two blocks down into the gap, dragging Black's king into the queen's line. Every slide Black could make is then barred, three by ko and three because they would leave the king in check, so Black blocks with a pawn.](assets/demo.gif)

## Quick start

1. Each turn: move a piece, **or** slide a block into the gap.
2. To slide, tap **Slide** (or the gap), then an arrow.
3. A block two or three away from the gap pushes the whole line.
4. The blocks your opponent just slid can't be pushed back on your very next turn (ko).

The comic's rules, plus multi-slide (suggested by u/TooLateForMeTF) and ko.

## Contents

- [Rules](#rules)
  - [1. Overview](#1-overview)
  - [2. The board](#2-the-board)
  - [3. Turns](#3-turns)
  - [4. Moving pieces](#4-moving-pieces)
  - [5. Pawns: double steps, en passant and promotion](#5-pawns-double-steps-en-passant-and-promotion)
  - [6. Castling](#6-castling)
  - [7. Sliding](#7-sliding)
  - [8. Check, checkmate and stalemate](#8-check-checkmate-and-stalemate)
  - [9. Draws and resignation](#9-draws-and-resignation)
  - [10. Notation](#10-notation)
  - [11. Odd cases, at a glance](#11-odd-cases-at-a-glance)
- [How to play](#how-to-play)
- [Tips](#tips)
- [Endgames are different here](#endgames-are-different-here)
- [Design notes](#design-notes)
- [Related variants](#related-variants)
- [How the rules are tested](#how-the-rules-are-tested)
- [Running it locally](#running-it-locally)
- [Credits](#credits)
- [Privacy](#privacy)
- [Copyright](#copyright)

---

# Rules

The rules are numbered so they can be cited in bug reports and tests (for example "rule 7.6"). They're written from White's point of view: White starts on ranks 1 and 2, with the king to the right of the queen.

**In one sentence:** everything in standard chess holds, except that the board is cut into sixteen 2×2 blocks with one empty, and on your turn you may slide blocks into the gap instead of moving a piece.

This version is **the comic's rules plus two stated additions:**
- multi-slide, suggested by u/TooLateForMeTF;
- the ko rule (7.7), which stops the blocks just slid being pushed back on the very next turn.

## 1. Overview

1.1. Sliding Number Puzzle Chess is standard chess played on a board that moves. Two players, White and Black, take turns. On each turn a player either moves a piece or slides part of the board.

1.2. The aim is to checkmate the opponent's king (8.2).

1.3. Every rule of standard chess applies unless a rule below changes it.

## 2. The board

2.1. **Setup.** The game uses a standard 8×8 board with the standard starting position: White on ranks 1 and 2, Black on ranks 7 and 8; rooks on a1, h1, a8 and h8; kings on e1 and e8.

2.2. **Blocks.** The board is divided into sixteen **blocks** of 2×2 squares. A block is named by its lower-left square, as White sees the board:

```
        a   b   c   d   e   f   g   h
  8   +-------+-------+-------+-------+
  7   |  a7   |  c7   |  e7   |  g7   |
  6   +-------+-------+-------+-------+
  5   |  a5   |  c5   |  e5   |  g5   |
  4   +-------+-------+-------+-------+
  3   |  a3   |  c3   |  e3   |  g3   |
  2   +-------+-------+-------+-------+
  1   |  a1   |  c1   |  e1   |  g1   |
      +-------+-------+-------+-------+
```

So block **e3** is the four squares e3, f3, e4 and f4. Every block name is a square on files a, c, e or g and ranks 1, 3, 5 or 7.

2.3. **The gap.** One block is empty: the **gap**. It has no squares in it. Nothing can stand on it, move onto it or move through it (4.2).

2.4. **Block names belong to places, not to the tiles.** When blocks slide, the names stay where they are: "e3" always means the block position covering e3–f4, whatever is in it now. Square names work the same way. A slide moves the squares' *contents* (pieces and the board beneath them), so after a slide, the square called e4 may hold what used to be on e6.

2.5. **Colours never change.** A block always moves by a whole number of blocks, so every square keeps its light or dark colour. Bishops stay on their colour, as in chess.

2.6. **The starting gap.** Before the first move, the gap is placed at random, with equal chances, at one of two blocks:
- **the e3 gap** (White's side): e3, f3, e4, f4 are empty;
- **the e5 gap** (Black's side): e5, f5, e6, f6 are empty.

These are the only two starting positions. The game shows which one was drawn before White's first move, and writes it into the game record.

## 3. Turns

3.1. White moves first. The players then alternate.

3.2. On each turn, a player takes exactly **one action**:
- **a move:** move one of their own pieces, following rules 4–6; or
- **a slide:** slide one block, or a line of two or three blocks, into the gap, following rule 7.

3.3. A player may never take an action that leaves their own king in check (8.1).

3.4. A player who has no legal action is either checkmated (8.2) or stalemated (8.3).

## 4. Moving pieces

4.1. Pieces move and capture as in standard chess.

4.2. **The gap blocks movement:**
- a piece can't move onto a gap square;
- a rook, bishop or queen can't move through the gap: its line stops at the gap's edge;
- a king or pawn can't step onto the gap.

4.3. **Knights jump over the gap.** A knight's move is a leap, so the gap between its start and end squares doesn't matter. A knight still can't land on the gap.

4.4. **Pawns always move toward the opponent's side:** White's pawns toward rank 8, Black's toward rank 1, wherever a slide has carried them.

## 5. Pawns: double steps, en passant and promotion

5.1. **Double step.** A pawn that has **never made a move** may advance two squares straight forward, from any square, if both squares are empty and neither is part of the gap. Slides don't count as moves, so a pawn keeps this right however often it has been slid, even if it has been slid away from its starting rank or onto its own first rank.

5.2. **A double step may reach the last rank.** A never-moved pawn slid to its sixth rank may double-step onto its eighth rank and promote (5.5).

5.3. **En passant.** When a pawn makes a double step, the square it passed over becomes the **en passant square**, unless the double step promoted the pawn (then there is none).
- On the **very next turn only**, an enemy pawn that could capture onto that square diagonally may do so, removing the pawn that double-stepped.
- If the next turn is anything else (another move, or any slide), the right is gone.
- En passant is possible on any rank.

5.4. **Promotion by move.** A pawn that moves onto its last rank (rank 8 for White, rank 1 for Black) is replaced by a queen, rook, bishop or knight of its own colour, chosen by its owner, as in chess.

5.5. **Promotion by slide.** If a slide carries a pawn onto its last rank, that pawn promotes at once.
- **The pawn's owner chooses** the new piece, even when the opponent made the slide. If one slide promotes two pawns, the owner chooses for each.
- The slide is legal only if **no possible choice** would leave the sliding player's king in check (7.6).
- After the choice, the turn passes to the opponent of the player who slid, as usual.

## 6. Castling

6.1. **Rights.** A king and a rook of the same colour may castle together if **neither has ever made a move**. Slides don't count as moves, so castling rights survive any number of slides. A rook created by promotion counts as having moved, so it can never castle.

6.2. **Where.** The rook must be on the same rank **or the same file** as the king, **3 or 4 squares away**. That allows the standard castles, mirrored castles (with the rook on the "wrong" side after slides) and vertical castles along a file.

6.3. **Conditions.** All of these must be true:
- every square between the king and the rook is empty, and none is part of the gap;
- the king is not in check;
- the square the king passes over and the square it lands on are not attacked, and neither is part of the gap;
- after castling, the king is not in check (with both king and rook on their new squares).

6.4. **How.** The king moves two squares toward the rook. The rook moves to the square the king passed over, on the king's other side.

6.5. **Examples:**
- standard short castling: king e1 → g1, rook h1 → f1;
- standard long castling: king e1 → c1, rook a1 → d1;
- mirrored short castling after slides: king g1 → e1, rook d1 → f1;
- vertical castling after slides: king e1 → e3, rook e5 → e2.

## 7. Sliding

7.1. **What a slide is.** A slide moves one block, or a straight line of up to three blocks, one block-step toward the gap.
- **Single slide:** a block next to the gap (left, right, above or below) moves into the gap. The gap takes its place.
- **Multi-slide:** a block two or three blocks away from the gap, in the same row or column of blocks, pushes the whole line: every block between it and the gap moves one step toward the gap at the same time. The gap ends up where the far block was.

7.2. **Six options.** Because the board is 4 blocks by 4, the gap always has exactly three blocks in its row and three in its column. There are therefore always exactly six possible slides (before legality, 7.6, and ko, 7.7, remove some). For example, with the gap at e3: single slides from e5, c3, g3 and e1, and multi-slides from e7 (two blocks) and a3 (two blocks).

7.3. **Everything moves together.** A sliding block carries its squares and everything on them, pieces of **either colour**, kings included. Either player may slide any block, including blocks holding only the opponent's pieces, and empty blocks.

7.4. **Slides never capture.** Blocks only move into the empty gap, so no piece is ever removed by a slide.

7.5. **Slides aren't moves for rights.** Sliding a piece never counts as that piece having moved. Castling rights (6.1) and double-step rights (5.1) are unchanged by slides.

7.6. **Legality.** A slide is illegal if, afterwards, the **sliding player's own** king is in check. (For a slide that promotes, see 5.5.) A slide may give check or checkmate to the opponent.

7.7. **Ko: no pushing back.** The blocks the opponent moved with their **immediately preceding slide** can't be slid on this turn:
- **No push back along the line.** That forbids the exact reverse and also the longer pushes from further along the same line that would bring the blocks home by another route. For example, after a single slide from e5 into e3, both e3 (straight back) and e1 (pushing e1 and e3 together) are forbidden. Slides into the gap from the other directions are allowed.
- **After a multi-slide,** every block it moved is protected, so no push back along that line is allowed, whatever its length.
- **Only the immediately preceding turn counts.** If the opponent's last action was a move, ko doesn't apply. The blocks may be slid back later, after another action has been played. Long cycles are handled by the repetition rules (9.2).
- **A promoting slide creates no ko**, because sliding back would not un-promote the pawn.
- The rule protects both sides equally: an attacker's sneak attack and a defender's escape both hold for at least one turn.

## 8. Check, checkmate and stalemate

8.1. **Check.** A king is in check when an enemy piece attacks its square. The gap blocks lines of attack exactly as it blocks movement (4.2), so a line through the gap doesn't give check. Knights attack over the gap (4.3).

8.2. **Checkmate.** A player whose king is in check and who has **no legal action**, neither a move nor a slide, is checkmated and loses. Checkmate can be delivered by a move or by a slide.

8.3. **Stalemate.** A player who is not in check and has no legal action is stalemated. The game is a draw. With six slides available most turns, this is rare.

## 9. Draws and resignation

These follow FIDE's Laws of Chess, adapted for slides.

9.1. **Agreed draw.** A player may offer a draw on their turn. If the opponent accepts, the game is drawn.

9.2. **Repetition.**
- **Threefold:** the player to move may **claim** a draw when the same position is about to appear, or has just appeared, for the third time.
- **Fivefold:** the game is drawn **automatically** when the same position appears for the fifth time.
- **The same position** means all of these are the same: the pieces on every square; where the gap is; who is to move; every castling right; which pawns still have their double-step right; the en passant possibility; and the ko restriction (7.7). Which physical tile is where doesn't matter, only what the board shows. The starting position counts as an appearance.

9.3. **The 50-move and 75-move rules.**
- If both players have each made **50 consecutive turns** with no capture, no pawn move and no promotion, the player to move may **claim** a draw.
- At **75** turns each, the game is drawn **automatically**, unless the last action delivered checkmate.
- **Slides count as turns** for this count. A slide never resets it, **except a slide that promotes a pawn**, which resets it as any promotion does.

9.4. **Insufficient material.** The game is drawn automatically when neither player can possibly checkmate:
- king against king;
- king and bishop against king;
- king and knight against king;
- kings and bishops only, with every bishop on the same colour of square.

King and rook against king is **not** on this list. It's rarely winnable here (see [Endgames are different here](#endgames-are-different-here)), but mates exist, so the 50-move rule decides it.

9.5. **Resignation.** A player may resign on their turn. The opponent wins.

## 10. Notation

10.1. **Moves** use standard algebraic notation: `Nf3`, `exd5`, `Nbd7`, `e8=Q`, `O-O`, `O-O-O`, with `+` for check and `#` for checkmate.

10.2. **Slides** are written `@` + the block that is pushed + `-` + the gap it moves toward:
- `@e5-e3`: the block at e5 slides down into the gap at e3;
- `@e7-e3`: a multi-slide: the block at e7 pushes the line down, so e7 → e5 and e5 → e3, and the gap ends up at e7;
- `@g5-e5+`: a slide that gives check; `@c3-c1#`: a slide that gives checkmate.

10.3. **Promotion by slide:**
- your own pawn: `@a5-a7=Q`;
- the opponent's pawn, or more than one pawn: name each promoted square and the owner's choice, e.g. `@e3-e1=e1N` (White's slide promotes Black's pawn on e1, and Black chose a knight).

10.4. **Castling:** `O-O` when the king castles from e1 to g1 (or e8 to g8), `O-O-O` when it castles from e1 to c1 (or e8 to c8). Any other castle is written as the king's two-square move with a hyphen, e.g. `Ke1-e3` (vertical) or `Kg1-e1` (mirrored).

10.5. **Results:** `1-0` (White wins), `0-1` (Black wins), `1/2-1/2` (draw).

10.6. **The game record** starts with a header that makes it replayable:

```
[Event "Casual game"]
[Variant "Sliding Number Puzzle Chess"]
[Rules "line-ko"]
[GapStart "e5"]
[Result "1-0"]
[Termination "Checkmate by slide"]

1. e4 d5 2. exd5 Qxd5 3. Nc3 Qa5 4. d4 c6 5. Nf3 Nd7 ... 23. @c3-c1# 1-0
```

Ko needs no notation: which slide is forbidden always follows from the previous turn.

## 11. Odd cases, at a glance

| Case | Ruling | Rule |
|---|---|---|
| A knight's path crosses the gap | Allowed; it can't land on the gap | 4.3 |
| A rook's line runs into the gap | It stops at the gap's edge, for moving and for giving check | 4.2, 8.1 |
| Sliding the opponent's king | Allowed: any block, any pieces | 7.3 |
| A never-moved pawn slid elsewhere | Still has its double step, from any square | 5.1 |
| A pawn slid onto its own first rank | Moves forward normally (and may double-step if it never moved) | 4.4, 5.1 |
| A double step lands on the last rank | Allowed; it promotes; no en passant square | 5.2, 5.3 |
| En passant after a slide reply | Not allowed: the right lasted one turn only | 5.3 |
| A slide promotes your opponent's pawn | They choose the piece; your slide must be safe whatever they choose | 5.5 |
| Castling vertically, or with the rook on the other side | Allowed, if king and rook never moved and the conditions hold | 6.2, 6.3 |
| A slide that exposes your own king | Illegal | 7.6 |
| Pushing back the blocks your opponent just slid | Illegal on that turn (ko); allowed later | 7.7 |
| Reversing a promoting slide | Allowed (it isn't an undo) | 7.7 |
| Mate by slide | Allowed, and it ends the game | 8.2 |
| Sliding forever to avoid losing | The 50/75-move and repetition rules end it | 9.2, 9.3 |

---

# How to play

## Starting a game

- The **New game** card says **"Two players, one device"**. Playing alone? You control both sides.
- It shows where the gap starts, drawn at random: "Starting gap: **e3** (White's side)" or "**e5** (Black's side)", with a small map of the blocks.
- Tap **Start: White moves first**. The board shows the gap's block emptying.
- Your game is saved in this browser after every turn. If you leave it unfinished, the game offers **Resume game?** when you come back.

## The screen

- **The board** is the largest thing on the screen. Black's label is just above it and White's just below, each with the pieces that player has captured.
- **The status line** under the board says whose turn it is, with a disc in that player's colour: "White to move", or "White · Slide" while sliding. It says "Check" when that player's king is in check, and the result when the game ends.
- **The toolbar** under the status line holds **Move | Slide**, **New**, **Moves** and **Menu**, and **Undo** when takebacks are on.
- **The gap** is the dark recess, labelled with its block name ("e3").
- **The last action** stays marked until the next one. After a move, its two squares are tinted. After a slide, each block that moved is outlined where it now stands, with an arrow along the way it went.
- **On a phone turned sideways,** the board takes the full height, and the labels, status line and toolbar run down a column beside it.
- **Describe board** (in the Menu, and a button just before the board for keyboard players) reads the position out in words: whose turn it is, check, the gap, any slides ko forbids, the last action, then every block and its pieces.
- **The move list** starts folded away. **Moves** opens it (the button shows how many actions have been played), beside the board on a wide screen and under the toolbar on a phone, and the game remembers whether you left it open. Tap an action to see the board as it stood after it, and **Back to game** to return. Under the list you can **type** a move or a slide instead of tapping, for example `Nf3`, `O-O` or `@e5-e3`.
- **Menu** holds New game, Resign, Offer draw, Copy game link, Copy as text, Describe board, How to Play and Settings. **Claim draw** appears in the status line when you may claim one.
- **"Moves without progress: 43 / 50"** appears in the status line once 40 turns each have passed without a capture, a pawn move or a promotion.

## Moving a piece

- Tap one of your pieces. Its legal moves are marked: a **dot** for a move, a **ring** for a capture. Tap one to move.
- A piece with no legal move says why: it's blocked, it's pinned, or your king is in check.
- **Castling:** tap the king. If castling is legal, the square two steps toward the rook is marked, including vertical and mirrored castles.
- **Promotion:** choose the new piece in the dialog.

## Sliding

- Tap **Slide** (or the gap) to switch to sliding. Tap **Move** (or the gap again) to switch back.
- The six possible slides are marked on their blocks:
  - **blue arrow with a number:** a legal slide. The number is how many blocks it moves;
  - **red ✗:** illegal, because it would leave your king in check. Tap it to see the check it would open;
  - **grey dashed outline with a struck-out arrow:** blocked by **ko**, because it would push back the blocks your opponent just slid.
- Tap an arrow to slide. A block two or three away from the gap pushes the whole line.
- **On a touch screen, a multi-slide takes two taps.** The first shows where the blocks and their pieces would land. The second plays it. A tap anywhere else cancels. Settings can ask for this on every slide, or never.
- **When a slide gives check,** the line it opened is drawn from the attacker to the king.
- **If your slide promotes your opponent's pawn,** they choose the piece: "Black chooses: your pawn on e1 promotes."

## Settings

Settings are in the Menu and are saved in this browser.

- **Piece set:** Standard, or Bold: solid shapes with a strong outline that are easier to see on a small screen or with low vision.
- **Sound**, **Animation** (Normal, Fast or Off) and **Confirm slides** (Multi-slides only, All slides or Off).
- **Show block names** labels every block, not only the gap.
- **Show castling and double-step rights** marks kings and rooks that may still castle with a small square, and pawns that may still double-step with a small dot.
- **Show block seams** draws faint lines between the blocks.
- **High-contrast highlights** makes the marks on the board stronger.
- **Allow takebacks** adds an **Undo** button to the toolbar that takes back the last turn. It's off unless you turn it on.
- **Clear saved data** removes the saved game, your settings and the first-run tips from this browser.

## How a game ends

- **The end card** says how the game ended and why, for example "Checkmate by slide: White wins", "Stalemate: Black has no legal move or slide" or "Draw: threefold repetition claimed". The final position stays visible behind it, with the losing king on its side.
- Its buttons: **Rematch** (a new random gap, at once), **Copy game link** and **View board**. After View board, tap the board to bring the card back.
- **Game links** open the game in a replay view, with buttons to step through it.
- **Resign** and **Offer draw** are in the Menu. A draw offer asks the other player to accept or decline.
- **Draws you can claim** (threefold repetition, the 50-move rule) appear as a **Claim draw** button in the status line when they're available. Automatic draws (fivefold repetition, the 75-move rule, insufficient material, stalemate) end the game by themselves.
- **Before a move or slide that repeats a position for the third or fifth time, or reaches the 50th or 75th turn each without progress,** the game warns you and lets you choose another action. These are the draws the board alone doesn't show. There is no warning for stalemate or for running out of mating material: those are on the board for both players to see, and setting them up is part of the game.

---

# Tips

- **The gap is a wall.** Lines of attack stop at it. Put it between your king and an enemy rook, or keep it away from your opponent's king when you attack.
- **Your slide can't be taken back for a turn. Make that turn count.** Ko means a slide that exposes the enemy king or drags it into the open holds for at least one full turn.
- **Watch the opponent's six slides,** not just their pieces. A slide can open a line to your king from across the board.
- **Slide the king and his guard.** Any block can move, including the one your opponent's king is hiding in.
- **The sixth rank is the new seventh.** A pawn on its sixth rank is one slide away from promoting, and the opponent may be the one who slides it there.
- **Castling is flexible.** Line up king and rook with slides, and castle along a file or with the rook on the other side.
- **Double steps survive slides.** A pawn that has never moved keeps its two-square move wherever it is.
- **Share the game.** Copy game link from the end card or the menu: anyone who opens the link can replay the whole game.

# Endgames are different here

Chess endgame instincts are partly wrong in this variant, because the defending king can slide away. These facts come from complete endgame tables computed for this variant under the ko rule:
- **King and queen against king is always a win,** but can take up to **18 moves** (10 in chess).
- **King and rook against king is usually a draw.** Only about 1% of positions are wins. The lone king escapes by sliding.
- **King and bishop, or king and knight, against king can never mate,** as in chess.
- **Mates by slide exist:** in some positions a slide is the only winning move.

---

# Design notes

**The five pillars.** Every design decision is checked against these:
1. **Real chess, unbroken.** Every standard rule holds, and chess skill and square colours carry over intact.
2. **The board is a weapon either player can use.** Any block can be slid by either side, carrying anyone's pieces, and a slide can't be undone straight away.
3. **One choice per turn: move or slide.** The tension is what each option costs you.
4. **Readable at a glance, satisfying to touch.** The gap, the six slide options and the last slide are always visible, and a slide feels like pushing a real tile.
5. **An honest lineage.** The comic's rules plus two stated additions (multi-slide, credited to u/TooLateForMeTF, and ko). Everything else is a labelled variant.

- **One action per turn.** An early prototype allowed a move *and* a slide each turn. It favoured White too much, so each turn is now one or the other, and the tension is what each option costs you.
- **Why ko.** Without it, every slide could be undone on the next turn, so the board could never be a real weapon: no slide could deliver checkmate, and games drifted into repetition. The board is meant for sneak attacks and sneaky escapes, and undoing them makes no sense. Ko protects attacker and defender alike. Up to v1.2 ko forbade only the exact reverse slide, but in nearly half of slide-for-slide replies players simply pushed the blocks home by a longer route, so since v1.3 ko covers the whole line.
- **Why multi-slide.** It's the real sliding-puzzle push: a whole row or column of tiles moves at once. Suggested by u/TooLateForMeTF.
- **What stays chess.** Every standard rule holds, blocks never change a square's colour, and the starting position is the real one.

# Related variants

- **Shifting Chess** (Howe, 1997): movable board sections.
- **Earthquake Chess** (Betza, 1996): a board that changes during play.
- **Duck Chess:** a shared blocker that either player moves. Here, the board itself is the duck, and you move it *instead of* a piece.

# How the rules are tested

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

# Running it locally

The game is a static page with no dependencies and no build step. Browsers won't load its scripts from a file, so serve it:

```
npm start
```

Then open http://localhost:8080.

The in-game How to Play is generated from this README: after editing the rules, How to play, Tips or Endgames sections, run `npm run howto`. A test fails if the two differ.

The pieces are drawn from `assets/pieces/`: after changing a piece file, run `npm run pieces`.

The animation above and the link-preview image are recorded from the game itself: with the game served, run `node tools/make-media.mjs <path to Chrome>`.

# Credits

- Based on [xkcd #3139 "Chess Variant"](https://xkcd.com/3139/) by Randall Munroe. This is an unofficial fan project, not affiliated with xkcd.
- Multi-slide idea: u/TooLateForMeTF.
- Chess pieces: the Cburnett set by Colin M.L. Burnett, used under the BSD licence. The Bold set is made from [Kenney](https://kenney.nl)'s Board Game Icons, CC0. See `LICENSES/`.
- Icons: [Material Symbols](https://fonts.google.com/icons) by Google, Apache License 2.0. See `LICENSES/`.
- Sounds: [Kenney](https://kenney.nl), CC0. See `LICENSES/`.
- Ideas and bug reports are welcome in [Issues](https://github.com/tommymalcolmpickles/Sliding-Number-Puzzle-Chess/issues). **Report a rules bug**, at the foot of the game page, opens a new issue with your game's replay link and record filled in. Pull requests are not accepted.

# Privacy

The current version saves your game in progress and your settings in this browser, and sends nothing anywhere. Game links keep the game after the `#` in the address, which browsers never send to the website. **Report a rules bug** opens a new GitHub issue with your game's replay link and record filled in; it's sent only if you submit it there. The host, GitHub Pages, logs IP addresses for security.

# Copyright

Copyright © 2025–2026 MrTommyPickles. All rights reserved. See `LICENSE`.

Third-party assets are licensed separately; see `LICENSES/`.
