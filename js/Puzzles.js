// Puzzles: the collections, the daily puzzle, and solving one on the real board.
//
// Every puzzle comes from assets/puzzles.json, made by tools/puzzles.mjs, which proved it on
// the rules and worked out an answer tree ahead of time:
//   ok     the actions accepted at this point, each with the reply the game then plays
//   wrong  every other action, with the reply that shows why it fails
// So this file never searches: it looks the player's action up in the tree. The rules
// themselves (js/rules/) still decide what is legal, as in a game.
//
// Progress (which puzzles are solved, and the daily results) is kept by the host: on the web,
// in this browser only.
import { Match } from './rules/match.js';
import { fromFEN } from './rules/fen.js';
import { generate, apply, actionCode, blockName, sqName, inCheck, kingSquare, attackers, isGapSquare, opponent } from './rules/core.js';
import { refutation } from './rules/solve.js';
import { displayNotation } from './rules/notation.js';

const DAY = 24 * 60 * 60 * 1000;
const DAILY = 'daily'; // the collection of the daily puzzles, which isn't listed
const name = c => (c === 'w' ? 'White' : 'Black');

export default class Puzzles {
  constructor(game) {
    this.game = game;
    this.data = null;     // the contents of assets/puzzles.json, once loaded
    this.current = null;  // the puzzle being solved (see start), or null
    this.busy = false;    // the game is playing its reply: the board takes no taps
    this.delay = 650;     // how long the game waits before it replies, in ms (0 in tests)
  }

  // ---------- Loading and progress ----------

  async load() {
    if (this.data) return this.data;
    const response = await fetch(this.game.platform.asset('assets/puzzles.json'));
    if (!response.ok) throw new Error('The puzzles could not be loaded.');
    this.data = await response.json();
    return this.data;
  }

  /** { solved: { id: { mistakes, hints } }, daily: { number: { mistakes, hints } } } */
  get progress() {
    try { return { solved: {}, daily: {}, ...JSON.parse(this.game.storage.get('puzzles') || '{}') }; } catch { return { solved: {}, daily: {} }; }
  }
  saveProgress(progress) { this.game.storage.set('puzzles', JSON.stringify(progress)); }
  isSolved(id) { return !!this.progress.solved[id]; }

  // ---------- The daily puzzle ----------

  // The daily puzzle is switched on by a start date in puzzles/source.json ("daily": { "from":
  // "YYYY-MM-DD" }); with no date there is no daily puzzle. To try it before then, open the
  // page with ?dev=daily (this browser only; ?dev=off ends it): it then counts from today.
  // With a start date, it begins on that (local) day; before then, only ?dev=daily shows it
  // (as day 1).
  get dailyOn() {
    if (this.game.storage.get('devDaily') === '1') return true;
    const from = this.data && this.data.daily && this.data.daily.from;
    if (!from) return false;
    const [y, m, d] = from.split('-').map(Number), t = new Date();
    return Date.UTC(t.getFullYear(), t.getMonth(), t.getDate()) >= Date.UTC(y, m - 1, d);
  }
  get dailyFrom() {
    if (this.data.daily && this.data.daily.from) return this.data.daily.from;
    const t = new Date();
    return `${t.getFullYear()}-${t.getMonth() + 1}-${t.getDate()}`;
  }

