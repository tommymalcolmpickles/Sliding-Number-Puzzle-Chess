// The game settings both Play online and Play a friend ask for: live or correspondence, the
// time control, rated, and (for a friend) the colour. Remembers the last choice.
import type { Ctx, PlayPrefs } from '../index';
import { h, segmented } from '../ui';
import { CORR_CONTROLS, LIVE_CONTROLS, tcLong, tcText } from '../format';
import type { Mode, TimeControl } from '../types';

export interface PlayChoice { mode: Mode; tc: TimeControl; rated: boolean; color: PlayPrefs['color'] }

export function settingsForm(ctx: Ctx, opts: { color?: boolean; onChange?(c: PlayChoice): void } = {}): { el: HTMLElement; value(): PlayChoice } {
  const p = ctx.prefs;
  const choice: PlayChoice = { mode: p.mode, tc: p.mode === 'live' ? p.live : p.corr, rated: p.rated, color: p.color };
  const el = h('div', { class: 'hub-form' });
  const tcHost = h('div', { class: 'hub-field' });
  const changed = () => {
    ctx.savePrefs({ mode: choice.mode, rated: choice.rated, color: choice.color, ...(choice.mode === 'live' ? { live: choice.tc } : { corr: choice.tc }) });
    opts.onChange?.({ ...choice });
  };

  const tcLabel = h('span', { class: 'hub-field-label', id: 'tc-' + Math.random().toString(36).slice(2, 7) });
  function drawTc(): void {
    const list = (choice.mode === 'live' ? LIVE_CONTROLS : CORR_CONTROLS) as readonly TimeControl[];
    if (!list.includes(choice.tc)) choice.tc = choice.mode === 'live' ? ctx.prefs.live : ctx.prefs.corr;
    if (!list.includes(choice.tc)) choice.tc = list[1] || list[0];
    tcLabel.textContent = choice.mode === 'live' ? 'Time: minutes + seconds a move' : 'Time for each move';
    const seg = segmented('Time control', list.map(tc => ({ value: tc, text: tcText(tc) })), choice.tc, v => { choice.tc = v; hint.textContent = tcLong(v); changed(); });
    seg.classList.add('hub-chips');
    hint.textContent = tcLong(choice.tc);
    tcHost.replaceChildren(tcLabel, seg, hint);
  }
  const hint = h('span', { class: 'hub-field-hint' });

  el.append(
    h('div', { class: 'hub-field' },
      h('span', { class: 'hub-field-label' }, 'Kind of game'),
      segmented<Mode>('Kind of game', [{ value: 'live', text: 'Live' }, { value: 'corr', text: 'Correspondence' }], choice.mode, v => {
        choice.mode = v;
        choice.tc = v === 'live' ? ctx.prefs.live : ctx.prefs.corr;
        drawTc();
        changed();
      })),
    tcHost);
  drawTc();

  if (opts.color) {
    el.append(h('div', { class: 'hub-field' },
      h('span', { class: 'hub-field-label' }, 'You play'),
      segmented<PlayChoice['color']>('Your colour', [{ value: 'w', text: 'White' }, { value: 'random', text: 'Random' }, { value: 'b', text: 'Black' }], choice.color, v => { choice.color = v; changed(); })));
  }

  const rated = h('input', { type: 'checkbox' }) as HTMLInputElement;
  rated.checked = choice.rated;
  rated.addEventListener('change', () => { choice.rated = rated.checked; changed(); });
  el.append(h('label', { class: 'setting hub-setting' },
    h('span', {}, h('span', { class: 'hub-setting-name' }, 'Rated'), h('span', { class: 'hub-field-hint' }, 'Changes your rating for this kind of game')),
    rated));

  return { el, value: () => ({ ...choice }) };
}
