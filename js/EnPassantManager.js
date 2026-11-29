// En passant.
// The target exists for exactly one turn: the reply to a double step. Any other reply,
// whether a move or a slide, clears it. Only a pawn of the other colour may capture onto it.
export default class EnPassantManager {
  constructor(game) {
    this.game = game;
    this.target = null; // { r, c, by }: `by` is the colour of the pawn that double-stepped
  }

  getTarget() {
    return this.target;
  }

  clearTarget() {
    this.target = null;
  }

  // True if a pawn of `color` may capture en passant onto `to`.
  canCaptureAt(to, color) {
    if (!this.target || this.game.board.isGapSquare(to.r, to.c)) return false;
    if (this.target.r !== to.r || this.target.c !== to.c) return false;
    return this.target.by !== color;
  }

  // Removes the pawn that double-stepped and returns it. Returns null, changing nothing,
  // if this isn't an en passant capture.
  handleCapture(to, color) {
    if (!this.canCaptureAt(to, color)) return null;
    // The captured pawn stands one square behind the target, from the capturer's side.
    const dir = color === 'w' ? 1 : -1;
    const capR = to.r + dir;
    const capturedPiece = this.game.board.board[capR][to.c];
    if (!capturedPiece || capturedPiece.t !== 'p' || capturedPiece.c === color) return null;
    this.game.board.board[capR][to.c] = null;
    return capturedPiece;
  }

  // Set the target after a double step by a pawn of `color`.
  setAfterDoubleMove(from, to, color) {
    const midR = (from.r + to.r) >> 1; // integer midpoint
    this.target = { r: midR, c: to.c, by: color };
  }

  snapshot() {
    return { target: this.target ? { ...this.target } : null };
  }

  restore(snap) {
    this.target = snap && snap.target ? { ...snap.target } : null;
  }
}
