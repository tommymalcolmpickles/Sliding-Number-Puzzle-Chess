// The operator settings (devvit.json "settings.subreddit", changed by the subreddit's
// moderators in the app's settings page) turned into a Config. Plain functions with no
// Devvit import, so they can be tested: server/index.ts feeds them `settings.getAll()`.
//
// A setting nobody has saved yet arrives as undefined, and a number field may arrive as a
// string, so every value is checked and anything unusable falls back to DEFAULT_CONFIG.
import { DEFAULT_CONFIG, type Config } from './deps.js';

/** 'yyyy-mm-dd' that is a real calendar day */
export function isDay(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + 'T00:00:00Z');
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function bool(value: unknown, fallback: boolean): boolean {
  if (typeof value === 'boolean') return value;
  if (value === 'true') return true;
  if (value === 'false') return false;
  return fallback;
}

/** A whole number from min to max, else the fallback */
function whole(value: unknown, fallback: number, min: number, max: number): number {
  const n = typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
  return Number.isInteger(n) && n >= min && n <= max ? n : fallback;
}

/** The limits each number setting must stay within (also used to validate the settings form) */
export const LIMITS = {
  challengeMessagesPerDay: { min: 0, max: 100 },
  rankedMinAccountAgeDays: { min: 0, max: 3650 },
  offerComputerAfterSeconds: { min: 5, max: 600 },
} as const;

/** Settings values (as settings.getAll() returns them) to a complete Config */
export function readConfig(values: Record<string, unknown> | undefined | null): Config {
  const v = values ?? {};
  const d = DEFAULT_CONFIG;
  return {
    challengeMessages: bool(v.challengeMessages, d.challengeMessages),
    challengeMessagesPerDay: whole(v.challengeMessagesPerDay, d.challengeMessagesPerDay, LIMITS.challengeMessagesPerDay.min, LIMITS.challengeMessagesPerDay.max),
    rankedMinAccountAgeDays: whole(v.rankedMinAccountAgeDays, d.rankedMinAccountAgeDays, LIMITS.rankedMinAccountAgeDays.min, LIMITS.rankedMinAccountAgeDays.max),
    offerComputerAfterSeconds: whole(v.offerComputerAfterSeconds, d.offerComputerAfterSeconds, LIMITS.offerComputerAfterSeconds.min, LIMITS.offerComputerAfterSeconds.max),
    dailyStart: typeof v.dailyStart === 'string' && isDay(v.dailyStart.trim()) ? v.dailyStart.trim() : d.dailyStart,
  };
}

/**
 * The answer to a settings-form validation request (devvit.json validationEndpoint):
 * { success: true } or { success: false, error } shown to the moderator under the field.
 */
export function validateSetting(name: string, value: unknown): { success: boolean; error?: string } {
  if (value === undefined || value === null || value === '') return { success: true }; // empty = the default
  if (name === 'dailyStart') {
    return isDay(typeof value === 'string' ? value.trim() : value)
      ? { success: true }
      : { success: false, error: 'Use a date like 2027-01-01 (year-month-day, UTC).' };
  }
  if (name in LIMITS) {
    const { min, max } = LIMITS[name as keyof typeof LIMITS];
    return !Number.isNaN(whole(value, NaN, min, max))
      ? { success: true }
      : { success: false, error: `Use a whole number from ${min} to ${max}.` };
  }
  return { success: true };
}
