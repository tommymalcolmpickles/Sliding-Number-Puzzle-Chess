// Builds the in-game How to Play from README.md, so the two never disagree.
//
//   npm run howto           rewrite the How to Play in index.html
//   npm run howto -- --check   only report whether index.html is up to date (exit 1 if not)
//
// It takes the README's Quick start, Rules, How to play, Tips and "Endgames are different
// here" sections, converts the small part of Markdown they use into HTML, adds a diagram to
// each quick-start step, and writes the result between the HOWTO markers in index.html.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const START = '<!-- HOWTO:START';
const END = '<!-- HOWTO:END -->';

// ---------- A small Markdown converter ----------

const escapeHtml = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function inline(text) {
  const codes = [];
  let s = text.replace(/`([^`]+)`/g, (_, c) => { codes.push(c); return `\u0000${codes.length - 1}\u0000`; });
  s = escapeHtml(s);
  // Links within the README become plain text here; outside links open in a new tab
  s = s.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, t, url) => url.startsWith('#') ? t : `<a href="${url}" target="_blank" rel="noopener noreferrer">${t}</a>`);
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/(^|[^*\w])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>');
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${escapeHtml(codes[Number(i)])}</code>`);
}

function blocks(markdown, headingOffset) {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const out = [];
  let para = [];
  const flush = () => { if (para.length) { out.push(`<p>${inline(para.join(' '))}</p>`); para = []; } };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim() || line.trim() === '---') { flush(); continue; }
    if (line.startsWith('```')) {
      flush();
      const code = [];
      for (i++; i < lines.length && !lines[i].startsWith('```'); i++) code.push(lines[i]);
      out.push(`<pre><code>${escapeHtml(code.join('\n'))}</code></pre>`);
      continue;
    }
    const h = line.match(/^(#{1,4}) (.*)$/);
    if (h) { flush(); const n = Math.min(6, h[1].length + headingOffset); out.push(`<h${n}>${inline(h[2])}</h${n}>`); continue; }
    if (line.startsWith('|')) {
      flush();
      const rows = [];
      for (; i < lines.length && lines[i].startsWith('|'); i++) rows.push(lines[i]);
      i--;
      const cells = r => r.replace(/^\||\|$/g, '').split('|').map(c => c.trim());
      const head = cells(rows[0]).map(c => `<th>${inline(c)}</th>`).join('');
      const body = rows.slice(2).map(r => `<tr>${cells(r).map(c => `<td>${inline(c)}</td>`).join('')}</tr>`).join('\n');
      out.push(`<table>\n<thead><tr>${head}</tr></thead>\n<tbody>\n${body}\n</tbody>\n</table>`);
      continue;
    }
    if (/^\s*([-*]|\d+\.) /.test(line)) {
      flush();
      const items = [];
      for (; i < lines.length && /^\s*([-*]|\d+\.) /.test(lines[i]); i++) {
        const m = lines[i].match(/^(\s*)([-*]|\d+\.) (.*)$/);
        items.push({ depth: Math.floor(m[1].length / 2), ordered: /\d/.test(m[2]), text: m[3] });
      }
      i--;
      out.push(list(items));
      continue;
    }
    para.push(line.trim());
  }
  flush();
  return out.join('\n');
}

// Nested lists from items with a depth (0, 1, ...)
function list(items, depth = 0) {
  const tag = items[0].ordered ? 'ol' : 'ul';
  let html = `<${tag}>`;
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (item.depth > depth) continue;
    const children = [];
    for (let j = i + 1; j < items.length && items[j].depth > depth; j++) children.push(items[j]);
    html += `<li>${inline(item.text)}${children.length ? list(children, depth + 1) : ''}</li>`;
  }
  return html + `</${tag}>`;
}

// ---------- The README's sections ----------

function section(readme, heading) {
  const lines = readme.replace(/\r\n/g, '\n').split('\n');
  const start = lines.findIndex(l => l === heading);
  if (start < 0) throw new Error(`README has no "${heading}" section`);
  const level = heading.match(/^#+/)[0].length;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    const m = lines[i].match(/^(#+) /);
    if (m && m[1].length <= level) { end = i; break; }
  }
  return lines.slice(start + 1, end).join('\n').trim();
}

// ---------- Diagrams for the quick start ----------