  // Day 1 is the day the daily puzzle began; every player gets the same puzzle on the same
  // (local) day. The daily puzzles have a list of their own (collection "daily", not shown
  // among the collections), played in order: new ones are added at the end, so no past day's
  // puzzle ever changes. Without any, the collections' puzzles are walked in a fixed
  // shuffled order.
  dailyNumber(date = new Date()) {
    const [y, m, d] = this.dailyFrom.split('-').map(Number);
    const start = Date.UTC(y, m - 1, d), today = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
    return Math.max(1, Math.floor((today - start) / DAY) + 1);
  }
  dailyPuzzle(date = new Date()) {
    const own = this.data.puzzles.filter(p => p.collection === DAILY);
    if (own.length) { const number = this.dailyNumber(date); return { number, puzzle: own[(number - 1) % own.length] }; }
    const list = this.data.puzzles, n = list.length;
    const order = list.map((_, i) => i);
    let seed = 3139; // a fixed shuffle (xkcd 3139)
    for (let i = n - 1; i > 0; i--) { seed = (seed * 16807) % 2147483647; const j = seed % (i + 1); [order[i], order[j]] = [order[j], order[i]]; }
    const number = this.dailyNumber(date);
    return { number, puzzle: list[order[(number - 1) % n]] };
  }

  // ---------- The cards ----------

  // The puzzles home: the daily puzzle, then the collections with how many are solved
  async showHome() {
    const game = this.game, dm = game.dialogManager;
    try { await this.load(); } catch (e) { dm.toast(e.message, 4000); return; }
    const progress = this.progress;
    const body = document.createElement('div');
    body.className = 'puzzle-home';
    const list = document.createElement('div');
    list.className = 'puzzle-list';
    const row = (label, detail, done, onClick) => {
      const b = document.createElement('button');
      b.className = 'btn puzzle-row' + (done ? ' done' : '');
      const l = document.createElement('span'); l.className = 'puzzle-row-label'; l.textContent = label;
      const d = document.createElement('span'); d.className = 'puzzle-row-detail'; d.textContent = detail;
      b.appendChild(l); b.appendChild(d);
      b.addEventListener('click', () => { dm.closeCard(); onClick(); });
      list.appendChild(b);
    };
    if (this.dailyOn) {
      const { number, puzzle } = this.dailyPuzzle();
      row(`Daily puzzle #${number}`, progress.daily[number] ? 'Solved today ✓' : 'A new one every day', !!progress.daily[number], () => this.start(puzzle, { daily: number }));
    }
    for (const c of this.data.collections) {
      const items = this.data.puzzles.filter(p => p.collection === c.id);
      if (!items.length) continue;
      const solved = items.filter(p => progress.solved[p.id]).length;
      row(c.title, `${solved} of ${items.length} solved`, solved === items.length, () => this.showCollection(c.id));
    }
    body.appendChild(list);
    dm.showCard({ kind: 'puzzles', title: 'Puzzles', message: 'Find the winning move. Most use a slide.', body,
      buttons: [{ label: 'Close' }], onDismiss: () => {} });
  }

  showCollection(id) {
    const game = this.game, dm = game.dialogManager, progress = this.progress;
    const c = this.data.collections.find(x => x.id === id);
    const items = this.data.puzzles.filter(p => p.collection === id);
    const body = document.createElement('div');
    const list = document.createElement('div');
    list.className = 'puzzle-list';
    items.forEach((p, i) => {
      const b = document.createElement('button');
      const done = !!progress.solved[p.id];
      b.className = 'btn puzzle-row' + (done ? ' done' : '');
      const l = document.createElement('span'); l.className = 'puzzle-row-label'; l.textContent = `${i + 1}. ${p.title}`;
      const d = document.createElement('span'); d.className = 'puzzle-row-detail'; d.textContent = (done ? '✓ ' : '') + goalText(p, fromFEN(p.fen).toMove);
      b.appendChild(l); b.appendChild(d);
      b.addEventListener('click', () => { dm.closeCard(); this.start(p); });
      list.appendChild(b);
    });
    body.appendChild(list);
    dm.showCard({ kind: 'puzzle-collection', title: c.title, message: c.about, body,
      buttons: [{ label: 'All puzzles', onClick: () => this.showHome() }], onDismiss: () => {} });
  }

  // ---------- Solving ----------

