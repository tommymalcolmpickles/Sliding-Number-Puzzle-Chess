// Online play: the endings only a clock or a referee can decide (lost on time, a timeout
// drawn because the other side couldn't mate, an aborted game), and js/rules/online.js, which
// the Reddit server and client both use to read one player's action (rule 5.5: in a
// promoting slide, each pawn's OWNER chooses its piece, even on the opponent's turn).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makePosition, actionCode } from '../js/rules/core.js';
import { Match } from '../js/rules/match.js';
import { encodeGame, decodeGame, recordText, parseRecord, resultToken, termination } from '../js/rules/record.js';
import {
  parseCode, readAction, completePromotion, slidePromotions, moverChoosesAlone, moverCode,
  pendingBoard, canMate, bareSlideCode,
} from '../js/rules/online.js';

const at = (match, square) => {
  const file = 'abcdefgh'.indexOf(square[0]), rank = Number(square[1]);
  const p = match.position.squares[(8 - rank) * 8 + file];
  return p ? p.c + p.t.toUpperCase() : null;
};
const play = (match, ...codes) => {
  for (const code of codes) {
    const read = readAction(match, code);
    assert.ok(read.action, `${code}: ${read.error || 'pending'}`);
    match.play(read.action);
  }
};

// ---------- New endings in the match, the record and the game code ----------

test('lost on time: the opponent wins, and the record and game code say so', () => {
  for (const loser of ['w', 'b']) {
    const match = new Match({ gap: 'e3' });
    play(match, 'd2d4', 'd7d5');
    match.timeout(loser);
    assert.equal(match.over, true);
    assert.deepEqual(match.result, { winner: loser === 'w' ? 'b' : 'w', reason: 'timeout', bySlide: false });
    assert.equal(resultToken(match), loser === 'w' ? '0-1' : '1-0');
    assert.equal(termination(match), 'Timeout');
    const code = encodeGame(match);
    assert.ok(code.endsWith('.t' + loser), code);
    const back = decodeGame(code);
    assert.equal(back.error, null);
    assert.deepEqual(back.match.result, match.result);
    assert.equal(encodeGame(back.match), code);
    assert.throws(() => match.play(match.legal[0] || { type: 'move', from: 52, to: 36 }), /over/);
  }
});

test('a timeout drawn because the other side could not mate', () => {
  const match = new Match({ gap: 'e5' });
  play(match, 'd2d4');
  match.timeout('b', true);
  assert.deepEqual(match.result, { winner: null, reason: 'timeout vs insufficient material', bySlide: false });
  assert.equal(resultToken(match), '1/2-1/2');
  assert.equal(termination(match), 'Timeout vs insufficient material');
  const code = encodeGame(match);
  assert.ok(code.endsWith('.td'), code);
  assert.deepEqual(decodeGame(code).match.result, match.result);
});

test('an aborted game has no result ("*") and says it was aborted', () => {
  const match = new Match({ gap: 'e5' });
  play(match, 'e2e4');
  match.abort();
  assert.equal(match.over, true);
  assert.equal(resultToken(match), '*');
  assert.equal(termination(match), 'Aborted');
  assert.deepEqual(match.legal, []);
  const code = encodeGame(match);
  assert.equal(code, '1.full-ko.e5.0k.x');
  const back = decodeGame(code);
  assert.equal(back.error, null);
  assert.deepEqual(back.match.result, match.result);
  assert.throws(() => back.match.abort(), /over/);
  assert.throws(() => back.match.timeout('w'), /over/);
  // Aborting before any action at all
  const empty = new Match({ gap: 'e5' });
  empty.abort();
  assert.equal(encodeGame(empty), '1.full-ko.e5..x');
  assert.deepEqual(decodeGame('1.full-ko.e5..x').match.result, empty.result);
});

test('the text record round-trips the new endings', () => {
  const make = end => { const m = new Match({ gap: 'e3' }); play(m, 'd2d4', 'd7d5', 'g1h3'); end(m); return m; };
  for (const match of [make(m => m.timeout('w')), make(m => m.timeout('b')), make(m => m.timeout('w', true)), make(m => m.abort())]) {
    const rec = recordText(match, { build: 'v-test', date: '2026.12.03' });
    const { match: back, error } = parseRecord(rec);
    assert.equal(error, null, rec);
    assert.deepEqual(back.result, match.result, rec);
    assert.equal(recordText(back, { build: 'v-test', date: '2026.12.03' }), rec);
  }
  const aborted = recordText(make(m => m.abort()), { build: 'v-test', date: '2026.12.03' });
  assert.match(aborted, /\[Result "\*"\]/);
  assert.match(aborted, /\[Termination "Aborted"\]/);
});

