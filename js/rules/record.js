// Whole games as text: the PGN-style record (notation.md 4.6) and the compact form used by
// replay links and saved games (notation.md 6.2-6.3). Both rebuild a game by replaying its
// actions through the rules, so nothing in them is trusted without being checked.
import { CANON, LINE_KO, EXACT_KO, NO_KO, opponent } from './core.js';
import { Match } from './match.js';
import { toFEN, fromFEN } from './fen.js';
import { gameTexts, matchTyped } from './notation.js';

/** The rule sets a record or link may name, by their id. */
export const RULESETS = { [CANON.id]: CANON, [LINE_KO.id]: LINE_KO, [EXACT_KO.id]: EXACT_KO, [NO_KO.id]: NO_KO };

// ---------- The text record ----------

/** "1-0", "0-1", "1/2-1/2", or "*" while the game is on (and for an aborted game). */
export function resultToken(match) {
  const r = match.result;
  if (!r || r.reason === 'aborted') return '*';
  return r.winner === 'w' ? '1-0' : r.winner === 'b' ? '0-1' : '1/2-1/2';
}

/** How the game ended, as the Termination tag writes it: "Checkmate by slide", "Resignation", ... */
export function termination(match) {
  const r = match.result;
  if (!r) return 'Unfinished';
  if (r.reason === 'checkmate') return r.bySlide ? 'Checkmate by slide' : 'Checkmate';
  return r.reason[0].toUpperCase() + r.reason.slice(1);
}

/** The moves part of a record: "1. e4 d5 2. @e5-e3 ..." (no result token). */
export function movesText(match) {
  const texts = gameTexts(match.start, match.actions, match.rules);
  let number = match.start.fullmove, black = match.start.toMove === 'b';
  const parts = [];
  texts.forEach((t, i) => {
    if (!black) parts.push(`${number}. ${t}`);
    else { parts.push(i === 0 ? `${number}... ${t}` : t); number++; }
    black = !black;
  });
  return parts.join(' ');
}

/**
 * The whole game as text: a header that says which game, rules, start and build this is,
 * then the moves and the result.
 */
export function recordText(match, { build = '?', date = new Date(), event = 'Casual game', white = '?', black = '?' } = {}) {
  const d = date instanceof Date ? `${date.getFullYear()}.${String(date.getMonth() + 1).padStart(2, '0')}.${String(date.getDate()).padStart(2, '0')}` : String(date);
  const result = resultToken(match);
  const tags = [
    ['Event', event],
    ['Date', d],
    ['White', white],
    ['Black', black],
    ['Variant', 'Sliding Number Puzzle Chess'],
    ['Rules', match.rules.id],
    match.startGap ? ['GapStart', match.startGap] : ['FEN', toFEN(match.start, match.rules)],
    ['Build', build],
    ['Result', result],
    ['Termination', termination(match)],
  ];
  const moves = movesText(match);
  return tags.map(([t, v]) => `[${t} "${v}"]`).join('\n') + '\n\n' + (moves ? moves + ' ' : '') + result + '\n';
}

// Ends a replayed game the way its record or link says it ended, where the moves alone
// don't (a resignation, an agreed or claimed draw). Returns an error message or null.
function applyEnding(match, ending) {
  if (!ending || match.over) return null;
  try {
    if (ending.type === 'resign') match.resign(ending.color);
    else if (ending.type === 'agreed') match.agreeDraw();
    else if (ending.type === 'claim') match.claimDraw(ending.kind);
    else if (ending.type === 'timeout') match.timeout(ending.color, ending.drawn);
    else if (ending.type === 'abort') match.abort();
    return null;
  } catch (e) {
    return 'The game\'s ending doesn\'t fit its moves.';
  }
}

/**
 * Reads a text record. Returns { match, error, failedAt }:
 *   match     the game as far as it could be replayed (always present when the header is usable)
 *   error     null, or a sentence saying what went wrong
 *   failedAt  the index of the first action that couldn't be read, or -1
 * Accepts records from this game in any version that wrote a Rules tag, plus a bare move
 * list (assumed to be the standard rules; then the starting gap must be given).
 */