  /**
   * Puts a puzzle on the board.
   *   daily   its daily number, if it's the daily puzzle
   *   judge   a host that judges the puzzle itself, so its answers never reach the page (the
   *           Reddit app's daily puzzle, scored on its server). The puzzle then has no `tree`,
   *           and the judge answers, each with a promise (rejected with a message for the player):
   *             step(code, at)  the player's action: { result: 'right' | 'continue' | 'solved'
   *                             | 'retry', played, reply?, message?, mistake, note? }, as the
   *                             tree would decide it (see afterAction)
   *             hint(at)        the next hint: { text, block?, square? }
   *             solution(at)    the rest of the line from its last position: the player's
   *                             actions and the replies, in order
   *           `at` is { line, off, mine }: the actions on the line so far (both sides), those
   *           played off it since, and the player's own actions in both.
   *           judge.scored: true while the attempt counts (Restart then only goes back to
   *           the line, as the judge keeps the line it has accepted).
   *   resume  a judged attempt to carry on: { line, off, mistakes, hints }
   */
  start(puzzle, { daily = null, judge = null, resume = null } = {}) {
    const game = this.game;
    const pos = fromFEN(puzzle.fen);
    game.replay = null;
    game.bot.stop(); // a puzzle is never against the computer
    game.revealing = false; // the New game card holds the gap back until Start; a puzzle shows it at once
    game.newMatch('e3'); // clears the board's state (and leaves any earlier puzzle)
    this.current = { puzzle, start: pos, player: pos.toMove, node: puzzle.tree, history: [], mistakes: 0, hints: 0, hintMark: null, solved: false, waiting: false, offLine: null, daily, judge, offPath: [] };
    this.busy = false;
    this.setFlipped(pos.toMove === 'b');
    const match = new Match({ position: pos });
    if (judge && resume) {
      const c = this.current;
      Object.assign(c, { history: [...resume.line], mistakes: resume.mistakes || 0, hints: resume.hints || 0 });
      if (resume.off && resume.off.length) { c.offPath = [...resume.off]; c.offLine = { moves: Math.ceil(resume.off.length / 2) }; }
      for (const code of [...c.history, ...c.offPath]) playCode(match, code);
    }
    game.resumeMatch(match);
    game.bannerNote = null;
    game.redraw();
  }

  /** Leaves puzzle mode (a new game, a replay, or Exit). */
  leave() {
    if (!this.current) return;
    this.current = null;
    this.busy = false;
    this.setFlipped(false);
  }

  setFlipped(on) { this.game.setFlipped(on); }

  /** True while the player may act in a puzzle. */
  get playerTurn() { const c = this.current; return !!c && !c.solved && !this.busy && !c.waiting && this.game.toMove === c.player; }
  /** True while a hint makes sense: on the puzzle's line, the player to act. */
  get onLine() { return this.playerTurn && !this.current.offLine; }

