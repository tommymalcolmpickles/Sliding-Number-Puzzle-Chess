// Small DOM helpers for the hub: build elements, buttons with icons, segmented choices.
import { icon } from '../splash/icons';

type Attrs = Record<string, string | number | boolean | undefined | null | ((e: Event) => void)>;
type Child = Node | string | null | undefined | false;

/** An element: h('div', { class: 'x', onclick: fn, 'aria-label': '...' }, 'text', child) */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (typeof v === 'function') el.addEventListener(k.replace(/^on/, ''), v as EventListener);
    else if (k === 'class') el.className = String(v);
    else if (k === 'html') el.innerHTML = String(v);
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, String(v));
  }
  for (const c of children) if (c !== null && c !== undefined && c !== false) el.append(c);
  return el;
}

/** An icon as an element */
export function ic(path: string, cls = 'hub-ic'): Element {
  const t = document.createElement('template');
  t.innerHTML = icon(path, cls);
  return t.content.firstChild as Element;
}

export interface BtnOpts { primary?: boolean; icon?: string; cls?: string; label?: string; disabled?: boolean; sub?: string }

/** A button in the game's own style (.btn / .btn-primary), so each layout dresses it */
export function btn(text: string, onClick: (e: MouseEvent) => void, o: BtnOpts = {}): HTMLButtonElement {
  const b = h('button', {
    type: 'button',
    class: ['btn', o.primary ? 'btn-primary' : '', o.cls || ''].filter(Boolean).join(' '),
    'aria-label': o.label,
    disabled: o.disabled,
  });
  if (o.icon) b.append(ic(o.icon));
  const words = h('span', { class: 'hub-btn-words' }, h('span', { class: 'hub-btn-text' }, text));
  if (o.sub) words.append(h('span', { class: 'hub-btn-sub' }, o.sub));
  b.append(words);
  b.addEventListener('click', e => onClick(e as MouseEvent));
  return b;
}

/** Runs an async button action once at a time, the button disabled meanwhile */
export async function busy<T>(button: HTMLButtonElement | null, work: () => Promise<T>): Promise<T | undefined> {
  if (button?.disabled) return undefined;
  if (button) { button.disabled = true; button.setAttribute('aria-busy', 'true'); }
  try { return await work(); } finally {
    if (button) { button.disabled = false; button.removeAttribute('aria-busy'); }
  }
}

/** A row of choices, one pressed at a time (aria-pressed buttons in a labelled group) */
export function segmented<T extends string>(label: string, options: { value: T; text: string }[], value: T, onChange: (v: T) => void): HTMLElement {
  const group = h('div', { class: 'hub-seg', role: 'group', 'aria-label': label });
  const buttons = options.map(o => {
    const b = h('button', { type: 'button', class: 'btn hub-seg-btn', 'aria-pressed': String(o.value === value) }, o.text);
    b.addEventListener('click', () => {
      for (const x of buttons) x.setAttribute('aria-pressed', String(x === b));
      onChange(o.value);
    });
    return b;
  });
  group.append(...buttons);
  return group;
}

/** A section in the game's card style, with a heading */
export function card(title: string | null, cls = '', ...children: Child[]): HTMLElement {
  const id = title ? 'h' + Math.random().toString(36).slice(2, 8) : undefined;
  return h('section', { class: `card hub-card ${cls}`.trim(), 'aria-labelledby': id },
    title ? h('h3', { id }, title) : null, ...children);
}

/** A line saying the list is loading or empty, or what went wrong */
export function note(text: string, cls = ''): HTMLElement {
  return h('p', { class: `hub-note ${cls}`.trim() }, text);
}

export function clear(el: Element): void { el.replaceChildren(); }
