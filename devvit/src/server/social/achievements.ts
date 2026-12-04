// Achievements: a declarative list, the rules that award them when a game ends, and award()
// for the other areas (daily streaks, puzzles).
//
// Move-based achievements are worked out from the game code: the game is replayed with
// decodeGame (js/rules/record.js) and summed up once in GameFacts, and every rule is a pure
// function of those facts and the player's stats, so each can be tested on a real game.
import type { Ctx, Deps } from '../core/deps.js';
import { LIVE_CONTROLS, userChannel, type GameSummary, type Side, type UserMessage } from '../../shared/game.js';
import type { AchievementDef, AchievementsResponse, AchievementsSummary, Stats } from '../../shared/social.js';
import { decodeGame } from '../../../../js/rules/record.js';
import { apply } from '../../../../js/rules/core.js';
import { K } from './keys.js';

/** Awarded by other areas through award(), not by a finished online game */
const EXTERNAL = 'external';

export const ACHIEVEMENTS: (AchievementDef & { by?: typeof EXTERNAL })[] = [
  { id: 'first-game', name: 'First game', description: 'Finish your first online game.' },
  { id: 'first-win', name: 'First win', description: 'Win an online game.' },
  { id: 'both-sides', name: 'Both sides', description: 'Win a game as White and a game as Black.' },
  { id: 'slide-mate', name: 'Sliding mate', description: 'Win with a slide that gives checkmate.' },
  { id: 'pure-chess', name: 'Pure chess', description: 'Win a game of 10 or more moves without sliding once.' },
  { id: 'promo-slide', name: 'Lift-off', description: 'Win a game in which you promoted a pawn with a slide.' },
  { id: 'quick-mate', name: 'Quick mate', description: 'Checkmate your opponent in under 15 moves.' },
  { id: 'giant-killer', name: 'Giant killer', description: 'Win a rated game against a player rated 200 or more above you.' },
  { id: 'streak-3', name: 'Hat trick', description: 'Win 3 games in a row.' },
  { id: 'streak-5', name: 'On a roll', description: 'Win 5 games in a row.' },
  { id: 'streak-10', name: 'Unstoppable', description: 'Win 10 games in a row.' },
  { id: 'games-10', name: 'Regular', description: 'Finish 10 online games.' },
  { id: 'games-50', name: 'Seasoned', description: 'Finish 50 online games.' },
  { id: 'games-100', name: 'Centurion', description: 'Finish 100 online games.' },
  { id: 'games-500', name: 'Lifer', description: 'Finish 500 online games.' },
  { id: 'rating-1300', name: 'Rising', description: 'Reach a rating of 1300.' },
  { id: 'rating-1500', name: 'Strong', description: 'Reach a rating of 1500.' },
  { id: 'rating-1700', name: 'Expert', description: 'Reach a rating of 1700.' },
  { id: 'rating-1900', name: 'Master of the gap', description: 'Reach a rating of 1900.' },
  { id: 'every-clock', name: 'Every clock', description: 'Finish a live game at every time control.' },
  { id: 'long-game', name: 'Pen pal', description: 'Finish a correspondence game.' },
  { id: 'repetition', name: 'Round and round', description: 'Draw a game by repetition.' },
  { id: 'comeback', name: 'Comeback', description: 'Win after being a queen or more down in material.', secret: true },
  { id: 'double-lift', name: 'Double lift', description: 'Promote two of your pawns with one slide.', secret: true },
  { id: 'knight-lift', name: 'Horse power', description: 'Promote a pawn to a knight.', secret: true },
  { id: 'stalemate', name: 'Nowhere to go', description: 'Finish a game in stalemate.', secret: true },
  { id: 'daily-puzzle', name: 'Daily solver', description: 'Solve a daily puzzle.', by: EXTERNAL },
  { id: 'daily-challenge', name: 'Daily winner', description: 'Win a daily challenge.', by: EXTERNAL },
  { id: 'daily-streak-3', name: 'Three days running', description: 'Keep a daily streak for 3 days.', by: EXTERNAL },
  { id: 'daily-streak-7', name: 'A week of it', description: 'Keep a daily streak for 7 days.', by: EXTERNAL },
  { id: 'daily-streak-30', name: 'Habit', description: 'Keep a daily streak for 30 days.', by: EXTERNAL },
];
const BY_ID = new Map(ACHIEVEMENTS.map(a => [a.id, a]));