  // The game calls this after every action is played
  afterAction(played, mover) {
    const c = this.current;
    if (!c || c.solved || c.waiting || mover !== c.player) return;
    if (c.judge) { if (!c.showing) this.askJudge(played); return; }
    const code = actionCode(played);
    c.hintMark = null;
    // The board and the message stay as they are until the player is ready: Try again (or a
    // tap on the board) puts the position back. Nothing is taken away on a timer.
    const hold = text => { c.waiting = true; this.say(text); };
    const n = this.goalMoves;
    if (!c.offLine) {
      const entry = c.node.ok[code];
      if (entry) {
        c.history.push(code);
        if (entry.mate || entry.safe) { this.solved(); return; }
        this.reply(entry.reply, () => { c.history.push(entry.reply); c.node = entry.next; });
        return;
      }
      const wrong = c.node.wrong[code] || {};
      if (wrong.stalemate) { c.mistakes++; hold('Stalemate: that would only draw.'); return; }
      // A defence puzzle: the wrong action is answered by the mate it allowed
      if (c.puzzle.goal.startsWith('survive')) {
        c.mistakes++;
        const before = this.game.match.position, words = this.words(before, wrong.reply);
        this.reply(wrong.reply, () => hold(`${name(before.toMove)} answers ${words}${wrong.mateIn === 1 ? ': mate.' : `, and mates in ${wrong.mateIn}.`}`));
        return;
      }
      // Off the line: the player plays on, up to the puzzle's number of moves, and the game
      // keeps defending. The verdict comes when the moves run out.
      c.offLine = { moves: 0, wins: wrong.wins || 0, first: wrong.reply || null };
    }
    const off = c.offLine;
    off.moves++;
    const left = n - this.movesPlayed() - off.moves;
    const before = this.game.match.position;
    // The defence: the reply worked out ahead for the first step off the line, else one found
    // now (a reply that escapes mate in the moves left; when none are left, the most telling)
    let reply = off.moves === 1 && off.first;
    if (!reply) {
      const found = left > 0 ? refutation(before, left, this.game.match.rules) : this.finalReply(before);
      reply = found && actionCode(found);
    }
    if (!reply) { hold('Not this one.'); c.mistakes++; return; }
    const words = this.words(before, reply), them = name(before.toMove);
    const why = this.explain(before, reply, n === 1 ? 'answers' : 'answered');
    this.reply(reply, () => {
      if (this.game.match.over && this.game.winner === before.toMove) { c.mistakes++; hold(`${them} answers ${words}: mate.`); return; }
      if (left > 0) return; // the player plays on
      if (off.wins) hold(`${why}. Your ${n === 1 ? 'move' : 'line'} does win, just not in ${n === 1 ? 'one move' : n + ' moves'}. Well found! The mate in ${n} is somewhere else.`);
      else { c.mistakes++; hold(n === 1 ? `${why}${reply.startsWith('@') ? '' : ', and escapes'}.` : `No mate after ${n} moves: ${why}.`); }
    });
  }

  // A judged puzzle (start's `judge`): the host decides, and the board follows its answer.
  // The board takes no taps until it has answered.
  askJudge(played) {
    const c = this.current, code = actionCode(played);
    c.hintMark = null;
    const hold = text => { c.waiting = true; this.say(text); };
    this.busy = true;
    this.game.redraw();
    c.judge.step(code, this.judgeAt(code)).then(r => {
      if (this.current !== c) return;
      this.busy = false;
      if (r.mistake) c.mistakes++;
      // A slide that promoted the opponent's pawn: the judge chose that piece, so its version stands
      const done = r.played || code;
      if (done !== code) this.rebuild([...c.history, ...c.offPath, done]);
      if (r.result === 'solved') { c.history.push(done); if (r.note) c.note = r.note; this.solved(); return; }
      if (r.result === 'right') { c.history.push(done); this.reply(r.reply, () => c.history.push(r.reply)); return; }
      if (r.result === 'continue') {
        c.offPath.push(done);
        c.offLine = { moves: (c.offLine ? c.offLine.moves : 0) + 1 };
        this.reply(r.reply, () => c.offPath.push(r.reply));
        return;
      }
      // 'retry': the verdict, after the reply that shows it
      c.offPath.push(done);
      if (r.reply) this.reply(r.reply, () => hold(r.message || 'Not this one.'));
      else hold(r.message || 'Not this one.');
    }, error => {
      if (this.current !== c) return;
      this.busy = false;
      this.rebuild([...c.history, ...c.offPath]); // the action is taken back
      this.say(error && error.message ? error.message : 'The puzzle could not be checked. Try again.');
    });
  }

  // Where a judged attempt stands, for the judge: the line, the play off it, and the player's
  // own actions in both (with `code`, the action being judged)
  judgeAt(code = null) {
    const c = this.current;
    const line = [...c.history], off = [...c.offPath];
    const own = list => list.filter((_, i) => i % 2 === 0); // the player acts first, then the reply
    const mine = [...own(line), ...own(off)];
    if (code) mine.push(code);
    return { line, off, mine, level: c.hints + 1 };
  }

