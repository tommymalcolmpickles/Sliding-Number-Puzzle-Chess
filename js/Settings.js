// The player's preferences, saved by the host (in this browser, on the web). Rules never
// live here: they change the game and are written into its record, so they belong to the
// New game card.
import { storage as defaultStorage } from './Storage.js';

// 'auto' means "whatever suits this device": see animation and confirmSlides below.
const DEFAULTS = {
  layout: 'classic',        // the look: js/Layouts.js (a new player's follows the device: see Game)
  pieceSet: 'standard',     // 'standard' (Cburnett) | 'bold' (Kenney: solid shapes, for small screens and low vision)
  sound: true,
  animation: 'auto',       // 'normal' | 'fast' | 'off'; auto = off if the device asks for reduced motion, else normal
  confirmSlides: 'auto',   // 'multi' | 'all' | 'off'; auto = multi on a touch screen, off with a mouse
  blockNames: false,       // show every block's name (the gap always shows its own)
  rights: false,           // mark kings and rooks that may still castle, and pawns that may still double-step
  seams: false,            // faint lines between the blocks
  highContrast: false,     // stronger highlights
  takebacks: false,        // allow Take back
};

function media(query) {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(query).matches;
}

export class Settings {
  /**
   * storage: where settings are kept (a platform's storage).
   * layout: the layout for a player who has never chosen one (default Classic).
   */
  constructor(storage = defaultStorage, { layout = DEFAULTS.layout } = {}) {
    this.storage = storage;
    this.values = { ...DEFAULTS, layout };
    this.layoutChosen = false; // true once a layout is saved (chosen, or fixed at the first visit)
    try {
      const saved = JSON.parse(storage.get('settings') || '{}');
      for (const key of Object.keys(DEFAULTS)) if (typeof saved[key] === typeof DEFAULTS[key]) this.values[key] = saved[key];
      this.layoutChosen = typeof saved.layout === 'string';
    } catch (e) { /* damaged settings: use the defaults */ }
  }

  /** The value in use, with 'auto' already turned into a real choice. */
  get(key) {
    const v = this.values[key];
    if (key === 'animation' && v === 'auto') return media('(prefers-reduced-motion: reduce)') ? 'off' : 'normal';
    if (key === 'confirmSlides' && v === 'auto') return media('(pointer: coarse)') ? 'multi' : 'off';
    if (key === 'pieceSet' && !['standard', 'bold'].includes(v)) return 'standard';
    return v;
  }

  set(key, value) {
    if (!(key in DEFAULTS)) return;
    this.values[key] = value;
    if (key === 'layout') this.layoutChosen = true;
    this.storage.set('settings', JSON.stringify(this.values));
  }

  /** How long animations run: 1 (normal), 0.5 (fast) or 0 (off). */
  get speed() { return { normal: 1, fast: 0.5, off: 0 }[this.get('animation')]; }
}
