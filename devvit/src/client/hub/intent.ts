// The splash (inline view) says what the player tapped by writing an intent to localStorage
// just before it asks for the expanded view; the expanded view reads it once, on start.
// Both views run on the app's own origin, so they share localStorage.

export type IntentAction =
  | 'quick-match' | 'daily-puzzle' | 'daily-challenge' | 'friend' | 'computer'
  | 'resume' | 'replay' | 'open';

export interface Intent {
  action: IntentAction;
  gameId?: string;
  day?: string;
  at: number;
}

const KEY = 'snpc.intent';
const MAX_AGE = 60_000;
const ACTIONS: IntentAction[] = ['quick-match', 'daily-puzzle', 'daily-challenge', 'friend', 'computer', 'resume', 'replay', 'open'];

export function writeIntent(intent: Omit<Intent, 'at'>, now = Date.now()): void {
  try { localStorage.setItem(KEY, JSON.stringify({ ...intent, at: now })); } catch { /* storage refused: the hub opens on Home */ }
}

/** The intent the splash left, if any and not older than 60 s. It is removed once read. */
export function readIntent(now = Date.now()): Intent | null {
  let raw: string | null = null;
  try { raw = localStorage.getItem(KEY); localStorage.removeItem(KEY); } catch { return null; }
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<Intent>;
    if (!v || typeof v.at !== 'number' || !ACTIONS.includes(v.action as IntentAction)) return null;
    if (now - v.at > MAX_AGE || v.at > now + 5_000) return null;
    const out: Intent = { action: v.action as IntentAction, at: v.at };
    if (typeof v.gameId === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(v.gameId)) out.gameId = v.gameId;
    if (typeof v.day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v.day)) out.day = v.day;
    return out;
  } catch { return null; }
}
