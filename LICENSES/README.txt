Third-party assets in this game
===============================

Sounds (assets/sounds/*.wav)
----------------------------
By Kenney (https://kenney.nl), released under Creative Commons Zero (CC0 1.0):
https://creativecommons.org/publicdomain/zero/1.0/

The twelve files were converted from Kenney's originals by tools/convert-sounds.mjs
(leading silence removed, tail trimmed, mono WAV):

  move-1.wav     Impact Sounds: impactWood_light_000.ogg
  move-2.wav     Impact Sounds: impactWood_light_002.ogg
  capture-1.wav  RPG Audio: bookPlace1.ogg
  capture-2.wav  RPG Audio: bookPlace2.ogg
  capture-3.wav  RPG Audio: bookPlace3.ogg
  check.wav      Interface Sounds: glass_002.ogg
  slide.wav      Foley Sounds: platesslide1.ogg
  land.wav       Casino Audio: chip-lay-3.ogg
  refuse.wav     Interface Sounds: error_004.ogg
  prompt.wav     Interface Sounds: question_002.ogg
  end.wav        Music Jingles (Pizzicato): jingles-pizzicato_14.ogg
  click.wav      Interface Sounds: toggle_002.ogg
  reveal.wav     Interface Sounds: maximize_006.ogg

CC0 asks for nothing. The credit is a courtesy. Kenney does not endorse this game.

Chess pieces (assets/pieces/standard/*.svg)
-------------------------------------------
The "Cburnett" set by Colin M.L. Burnett, used under the BSD licence: see
cburnett-BSD.txt. The piece symbols in index.html are built from these files by
tools/build-pieces.mjs.

Bold chess pieces (assets/pieces/bold/*.svg)
--------------------------------------------
Made from the six chess silhouettes in "Board Game Icons" (1.1) by Kenney
(https://kenney.nl), released under Creative Commons Zero (CC0 1.0):
https://creativecommons.org/publicdomain/zero/1.0/
tools/import-kenney-pieces.mjs scales them, puts them on a common base line and
colours them (white with a dark outline, near-black with a light outline).
CC0 asks for nothing. The credit is a courtesy. Kenney does not endorse this game.

Icons (assets/icons/*.svg)
--------------------------
Material Symbols (Rounded) by Google, from
https://github.com/google/material-design-icons, under the Apache License 2.0:
see material-symbols-Apache-2.0.txt. The files are unchanged; tools/build-pieces.mjs
copies them into index.html as symbols.

The idea
--------
The game is based on xkcd #3139 "Chess Variant" by Randall Munroe
(https://xkcd.com/3139/). It is an unofficial fan project, not affiliated with
xkcd, and contains none of the comic's artwork or text.

Everything else
---------------
All other code, text and artwork: see LICENSE (all rights reserved).
