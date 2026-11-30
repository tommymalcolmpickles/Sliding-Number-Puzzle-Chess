# Sliding Number Puzzle Chess Variant

*Chess, but the board is a sliding puzzle. Each turn: move a piece, or shove a whole 2×2 block (king, bodyguards and all) into the gap.*

**[Play it here](https://tommymalcolmpickles.github.io/Sliding-Number-Puzzle-Chess/)** · Two players, one device · Free forever, no ads, no accounts, no tracking · Based on [xkcd #3139](https://xkcd.com/3139/) · by [u/MrTommyPickles](https://www.reddit.com/user/MrTommyPickles)

## Table of Contents

- [Rules for Sliding Number Puzzle Chess Variant](#rules-for-sliding-number-puzzle-chess-variant)
  - [Overview](#overview)
  - [Board Setup](#board-setup)
    - [Board Structure](#board-structure)
    - [The Gap](#the-gap)
    - [Initial Piece Setup](#initial-piece-setup)
    - [Gap Starting Position](#gap-starting-position)
  - [Gameplay Mechanics](#gameplay-mechanics)
    - [Turn Structure](#turn-structure)
    - [Objective](#objective)
  - [Piece Movement](#piece-movement)
    - [Standard Chess Moves](#standard-chess-moves)
    - [Pawn Rules](#pawn-rules)
    - [Castling](#castling)
    - [Check and Checkmate](#check-and-checkmate)
  - [Sliding Mechanic](#sliding-mechanic)
    - [Sliding Rules](#sliding-rules)
    - [Strategic Impact](#strategic-impact)
  - [Castling](#castling-1)
    - [Eligibility](#eligibility)
    - [Execution](#execution)
  - [Endgame Conditions](#endgame-conditions)
  - [Notation](#notation)
    - [Move Notation](#move-notation)
    - [Slide Notation](#slide-notation)
    - [Game Record](#game-record)
- [Game Instructions](#game-instructions)
  - [Initial Setup](#initial-setup)
    - [Starting the Game](#starting-the-game)
  - [Interface Overview](#interface-overview)
    - [Board Display](#board-display)
    - [Captured Pieces](#captured-pieces)
    - [Game Status](#game-status)
    - [Check Indicator](#check-indicator)
    - [Notation Log](#notation-log)
  - [Making a Move](#making-a-move)
    - [Piece Movement](#piece-movement-interface)
    - [Pawn Double Move](#pawn-double-move)
    - [Castling](#castling-interface)
    - [Captures](#captures)
  - [Sliding a Section](#sliding-a-section)
    - [Selecting a Slide](#selecting-a-slide)
    - [Strategic Notes](#strategic-notes)
  - [Game Progression](#game-progression)
    - [Turn Alternation](#turn-alternation)
    - [Check and Checkmate](#check-and-checkmate-progression)
    - [Draws](#draws)
  - [Tips for Players](#tips-for-players)
    - [Strategic Use of the Gap](#strategic-use-of-the-gap)
    - [Castling Flexibility](#castling-flexibility)
    - [Pawn Play](#pawn-play)
    - [Notation Management](#notation-management)

## Rules for Sliding Number Puzzle Chess Variant

### Overview

Sliding Number Puzzle Chess is a chess variant that integrates standard chess rules with a sliding tile puzzle mechanic. Played on an 8x8 chessboard divided into 16 2x2 sections, one section is an empty "gap" that affects movement and strategy. Players alternate between making standard chess moves or sliding sections to reposition pieces, aiming for checkmate while navigating the dynamic board. All rules are in reference to white's perspective with white starting at the bottom ranks with the King starting to the right of the Queen.

### Board Setup

#### Board Structure

- The game uses an 8x8 chessboard (64 squares), divided into 16 2x2 sections (4 squares each).
- Sections are numbered 1 to 16, left to right, top to bottom:

```
1  2  3  4
5  6  7  8
9 10 11 12
13 14 15 16
```

- Section numbers are only visible through the gap for reference during slides.

#### The Gap

- One 2x2 section is an empty gap, with no pieces or squares present in its four-square area.
- The gap blocks piece movement, checks, and checkmates, acting as a barrier.

#### Initial Piece Setup

- Standard chess arrangement: White pieces on ranks 1 and 2, Black pieces on ranks 7 and 8 (e.g., rooks on a1, h1, a8, h8; kings on e1, e8).

#### Gap Starting Position

- At the start, players choose a hand (left or right), each containing a randomly colored pawn (white or black).
- The chosen pawn's color determines the gap's starting position:
- White: Section 11 (king-side, center for White: e3, f3, e4, f4).
- Black: Section 7 (king-side, center for Black: e5, f5, e6, f6).

### Gameplay Mechanics

#### Turn Structure

- Play begins with White, alternating turns with Black.
- On a player's turn, they choose one action:
- 1. **Move a Piece**: Follow standard chess rules, adjusted for the gap.
- 2. **Slide a Section**: Move an adjacent 2x2 section or group of sections into the gap, shifting all pieces in that section.

#### Objective

- Achieve checkmate by putting the opponent's king in check with no legal escape.
- Stalemate is possible but difficult due to the sliding mechanic's flexibility.

### Piece Movement

#### Standard Chess Moves

- Pieces move as in standard chess (e.g., bishops diagonally, rooks horizontally/vertically, knights in L-shape).
- Pieces cannot move through or land on the gap's four-square area.

#### Pawn Rules

- Pawns are allowed a double move (two squares forward) on their first standard chess move, even if their position changes due to slides.
- En passant is possible on any rank if a pawn uses its double move and lands adjacent to an opponent's pawn. As in standard chess, it must be played on the very next turn: if the opponent replies with any other move, or with a slide, the right is gone.
- Pawns promote as in standard chess upon reaching the opponent's back rank (8 for White, 1 for Black).
- A slide that carries a pawn onto its last rank promotes it at once. The pawn's owner chooses the new piece, even when the opponent made the slide. Such a slide is legal only if no possible choice would leave the sliding player's king in check.

#### Castling

- Castling is permitted as long as King and Rook haven't made a standard chess move yet.
- Kings and Rooks retain castling rights even through slides.
- Vertical and reverse castling is allowed.

#### Check and Checkmate

- A king is in check if threatened by an opponent's piece, ignoring paths blocked by the gap.
- Checkmate occurs when a king is in check with no legal moves (piece moves or slides) to escape.
- The gap can block checks, preventing a piece's attack from reaching the king.

### Sliding Mechanic

#### Sliding Rules

- A player may slide any 2x2 section adjacent to the gap (horizontally or vertically) into the gap's position.
- The entire section, including any pieces, moves to the gap's former position, and the gap moves to the section's original position.
- Slides that would place the player's own king in check are illegal.
- **Ko (no pushing back):** the blocks your opponent just slid can't be slid on your next turn. So you can't push them back along the line they came from, whether by the exact reverse or by a longer push from further along the line. Slides in any other direction are allowed. The restriction lasts for that one turn only, and it doesn't apply after a slide that promoted a pawn. Because an attacking slide can't simply be undone, a slide can deliver checkmate.
- Example: If the gap is in section 11, single slides come from sections 7, 10, 12 or 15, and multi-slides from sections 3 and 9 (if they don't cause check).

#### Multi-Slide
- Move a section two or three steps away in the same row/column, shifting all sections between it and the gap one position toward the gap simultaneously. The gap moves to the starting section's position. (Special thanks to u/TooLateForMeTF for the idea.)

#### Strategic Impact

- Slides can reposition pieces to create discovered checks, block opponent attacks, or set up checkmates.
- Slides do not count as standard chess moves for castling eligibility.

### Castling

#### Eligibility

- The king and rook must not have made a standard chess move (slides do not count).
- They must be exactly 4 or 5 squares apart, horizontally or vertically (no diagonal castling, as rooks move only orthogonally).
- There must be a clear line of sight between king and rook (no pieces or gap in the path).
- The king cannot be in check, move through a square under attack, or end in check.

#### Execution

- The king moves two squares toward the rook, and the rook moves to the square on the opposite side of the king.
- Horizontal castling includes standard setups (e.g., king e1 to g1, rook h1 to f1 for short castling) and mirrored arrangements (e.g., short castling with a rook to the left of the king, like king g1 to e1, rook d1 to f1).
- Vertical castling is possible (e.g., king e1 to e3, rook e5 to e2, if positions align post-slides).

### Endgame Conditions

- **Checkmate**: The game ends when a player's king is in check with no legal moves (piece moves or slides) to escape.
- **Stalemate**: Occurs if a player has no legal moves but is not in check. Stalemate is likely possible but difficult due to sliding options.
- **Draws**: The standard chess draws apply, adapted for slides:
  - **Repetition**: when the same position has appeared three times, the player to move may claim a draw (a "Claim draw" button appears). When it has appeared five times, the game is drawn automatically. Two positions are the same when the pieces, the gap, the player to move, the castling and double-step rights, the en passant possibility and the ko restriction all match.
  - **The 50-move and 75-move rules**: after 50 turns each with no capture, no pawn move and no promotion, the player to move may claim a draw. After 75 turns each, the game is drawn automatically. Slides count as turns and never reset the count, except a slide that promotes a pawn.
  - **Insufficient material**: the game is drawn automatically when neither side could ever give checkmate: king against king, king and bishop or king and knight against king, or kings with only bishops that all stand on the same colour of square. King and rook against king is not on this list: it is rarely winnable here, but mates exist.

### Notation

#### Move Notation

- Uses standard algebraic notation for piece moves (e.g., Nf3, exd5, e8=Q), with + for check and # for checkmate.
- O-O and O-O-O are the standard castles (king e1 to g1 or c1, e8 to g8 or c8). Any other castle, vertical or mirrored, is written as the king's two-square move, e.g. Ke1-e3.

#### Slide Notation

- Slides are denoted with brackets and an arrow: [section number] followed by ↑, ↓, ←, or →.
- Example: "[11]↑" means section 11 slides upward into the gap.
- A slide that gives check or checkmate gets + or #. A slide that promotes a pawn names the square and the piece, e.g. "[11]↓=e1N".

#### Game Record

- Each turn is one action, a move or a slide, and the record lists them in order (e.g., "1.e4 d5 2.[11]↑ Nf6"), ending with the result: 1-0, 0-1 or 1/2-1/2.
- The Copy button copies the record with a header that says where the gap started, which rules and which version of the game were used, the result and how the game ended.

## Game Instructions

### Initial Setup

#### Starting the Game

- The game loads an 8x8 chessboard with standard piece positions and a 2x2 empty gap in either section 7 (e5-f5, e6-f6) or section 11 (e3-f3, e4-f4).
- A dialog prompts the first player to choose a hand (left or right), each containing a randomly colored pawn (white or black).
- The chosen pawn sets the gap's position:
- White pawn: Gap in section 11.
- Black pawn: Gap in section 7.
- White moves first.

### Interface Overview

#### Board Display

- The 8x8 chessboard shows pieces in standard positions, with the gap as an empty 2x2 section.
- Section numbers (1-16) are visible only through the gap to assist with slide selection.

#### Captured Pieces

- Captured pieces are displayed to the left (Black's captures) and right (White's captures) of the board.

#### Game Status

- Text above and below the board shows the current state (e.g., "White to move," "Check. Black to move," "Checkmate, White wins!," "Draw").

#### Check Indicator

- If a king is in check, its individual square (not the entire section) is highlighted red.

#### Notation Log

- Below the board, a record of moves and slides is shown in algebraic notation (e.g., "1.e4 d5 2.[11]↑ Nf6").
- Players can copy the notation to the clipboard by clicking a "Copy" button or reset the game by clicking a "Reset" button.

### Making a Move

#### Piece Movement

- Click a piece to select it. Legal destination squares are highlighted in blue.
- Click a blue square to move the piece.
- If the move is illegal (e.g., blocked by the gap or violates chess rules), no highlights appear.

#### Pawn Double Move

- Pawns can move two squares forward on their first standard chess move, enabling en passant if an opponent's pawn is adjacent post-move.

#### Castling

- Click the king to see castling options (if eligible). Legal castling destinations (two squares toward the rook, horizontally or vertically) are highlighted blue.
- Click the blue square to castle; the rook moves to the opposite side.
- Horizontal castling includes standard (e.g., king e1 to g1, rook h1 to f1) and mirrored setups (e.g., king e1 to c1, rook a1 to d1).

#### Captures

- Capturing a piece moves it to the opponent's capture display (Black's on left, White's on right).

### Sliding a Section

#### Selecting a Slide

- Click the gap's empty 2x2 section. Valid slide sections are highlighted:
- Blue for legal slides (slides that don't put the player's king in check).
- Red for illegal slides (slides causing the player's king to be in check).
- Click a blue-highlighted section to slide it and any sections between it and the gap into the gap.
- The gap moves to the section's original position, and all pieces in the section(s) shift with it.

#### Strategic Notes

- Use slides to reposition pieces, block opponent attacks, or create discovered checks.
- Example: Sliding a section with a rook may open a check by moving the gap.

### Game Progression

#### Turn Alternation

- After a move or slide, the turn switches to the opponent (e.g., White moves, then Black).
- The game status updates to reflect whose turn it is.

#### Check and Checkmate

- If a move or slide puts the opponent's king in check, the king's square turns red, and the status updates (e.g., "Check. Black to move").
- Checkmate ends the game, with the status displaying "Checkmate, [color] wins!".

#### Draws

- When a game is drawn, a dialog says why (e.g., "Stalemate", "the same position has appeared five times").
- When a draw can be claimed (threefold repetition or the 50-move rule), a "Claim draw" button appears next to Copy. The game carries on unless the player to move presses it.
- Before a move or slide that repeats a position for the third or fifth time, or reaches the 50th or 75th turn each without a capture, pawn move or promotion, the game warns you. Choose "Play it anyway" or "Choose another". These are the draws the board alone doesn't show. There is no warning for stalemate or for running out of mating material: those are on the board for both players to see, and setting them up is part of the game.

### Tips for Players

#### Strategic Use of the Gap

- Position the gap to block opponent checks or restrict their piece movement.
- Use slides to create unexpected attacks or escape threats.

#### Castling Flexibility

- Plan slides to align the king and rook for horizontal (standard or mirrored) or vertical castling.

#### Pawn Play

- Use pawn double moves and en passant opportunities to control key squares after slides.

#### Notation Management

- Use the "Copy" button to save the game record for analysis or sharing.
- Use the "Reset" button to start a new game.

## Design Notes

- **One action per turn.** An early prototype allowed a move *and* a slide each turn. It favoured White too much, so each turn is now one or the other, and the tension is what each option costs you.
- **Why ko.** Without it, every slide could be undone on the next turn, so the board could never be a real weapon: no slide could deliver checkmate, and games drifted into repetition. The board is meant for sneak attacks and sneaky escapes, and undoing them makes no sense. Ko protects attacker and defender alike. Up to v1.2 ko forbade only the exact reverse slide, but in nearly half of slide-for-slide replies players simply pushed the blocks home by a longer route, so since v1.3 ko covers the whole line.
- **Why multi-slide.** It's the real sliding-puzzle push: a whole row or column of tiles moves at once. Suggested by u/TooLateForMeTF.
- **What stays chess.** Every standard rule holds, blocks never change a square's colour, and the starting position is the real one.
- **The rules are tested.** See "How the Rules Are Tested" below.

## How the Rules Are Tested

The rules live in `js/rules/` as plain functions with no connection to the page, so the same code runs the game and the tests. Run them with `npm test` (Node 20 or newer, nothing to install).

- **Rule tests.** Each rule has tests: castling in every direction, en passant, sliding, ko, promotion by slide, checkmate and stalemate, the draw rules, and the game record. They include the positions where earlier versions went wrong, such as the checkmate a player reported on Reddit.
- **Two engines must agree.** The rules were rewritten once. The new code is played against a frozen copy of the old over about 1,400 random games, and at every turn both must list the same legal actions and reach the same position.
- **The page is tested by clicks.** The real game code runs on a stand-in page and is driven by taps on squares and blocks.
- **Perft.** "Perft" counts every sequence of legal actions to a fixed depth from a fixed position. Chess programmers use it to catch move-generation mistakes: if a change to the rules alters any count, a test fails. A promotion counts once per choice of piece.

| Position | Depth 1 | Depth 2 | Depth 3 | Depth 4 |
|---|---|---|---|---|
| Start, gap on White's side (e3-f4) | 21 | 538 | 12,350 | 332,363 |
| Start, gap on Black's side (e5-f6) | 26 | 558 | 15,101 | 355,126 |

Depth 1 is 15 piece moves plus 6 slides with the gap on White's side, and 20 plus 6 with the gap on Black's side. The deeper counts come from this game's own engine (two versions of it agree on depths 1 to 3); no independent program has confirmed them yet. If you write your own implementation of these rules and get different numbers, please open an issue.

## Running It Locally

The game is a static page with no dependencies and no build step. Browsers won't load its scripts from a file, so serve it:

```
npm start
```

Then open http://localhost:8080.

## Credits

- Based on [xkcd #3139 "Chess Variant"](https://xkcd.com/3139/) by Randall Munroe. This is an unofficial fan project, not affiliated with xkcd.
- Multi-slide idea: u/TooLateForMeTF.
- Sounds: [Kenney](https://kenney.nl), CC0. See `LICENSES/`.
- Ideas and bug reports are welcome in [Issues](https://github.com/tommymalcolmpickles/Sliding-Number-Puzzle-Chess/issues). Pull requests are not accepted.

## Privacy

The game is free forever, with no tracking, no accounts and no ads. It stores nothing and sends nothing. The host, GitHub Pages, logs IP addresses for security.

## Copyright

Copyright © 2025–2026 MrTommyPickles. All rights reserved. See `LICENSE`.

Third-party assets are licensed separately; see `LICENSES/`.
