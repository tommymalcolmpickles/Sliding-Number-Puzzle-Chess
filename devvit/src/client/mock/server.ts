// The whole API in memory, behind the same Api interface, for developing the screens without
// Reddit: a few fake players, games, challenges, a lobby, leaderboards, achievements, a daily.
// Its answers have the server areas' shapes (src/shared/*.ts). `variants` changes the world:
//   new      a first visit: no games, provisional ratings, nothing earned
//   busy     long lists everywhere
//   offer    the computer is offered 3 s into a search
//   match    a search finds someone after 4 s
//   error    every request fails
//   nolobby  the open challenge board is empty
//   solved   today's puzzle is solved
//   notstarted  the dailies haven't begun
import { ApiError, normalizeMe, type Api } from '../api';
import { userChannel, LOBBY_CHANNEL, type GameSnapshot, type Mode, type PlayerRef, type Side, type TimeControl } from '../../shared/game';
import type { ChallengeView, ColorChoice, QueueReply, SeekView } from '../../shared/match';
import type { AchievementDef, GameListItem, LeaderboardRow, MeResponse, PoolStats, Ratings, Stats } from '../../shared/social';
import type { DailyBoardRow, DailyMeState, DailyResponse } from '../../shared/daily';
import { CHALLENGE_LEVEL } from '../../shared/daily';

export type Publish = (channel: string, message: unknown) => void;

export const ME: PlayerRef = { id: 't2_me', name: 'sliding_sam', rating: 1342, provisional: false };
const P = (id: string, name: string, rating: number, provisional = false): PlayerRef => ({ id, name, rating, provisional });
export const PLAYERS: PlayerRef[] = [
  P('t2_alice', 'alice_moves', 1418), P('t2_bob', 'bob_k', 1288, true), P('t2_cat', 'chesscat', 1611),
  P('t2_rook', 'quietrook', 1195), P('t2_gap', 'gapmaster', 1803), P('t2_pete', 'puzzled_pete', 1052, true),
  P('t2_owl', 'knightowl', 1356), P('t2_ivy', 'ivy_endgames', 1497), P('t2_max', 'maxslide', 1730), P('t2_nia', 'nia_plays', 1264),
];
const by = (name: string) => PLAYERS.find(p => p.name === name)!;

export const DAILY_PUZZLE_FEN = 'r1b2rk1/pp3ppp/2n5/3q4/3P**2/2N1**2/PP3PPP/R2QKB1R w - - - - 0 12';
export const DAILY_CHALLENGE_FEN = '4k3/8/2**4/2**4/8/8/4K3/3QR3 w - - - - 0 1';
export const SHARE_FEN = '3R2k1/5ppp/8/8/**6/**6/5PPP/6K1 b - - - - 0 31';

const ACHIEVEMENTS: AchievementDef[] = [
  { id: 'first-win', name: 'First win', description: 'Win a game against a person.' },
  { id: 'first-slide-mate', name: 'Slide to mate', description: 'Give checkmate with a slide.' },
  { id: 'ten-games', name: 'Regular', description: 'Finish 10 online games.' },
  { id: 'fifty-games', name: 'Club player', description: 'Finish 50 online games.' },
  { id: 'corr-win', name: 'Patient', description: 'Win a correspondence game.' },
  { id: 'comeback', name: 'Comeback', description: 'Win after being a queen down.' },
  { id: 'streak-3', name: 'Three in a row', description: 'Solve the daily puzzle three days running.' },
  { id: 'streak-7', name: 'A week of puzzles', description: 'Solve the daily puzzle seven days running.' },
  { id: 'streak-30', name: 'A month of puzzles', description: 'Solve the daily puzzle thirty days running.' },
  { id: 'challenge-top10', name: 'Top ten', description: 'Finish in the top ten of a daily challenge.' },
  { id: 'friend', name: 'Good company', description: 'Play a game against someone you challenged.' },
  { id: 'rated-1500', name: '1500', description: 'Reach a live rating of 1500.' },
  { id: 'rated-1800', name: '1800', description: 'Reach a live rating of 1800.' },
  { id: 'puzzles-all', name: 'Collector', description: 'Solve every puzzle in a collection.' },
  { id: 'secret-gapmate', name: 'Into the gap', description: 'Checkmate a king standing next to the gap.', secret: true },
  { id: 'secret-ko', name: 'Secret', description: 'Keep playing to find this one.', secret: true },
  { id: 'secret-underpromo', name: 'Secret', description: 'Keep playing to find this one.', secret: true },
];

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const pool = (games: number, wins: number, losses: number, draws: number, peak: number): PoolStats =>
  ({ games, wins, losses, draws, streak: 2, bestStreak: 6, white: { games: Math.ceil(games / 2), wins: Math.ceil(wins / 2) }, black: { games: Math.floor(games / 2), wins: Math.floor(wins / 2) }, peak });
