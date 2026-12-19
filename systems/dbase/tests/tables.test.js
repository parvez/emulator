// dBase tables: .DBF read/write and .NDX headers.
'use strict';

// builds a dBase III .DBF byte for byte, the way dBase writes one
function makeDbf(fields, rows, opts) {
  opts = opts || {};
  const recLen = 1 + fields.reduce((s, f) => s + f.len, 0);
  const hdrLen = 32 + 32 * fields.length + 1;
  const out = [];
  const u16 = n => [n & 255, n >> 8];
  const u32 = n => [n & 255, (n >> 8) & 255, (n >> 16) & 255, n >>> 24];
  const ymd = opts.date || [99, 2, 1];
  out.push(0x03, ...ymd, ...u32(opts.count != null ? opts.count : rows.length), ...u16(hdrLen), ...u16(recLen));
  while (out.length < 32) out.push(0);
  for (const f of fields) {
    const d = new Array(32).fill(0);
    for (let i = 0; i < f.name.length; i++) d[i] = f.name.charCodeAt(i);
    d[11] = f.type.charCodeAt(0); d[16] = f.len; d[17] = f.dec || 0;
    out.push(...d);
  }
  out.push(0x0D);
  for (const r of rows) {
    const line = (r.deleted ? '*' : ' ') + fields.map((f, i) => r.v[i]).join('');
    for (const c of line) out.push(c.charCodeAt(0));
  }
  out.push(0x1A);
  if (opts.pad) for (let i = 0; i < opts.pad; i++) out.push(0x31);
  return new Uint8Array(out);
}

module.exports = async function (t) {
  t.load('systems/dbase/engine/values.js');
  t.load('systems/dbase/engine/expr.js');
  t.load('systems/dbase/engine/dbf.js');
  const DB = window.DB;
  const S = { exact: false, decimals: 2, date: 'BRITISH', century: true };
  const show = v => DB.display(v, S);

  const FIELDS = [
    { name: 'NAME', type: 'C', len: 10 },
    { name: 'QTY', type: 'N', len: 5 },
    { name: 'PRICE', type: 'N', len: 7, dec: 2 },
    { name: 'BORN', type: 'D', len: 8 },
    { name: 'OK', type: 'L', len: 1 }
  ];
  const ROWS = [
    { v: ['Ada       ', '   42', '   1.50', '19990201', 'T'] },
    { v: ['Bob       ', '    7', '  12.25', '        ', 'F'], deleted: true },
    { v: ['Cy        ', '     ', '       ', '20261218', '?'] }
  ];
  const bytes = makeDbf(FIELDS, ROWS);

  t.section('Reading a table');
  const tb = DB.readDbf(bytes, 'PEOPLE.DBF');
  t.check(tb.fields.map(f => f.name + f.type + f.len + '.' + f.dec).join() === 'NAMEC10.0,QTYN5.0,PRICEN7.2,BORND8.0,OKL1.0', 'fields: ' + tb.fields.map(f => f.name).join());
  t.check(tb.count === 3, 'three records');
  t.check(tb.get(1, 0) === 'Ada       ', 'character fields keep their padding');
  t.check(show(tb.get(1, 1)) === '        42' && tb.get(1, 1).d === 0, 'numbers read as numbers');
  t.check(show(tb.get(2, 2)) === '        12.25', 'decimals come from the field');
  t.check(show(tb.get(1, 3)) === '01/02/1999', 'dates read as dates, got ' + show(tb.get(1, 3)));
  t.check(tb.get(2, 3).jd === null, 'a blank date is blank');
  t.check(tb.get(1, 4) === true && tb.get(2, 4) === false && tb.get(3, 4) === false, 'logical fields: T, F, and ? as false');
  t.check(tb.get(3, 1).n === 0, 'an empty number is 0');
  t.check(!tb.isDeleted(1) && tb.isDeleted(2), 'the deleted mark is read');
  t.check(tb.fieldIndex('price') === 2 && tb.fieldIndex('PRICEXX') === -1, 'fields are found by name, any case');

  t.section('Odd files');
  const padded = DB.readDbf(makeDbf(FIELDS, ROWS, { pad: 29, date: [104, 9, 16] }), 'P.DBF');
  t.check(padded.count === 3 && padded.get(3, 0) === 'Cy        ', 'extra bytes after the records are ignored, and a 2004 header date is fine');
  const short = makeDbf(FIELDS, ROWS, { count: 5 });
  t.check(DB.readDbf(short, 'S.DBF').count === 3, 'a header that claims more records than the file has is limited to what is there');
  let bad = null;
  try { DB.readDbf(new Uint8Array([1, 2, 3]), 'X.DBF'); } catch (e) { bad = e.message; }
  t.check(bad === 'Not a dBASE database.', 'a file that is not a table gives dBase\'s message, got ' + bad);

  t.section('Writing a table');
  const w = DB.readDbf(bytes, 'PEOPLE.DBF');
  t.check(Buffer.from(w.toBytes([99, 2, 1])).equals(Buffer.from(bytes)), 'an unchanged table writes back byte for byte');
  w.set(1, 0, 'Augusta');
  w.set(1, 1, DB.N(123456));
  w.set(1, 2, DB.N(3.14159, 5));
  w.set(1, 3, DB.D(null));
  w.set(1, 4, false);
  t.check(w.get(1, 0) === 'Augusta   ', 'text is padded to the field');
  t.check(w.raw(1, 1) === '*****', 'a number too big for its field is stored as asterisks');
  t.check(w.raw(1, 2) === '   3.14' && w.raw(1, 3) === '        ' && w.raw(1, 4) === 'F', 'numbers, blank dates and logicals are stored as dBase stores them');
  let mismatch = null;
  try { w.set(1, 1, 'text'); } catch (e) { mismatch = e.message; }
  t.check(mismatch === 'Data type mismatch.', 'putting text in a number field fails');
  const n = w.appendBlank();
  t.check(n === 4 && w.count === 4 && w.get(4, 0) === '          ' && w.get(4, 1).n === 0 && w.get(4, 3).jd === null && w.get(4, 4) === false, 'APPEND BLANK adds an empty record');
  w.setDeleted(1, true);
  w.pack();
  t.check(w.count === 2 && w.get(1, 0) === 'Cy        ', 'PACK removes deleted records (Bob was deleted already, Ada now)');
  const again = DB.readDbf(w.toBytes([126, 12, 18]), 'PEOPLE.DBF');
  t.check(again.count === 2 && again.get(2, 0) === '          ' && again.fields.length === 5, 'a changed table reads back');
  w.zap();
  t.check(w.count === 0, 'ZAP empties it');

  t.section('New tables and indexes');
  const fresh = DB.createTable('NEW.DBF', FIELDS);
  t.check(fresh.count === 0 && DB.readDbf(fresh.toBytes([126, 1, 1]), 'NEW.DBF').fields.length === 5, 'COPY STRUCTURE makes an empty table with the same fields');
  const ndx = DB.makeNdx('DAY(DATE)', 'N');
  t.check(ndx.length === 1024 && DB.readNdxExpr(ndx) === 'DAY(DATE)', 'an index file records its key expression');
};