test('an ending that does not fit is reported, as for the older endings', () => {
  // Checkmate already ended this game: a timeout ending after it is ignored, like a resignation
  const mated = decodeGame('1.full-ko.fk7/2P4P/1P3P**/3N2**/4n3/3p2p1/4p2p/K7_w_-_-_f6g3_-_0_1.KCq.tb');
  assert.equal(mated.match.result.reason, 'checkmate');
  assert.match(decodeGame('1.full-ko.e5.0k.tx').error, /damaged at its end/);
  assert.match(decodeGame('1.full-ko.e5.0k.t').error, /damaged at its end/);
});

// Codes written by the encoder before the online endings existed (v1.10.0). They must read
// exactly as they always did: same actions (the code re-encodes to itself) and same result.
const OLD_CODES = [
  ['1.full-ko.e3.wo~IK0kPX~LILT~DL~CDog~BC~FB~GF-v~OGxpESve~MO~AM~BAsj~DBjs~CD~BCMc8qQI~DBZi~CD~OCcU~MO~AM~BAVO~CBUVRZ~DCWc~LDFOVO~JLme~FJeW~GFsz~KG~LKhb~KLHFnf~LKMFqEL', 60, null],
  ['1.full-ko.e5.0s~HG80KSxpGV~PHDYyqEDmW~HP~EHaczrXm~FE~JF-v~IJ~AIPXaR~MAbskHP~PMcqyq~HPow~FHqj~EF~ME~NMjb~PNpwMUbc~OP~KOFagiUdigNVcbAB_1Pf~JK~NJ~MNDM~OM~GOrt~KG.rw', 60, { winner: 'b', reason: 'resignation' }],
  ['1.full-ko.e3.woBQ3vJZ~LK~PLxp~DP~AD~MA_fARogeuzj~AMfn~MA0ku180CA~NMNdtl1-r2u~PNum~HP4x8k~LHkj~KL~CKxo~BC~JBWFYRAD5x~IJ~AIt17m~BAqjOWwo~AB~MA~OMhpDA~MOFL~IMVe.rb', 60, { winner: 'w', reason: 'resignation' }],
  ['1.full-ko.e5.0s~KG~JK~IJ9iKa~EIPf2m~GEzj~FG~EFLTcUOWipHP~FE~GF~CGDb-tUT~DCBQ~BD~AB6X~DA.a', 30, { winner: null, reason: 'agreed draw' }],
  ['1.full-ko.fk7/2P4P/1P3P**/3N2**/4n3/3p2p1/4p2p/K7_w_-_-_f6g3_-_0_1.KCq', 1, { winner: 'w', reason: 'checkmate' }],
  ['1.line-ko.e5.~KGOW2uIQ~OK~POxp~DP~BD~AB~MA~NM~FNmt~EFNV~HE~PHZR~DPRJ~BD~JB~LJ57~KL~OKHP~NO~JNq97eu65DL56~IJsd~LI70~JL~BJfvzjWd0iUe~FB~EFpa~AE', 50, null],
  ['1.full-ko.e3.5qBSq5SB5qBSq5SB.ct', 8, { winner: null, reason: 'threefold repetition (claimed)' }],
];

test('game codes from before the online endings still decode identically', () => {
  for (const [code, plies, result] of OLD_CODES) {
    const { match, error } = decodeGame(code);
    assert.equal(error, null, code);
    assert.equal(match.actions.length, plies, code);
    assert.equal(encodeGame(match), code);
    if (result) assert.deepEqual({ winner: match.result.winner, reason: match.result.reason }, result);
    else assert.equal(match.result, null);
  }
});

// ---------- Reading an action code ----------

test('parseCode reads the shape of a code and nothing else', () => {
  assert.deepEqual(parseCode('e2e4'), { type: 'move', from: 52, to: 36, promo: null });
  assert.deepEqual(parseCode('e7e8q'), { type: 'move', from: 12, to: 4, promo: 'q' });
  assert.deepEqual(parseCode('@e5e3'), { type: 'slide', origin: 6, gap: 10, pieces: '' });
  assert.deepEqual(parseCode('@e3e1qn'), { type: 'slide', origin: 10, gap: 14, pieces: 'qn' });
  for (const bad of [undefined, null, 42, '', 'e2', 'e2e9', 'i2e4', 'e7e8k', 'e7e8qq', '@e4e3', '@b5b3', '@e5e3x', 'E2E4', ' e2e4', '@e5e3qqqqqqqqq', 'x'.repeat(100), {}]) {
    assert.equal(parseCode(bad), null, String(bad));
  }
});