// A 4×4 map of blocks. opts: gap [row, col]; arrow { from: [r, c], to: [r, c] };
// marked blocks (outlined); barred blocks (⊘).
function diagram({ gap, arrow, marked = [], barred = [], label }) {
  const S = 22, P = 2, size = 4 * S + 2 * P;
  let svg = `<svg class="qs-diagram" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" role="img" aria-label="${label}">`;
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      const x = P + c * S, y = P + r * S;
      const isGap = gap[0] === r && gap[1] === c;
      svg += `<rect x="${x + 1}" y="${y + 1}" width="${S - 2}" height="${S - 2}" rx="2" class="${isGap ? 'qs-gap' : (r + c) % 2 ? 'qs-dark' : 'qs-light'}"/>`;
      if (marked.some(([mr, mc]) => mr === r && mc === c)) svg += `<rect x="${x + 2}" y="${y + 2}" width="${S - 4}" height="${S - 4}" rx="2" class="qs-mark"/>`;
      if (barred.some(([br, bc]) => br === r && bc === c)) svg += `<text x="${x + S / 2}" y="${y + S / 2}" class="qs-bar">⊘</text>`;
    }
  }
  if (arrow) {
    const cx = ([r, c]) => [P + c * S + S / 2, P + r * S + S / 2];
    const [x1, y1] = cx(arrow.from), [x2, y2] = cx(arrow.to);
    const dx = Math.sign(x2 - x1), dy = Math.sign(y2 - y1);
    const tx = x2 - dx * 4, ty = y2 - dy * 4;
    svg += `<line x1="${x1}" y1="${y1}" x2="${tx}" y2="${ty}" class="qs-arrow"/>`;
    svg += `<polygon points="${tx + dx * 5},${ty + dy * 5} ${tx - dy * 4},${ty + dx * 4} ${tx + dy * 4},${ty - dx * 4}" class="qs-head"/>`;
  }
  return svg + '</svg>';
}

const DIAGRAMS = [
  null,
  diagram({ gap: [2, 2], arrow: { from: [1, 2], to: [2, 2] }, marked: [[1, 2]], label: 'A single slide: the block above the gap moves down into it' }),
  diagram({ gap: [2, 2], arrow: { from: [0, 2], to: [2, 2] }, marked: [[0, 2], [1, 2]], label: 'A multi-slide: a block two away pushes the whole line into the gap' }),
  diagram({ gap: [1, 2], marked: [[2, 2]], barred: [[2, 2], [3, 2]], label: 'After a slide down, pushing those blocks back up is barred for one turn' }),
];

// ---------- Building the How to Play ----------

export function buildHowTo(readme) {
  const quick = section(readme, '## Quick start');
  const steps = quick.split('\n').filter(l => /^\d+\. /.test(l)).map(l => l.replace(/^\d+\. /, ''));
  const lineage = quick.split('\n').filter(l => l && !/^\d+\. /.test(l)).join(' ');
  const parts = [
    ['Full rules', section(readme, '# Rules')],
    ['Using the game', section(readme, '# How to play')],
    ['Tips', section(readme, '# Tips')],
    ['Endgames are different here', section(readme, '# Endgames are different here')],
  ];
  let html = `${START} (made from README.md by tools/build-howto.mjs: edit the README, then run npm run howto) -->\n`;
  html += `<div class="quick-start">\n<h3>Quick start</h3>\n<ol class="quick-steps">\n`;
  steps.forEach((s, i) => { html += `<li><span>${inline(s)}</span>${DIAGRAMS[i] || ''}</li>\n`; });
  html += `</ol>\n<p class="lineage">${inline(lineage)}</p>\n</div>\n`;
  for (const [title, md] of parts) {
    html += `<details class="rules-part">\n<summary>${title}</summary>\n${blocks(md, 2)}\n</details>\n`;
  }
  return html + END;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const readme = readFileSync(path.join(root, 'README.md'), 'utf8');
  const indexPath = path.join(root, 'index.html');
  const index = readFileSync(indexPath, 'utf8');
  const crlf = index.includes('\r\n');
  const text = index.replace(/\r\n/g, '\n');
  const a = text.indexOf(START), b = text.indexOf(END);
  if (a < 0 || b < 0) { console.error('index.html has no HOWTO markers'); process.exit(2); }
  const next = text.slice(0, a) + buildHowTo(readme) + text.slice(b + END.length);
  if (process.argv.includes('--check')) {
    const same = next === text;
    console.log(same ? 'How to Play is up to date.' : 'How to Play is out of date: run npm run howto.');
    process.exit(same ? 0 : 1);
  }
  writeFileSync(indexPath, crlf ? next.replace(/\n/g, '\r\n') : next);
  console.log('How to Play rebuilt from README.md.');
}
