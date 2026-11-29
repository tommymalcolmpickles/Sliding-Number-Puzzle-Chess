// Writes an action the way the move list shows it.
//
// Moves use standard algebraic notation: Nf3, exd5, Nbd7, e8=Q, O-O, O-O-O.
// A castle that isn't one of the two standard ones (vertical, mirrored, or from another
// square) is written as the king's two-square move: Ke1-e3.
// Slides are written in one of two styles:
//   'sections'  [11]↑      the pushed block's number (1-16) and the direction it moves
//   'blocks'    @e3-e5     the pushed block and the gap it moves toward, by name
// A slide that promotes names each square and the piece its owner chose: [11]↓=e1N.
import { sqName, blockName, previewBeforePromotion, pawnsToPromote } from './core.js';

/**
 * before: the position the action was played in.   action: the action (as generated).
 * legal:  every legal action in `before` (to tell apart two pieces that could reach a square).
 * check / mate: whether the action gave check or checkmate.
 */
export function displayNotation(before, action, { legal, check = false, mate = false, slideStyle = 'sections' }) {
  const suffix = mate ? '#' : check ? '+' : '';
  if (action.type === 'slide') return slideText(before, action, slideStyle) + suffix;

  const a = action, p = before.squares[a.from];
  if (a.castle) {
    const home = (p.c === 'w' ? 7 : 0) * 8;
    if (a.from === home + 4 && a.to === home + 6) return 'O-O' + suffix;
    if (a.from === home + 4 && a.to === home + 2) return 'O-O-O' + suffix;
    return 'K' + sqName(a.from) + '-' + sqName(a.to) + suffix;
  }
  const capture = !!before.squares[a.to] || !!a.ep;
  if (p.t === 'p') {
    return (capture ? sqName(a.from)[0] + 'x' : '') + sqName(a.to) + (a.promo ? '=' + a.promo.toUpperCase() : '') + suffix;
  }
  // Other pieces of the same kind that could also have moved to this square
  const rivals = legal.filter(l => l.type === 'move' && l.to === a.to && l.from !== a.from && before.squares[l.from].t === p.t);
  let which = '';
  if (rivals.length) {
    // Standard rule: the file if that settles it, else the rank, else the whole square
    const sameFile = rivals.some(l => (l.from & 7) === (a.from & 7));
    const sameRank = rivals.some(l => (l.from >> 3) === (a.from >> 3));
    which = !sameFile ? sqName(a.from)[0] : !sameRank ? sqName(a.from)[1] : sqName(a.from);
  }
  return p.t.toUpperCase() + which + (capture ? 'x' : '') + sqName(a.to) + suffix;
}

function slideText(before, a, style) {
  let text;
  if (style === 'blocks') {
    text = '@' + blockName(a.origin) + '-' + blockName(a.gap);
  } else {
    const dr = (a.gap >> 2) - (a.origin >> 2), dc = (a.gap & 3) - (a.origin & 3);
    const arrow = dr > 0 ? '↓' : dr < 0 ? '↑' : dc > 0 ? '→' : '←';
    text = '[' + (a.origin + 1) + ']' + arrow;
  }
  if (a.promos) {
    // The square says whose pawn it was; the letter is the piece its owner chose
    const squares = pawnsToPromote(previewBeforePromotion(before, a).squares);
    squares.forEach((sq, i) => { text += '=' + sqName(sq) + a.promos[i].toUpperCase(); });
  }
  return text;
}