const statsOf = (live: PoolStats, corr: PoolStats): Stats => ({
  live, corr, controls: { '5+5': live.games },
  all: { games: live.games + corr.games, wins: live.wins + corr.wins, losses: live.losses + corr.losses, draws: live.draws + corr.draws, streak: 2, bestStreak: live.games ? 6 : 0 },
});

export interface MockOptions {
  variants?: string[];
  delay?: number;
  publish: Publish;
  now?: () => number;
}

interface MockChallenge extends Omit<ChallengeView, 'incoming'> { open: boolean }

export class MockServer implements Api {
  private v: Set<string>;
  private delay: number;
  private publish: Publish;
  private now: () => number;
  gameList: GameSnapshot[] = [];
  challengeList: MockChallenge[] = [];
  seekList: (Omit<SeekView, 'mine'>)[] = [];
  private queue: { tc: TimeControl; rated: boolean; joinedAt: number } | null = null;
  private seq = 1;
  private day: string;
  private mine: Record<string, number> = {};
  private ratings: Ratings;

  constructor(o: MockOptions) {
    this.v = new Set(o.variants || []);
    this.delay = o.delay ?? 250;
    this.publish = o.publish;
    this.now = o.now || (() => Date.now());
    const now = this.now();
    const fresh = this.v.has('new');
    this.day = new Date(now).toISOString().slice(0, 10);
    this.ratings = fresh
      ? { live: { rating: 1200, provisional: true, games: 0 }, corr: { rating: 1200, provisional: true, games: 0 } }
      : { live: { rating: 1342, provisional: false, games: 48 }, corr: { rating: 1265, provisional: true, games: 6 } };
    if (!fresh) {
      for (const id of ['first-win', 'first-slide-mate', 'ten-games', 'corr-win', 'streak-3', 'friend', 'secret-gapmate']) this.mine[id] = now - (this.seq++) * 86_400_000 * 3;
      this.gameList = [
        this.makeGame(by('alice_moves'), 'w', 'live', '5+5', { myTurn: true, left: 161_000, ply: 23 }),
        this.makeGame(by('chesscat'), 'b', 'corr', 'd3', { myTurn: true, left: 86_400_000 + 4 * 3_600_000, ply: 30 }),
        this.makeGame(by('bob_k'), 'w', 'corr', 'd1', { myTurn: false, left: 15 * 3_600_000, ply: 12 }),
      ];
      this.challengeList = [
        this.makeChallenge(by('knightowl'), ME, 'live', '10+5', true, 'random', now - 6 * 60_000),
        this.makeChallenge(ME, by('quietrook'), 'corr', 'd3', false, 'w', now - 3 * 3_600_000),
      ];
    }
    if (this.v.has('busy')) {
      const more = ['ivy_endgames', 'maxslide', 'nia_plays', 'gapmaster', 'puzzled_pete'];
      more.forEach((n, i) => this.gameList.push(this.makeGame(by(n), i % 2 ? 'b' : 'w', i % 2 ? 'corr' : 'live', i % 2 ? 'd7' : '15+10', { myTurn: i < 3, left: (i + 1) * 400_000, ply: 10 + i })));
      this.challengeList.push(this.makeChallenge(by('maxslide'), ME, 'corr', 'd7', true, 'b', now - 60_000), this.makeChallenge(by('nia_plays'), ME, 'live', '3+2', false, 'w', now - 120_000));
    }
    if (!this.v.has('nolobby')) {
      const s = (p: PlayerRef, mode: Mode, tc: TimeControl, rated: boolean, mins: number, away = false) => ({
        id: 's' + this.seq++, maker: { id: p.id, name: p.name, rating: p.rating, provisional: p.provisional }, mode, tc, rated,
        allowCorr: mode === 'live', createdAt: now - mins * 60_000, expiresAt: now + 3_600_000, away,
      });
      this.seekList = [s(by('ivy_endgames'), 'live', '5+5', true, 2), s(by('puzzled_pete'), 'live', '10+5', false, 9, true), s(by('maxslide'), 'corr', 'd3', true, 64), s(by('nia_plays'), 'corr', 'd1', false, 180)];
      if (this.v.has('busy')) for (let i = 0; i < 6; i++) this.seekList.push(s(PLAYERS[i], i % 2 ? 'corr' : 'live', i % 2 ? 'd7' : '3+2', !!(i % 3), 200 + i * 30));
    }
  }