  // The defender's reply in words. A move is named ("Black answers gxf5"). A slide is
  // explained by what it did to the attack, so the player sees how the board was used:
  //   its king rode away with its block, or the attacking piece did, or the gap now sits in
  //   the line of attack (nothing attacks through the gap), or a piece arrived to block it.
  explain(before, code, verb = 'answered') {
    const rules = this.game.match.rules, legal = generate(before, rules);
    const a = legal.find(x => actionCode(x) === code), them = name(before.toMove);
    if (!a) return `${them} ${verb} ${code}`;
    const words = displayNotation(before, a, { legal });
    if (a.type !== 'slide') return `${them} ${verb} ${words}`;
    const after = apply(before, a, rules), me = opponent(before.toMove);
    const dr = Math.sign((a.gap >> 2) - (a.origin >> 2)), dc = Math.sign((a.gap & 3) - (a.origin & 3));
    const dir = dr > 0 ? 'down' : dr < 0 ? 'up' : dc > 0 ? 'right' : 'left';
    const count = Math.abs((a.gap >> 2) - (a.origin >> 2)) + Math.abs((a.gap & 3) - (a.origin & 3));
    const did = `${them} slid ${count > 1 ? count + ' blocks' : 'the ' + blockName(a.origin) + ' block'} ${dir} (${words})`;
    // Where every piece went
    const at = pos => { const m = new Map(); pos.squares.forEach((p, s) => { if (p) m.set(p.id, s); }); return m; };
    const was = at(before), now = at(after);
    const moved = [...was].filter(([id, s]) => now.has(id) && now.get(id) !== s).map(([id, s]) => ({ piece: before.squares[s], from: s, to: now.get(id) }));
    const kingMove = moved.find(m => m.piece.t === 'k' && m.piece.c === before.toMove);
    const mine = moved.filter(m => m.piece.c === me);
    const piece = t => PIECE_NAMES[t];
    if (inCheck(before, before.toMove)) {
      const k = kingSquare(before, before.toMove);
      const checkers = attackers(before, k, me);
      if (kingMove) return `${did}, taking its king out of the line, from ${sqName(kingMove.from)} to ${sqName(kingMove.to)}`;
      const carried = mine.find(m => checkers.includes(m.from));
      if (carried) return `${did}, taking your ${piece(carried.piece.t)} with it, from ${sqName(carried.from)} to ${sqName(carried.to)}`;
      for (const s of checkers) {
        const between = squaresBetween(s, k);
        if (between.some(q => isGapSquare(after, q))) return `${did}, moving the gap between your ${piece(before.squares[s].t)} and its king: nothing attacks through the gap`;
        const blocker = between.find(q => after.squares[q] && after.squares[q].c === before.toMove);
        if (blocker !== undefined) return `${did}, bringing its ${piece(after.squares[blocker].t)} between your ${piece(before.squares[s].t)} and its king`;
      }
    }
    if (kingMove) return `${did}, moving its king from ${sqName(kingMove.from)} to ${sqName(kingMove.to)}`;
    if (mine.length) return `${did}, taking your ${piece(mine[0].piece.t)} with it, from ${sqName(mine[0].from)} to ${sqName(mine[0].to)}`;
    return `${did}, moving the gap to ${blockName(a.origin)}`;
  }

  // When the player's moves have run out: the reply that shows the most (a mate, a capture,
  // a check, the escape from check), or simply the first
  finalReply(pos) {
    const legal = generate(pos, this.game.match.rules);
    const rank = a => { const after = apply(pos, a, this.game.match.rules); return (!generate(after, this.game.match.rules).length ? 4 : 0) + (a.type === 'move' && pos.squares[a.to] ? 2 : 0) + (a.type === 'slide' ? 1 : 0); };
    return legal.slice().sort((x, y) => rank(y) - rank(x))[0] || null;
  }

