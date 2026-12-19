// Keyboard input: WAIT, ACCEPT, INPUT, READ with PICTURE and RANGE, INKEY and Esc.
'use strict';

module.exports = async function (t) {
  let now = 1000;
  const realPerformance = globalThis.performance;
  Object.defineProperty(globalThis, 'performance', { value: { now: () => now }, configurable: true, writable: true });
  t.load('systems/qbasic/engine/fonts.js');
  t.load('systems/qbasic/engine/screen.js');
  for (const f of ['values', 'expr', 'dbf', 'screen', 'program', 'dbase', 'input']) t.load('systems/dbase/engine/' + f + '.js');
  const DB = window.DB;

  const KEYS = { Enter: 'Enter', Esc: 'Escape', Up: 'ArrowUp', Down: 'ArrowDown', Left: 'ArrowLeft', Right: 'ArrowRight', PgUp: 'PageUp', PgDn: 'PageDown', Space: ' ', Bksp: 'Backspace', Home: 'Home', End: 'End' };
  const press = (m, k) => {
    const name = KEYS[k] || k;
    m.keyDown({ key: name, code: name.length === 1 ? 'Key' + name.toUpperCase() : name, shift: false, ctrl: false, alt: false });
    now += 16; m.tick(now);
  };
  function start(src, files) {
    const disk = new Map(Object.entries(files || {}));
    disk.set('T.PRG', DB.toBytes(src.replace(/\n/g, '\r\n')));
    const m = new DB.Machine({ disk, today: () => DB.julian(1999, 2, 1) });
    m.start('T.PRG');
    for (let i = 0; i < 20 && m.status === 'running' && !m.wait; i++) { now += 16; m.tick(now); }
    return m;
  }
  const type = (m, keys) => { for (const k of keys) press(m, k); };
  const row = (m, r) => { let s = ''; for (let c = 0; c < 80; c++) s += String.fromCharCode(m.screen.chars[r * 80 + c]); return s.trimEnd(); };
  const last = m => { for (let r = 24; r >= 0; r--) { const s = row(m, r); if (s) return s; } return ''; };
  const say = (m, want, what) => {
    const got = last(m);
    t.check(got === want, what + ': expected "' + want + '", got "' + got + '"' + (m.error ? ' (error: ' + m.error.message + ' line ' + m.error.line + ')' : '') + ' status ' + m.status);
  };

  t.section('WAIT, ACCEPT, INPUT');
  let m = start('SET TALK OFF\n@ 5,0 SAY "x"\nWAIT\n? "next"\n');
  t.check(m.wait && row(m, 6) === 'Press any key to continue...', 'WAIT shows its prompt on the next line and waits, got "' + row(m, 6) + '"');
  type(m, ['q']);
  t.check(row(m, 6) === 'Press any key to continue...q' && row(m, 7) === 'next' && m.status === 'ended', 'the key is shown and the program carries on');
  m = start('SET TALK OFF\nWAIT "Choose: " TO K\n? "[" + K + "]"\nWAIT "" TO K\n? LEN(K)\n');
  type(m, ['y']);
  type(m, ['Enter']);
  t.check(row(m, 2) === '[y]', 'WAIT TO keeps the key, got ' + row(m, 2));
  say(m, '         0', 'Enter gives WAIT TO an empty string');
  m = start('SET TALK OFF\nACCEPT "Name? " TO N\n? N\n');
  type(m, ['A', 'd', 'x', 'Bksp', 'a', 'Enter']);
  say(m, 'Ada', 'ACCEPT reads a line, with Backspace');
  m = start('SET TALK OFF\nINPUT "N? " TO X\n? X*2\n');
  type(m, ['2', '1', 'Enter']);
  say(m, '        42', 'INPUT reads an expression');

  t.section('READ');
  m = start('SET TALK OFF\nNM = SPACE(5)\n@ 1,0 SAY "Name" GET NM PICT "@!"\nREAD\n? "[" + NM + "]", READKEY()\n');
  t.check(m.wait && m.screen.cursor && m.screen.cursor.r === 1 && m.screen.cursor.c === 5, 'READ puts the cursor in the first field');
  type(m, ['a', 'd', 'a', 'Enter']);
  say(m, '[ADA  ]        271', 'typing into a @! field, Enter on the last field: READKEY 15 + 256');
  m = start('SET TALK OFF\nC = 0\n@ 1,0 GET C PICT "9" RANGE 0,7\nREAD\n? C, READKEY()\n');
  type(m, ['5']);
  say(m, '         5        271', 'filling the last field ends READ (CONFIRM OFF)');
  m = start('SET TALK OFF\nC = 0\n@ 1,0 GET C PICT "9" RANGE 0,7\nREAD\n? C\n');
  type(m, ['9']);
  t.check(m.wait && /RANGE is/.test(row(m, 0)), 'a value outside RANGE is refused with a message, got "' + row(m, 0) + '"');
  type(m, ['Space', '3']);
  say(m, '         3', 'after the message the field can be fixed');
  for (const [k, code] of [['Up', 4], ['PgDn', 7], ['PgUp', 6], ['Left', 0], ['Right', 1]]) {
    m = start('SET TALK OFF\nC = 2\n@ 1,0 GET C PICT "9"\nREAD\n? C, READKEY()\n');
    type(m, [k]);
    say(m, '         2 ' + String(code).padStart(10), k + ' leaves READ with READKEY ' + code);
  }
  m = start('SET TALK OFF\nA = "old"\nB = 1\n@ 1,0 GET A\n@ 2,0 GET B PICT "99"\nREAD\n? A, B, READKEY()\n');
  type(m, ['n', 'e', 'w', '4', 'Esc']);
  say(m, 'old          1         12', 'Esc puts every field back, as dBase III Plus does');
  m = start('SET TALK OFF\nSET DATE BRITISH\nD = CTOD("01/02/1999")\n@ 1,0 GET D\nREAD\n? DTOC(D)\n');
  type(m, ['1', '5', '0', '3', '9', '9']);
  say(m, '15/03/99', 'a date field skips its slashes');
  m = start('SET TALK OFF\nL = .F.\n@ 1,0 GET L\nREAD\n? L\n');
  type(m, ['y']);
  say(m, '.T.', 'a logical field takes Y');
  m = start('SET TALK OFF\nX = 0\n@ 1,0 GET X PICT "99999"\nREAD\n? X\n');
  type(m, ['1', '2', '0', 'Enter']);
  say(m, '       120', 'typing a number starts it afresh');
  m = start('SET TALK OFF\nP = SPACE(3)\n@ 1,0 GET P PICT "P99"\nREAD\n? P\n');
  type(m, ['4', '2']);
  say(m, 'P42', 'literal characters in a template are kept and skipped');
  const tb = DB.createTable('T.DBF', [{ name: 'NAME', type: 'C', len: 4 }]);
  tb.appendBlank();
  m = start('SET TALK OFF\nUSE T\n@ 1,0 GET NAME\nREAD\n? NAME\n', { 'T.DBF': tb.toBytes([99, 1, 1]) });
  type(m, ['B', 'o', 'b', 'Enter']);
  say(m, 'Bob', 'a GET on a field changes the record');
  m = start('SET TALK OFF\nA = " "\nB = " "\n@ 1,0 GET A\n@ 2,0 GET B\nREAD\n? A + B\n');
  type(m, ['x', 'y']);
  say(m, 'xy', 'filling one field moves on to the next');

  t.section('INKEY and Esc');
  m = start('SET TALK OFF\nWAIT ""\nK = 0\nDO WHILE K = 0\n K = INKEY()\nENDDO\n? K\n');
  press(m, 'Enter');
  press(m, 'Up');
  for (let i = 0; i < 5 && m.status === 'running'; i++) { now += 16; m.tick(now); }
  say(m, '         5', 'INKEY gives dBase key codes (Up is 5)');
  m = start('SET TALK OFF\nWAIT ""\nDO WHILE .T.\nENDDO\n');
  press(m, 'Enter');
  press(m, 'Esc');
  t.check(m.status === 'error' && m.error.message === '*** INTERRUPTED ***', 'Esc stops a running program when SET ESCAPE is ON');
  m.ignore();
  t.check(m.status === 'running', 'and Ignore lets it carry on');
  m.stop();
  m = start('SET TALK OFF\nSET ESCAPE OFF\nWAIT ""\nK = 0\nDO WHILE K = 0\n K = INKEY()\nENDDO\n? K\n');
  press(m, 'Enter');
  press(m, 'Esc');
  for (let i = 0; i < 5 && m.status === 'running'; i++) { now += 16; m.tick(now); }
  say(m, '        27', 'with SET ESCAPE OFF, Esc is just a key');
  m = start('SET TALK OFF\nWAIT "" TO K\nNM = SPACE(3)\n@ 1,0 GET NM\nREAD\n? NM\n');
  m.keyDown({ key: 'q', code: 'KeyQ' }); m.keyDown({ key: 'a', code: 'KeyA' }); m.keyDown({ key: 'b', code: 'KeyB' }); m.keyDown({ key: 'c', code: 'KeyC' });
  for (let i = 0; i < 5 && m.status === 'running'; i++) { now += 16; m.tick(now); }
  say(m, 'abc', 'keys typed ahead are used by the next WAIT and READ');

  Object.defineProperty(globalThis, 'performance', { value: realPerformance, configurable: true, writable: true });
};