  // ----- Helpers -----
  private async wait<T>(value: () => T): Promise<T> {
    await sleep(this.delay);
    if (this.v.has('error')) throw new ApiError(503, 'busy', 'That was busy. Try again.');
    return value();
  }
  private fail(status: number, code: string, message: string): never { throw new ApiError(status, code, message); }

  private makeGame(opp: PlayerRef, side: Side, mode: Mode, tc: TimeControl, o: { myTurn: boolean; left: number; ply: number }): GameSnapshot {
    const now = this.now();
    const self = { ...ME, rating: this.ratings[mode].rating, provisional: this.ratings[mode].provisional };
    const toMove: Side = o.myTurn ? side : side === 'w' ? 'b' : 'w';
    const other: Side = toMove === 'w' ? 'b' : 'w';
    return {
      id: 'g' + (this.seq++).toString().padStart(4, '0'), v: o.ply + 1, code: 'mock', mode, tc, rated: true,
      white: side === 'w' ? self : opp, black: side === 'w' ? opp : self,
      status: 'active', toMove, ply: o.ply, clock: { [toMove]: o.left, [other]: mode === 'live' ? 200_000 : 0 } as { w: number; b: number },
      clockAt: now, running: toMove, drawOffer: null, createdAt: now - 3_600_000, now,
    };
  }
  private makeChallenge(from: PlayerRef, to: PlayerRef, mode: Mode, tc: TimeControl, rated: boolean, color: ColorChoice, createdAt: number): MockChallenge {
    return { id: 'c' + this.seq++, from: { id: from.id, name: from.name }, to: { id: to.id, name: to.name }, mode, tc, rated, color, createdAt, expiresAt: createdAt + 7 * 86_400_000, open: true };
  }
  private ranked(): PlayerRef[] { return [...PLAYERS].sort((a, b) => b.rating - a.rating); }
  private newGame(opp: PlayerRef, mode: Mode, tc: TimeControl, rated: boolean): string {
    const g = this.makeGame(opp, 'w', mode, tc, { myTurn: true, left: mode === 'live' ? Number(tc.split('+')[0]) * 60_000 : Number(tc.slice(1)) * 86_400_000, ply: 0 });
    g.rated = rated;
    this.gameList.unshift(g);
    setTimeout(() => this.publish(userChannel(ME.id), { t: 'matched', gameId: g.id }), 30);
    return g.id;
  }

