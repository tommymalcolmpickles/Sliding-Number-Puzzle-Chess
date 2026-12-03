// The bot's own board: the same rules as the rules core (js/rules/core.js), built for speed.
//
// The rules core is the referee: clear, immutable positions made of objects, used by the page,
// the record and the puzzles. Searching millions of positions needs something leaner, so the
// bot keeps this board: typed arrays, lookup tables made once (each square's knight and king
// jumps and its eight rays, each gap's slides), actions packed into integers, and make/unmake
// instead of copying. tests/bot-board.test.mjs checks it against the rules core, action for
// action, over many random games (counts of every action to depth 3, perft, and the lists
// themselves), so the two can never disagree about the rules.
import { CANON, actionCode } from '../rules/core.js';

// ---------- Pieces ----------
// A piece is a small number: colour * 8 + type. 0 is an empty square.
export const P = 1, N = 2, B = 3, R = 4, Q = 5, K = 6;
export const WHITE = 0, BLACK = 1;
const TYPE = { p: P, n: N, b: B, r: R, q: Q, k: K };
const LETTER = ['', 'p', 'n', 'b', 'r', 'q', 'k'];
export const colorOf = code => code >> 3;
export const typeOf = code => code & 7;

// ---------- Actions, packed into integers ----------
// bits 0-5   from square (a move), or origin block (a slide)
// bits 6-11  to square (a move), or gap block (a slide)
// bits 12-14 kind
// bits 15-30 for a promotion by move: the piece type; for castling: the rook's square;
//            for a slide that promotes: 2 bits per promoted pawn (q r b n), in file order
export const MOVE = 0, DOUBLE = 1, EP = 2, CASTLE = 3, PROMO = 4, SLIDE = 5;
const PROMO_TYPES = [Q, R, B, N];
export const kindOf = a => (a >> 12) & 7;
export const fromOf = a => a & 63;
export const toOf = a => (a >> 6) & 63;
const extraOf = a => a >>> 15;
const pack = (from, to, kind, extra = 0) => from | (to << 6) | (kind << 12) | (extra << 15);

// ---------- Lookup tables, made once ----------
const rc = s => [s >> 3, s & 7];
const on = (r, c) => r >= 0 && r < 8 && c >= 0 && c < 8;
const KNIGHT_D = [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]];
const KING_D = [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]];
const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]; // 0-3 straight, 4-7 diagonal
const KNIGHT_TO = [], KING_TO = [], RAYS = [];
// ALIGNED[k * 64 + s]: squares k and s share a rank, file or diagonal. Only a piece lined up
// with its own king can expose it by moving (lines never pass through the gap, so a move
// can't open one that runs through it)
const ALIGNED = new Uint8Array(64 * 64);
for (let k = 0; k < 64; k++) for (let s = 0; s < 64; s++) {
  const dr = (s >> 3) - (k >> 3), dc = (s & 7) - (k & 7);
  ALIGNED[k * 64 + s] = s !== k && (dr === 0 || dc === 0 || Math.abs(dr) === Math.abs(dc)) ? 1 : 0;
}
for (let s = 0; s < 64; s++) {
  const [r, c] = rc(s);
  KNIGHT_TO.push(Int8Array.from(KNIGHT_D.filter(([a, b]) => on(r + a, c + b)).map(([a, b]) => (r + a) * 8 + c + b)));
  KING_TO.push(Int8Array.from(KING_D.filter(([a, b]) => on(r + a, c + b)).map(([a, b]) => (r + a) * 8 + c + b)));
  RAYS.push(DIRS.map(([a, b]) => { const out = []; for (let k = 1; on(r + a * k, c + b * k); k++) out.push((r + a * k) * 8 + c + b * k); return Int8Array.from(out); }));
}
export const blockOfSq = s => ((s >> 4) << 2) | ((s & 7) >> 1);
const BLOCK_SQUARES = Array.from({ length: 16 }, (_, b) => { const t = (b >> 2) * 16 + (b & 3) * 2; return [t, t + 1, t + 8, t + 9]; });
// The slides into each gap: [origin, distance, direction index], nearest first along each line
const SLIDES_INTO = Array.from({ length: 16 }, (_, g) => {
  const out = [];
  for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    for (let d = 1; d <= 3; d++) {
      const r = (g >> 2) + dr * d, c = (g & 3) + dc * d;
      if (r < 0 || r > 3 || c < 0 || c > 3) break;
      out.push([r * 4 + c, d]);
    }
  }
  return out;
});

