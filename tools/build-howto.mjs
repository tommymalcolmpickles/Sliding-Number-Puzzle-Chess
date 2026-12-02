// Builds the in-game How to Play from README.md and RULES.md, so they never disagree.
//
//   npm run howto           rewrite the How to Play in index.html
//   npm run howto -- --check   only report whether index.html is up to date (exit 1 if not)
//
// It takes the README's guide (Learn to play: each topic folds, the first few start open),
// Using the game, Tips and "Endgames are different here", then the numbered rules from
// RULES.md. It converts the small part of Markdown they use into HTML, pictures included,
// and writes the result between the HOWTO markers in index.html.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const START = '<!-- HOWTO:START';
const END = '<!-- HOWTO:END -->';

// ---------- A small Markdown converter ----------

const escapeHtml = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const REPO = 'https://github.com/tommymalcolmpickles/Sliding-Number-Puzzle-Chess/blob/main/';
// How many of the guide's topics start open in the game; the rest fold away
const OPEN_TOPICS = 3;

function inline(text) {
  const codes = [];
  let s = text.replace(/`([^`]+)`/g, (_, c) => { codes.push(c); return `\u0000${codes.length - 1}\u0000`; });
  s = escapeHtml(s);
  // Links to the README become plain text here (its guide is in the dialog already); links to
  // the other documents go to them on GitHub; outside links open in a new tab
  s = s.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, t, url) => {
    if (url.startsWith('#') || /^README\.md(#|$)/.test(url)) return t;
    if (/^[\w-]+\.md(#|$)/.test(url)) url = REPO + url;
    return `<a href="${url}" target="_blank" rel="noopener noreferrer">${t}</a>`;
  });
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
    // A line of pictures: ![description](assets/guide/name.svg) ...
    if (/^(!\[[^\]]*\]\([^)]+\)\s*)+$/.test(line.trim())) {
      flush();
      const pics = [...line.matchAll(/!\[([^\]]*)\]\(([^)]+)\)/g)].map(([, alt, src]) => picture(src, alt));
      out.push(`<p class="guide-pics">${pics.join('')}</p>`);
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

// A picture, at its own size (read from the SVG) so the page doesn't jump as it loads
function picture(src, alt) {
  const svg = readFileSync(path.join(root, src), 'utf8');
  const w = svg.match(/<svg[^>]* width="(\d+)"/)[1], h = svg.match(/<svg[^>]* height="(\d+)"/)[1];
  return `<img src="${src}" alt="${escapeHtml(alt).replace(/"/g, '&quot;')}" width="${w}" height="${h}" loading="lazy">`;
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
  if (start < 0) throw new Error(`no "${heading}" section`);
  const level = heading.match(/^#+/)[0].length;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    const m = lines[i].match(/^(#+) /);
    if (m && m[1].length <= level) { end = i; break; }
  }
  return lines.slice(start + 1, end).join('\n').trim();
}

// ---------- Building the How to Play ----------

// A section's topics: the text before its first "### " heading, then each heading and its text
function topics(md) {
  const parts = md.split(/^### /m);
  return {
    intro: parts[0].trim(),
    topics: parts.slice(1).map(p => { const nl = p.indexOf('\n'); return [p.slice(0, nl).trim(), p.slice(nl + 1).trim()]; }),
  };
}

export function buildHowTo(readme, rules) {
  const learn = topics(section(readme, '## Learn to play'));
  // [title, Markdown, heading offset (### becomes h4 in the dialog), starts open]
  const parts = [
    ...learn.topics.map(([title, md], i) => [title, md, 1, i < OPEN_TOPICS]),
    ['Using the game', section(readme, '## Using the game'), 1, false],
    ['Tips', section(readme, '## Tips'), 1, false],
    ['Endgames are different here', section(readme, '## Endgames are different here'), 1, false],
    ['The full rules', section(rules, '# The full rules'), 2, false],
  ];
  let html = `${START} (made from README.md and RULES.md by tools/build-howto.mjs: edit those, then run npm run howto) -->\n`;
  html += `<p class="guide-intro">${inline(learn.intro)}</p>\n`;
  for (const [title, md, offset, open] of parts) {
    html += `<details class="rules-part"${open ? ' open' : ''}>\n<summary>${inline(title)}</summary>\n${blocks(md, offset)}\n</details>\n`;
  }
  return html + END;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const readme = readFileSync(path.join(root, 'README.md'), 'utf8');
  const rules = readFileSync(path.join(root, 'RULES.md'), 'utf8');
  const indexPath = path.join(root, 'index.html');
  const index = readFileSync(indexPath, 'utf8');
  const crlf = index.includes('\r\n');
  const text = index.replace(/\r\n/g, '\n');
  const a = text.indexOf(START), b = text.indexOf(END);
  if (a < 0 || b < 0) { console.error('index.html has no HOWTO markers'); process.exit(2); }
  const next = text.slice(0, a) + buildHowTo(readme, rules) + text.slice(b + END.length);
  if (process.argv.includes('--check')) {
    const same = next === text;
    console.log(same ? 'How to Play is up to date.' : 'How to Play is out of date: run npm run howto.');
    process.exit(same ? 0 : 1);
  }
  writeFileSync(indexPath, crlf ? next.replace(/\n/g, '\r\n') : next);
  console.log('How to Play rebuilt from README.md and RULES.md.');
}
