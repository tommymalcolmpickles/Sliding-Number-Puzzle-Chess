// Small shared values for the page code. (The rules have their own, in js/rules/core.js.)
export const N = 8;
export const FILES = 'abcdefgh';
export const RANKS = '87654321';
// The version shown in the footer and written into copied game records
export const VERSION = '1.10.0';
// How long a slide takes, in milliseconds: a quick push, a little longer for each extra block
export function slideDuration(blocks) { return 320 + 60 * (Math.max(1, blocks) - 1); }
// The block (2×2 section) a square belongs to, as its row and column among the blocks
export function squareToSection(r, c) { return { sr: Math.floor(r / 2), sc: Math.floor(c / 2) }; }
export function sqName(r, c) { return FILES[c] + RANKS[r]; }