// ---------- Hashing (Zobrist, two 32-bit halves) ----------
const rng = (() => { let s = 0x2545f491; return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return s >>> 0; }; })();
const zr = n => { const a = new Uint32Array(n); for (let i = 0; i < n; i++) a[i] = rng(); return a; };
// Piece keys by (code * 2 + moved) * 64 + square
const ZP1 = zr(16 * 2 * 64), ZP2 = zr(16 * 2 * 64);
const ZG1 = zr(16), ZG2 = zr(16), ZK1 = zr(256), ZK2 = zr(256), ZE1 = zr(64), ZE2 = zr(64);
const ZS1 = rng(), ZS2 = rng();
const pk = (code, moved, s) => ((code * 2 + moved) << 6) | s;

const MAX_PLY = 128;
const NONE = [];

export class Board {
  constructor(rules = CANON) {
    this.rules = rules;
    this.sq = new Int8Array(64);
    this.moved = new Uint8Array(64);
    this.gapSq = new Uint8Array(64);   // 1 on the squares of a gap block
    this.gaps = [];                    // the gap blocks
    this.toMove = WHITE;
    this.ep = -1; this.epBy = -1;      // en passant square, and who double-stepped
    this.ko = -1;                      // the opponent's last slide's exact reverse: origin * 16 + gap
    this.halfmove = 0;
    this.pieces = 0;                   // how many pieces, kings included (for the endgame tables)
    this.h1 = 0; this.h2 = 0;
    this.king = new Int8Array(2);
    // The undo stack: what make() changed, for unmake()
    this.stack = [];
    for (let i = 0; i < MAX_PLY; i++) {
      this.stack.push({ a: 0, captured: 0, movedFrom: 0, movedTo: 0, ep: -1, epBy: -1, ko: -1, halfmove: 0, h1: 0, h2: 0, sq: new Int8Array(64), mv: new Uint8Array(64), gaps: [] });
    }
    this.ply = 0;
  }

  /** Loads a rules-core position. */
  load(pos) {
    this.sq.fill(0); this.moved.fill(0); this.gapSq.fill(0);
    for (let s = 0; s < 64; s++) {
      const p = pos.squares[s];
      if (!p) continue;
      this.sq[s] = (p.c === 'w' ? 0 : 8) | TYPE[p.t];
      this.moved[s] = p.moved ? 1 : 0;
      if (p.t === 'k') this.king[p.c === 'w' ? 0 : 1] = s;
    }
    this.gaps = pos.gaps.slice();
    for (const g of this.gaps) for (const s of BLOCK_SQUARES[g]) this.gapSq[s] = 1;
    this.toMove = pos.toMove === 'w' ? WHITE : BLACK;
    this.ep = pos.ep ? pos.ep.sq : -1;
    this.epBy = pos.ep ? (pos.ep.by === 'w' ? WHITE : BLACK) : -1;
    this.ko = pos.ko ? pos.ko.origin * 16 + pos.ko.gap : -1;
    this.halfmove = pos.halfmove || 0;
    this.pieces = 0;
    for (let s = 0; s < 64; s++) if (this.sq[s]) this.pieces++;
    this.ply = 0;
    this.rehash();
    return this;
  }

  rehash() {
    let h1 = 0, h2 = 0;
    for (let s = 0; s < 64; s++) if (this.sq[s]) { const k = pk(this.sq[s], this.moved[s], s); h1 ^= ZP1[k]; h2 ^= ZP2[k]; }
    for (const g of this.gaps) { h1 ^= ZG1[g]; h2 ^= ZG2[g]; }
    if (this.toMove) { h1 ^= ZS1; h2 ^= ZS2; }
    if (this.ko >= 0) { h1 ^= ZK1[this.ko]; h2 ^= ZK2[this.ko]; }
    if (this.ep >= 0) { h1 ^= ZE1[this.ep]; h2 ^= ZE2[this.ep]; }
    this.h1 = h1 >>> 0; this.h2 = h2 >>> 0;
  }

  /** The position's key: a 53-bit integer, the same for the same position, however reached. */
  get key() { return (this.h1 >>> 0) * 2097152 + (this.h2 & 0x1fffff); }

  // ---------- Attacks ----------

