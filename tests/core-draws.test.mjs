// How games end beyond checkmate: the FIDE draw rules, adapted for slides, plus resignation.
// Covers audit issue BAL-01 (a lost or dead game could be stalled forever by sliding).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makePosition, startPosition, insufficientMaterial, sqFromName as sq, blockFromName as block, apply, generate } from '../js/rules/core.js';
import { Match } from '../js/rules/match.js';

const mv = (from, to, promo) => ({ type: 'move', from: sq(from), to: sq(to), ...(promo ? { promo } : {}) });
const sl = (origin, gap, promos) => ({ type: 'slide', origin: block(origin), gap: block(gap), ...(promos ? { promos } : {}) });
const game = (setup) => new Match({ position: makePosition(setup) });

// ---------- Insufficient material ----------

test('insufficient material: the positions where nobody can ever mate', () => {
  const dead = pieces => insufficientMaterial(makePosition({ pieces, gap: 'g5' }));
  assert.equal(dead('wK*a1 bK*a8'), true, 'king against king');
  assert.equal(dead('wK*a1 wB*c1 bK*a8'), true, 'king and bishop against king');
  assert.equal(dead('wK*a1 wN*c1 bK*a8'), true, 'king and knight against king');
  assert.equal(dead('wK*a1 wB*c1 bK*a8 bB*f8'), true, 'bishops on the same colour of square');
  assert.equal(dead('wK*a1 wB*c1 wB*e3 bK*a8'), true, 'two bishops on the same colour');
  assert.equal(dead('wK*a1 wB*c1 bK*a8 bB*c8'), false, 'bishops on opposite colours');
  assert.equal(dead('wK*a1 wN*c1 wN*d1 bK*a8'), false, 'two knights can mate with help');
  assert.equal(dead('wK*a1 wR*c1 bK*a8'), false, 'a rook: rarely winnable here, but mates exist');
  assert.equal(dead('wK*a1 wP*c2 bK*a8'), false, 'a pawn can promote');
});

test('a capture that leaves insufficient material ends the game at once', () => {
  const g = game({ pieces: 'wK*a1 wB*c1 bK*a8 bR*c5', gap: 'g5', toMove: 'b' });
  g.play(mv('c5', 'c1'));                     // rook takes bishop
  assert.equal(g.over, false, 'king and rook against king plays on');
  g.play(mv('a1', 'b2')); g.play(mv('a8', 'b8'));
  const h = game({ pieces: 'wK*b2 wB*c1 bK*a8 bN*d3', gap: 'g5', toMove: 'w' });
  h.play(mv('b2', 'c2'));
  assert.equal(h.over, false, 'bishop against knight plays on');
  h.play(mv('d3', 'c1'));                     // knight takes bishop: only a knight is left
  assert.deepEqual(h.result, { winner: null, reason: 'insufficient material', bySlide: false });
});

// ---------- The 50-move and 75-move rules ----------

test('slides count toward the 50-move rule and never reset it', () => {
  let pos = makePosition({ pieces: 'wK*a1 wR*h1 bK*a8 bR*h8', gap: 'e3' });
  pos = apply(pos, sl('e5', 'e3'));
  pos = apply(pos, mv('a8', 'b8'));
  pos = apply(pos, sl('e7', 'e5'));
  assert.equal(pos.halfmove, 3);
});

test('a capture, a pawn move or any promotion resets the count', () => {
  const base = { gap: 'g5', halfmove: 40 };
  assert.equal(apply(makePosition({ ...base, pieces: 'wK*a1 wR*h1 bK*a8 bR*h8' }), mv('h1', 'h8')).halfmove, 0, 'capture');
  assert.equal(apply(makePosition({ ...base, pieces: 'wK*a1 wP*c2 bK*a8' }), mv('c2', 'c3')).halfmove, 0, 'pawn move');
  assert.equal(apply(makePosition({ ...base, pieces: 'wK*a1 wR*h1 bK*a8' }), mv('h1', 'h2')).halfmove, 41, 'quiet move');
});

test('a slide that promotes a pawn resets the count; other slides do not', () => {
  const pos = makePosition({ pieces: 'wK*a8 bP*e3 bK*h8', gap: 'e1', halfmove: 40 });
  assert.equal(apply(pos, sl('e3', 'e1', ['n'])).halfmove, 0, 'the slide carries the pawn to e1, where it promotes');
  assert.equal(apply(pos, sl('c1', 'e1')).halfmove, 41);
});

