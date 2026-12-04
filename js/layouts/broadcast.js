// Broadcast: like the on-screen graphics of a televised chess event. Stylesheet
// assets/layouts/broadcast.css, sounds assets/sounds/broadcast/.
export default {
  id: 'broadcast',
  name: 'Broadcast',
  about: 'Dark and bold, like chess on TV, with player nameplates.',
  themeColor: '#0e1013',
  swatch: { page: '#0e1013', panel: '#e8392f', light: '#ebe7d9', dark: '#5a876d' },
  board: {
    light: '#ebe7d9', dark: '#5a876d', gap: '#0e1013', gapInk: '#5c6470', caption: '#111317',
    blue: '#2a78e4', red: '#e8392f', grey: '#9aa0aa',
    tints: { normal: { last: 'rgba(255,190,40,.5)', select: 'rgba(42,120,228,.5)', dot: 'rgba(10,14,18,.32)', trace: 'rgba(255,184,28,.95)', traceArrow: 'rgba(255,184,28,.5)' } },
  },
  sounds: 'broadcast',
};