  /** Is square s attacked by colour `by`? Lines stop at the gap; knights jump it. */
  attacked(s, by) {
    const S = this.sq, G = this.gapSq;
    if (G[s]) return false;
    const base = by << 3;
    // Pawns attack one square diagonally forward
    const r = s >> 3, c = s & 7, pr = by === WHITE ? r + 1 : r - 1;
    if (pr >= 0 && pr < 8) {
      if (c > 0 && S[pr * 8 + c - 1] === (base | P)) return true;
      if (c < 7 && S[pr * 8 + c + 1] === (base | P)) return true;
    }
    const kn = KNIGHT_TO[s];
    for (let i = 0; i < kn.length; i++) if (S[kn[i]] === (base | N)) return true;
    const kg = KING_TO[s];
    for (let i = 0; i < kg.length; i++) if (S[kg[i]] === (base | K)) return true;
    const rays = RAYS[s];
    for (let d = 0; d < 8; d++) {
      const ray = rays[d], slider = d < 4 ? (base | R) : (base | B);
      for (let i = 0; i < ray.length; i++) {
        const t = ray[i];
        if (G[t]) break;
        const p = S[t];
        if (p) { if (p === slider || p === (base | Q)) return true; break; }
      }
    }
    return false;
  }

  inCheck(color = this.toMove) { return this.attacked(this.king[color], color ^ 1); }

  // ---------- Generating actions ----------

  /**
   * Every legal action for the side to move, into `out` (an array, cleared first).
   * `slides`: 'all', 'single' (only slides of one block) or 'none', for the weaker levels'
   * view of their opponent; `capturesOnly` for the capture search (with promotions).
   */
  generate(out, slides = 'all', capturesOnly = false) {
    out.length = 0;
    const me = this.toMove, S = this.sq, G = this.gapSq, base = me << 3;
    const pseudo = this._pseudo || (this._pseudo = []);
    pseudo.length = 0;
    for (let s = 0; s < 64; s++) {
      const p = S[s];
      if (!p || (p >> 3) !== me) continue;
      const t = p & 7;
      if (t === P) this.pawnMoves(s, me, pseudo, capturesOnly);
      else if (t === N || t === K) {
        const to = t === N ? KNIGHT_TO[s] : KING_TO[s];
        for (let i = 0; i < to.length; i++) {
          const d = to[i];
          if (G[d]) continue;
          const q = S[d];
          if (q ? (q >> 3) !== me : !capturesOnly) pseudo.push(pack(s, d, MOVE));
        }
        if (t === K && !capturesOnly) this.castles(s, me, pseudo);
      } else {
        const rays = RAYS[s], d0 = t === B ? 4 : 0, d1 = t === R ? 4 : 8;
        for (let d = d0; d < d1; d++) {
          const ray = rays[d];
          for (let i = 0; i < ray.length; i++) {
            const to = ray[i];
            if (G[to]) break;
            const q = S[to];
            if (q) { if ((q >> 3) !== me) pseudo.push(pack(s, to, MOVE)); break; }
            if (!capturesOnly) pseudo.push(pack(s, to, MOVE));
          }
        }
      }
    }
    // Legal: the mover's king is safe after the move. Out of check, a move by a piece not
    // lined up with its king (and not the king, nor en passant) is safe without trying it
    const king = this.king[me], check = this.attacked(king, me ^ 1), row = king * 64;
    for (let i = 0; i < pseudo.length; i++) {
      const a = pseudo[i], from = a & 63;
      if (!check && from !== king && !ALIGNED[row + from] && kindOf(a) !== EP) { out.push(a); continue; }
      this.make(a);
      if (!this.attacked(this.king[me], me ^ 1)) out.push(a);
      this.unmake();
    }
    if (slides !== 'none') this.slideActions(out, slides === 'single', capturesOnly);
    return out;
  }

  pawnMoves(s, me, out, capturesOnly) {
    const S = this.sq, G = this.gapSq, r = s >> 3, c = s & 7;
    const dir = me === WHITE ? -1 : 1, last = me === WHITE ? 0 : 7;
    const r1 = r + dir;
    if (r1 < 0 || r1 > 7) return;
    const add = (to, kind) => {
      if ((to >> 3) === last) for (const t of PROMO_TYPES) out.push(pack(s, to, PROMO, t));
      else out.push(pack(s, to, kind));
    };
    const f1 = r1 * 8 + c;
    if (!S[f1] && !G[f1]) {
      if (!capturesOnly || (f1 >> 3) === last) add(f1, MOVE);
      const r2 = r + 2 * dir;
      if (!capturesOnly && !this.moved[s] && r2 >= 0 && r2 <= 7) {
        const f2 = r2 * 8 + c;
        if (!S[f2] && !G[f2]) add(f2, DOUBLE);
      }
    }
    for (const dc of [-1, 1]) {
      const cc = c + dc;
      if (cc < 0 || cc > 7) continue;
      const to = r1 * 8 + cc;
      if (G[to]) continue;
      const q = S[to];
      if (q) { if ((q >> 3) !== me) add(to, MOVE); }
      else if (this.ep === to && this.epBy !== me) out.push(pack(s, to, EP));
    }
  }

