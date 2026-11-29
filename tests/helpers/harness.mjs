// Test harness: runs the real game engine in Node, without a browser.
//
// It builds a Game-shaped object on Game.prototype, so the real rule code runs unchanged
// (tryMakeMove, executeSlide, finishTurnAfterMove/Slide, updateCheckFlags, snapshot, restore).
// Only the parts that touch the page (renderer, dialogs' elements, audio) are stubbed.
//
// Squares are named as on the board ("e4"). Blocks (the 2x2 sections) are named by their
// lower-left square from White's side: a1, c1, e1, g1, a3 ... g7. So block e3 = e3, f3, e4, f4.
import Board from '../../js/Board.js';
import MoveGenerator from '../../js/MoveGenerator.js';
import EnPassantManager from '../../js/EnPassantManager.js';
import RepetitionManager from '../../js/RepetitionManager.js';
import PromotionManager from '../../js/PromotionManager.js';
import Notation from '../../js/Notation.js';
import DialogManager from '../../js/DialogManager.js';
import Game from '../../js/Game.js';
import { secIndex, sqName } from '../../js/Constants.js';

const FILES = 'abcdefgh';

/** "e4" -> { r, c } (row 0 is rank 8). */
export function sq(name) { return { r: 8 - Number(name[1]), c: FILES.indexOf(name[0]) }; }
/** { r, c } -> "e4". */
export function name(p) { return sqName(p.r, p.c); }
/** Block name "e3" -> { sr, sc } (block row 0 is the top, ranks 7-8). */
export function block(blockName) {
  const file = FILES.indexOf(blockName[0]), rank = Number(blockName[1]);
  if (file < 0 || file % 2 !== 0 || rank % 2 !== 1) throw new Error('bad block name ' + blockName);
  return { sr: (7 - rank) / 2, sc: file / 2 };
}
/** { sr, sc } -> block name. */
export function blockName(b) { return FILES[b.sc * 2] + (7 - b.sr * 2); }

const el = () => ({ style: {}, textContent: '', innerHTML: '', className: '', classList: { add() {}, remove() {} }, addEventListener() {}, removeEventListener() {}, appendChild() {} });
const tableBody = () => ({ innerHTML: '', insertRow() { return { insertCell() { return { textContent: '', className: '' }; } }; } });

/**
 * Create a game.
 *   pieces: null for the standard starting position, or a string such as
 *           "wKe1 wRh1 bKe8 bP*e4". A "*" after the piece letter means that piece has
 *           already made a move (so it has no castling or double-step right).
 *   gap:    the block where the gap is, e.g. "e3" (the default) or "e5".
 *   toMove: "w" or "b".
 */
