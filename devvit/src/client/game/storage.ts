// The game's storage in the Reddit app (js/platform/README.md "What the game keeps").
//
//  - Every key lives in memory and is written through to localStorage under "snpc.", as on
//    the web: the head script (js/platform/web-head.js) reads the layout from there before
//    the first paint, and a reload keeps everything.
//  - But Devvit wipes localStorage with every new version of the app, so the player's
//    settings and progress also live on the server (PUT /api/me/settings and
//    /api/me/progress), and come back with /api/me at the start (adopt()).
//
// Writes to the server wait a moment, so a burst of changes is one request, and are sent at
// once when the page is hidden. A logged-out player's storage stays on this device.
import { SETTINGS_SCHEMA, type GameSettings, type Progress } from '../../shared/social';

const PREFIX = 'snpc.';
/** The keys kept on the server as progress, as the strings the game stores */
export const SYNCED = ['puzzles', 'coachSeen', 'slid', 'botLevel', 'bot', 'game'] as const;
const WAIT_MS = 1500;

export interface SyncApi {
  saveSettings(settings: Record<string, unknown>): Promise<unknown>;
  saveProgress(progress: Record<string, unknown>): Promise<unknown>;
}

export interface SyncedStorage {
  get(key: string): string | null;
  set(key: string, value: string): void;
  remove(key: string): void;
  keys(): string[];
  /**
   * Takes what the server keeps for this player (from /api/me). The server wins over what
   * this device had; returns the game settings that changed, for a game already running.
   */
  adopt(settings: GameSettings | undefined, progress: Progress | undefined): Record<string, unknown>;
  /** Sends anything still waiting */
  flush(): Promise<void>;
}

/** The settings a value of the game's 'settings' key holds that the server accepts */
export function serverSettings(json: string | null, movesOpen: string | null): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  let saved: Record<string, unknown> = {};
  try { saved = JSON.parse(json || '{}') || {}; } catch { saved = {}; }
  for (const [key, rule] of Object.entries(SETTINGS_SCHEMA)) {
    if (key === 'movesOpen') continue;
    const v = saved[key];
    if (rule === 'boolean' ? typeof v === 'boolean' : (rule as readonly unknown[]).includes(v)) out[key] = v;
  }
  if (movesOpen === '1' || movesOpen === '0') out.movesOpen = movesOpen === '1';
  return out;
}

export function createSyncedStorage(api: SyncApi | null, local: Storage | null = safeLocalStorage()): SyncedStorage {
  const memory = new Map<string, string>();
  if (local) {
    try {
      for (let i = 0; i < local.length; i++) {
        const k = local.key(i);
        if (k && k.startsWith(PREFIX)) memory.set(k.slice(PREFIX.length), local.getItem(k) ?? '');
      }
    } catch { /* storage refused: memory only */ }
  }

  let sentSettings: Record<string, unknown> = serverSettings(memory.get('settings') ?? null, memory.get('movesOpen') ?? null);
  let settingsDue = false;
  let progressPatch: Record<string, string | null> = {};
  let timer: ReturnType<typeof setTimeout> | null = null;
  let adopting = false;

  const writeLocal = (key: string, value: string | null) => {
    if (!local) return;
    try { if (value === null) local.removeItem(PREFIX + key); else local.setItem(PREFIX + key, value); } catch { /* full or refused */ }
  };

  function schedule(): void {
    if (!api || adopting) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => { timer = null; void flush(); }, WAIT_MS);
  }

  function noteChange(key: string, value: string | null): void {
    if (key === 'settings' || key === 'movesOpen') settingsDue = true;
    else if ((SYNCED as readonly string[]).includes(key)) progressPatch[key] = value;
    else return;
    schedule();
  }

  async function flush(): Promise<void> {
    if (!api) return;
    if (timer) { clearTimeout(timer); timer = null; }
    const jobs: Promise<unknown>[] = [];
    if (settingsDue) {
      settingsDue = false;
      const now = serverSettings(memory.get('settings') ?? null, memory.get('movesOpen') ?? null);
      const changed: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(now)) if (sentSettings[k] !== v) changed[k] = v;
      if (Object.keys(changed).length) {
        const before = sentSettings;
        sentSettings = now;
        jobs.push(api.saveSettings(changed).catch(() => { sentSettings = before; settingsDue = true; }));
      }
    }
    if (Object.keys(progressPatch).length) {
      const patch = progressPatch;
      progressPatch = {};
      // A failed write is tried again with the next change (newer values win)
      jobs.push(api.saveProgress(patch).catch(() => { progressPatch = { ...patch, ...progressPatch }; }));
    }
    await Promise.all(jobs);
  }

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') void flush(); });
    window.addEventListener('pagehide', () => { void flush(); });
  }

  return {
    get: key => (memory.has(key) ? memory.get(key)! : null),
    set(key, value) {
      const v = String(value);
      if (memory.get(key) === v) return;
      memory.set(key, v);
      writeLocal(key, v);
      noteChange(key, v);
    },
    remove(key) {
      if (!memory.has(key)) return;
      memory.delete(key);
      writeLocal(key, null);
      noteChange(key, null);
    },
    keys: () => [...memory.keys()],
    adopt(settings, progress) {
      adopting = true;
      const changed: Record<string, unknown> = {};
      try {
        if (settings && Object.keys(settings).length) {
          let saved: Record<string, unknown> = {};
          try { saved = JSON.parse(memory.get('settings') || '{}') || {}; } catch { saved = {}; }
          for (const [k, v] of Object.entries(settings)) {
            if (k === 'movesOpen') {
              const flag = v ? '1' : '0';
              if (memory.get('movesOpen') !== flag) { memory.set('movesOpen', flag); writeLocal('movesOpen', flag); }
              continue;
            }
            if (k === 'layout' && v === 'auto') continue; // the game works out a device's layout itself
            if (saved[k] !== v) { saved[k] = v; changed[k] = v; }
          }
          const json = JSON.stringify(saved);
          memory.set('settings', json);
          writeLocal('settings', json);
          sentSettings = serverSettings(json, memory.get('movesOpen') ?? null);
        }
        for (const key of SYNCED) {
          const v = progress ? progress[key] : undefined;
          if (typeof v === 'string') {
            if (memory.get(key) !== v) { memory.set(key, v); writeLocal(key, v); }
          } else if (memory.has(key)) {
            progressPatch[key] = memory.get(key)!; // this device has it and the server doesn't: send it
          }
        }
        if (!settings || !Object.keys(settings).length) {
          sentSettings = {};
          settingsDue = memory.has('settings') || memory.has('movesOpen');
        }
      } finally {
        adopting = false;
      }
      if (settingsDue || Object.keys(progressPatch).length) schedule();
      return changed;
    },
    flush,
  };
}

function safeLocalStorage(): Storage | null {
  try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; }
}
