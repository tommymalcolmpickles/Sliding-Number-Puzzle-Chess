// The static site's start: the game on the open web (js/platform/web.js). Everything else
// about starting is shared with other hosts, in js/boot.js.
import { bootGame, whenReady } from './boot.js';

whenReady(() => {
  const game = bootGame();
  if (game) window.game = game; // handy for debugging in the browser console
});
