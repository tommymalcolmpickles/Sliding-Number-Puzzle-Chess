// The Menu: what it offers at each moment, as a list the host can change before it is shown
// (game.customizeMenu: the Reddit app adds "Play online" and "Leaderboards", say). Each item
// is { id, label, onClick, primary?, keepOpen? }, and the ids are:
//
//   new-game, back-to-game, all-puzzles, play-online, puzzles, past-games,
//   resign, offer-draw, draw-answer, claim-draw, abort,
//   copy-link (or share, where the host can share), copy-text,
//   describe, how-to-play, layout, settings, close

/** What is going on, for the host's menu changes. */
export function menuContext(game) {
  const remote = game.remote;
  return {
    kind: game.opponent.kind,          // 'local', 'bot' or 'remote'
    online: !!remote,
    spectator: !!remote && !remote.side,
    playing: game.playing,
    over: game.over,
    replay: !!game.replay,
    puzzle: !!game.puzzles.current,
    hosted: !!game.hosted,             // a game the host runs (game.startHosted)
  };
}

/** The Menu's items as the game sees them, before the host's changes. */
export function menuItems(game) {
  const items = [];
  const add = (id, label, onClick, extra = {}) => items.push({ id, label, onClick, ...extra });
  const remote = game.remote;
  if (game.puzzles.current) {
    // Solving a puzzle: no resigning, draws or game links, just the way out
    add('all-puzzles', 'All puzzles', () => game.puzzles.showHome(), { primary: true });
    add('new-game', 'New game', () => game.showNewGameCard());
  } else if (game.replay) {
    if (game.replay.live) add('back-to-game', 'Back to game', () => game.exitReplay(), { primary: true });
    else add('new-game', 'New game', () => game.exitReplay(), { primary: true });
    linkItems(game, add);
  } else if (remote) {
    // Online: the host decides what a new game is; no puzzles or past games in the middle of one
    add('new-game', 'New game', () => game.askNewGame());
    if (game.playing && remote.side) {
      add('resign', 'Resign', () => game.resign());
      const offer = remote.snap && remote.snap.drawOffer;
      if (offer && offer !== remote.side) add('draw-answer', `Answer ${remote.sideName(offer)}'s draw offer`, () => remote.showDrawOffer());
      else if (!offer) add('offer-draw', 'Offer draw', () => game.offerDraw());
      const claims = game.claims;
      if (claims.length) add('claim-draw', `Claim draw: ${claims[0]}`, () => game.claimDraw());
      if (remote.mayAbort) add('abort', 'Abort game', () => remote.abort());
    }
    if (game.gapSelected) linkItems(game, add);
  } else {
    add('new-game', 'New game', () => game.askNewGame());
    // A host that can play online says so (platform.online.start: it opens its own screens)
    const online = game.platform.online;
    if (online && typeof online.start === 'function') add('play-online', 'Play online', () => online.start(game));
    add('puzzles', 'Puzzles', () => game.puzzles.showHome());
    add('past-games', 'Past games', () => game.showPastGames());
    if (game.playing) {
      add('resign', 'Resign', () => game.resign());
      add('offer-draw', 'Offer draw', () => game.offerDraw());
      const claims = game.claims;
      if (claims.length) add('claim-draw', `Claim draw: ${claims[0]}`, () => game.claimDraw());
    }
    if (game.gapSelected) linkItems(game, add);
  }
  if (game.gapSelected || game.replay || game.puzzles.current) add('describe', 'Describe board', () => game.showDescription());
  add('how-to-play', 'How to Play', () => game.dialogManager.showHowToPlayDialog());
  add('layout', 'Layout', () => game.showLayouts());
  add('settings', 'Settings', () => game.showSettings());
  add('close', 'Close');
  return items;
}

// The game's link, or Share where the host can share; and the record as text
function linkItems(game, add) {
  if (game.platform.share) add('share', 'Share', () => game.shareGame());
  else if (game.platform.links.gameLink) add('copy-link', 'Copy game link', () => game.copyGameLink(), { keepOpen: true });
  add('copy-text', 'Copy as text', () => game.copyRecordText(), { keepOpen: true });
}
