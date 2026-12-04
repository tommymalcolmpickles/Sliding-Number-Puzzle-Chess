// The daily puzzle and the daily challenge, played on the browser game's board but judged
// and scored by the server (src/server/daily):
//
//  - The puzzle's answers never reach the page: js/Puzzles.js asks a judge (start's `judge`)
//    about each action, and the judge asks the server. While the attempt counts (today's,
//    first try) that's /step, which keeps the attempt; afterwards, practice, /check.
//  - The challenge is a game against the computer at an exact level (shared/daily.ts
//    CHALLENGE_LEVEL) from the day's position. It runs as the host's game
//    (game.startHosted): saved to the server after every action, and sent to be checked and
//    scored when it ends. The server replays the computer's every reply.
import { errorText, type Api } from '../api';
import type { ChallengeFinishResponse, DailyNotStarted, DailyResponse, PuzzleAttemptView, StepResponse } from '../../shared/daily';
import { CHALLENGE_LEVEL } from '../../shared/daily';
import { Match as MatchJs } from '../../../../js/rules/match.js';
import { fromFEN } from '../../../../js/rules/fen.js';
import { encodeGame, decodeGame } from '../../../../js/rules/record.js';

// The rules are plain JavaScript, whose options TypeScript can't see
const Match = MatchJs as unknown as new (options: { position: unknown }) => unknown;

/** What this file needs of the browser game (js/Game.js) */
export interface DailyGame {
  puzzles: { start(puzzle: object, options: object): void; current: object | null };
  startHosted(options: { match: unknown; side: 'w' | 'b'; level: object; onAction?: (match: unknown) => void }): void;
  on(event: string, fn: (data: unknown) => void): () => void;
  hosted: object | null;
  match: unknown;
  dialogManager: { toast(text: string, ms?: number): void };
  showNewGameCard(): void;
}

export interface DailyDeps {
  api: Api;
  game: DailyGame;
  signedIn: boolean;
  /** Back to the hub's daily screen (when there is nothing to play) */
  showDaily(): void;
  login(): void;
}

export interface Daily {
  puzzle(day?: string): Promise<void>;
  challenge(day?: string): Promise<void>;
  /** The day being played (for sharing a result), or null */
  readonly day: string | null;
  /** The end card's extras for a finished challenge: the server's verdict */
  endCardExtras(): HTMLElement[];
}

const describe = (r: ChallengeFinishResponse): string => {
  const what = r.result === 'win' ? 'You won' : r.result === 'draw' ? 'A draw' : 'You lost';
  const turns = `${r.turns} ${r.turns === 1 ? 'turn' : 'turns'}`;
  return `${what} in ${turns}.` + (r.scored ? (r.rank ? ` You're #${r.rank} today.` : ' Scored.') : ' Practice: not scored.');
};

