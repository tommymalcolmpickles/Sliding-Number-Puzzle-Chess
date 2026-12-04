// The bot thinks here, in a Web Worker, so the page stays responsive while it searches.
// It receives a position and a level, and posts back the action it chose.
//
// The Strong level's data is fetched only when it could matter: the opening book (small)
// at its first move, the queen and rook tables (0.7 MB) once seven or fewer pieces are left,
// the pawn table (4.3 MB) only once a pawn ending is close (five or fewer, with a pawn). If
// any can't be fetched, it simply searches.
import { chooseAction, LEVELS, setBook, haveBook } from './engine.js';
import { setTable, haveTable, TABLE_FILES } from './endgames.js';
import { RULESETS } from '../rules/record.js';

const TABLES_FROM = 7, PAWN_TABLE_FROM = 5; // pieces on the board, kings included
const loading = {};
let bookLoading = null;
// Where assets/ is: beside index.html, unless the page says otherwise (its host's asset base)
let assets = new URL('../../', import.meta.url);

function loadBook() {
  if (!bookLoading) {
    bookLoading = fetch(new URL('assets/book.json', assets))
      .then(r => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then(setBook)
      .catch(() => { bookLoading = null; });
  }
  return bookLoading;
}

async function fetchTable(file) {
  const res = await fetch(new URL(`assets/endgames/${file}`, assets));
  if (!res.ok) throw new Error(`${file}: ${res.status}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return bytes; // already unpacked on the way
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function loadTable(piece) {
  if (!loading[piece]) {
    loading[piece] = fetchTable(TABLE_FILES[piece]).then(bytes => setTable(piece, bytes))
      .catch(() => { loading[piece] = null; }); // try again later
  }
  return loading[piece];
}

// The tables this position could reach: none with many pieces left
function tablesFor(position) {
  const pieces = position.squares.filter(Boolean);
  if (pieces.length > TABLES_FROM) return [];
  const wanted = ['q', 'r'];
  if (pieces.length <= PAWN_TABLE_FROM && pieces.some(p => p.t === 'p')) wanted.push('p');
  return wanted.filter(piece => !haveTable(piece));
}

self.onmessage = async (event) => {
  const { id, position, level, exact, rulesId, history, assetBase } = event.data;
  if (assetBase) assets = new URL(assetBase, self.location.href);
  // An exact level (a level object, Bot.exact) has no book or tables, and thinks with no
  // clock and no chance (Bot.js EXACT, written out here so the worker needn't load Bot.js)
  const L = exact ? null : LEVELS[level];
  if (L && L.book && !haveBook() && position.fullmove <= 8) await loadBook();
  if (L && L.tables) await Promise.all(tablesFor(position).map(loadTable));
  const timing = exact ? { now: () => 0, random: () => 0 } : { now: () => performance.now() };
  const result = chooseAction(position, { level, rules: RULESETS[rulesId], history, ...timing });
  self.postMessage({ id, action: result && result.action, score: result ? result.score : 0, depth: result ? result.depth : 0 });
};