test('the 50-move rule can be claimed after 50 turns each, and is not automatic', () => {
  const g = game({ pieces: 'wK*a1 wR*h1 bK*a8 bR*h8', gap: 'e3', halfmove: 98 });
  g.play(mv('h1', 'h2'));
  assert.deepEqual(g.claims(), [], 'after 99 half-turns there is nothing to claim');
  g.play(mv('h8', 'h7'));
  assert.deepEqual(g.claims(), ['50-move rule']);
  assert.equal(g.over, false, 'the game goes on unless someone claims');
  g.claimDraw('50-move rule');
  assert.deepEqual(g.result, { winner: null, reason: '50-move rule (claimed)', bySlide: false });
});

test('after 75 turns each the game is drawn automatically', () => {
  const g = game({ pieces: 'wK*a1 wR*h1 bK*a8 bR*h8', gap: 'e3', halfmove: 149 });
  g.play(mv('h1', 'h2'));
  assert.deepEqual(g.result, { winner: null, reason: '75-move rule', bySlide: false });
});

test('checkmate on the 75th turn still wins', () => {
  // Qg7 is mate (the position from the Reddit report)
  const g = game({ pieces: 'wK*f6 wQ*g3 bK*h8', gap: 'a1', halfmove: 149 });
  g.play(mv('g3', 'g7'));
  assert.deepEqual(g.result, { winner: 'w', reason: 'checkmate', bySlide: false });
});

test('sliding forever cannot avoid the 75-move draw (the stall the audit found)', () => {
  // King against king and rook: White shuffles empty blocks; Black shuffles the king.
  const g = game({ pieces: 'wK*a1 bK*h8 bR*h2', gap: 'e5' });
  const whiteSlides = [sl('c5', 'e5'), sl('a5', 'c5'), sl('c5', 'a5'), sl('e5', 'c5')];
  const blackMoves = [mv('h8', 'g8'), mv('g8', 'g7'), mv('g7', 'h7'), mv('h7', 'h8')];
  let turn = 0;
  while (!g.over && turn < 400) {
    const options = (turn % 2 === 0 ? whiteSlides : blackMoves).filter(a => g.find(a));
    assert.ok(options.length, 'the shuffle should always have a legal option');
    g.play(options[Math.floor(turn / 2) % options.length]);
    turn++;
  }
  assert.equal(g.over, true);
  assert.ok(['75-move rule', 'fivefold repetition'].includes(g.result.reason), g.result.reason);
});

// ---------- Repetition ----------

test('threefold repetition can be claimed; fivefold ends the game', () => {
  const g = new Match({ gap: 'e5' });
  const shuffle = [mv('g1', 'f3'), mv('g8', 'h6'), mv('f3', 'g1'), mv('h6', 'g8')];
  for (let i = 0; i < 8; i++) g.play(shuffle[i % 4]);   // the start has now appeared 3 times
  assert.equal(g.repetitions, 3);
  assert.deepEqual(g.claims(), ['threefold repetition']);
  assert.equal(g.over, false, 'threefold is a claim, not an automatic draw');
  for (let i = 0; i < 8; i++) g.play(shuffle[i % 4]);   // ...and now 5 times
  assert.deepEqual(g.result, { winner: null, reason: 'fivefold repetition', bySlide: false });
});

test('a claimed threefold repetition ends the game as a draw', () => {
  const g = new Match({ gap: 'e5' });
  const shuffle = [mv('g1', 'f3'), mv('g8', 'h6'), mv('f3', 'g1'), mv('h6', 'g8')];
  for (let i = 0; i < 8; i++) g.play(shuffle[i % 4]);
  g.claimDraw('threefold repetition');
  assert.equal(g.result.reason, 'threefold repetition (claimed)');
  assert.throws(() => g.play(shuffle[0]), /over/);
});

test('a draw that is not available cannot be claimed', () => {
  const g = new Match({ gap: 'e3' });
  assert.throws(() => g.claimDraw('threefold repetition'));
  assert.throws(() => g.claimDraw('50-move rule'));
});

// ---------- Resignation, agreement, and the action log ----------

