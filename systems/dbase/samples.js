/* Built-in sample programs for the dBase page. Each has a name (shown on a
   button), a file name, and the program's own source. The page turns a sample
   into a package and runs it, exactly as if you had dropped the file in. */
(function () {
  'use strict';
  const DB = window.DB = window.DB || {};

  DB.samples = [
    {
      name: 'Fern',
      file: 'FERN.PRG',
      about: 'Barnsley\u2019s fern in text mode. dBase III Plus has no graphics or random function, so it plots characters with its own random generator.',
      source: `* Barnsley fern, in text mode.
* dBase III Plus has no graphics and no random function, so this draws the
* fern with the chaos game, a Park-Miller random generator and @ ... SAY.
SET TALK OFF
CLEAR
seed = 1
x = 0
y = 0
i = 0
DO WHILE i < 4000
  i = i + 1
  seed = MOD(seed * 16807, 2147483647)
  r = seed / 2147483647
  DO CASE
    CASE r < 0.01
      nx = 0
      ny = 0.16 * y
    CASE r < 0.86
      nx = 0.85 * x + 0.04 * y
      ny = -0.04 * x + 0.85 * y + 1.6
    CASE r < 0.93
      nx = 0.20 * x - 0.26 * y
      ny = 0.23 * x + 0.22 * y + 1.6
    OTHERWISE
      nx = -0.15 * x + 0.28 * y
      ny = 0.26 * x + 0.24 * y + 0.44
  ENDCASE
  x = nx
  y = ny
  col = 40 + INT((x - 0.24) * 3.9)
  row = 22 - INT(y / 10 * 22)
  IF col >= 0 .AND. col <= 79 .AND. row >= 0 .AND. row <= 22
    @ row, col SAY "*"
  ENDIF
ENDDO
@ 23, 0 SAY "Barnsley fern - dBase III Plus text mode. Press any key."
WAIT ""
`
    }
  ];
})();
