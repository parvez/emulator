// Running dBase programs: flow, procedures, macros, screen output, tables, errors and folders.
'use strict';

module.exports = async function (t) {
  let now = 1000;
  const realPerformance = globalThis.performance;
  Object.defineProperty(globalThis, 'performance', { value: { now: () => now }, configurable: true, writable: true });
  t.load('systems/qbasic/engine/fonts.js');
  t.load('systems/qbasic/engine/screen.js');
  for (const f of ['values', 'expr', 'dbf', 'screen', 'program', 'dbase']) t.load('systems/dbase/engine/' + f + '.js');
  const DB = window.DB;

  const notes = [];
  function machine(files) {
    const disk = new Map();
    for (const [p, v] of Object.entries(files)) disk.set(p, typeof v === 'string' ? DB.toBytes(v.replace(/\n/g, '\r\n')) : v);
    return new DB.Machine({ disk, today: () => DB.julian(1999, 2, 1), onNote: n => notes.push(n) });
  }
  function run(files, start) {
    const m = machine(files);
    m.start(start);
    for (let i = 0; i < 500 && m.status === 'running' && !m.wait; i++) { now += 16; m.tick(now); }
    return m;
  }
  const row = (m, r) => { let s = ''; for (let c = 0; c < 80; c++) s += String.fromCharCode(m.screen.chars[r * 80 + c]); return s.trimEnd(); };
  const out = m => { const o = []; for (let r = 0; r < 25; r++) { const s = row(m, r); if (s) o.push(s); } return o; };
  const ch = (m, r, c) => m.screen.chars[r * 80 + c];
  const at = (m, r, c) => m.screen.attrs[r * 80 + c];
  const expect = (m, want, what) => {
    const got = out(m);
    const err = m.error ? ' (error: ' + m.error.message + ' in ' + m.error.file + ' line ' + m.error.line + ')' : '';
    t.check(JSON.stringify(got) === JSON.stringify(want), what + ': expected ' + JSON.stringify(want) + ', got ' + JSON.stringify(got) + err);
  };

  t.section('Flow');
  let m = run({ 'FLOW.PRG': `SET TALK OFF
X = 1
DO WHILE X <= 3
   ?? STR(X,1)
   X = X + 1
ENDDO
? "after"
IF X = 4
   ? "four"
ELSE
   ? "not four"
ENDIF
DO CASE
CASE X = 1
   ? "one"
OTHERWISE
   ? "other"
ENDCASE
STORE 0 TO A, B
DO WHILE .T.
  A = A + 1
  IF A < 3
    LOOP
  ENDI
  EXIT
ENDD
? A, B
* a comment
NOTE another
? "c" && trailing comment
? "a" + ;
  "b"
` }, 'FLOW.PRG');
  expect(m, ['123', 'after', 'four', 'other', '         3          0', 'c', 'ab'], 'loops, IF, CASE, STORE, LOOP/EXIT, comments, ; continuation');
  t.check(m.status === 'ended', 'the program ends, got ' + m.status);

  t.section('Procedures, scope and macros');
  m = run({
    'MAIN.PRG': `SET TALK OFF
SET PROC TO LIB
PUBLIC G
G = "global"
N = 5
DO TWICE WITH N
? N
DO SHOWME
? TYPE("LOCALV")
CMD = "? 'macro ran'"
&CMD
SOLID = CHR(219)
?? "[&SOLID]"
V = "N"
? &V + 1
FILE = "SUB"
DO &FILE
CLEA
@ 7,3 SAY "at 7,3"
`,
    'LIB.PRG': `PROCEDURE TWICE
PARAMETERS P
P = P * 2
RETURN

PROC SHOWME
LOCALV = 1
? G
RETU
`,
    'SUB.PRG': `? "sub ran"
`
  }, 'MAIN.PRG');
  t.check(m.status === 'ended', 'procedures run, got ' + m.status + (m.error ? ' ' + m.error.message + ' line ' + m.error.line : ''));
  m = run({
    'MAIN.PRG': `SET TALK OFF
SET PROC TO LIB
PUBLIC G
G = "global"
N = 5
DO TWICE WITH N
? N
DO SHOWME
? TYPE("LOCALV")
CMD = "? 'macro ran'"
&CMD
SOLID = CHR(219)
?? "[&SOLID]"
V = "N"
? &V + 1
FILE = "SUB"
DO &FILE
`,
    'LIB.PRG': `PROCEDURE TWICE
PARAMETERS P
P = P * 2
RETURN

PROC SHOWME
LOCALV = 1
? G
RETU
`,
    'SUB.PRG': `? "sub ran"
`
  }, 'MAIN.PRG');
  expect(m, ['        10', 'global', 'U', 'macro ran[\u00db]', '        11', 'sub ran'], 'parameters by reference, PUBLIC, private release, macros in commands and strings');
  m = run({ 'FALL.PRG': `SET TALK OFF
? "main"

PROC X
? "in x"
` }, 'FALL.PRG');
  expect(m, ['main'], 'running into PROCEDURE ends the program');
  m = run({ 'TALK.PRG': `X = 5
` }, 'TALK.PRG');
  expect(m, ['         5'], 'with TALK ON (the default) an assignment shows its value');

  t.section('Screen');
  m = run({ 'SCR.PRG': `SET TALK OFF
SET COLOR TO GR+/B,W+/R
CLEAR
@ 1,1 TO 4,10 DOUBLE
@ 6,1 TO 6,5
@ 2,2 SAY "Hi"
SET COLOR TO W*+/B
@ 3,2 SAY "Blink"
SET COLO TO
@ 10,0 SAY ""
TEXT
line one
  line two
ENDTEXT
@ 20,5 CLEAR TO 21,8
NM = "Ada  "
@ 15,0 SAY "Name:" GET NM
@ 17,2 TO 17,9 DOUBLE
? "below the line"
` }, 'SCR.PRG');
  t.check(ch(m, 1, 1) === 201 && ch(m, 1, 10) === 187 && ch(m, 4, 1) === 200 && ch(m, 4, 10) === 188 && ch(m, 1, 5) === 205 && ch(m, 2, 1) === 186, 'a DOUBLE box uses double lines');
  t.check([1, 2, 3, 4, 5].every(c => ch(m, 6, c) === 196), 'a one-row box is a line');
  t.check(at(m, 0, 0) === 0x1E, 'CLEAR fills with the standard colour (GR+/B), got ' + at(m, 0, 0));
  t.check(row(m, 2).slice(2, 4) === 'Hi' && at(m, 2, 2) === 0x1E, 'SAY uses the standard colour');
  t.check(row(m, 3).slice(2, 7) === 'Blink' && at(m, 3, 2) === 0x9F, '* makes text blink, got ' + at(m, 3, 2));
  t.check(row(m, 11) === 'line one' && row(m, 12) === '  line two' && at(m, 11, 0) === 0x07, 'TEXT prints its lines below the cursor in the default colour');
  t.check(at(m, 20, 5) === 0x07 && at(m, 20, 4) === 0x1E && at(m, 21, 8) === 0x07 && at(m, 21, 9) === 0x1E, '@ ... CLEAR TO clears a rectangle');
  t.check(row(m, 15) === 'Name: Ada' && at(m, 15, 6) === 0x70 && at(m, 15, 0) === 0x07, 'GET shows its value in the enhanced colour after a space, got "' + row(m, 15) + '" ' + at(m, 15, 6));
  t.check(row(m, 18) === 'below the line', 'after a box the cursor is past its bottom right corner, so ? goes below it, got "' + row(m, 18) + '"');
  t.check(m.status === 'ended', 'screen program ends');

  t.section('Tables');
  const people = DB.createTable('PEOPLE.DBF', [{ name: 'NAME', type: 'C', len: 10 }, { name: 'AGE', type: 'N', len: 3 }, { name: 'BORN', type: 'D', len: 8 }]);
  for (const [n, a, y, mo, d] of [['Cy', 30, 1970, 1, 5], ['Ada', 36, 1963, 2, 1], ['Bob', 25, 1975, 3, 10]]) {
    const r = people.appendBlank();
    people.set(r, 0, n); people.set(r, 1, DB.N(a)); people.set(r, 2, DB.D(DB.julian(y, mo, d)));
  }
  const peopleBytes = people.toBytes([99, 2, 1]);
  m = run({ 'PEOPLE.DBF': peopleBytes, 'DATA.PRG': `SET TALK OFF
SET DATE BRITISH
SET CENTURY ON
USE PEOPLE
? RECCOUNT()
?
DO WHILE .NOT. EOF()
  ?? TRIM(NAME) + " "
  SKIP
ENDDO
? EOF(), RECNO()
GO TOP
LOCATE FOR AGE > 26
? TRIM(NAME), FOUND()
CONTINUE
? TRIM(NAME)
CONTINUE
? EOF(), FOUND()
SET EXACT ON
APY = "BOB"
LOCA FOR UPPER(NAME) = APY
? FOUND()
SET EXACT OFF
INDEX ON NAME TO PNAME
GO TOP
? TRIM(NAME)
SEEK "Bob"
? FOUND(), AGE
SEEK "Zed"
? FOUND(), EOF()
SET FILTER TO AGE < 35
GO TOP
COUNT TO K
? K
SET FILTER TO
SUM AGE TO TOTAL
? TOTAL
GO TOP
REPL AGE WITH AGE + 1
? AGE
APPE BLAN
REPLACE NAME WITH "Dee", BORN WITH CTOD("01/02/1999")
? RECCOUNT(), DTOC(BORN)
DELETE FOR NAME = "Bob"
PACK
? RECCOUNT(), FILE("PNAME.NDX")
COPY STRUCTURE TO EMPTY
USE EMPTY
? RECCOUNT(), FILE("EMPTY.DBF")
` }, 'DATA.PRG');
  expect(m, ['         3', 'Cy Ada Bob', '.T.          4', 'Cy .T.', 'Ada', '.T. .F.', '.T.', 'Ada', '.T.  25', '.F. .T.', '         2', '        91', ' 37', '         4 01/02/1999', '         3 .T.', '         0 .T.'],
    'USE, SKIP, LOCATE/CONTINUE, EXACT with padded fields, INDEX/SEEK, FILTER, COUNT, SUM, REPLACE, APPEND BLANK, DELETE/PACK, COPY STRUCTURE');
  const changed = new Map(m.changedFiles().map(f => [f.path, f.bytes]));
  t.check(changed.has('PEOPLE.DBF') && changed.has('EMPTY.DBF') && DB.readDbf(changed.get('PEOPLE.DBF'), 'P').count === 3, 'changed tables are listed for download: ' + [...changed.keys()].join());
  const order = DB.readDbf(changed.get('PEOPLE.DBF'), 'P');
  t.check([1, 2, 3].map(r => order.get(r, 0).trim()).join() === 'Cy,Ada,Dee' && order.get(2, 1).n === 37, 'the saved table has the changes');

  t.section('Errors and things a browser cannot do');
  m = run({ 'ERR.PRG': `SET TALK OFF
? "start"
? NOPE
? "after"
` }, 'ERR.PRG');
  t.check(m.status === 'error' && m.error.message === 'Variable not found.' && m.error.file === 'ERR.PRG' && m.error.line === 3 && m.error.text === '? NOPE', 'an error says what, where and which line: ' + JSON.stringify(m.error));
  m.ignore();
  for (let i = 0; i < 50 && m.status === 'running'; i++) { now += 16; m.tick(now); }
  expect(m, ['start', 'after'], 'Ignore skips the line and carries on');
  m = run({ 'VERB.PRG': 'FROBNICATE\n' }, 'VERB.PRG');
  t.check(m.error && m.error.message === 'Unrecognized command verb.', 'an unknown command says so, got ' + (m.error && m.error.message));
  m = run({ 'BRW.PRG': 'USE\nBROWSE\n' }, 'BRW.PRG');
  t.check(m.error && m.error.message === 'BROWSE is not available in this emulator.', 'interactive commands say they are not available, got ' + (m.error && m.error.message));
  notes.length = 0;
  m = run({ 'DOS.PRG': 'SET TALK OFF\n! COPY A.DBF A:\\\nRUN DIR\nLOAD PASS\nCALL PASS\n? "still here"\nQUIT\n? "not here"\n' }, 'DOS.PRG');
  expect(m, ['still here'], 'DOS commands and machine code are skipped, QUIT ends');
  t.check(notes.some(n => /COPY A\.DBF/.test(n)) && notes.some(n => /LOAD/.test(n)), 'skipped commands are reported: ' + JSON.stringify(notes));
  m = run({ 'NOFILE.PRG': 'USE NOPE\n' }, 'NOFILE.PRG');
  t.check(m.error && m.error.message === 'File does not exist.', 'a missing table says so');

  t.section('Folders');
  const tiny = DB.createTable('DATA.DBF', [{ name: 'A', type: 'C', len: 1 }]);
  tiny.appendBlank(); tiny.appendBlank();
  m = run({
    'APP/MAIN.PRG': 'SET TALK OFF\nDO SUB\nUSE DATA\n? RECCOUNT()\nSET PROC TO LIB\\P\nDO HELLO\n',
    'APP/SUB.PRG': '? "sub"\n',
    'APP/DATA.DBF': tiny.toBytes([99, 1, 1]),
    'LIB/P.PRG': 'PROC HELLO\n? "hello"\n'
  }, 'APP/MAIN.PRG');
  expect(m, ['sub', '         2', 'hello'], 'a program finds files in its own folder first, then from the top');

  t.section('Sample');
  t.load('systems/dbase/samples.js');
  t.check(Array.isArray(DB.samples) && DB.samples.length >= 1, 'dBase offers at least one sample');
  const sample = (DB.samples || []).find(s => s.file === 'PLANETS.PRG');
  t.check(!!sample, 'one of them is the Planets database');
  if (sample) {
    let cerr = null;
    try { DB.compileProgram(sample.source, sample.file); } catch (e) { cerr = e; }
    t.check(!cerr, 'the Planets sample compiles' + (cerr ? ` (${cerr.message})` : ''));
    const files = { 'PLANETS.PRG': sample.source };
    for (const d of (sample.files || [])) files[d.path] = new Uint8Array(Buffer.from(d.b64, 'base64'));
    const mm = run(files, 'PLANETS.PRG');
    const text = out(mm).join('\n');
    t.check(/Mercury/.test(text) && /Neptune/.test(text), 'the report lists the planets from the shipped table');
    t.check(/Planets: 8/.test(text) && /Total moons: 288/.test(text), 'the report counts the rows and totals a numeric column');
  }

  Object.defineProperty(globalThis, 'performance', { value: realPerformance, configurable: true, writable: true });
};
