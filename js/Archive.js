// The history of finished games, kept in this browser only (nothing is sent anywhere): each
// game's compact form (js/rules/record.js) with who played and when. From the Menu, a player
// can replay a past game, download them all as text records (for studying patterns), or
// clear the history.
//
// Storage: one localStorage entry, the newest MAX_GAMES games (a game is a few hundred bytes).
import { storage } from './Storage.js';
import { decodeGame, encodeGame, recordText, resultToken, termination } from './rules/record.js';

const KEY = 'archive';
export const MAX_GAMES = 500;

function read() {
  try { const list = JSON.parse(storage.get(KEY) || '[]'); return Array.isArray(list) ? list : []; }
  catch { return []; }
}

export const archive = {
  /** Every kept game, newest first: { game, when, white, black, mode, result, termination, plies, build }. */
  list() { return read(); },

  /**
   * Keeps a finished game. `who` names the sides and the kind of game:
   * { white, black, mode } (for example 'You', 'Strong (computer)', 'vs computer').
   */
  add(match, { white = 'White', black = 'Black', mode = 'two players', build = '?', when = new Date() } = {}) {
    if (!match.over || !match.actions.length) return false;
    const game = encodeGame(match);
    const list = read();
    if (list.some(g => g.game === game)) return false; // the same game, already kept
    list.unshift({ game, when: when.toISOString(), white, black, mode, result: resultToken(match), termination: termination(match), plies: match.actions.length, build });
    storage.set(KEY, JSON.stringify(list.slice(0, MAX_GAMES)));
    return true;
  },

  clear() { storage.remove(KEY); },

  /** All kept games as text records, oldest first, one after another (PGN-style). */
  exportText() {
    return read().slice().reverse().map(g => {
      const { match } = decodeGame(g.game);
      if (!match) return '';
      return recordText(match, { build: g.build, date: new Date(g.when), event: g.mode === 'vs computer' ? 'Game vs computer' : 'Casual game', white: g.white, black: g.black });
    }).filter(Boolean).join('\n');
  },
};
