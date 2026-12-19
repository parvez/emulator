/* Built-in sample programs for the dBase page. Each has a name (shown on a
   button), a file name, the program's own source, and any data files it needs
   (as base64). The page turns a sample into a package and runs it, exactly as
   if you had dropped the files in. */
(function () {
  'use strict';
  const DB = window.DB = window.DB || {};

  DB.samples = [
    {
      name: 'Planets',
      file: 'PLANETS.PRG',
      about: 'A little database. dBase is a database language, so this opens a table and prints it as a report.',
      files: [
        // PLANETS.DBF: NAME C(9), MOONS N(3), DIST N(7,1) — the eight planets.
        { path: 'PLANETS.DBF', b64: 'AwAAAAgAAACBABQAAAAAAAAAAAAAAAAAAAAAAAAAAABOQU1FAAAAAAAAAEMAAAAACQAAAAAAAAAAAAAAAAAAAE1PT05TAAAAAAAATgAAAAADAAAAAAAAAAAAAAAAAAAARElTVAAAAAAAAABOAAAAAAcBAAAAAAAAAAAAAAAAAAANIE1lcmN1cnkgICAgMCAgIDU3LjkgVmVudXMgICAgICAwICAxMDguMiBFYXJ0aCAgICAgIDEgIDE0OS42IE1hcnMgICAgICAgMiAgMjI3LjkgSnVwaXRlciAgIDk1ICA3NzguNSBTYXR1cm4gICAxNDYgMTQzMi4wIFVyYW51cyAgICAyOCAyODY3LjAgTmVwdHVuZSAgIDE2IDQ1MTUuMBo=' }
      ],
      source: `* A little database: the planets. dBase III Plus is a database language,
* so this opens a table and prints it as a report. No files are needed;
* the table lives only in this browser tab.
SET TALK OFF
CLEAR
USE PLANETS
@ 1, 24 SAY "THE PLANETS OF THE SOLAR SYSTEM"
@ 2, 24 SAY REPLICATE("=", 30)
@ 4, 20 SAY "PLANET"
@ 4, 33 SAY "MOONS"
@ 4, 44 SAY "DISTANCE (M KM)"
r = 6
n = 0
tot = 0
GO TOP
DO WHILE .NOT. EOF()
  @ r, 20 SAY NAME
  @ r, 34 SAY MOONS PICTURE "999"
  @ r, 46 SAY DIST PICTURE "99999.9"
  n = n + 1
  tot = tot + MOONS
  r = r + 1
  SKIP
ENDDO
@ r + 1, 20 SAY REPLICATE("-", 33)
@ r + 2, 20 SAY "Planets: " + LTRIM(STR(n)) + "     Total moons: " + LTRIM(STR(tot))
@ 23, 20 SAY "A dBase report. Press any key."
WAIT ""
`
    }
  ];
})();