export function parseRecord(text, { defaultGap = null } = {}) {
  const tags = {};
  const body = String(text).replace(/\[(\w+)\s+"([^"]*)"\]/g, (_, tag, value) => { tags[tag] = value; return ' '; });
  const rules = tags.Rules ? RULESETS[tags.Rules] : CANON;
  if (!rules) return { match: null, error: `This record uses rules this version doesn't know ("${tags.Rules}").`, failedAt: -1 };
  let match;
  try {
    if (tags.FEN) match = new Match({ position: fromFEN(tags.FEN), rules });
    else {
      const gap = tags.GapStart || defaultGap;
      if (gap !== 'e3' && gap !== 'e5') return { match: null, error: 'This record doesn\'t say where the gap started.', failedAt: -1 };
      match = new Match({ gap, rules });
    }
  } catch (e) {
    return { match: null, error: 'The record\'s starting position can\'t be read: ' + e.message, failedAt: -1 };
  }

  // The moves: drop comments, move numbers and the result, then read each token in turn
  const tokens = body.replace(/\{[^}]*\}/g, ' ').replace(/;[^\n]*/g, ' ')
    .split(/\s+/).map(t => t.replace(/^\d+\.(\.\.)?/, '')).filter(Boolean);
  let resultTok = null, i = 0;
  for (const tok of tokens) {
    if (/^(1-0|0-1|1\/2-1\/2|½-½|\*)$/.test(tok)) { resultTok = tok; continue; }
    if (match.over) return { match, error: `The game was already over before "${tok}".`, failedAt: i };
    const found = matchTyped(match.position, tok, match.rules, match.legal);
    if (!found.action) return { match, error: `Move ${moveLabel(match)} ("${tok}") can't be played: ${found.error}`, failedAt: i };
    match.play(found.action);
    i++;
  }

  // An ending the moves don't show
  const term = (tags.Termination || '').toLowerCase();
  const token = tags.Result || resultTok;
  let ending = null;
  if (term === 'resignation' && (token === '1-0' || token === '0-1')) ending = { type: 'resign', color: token === '1-0' ? 'b' : 'w' };
  else if (term === 'agreed draw') ending = { type: 'agreed' };
  else if (term.endsWith('(claimed)')) ending = { type: 'claim', kind: term.replace(' (claimed)', '') };
  else if (term === 'timeout' && (token === '1-0' || token === '0-1')) ending = { type: 'timeout', color: token === '1-0' ? 'b' : 'w' };
  else if (term === 'timeout vs insufficient material') ending = { type: 'timeout', color: null, drawn: true };
  else if (term === 'aborted') ending = { type: 'abort' };
  const error = applyEnding(match, ending);
  return { match, error, failedAt: -1 };
}

// "12." for White's move 12, "12..." for Black's
function moveLabel(match) {
  return match.position.fullmove + (match.position.toMove === 'w' ? '.' : '...');
}

// ---------- The compact form (replay links and saved games) ----------
//
//   <version>.<rules>.<start>.<actions>[.<ending>]
//     version  1
//     rules    the rule set's id, e.g. full-ko
//     start    e3 or e5, or "f" + an SNPC-FEN with "_" for spaces
//     actions  each action in turn, with squares and blocks as single characters
//              (0-63 in the alphabet below; a8 is 0, h1 is 63; blocks 0-15 from a7):
//                a move    from, to, then the promotion piece if it promotes (q r b n)
//                a slide   "~", the pushed block, the gap, then each promotion piece
//     ending   only for endings the actions don't show:
//              rw / rb (White / Black resigned), a (agreed draw),
//              ct / cf (threefold repetition / 50-move rule, claimed),
//              and from online play: tw / tb (White / Black lost on time),
//              td (a clock ran out, drawn: the other side couldn't possibly mate),
//              x (aborted before each side had moved: no result)
//              The online endings came later without a new version: every older link
//              still reads exactly as before, and an older build shows a game with a new
//              ending as "damaged at its end" after replaying all of its moves.
//
// A move takes 2 characters and a slide 3, so an 80-ply game is about 200 characters.
// The form names squares rather than positions in a list of legal actions, so it doesn't
// depend on the order in which the rules list actions.

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
export const LINK_VERSION = '1';

