// Where the game keeps things: a thin front for the host platform's storage (js/platform/).
// Each Game keeps its platform's storage as game.storage and passes it on; this front is for
// code that runs without a Game (the archive's own tests, tools), and it is the web's
// storage unless a host says otherwise with useStorage().
import { webStorage } from './platform/web.js';

let backend = webStorage;

/** Makes `s` (a platform's storage: get, set, remove, keys) the one this front uses. */
export function useStorage(s) { backend = s || webStorage; }

export const storage = {
  get: key => backend.get(key),
  set: (key, value) => backend.set(key, value),
  remove: key => backend.remove(key),
  keys: () => (typeof backend.keys === 'function' ? backend.keys() : []),
};