// ---------- What a finished game shows ----------

const VALUE: Record<string, number> = { q: 9, r: 5, b: 3, n: 3, p: 1, k: 0 };

/** A summary of one replayed game, for the move-based rules */
export interface GameFacts {
  /** Every action in order: who played it, whether it was a slide, and the pawns it promoted (owner and new piece) */
  actions: { side: Side; slide: boolean; promoted: { c: Side; t: string }[] }[];
  /** For each side, the worst material balance (own minus opponent's, Q9 R5 B3 N3 P1) right after one of its own actions */
  worst: Record<Side, number>;
  /** The rules' ending, if the moves themselves ended the game */
  reason: string | null;
  mateBySlide: boolean;
}

type Piece = { id: number; t: string; c: Side } | null;

function balance(squares: Piece[], side: Side): number {
  let sum = 0;
  for (const p of squares) if (p) sum += (p.c === side ? 1 : -1) * VALUE[p.t];
  return sum;
}

/** Replays a game code. Undefined if the code can't be read at all; a damaged tail still gives the facts up to it. */
export function gameFacts(code: string): GameFacts | undefined {
  const { match } = decodeGame(code);
  if (!match) return undefined;
  const facts: GameFacts = { actions: [], worst: { w: Infinity, b: Infinity }, reason: match.result?.reason ?? null, mateBySlide: false };
  let pos: any = match.start;
  for (const action of match.actions) {
    const side = pos.toMove as Side;
    const next = apply(pos, action, match.rules);
    // A promoted pawn keeps its id: find the pawns that are something else now
    const pawns = new Map<number, Side>();
    for (const p of pos.squares as Piece[]) if (p && p.t === 'p') pawns.set(p.id, p.c);
    const promoted = (next.squares as Piece[]).filter(p => p && p.t !== 'p' && pawns.has(p.id)).map(p => ({ c: p!.c, t: p!.t }));
    facts.actions.push({ side, slide: action.type === 'slide', promoted });
    facts.worst[side] = Math.min(facts.worst[side], balance(next.squares, side));
    pos = next;
  }
  facts.mateBySlide = !!(match.result && match.result.reason === 'checkmate' && match.result.bySlide);
  return facts;
}

/** Everything a rule may look at, for one player and one finished game */
export interface AwardInput {
  game: Pick<GameSummary, 'mode' | 'tc' | 'rated' | 'termination'>;
  side: Side;
  /** This player's score: 1, 0.5 or 0 */
  score: number;
  facts?: GameFacts;
  /** The player's stats after this game */
  stats: Stats;
  /** Ratings before the game in its pool (rated games only) */
  ratingBefore?: number;
  opponentBefore?: number;
}

const mine = (i: AwardInput) => i.facts ? i.facts.actions.filter(a => a.side === i.side) : [];
const won = (i: AwardInput) => i.score === 1;