  /** Dev helper: someone challenges the player now (sent on the user channel) */
  incomingChallenge(): void {
    const c = this.makeChallenge(by('ivy_endgames'), ME, 'live', '5+5', true, 'random', this.now());
    this.challengeList.unshift(c);
    this.publish(userChannel(ME.id), { t: 'challenge', challengeId: c.id, from: c.from.name });
  }

  private dailyMe(): DailyMeState {
    if (this.v.has('notstarted')) return { started: false, startsOn: new Date(this.now() + 2 * 86_400_000).toISOString().slice(0, 10) };
    const solved = this.v.has('solved');
    const fresh = this.v.has('new');
    return {
      started: true, day: this.day, number: 12,
      puzzle: { done: solved, state: solved ? 'solved' : 'new', rank: solved ? 23 : undefined },
      challenge: { done: false, state: 'new' },
      streaks: fresh ? { puzzle: { current: 0, best: 0 }, challenge: { current: 0, best: 0 } } : { puzzle: { current: solved ? 5 : 4, best: 9 }, challenge: { current: 2, best: 2 } },
    };
  }

  // ----- The API -----
  me() {
    return this.wait(() => normalizeMe({
      user: { id: ME.id, name: ME.name, firstSeen: this.now() - 86 * 86_400_000, lastSeen: this.now() },
      ratings: this.ratings,
      settings: {},
      activeGames: this.gameList.filter(g => g.status !== 'over'),
      challenges: {
        incoming: this.challengeList.filter(c => c.open && c.to.id === ME.id).map(c => ({ ...c, incoming: true })),
        outgoing: this.challengeList.filter(c => c.open && c.from.id === ME.id).map(c => ({ ...c, incoming: false })),
      },
      queue: { queue: this.queue, seeks: [] },
      daily: this.dailyMe(),
      config: { offerComputerAfterSeconds: this.v.has('offer') ? 3 : 20, challengeMessages: true },
    } as MeResponse));
  }
  saveSettings() { return this.wait(() => undefined); }
  saveProgress() { return this.wait(() => undefined); }
  forgetMe() { return this.wait(() => undefined); }

  private queueState(): QueueReply {
    if (!this.queue) return { state: 'idle', waited: 0, window: null, waiting: 0 };
    const waited = Math.floor((this.now() - this.queue.joinedAt) / 1000);
    const offerAt = this.v.has('offer') ? 3 : 20;
    if (this.v.has('match') && waited >= 4) {
      const q = this.queue; this.queue = null;
      return { state: 'matched', gameId: this.newGame(by('ivy_endgames'), 'live', q.tc, q.rated), waited, window: null, waiting: 0 };
    }
    const window = waited >= 60 ? null : 100 + Math.floor(waited / 5) * 50;
    return { state: 'queued', tc: this.queue.tc, rated: this.queue.rated, waited, window, waiting: 1, offerComputer: waited >= offerAt };
  }
  mmJoin(tc: TimeControl, rated: boolean) {
    return this.wait(() => { this.queue = { tc, rated, joinedAt: this.now() }; return this.queueState(); });
  }
  mmPoll() { return this.wait(() => this.queueState()); }
  mmLeave() { return this.wait(() => { this.queue = null; }); }

