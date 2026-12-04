// Runs in the page's head, before anything is drawn: a plain script, not a module, so it
// runs at once. It puts the chosen layout's stylesheet in place, so the page never flashes
// the Classic look, and keeps the page hidden (html[data-layout-loading], chess.css) until
// that sheet has loaded, failed, or taken too long. It is a file rather than a script in
// index.html because hosts that forbid inline scripts (the Reddit app) can still run it.
//
// The layout: the saved one; else, for a new player (nothing saved under "snpc." yet), the
// one the device suggests (Studio for light, Midnight glass for dark); else Classic. This is
// the rule of firstLayout() in js/Layouts.js, written again here because a module would run
// too late. Change both together (tests/platform.test.mjs checks they agree).
(function () {
  var WAIT_MS = 1500; // the longest the page stays hidden waiting for the sheet
  // While it waits, the page shows only the layout's own page colour (its themeColor in
  // js/layouts/<id>.js), not Classic's near-black
  var PAGE = { studio: '#f3f4f6', wood: '#163a29', midnight: '#080c20', broadcast: '#0e1013', focus: '#1c1b19' };
  var root = document.documentElement;

  function chosen() {
    var store = null;
    try { store = window.localStorage; } catch (e) { store = null; }
    var visited = false;
    if (store) {
      try {
        var saved = JSON.parse(store.getItem('snpc.settings') || '{}');
        if (saved && typeof saved.layout === 'string') return saved.layout;
        for (var i = 0; i < store.length; i++) if (String(store.key(i)).indexOf('snpc.') === 0) { visited = true; break; }
      } catch (e) { return 'classic'; } // damaged settings: Classic, as the game itself reads them
    }
    if (visited) return 'classic';
    try {
      if (window.matchMedia('(prefers-color-scheme: dark)').matches) return 'midnight';
      if (window.matchMedia('(prefers-color-scheme: light)').matches) return 'studio';
    } catch (e) { /* the preference can't be read */ }
    return 'classic';
  }

  var layout = chosen();
  if (!layout || layout === 'classic' || !/^[a-z]+$/.test(layout)) return;
  root.setAttribute('data-layout', layout);
  root.setAttribute('data-layout-loading', '');
  if (PAGE[layout]) root.style.backgroundColor = PAGE[layout];
  var shown = false;
  function show() {
    if (shown) return;
    shown = true;
    root.removeAttribute('data-layout-loading');
    root.style.removeProperty('background-color');
  }
  // The stylesheets sit beside index.html: assets/ is two folders up from this file
  var here = document.currentScript && document.currentScript.src;
  var link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = here ? new URL('../../assets/layouts/' + layout + '.css', here).href : 'assets/layouts/' + layout + '.css';
  link.setAttribute('data-layout-sheet', layout);
  link.onload = show;
  link.onerror = show;
  setTimeout(show, WAIT_MS);
  document.head.appendChild(link);
})();