test('resignation and agreed draws', () => {
  const a = new Match({ gap: 'e3' });
  a.resign('w');
  assert.deepEqual(a.result, { winner: 'b', reason: 'resignation', bySlide: false });
  const b = new Match({ gap: 'e3' });
  b.agreeDraw();
  assert.deepEqual(b.result, { winner: null, reason: 'agreed draw', bySlide: false });
  assert.deepEqual(b.legal, [], 'no actions once the game is over');
});

test('checkmate by slide is recorded as such', () => {
  const g = game({ pieces: 'wK*a5 wQ*e1 bK*a3', gap: 'a1' });
  g.play(sl('a5', 'a1'));
  assert.deepEqual(g.result, { winner: 'w', reason: 'checkmate', bySlide: true });
});

test('illegal actions are refused and leave the game untouched', () => {
  const g = new Match({ gap: 'e3' });
  assert.throws(() => g.play(mv('e2', 'e4')), /illegal/, 'e4 is a gap square');
  g.play(sl('e5', 'e3'));
  assert.throws(() => g.play(sl('e3', 'e5')), /illegal/, 'ko: Black may not push it straight back');
  assert.equal(g.actions.length, 1);
});

test('replaying the action log rebuilds the same game', () => {
  const g = new Match({ gap: 'e5' });
  let seed = 7;
  const random = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  while (!g.over && g.actions.length < 60) g.play(g.legal[Math.floor(random() * g.legal.length)]);
  const replay = new Match({ gap: 'e5' });
  for (const a of g.actions) replay.play(a);
  assert.deepEqual(replay.position, g.position);
  assert.deepEqual(replay.result, g.result);
  assert.equal(replay.repetitions, g.repetitions);
  assert.equal(generate(startPosition('e5')).length, 26);
});

// ---------- Looking ahead, for the warnings ----------

test('preview says what an action would lead to, without playing it', () => {
  const g = new Match({ gap: 'e5' });
  const shuffle = [mv('g1', 'f3'), mv('g8', 'h6'), mv('f3', 'g1'), mv('h6', 'g8')];
  for (let i = 0; i < 7; i++) g.play(shuffle[i % 4]);
  assert.deepEqual(g.preview(shuffle[3]), { result: null, claims: ['threefold repetition'] }, 'the 8th move brings the start back a third time');
  assert.deepEqual(g.preview(mv('b8', 'c6')), { result: null, claims: [] });
  assert.equal(g.actions.length, 7, 'previewing plays nothing');
});

test('preview sees the 50th and 75th quiet turn, and resets on a capture or pawn move', () => {
  const fifty = game({ pieces: 'wK*a1 wR*h1 wP*c2 bK*a8 bR*h8', gap: 'e3', halfmove: 99 });
  assert.deepEqual(fifty.preview(mv('h1', 'h2')).claims, ['50-move rule']);
  assert.deepEqual(fifty.preview(mv('c2', 'c3')).claims, [], 'a pawn move resets the count');
  assert.deepEqual(fifty.preview(mv('h1', 'h8')).claims, [], 'so does a capture');
  const seventyFive = game({ pieces: 'wK*a1 wR*h1 bK*a8 bR*h8', gap: 'e3', halfmove: 149 });
  assert.deepEqual(seventyFive.preview(mv('h1', 'h2')).result, { winner: null, reason: '75-move rule' });
});

test('preview reports every outcome: stalemate, insufficient material, fivefold repetition, checkmate', () => {
  assert.deepEqual(game({ pieces: 'wK*e5 wQ*f5 wR*a8 bK*h6', gap: 'g7' }).preview(mv('a8', 'f8')).result, { winner: null, reason: 'stalemate' });
  assert.deepEqual(game({ pieces: 'wK*b2 wB*c1 bK*a8 bN*c2', gap: 'g5' }).preview(mv('b2', 'c2')).result, { winner: null, reason: 'insufficient material' });
  assert.deepEqual(game({ pieces: 'wK*f6 wQ*g3 bK*h8', gap: 'a1' }).preview(mv('g3', 'g7')).result, { winner: 'w', reason: 'checkmate' });
  const g = new Match({ gap: 'e5' });
  const shuffle = [mv('g1', 'f3'), mv('g8', 'h6'), mv('f3', 'g1'), mv('h6', 'g8')];
  for (let i = 0; i < 15; i++) g.play(shuffle[i % 4]);
  assert.deepEqual(g.preview(shuffle[3]).result, { winner: null, reason: 'fivefold repetition' });
});