/** The game in compact form. */
export function encodeGame(match) {
  const start = match.startGap || 'f' + toFEN(match.start, match.rules).replace(/ /g, '_');
  let actions = '';
  for (const a of match.actions) {
    if (a.type === 'move') actions += ALPHABET[a.from] + ALPHABET[a.to] + (a.promo || '');
    else actions += '~' + ALPHABET[a.origin] + ALPHABET[a.gap] + (a.promos ? a.promos.join('') : '');
  }
  const parts = [LINK_VERSION, match.rules.id, start, actions];
  const r = match.result;
  if (r && r.reason === 'resignation') parts.push('r' + opponent(r.winner));
  else if (r && r.reason === 'agreed draw') parts.push('a');
  else if (r && r.reason === 'threefold repetition (claimed)') parts.push('ct');
  else if (r && r.reason === '50-move rule (claimed)') parts.push('cf');
  else if (r && r.reason === 'timeout') parts.push('t' + opponent(r.winner));
  else if (r && r.reason === 'timeout vs insufficient material') parts.push('td');
  else if (r && r.reason === 'aborted') parts.push('x');
  return parts.join('.');
}

/**
 * Rebuilds a game from its compact form. Returns { match, error, failedAt }, as parseRecord.
 * A damaged form gives the game up to the damage, with an error saying where.
 */
export function decodeGame(text) {
  const parts = String(text).split('.');
  if (parts[0] !== LINK_VERSION) return { match: null, error: 'This link comes from a newer or unknown version of the game.', failedAt: -1 };
  if (parts.length < 4 || parts.length > 5) return { match: null, error: 'This link is damaged.', failedAt: -1 };
  const [, rulesId, start, actions, endingCode] = parts;
  const rules = RULESETS[rulesId];
  if (!rules) return { match: null, error: `This link uses rules this version doesn't know ("${rulesId}").`, failedAt: -1 };
  let match;
  try {
    if (start === 'e3' || start === 'e5') match = new Match({ gap: start, rules });
    else if (start[0] === 'f') match = new Match({ position: fromFEN(start.slice(1).replace(/_/g, ' ')), rules });
    else throw new Error('unknown start');
  } catch (e) {
    return { match: null, error: 'This link is damaged.', failedAt: -1 };
  }

  const damaged = () => ({ match, error: `This link is damaged after move ${match.position.fullmove - (match.position.toMove === 'w' ? 1 : 0)}. Showing the game up to there.`, failedAt: match.actions.length });
  let i = 0;
  const next = () => (i < actions.length ? actions[i++] : null);
  const index = ch => (ch === null ? -1 : ALPHABET.indexOf(ch));
  while (i < actions.length) {
    if (match.over) return damaged();
    let candidates;
    if (actions[i] === '~') {
      i++;
      const origin = index(next()), gap = index(next());
      candidates = match.legal.filter(a => a.type === 'slide' && a.origin === origin && a.gap === gap);
      if (candidates.length && candidates[0].promos) {
        const promos = candidates[0].promos.map(() => next());
        candidates = candidates.filter(a => a.promos.join() === promos.join());
      }
    } else {
      const from = index(next()), to = index(next());
      candidates = match.legal.filter(a => a.type === 'move' && a.from === from && a.to === to);
      if (candidates.length && candidates[0].promo) {
        const promo = next();
        candidates = candidates.filter(a => a.promo === promo);
      }
    }
    if (candidates.length !== 1) return damaged();
    match.play(candidates[0]);
  }

  let ending = null;
  if (endingCode === 'rw' || endingCode === 'rb') ending = { type: 'resign', color: endingCode[1] };
  else if (endingCode === 'a') ending = { type: 'agreed' };
  else if (endingCode === 'ct') ending = { type: 'claim', kind: 'threefold repetition' };
  else if (endingCode === 'cf') ending = { type: 'claim', kind: '50-move rule' };
  else if (endingCode === 'tw' || endingCode === 'tb') ending = { type: 'timeout', color: endingCode[1] };
  else if (endingCode === 'td') ending = { type: 'timeout', color: null, drawn: true };
  else if (endingCode === 'x') ending = { type: 'abort' };
  else if (endingCode !== undefined) return { match, error: 'This link is damaged at its end.', failedAt: -1 };
  const error = applyEnding(match, ending);
  return { match, error, failedAt: -1 };
}