/** The rules for achievements a finished game can earn */
export const RULES: Record<string, (i: AwardInput) => boolean> = {
  'first-game': i => i.stats.all.games >= 1,
  'first-win': won,
  'both-sides': i => i.stats.live.white.wins + i.stats.corr.white.wins > 0 && i.stats.live.black.wins + i.stats.corr.black.wins > 0,
  'slide-mate': i => won(i) && i.game.termination === 'checkmate' && !!i.facts?.mateBySlide,
  'pure-chess': i => won(i) && mine(i).length >= 10 && mine(i).every(a => !a.slide),
  'promo-slide': i => won(i) && mine(i).some(a => a.slide && a.promoted.some(p => p.c === i.side)),
  'quick-mate': i => won(i) && i.game.termination === 'checkmate' && !!i.facts && mine(i).length < 15,
  'giant-killer': i => won(i) && i.game.rated && i.ratingBefore !== undefined && i.opponentBefore !== undefined && i.opponentBefore - i.ratingBefore >= 200,
  'streak-3': i => i.stats.all.bestStreak >= 3,
  'streak-5': i => i.stats.all.bestStreak >= 5,
  'streak-10': i => i.stats.all.bestStreak >= 10,
  'games-10': i => i.stats.all.games >= 10,
  'games-50': i => i.stats.all.games >= 50,
  'games-100': i => i.stats.all.games >= 100,
  'games-500': i => i.stats.all.games >= 500,
  // `peak` falls back to the current rating, which starts at 1200, so these need rated games
  'rating-1300': i => Math.max(i.stats.live.peak, i.stats.corr.peak) >= 1300,
  'rating-1500': i => Math.max(i.stats.live.peak, i.stats.corr.peak) >= 1500,
  'rating-1700': i => Math.max(i.stats.live.peak, i.stats.corr.peak) >= 1700,
  'rating-1900': i => Math.max(i.stats.live.peak, i.stats.corr.peak) >= 1900,
  'every-clock': i => LIVE_CONTROLS.every(tc => (i.stats.controls[tc] ?? 0) > 0),
  'long-game': i => i.game.mode === 'corr',
  // A fivefold repetition ends the game by itself; a threefold one is claimed (the game code says which)
  'repetition': i => i.game.termination === 'repetition' || (i.score === 0.5 && /repetition/.test(i.facts?.reason ?? '')),
  // Only after your own actions, so the middle of a trade (their QxQ before your recapture) doesn't count
  'comeback': i => won(i) && !!i.facts && i.facts.worst[i.side] <= -9,
  'double-lift': i => mine(i).some(a => a.slide && a.promoted.filter(p => p.c === i.side).length >= 2),
  // Whoever's action it was: after a promoting slide the pawn's owner chooses the piece
  'knight-lift': i => !!i.facts && i.facts.actions.some(a => a.promoted.some(p => p.c === i.side && p.t === 'n')),
  'stalemate': i => i.game.termination === 'stalemate',
};

/** The ids a finished game earns for one player (some may already be held) */
export function earned(input: AwardInput): string[] {
  return Object.entries(RULES).filter(([, rule]) => { try { return rule(input); } catch { return false; } }).map(([id]) => id);
}

// ---------- Storing and telling ----------

async function announce(deps: Deps, userId: string, id: string): Promise<void> {
  const message: UserMessage = { t: 'achievement', id };
  try { await deps.realtime.send(userChannel(userId), message); } catch (error) { deps.log('achievement message failed', userId, error); }
}

/**
 * Gives a player an achievement (any area may call this, e.g. the daily area for streaks).
 * Idempotent: true only the first time, and only then is the player told on their channel.
 */
export async function award(deps: Deps, userId: string, id: string): Promise<boolean> {
  if (!BY_ID.has(id) || !userId) return false;
  const added = await deps.redis.hSetNX(K.achievements(userId), id, String(deps.now()));
  if (added) await announce(deps, userId, id);
  return !!added;
}

/** Awards everything a finished game earns that the player doesn't hold yet. Returns the new ids. */
export async function awardForGame(deps: Deps, userId: string, input: AwardInput): Promise<string[]> {
  const held = new Set(await deps.redis.hKeys(K.achievements(userId)));
  const fresh: string[] = [];
  for (const id of earned(input)) if (!held.has(id) && await award(deps, userId, id)) fresh.push(id);
  return fresh;
}

const hidden = (a: AchievementDef): AchievementDef => ({ id: a.id, name: 'Secret', description: 'Keep playing to find this one.', secret: true });
const publicDef = ({ id, name, description, secret }: AchievementDef): AchievementDef => ({ id, name, description, ...(secret ? { secret } : {}) });

/** GET /api/achievements */
export async function listAchievements(deps: Deps, ctx: Ctx): Promise<AchievementsResponse> {
  const mine: Record<string, number> = {};
  if (ctx.userId) {
    for (const [id, at] of Object.entries(await deps.redis.hGetAll(K.achievements(ctx.userId)))) if (BY_ID.has(id)) mine[id] = Number(at) || 0;
  }
  return { all: ACHIEVEMENTS.map(a => a.secret && !mine[a.id] ? hidden(a) : publicDef(a)), mine };
}

export async function achievementsSummary(deps: Deps, userId: string): Promise<AchievementsSummary> {
  const held = Object.entries(await deps.redis.hGetAll(K.achievements(userId)))
    .filter(([id]) => BY_ID.has(id)).map(([id, at]) => ({ id, at: Number(at) || 0 })).sort((a, b) => b.at - a.at);
  return { unlocked: held.length, total: ACHIEVEMENTS.length, recent: held.slice(0, 3) };
}
