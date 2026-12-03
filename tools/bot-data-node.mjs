// Loads the bot's data in Node (the tests and the self-play lab): the endgame tables from
// assets/endgames/ and the opening book from assets/book.json. The page fetches them instead
// (js/bot/worker.js).
import { readFileSync, existsSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { setTable, TABLE_FILES } from '../js/bot/endgames.js';
import { setBook } from '../js/bot/engine.js';

const asset = name => new URL(`../assets/${name}`, import.meta.url);

export function loadEndgames() {
  for (const [piece, file] of Object.entries(TABLE_FILES)) {
    setTable(piece, new Uint8Array(gunzipSync(readFileSync(asset(`endgames/${file}`)))));
  }
}

export function loadBook() {
  if (existsSync(asset('book.json'))) setBook(JSON.parse(readFileSync(asset('book.json'), 'utf8')));
}

export function loadBotData() { loadEndgames(); loadBook(); }
