// Focus: distraction-free. Stylesheet assets/layouts/focus.css, sounds assets/sounds/focus/.
export default {
  id: 'focus',
  name: 'Focus',
  about: 'Quiet and dark, with the board as large as the screen allows.',
  themeColor: '#1c1b19',
  swatch: { page: '#1c1b19', panel: '#2b2a27', light: '#d8d4c8', dark: '#93a08c' },
  // Soft stone and sage, a calm dark gap, muted arrows and highlights
  board: {
    light: '#d8d4c8', dark: '#93a08c', gap: '#2b2a27', gapInk: '#7a766d', caption: '#1c1b19',
    blue: '#4f7da3', red: '#c0574b', grey: '#a29d92',
    tints: { normal: { last: 'rgba(226,198,118,.42)', select: 'rgba(72,108,74,.5)', dot: 'rgba(34,42,33,.34)', trace: 'rgba(79,125,163,.9)', traceArrow: 'rgba(79,125,163,.4)' } },
  },
  sounds: 'focus',
  // Soft sounds, played quieter still
  volume: 0.75,
};