  /** Off the line: how many moves the player has left before the verdict. */
  get movesLeft() { const c = this.current; return this.goalMoves - this.movesPlayed() - (c.offLine ? c.offLine.moves : 0); }

  /** How many of their own actions the puzzle gives the player. */
  get goalMoves() { return Number(this.current.puzzle.goal.split(' ')[1]); }

  // The player's slide promotes an opponent's pawn: the opponent (the game) chooses its piece.
  // options: the versions of the slide; pawns: [{ color }] in the same order as promos;
  // ownPieces: what the player chose for their own pawns, in order. Plays the version the
  // answer tree marked as the opponent's choice, else the first that fits.
  pickPromotion(options, pawns, mover, ownPieces) {
    const node = this.current.node;
    const fits = options.filter(a => { let k = 0; return a.promos.every((t, i) => pawns[i].color !== mover || t === ownPieces[k++]); });
    // (a judged puzzle has no tree here: the judge's answer says which version was played)
    const marked = node && fits.find(a => { const e = node.ok[actionCode(a)] || node.wrong[actionCode(a)]; return e && e.pick; });
    return marked || fits[0];
  }

  // How many of the player's own actions are done on the puzzle's line
  movesPlayed() { return Math.ceil(this.current.history.length / 2); }

  // The game plays the opponent's reply, after a short pause
  reply(code, then) {
    this.busy = true;
    this.game.redraw();
    this.wait(this.delay, () => {
      const game = this.game;
      const action = game.match.legal.find(a => actionCode(a) === code);
      if (!action) { this.busy = false; then(); return; }
      const finish = () => { this.busy = false; then(); game.redraw(); };
      if (action.type === 'move') { game.commit(action); finish(); return; }
      game.animateSlide(action.origin >> 2, action.origin & 3, () => { game.commit(action); finish(); });
    });
  }

  /** Try again: back to the last position on the puzzle's line. */
  retry() {
    const c = this.current;
    if (!c || !(c.waiting || c.offLine) || this.busy) return;
    c.waiting = false;
    c.offLine = null;
    c.offPath = [];
    this.rebuild();
    this.game.bannerNote = null;
    this.game.redraw();
  }

  /** Restart: the puzzle from its first position, at any time, solved or not. */
  restart() {
    const c = this.current;
    if (!c || this.busy) return;
    // A scored, judged attempt keeps the line the judge has accepted: back to that
    if (c.judge && c.judge.scored && !c.solved) { this.retry(); return; }
    Object.assign(c, { node: c.puzzle.tree, history: [], offPath: [], hintMark: null, waiting: false, offLine: null, solved: false, gaveUp: false });
    this.game.dialogManager.closeCard();
    this.rebuild();
    this.game.bannerNote = null;
    this.game.redraw();
  }

  // The position as it was before the last wrong try: the start plus the accepted line (or
  // the start plus `codes`)
  rebuild(codes = null) {
    const c = this.current;
    if (!c) return;
    const match = new Match({ position: c.start });
    for (const code of codes || c.history) playCode(match, code);
    this.busy = false;
    this.game.resumeMatch(match);
  }

  say(text) { this.game.bannerNote = text; this.game.redraw(); }
  wait(ms, fn) { if (!this.delay) fn(); else setTimeout(fn, ms); }

  // An action in words, as the move list writes it
  words(pos, code) {
    const legal = generate(pos, this.game.match.rules);
    const a = legal.find(x => actionCode(x) === code);
    return a ? displayNotation(pos, a, { legal }) : code;
  }

  // ---------- Hints and the solution ----------

  // Hints are never shown unless asked for: the Hint button appears while one is available.
  // The first says what kind of action it is; the second marks the piece or block.
  get hintAvailable() { return this.onLine && this.current.hints < 2; }

