// What a server and a client both need to play one game between two people on two devices:
// reading an action code against the legal actions, splitting a promoting slide between the
// slider and the pawns' owner (rule 5.5), and whether a side could still give mate (for a
// clock that runs out).
//
// Plain functions on the rules core, like everything in js/rules: no page, no clock, no
// randomness. The Reddit server (devvit/src/server/game) is the referee and runs these on
// every request; the client runs the same code to know what to send.
//
// Action codes are core.js actionCode(): "e2e4", "e7e8q", "@e5e3", "@e3e1qn". A player sends
// the code of what they decided:
//   a move              its whole code, with the piece if it promotes ("e7e8q")
//   a slide             the blocks, then a letter for each pawn of THEIR OWN that it promotes,
//                       in the order of the slide's promos (file order, a to h). The owner of
//                       any other pawn it promotes sends their letters afterwards.
// So when the slider owns every promoted pawn, what they send is the whole action code.
import {
  actionCode, blockName, blockFromName, sqName, sqFromName, opponent,
  previewBeforePromotion, pawnsToPromote, insufficientMaterial,
} from './core.js';

const MOVE_CODE = /^([a-h][1-8])([a-h][1-8])([qrbn]?)$/;
const SLIDE_CODE = /^@([aceg][1357])([aceg][1357])([qrbn]{0,8})$/;
const PIECES = /^[qrbn]*$/;

/**
 * The shape of an action code, without asking whether it is legal:
 *   { type: 'move', from, to, promo }        promo: a letter or null
 *   { type: 'slide', origin, gap, pieces }   pieces: the letters after the blocks ('' if none)
 *   null                                     not an action code at all
 */
export function parseCode(code) {
  if (typeof code !== 'string' || code.length > 16) return null;
  let m = MOVE_CODE.exec(code);
  if (m) return { type: 'move', from: sqFromName(m[1]), to: sqFromName(m[2]), promo: m[3] || null };
  m = SLIDE_CODE.exec(code);
  if (m) return { type: 'slide', origin: blockFromName(m[1]), gap: blockFromName(m[2]), pieces: m[3] };
  return null;
}

/** "@e5e3": a slide's code without any promotion letters. */
export const bareSlideCode = (origin, gap) => '@' + blockName(origin) + blockName(gap);

/**
 * The pawns a slide carries to their last rank, in the order of the action's promos:
 * [{ sq, square: 'e8', owner: 'w' | 'b' }]. The slide must be one the position allows
 * (one of its legal actions): a made-up origin and gap may not describe a slide at all.
 */
export function slidePromotions(position, origin, gap) {
  const board = previewBeforePromotion(position, { type: 'slide', origin, gap }).squares;
  return pawnsToPromote(board).map(sq => ({ sq, square: sqName(sq), owner: board[sq].c }));
}

/**
 * May the side to move choose every promoted piece of this (legal) slide by itself? True
 * unless the slide promotes at least one of the opponent's pawns.
 */
export function moverChoosesAlone(position, origin, gap) {
  return slidePromotions(position, origin, gap).every(p => p.owner === position.toMove);
}

/**
 * What the side to move sends for one of its legal actions: the action code, except that a
 * promoting slide carries only the letters for the mover's own pawns.
 */
export function moverCode(position, action) {
  if (action.type === 'move' || !action.promos) return actionCode(action);
  const pawns = slidePromotions(position, action.origin, action.gap);
  return bareSlideCode(action.origin, action.gap) + action.promos.filter((_, i) => pawns[i].owner === position.toMove).join('');
}

/**
 * Reads what the side to move sent, against the match's legal actions:
 *   { action }    a complete legal action: play it
 *   { pending }   a legal slide that promotes the opponent's pawn(s): it can't be played until
 *                 they choose. pending = { slide, chooser, squares, moverPieces }:
 *                   slide        the bare slide code ("@e5e7")
 *                   chooser      the pawns' owner, who chooses next ('w' | 'b')
 *                   squares      the squares they choose for, in order (["e1"])
 *                   moverPieces  the slider's letters for their own pawns ('' if none)
 *   { error, needsPiece? }   a short sentence for the player
 */
