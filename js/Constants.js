export const SIZE = 800;
export const N = 8;
export const SQ = SIZE / N;
export const SECTION = 2;
export const MAX_HISTORY = 50;
// How long a slide takes, in milliseconds: a quick push, a little longer for each extra block
export function slideDuration(blocks) { return 320 + 60 * (Math.max(1, blocks) - 1); }
export const GLYPH = { w: { k: '♔', q: '♕', r: '♖', b: '♗', n: '♘', p: '♙' }, b: { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' } };
export const FILES = 'abcdefgh';
// The version shown in the footer and written into copied game records
export const VERSION = '1.3.0';
// The name written into game records for the standard rules (the comic's rules, multi-slide and
// line ko). Records from v1.2 and earlier say "canon-ko": the same rules with exact ko.
export const RULES_ID = 'line-ko';
export const RANKS = '87654321';

export function clone(o, depth = 0, maxDepth = 50) {
  if (depth > maxDepth) {
    return o;
  }
  if (o === null || o === undefined) return o;
  if (o instanceof Map) return new Map(o);
  if (Array.isArray(o)) {
    // Optimize for arrays of primitives
    if (o.every(item => typeof item === 'number' || typeof item === 'string' || item === null)) {
      return [...o]; // Shallow copy for arrays of primitives
    }
    return o.map(item => clone(item, depth + 1, maxDepth));
  }
  if (o && typeof o === 'object') {
    // Optimize for piece objects { t, c, moved }
    if ('t' in o && 'c' in o && 'moved' in o && Object.keys(o).length === 3) {
      return { ...o };
    }
    const result = {};
    for (const key in o) {
      if (Object.prototype.hasOwnProperty.call(o, key)) {
        result[key] = clone(o[key], depth + 1, maxDepth);
      }
    }
    return result;
  }
  return o;
}

export function secIndex(sr, sc) { return sr * 4 + sc + 1; }
// A block (2x2 section) is named by its lower-left square from White's side: a1, c1 ... g7
export function blockName(sr, sc) { return FILES[sc * 2] + (7 - sr * 2); }
export function squareToSection(r, c) { return { sr: Math.floor(r / SECTION), sc: Math.floor(c / SECTION) }; }
export function sqName(r, c) { return FILES[c] + RANKS[r]; }
export function inBounds(r, c) { return r >= 0 && r < 8 && c >= 0 && c < 8; }
export function opponent(c) { return c === 'w' ? 'b' : 'w'; }

export function ordinal(n) {
  if (n % 10 === 1 && n % 100 !== 11) return n + 'st';
  if (n % 10 === 2 && n % 100 !== 12) return n + 'nd';
  if (n % 10 === 3 && n % 100 !== 13) return n + 'rd';
  return n + 'th';
}

export function getVar(name) {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  if (!value) {
    const defaults = {
      '--light': '#f0d9b5',
      '--dark': '#b58863',
      '--grid': '#222',
      '--accent': '#63b3ed',
      '--danger': '#e53e3e'
    };
    return defaults[name] || '#000000';
  }
  return value;
}