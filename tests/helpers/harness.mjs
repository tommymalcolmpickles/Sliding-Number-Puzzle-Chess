// Test harness: plays the real Game in Node, without a browser.
//
// The Game runs on a stand-in page (fake-page.mjs), so everything a player's action
// triggers is the real code: the rules in js/rules/, the move list, the result dialogs.
// Promotion choices are answered from g.promoChoice instead of a click.
//
// Squares are named as on the board ("e4"). Blocks (the 2x2 sections) are named by their
// lower-left square from White's side: a1, c1, e1, g1, a3 ... g7. So block e3 = e3, f3, e4, f4.
import { createGame, setPosition } from './fake-page.mjs';
import { positionKey, sqName, isGapSquare } from '../../js/rules/core.js';

const FILES = 'abcdefgh';

/** "e4" -> { r, c } (row 0 is rank 8). */
export function sq(name) { return { r: 8 - Number(name[1]), c: FILES.indexOf(name[0]) }; }
/** { r, c } -> "e4". */
export function name(p) { return sqName(p.r * 8 + p.c); }
/** Block name "e3" -> { sr, sc } (block row 0 is the top, ranks 7-8). */
export function block(blockName) {
  const file = FILES.indexOf(blockName[0]), rank = Number(blockName[1]);
  if (file < 0 || file % 2 !== 0 || rank % 2 !== 1) throw new Error('bad block name ' + blockName);
  return { sr: (7 - rank) / 2, sc: file / 2 };
}
/** { sr, sc } -> block name. */
export function blockName(b) { return FILES[b.sc * 2] + (7 - b.sr * 2); }

/**
 * Create a game.
 *   pieces: null for the standard starting position, or a string such as
 *           "wKe1 wRh1 bKe8 bP*e4". A "*" after the piece letter means that piece has
 *           already made a move (so it has no castling or double-step right).
 *   gap:    the block where the gap is, e.g. "e3" (the default) or "e5".
 *   toMove: "w" or "b".
 */
export function makeGame({ pieces = null, gap = 'e3', toMove = 'w' } = {}) {
  const g = createGame();
  setPosition(g, pieces, { gap, toMove });

  // Promotions. The real dialog waits for a click; this stub records who was asked and
  // answers with g.promoChoice once the game code has returned, as a later click would.
  g.promoChoice = 'q';   // one piece, or a list to use in order
  g.promoAsked = [];
  g.pendingPromos = [];
  g.promotionManager.showPromotion = (color, r, c, cb) => {
    g.pendingPromos.push(() => {
      const choice = Array.isArray(g.promoChoice) ? g.promoChoice.shift() : g.promoChoice;
      g.promoAsked.push({ color, square: sqName(r * 8 + c), choice });
      cb(choice);
    });
  };
  // Draw warnings: recorded in g.warnings and answered "Play it anyway", unless a test
  // sets g.acceptWarnings = false.
  g.warnings = [];
  g.acceptWarnings = true;
  g.dialogManager.showWarning = (message, onPlay, onCancel) => {
    g.warnings.push(message);
    (g.acceptWarnings ? onPlay : onCancel)();
  };
  return g;
}

function answerPromos(g) {
  while (g.pendingPromos.length) g.pendingPromos.shift()();
}

/** Play a move the way the page does. Returns { ok, why }. */
export function move(g, from, to) {
  if (g.over) return { ok: false, why: 'game over' };
  const f = sq(from), t = sq(to);
  const p = g.board.pieceAt(f);
  if (!p || p.c !== g.toMove) return { ok: false, why: 'not your piece' };
  const ok = g.tryMakeMove(f, t);
  answerPromos(g);
  return { ok, why: ok ? null : 'illegal move' };
}

/** Push the named block toward the gap, the way the page does. Returns { ok, why }. */
export function slide(g, pushedBlock) {
  if (g.over) return { ok: false, why: 'game over' };
  const { sr, sc } = block(pushedBlock);
  const { legal, illegal, ko } = g.moveGenerator.legalSlideTargets();
  const at = t => t.sr === sr && t.sc === sc;
  if (ko.some(at)) return { ok: false, why: 'ko' };
  const refused = illegal.find(at);
  if (refused) return { ok: false, why: refused.reason };
  if (!legal.some(at)) return { ok: false, why: 'not in line with the gap' };
  g.executeSlide(sr, sc);
  answerPromos(g);
  return { ok: true, why: null };
}

/** The six slide options, as sorted block names, for the side to move or for `color`. */
export function slides(g, color = g.toMove) {
  const { legal, illegal, ko } = g.moveGenerator.legalSlideTargets(color);
  const names = list => list.map(blockName).sort();
  return { legal: names(legal), illegal: names(illegal), ko: names(ko) };
}

/** Legal destination squares of the piece on `from`, sorted. */
export function legal(g, from) { return g.moveGenerator.legalMoves(sq(from)).map(name).sort(); }

/** The move list as plain text. */
export function record(g) { return g.notation.plainMoves.join(' '); }

/** What stands on a square: "wK", "bP", or null. */
export function at(g, square) {
  const p = g.board.pieceAt(sq(square));
  return p ? p.c + p.t.toUpperCase() : null;
}

/** The gap's block name. */
export function gapAt(g) { return blockName(g.board.gap); }

/** True if any piece sits on a gap square (a corrupted board). */
export function pieceInGap(g) {
  const pos = g.match.position;
  return pos.squares.some((p, i) => p && isGapSquare(pos, i));
}

/** The repetition key of the current position (equal keys mean "the same position"). */
export function keyOf(g) { return positionKey(g.match.position, g.match.rules); }

/** A text picture of the board, for failure messages. */
export function boardText(g) {
  const rows = [];
  for (let r = 0; r < 8; r++) {
    let s = (8 - r) + ' ';
    for (let c = 0; c < 8; c++) {
      if (g.board.isGapSquare(r, c)) { s += g.board.pieceAt({ r, c }) ? '!' : '#'; continue; }
      const p = g.board.pieceAt({ r, c });
      s += p ? (p.c === 'w' ? p.t.toUpperCase() : p.t) : '.';
    }
    rows.push(s);
  }
  rows.push('  abcdefgh');
  return rows.join('\n');
}