  lobby() { return this.wait(() => ({ seeks: this.seekList.map(s => ({ ...s, mine: s.maker.id === ME.id })) })); }
  seek(input: { mode: Mode; tc: TimeControl; rated: boolean; allowCorr: boolean }) {
    return this.wait(() => {
      if (this.seekList.some(s => s.maker.id === ME.id)) this.fail(409, 'one-seek', 'You already have a challenge on the board. Cancel it to post another.');
      const r = this.ratings[input.mode];
      const seek = { id: 's' + this.seq++, maker: { id: ME.id, name: ME.name, rating: r.rating, provisional: r.provisional }, ...input, createdAt: this.now(), expiresAt: this.now() + 600_000, away: false };
      this.seekList.unshift(seek);
      this.publish(LOBBY_CHANNEL, { t: 'lobby', change: 'add', id: seek.id });
      return { seek: { ...seek, mine: true } };
    });
  }
  acceptSeek(seekId: string) {
    return this.wait(() => {
      const s = this.seekList.find(x => x.id === seekId);
      if (!s) this.fail(404, 'gone', 'Someone else took that one.');
      this.seekList = this.seekList.filter(x => x.id !== seekId);
      this.publish(LOBBY_CHANNEL, { t: 'lobby', change: 'remove', id: seekId });
      const mode: Mode = s.away ? 'corr' : s.mode;
      const tc: TimeControl = s.away ? 'd3' : s.tc;
      return { gameId: this.newGame({ ...s.maker }, mode, tc, s.rated), mode, tc };
    });
  }
  cancelSeek(seekId: string) {
    return this.wait(() => { this.seekList = this.seekList.filter(x => x.id !== seekId); this.publish(LOBBY_CHANNEL, { t: 'lobby', change: 'remove', id: seekId }); });
  }

  challenge(input: { username: string; mode: Mode; tc: TimeControl; rated: boolean; color: ColorChoice }) {
    return this.wait(() => {
      const known = PLAYERS.find(p => p.name.toLowerCase() === input.username.toLowerCase());
      if (!known && input.username.toLowerCase() === 'nobody') this.fail(404, 'no-user', `There's no Reddit user called u/${input.username}.`);
      const to = known || P('t2_' + input.username.toLowerCase(), input.username, 1200, true);
      if (this.challengeList.some(c => c.open && c.to.id === to.id && c.from.id === ME.id)) this.fail(409, 'already', `You already have a challenge waiting for u/${to.name}.`);
      const c = this.makeChallenge(ME, to, input.mode, input.tc, input.rated, input.color, this.now());
      this.challengeList.push(c);
      return { challenge: { ...c, incoming: false }, share: { text: `u/${ME.name} challenges you to a game of Sliding Number Puzzle Chess`, data: JSON.stringify({ challenge: c.id }) }, messaged: true };
    });
  }
  acceptChallenge(id: string) {
    return this.wait(() => {
      const c = this.challengeList.find(x => x.id === id);
      if (!c || !c.open) this.fail(404, 'gone', 'That challenge is no longer open.');
      c.open = false;
      return { gameId: this.newGame(PLAYERS.find(p => p.id === c.from.id) || by('alice_moves'), c.mode, c.tc, c.rated) };
    });
  }
  declineChallenge(id: string) { return this.wait(() => { const c = this.challengeList.find(x => x.id === id); if (c) c.open = false; }); }
  cancelChallenge(id: string) { return this.wait(() => { const c = this.challengeList.find(x => x.id === id); if (c) c.open = false; }); }

  private find(id: string): GameSnapshot { const g = this.gameList.find(x => x.id === id); if (!g) this.fail(404, 'no-game', 'That game was not found.'); return g; }
  game(id: string) { return this.wait(() => ({ game: this.find(id) })); }
  sync(id: string) { return this.game(id); }
  action(id: string) { return this.game(id); }
  promo(id: string) { return this.game(id); }
  resign(id: string) { return this.wait(() => { const g = this.find(id); Object.assign(g, { status: 'over', result: ME.id === g.white.id ? '0-1' : '1-0', termination: 'resign' }); return { game: g }; }); }
  abort(id: string) { return this.wait(() => { const g = this.find(id); Object.assign(g, { status: 'over', result: '*', termination: 'aborted' }); return { game: g }; }); }
  draw(id: string) { return this.game(id); }
  rematch(id: string, action: 'offer' | 'accept' | 'decline') {
    return this.wait(() => {
      const g = this.find(id);
      if (action === 'accept') { const opp = g.white.id === ME.id ? g.black : g.white; return { gameId: this.newGame(opp, g.mode, g.tc, g.rated) }; }
      return { game: g };
    });
  }