export function readAction(match, code) {
  const parsed = parseCode(code);
  if (!parsed) return { error: 'That isn\'t a move or a slide.' };
  if (match.over) return { error: 'The game is over.' };
  const legal = match.legal;
  if (parsed.type === 'move') {
    const action = legal.find(a => a.type === 'move' && actionCode(a) === code);
    if (action) return { action };
    const same = legal.filter(a => a.type === 'move' && a.from === parsed.from && a.to === parsed.to);
    if (same.length && !parsed.promo) return { error: 'Choose the piece to promote to.', needsPiece: true };
    return { error: 'That move isn\'t legal here.' };
  }
  const versions = legal.filter(a => a.type === 'slide' && a.origin === parsed.origin && a.gap === parsed.gap);
  if (!versions.length) return { error: 'That slide isn\'t legal here.' };
  if (!versions[0].promos) return parsed.pieces ? { error: 'That slide doesn\'t promote a pawn.' } : { action: versions[0] };

  const mover = match.toMove;
  const pawns = slidePromotions(match.position, parsed.origin, parsed.gap);
  const mine = pawns.filter(p => p.owner === mover), theirs = pawns.filter(p => p.owner !== mover);
  if (parsed.pieces.length !== mine.length) {
    if (!mine.length) return { error: 'Your opponent chooses the piece for their pawn.' };
    if (parsed.pieces.length < mine.length) return { error: 'Choose the piece to promote to.', needsPiece: true };
    return { error: 'Choose one piece for each of your own pawns only.' };
  }
  if (!theirs.length) return { action: versions.find(a => a.promos.join('') === parsed.pieces) };
  return {
    pending: {
      slide: bareSlideCode(parsed.origin, parsed.gap),
      chooser: opponent(mover),
      squares: theirs.map(p => p.square),
      moverPieces: parsed.pieces,
    },
  };
}

/**
 * The whole action once the pawns' owner has chosen: the pending slide (as readAction gave
 * it, in the same position) plus the owner's letters, one per pending square.
 * Returns { action } or { error }.
 */
export function completePromotion(match, pending, pieces) {
  if (typeof pieces !== 'string' || !PIECES.test(pieces)) return { error: 'Choose a queen, rook, bishop or knight.' };
  const parsed = parseCode(pending && pending.slide);
  if (!parsed || parsed.type !== 'slide' || parsed.pieces) return { error: 'There is no piece to choose.' };
  const versions = match.legal.filter(a => a.type === 'slide' && a.origin === parsed.origin && a.gap === parsed.gap && a.promos);
  if (!versions.length) return { error: 'There is no piece to choose.' };
  const pawns = slidePromotions(match.position, parsed.origin, parsed.gap);
  const chooser = opponent(match.toMove);
  const theirs = pawns.filter(p => p.owner === chooser).length;
  const own = pending.moverPieces || '';
  if (!PIECES.test(own) || own.length !== pawns.length - theirs) return { error: 'There is no piece to choose.' };
  if (pieces.length !== theirs) return { error: theirs === 1 ? 'Choose one piece.' : `Choose ${theirs} pieces, one for each pawn.` };
  let i = 0, j = 0;
  const promos = pawns.map(p => (p.owner === chooser ? pieces[j++] : own[i++])).join('');
  const action = versions.find(a => a.promos.join('') === promos);
  return action ? { action } : { error: 'There is no piece to choose.' };
}

/**
 * The board while a promoting slide waits for the owner's choice: the slide played, the
 * pawns still pawns on their last rank. { squares, gaps }, as previewBeforePromotion.
 */
export function pendingBoard(position, slideCode) {
  const parsed = parseCode(slideCode);
  if (!parsed || parsed.type !== 'slide') throw new Error('not a slide: ' + slideCode);
  return previewBeforePromotion(position, { type: 'slide', origin: parsed.origin, gap: parsed.gap });
}

/**
 * Could `side` possibly checkmate from here, by any series of legal actions, however badly
 * the other side played? Decides a clock that runs out: the side whose time ran out loses,
 * unless their opponent could not possibly mate, and then it is a draw (FIDE 6.9).
 *
 * Conservative on purpose: false only when it is certain. A lone king can never give check
 * (two kings can never stand side by side, and a slide can't make the other side's pieces
 * attack their own king), and when the whole board is a dead position (insufficient material)
 * nobody can mate. Anything else counts as able to mate: with the gap acting as a wall and
 * blocks carrying pieces about, mates exist with less than in chess (a knight against a
 * pawn, a bishop against a knight), so "when in doubt, a timeout loses".
 */
export function canMate(position, side) {
  if (insufficientMaterial(position)) return false;
  return position.squares.some(p => p && p.c === side && p.t !== 'k');
}