  // Castling, along a rank or a file, with an unmoved rook 3 or 4 squares away
  castles(s, me, out) {
    const S = this.sq, G = this.gapSq;
    if (this.moved[s] || this.attacked(s, me ^ 1)) return;
    const r = s >> 3, c = s & 7, rook = (me << 3) | R;
    for (let d = 0; d < 4; d++) {
      const [dr, dc] = DIRS[d];
      for (const distance of [3, 4]) {
        const rr = r + dr * distance, cc = c + dc * distance;
        if (!on(rr, cc)) continue;
        const rookFrom = rr * 8 + cc;
        if (S[rookFrom] !== rook || this.moved[rookFrom]) continue;
        let ok = true;
        for (let i = 1; i < distance && ok; i++) { const b = (r + dr * i) * 8 + c + dc * i; if (S[b] || G[b]) ok = false; }
        for (let i = 1; i <= 2 && ok; i++) if (this.attacked((r + dr * i) * 8 + c + dc * i, me ^ 1)) ok = false;
        if (ok) out.push(pack(s, (r + dr * 2) * 8 + c + dc * 2, CASTLE, rookFrom));
      }
    }
  }

  // Slides: legal unless they leave the slider in check (for any promotion choice) or ko
  // forbids them
  slideActions(out, singleOnly, capturesOnly) {
    const me = this.toMove, gaps = this.gaps, max = this.rules.maxSlide;
    for (let gi = 0; gi < gaps.length; gi++) {
      const gap = gaps[gi], list = SLIDES_INTO[gap];
      for (let i = 0; i < list.length; i++) {
        const [origin, d] = list[i];
        if (d > max) continue;
        if (gaps.indexOf(origin) !== -1) { while (i + 1 < list.length && list[i + 1][1] > d) i++; continue; } // another gap: nothing beyond
        if (singleOnly && d > 1) continue;
        // Is the line between free of other gaps?
        if (d > 1 && this.otherGapBetween(origin, gap)) continue;
        if (this.koForbids(origin, gap)) continue;
        const a = pack(origin, gap, SLIDE);
        const promoting = this.countPromotions(origin, gap);
        this.make(a);
        const safe = !this.attacked(this.king[me], me ^ 1);
        this.unmake();
        if (!safe) continue;
        if (!promoting) { if (!capturesOnly) out.push(a); continue; }
        // The pawns' owners choose; the slide must be safe whatever they choose
        const combos = 4 ** promoting;
        let allSafe = true;
        for (let k = 0; k < combos && allSafe; k++) {
          this.make(pack(origin, gap, SLIDE, k));
          allSafe = !this.attacked(this.king[me], me ^ 1);
          this.unmake();
        }
        if (!allSafe) continue;
        // The slider chooses for its own pawns; for the opponent's, the search takes it that
        // the opponent chooses a queen (the rules core lists every choice, as if the slider
        // chose them all, but in the game the owner is asked)
        const owners = this._promoColours;
        for (let k = 0; k < combos; k++) {
          let ok = true;
          for (let i = 0; i < promoting && ok; i++) if (owners[i] !== me && ((k >> (2 * i)) & 3) !== 0) ok = false;
          if (ok) out.push(pack(origin, gap, SLIDE, k));
        }
      }
    }
  }

  otherGapBetween(origin, gap) {
    const step = Math.sign((gap >> 2) - (origin >> 2)) * 4 + Math.sign((gap & 3) - (origin & 3));
    for (let b = origin + step; b !== gap; b += step) if (this.gaps.indexOf(b) !== -1) return true;
    return false;
  }

  koForbids(origin, gap) {
    if (this.ko < 0 || !this.rules.ko) return false;
    const kOrigin = this.ko >> 4, kGap = this.ko & 15;
    if (gap !== kGap) return false;
    if (origin === kOrigin) return true;
    if (this.rules.ko !== 'line') return false;
    return Math.sign((kGap >> 2) - (kOrigin >> 2)) === Math.sign((gap >> 2) - (origin >> 2))
      && Math.sign((kGap & 3) - (kOrigin & 3)) === Math.sign((gap & 3) - (origin & 3));
  }