  hint() {
    if (!this.hintAvailable) return;
    const c = this.current, game = this.game;
    if (c.judge) {
      this.busy = true;
      game.redraw();
      c.judge.hint(this.judgeAt()).then(h => {
        if (this.current !== c) return;
        this.busy = false;
        c.hints++;
        c.hintMark = h.block ? { block: indexOf(16, blockName, h.block) } : h.square ? { square: indexOf(64, sqName, h.square) } : null;
        this.say(h.text);
      }, error => {
        if (this.current !== c) return;
        this.busy = false;
        this.say(error && error.message ? error.message : 'No hint just now. Try again.');
      });
      return;
    }
    const code = Object.keys(c.node.ok)[0];
    const a = game.match.legal.find(x => actionCode(x) === code);
    c.hints++;
    if (c.hints === 1) {
      const custom = c.puzzle.hints && c.puzzle.hints[0];
      const kind = a.type === 'slide'
        ? (Math.abs((a.gap >> 2) - (a.origin >> 2)) + Math.abs((a.gap & 3) - (a.origin & 3)) > 1 ? 'It\'s a push: a slide that moves a whole line.' : 'It\'s a slide.')
        : a.castle ? 'It\'s a castle.' : 'It\'s a move, not a slide.';
      this.say(custom || kind);
    } else {
      c.hintMark = a.type === 'slide' ? { block: a.origin } : { square: a.from };
      this.say(a.type === 'slide' ? `Look at block ${blockName(a.origin)}.` : `Look at the piece on ${sqName(a.from)}.`);
    }
  }

  get solutionAvailable() { const c = this.current; return !!c && !c.solved && !this.busy && c.mistakes >= 3; }

  // After three misses: play the rest of the line, slowly
  showSolution() {
    if (!this.solutionAvailable) return;
    const c = this.current;
    if (c.waiting || c.offLine) this.retry();
    if (c.judge) { this.showJudgedSolution(); return; }
    c.gaveUp = true;
    const step = () => {
      if (!this.current || c.solved || this.game.toMove !== c.player) return;
      const code = Object.keys(c.node.ok)[0];
      const a = this.game.match.legal.find(x => actionCode(x) === code);
      const go = () => { if (a.type === 'move') this.game.commit(a); else this.game.animateSlide(a.origin >> 2, a.origin & 3, () => this.game.commit(a)); };
      go();
      if (!c.solved) this.wait(this.delay * 2 + 400, step);
    };
    step();
  }

  // A judged puzzle's solution comes from the judge: both sides' actions, played slowly
  showJudgedSolution() {
    const c = this.current, game = this.game;
    this.busy = true;
    game.redraw();
    c.judge.solution(this.judgeAt()).then(codes => {
      if (this.current !== c) return;
      c.gaveUp = true;
      c.showing = true; // the judge isn't asked about these
      const step = i => {
        if (this.current !== c) return;
        const a = i < codes.length && game.match.legal.find(x => actionCode(x) === codes[i]);
        if (!a) { c.showing = false; this.busy = false; this.solved(); return; }
        const next = () => { game.redraw(); this.wait(this.delay * 2 + 400, () => step(i + 1)); };
        if (a.type === 'move') { game.commit(a); next(); } else game.animateSlide(a.origin >> 2, a.origin & 3, () => { game.commit(a); next(); });
      };
      step(0);
    }, error => {
      if (this.current !== c) return;
      this.busy = false;
      this.say(error && error.message ? error.message : 'The solution could not be fetched. Try again.');
    });
  }

  // ---------- Solved ----------

  solved() {
    const c = this.current, game = this.game;
    c.solved = true;
    c.hintMark = null;
    if (!c.gaveUp && !c.judge) { // a judged puzzle's result is kept by its judge
      const progress = this.progress;
      progress.solved[c.puzzle.id] ||= { mistakes: c.mistakes, hints: c.hints };
      if (c.daily) progress.daily[c.daily] ||= { mistakes: c.mistakes, hints: c.hints };
      this.saveProgress(progress);
    }
    game.bannerNote = null;
    game.redraw();
    this.wait(this.delay ? 900 : 0, () => this.showSolvedCard());
  }

