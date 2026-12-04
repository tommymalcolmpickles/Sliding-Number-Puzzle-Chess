// Storage that lives only as long as the page: for tests, and for hosts whose real storage
// is elsewhere (the Reddit app keeps a player's settings and progress on its server, and
// wipes the browser's own storage with every new version). Never touches localStorage.
import { definePlatform } from './platform.js';

/** A key-value store in memory, with the same face as the web storage. `initial`: { key: value }. */
export function createMemoryStorage(initial = {}) {
  const m = new Map(Object.entries(initial).map(([k, v]) => [k, String(v)]));
  return {
    get: key => (m.has(key) ? m.get(key) : null),
    set: (key, value) => { m.set(key, String(value)); },
    remove: key => { m.delete(key); },
    keys: () => [...m.keys()],
    /** Everything stored, as a plain object (to send to a server, or to check in a test). */
    dump: () => Object.fromEntries(m),
  };
}

/**
 * A whole platform kept in memory: storage as above, links to an example address, nothing
 * opened or copied for real. `overrides` replace any member (see README.md).
 */
export function createMemoryPlatform(overrides = {}) {
  const copied = [];
  const opened = [];
  const platform = definePlatform({
    id: 'memory',
    storage: createMemoryStorage(),
    colorScheme: () => null,
    links: { page: 'https://example.test/', gameLink: code => `https://example.test/#g=${code}`, issues: 'https://example.test/issues/new', footer: null },
    openExternal: url => { opened.push(url); },
    copy: async text => { copied.push(text); return true; },
    ...overrides,
  });
  platform.copied = copied;
  platform.opened = opened;
  return platform;
}