  // Pawns on their last rank (after a slide, these must promote), in file order
  promotable() {
    const out = this._promo || (this._promo = []);
    out.length = 0;
    for (let c = 0; c < 8; c++) {
      if (this.sq[c] === P) out.push(c);
      if (this.sq[56 + c] === (8 | P)) out.push(56 + c);
    }
    return out;
  }

  // ---------- Making and unmaking ----------

  _put(s, code, moved) {
    const old = this.sq[s];
    if (old) { const k = pk(old, this.moved[s], s); this.h1 ^= ZP1[k]; this.h2 ^= ZP2[k]; }
    this.sq[s] = code; this.moved[s] = code ? moved : 0;
    if (code) { const k = pk(code, moved, s); this.h1 ^= ZP1[k]; this.h2 ^= ZP2[k]; if ((code & 7) === K) this.king[code >> 3] = s; }
  }

  make(a) {
    const u = this.stack[this.ply++];
    u.a = a; u.pieces = this.pieces; u.ep = this.ep; u.epBy = this.epBy; u.ko = this.ko; u.halfmove = this.halfmove; u.h1 = this.h1; u.h2 = this.h2;
    // Clear ko and en passant from the hash; they are set again below
    if (this.ko >= 0) { this.h1 ^= ZK1[this.ko]; this.h2 ^= ZK2[this.ko]; }
    if (this.ep >= 0) { this.h1 ^= ZE1[this.ep]; this.h2 ^= ZE2[this.ep]; }
    this.ko = -1; this.ep = -1; this.epBy = -1;
    const me = this.toMove, kind = kindOf(a);
    this.halfmove++;
    if (kind === SLIDE) {
      u.sq.set(this.sq); u.mv.set(this.moved); u.gaps = this.gaps; u.king0 = this.king[0]; u.king1 = this.king[1];
      const origin = fromOf(a), gap = toOf(a);
      const step = Math.sign((gap >> 2) - (origin >> 2)) * 4 + Math.sign((gap & 3) - (origin & 3));
      // Move the blocks, nearest the gap first
      for (let b = gap - step; ; b -= step) {
        const from = BLOCK_SQUARES[b], to = BLOCK_SQUARES[b + step];
        for (let i = 0; i < 4; i++) { const code = this.sq[from[i]], mv = this.moved[from[i]]; this._put(from[i], 0, 0); this._put(to[i], code, mv); }
        if (b === origin) break;
      }
      for (const s of BLOCK_SQUARES[gap]) this.gapSq[s] = 0;
      for (const s of BLOCK_SQUARES[origin]) this.gapSq[s] = 1;
      this.h1 ^= ZG1[gap] ^ ZG1[origin]; this.h2 ^= ZG2[gap] ^ ZG2[origin];
      this.gaps = this.gaps.map(g => (g === gap ? origin : g)).sort((x, y) => x - y);
      // Only a vertical slide into the top or bottom row of blocks can promote
      const promotes = (origin & 3) === (gap & 3) && ((gap >> 2) === 0 || (gap >> 2) === 3) ? this.promotable() : NONE;
      if (promotes.length) {
        let choice = extraOf(a);
        for (const s of promotes) { this._put(s, (this.sq[s] & 8) | PROMO_TYPES[choice & 3], 1); choice >>= 2; }
        this.halfmove = 0;
      }
      if (this.rules.ko && (!promotes.length || this.rules.promotionKo)) {
        this.ko = gap * 16 + origin;
        this.h1 ^= ZK1[this.ko]; this.h2 ^= ZK2[this.ko];
      }
    } else {
      const from = fromOf(a), to = toOf(a), p = this.sq[from];
      u.captured = this.sq[to]; u.movedFrom = this.moved[from]; u.movedTo = this.moved[to];
      if (u.captured || (p & 7) === P) this.halfmove = 0;
      if (u.captured || kind === EP) this.pieces--;
      this._put(from, 0, 0);
      this._put(to, kind === PROMO ? (p & 8) | extraOf(a) : p, 1);
      if (kind === EP) { const v = to + (me === WHITE ? 8 : -8); u.epVictim = this.sq[v]; u.epMoved = this.moved[v]; this._put(v, 0, 0); }
      else if (kind === CASTLE) {
        const rookFrom = extraOf(a), rookTo = (from + to) >> 1;
        u.rookMoved = this.moved[rookFrom];
        this._put(rookTo, this.sq[rookFrom], 1); this._put(rookFrom, 0, 0);
      } else if (kind === DOUBLE) {
        this.ep = (from + to) >> 1; this.epBy = me;
        this.h1 ^= ZE1[this.ep]; this.h2 ^= ZE2[this.ep];
      }
    }
    this.toMove = me ^ 1;
    this.h1 = (this.h1 ^ ZS1) >>> 0; this.h2 = (this.h2 ^ ZS2) >>> 0;
  }

