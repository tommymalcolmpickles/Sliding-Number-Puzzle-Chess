// The splash on the mock server.
//   dev/splash.html?kind=hub|daily|share&layout=auto|<id>&state=new,loggedout&scheme=light|dark
// Buttons write the intent and "expand" to dev/hub.html, which acts on it.
import '../splash/splash.css';
import { createMockServices } from '../mock/services';
import { DAILY_CHALLENGE_FEN, DAILY_PUZZLE_FEN, SHARE_FEN } from '../mock/server';
import { renderSplash } from '../splash/splash';
import type { PostData } from '../hub/types';

const q = new URLSearchParams(location.search);
const kind = q.get('kind') || 'hub';
const layout = q.get('layout') || 'auto';
const states = (q.get('state') || '').split(',').filter(Boolean);
const today = new Date().toISOString().slice(0, 10);
const postData: PostData = kind === 'daily'
  ? { kind: 'daily', day: today, n: 12, title: 'The queen on the run', fen: DAILY_PUZZLE_FEN, goal: 'win 2', goalText: 'White to move: win the queen in 2', challenge: { fen: DAILY_CHALLENGE_FEN, side: 'w' } }
  : kind === 'share'
    ? { kind: 'share', gameId: 'g0042', fen: SHARE_FEN, white: 'alice_moves', black: 'sliding_sam', result: '1-0', termination: 'checkmate', mode: 'live', tc: '5+5', plies: 61 }
    : { kind: 'hub' };

// The dev page never writes the game's own settings (the browser game on this origin reads them)
if (!q.has('cache')) localStorage.removeItem('snpc.splash');
const hubLayout = layout === 'auto' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'midnight' : 'studio') : layout;
const services = createMockServices({ variants: states, loggedOut: states.includes('loggedout'), postData, delay: q.has('delay') ? Number(q.get('delay')) : 300, expandTo: `hub.html?layout=${hubLayout}` });

const t0 = performance.now();
const splash = renderSplash(document.getElementById('splash')!, services);
if (layout !== 'auto') document.documentElement.setAttribute('data-l', layout);
(window as unknown as { splashRenderMs: number }).splashRenderMs = performance.now() - t0;
void splash.refresh().then(() => { document.documentElement.dataset.refined = '1'; });
