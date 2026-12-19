// dBase packages: dropped files -> what runs, and the files the address is made from.
'use strict';

module.exports = async function (t) {
  t.load('shell/files.js');
  t.load('shell/hash.js');
  for (const f of ['values', 'expr', 'dbf']) t.load('systems/dbase/engine/' + f + '.js');
  t.load('systems/dbase/package.js');
  const DB = window.DB, Emu = window.Emu;
  const enc = s => new TextEncoder().encode(s);
  const read = (files, name) => ({ name: name || 'test', files: files.map(([path, text]) => ({ path, bytes: typeof text === 'string' ? enc(text) : text })), notes: [] });
  const fp = pkg => Emu.fingerprint('dbase', DB.canonical(pkg));

  t.section('Packages');
  const table = DB.createTable('W.DBF', [{ name: 'A', type: 'C', len: 2 }]).toBytes([99, 1, 1]);
  const app = DB.prepare(read([
    ['CG/cg.prg', '* Rejection analysis\r\nDO UPDATE\r\nSET PROC TO GRAPHICS\r\n'],
    ['CG/Update.prg', '? 1\r\n'],
    ['CG/GRAPHICS.PRG', 'PROCEDURE SIGNS\r\nRETURN\r\n'],
    ['CG/WDG9899.DBF', table],
    ['DBASE.EXE', new Uint8Array([77, 90])], ['DBASE.OVL', new Uint8Array([1])], ['DBASE.MSG', 'x'], ['HELP.DBS', 'x'],
    ['MyCal/CAL.EXE', new Uint8Array([77, 90])], ['OTHER/PASS.BIN', new Uint8Array([0xCD, 0x19])]
  ]));
  t.check([...app.disk.keys()].sort().join() === 'CG/CG.PRG,CG/GRAPHICS.PRG,CG/UPDATE.PRG,CG/WDG9899.DBF', 'folders are kept, names upper-cased, dBase\'s own and machine-code files left out: ' + [...app.disk.keys()].sort().join());
  t.check(app.notes.some(n => /DBASE\.EXE/.test(n) && /not needed/.test(n)), 'leaving out dBase\'s own files is explained: ' + JSON.stringify(app.notes));
  t.check(app.notes.some(n => /CAL\.EXE/.test(n) && /PASS\.BIN/.test(n)), 'and so is leaving out other programs that cannot run here');
  t.check(app.entry === 'CG/CG.PRG' && /no other program/.test(app.entryReason), 'the one program no other program runs starts by itself: ' + app.entry + ' (' + app.entryReason + ')');
  t.check(Buffer.from(app.disk.get('CG/WDG9899.DBF')).equals(Buffer.from(table)), 'tables keep their bytes');
  t.check(app.programs.join() === 'CG/CG.PRG,CG/GRAPHICS.PRG,CG/UPDATE.PRG', 'the programs are listed by folder');
  t.check(app.info['CG/CG.PRG'].about === 'Rejection analysis', 'a program is described by its opening comment, got ' + JSON.stringify(app.info['CG/CG.PRG'].about));

  const config = DB.prepare(read([['CONFIG.DB', 'STATUS = ON\r\nCOMMAND = DO MAIN\r\n'], ['MAIN.PRG', '? 1'], ['HELP2.PRG', '? 2'], ['TOOL.PRG', '? 3']]));
  t.check(config.entry === 'MAIN.PRG' && /CONFIG\.DB/.test(config.entryReason), 'CONFIG.DB COMMAND = DO picks the start, got ' + config.entry);
  const inner = DB.prepare(read([['MYCAL/CONFIG.DB', 'COMMAND = DO CAL\r\n'], ['MYCAL/CAL.PRG', '? 1'], ['OTHER/TOOL.PRG', '? 2']]));
  t.check(inner.entry === null, 'a CONFIG.DB inside one app\'s folder does not pick for a drop of several apps, got ' + inner.entry);
  const self = DB.prepare(read([['A.PRG', 'SET PROC TO A\r\nDO B\r\n'], ['B.PRG', '? 1']]));
  t.check(self.entry === 'A.PRG', 'a program naming itself as its procedure file still counts as a start, got ' + self.entry);
  const many = DB.prepare(read([['MYCAL/CAL.PRG', '? 1'], ['OTHER/CAL.PRG', '? 2'], ['OTHER/CHOICE.PRG', 'SET PROC TO OTHER\\CHOICE.PRG\r\n']]));
  t.check(many.entry === null && many.programs.length === 3, 'with several apps the person picks (and same-named programs in different folders both stay)');
  t.check(DB.prepare(read([['ONLY.PRG', '? 1']])).entry === 'ONLY.PRG', 'a single program starts by itself');

  t.section('Addresses');
  const crlf = DB.prepare(read([['App/Main.prg', 'USE T\r\n? 1\r\n'], ['App/T.DBF', table]]));
  const lf = DB.prepare(read([['APP/MAIN.PRG', 'USE T\n? 1\n'], ['APP/t.dbf', table]]));
  t.check(await fp(crlf) === await fp(lf), 'line endings and letter case do not change the address');
  const other = DB.prepare(read([['APP/MAIN.PRG', 'USE T\n? 2\n'], ['APP/T.DBF', table]]));
  t.check(await fp(other) !== await fp(lf), 'changing a program changes the address');

  let none = null;
  try { DB.prepare(read([['readme.txt', 'hi'], ['T.DBF', table]])); } catch (e) { none = e.message; }
  t.check(none && /No dBase programs/.test(none), 'no programs gives a plain message, got ' + none);
};
