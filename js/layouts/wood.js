// Wood & felt: a club set on a baize table. Stylesheet assets/layouts/wood.css, sounds assets/sounds/wood/.
export default {
  id: 'wood',
  name: 'Wood & felt',
  about: 'A wooden board on green baize, with a score card beside it.',
  themeColor: '#163a29',
  swatch: { page: '#1b4632', panel: '#f6efdf', light: '#ecd5ab', dark: '#a06d45' },
  board: {
    light: '#ecd5ab', dark: '#a06d45', gap: '#2a1e16', gapInk: '#a98c69', caption: '#2a1e16',
    blue: '#2c65c4', red: '#b8322a', grey: '#9c8f7e',
    tints: { normal: { last: 'rgba(224,176,64,.46)', select: 'rgba(32,108,70,.52)', dot: 'rgba(42,24,10,.34)', trace: 'rgba(28,94,60,.92)', traceArrow: 'rgba(28,94,60,.40)' } },
  },
  sounds: 'wood',
};
