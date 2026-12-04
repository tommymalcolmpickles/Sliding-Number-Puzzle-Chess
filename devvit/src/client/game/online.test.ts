// The whole online path but the browser: two real Games (on the root tests' fake pages), each
// with a DevvitSession whose requests go through the client's real httpApi to the server's
// real /api/game routes, over the in-memory Redis; the server's realtime messages reach the
// sessions as Devvit's channels would.
import '../../../../tests/helpers/fake-page.mjs';
import { beforeEach, describe, expect, it } from 'vitest';
import { Hono } from 'hono';
import { createGame as createGameJs, clickSquare, cardButtons, pressButton } from '../../../../tests/helpers/fake-page.mjs';
import { createMemoryPlatform as createMemoryPlatformJs, createMemoryStorage } from '../../../../js/platform/memory.js';
import { makeDeps, userCtx, type TestDeps } from '../../server/testing/fakes.js';
import { clearHandlers } from '../../server/core/events.js';
import { createGame as createOnlineGame, register } from '../../server/game/index.js';
import { httpApi, type Subscribe } from '../api';
import { DevvitSession } from './session';

// Node's own, which the client's type settings (a browser's) don't know
const later = (fn: () => void) => (globalThis as unknown as { setImmediate(fn: () => void): void }).setImmediate(fn);
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise<void>(r => later(r)); };
// Plain JavaScript, whose options TypeScript can't see
const createGame = createGameJs as unknown as (options: { platform: unknown }) => Page;
const createMemoryPlatform = createMemoryPlatformJs as unknown as (options: { storage: unknown }) => unknown;

interface Page {
  match: { actions: unknown[] };
  over: boolean;
  elements: Record<string, { textContent: string }>;
  startOnline(session: DevvitSession): unknown;
  remote: { snap: { status: string; result?: string; termination?: string } } | null;
  resign(): void;
}

describe('online play through the real server', () => {
  let deps: TestDeps;
  let app: Hono;
  const listeners = new Map<string, Set<(m: unknown) => void>>();

  beforeEach(() => {
    deps = makeDeps();
    clearHandlers();
    listeners.clear();
    // Realtime: what the server sends reaches every subscriber of the channel, a moment later
    const send = deps.realtime.send.bind(deps.realtime);
    deps.realtime.send = async (channel: string, message: unknown) => {
      await send(channel, message as never);
      const copy = JSON.parse(JSON.stringify(message));
      later(() => { for (const fn of listeners.get(channel) || []) fn(copy); });
    };
    app = new Hono();
    // Who is calling: the request's x-user header (the real server reads Devvit's context)
    register(app, () => deps, c => userCtx(c.req.header('x-user') || 'nobody'));
  });

  const subscribe: Subscribe = (channel, onMessage) => {
    if (!listeners.has(channel)) listeners.set(channel, new Set());
    listeners.get(channel)!.add(onMessage);
    return () => { listeners.get(channel)?.delete(onMessage); };
  };
  const apiFor = (name: string) => httpApi(async (path, init = {}) => app.request(path, { ...init, headers: { ...(init.headers as Record<string, string> || {}), 'x-user': name } }));
  const page = (): Page => createGame({ platform: createMemoryPlatform({ storage: createMemoryStorage({ coachSeen: '1' }) }) });

  async function play() {
    const player = (name: string) => ({ id: userCtx(name).userId!, name, rating: 1500, provisional: false });
    const { id } = await createOnlineGame(deps, { mode: 'live', tc: '5+5', rated: true, players: [player('alice'), player('bob')], white: userCtx('alice').userId!, source: 'queue' });
    const white = page(), black = page();
    const ws = await DevvitSession.open(apiFor('alice'), subscribe, id, userCtx('alice').userId!);
    const bs = await DevvitSession.open(apiFor('bob'), subscribe, id, userCtx('bob').userId!);
    white.startOnline(ws);
    black.startOnline(bs);
    await settle();
    return { id, white, black, ws, bs };
  }

  it('each side\'s actions reach the other through the server, and a resignation ends it for both', async () => {
    const { white, black, ws, bs } = await play();
    expect(ws.side).toBe('w');
    expect(bs.side).toBe('b');
    expect(white.elements.status.textContent).toBe('Your move');
    clickSquare(white, 'd2'); clickSquare(white, 'd4');
    expect(white.match.actions.length).toBe(1);
    await settle();
    expect(black.match.actions.length).toBe(1);
    expect(black.elements.status.textContent).toBe('Your move');
    clickSquare(black, 'd7'); clickSquare(black, 'd5');
    await settle();
    expect(white.match.actions.length).toBe(2);
    expect(ws.snapshot.ply).toBe(2);
    // Black acting for White is refused by the page itself; the server would refuse it too
    clickSquare(black, 'e2'); clickSquare(black, 'e4');
    expect(black.match.actions.length).toBe(2);

    black.resign();
    pressButton(black, 'Resign');
    await settle();
    expect(white.over).toBe(true);
    expect(black.over).toBe(true);
    expect(white.remote!.snap).toMatchObject({ status: 'over', result: '1-0', termination: 'resign' });
    expect(cardButtons(white)).toContain('Rematch');
  });

  it('a refused action is taken back on the page, with the server\'s word for it', async () => {
    const { id, white, black, bs } = await play();
    // The server moves on unheard (White's other tab, a lost realtime message): White's next
    // action is stale
    const quiet = deps.realtime.send;
    deps.realtime.send = async () => {};
    await apiFor('alice').action(id, 0, 'b1c3');
    deps.realtime.send = quiet;
    clickSquare(white, 'd2'); clickSquare(white, 'd4');
    expect(white.match.actions.length).toBe(1);
    await settle();
    expect(white.elements.toast.textContent).toBe('The game has moved on. Here is the latest position.');
    expect(white.match.actions.length).toBe(1);
    expect(black.match.actions.length).toBe(0); // Black heard nothing yet
    await bs.sync(); // what Black's session does on reconnecting, coming back into view, or now and then
    await settle();
    // Both boards show the move the server kept, not White's refused one
    expect(black.match.actions.length).toBe(1);
    expect(JSON.stringify(white.match.actions[0])).toBe(JSON.stringify(black.match.actions[0]));
    expect(white.elements.status.textContent).toBe('bob to move');
  });
});