  leaderboard(board: 'live' | 'corr') {
    return this.wait(() => {
      const top: LeaderboardRow[] = this.ranked().slice(0, board === 'corr' ? 8 : 10).map((p, i) => ({ rank: i + 1, name: p.name, rating: board === 'corr' ? p.rating - 60 : p.rating + 90 - i * 5, games: 20 + i * 3 }));
      if (this.v.has('busy')) for (let i = top.length; i < 25; i++) top.push({ rank: i + 1, name: `player_${i + 1}`, rating: 1500 - i * 9, games: 12 + i });
      const r = this.ratings[board];
      if (r.provisional) return { board, top, me: null, why: `Your ${board === 'live' ? 'live' : 'correspondence'} rating joins the board after 10 rated games (you have ${r.games}).` };
      const me: LeaderboardRow = { rank: 57, name: ME.name, rating: r.rating, games: r.games };
      return { board, top, me, around: [{ rank: 56, name: 'nia_plays', rating: r.rating + 4, games: 30 }, me, { rank: 58, name: 'bob_k', rating: r.rating - 3, games: 14 }] };
    });
  }
  dailyBoard(board: 'daily-puzzle' | 'daily-challenge', opts: { day?: string } = {}) {
    return this.wait(() => {
      const empty = this.v.has('new') && opts.day === this.day;
      const rows: DailyBoardRow[] = empty ? [] : this.ranked().map((p, i) => board === 'daily-puzzle'
        ? { rank: i + 1, name: p.name, solved: true, mistakes: i > 4 ? 1 : 0, hints: i > 6 ? 1 : 0, seconds: 38 + i * 17 }
        : { rank: i + 1, name: p.name, result: i < 8 ? 'win' as const : 'draw' as const, turns: 9 + i * 2 });
      const me: DailyBoardRow | null = this.v.has('solved') && board === 'daily-puzzle' ? { rank: 23, name: ME.name, solved: true, mistakes: 1, hints: 0, seconds: 151 } : null;
      return { board, day: opts.day || this.day, players: empty ? 0 : 214, top: rows, me, around: me ? [{ ...rows[5], rank: 22 }, me] : undefined };
    });
  }
  profile(username: string) {
    return this.wait(() => {
      const p = username.toLowerCase() === ME.name ? ME : PLAYERS.find(x => x.name.toLowerCase() === username.toLowerCase());
      if (!p) this.fail(404, 'no-user', `Nobody called u/${username} has played here yet.`);
      const own = p.id === ME.id;
      const fresh = this.v.has('new') && own;
      const ratings: Ratings = own ? this.ratings : { live: { rating: p.rating, provisional: p.provisional, games: 31 }, corr: { rating: p.rating - 40, provisional: true, games: 4 } };
      const ends = [['1-0', 'checkmate'], ['0-1', 'resign'], ['1/2-1/2', 'agreed'], ['1-0', 'timeout'], ['0-1', 'checkmate'], ['1/2-1/2', 'repetition'], ['1-0', 'resign']] as const;
      const deltas = [12, -9, 1, 8, -14, 3, 10];
      const recent: GameListItem[] = fresh ? [] : PLAYERS.filter(o => o.id !== p.id).slice(0, 7).map((o, i) => {
        const side: Side = i % 2 ? 'b' : 'w';
        const self = { name: p.name, rating: ratings.live.rating, provisional: ratings.live.provisional };
        const opp = { name: o.name, rating: o.rating, provisional: o.provisional };
        const won = ends[i][0] === '1/2-1/2' ? 0 : (ends[i][0] === '1-0') === (side === 'w') ? 1 : -1;
        const mine = won === 0 ? (i % 2 ? -1 : 1) : won * Math.abs(deltas[i]);
        const d = side === 'w' ? mine : -mine;
        return {
          id: 'h' + i, mode: i % 3 === 2 ? 'corr' : 'live', tc: i % 3 === 2 ? 'd3' : '5+5', rated: i !== 4,
          white: side === 'w' ? self : opp, black: side === 'w' ? opp : self,
          result: ends[i][0], termination: ends[i][1], plies: 40 + i * 7, code: 'mock',
          endedAt: this.now() - (i + 1) * 9 * 3_600_000, ratingChange: { w: d, b: -d },
        };
      });
      const zero = pool(0, 0, 0, 0, 1200);
      const earned: [string, number][] = own ? Object.entries(this.v.has('new') ? {} : this.mine) : [['first-win', this.now() - 9e8], ['ten-games', this.now() - 5e8]];
      return {
        profile: { name: p.name, firstSeen: this.now() - 86 * 86_400_000 },
        ratings,
        stats: fresh ? statsOf(zero, zero) : statsOf(pool(48, 25, 19, 4, 1388), pool(6, 3, 2, 1, 1265)),
        achievements: earned.map(([id, at]) => ({ id, at })).sort((a, b) => b.at - a.at),
        recentGames: recent,
      };
    });
  }
  games() { return this.wait(() => ({ games: [] as GameListItem[] })); }
  achievements() { return this.wait(() => ({ all: ACHIEVEMENTS, mine: this.v.has('new') ? {} : { ...this.mine } })); }