export function makeGame({ pieces = null, gap = 'e3', toMove = 'w' } = {}) {
  const g = Object.create(Game.prototype);
  g.toMove = toMove; g.mode = 'move'; g.sel = null; g.selMoves = []; g.lastMove = null; g.lastMoveSlide = null;
  g.check = null; g.winner = null; g.draw = false; g.drawReason = null; g.wonBySlide = false; g.ko = null;
  g.needPromos = []; g.isSliding = false;
  g.capturedPieces = { w: [], b: [] }; g.gapSelected = true; g.initialGapPosition = null;
  g.board = new Board();
  g.moveGenerator = new MoveGenerator(g);
  g.notation = new Notation(g, { movesText: el(), movesTable: el(), movesTableBody: tableBody(), movesContainer: el() });
  g.enPassantManager = new EnPassantManager(g);
  g.repetitionManager = new RepetitionManager(g);
  g.promotionManager = new PromotionManager(g, el(), el(), el(), el());

  // Promotions. The real dialog waits for a click; this stub records who was asked and
  // answers with g.promoChoice once the engine code has returned, as a later click would.
  g.promoChoice = 'q';
  g.promoAsked = [];
  g.pendingPromos = [];
  g.promotionManager.showPromotion = (color, r, c, cb) => {
    g.pendingPromos.push(() => {
      const choice = Array.isArray(g.promoChoice) ? g.promoChoice.shift() : g.promoChoice;
      g.promoAsked.push({ color, square: sqName(r, c), choice });
      cb(choice);
    });
  };

  const dm = Object.create(DialogManager.prototype);
  Object.assign(dm, { game: g, drawDlg: el(), drawReasons: el(), confirmDraw: el(), winDlg: el(), winMessage: el(), declinedDraws: new Map() });
  g.dialogManager = dm;
  g.audioManager = new Proxy({}, { get: () => () => {} }); // every sound call is a no-op
  g.redraw = () => {};
  g.updateCapturedPiecesDisplay = () => {};
  g.elements = {};

  const { sr, sc } = block(gap);
  g.board.sectionIdAt = Array.from({ length: 4 }, (_, a) => Array.from({ length: 4 }, (_, b) => secIndex(a, b)));
  g.board.sectionIdAt[sr][sc] = 0;
  g.board.gap = { sr, sc };
  g.startGap = gap;
  if (pieces !== null) {
    g.board.board = Array.from({ length: 8 }, () => Array(8).fill(null));
    for (const tok of pieces.trim().split(/\s+/)) {
      const m = tok.match(/^([wb])([KQRBNP])(\*?)([a-h][1-8])$/);
      if (!m) throw new Error('bad piece token ' + tok);
      const p = sq(m[4]);
      g.board.board[p.r][p.c] = { t: m[2].toLowerCase(), c: m[1], moved: m[3] === '*' };
    }
  }
  for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
    if (g.board.isGapSquare(r, c) && g.board.board[r][c]) throw new Error('piece on a gap square: ' + sqName(r, c));
  }
  g.updateCheckFlags();
  g.winner = null; g.draw = false; g.drawReason = null; // tests decide results by playing
  g.repetitionManager.bumpRepetitionCounts(); // the starting position counts as an appearance
  g.initialSnap = g.snapshot();
  return g;
}

function answerPromos(g) {
  while (g.pendingPromos.length) g.pendingPromos.shift()();
}

/** Play a move the way the page does. Returns { ok, why }. */
export function move(g, from, to) {
  if (g.winner || g.draw) return { ok: false, why: 'game over' };
  const f = sq(from), t = sq(to);
  const p = g.board.pieceAt(f);
  if (!p || p.c !== g.toMove) return { ok: false, why: 'not your piece' };
  if (!g.moveGenerator.legalMoves(f).some(m => m.r === t.r && m.c === t.c)) return { ok: false, why: 'illegal move' };
  const res = g.tryMakeMove(f, t);
  if (res && g.needPromos.length === 0) g.finishTurnAfterMove();
  answerPromos(g);
  return { ok: !!res, why: res ? null : 'refused by tryMakeMove' };
}

/** Push the named block toward the gap, the way the page does. Returns { ok, why }. */
export function slide(g, pushedBlock) {
  if (g.winner || g.draw) return { ok: false, why: 'game over' };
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

/** The six slide options for the side to move, as sorted block names. */
export function slides(g, color = g.toMove) {
  const { legal, illegal, ko } = g.moveGenerator.legalSlideTargets(color);
  const names = list => list.map(blockName).sort();
  return { legal: names(legal), illegal: names(illegal), ko: names(ko) };
}

/** Legal destination squares of the piece on `from`, sorted. */
export function legal(g, from) { return g.moveGenerator.legalMoves(sq(from)).map(name).sort(); }

/** The game record as plain text. */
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
  for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) if (g.board.isGapSquare(r, c) && g.board.board[r][c]) return true;
  return false;
}

/** A text picture of the board, for failure messages. */
export function boardText(g) {
  const rows = [];
  for (let r = 0; r < 8; r++) {
    let s = (8 - r) + ' ';
    for (let c = 0; c < 8; c++) {
      if (g.board.isGapSquare(r, c)) { s += g.board.board[r][c] ? '!' : '#'; continue; }
      const p = g.board.board[r][c];
      s += p ? (p.c === 'w' ? p.t.toUpperCase() : p.t) : '.';
    }
    rows.push(s);
  }
  rows.push('  abcdefgh');
  return rows.join('\n');
}
