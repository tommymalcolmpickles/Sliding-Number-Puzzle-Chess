// Two players on one device: no opponent at all. Whoever holds the device plays the side to
// move, so every question the game asks an opponent has the simplest answer. The interface
// itself is described in js/opponents/README.md; js/Bot.js and js/opponents/Remote.js are
// the other two kinds.

export const colourName = c => (c === 'w' ? 'White' : 'Black');

/** The status line while `side` is to move on this device: "White to move", "Black · Slide". */
export function localTurnText(side, mode) {
  return mode === 'slide' ? `${colourName(side)} · Slide` : `${colourName(side)} to move`;
}

export default class Local {
  constructor(game) { this.game = game; }

  get kind() { return 'local'; }
  /** Both sides are played here. */
  get localSide() { return null; }
  get busy() { return false; }
  get canTakeBack() { return true; }
  get mayResign() { return true; }
  mayAct() { return true; }

  sideName(side) { return colourName(side); }
  label(side) { return colourName(side); }
  get modeLabel() { return 'Local · 2 players'; }
  turnText(side, mode) { return localTurnText(side, mode); }
  nudgeText() { return `${colourName(this.game.toMove)} to move · two players, one device`; }

  wake() {}
  afterAction() {}

  // Nobody else chooses a promoted piece: the device asks for every pawn (never called)
  promoteFor({ options, pawns }) { return options.find(a => a.promos.join() === pawns.map(() => 'q').join()) || options[0]; }

  /** The player to move offers a draw; the device is handed to the other player to answer. */
  offerDraw() {
    const g = this.game;
    const me = colourName(g.toMove), them = colourName(g.toMove === 'w' ? 'b' : 'w');
    g.dialogManager.showCard({
      kind: 'draw-offer',
      title: `${me} offers a draw`,
      message: `${them}: do you accept?`,
      buttons: [
        { label: 'Accept', onClick: () => { g.match.agreeDraw(); g.announceResult(); g.redraw(); } },
        { label: 'Decline', primary: true, onClick: () => g.dialogManager.toast(`${them} declined the draw.`) },
      ],
    });
  }

  /** Who played, for Past games. */
  archiveNames() { return { white: 'White', black: 'Black', mode: 'two players' }; }

  /** Not 'win' or 'loss': both players share the device. */
  outcome() { return null; }
}