  daily() {
    return this.wait(() => {
      const m = this.dailyMe();
      if (!m.started) return m;
      const solved = m.puzzle.done;
      const d: DailyResponse = {
        started: true, day: this.day, number: 12, nextIn: 5 * 3_600_000 + 12 * 60_000,
        puzzle: {
          number: 12, title: 'The queen on the run', fen: DAILY_PUZZLE_FEN, goal: 'win 2', goalText: 'White to move: win the queen in 2',
          attempt: solved ? { state: 'solved', line: [], off: [], step: 3, mistakes: 1, hints: 0, ms: 151_000, rank: 23 } : undefined,
        },
        challenge: { number: 12, fen: DAILY_CHALLENGE_FEN, side: 'w', level: CHALLENGE_LEVEL },
        streaks: m.streaks,
      };
      return d;
    });
  }
  dailyPuzzleStart() { return this.wait(() => ({ attempt: { state: 'new' as const, line: [] as string[], off: [] as string[], step: 0, mistakes: 0, hints: 0 }, scored: true })); }
  dailyPuzzleStep(_day: string, _step: number, action: string) { return this.wait(() => ({ result: 'right' as const, played: action, mistake: false })); }
  dailyPuzzleCheck() { return this.wait(() => ({ result: 'right' as const, played: '', mistake: false })); }
  dailyPuzzleHint() { return this.wait(() => ({ text: 'Look at the gap.', hints: 1 })); }
  dailyPuzzleSolution() { return this.wait(() => ({ actions: [] as string[] })); }
  dailyChallengeStart() { return this.wait(() => ({ number: 12, fen: DAILY_CHALLENGE_FEN, side: 'w' as const, level: CHALLENGE_LEVEL, scored: true })); }
  dailyChallengeSave() { return this.wait(() => ({ ok: true as const })); }
  dailyChallengeFinish() { return this.wait(() => ({ result: 'win' as const, turns: 14, scored: true, checked: 14, replies: 14 })); }
  post() { return this.wait(() => ({ post: null })); }
  sharePost(gameId: string) { return this.wait(() => ({ postId: 't3_shared', url: `https://www.reddit.com/r/dev/comments/shared/${gameId}`, title: 'A game of Sliding Number Puzzle Chess' })); }
  shareComment() { return this.wait(() => ({ commentId: 't1_c', url: 'https://www.reddit.com/r/dev/comments/x/c', text: 'Won by checkmate.' })); }
}