  unmake() {
    const u = this.stack[--this.ply], a = u.a, kind = kindOf(a);
    this.toMove ^= 1;
    if (kind === SLIDE) {
      this.sq.set(u.sq); this.moved.set(u.mv);
      for (const g of this.gaps) for (const s of BLOCK_SQUARES[g]) this.gapSq[s] = 0;
      this.gaps = u.gaps;
      for (const g of this.gaps) for (const s of BLOCK_SQUARES[g]) this.gapSq[s] = 1;
      this.king[0] = u.king0; this.king[1] = u.king1;
    } else {
      const from = fromOf(a), to = toOf(a), me = this.toMove;
      const p = kind === PROMO ? (me << 3) | P : this.sq[to];
      this.sq[from] = p; this.moved[from] = u.movedFrom;
      this.sq[to] = u.captured; this.moved[to] = u.captured ? u.movedTo : 0;
      if ((p & 7) === K) this.king[me] = from;
      if (kind === EP) { const v = to + (me === WHITE ? 8 : -8); this.sq[v] = u.epVictim; this.moved[v] = u.epMoved; }
      else if (kind === CASTLE) {
        const rookFrom = extraOf(a), rookTo = (from + to) >> 1;
        this.sq[rookFrom] = this.sq[rookTo]; this.moved[rookFrom] = u.rookMoved;
        this.sq[rookTo] = 0; this.moved[rookTo] = 0;
      }
    }
    this.pieces = u.pieces;
    this.ep = u.ep; this.epBy = u.epBy; this.ko = u.ko; this.halfmove = u.halfmove; this.h1 = u.h1; this.h2 = u.h2;
  }

  // ---------- Talking to the rules core ----------

  /** The rules core's action object for a packed action (in this position). */
  toAction(a) {
    const kind = kindOf(a), from = fromOf(a), to = toOf(a);
    if (kind === SLIDE) {
      const n = this.countPromotions(from, to);
      if (!n) return { type: 'slide', origin: from, gap: to };
      const promos = [];
      let choice = extraOf(a);
      for (let i = 0; i < n; i++) { promos.push(LETTER[PROMO_TYPES[choice & 3]]); choice >>= 2; }
      return { type: 'slide', origin: from, gap: to, promos };
    }
    const out = { type: 'move', from, to };
    if (kind === PROMO) out.promo = LETTER[extraOf(a)];
    if (kind === EP) out.ep = true;
    if (kind === CASTLE) out.castle = { rookFrom: extraOf(a), rookTo: (from + to) >> 1 };
    return out;
  }

  // How many pawns the slide would leave on their last rank (they promote)
  countPromotions(origin, gap) {
    if ((origin & 3) !== (gap & 3) || ((gap >> 2) !== 0 && (gap >> 2) !== 3)) return 0; // only vertical slides into an edge row
    const S = this.sq, dest = new Int8Array(S);
    const step = Math.sign((gap >> 2) - (origin >> 2)) * 4 + Math.sign((gap & 3) - (origin & 3));
    for (let b = gap - step; ; b -= step) {
      const f = BLOCK_SQUARES[b], t = BLOCK_SQUARES[b + step];
      for (let i = 0; i < 4; i++) { dest[t[i]] = S[f[i]]; dest[f[i]] = 0; }
      if (b === origin) break;
    }
    // Also noted: each promoted pawn's colour, in the order of promotable()
    const colours = this._promoColours || (this._promoColours = []);
    colours.length = 0;
    for (let c = 0; c < 8; c++) { if (dest[c] === P) colours.push(WHITE); if (dest[56 + c] === (8 | P)) colours.push(BLACK); }
    return colours.length;
  }
}

/** The key of a rules-core position, as Board computes it (for the game's history). */
const scratch = new Board();
export function keyOf(pos) { return scratch.load(pos).key; }

/** The machine code of a packed action, as the rules core writes it (actionCode). */
export const codeOf = (board, a) => actionCode(board.toAction(a));
