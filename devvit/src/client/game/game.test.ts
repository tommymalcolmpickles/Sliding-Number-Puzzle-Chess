// The expanded view's joins to the server: the synced storage and the online session.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSyncedStorage, serverSettings } from './storage';
import { DevvitSession, RefusedError } from './session';
import { ApiError, type Api } from '../api';
import type { GameSnapshot } from '../../shared/game';

// The little of the browser these files touch
beforeEach(() => {
  vi.stubGlobal('document', { visibilityState: 'visible', addEventListener: () => {}, removeEventListener: () => {} });
  vi.stubGlobal('window', { addEventListener: () => {} });
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

class FakeLocal {
  map = new Map<string, string>();
  get length() { return this.map.size; }
  key(i: number) { return [...this.map.keys()][i] ?? null; }
  getItem(k: string) { return this.map.has(k) ? this.map.get(k)! : null; }
  setItem(k: string, v: string) { this.map.set(k, String(v)); }
  removeItem(k: string) { this.map.delete(k); }
}

function fakeSync() {
  const sent = { settings: [] as Record<string, unknown>[], progress: [] as Record<string, unknown>[] };
  return {
    sent,
    api: {
      saveSettings: async (s: Record<string, unknown>) => { sent.settings.push(s); },
      saveProgress: async (p: Record<string, unknown>) => { sent.progress.push(p); },
    },
  };
}

describe('synced storage', () => {
  it('reads what this device kept, and writes through to it under snpc.', () => {
    const local = new FakeLocal();
    local.setItem('snpc.slid', '1');
    local.setItem('other', 'x');
    const s = createSyncedStorage(null, local as unknown as Storage);
    expect(s.get('slid')).toBe('1');
    expect(s.keys()).toEqual(['slid']);
    s.set('coachSeen', '1');
    expect(local.getItem('snpc.coachSeen')).toBe('1');
    s.remove('slid');
    expect(local.getItem('snpc.slid')).toBeNull();
  });

  it('sends a burst of changes as one request each: settings that changed, progress keys it keeps', async () => {
    vi.useFakeTimers();
    const { api, sent } = fakeSync();
    const s = createSyncedStorage(api, new FakeLocal() as unknown as Storage);
    s.set('settings', JSON.stringify({ layout: 'wood', sound: false, takebacks: false, bogus: 1 }));
    s.set('movesOpen', '1');
    s.set('puzzles', '{"solved":{"elevator":{}}}');
    s.set('archive', '[]'); // this device's own
    s.set('devDaily', '1');
    expect(sent.settings).toEqual([]);
    await vi.advanceTimersByTimeAsync(2000);
    expect(sent.settings).toEqual([{ layout: 'wood', sound: false, takebacks: false, movesOpen: true }]);
    expect(sent.progress).toEqual([{ puzzles: '{"solved":{"elevator":{}}}' }]);
    // Only what changes goes next time; a removed progress key goes as null
    s.set('settings', JSON.stringify({ layout: 'wood', sound: true, takebacks: false }));
    s.remove('puzzles');
    await s.flush();
    expect(sent.settings[1]).toEqual({ sound: true });
    expect(sent.progress[1]).toEqual({ puzzles: null });
  });

  it('takes the server\'s settings and progress over this device\'s, and says which settings changed', () => {
    const local = new FakeLocal();
    local.setItem('snpc.settings', JSON.stringify({ layout: 'classic', sound: true }));
    const { api, sent } = fakeSync();
    const s = createSyncedStorage(api, local as unknown as Storage);
    const changed = s.adopt({ layout: 'midnight', sound: true, movesOpen: true, pieceSet: 'bold' }, { puzzles: '{"solved":{}}', botLevel: 'club', game: 42 as unknown as string });
    expect(changed).toEqual({ layout: 'midnight', pieceSet: 'bold' });
    expect(JSON.parse(s.get('settings')!)).toEqual({ layout: 'midnight', sound: true, pieceSet: 'bold' });
    expect(s.get('movesOpen')).toBe('1');
    expect(s.get('botLevel')).toBe('club');
    expect(s.get('game')).toBeNull(); // not a string: not the game's
    expect(local.getItem('snpc.settings')).toBe(s.get('settings')); // the head script reads the layout from here
    expect(sent.settings).toEqual([]); // what came from the server isn't sent back
  });

  it('a device\'s first sync sends up what the server doesn\'t have; "auto" leaves the layout to the device', async () => {
    const local = new FakeLocal();
    local.setItem('snpc.coachSeen', '1');
    local.setItem('snpc.settings', JSON.stringify({ layout: 'studio' }));
    const { api, sent } = fakeSync();
    const s = createSyncedStorage(api, local as unknown as Storage);
    expect(s.adopt({}, {})).toEqual({});
    await s.flush();
    expect(sent.progress).toEqual([{ coachSeen: '1' }]);
    expect(sent.settings).toEqual([{ layout: 'studio' }]);
    expect(s.adopt({ layout: 'auto' }, {})).toEqual({});
    expect(JSON.parse(s.get('settings')!).layout).toBe('studio');
  });

  it('keeps only settings the server accepts', () => {
    expect(serverSettings(JSON.stringify({ layout: 'nope', animation: 'fast', blockNames: 'yes' }), '0')).toEqual({ animation: 'fast', movesOpen: false });
    expect(serverSettings('not json', null)).toEqual({});
  });
});

// ---------- The online session ----------

const player = (id: string, name: string) => ({ id, name, rating: 1200, provisional: true });
function snap(v: number, extra: Partial<GameSnapshot> = {}): GameSnapshot {
  return {
    id: 'g1', v, code: 'x', mode: 'live', tc: '5+5', rated: true, white: player('t2_a', 'alice'), black: player('t2_b', 'bob'),
    status: 'active', toMove: 'w', ply: 0, clock: { w: 300000, b: 300000 }, clockAt: 0, running: null, drawOffer: null,
    createdAt: 0, now: 0, ...extra,
  };
}

function fakeRealtime() {
  const channels = new Map<string, { onMessage: (m: unknown) => void; onConnect?: () => void }>();
  const subscribe = (channel: string, onMessage: (m: unknown) => void, onConnect?: () => void) => {
    channels.set(channel, { onMessage, onConnect });
    return () => { channels.delete(channel); };
  };
  return { channels, subscribe };
}

function fakeApi(overrides: Partial<Api> = {}) {
  const calls: unknown[][] = [];
  const api = {
    game: async () => ({ game: snap(1) }),
    sync: async (_id: string, v: number) => { calls.push(['sync', v]); return { game: snap(v) }; },
    action: async (_id: string, ply: number, code: string) => { calls.push(['action', ply, code]); return { game: snap(5, { ply: 1 }) }; },
    ...overrides,
  } as unknown as Api;
  return { api, calls };
}

describe('online session', () => {
  it('passes on only newer snapshots from realtime, and the same one again only with news of why', async () => {
    const rt = fakeRealtime();
    const { api } = fakeApi();
    const s = await DevvitSession.open(api, rt.subscribe, 'g1', 't2_b');
    expect(s.side).toBe('b');
    const got: [number, unknown][] = [];
    s.on('snapshot', (g, info) => got.push([g.v, info?.event]));
    const send = (v: number, event = 'action') => rt.channels.get('game_g1')!.onMessage({ t: 'game', event, game: snap(v) });
    send(3);
    send(2);             // late
    send(3);             // a repeat
    send(3, 'draw-declined');
    rt.channels.get('game_g1')!.onMessage({ t: 'game', event: 'action', game: { ...snap(9), id: 'other' } });
    expect(got).toEqual([[3, 'action'], [3, 'draw-declined']]);
    expect(s.snapshot.v).toBe(3);
    s.close();
    expect(rt.channels.size).toBe(0);
  });

  it('asks the server for news when realtime connects', async () => {
    const rt = fakeRealtime();
    const { api, calls } = fakeApi({ sync: (async () => ({ game: snap(4) })) as Api['sync'] });
    const s = await DevvitSession.open(api, rt.subscribe, 'g1', 't2_a');
    const states: unknown[] = [];
    s.on('connection', st => states.push(st));
    const seen: number[] = [];
    s.on('snapshot', g => seen.push(g.v));
    rt.channels.get('game_g1')!.onConnect!();
    await Promise.resolve(); await Promise.resolve();
    expect(states).toEqual([{ connected: true }]);
    expect(seen).toEqual([4]);
    expect(calls).toEqual([]);
    s.close();
  });

  it('sends the player\'s action; a refusal says why and carries the game as the server has it', async () => {
    const rt = fakeRealtime();
    const server = snap(7, { ply: 2 });
    const { api, calls } = fakeApi();
    const s = await DevvitSession.open(api, rt.subscribe, 'g1', 't2_a');
    const r = await s.action(0, 'e2e4');
    expect(calls).toEqual([['action', 0, 'e2e4']]);
    expect(r.game.v).toBe(5);
    expect(s.snapshot.v).toBe(5); // kept, so realtime's copy of it isn't passed on twice
    (api as { action: Api['action'] }).action = async () => { throw new ApiError(409, 'stale', 'The game had moved on.', { error: { code: 'stale', message: 'The game had moved on.' }, game: server }); };
    const refused = await s.action(1, 'e7e5').catch(e => e);
    expect(refused).toBeInstanceOf(RefusedError);
    expect(refused.message).toBe('The game had moved on.');
    expect(refused.snapshot).toEqual(server);
    s.close();
  });

  it('a player who isn\'t in the game watches it', async () => {
    const rt = fakeRealtime();
    const s = await DevvitSession.open(fakeApi().api, rt.subscribe, 'g1', 't2_someone');
    expect(s.side).toBeNull();
    s.close();
    const loggedOut = await DevvitSession.open(fakeApi().api, rt.subscribe, 'g1', null);
    expect(loggedOut.side).toBeNull();
    loggedOut.close();
  });
});
