// Tests for the QBasic system: the engine, packages and the editor's text conversion.
'use strict';
const fs = require('fs');
const path = require('path');

const EXPECTED = {
  'FEATURES.BAS': [
    'A 5  7 [abcd] 9  7  8',
    'B 3628800 abab 49',
    'C 60',
    'D hello, world 42  2.5',
    'err 11 line 0',
    'E after 11',
    'err 6 line 0',
    'F 1  2  3',
    'G  3.14 yes Z',
    'H yes',
    'I 3.14159 Hi 100000',
    'Press any key to continue'
  ],
  'FILES.BAS': [
    'A[Bob ][    42] 20  2',
    'B-2 hey 5  1234  2.5',
    'C line one|q 5 |line',
    'B.DAT             R.DAT',
    ' 1048576 Bytes free',
    'Press any key to continue'
  ],
  'HARDWARE.BAS': [
    'forty 6  1',
    'A 15 4 63 0 5 72 9 10',
    'B 111',
    'Press any key to continue'
  ]
};

module.exports = async function (t) {
  let now = 1000;
  const realPerformance = globalThis.performance;
  Object.defineProperty(globalThis, 'performance', { value: { now: () => now }, configurable: true, writable: true });
  t.load('shell/files.js');
  t.load('shell/hash.js');
  for (const f of ['engine/fonts.js', 'engine/screen.js', 'engine/sound.js', 'engine/qbasic.js', 'package.js']) {
    t.load('systems/qbasic/' + f);
  }
  const QB = window.QB, Emu = window.Emu;
  const enc = s => new TextEncoder().encode(s);
  const bytes = s => QB.toBytes(s);
  const fp = pkg => Emu.fingerprint('qbasic', QB.canonical(pkg));
  const read = (files, name) => ({ name: name || 'test', files, notes: [] });

  const testPrograms = {};
  for (const f of fs.readdirSync(path.join(__dirname, 'programs')).sort()) {
    testPrograms[f.toUpperCase()] = fs.readFileSync(path.join(__dirname, 'programs', f)).toString('latin1');
  }
  t.section('Compiling tests/programs');
  for (const [name, src] of Object.entries(testPrograms)) {
    let err = null;
    try { new QB.Compiler(src, name).compile(); } catch (e) { err = e; }
    t.check(!err, `${name} compiles` + (err ? ` (line ${err.line}: ${err.message})` : ''));
  }

  // run a program until it ends and return the text left on the (text-mode) screen
  function screenText(name, src) {
    let error = null;
    const m = new QB.Machine({ files: { [name]: src }, onStatus: (s, info) => { if (s === 'error') error = info; } });
    m.start(name);
    for (let i = 0; i < 3000 && m.status === 'running' && !(m.wait && m.wait.type === 'end'); i++) { now += 1000 / 60; m.tick(now); }
    if (error) return 'ERROR ' + error.message + ' at line ' + error.line;
    const s = m.screen, out = [];
    for (let r = 0; r < s.rows; r++) {
      let line = '';
      for (let c = 0; c < s.cols; c++) line += String.fromCharCode(s.chars[r * s.cols + c]);
      if (line.trim()) out.push(line.trimEnd());
    }
    return out.join('\n');
  }
  for (const [name, want] of Object.entries(EXPECTED)) {
    t.section('Running tests/programs/' + name + ' (output must match real QBasic)');
    const src = fs.readFileSync(path.join(__dirname, 'programs', name)).toString('latin1');
    const got = screenText(name, src).split('\n');
    want.forEach((line, i) => t.check(got[i] === line, `${name} line ${i + 1}: expected "${line}", got "${got[i]}"`));
  }

  t.section('FILES patterns');
  // DOS allows ( ) $ { } and similar in file names; FILES must match them as plain characters
  const listed = screenText('LIST.BAS', [
    'OPEN "A(1).DAT" FOR OUTPUT AS #1: CLOSE #1',
    'OPEN "A1.DAT" FOR OUTPUT AS #1: CLOSE #1',
    'OPEN "$X.DAT" FOR OUTPUT AS #1: CLOSE #1',
    'FILES "A(1).DAT"',
    'FILES "$X.*"',
    'FILES "A(.DAT"',
    'END'
  ].join('\r\n')).split('\n');
  [
    ['A(1).DAT', 'FILES "A(1).DAT" lists that file, not A1.DAT'],
    [' 1048576 Bytes free', 'and then the free space'],
    ['$X.DAT', 'FILES "$X.*" lists $X.DAT'],
    [' 1048576 Bytes free', 'and then the free space'],
    ['File not found', 'FILES "A(.DAT" says File not found instead of crashing']
  ].forEach(([line, what], i) => t.check(listed[i] === line, `${what}: expected "${line}", got "${listed[i]}"`));

  t.section('Packages');
  const boxes = 'PRINT "\u2554\u2550\u2557 \u00e9"\r\n';                 // box drawing and an accent, as UTF-8
  const cp437 = new Uint8Array([...enc('PRINT "'), 0xC9, 0xCD, 0xBB, 0x20, 0x82, ...enc('"\r\n')]);
  const a = QB.prepare(read([{ path: 'BOX.BAS', bytes: cp437 }]));
  const b = QB.prepare(read([{ path: 'box.bas', bytes: enc(boxes) }]));
  t.check(a.programs['BOX.BAS'] === b.programs['BOX.BAS'], 'a UTF-8 copy reads the same as the DOS original');
  t.check(await fp(a) === await fp(b), 'so it gets the same fingerprint');
  // the same DOS file, read as Latin-1 by some editor and saved as UTF-8 (╔═╗ became ÉÍ»)
  const misread = QB.prepare(read([{ path: 'BOX.BAS', bytes: enc('PRINT "\u00c9\u00cd\u00bb \u0082"\r\n') }]));
  t.check(misread.programs['BOX.BAS'] === a.programs['BOX.BAS'], 'a file saved through Latin-1 also gets its PC characters back');
  const c = QB.prepare(read([{ path: 'sub/Box.BAS', bytes: enc(boxes.replace(/\r\n/g, '\n')) }]));
  t.check(await fp(c) === await fp(b), 'Unix line endings and folders do not change the fingerprint');
  t.check(a.entry === 'BOX.BAS' && a.entryReason === 'it is the only program', 'a single program starts by itself');

  const withBat = QB.prepare(read([
    { path: 'GAME/MENU.BAS', bytes: enc('PRINT 1\r\n') },
    { path: 'GAME/PLAY.BAS', bytes: enc('PRINT 2\r\n') },
    { path: 'GAME/GO.BAT', bytes: enc('@echo off\r\nqbasic /run play\r\n') },
    { path: 'GAME/LEVEL.DAT', bytes: new Uint8Array([0, 200, 255]) }
  ]));
  t.check(withBat.entry === 'PLAY.BAS', 'a .BAT file picks the start program');
  t.check(withBat.data.get('LEVEL.DAT') === '\x00\xc8\xff', 'data files keep their bytes');
  const two = QB.prepare(read([{ path: 'A.BAS', bytes: enc('PRINT 1') }, { path: 'B.BAS', bytes: enc('PRINT 2') }]));
  t.check(two.entry === null, 'with two programs and no .BAT, the person picks');

  const binary = QB.prepare(read([{ path: 'OLD.BAS', bytes: new Uint8Array([0xFC, 0x00, 1, 2]) }, { path: 'NEW.BAS', bytes: enc('PRINT 1') }]));
  t.check(binary.programs['OLD.BAS'] == null && binary.notes.some(n => /binary format/.test(n)), 'QuickBASIC binary files are explained, not run');
  let none = null;
  try { QB.prepare(read([{ path: 'readme.txt', bytes: enc('hi') }])); } catch (e) { none = e.message; }
  t.check(none && /No QBasic programs/.test(none), 'no programs gives a plain message');

  t.section('Editing');
  const same = QB.withProgram(withBat, 'PLAY.BAS', 'PRINT 2\n');
  t.check(await fp(same) === await fp(withBat), 'saving a program unchanged keeps the fingerprint');
  const changed = QB.withProgram(withBat, 'PLAY.BAS', 'PRINT 3\n');
  t.check(await fp(changed) !== await fp(withBat), 'changing a program changes the fingerprint');
  t.check(changed.data.get('LEVEL.DAT') === withBat.data.get('LEVEL.DAT') && changed.entry === 'PLAY.BAS', 'an edited package keeps its data files and starts the edited program');
  const fresh = QB.withProgram(null, 'UNTITLED.BAS', 'PRINT "hi"');
  const dropped = QB.prepare(read([{ path: 'UNTITLED.BAS', bytes: enc('PRINT "hi"\r\n') }]));
  t.check(fresh.programs['UNTITLED.BAS'] === 'PRINT "hi"' && await fp(fresh) !== await fp(dropped), 'a typed program keeps its text exactly (no newline added)');
  const saved = QB.prepare(read([{ path: 'UNTITLED.BAS', bytes: QB.toBytes(fresh.programs['UNTITLED.BAS']) }]));
  t.check(await fp(saved) === await fp(fresh), 'a saved program dropped back in gets the same address');
  const editedTwice = QB.withProgram(changed, 'MENU.BAS', 'PRINT 4');
  t.check(editedTwice.names.join() === 'MENU.BAS,PLAY.BAS' && editedTwice.name === 'test, edited' && editedTwice.edited.size === 2, 'editing again keeps the other programs and remembers both edits');

  // the editor shows CP437 as Unicode and turns it back; every byte except line breaks must survive that
  let every = '';
  for (let c = 0; c < 256; c++) if (c !== 10 && c !== 13) every += String.fromCharCode(c);
  t.check(QB.fromUnicode(QB.toUnicode(every)) === every, 'every PC character survives a trip through the editor');
  const lines = s => s.replace(/\r\n|\r|\n/g, '\r\n');
  for (const [name, src] of Object.entries(testPrograms)) {
    const shown = QB.toUnicode(lines(src).replace(/\r\n/g, '\n'));
    t.check(lines(QB.fromUnicode(shown)) === lines(src), name + ' survives a trip through the editor');
  }
  t.check(QB.fromUnicode('\u2554 \u2019 \u{1F600}') === '\xc9 \' ?', 'typed box drawing becomes PC characters, curly quotes become straight, the rest becomes ?');

  t.section('Fern sample');
  t.load('systems/qbasic/samples.js');
  t.check(Array.isArray(QB.samples) && QB.samples.length >= 1, 'QBasic offers at least one sample');
  const fern = (QB.samples || []).find(s => s.file === 'FERN.BAS');
  t.check(!!fern, 'one of them is FERN.BAS');
  if (fern) {
    let cerr = null;
    try { new QB.Compiler(fern.source, fern.file).compile(); } catch (e) { cerr = e; }
    t.check(!cerr, 'the fern sample compiles' + (cerr ? ` (line ${cerr.line}: ${cerr.message})` : ''));
    const pkg = QB.prepare(read([{ path: fern.file, bytes: QB.toBytes(fern.source) }]));
    t.check(pkg.entry === 'FERN.BAS', 'the fern sample starts by itself');
    const mm = new QB.Machine({ files: { [fern.file]: fern.source }, onStatus: () => {} });
    mm.start(fern.file);
    for (let i = 0; i < 400 && mm.status === 'running'; i++) { now += 1000 / 60; mm.tick(now); }
    let lit = 0; const fb = mm.screen.fb; for (let k = 0; k < fb.length; k++) if (fb[k]) lit++;
    t.check(lit > 2000, 'running the fern lights up thousands of pixels (' + lit + ')');
  }

  Object.defineProperty(globalThis, 'performance', { value: realPerformance, configurable: true, writable: true });
};
