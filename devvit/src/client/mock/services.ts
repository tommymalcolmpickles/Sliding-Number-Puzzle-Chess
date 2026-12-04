// Services for the dev pages: the in-memory server, a realtime bus it publishes on, and a
// Platform that shows what Reddit would do (a toast for share, links and the login prompt;
// "expanded mode" opens the dev hub page in the same tab, carrying the layout along).
import type { Platform, PlatformContext, Services, Subscribe } from '../api';
import type { PostData } from '../hub/types';
import { MockServer, ME } from './server';

export interface MockSetup {
  variants?: string[];
  loggedOut?: boolean;
  postData?: PostData;
  delay?: number;
  /** Where "expanded mode" goes; nothing if not given */
  expandTo?: string;
}

export function createMockServices(o: MockSetup = {}): Services & { server: MockServer } {
  const channels = new Map<string, Set<(m: unknown) => void>>();
  const publish = (channel: string, message: unknown) => { for (const fn of channels.get(channel) || []) setTimeout(() => fn(message), 10); };
  const subscribe: Subscribe = (channel, onMessage, onConnect) => {
    if (!channels.has(channel)) channels.set(channel, new Set());
    channels.get(channel)!.add(onMessage);
    setTimeout(() => onConnect?.(), 40);
    return () => { channels.get(channel)?.delete(onMessage); };
  };
  const server = new MockServer({ variants: o.variants, delay: o.delay, publish });
  const context: PlatformContext = {
    postId: 't3_dev',
    postData: o.postData || { kind: 'hub' },
    userId: o.loggedOut ? undefined : ME.id,
    username: o.loggedOut ? undefined : ME.name,
    subredditName: 'SlidingPuzzleChess',
  };
  const platform: Platform = {
    context,
    mode: () => (o.expandTo ? 'inline' : 'expanded'),
    expand(event) {
      if (!event.isTrusted && !(event as unknown as { devOk?: boolean }).devOk) console.warn('[dev] expand from an untrusted event: Reddit would refuse this');
      console.info('[dev] expand ->', localStorage.getItem('snpc.intent'));
      if (o.expandTo) location.assign(o.expandTo);
    },
    async share(opts) { devToast(`Share sheet: ${opts.text || opts.title || ''}`); },
    shareData: () => undefined,
    navigate(url) { devToast(`Reddit would ask before opening ${url}`); },
    toast: devToast,
    login() { devToast('Reddit would show its login prompt here'); },
  };
  return { api: server, platform, subscribe, now: () => Date.now(), server };
}

function devToast(text: string): void {
  let el = document.getElementById('dev-toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'dev-toast';
    el.setAttribute('role', 'status');
    el.style.cssText = 'position:fixed;left:50%;bottom:16px;transform:translateX(-50%);z-index:99;max-width:90vw;padding:8px 14px;border-radius:8px;background:#111;color:#fff;font:14px system-ui;opacity:0;transition:opacity .2s;pointer-events:none';
    document.body.appendChild(el);
  }
  el.textContent = text;
  el.style.opacity = '1';
  clearTimeout((el as unknown as { t?: number }).t);
  (el as unknown as { t?: number }).t = window.setTimeout(() => { el!.style.opacity = '0'; }, 2600);
}