  showSolvedCard() {
    const c = this.current, game = this.game, dm = game.dialogManager;
    if (!c) return;
    const title = c.gaveUp ? 'The solution' : c.mistakes ? 'Solved' : 'Solved first try!';
    const buttons = [];
    const next = this.nextPuzzle();
    if (c.daily && !c.gaveUp) buttons.push({ label: game.platform.share ? 'Share result' : 'Copy result', primary: true, onClick: () => this.copyResult() });
    if (next && !c.daily) buttons.push({ label: 'Next puzzle', primary: true, onClick: () => this.start(next) });
    buttons.push({ label: 'Play it again', onClick: () => this.restart() });
    buttons.push({ label: 'All puzzles', onClick: () => this.showHome() });
    buttons.push({ label: 'View board', onClick: () => {} });
    dm.showCard({ kind: 'puzzle-solved', title, message: c.note || c.puzzle.note || '', buttons, light: true, onDismiss: () => {} });
  }

  // The next puzzle in the same collection that isn't solved yet, else the next one at all
  nextPuzzle() {
    const c = this.current, list = this.data ? this.data.puzzles : [];
    const same = list.filter(p => p.collection === c.puzzle.collection);
    const after = same.slice(same.indexOf(c.puzzle) + 1);
    const listed = list.filter(p => this.data.collections.some(x => x.id === p.collection));
    return after.find(p => !this.isSolved(p.id)) || after[0] || listed.find(p => !this.isSolved(p.id) && p !== c.puzzle) || null;
  }

  // A spoiler-free line to share: the puzzle, misses as red squares, the solve as green
  resultText() {
    const c = this.current;
    const marks = '🟥'.repeat(Math.min(c.mistakes, 8)) + '🟩';
    const hints = c.hints ? ` · ${c.hints} ${c.hints === 1 ? 'hint' : 'hints'}` : '';
    const page = this.game.platform.links.page; // the game's public page, if the host has one
    return `Sliding Number Puzzle Chess · Daily puzzle #${c.daily}\n${c.puzzle.title}\n${marks}${hints}` + (page ? `\n${page}#daily` : '');
  }
  // Shared through the host where it can share (the Reddit app), else copied
  async copyResult() {
    const share = this.game.platform.share;
    if (share && await share({ kind: 'daily-puzzle', text: this.resultText(), daily: this.current.daily })) return;
    await this.game.copyText(this.resultText(), 'Result');
  }
}

/** What a puzzle asks, in a few words: "Mate in 2", "Escape the mate". */
export function goalText(puzzle) {
  const [type, n] = puzzle.goal.split(' ');
  return type === 'mate' ? `Mate in ${n}` : 'Escape the mate';
}

const PIECE_NAMES = { k: 'king', q: 'queen', r: 'rook', b: 'bishop', n: 'knight', p: 'pawn' };

// Plays an action given by its code ('e2e4', '@e5e3'), as the record writes it
function playCode(match, code) {
  const a = match.legal.find(x => actionCode(x) === code);
  if (a) match.play(a);
}

// The index of a block (16) or square (64) from its name ('e5'), or undefined
function indexOf(count, nameOf, text) {
  for (let i = 0; i < count; i++) if (nameOf(i) === text) return i;
  return undefined;
}

// The squares strictly between two squares on a line (none for a knight's jump)
function squaresBetween(a, b) {
  const dr = Math.sign((b >> 3) - (a >> 3)), dc = Math.sign((b & 7) - (a & 7));
  const rows = Math.abs((b >> 3) - (a >> 3)), cols = Math.abs((b & 7) - (a & 7));
  if (rows && cols && rows !== cols) return [];
  const out = [];
  for (let s = a + dr * 8 + dc; s !== b; s += dr * 8 + dc) out.push(s);
  return out;
}