export function createDaily(d: DailyDeps): Daily {
  const { api, game } = d;
  let day: string | null = null;
  let challengeStatus: HTMLElement | null = null;
  let challengeRun = 0; // the challenge being played (a new one makes the old one's answers stale)

  async function today(): Promise<DailyResponse | null> {
    let daily: DailyResponse | DailyNotStarted;
    try { daily = await api.daily(); } catch (error) { game.dialogManager.toast(errorText(error), 3500); d.showDaily(); return null; }
    if (!daily.started) {
      game.dialogManager.toast(daily.startsOn ? `The daily puzzles start on ${daily.startsOn}.` : 'The daily puzzles haven\'t started yet.', 3500);
      d.showDaily();
      return null;
    }
    return daily;
  }

  // ---------- The puzzle ----------

  async function puzzle(): Promise<void> {
    const daily = await today();
    if (!daily) return;
    const view = daily.puzzle;
    day = daily.day;
    let attempt: PuzzleAttemptView | undefined;
    let scored = false;
    if (d.signedIn) {
      try { ({ attempt, scored } = await api.dailyPuzzleStart(daily.day)); } catch (error) { game.dialogManager.toast(errorText(error), 3500); }
    }
    const judge = {
      scored,
      async step(code: string, at: { line: string[]; off: string[]; mine: string[] }): Promise<StepResponse> {
        if (!judge.scored) return api.dailyPuzzleCheck(daily.day, at.mine);
        const r = await api.dailyPuzzleStep(daily.day, at.line.length + at.off.length, code);
        if (r.attempt && (r.attempt.state === 'solved' || r.attempt.state === 'gave-up')) {
          judge.scored = false;
          if (r.attempt.rank) setTimeout(() => game.dialogManager.toast(`You're #${r.attempt!.rank} today.`, 3500), 1600);
        }
        return r;
      },
      hint: (at: { mine: string[]; level: number }) => (judge.scored
        ? api.dailyPuzzleHint(daily.day)
        : api.dailyPuzzleHint(daily.day, { actions: at.mine, level: at.level === 2 ? 2 : 1 })),
      async solution(at: { mine: string[]; line: string[] }): Promise<string[]> {
        const r = judge.scored ? await api.dailyPuzzleSolution(daily.day) : await api.dailyPuzzleSolution(daily.day, at.line.filter((_, i) => i % 2 === 0));
        judge.scored = false;
        return r.actions;
      },
    };
    const resume = scored && attempt && attempt.state === 'playing'
      ? { line: attempt.line, off: attempt.off, mistakes: attempt.mistakes, hints: attempt.hints }
      : null;
    game.puzzles.start(
      { id: `daily-${view.number}`, title: view.title, fen: view.fen, goal: view.goal, collection: 'daily', note: '' },
      { daily: view.number, judge, resume },
    );
    if (!d.signedIn) game.dialogManager.toast('Practice: log in to Reddit to be scored.', 3500);
    else if (!scored) game.dialogManager.toast(attempt && attempt.state !== 'new' ? 'You\'ve played today\'s puzzle: this is practice.' : 'Practice: not scored.', 3500);
  }

  // ---------- The challenge ----------

  async function challenge(): Promise<void> {
    const daily = await today();
    if (!daily) return;
    let start;
    try { start = await api.dailyChallengeStart(daily.day); } catch (error) { game.dialogManager.toast(errorText(error), 3500); d.showDaily(); return; }
    day = daily.day;
    const run = ++challengeRun;
    const scored = start.scored && d.signedIn;
    let match: unknown = new Match({ position: fromFEN(start.fen) });
    if (scored && start.attempt?.saved) {
      const { match: saved } = decodeGame(start.attempt.saved);
      if (saved) match = saved;
    }
    challengeStatus = document.createElement('p');
    challengeStatus.className = 'daily-verdict';
    // Saves go one at a time, in order (the server checks each continues the last)
    let saving: Promise<unknown> = Promise.resolve();
    const save = (code: string) => {
      saving = saving.then(() => api.dailyChallengeSave(daily.day, code)).catch(() => { /* the next save, or the finish, carries it */ });
    };
    game.startHosted({
      match,
      side: start.side === 'w' ? 'b' : 'w',
      level: start.level || CHALLENGE_LEVEL,
      onAction: m => { if (scored && run === challengeRun && !(m as { over: boolean }).over) save(encodeGame(m)); },
    });
    if (!d.signedIn) game.dialogManager.toast('Practice: log in to Reddit to be scored.', 3500);
    else if (!scored) game.dialogManager.toast('You\'ve played today\'s challenge: this is practice.', 3500);
    else if (start.attempt?.saved) game.dialogManager.toast('Your game is back where you left it.', 2500);

    const stop = game.on('game-end', () => {
      stop();
      if (run !== challengeRun || !game.hosted) return;
      const status = challengeStatus!;
      if (!scored) { status.textContent = 'Practice: not scored.'; return; }
      status.textContent = 'Checking your game…';
      const code = encodeGame(game.match);
      void saving.then(() => api.dailyChallengeFinish(daily.day, code)).then(
        r => { status.textContent = describe(r); },
        error => { status.textContent = errorText(error); },
      );
    });
  }

  return {
    puzzle: () => puzzle(),
    challenge: () => challenge(),
    get day() { return day; },
    endCardExtras: () => (game.hosted && challengeStatus ? [challengeStatus] : []),
  };
}
