// The bot thinks here, in a Web Worker, so the page stays responsive while it searches.
// It receives a position and a level, and posts back the action it chose.
//
// The Strong level's data is fetched only when it could matter: the opening book (small)
// at its first move, the endgame tables once few pieces are left. If either can't be
// fetched, it simply searches.
import { chooseAction, LEVELS, setBook, haveBook } from './engine.js';
import { setTable, haveTables, TABLE_FILES } from './endgames.js';
import { RULESETS } from '../rules/record.js';

const TABLES_FROM = 7; // pieces on the board, kings included
let loading = null, bookLoading = null;

function loadBook() {
  if (!bookLoading) {
    bookLoading = fetch(new URL('../../assets/book.json', import.meta.url))
      .then(r => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then(setBook)
      .catch(() => { bookLoading = null; });
  }
  return bookLoading;
}

async function fetchTable(file) {
  const res = await fetch(new URL(`../../assets/endgames/${file}`, import.meta.url));
  if (!res.ok) throw new Error(`${file}: ${res.status}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return bytes; // already unpacked on the way
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function loadTables() {
  if (!loading) {
    loading = Promise.all(Object.entries(TABLE_FILES).map(async ([piece, file]) => setTable(piece, await fetchTable(file))))
      .catch(() => { loading = null; }); // try again later
  }
  return loading;
}

self.onmessage = async (event) => {
  const { id, position, level, rulesId, history } = event.data;
  const L = LEVELS[level];
  if (L && L.book && !haveBook() && position.fullmove <= 8) await loadBook();
  if (L && L.tables && !haveTables() && position.squares.filter(Boolean).length <= TABLES_FROM) await loadTables();
  const result = chooseAction(position, { level, rules: RULESETS[rulesId], history, now: () => performance.now() });
  self.postMessage({ id, action: result && result.action, score: result ? result.score : 0, depth: result ? result.depth : 0 });
};