test('readAction finds the legal action for a code, or says why not', () => {
  const match = new Match({ gap: 'e3' });
  assert.equal(actionCode(readAction(match, 'd2d4').action), 'd2d4');
  assert.match(readAction(match, 'e2e4').error, /isn't legal/, 'e4 is in the gap');
  assert.equal(actionCode(readAction(match, '@e5e3').action), '@e5e3');
  assert.match(readAction(match, 'e2e5').error, /isn't legal/);
  assert.match(readAction(match, 'e7e5').error, /isn't legal/, "a black move on White's turn");
  assert.match(readAction(match, '@a7e3').error, /isn't legal/, 'a slide that is not in line with the gap');
  assert.match(readAction(match, '@e3e5').error, /isn't legal/, 'the gap is not there');
  assert.match(readAction(match, 'hello').error, /isn't a move or a slide/);
  assert.match(readAction(match, '@e5e3q').error, /doesn't promote/);
  // Ko: Black may not push the blocks straight back
  play(match, '@e5e3');
  assert.match(readAction(match, '@e3e5').error, /isn't legal/);
  // A game that is over
  match.resign('b');
  assert.match(readAction(match, 'e7e6').error, /over/);
});

test('a promotion by move needs its piece', () => {
  const match = new Match({ position: makePosition({ pieces: 'wK*a1 wP*d7 bK*h1', gap: 'g5' }) });
  assert.deepEqual(readAction(match, 'd7d8'), { error: 'Choose the piece to promote to.', needsPiece: true });
  assert.equal(actionCode(readAction(match, 'd7d8n').action), 'd7d8n');
  assert.match(readAction(match, 'd7d8k').error, /isn't a move/);
});

// ---------- Promoting slides: who chooses ----------

// White's pawn on a6 stands in block a5; the gap is block a7. Pushing a5 up carries the pawn
// to a8. (Kings far from the a-file and the long diagonal, so every choice is legal.)
const ownPawn = () => new Match({ position: makePosition({ pieces: 'wK*e1 wP*a6 bK*h4', gap: 'a7' }) });
const theirPawn = () => new Match({ position: makePosition({ pieces: 'wK*e1 wP*a6 bK*h4', gap: 'a7', toMove: 'b' }) });

test('a slide that promotes only the slider\'s own pawn: the slider chooses with the action', () => {
  const match = ownPawn();
  assert.deepEqual(slidePromotions(match.position, 4, 0), [{ sq: 0, square: 'a8', owner: 'w' }]);
  assert.equal(moverChoosesAlone(match.position, 4, 0), true);
  assert.deepEqual(readAction(match, '@a5a7'), { error: 'Choose the piece to promote to.', needsPiece: true });
  assert.match(readAction(match, '@a5a7qq').error, /each of your own pawns only/);
  const { action } = readAction(match, '@a5a7r');
  assert.deepEqual(action.promos, ['r']);
  assert.equal(moverCode(match.position, action), '@a5a7r', 'what the slider sends is the whole code');
  match.play(action);
  assert.equal(at(match, 'a8'), 'wR');
});

test('a slide that promotes the opponent\'s pawn: the slider sends the bare slide and the owner chooses', () => {
  const match = theirPawn();
  assert.equal(moverChoosesAlone(match.position, 4, 0), false);
  assert.match(readAction(match, '@a5a7q').error, /Your opponent chooses/);
  const read = readAction(match, '@a5a7');
  assert.deepEqual(read, { pending: { slide: '@a5a7', chooser: 'w', squares: ['a8'], moverPieces: '' } });
  // While waiting, the board shows the pawn on its last rank
  const board = pendingBoard(match.position, read.pending.slide);
  assert.equal(board.squares[0].t, 'p');
  assert.deepEqual(board.gaps, [4]);
  // The owner's letters complete it
  assert.match(completePromotion(match, read.pending, '').error, /Choose one piece/);
  assert.match(completePromotion(match, read.pending, 'nn').error, /Choose one piece/);
  assert.match(completePromotion(match, read.pending, 'k').error, /queen, rook, bishop or knight/);
  assert.match(completePromotion(match, read.pending, 42).error, /queen, rook, bishop or knight/);
  const { action } = completePromotion(match, read.pending, 'n');
  assert.equal(actionCode(action), '@a5a7n');
  assert.equal(moverCode(match.position, action), '@a5a7', 'the slider sent only the blocks');
  match.play(action);
  assert.equal(at(match, 'a8'), 'wN');
  assert.equal(match.toMove, 'w');
});

test('two of the opponent\'s pawns: one letter each, in file order', () => {
  const match = new Match({ position: makePosition({ pieces: 'wK*e1 wP*a6 wP*b6 bK*h4', gap: 'a7', toMove: 'b' }) });
  const { pending } = readAction(match, '@a5a7');
  assert.deepEqual(pending.squares, ['a8', 'b8']);
  assert.match(completePromotion(match, pending, 'q').error, /Choose 2 pieces/);
  const { action } = completePromotion(match, pending, 'rb');
  match.play(action);
  assert.equal(at(match, 'a8'), 'wR');
  assert.equal(at(match, 'b8'), 'wB');
});

test('a slide that promotes pawns of BOTH colours: each side chooses for its own', () => {
  // Black's pawn left on h1 (a set-up position) promotes with any slide; White's push of a5
  // also carries the a6 pawn to a8. White chooses a8 with the action, Black then chooses h1.
  const match = new Match({ position: makePosition({ pieces: 'wK*e3 wP*a6 bK*h4 bP*h1', gap: 'a7' }) });
  assert.deepEqual(slidePromotions(match.position, 4, 0).map(p => [p.square, p.owner]), [['a8', 'w'], ['h1', 'b']]);
  assert.equal(moverChoosesAlone(match.position, 4, 0), false);
  assert.deepEqual(readAction(match, '@a5a7'), { error: 'Choose the piece to promote to.', needsPiece: true });
  assert.match(readAction(match, '@a5a7qn').error, /own pawns only/, 'White may not choose for Black\'s pawn');
  const { pending } = readAction(match, '@a5a7q');
  assert.deepEqual(pending, { slide: '@a5a7', chooser: 'b', squares: ['h1'], moverPieces: 'q' });
  const { action } = completePromotion(match, pending, 'n');
  assert.deepEqual(action.promos, ['q', 'n']);
  assert.equal(moverCode(match.position, action), '@a5a7q');
  match.play(action);
  assert.equal(at(match, 'a8'), 'wQ');
  assert.equal(at(match, 'h1'), 'bN');
  // A pending slide that has been tampered with is refused
  const again = new Match({ position: makePosition({ pieces: 'wK*e3 wP*a6 bK*h4 bP*h1', gap: 'a7' }) });
  assert.match(completePromotion(again, { ...pending, moverPieces: '' }, 'n').error, /no piece to choose/);
  assert.match(completePromotion(again, { ...pending, moverPieces: 'k' }, 'n').error, /no piece to choose/);
  assert.match(completePromotion(again, { ...pending, slide: '@a5a7q' }, 'n').error, /no piece to choose/);
  assert.match(completePromotion(again, { ...pending, slide: '@c5c7' }, 'n').error, /no piece to choose/);
  assert.match(completePromotion(again, null, 'n').error, /no piece to choose/);
});

test('bareSlideCode names the blocks', () => {
  assert.equal(bareSlideCode(6, 10), '@e5e3');
  assert.equal(bareSlideCode(4, 0), '@a5a7');
});

// ---------- Could this side still mate? ----------

test('canMate: a lone king never can; a dead position nobody can; anything else counts as yes', () => {
  const pos = pieces => makePosition({ pieces, gap: 'g5' });
  // A lone king against a queen: the king's side can't mate, the queen's side can
  assert.equal(canMate(pos('wK*e1 bK*e8 bQ*d8'), 'w'), false);
  assert.equal(canMate(pos('wK*e1 bK*e8 bQ*d8'), 'b'), true);
  // A lone king against a lone pawn: the pawn could promote
  assert.equal(canMate(pos('wK*e4 bK*e8 bP*d7'), 'b'), true);
  // Dead positions (insufficient material for both)
  assert.equal(canMate(pos('wK*e1 wN*b1 bK*e8'), 'w'), false);
  assert.equal(canMate(pos('wK*e1 wB*c1 bK*e8 bB*f8'), 'w'), false, 'bishops all on dark squares');
  // Conservative: helpmates exist in chess with these, and the gap only adds walls
  assert.equal(canMate(pos('wK*e1 wN*b1 bK*e8 bP*h7'), 'w'), true, 'a knight against a pawn');
  assert.equal(canMate(pos('wK*e1 wB*c1 bK*e8 bB*c8'), 'w'), true, 'bishops on opposite colours');
  assert.equal(canMate(pos('wK*e1 wN*b1 wN*g1 bK*e8'), 'w'), true, 'two knights');
  assert.equal(canMate(pos('wK*e1 wR*a2 bK*e8'), 'w'), true);
});
