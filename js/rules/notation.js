// The display notation (ideas/sliding-chess-v2/notation.md, section 4), and reading typed
// actions back.
//
// Moves use standard algebraic notation: Nf3, exd5, Nbd7, e8=Q, O-O, O-O-O.
// A castle that isn't one of the two standard ones (vertical, mirrored, or from another
// square) is written as the king's two-square move: Ke1-e3.
// Slides are written as "@" + the pushed block + "-" + the gap: @e5-e3, or @e7-e3 for a
// two-block push. A slide that promotes the slider's own single pawn adds the piece, as a
// move would: @a5-a7=Q. Any other promotion by slide names each square and the piece its
// owner chose, in file order: @e3-e1=e1N, @e5-e7=e8Q=f8N.
//
// Records from v1.2 and earlier wrote slides by section number and arrow ([11]↑). That
// style is still written on request ('sections') and still read.
import { CANON, sqName, blockName, previewBeforePromotion, pawnsToPromote, generate, apply, inCheck } from './core.js';

/**
 * before: the position the action was played in.   action: the action (as generated).
 * legal:  every legal action in `before` (to tell apart two pieces that could reach a square).
 * check / mate: whether the action gave check or checkmate.
 */
export function displayNotation(before, action, { legal, check = false, mate = false, slideStyle = 'blocks' }) {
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
  if (style === 'sections') {
    const dr = (a.gap >> 2) - (a.origin >> 2), dc = (a.gap & 3) - (a.origin & 3);
    const arrow = dr > 0 ? '↓' : dr < 0 ? '↑' : dc > 0 ? '→' : '←';
    text = '[' + (a.origin + 1) + ']' + arrow;
  } else {
    text = '@' + blockName(a.origin) + '-' + blockName(a.gap);
  }
  if (a.promos) {
    const after = previewBeforePromotion(before, a).squares;
    const squares = pawnsToPromote(after);
    // The slider's own single pawn reads like a move's promotion; otherwise the square
    // says whose pawn it was and the letter is the piece its owner chose
    if (style !== 'sections' && squares.length === 1 && after[squares[0]].c === before.toMove) text += '=' + a.promos[0].toUpperCase();
    else squares.forEach((sq, i) => { text += '=' + sqName(sq) + a.promos[i].toUpperCase(); });
  }
  return text;
}

// ---------- Reading typed actions ----------

// What two spellings of one action have in common once the forgiving parts are removed:
// check and mate marks, "e.p.", spaces, the hyphen in a slide, and the case of a slide.
function normalise(text, isSlide) {
  let t = String(text).trim().replace(/\s+/g, '').replace(/[+#!?]+$/, '').replace(/(\d)e\.?p\.?$/i, '$1');
  t = t.replace(/^0-0-0$/, 'O-O-O').replace(/^0-0$/, 'O-O');
  if (isSlide) t = t.toLowerCase().replace(/-/g, '');
  return t;
}

/** The machine form of an action: "g1f3", "e7e8q", "@e5e3", "@e5e7qn". */
export function machineCode(a) {
  if (a.type === 'move') return sqName(a.from) + sqName(a.to) + (a.promo || '');
  return '@' + blockName(a.origin) + blockName(a.gap) + (a.promos ? a.promos.join('') : '');
}

/**
 * The legal action that a typed text describes, or an explanation of why there isn't one:
 *   { action }                 exactly one legal action matches
 *   { error, candidates?, actions? }  none, or more than one (candidates lists their
 *                              notation, actions the actions themselves)
 * Accepted: the display notation (forgiving about check marks, "e.p.", "0-0", and the case
 * and hyphen of slides), the v1.2 section style ([11]↑, or [11]^ v < > for the arrows),
 * and the machine form (g1f3, @e5e3).
 */
export function matchTyped(pos, text, rules = CANON, legal = generate(pos, rules)) {
  const raw = String(text).trim();
  if (!raw) return { error: 'Type a move or a slide.' };
  const isSlide = /^[@[]/.test(raw);
  const typed = normalise(raw.replace(/\^/g, '↑').replace(/\[(\d+)\]v/i, '[$1]↓').replace(/\[(\d+)\]</, '[$1]←').replace(/\[(\d+)\]>/, '[$1]→'), isSlide);
  const found = [];
  for (const a of legal) {
    const spellings = [machineCode(a)];
    spellings.push(displayNotation(pos, a, { legal }));
    if (a.type === 'slide') spellings.push(displayNotation(pos, a, { legal, slideStyle: 'sections' }));
    if (spellings.some(s => normalise(s, a.type === 'slide') === typed || s === raw)) found.push(a);
  }
  if (found.length === 1) return { action: found[0] };
  if (!found.length) {
    // A promotion typed without its piece ("d8", "@e3-e1"): the same action for each choice
    const bare = s => s.replace(/(=[a-h]?[1-8]?[QRBN])+$/i, '');
    for (const a of legal) {
      if (!a.promo && !a.promos) continue;
      const spellings = [machineCode(a).replace(/[qrbn]+$/, ''), bare(displayNotation(pos, a, { legal }))];
      if (spellings.some(s => normalise(s, a.type === 'slide') === typed)) found.push(a);
    }
    if (found.length) return { error: 'Choose the piece to promote to.', needsPiece: true, actions: found };
  }
  if (found.length > 1) return { error: 'That could mean more than one action.', candidates: found.map(a => displayNotation(pos, a, { legal })), actions: found };
  return { error: `"${raw}" isn't a legal move or slide here.` };
}

/**
 * The display text of every action in a game, in order, with check and mate marks.
 * start: the starting position; actions: the actions played.
 */
export function gameTexts(start, actions, rules = CANON, slideStyle = 'blocks') {
  const out = [];
  let pos = start;
  for (const a of actions) {
    const legal = generate(pos, rules);
    const next = apply(pos, a, rules);
    const check = inCheck(next, next.toMove);
    const mate = check && generate(next, rules).length === 0;
    out.push(displayNotation(pos, a, { legal, check, mate, slideStyle }));
    pos = next;
  }
  return out;
}
