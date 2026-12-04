// Words and numbers the hub shows: time controls, clocks, results, dates.
import type { GameSnapshot, Mode, Side, TimeControl } from './types';
import { LIVE_CONTROLS, CORR_CONTROLS } from '../../shared/game';

export { LIVE_CONTROLS, CORR_CONTROLS };

/** '5+5' -> '5+5', 'd3' -> '3 days' */
export function tcText(tc: TimeControl | string): string {
  if (/^d\d+$/.test(tc)) { const n = Number(tc.slice(1)); return n === 1 ? '1 day' : `${n} days`; }
  return tc;
}
/** Longer: 'd3' -> '3 days a move', '5+5' -> '5 min + 5 s' */
export function tcLong(tc: TimeControl | string): string {
  if (/^d\d+$/.test(tc)) return `${tcText(tc)} a move`;
  const [m, s] = tc.split('+');
  return `${m} min + ${s} s`;
}
export const modeOf = (tc: string): Mode => (tc.startsWith('d') ? 'corr' : 'live');
export const modeText = (m: Mode) => (m === 'live' ? 'Live' : 'Correspondence');

/** A duration: '0:42', '4:05', '1:02:10' for clocks; '3 h', '2 days' for long ones */
export function clockText(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  if (s >= 86_400) { const d = Math.floor(s / 86_400), hh = Math.floor((s % 86_400) / 3600); return hh ? `${d} d ${hh} h` : `${d} d`; }
  if (s >= 3600 * 2) { const hh = Math.floor(s / 3600), mm = Math.floor((s % 3600) / 60); return mm ? `${hh} h ${mm} min` : `${hh} h`; }
  const m = Math.floor(s / 60), r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}

export function ago(ms: number, now: number): string {
  const s = Math.max(0, (now - ms) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86_400) return `${Math.floor(s / 3600)} h ago`;
  const d = Math.floor(s / 86_400);
  return d === 1 ? 'yesterday' : `${d} days ago`;
}

export function dayText(day: string): string {
  const d = new Date(day + 'T12:00:00Z');
  return isNaN(+d) ? day : d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
}
export const todayUTC = (now: number) => new Date(now).toISOString().slice(0, 10);
export const yesterdayUTC = (now: number) => new Date(now - 86_400_000).toISOString().slice(0, 10);

export const sideOf = (g: GameSnapshot, userId: string): Side => (g.white.id === userId ? 'w' : 'b');
export const opponentOf = (g: GameSnapshot, userId: string) => (g.white.id === userId ? g.black : g.white);
/** True when the game waits for this player: their move, or their choice of promotion piece */
export function myMove(g: GameSnapshot, userId: string): boolean {
  if (g.status === 'over') return false;
  const me = sideOf(g, userId);
  return g.status === 'promo' ? g.pending?.chooser === me : g.toMove === me;
}
/** Time left for the side whose clock runs (or the side to move), as of `now` */
export function timeLeft(g: GameSnapshot, now: number): number {
  const side = g.running || g.toMove;
  const base = g.clock[side];
  return g.running ? base - Math.max(0, now - g.clockAt) : base;
}

export function ratingText(r: { rating: number; provisional: boolean }): string {
  return `${Math.round(r.rating)}${r.provisional ? '?' : ''}`;
}

const ENDINGS: Record<string, string> = {
  checkmate: 'by checkmate', resign: 'by resignation', timeout: 'on time', abandoned: 'on time',
  stalemate: 'by stalemate', insufficient: 'by insufficient material', repetition: 'by repetition',
  moves: 'by the move limit', agreed: 'by agreement', claimed: 'by claim', aborted: '',
};
/** 'Won by checkmate', 'Lost on time', 'Drawn by agreement', 'Aborted' */
export function resultFor(result: string, termination: string, side: Side): string {
  if (termination === 'aborted' || result === '*') return 'Aborted';
  const how = ENDINGS[termination] ? ' ' + ENDINGS[termination] : '';
  if (result === '1/2-1/2') return 'Drawn' + how;
  const won = (result === '1-0') === (side === 'w');
  return (won ? 'Won' : 'Lost') + how;
}
export function outcome(result: string, side: Side): 'win' | 'loss' | 'draw' | 'none' {
  if (result === '1/2-1/2') return 'draw';
  if (result === '1-0') return side === 'w' ? 'win' : 'loss';
  if (result === '0-1') return side === 'b' ? 'win' : 'loss';
  return 'none';
}

export const colourText = (c: Side | 'random') => (c === 'w' ? 'White' : c === 'b' ? 'Black' : 'a random colour');
export const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;
export const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '±0');
