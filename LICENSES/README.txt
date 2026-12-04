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

Studio layout sounds (assets/sounds/studio/*.wav)
-------------------------------------------------
Also by Kenney, CC0 1.0, all from Interface Sounds, converted the same way
(node tools/convert-sounds.mjs --set studio):

  move-1.wav     drop_001.ogg          check.wav   glass_004.ogg
  move-2.wav     drop_002.ogg          slide.wav   scroll_002.ogg
  capture-1.wav  drop_003.ogg          land.wav    switch_004.ogg
  capture-2.wav  drop_004.ogg          refuse.wav  error_006.ogg
  capture-3.wav  drop_003.ogg          prompt.wav  question_004.ogg
  end.wav        confirmation_004.ogg  click.wav   tick_002.ogg
  reveal.wav     maximize_004.ogg

Wood & felt layout sounds (assets/sounds/wood/*.wav)
----------------------------------------------------
By Kenney, CC0 1.0 (node tools/convert-sounds.mjs --set wood):

  move-1.wav     Impact Sounds: impactWood_medium_000.ogg
  move-2.wav     Impact Sounds: impactWood_medium_003.ogg
  capture-1.wav  Impact Sounds: impactWood_heavy_000.ogg
  capture-2.wav  Impact Sounds: impactWood_heavy_002.ogg
  capture-3.wav  Impact Sounds: impactWood_heavy_004.ogg
  check.wav      Interface Sounds: glass_003.ogg
  slide.wav      Casino Audio: card-shove-2.ogg
  land.wav       Impact Sounds: impactSoft_medium_002.ogg
  refuse.wav     Interface Sounds: error_002.ogg
  prompt.wav     RPG Audio: bookFlip3.ogg
  end.wav        Impact Sounds: impactBell_heavy_002.ogg
  click.wav      Interface Sounds: click_002.ogg
  reveal.wav     Casino Audio: card-place-2.ogg

Broadcast layout sounds (assets/sounds/broadcast/*.wav)
-------------------------------------------------------
By Kenney, CC0 1.0 (node tools/convert-sounds.mjs --set broadcast):

  move-1.wav     Interface Sounds: select_001.ogg
  move-2.wav     Interface Sounds: select_007.ogg
  capture-1.wav  Impact Sounds: impactGeneric_light_000.ogg
  capture-2.wav  Impact Sounds: impactGeneric_light_002.ogg
  capture-3.wav  Impact Sounds: impactGeneric_light_004.ogg
  check.wav      Interface Sounds: glass_003.ogg
  slide.wav      Foley Sounds: woosh4.ogg
  land.wav       Interface Sounds: switch_005.ogg
  refuse.wav     Interface Sounds: error_008.ogg
  prompt.wav     Interface Sounds: question_003.ogg
  end.wav        Music Jingles (Hit): jingles-hit_00.ogg
  click.wav      Interface Sounds: click_002.ogg
  reveal.wav     Interface Sounds: maximize_008.ogg

Midnight glass layout sounds (assets/sounds/midnight/*.wav)
-----------------------------------------------------------
By Kenney, CC0 1.0 (node tools/convert-sounds.mjs --set midnight):

  move-1.wav     Impact Sounds: impactGlass_light_001.ogg
  move-2.wav     Impact Sounds: impactGlass_light_000.ogg
  capture-1.wav  Impact Sounds: impactGlass_heavy_003.ogg
  capture-2.wav  Impact Sounds: impactGlass_heavy_000.ogg
  capture-3.wav  Impact Sounds: impactGlass_heavy_002.ogg
  check.wav      Interface Sounds: glass_001.ogg
  slide.wav      Foley Sounds: woosh1.ogg
  land.wav       Impact Sounds: impactGeneric_light_000.ogg
  refuse.wav     Interface Sounds: error_005.ogg
  prompt.wav     Interface Sounds: question_003.ogg
  end.wav        Interface Sounds: confirmation_002.ogg
  click.wav      Interface Sounds: glass_006.ogg
  reveal.wav     Interface Sounds: maximize_007.ogg

Focus layout sounds (assets/sounds/focus/*.wav)
-----------------------------------------------
By Kenney, CC0 1.0 (node tools/convert-sounds.mjs --set focus):

  move-1.wav     Impact Sounds: impactGeneric_light_000.ogg
  move-2.wav     Impact Sounds: footstep_carpet_000.ogg
  capture-1.wav  Impact Sounds: impactWood_medium_002.ogg
  capture-2.wav  Impact Sounds: impactWood_medium_003.ogg
  capture-3.wav  Impact Sounds: impactWood_medium_000.ogg
  check.wav      Interface Sounds: glass_001.ogg
  slide.wav      Foley Sounds: woosh8.ogg
  land.wav       Interface Sounds: switch_006.ogg
  refuse.wav     Interface Sounds: error_008.ogg
  prompt.wav     Interface Sounds: question_001.ogg
  end.wav        Interface Sounds: confirmation_001.ogg
  click.wav      Interface Sounds: back_002.ogg
  reveal.wav     Interface Sounds: maximize_008.ogg

Fonts (assets/fonts/)
---------------------
commissioner-var-latin.woff2: Commissioner by Kostas Bartsokas (Copyright 2019 The
Commissioner Project Authors), Latin subset, used by the Focus layout. SIL Open Font
License 1.1: see commissioner-OFL.txt.

manrope-var-latin.woff2: Manrope by Mikhail Sharanda (Copyright 2018 The Manrope
Project Authors), Latin subset, used by the Midnight glass layout. SIL Open Font
License 1.1: see manrope-OFL.txt.

archivo-var-latin.woff2: Archivo by Omnibus-Type (Copyright 2020 The Archivo Project
Authors), Latin subset, used by the Broadcast layout. SIL Open Font License 1.1: see
archivo-OFL.txt.

eb-garamond-var-latin.woff2: EB Garamond by Georg Duffner and Octavio Pardo
(Copyright 2017 The EB Garamond Project Authors), Latin subset, used by the Wood &
felt layout. SIL Open Font License 1.1: see eb-garamond-OFL.txt.

open-sans-var-latin.woff2: Open Sans by Steve Matteson (Copyright 2020 The Open Sans
Project Authors), Latin subset, used by the Wood & felt layout. SIL Open Font License
1.1: see open-sans-OFL.txt.

inter-var-latin.woff2: Inter by Rasmus Andersson (https://rsms.me/inter/), the
variable font's Latin subset, used by the Studio layout. SIL Open Font License 1.1:
see inter-OFL.txt.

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
