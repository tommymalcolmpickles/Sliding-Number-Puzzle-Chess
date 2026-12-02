# The full rules

These are the complete rules of [Sliding Number Puzzle Chess](README.md), numbered so they can be cited in bug reports and tests (for example "rule 7.6"). New to the game? Start with [Learn to play](README.md#learn-to-play), which teaches the same rules in plain words with pictures.

They're written from White's point of view: White starts on ranks 1 and 2, with the king to the right of the queen.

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
- **A promoting slide is covered too.** Its blocks can't be pushed straight back on the next turn, like any other slide's. (From v1.3 to v1.6 a promoting slide created no ko; games recorded under those rules, `[Rules "line-ko"]`, are still replayed that way.)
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

King and rook against king is **not** on this list. It's rarely winnable here (see [Endgames are different here](README.md#endgames-are-different-here)), but mates exist, so the 50-move rule decides it.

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
[Rules "full-ko"]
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
| Pushing back a promoting slide | Illegal on that turn, like any slide (ko) | 7.7 |
| Mate by slide | Allowed, and it ends the game | 8.2 |
| Sliding forever to avoid losing | The 50/75-move and repetition rules end it | 9.2, 9.3 |
