/* dBase III tables (.DBF), their memo files (.DBT, read only) and index headers (.NDX).

   A table keeps each record as the text dBase stores on disk: one character
   for the deleted mark, then every field at its fixed width. Reading a field
   turns that text into a value; writing turns a value back into text, so an
   unchanged table writes back byte for byte. */
(function () {
  'use strict';
  const DB = window.DB;
  const { N, D } = DB;
  const err = m => new DB.Error(m);

  const latin1 = b => { let s = ''; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode.apply(null, b.subarray(i, i + 8192)); return s; };
  const toBytes = s => { const b = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i) & 255; return b; };

  class Table {
    constructor(name, fields, records, memo) {
      this.name = name;                 // file name, e.g. CAL.DBF
      this.fields = fields;             // [{name, type, len, dec, offset}]
      this.records = records;           // ["<deleted mark><field text>..."]
      this.memo = memo || null;         // .DBT bytes, for memo fields
      this.recLen = 1 + fields.reduce((s, f) => s + f.len, 0);
      this.changed = false;
      this.version = 0;                 // bumps on every change, so indexes know to rebuild
    }
    get count() { return this.records.length; }
    fieldIndex(name) {
      const n = String(name).toUpperCase().slice(0, 10);
      return this.fields.findIndex(f => f.name === n);
    }
    raw(rec, fi) { const f = this.fields[fi]; return this.records[rec - 1].substr(f.offset, f.len); }
    get(rec, fi) {
      const f = this.fields[fi], s = this.raw(rec, fi);
      switch (f.type) {
        case 'N': case 'F': { const v = parseFloat(s); return N(isNaN(v) ? 0 : v, f.dec); }
        case 'D': {
          const m = /^(\d{4})(\d{2})(\d{2})$/.exec(s);
          return D(m ? DB.julian(+m[1], +m[2], +m[3]) : null);
        }
        case 'L': return /^[TtYy]$/.test(s);
        case 'M': return this.memoText(parseInt(s, 10));
        default: return s;
      }
    }
    memoText(block) {
      if (!this.memo || !(block > 0)) return '';
      const start = block * 512;
      let end = start;
      while (end < this.memo.length && this.memo[end] !== 0x1A) end++;
      return latin1(this.memo.subarray(start, end));
    }
    // the stored text for a value
    encode(f, v) {
      const ty = DB.type(v);
      switch (f.type) {
        case 'C': if (ty !== 'C') break; return v.padEnd(f.len).slice(0, f.len);
        case 'N': case 'F': if (ty !== 'N') break; return DB.str(v.n, f.len, f.dec);
        case 'D': {
          if (ty !== 'D') break;
          if (v.jd == null) return ' '.repeat(8);
          const c = DB.civil(v.jd);
          return String(c.y).padStart(4, '0') + String(c.m).padStart(2, '0') + String(c.d).padStart(2, '0');
        }
        case 'L': if (ty !== 'L') break; return v ? 'T' : 'F';
        case 'M': throw err('Memo fields cannot be changed in this emulator.');
      }
      throw err('Data type mismatch.');
    }
    set(rec, fi, v) {
      const f = this.fields[fi];
      const text = this.encode(f, v);
      const r = this.records[rec - 1];
      this.records[rec - 1] = r.slice(0, f.offset) + text + r.slice(f.offset + f.len);
      this.touch();
    }
    isDeleted(rec) { return this.records[rec - 1][0] === '*'; }
    setDeleted(rec, on) {
      const r = this.records[rec - 1];
      this.records[rec - 1] = (on ? '*' : ' ') + r.slice(1);
      this.touch();
    }
    blankRecord() {
      return ' ' + this.fields.map(f => f.type === 'N' || f.type === 'F' ? ' '.repeat(f.len) : f.type === 'L' ? ' ' : ' '.repeat(f.len)).join('');
    }
    appendBlank() { this.records.push(this.blankRecord()); this.touch(); return this.records.length; }
    pack() { this.records = this.records.filter(r => r[0] !== '*'); this.touch(); }
    zap() { this.records = []; this.touch(); }
    touch() { this.changed = true; this.version++; }

    // ymd: [years since 1900, month, day] for the header's "last update"
    toBytes(ymd) {
      const hasMemo = this.fields.some(f => f.type === 'M');
      const hdrLen = 32 + 32 * this.fields.length + 1;
      let h = String.fromCharCode(hasMemo ? 0x83 : 0x03, ymd[0] & 255, ymd[1], ymd[2]);
      const n = this.records.length;
      h += String.fromCharCode(n & 255, (n >> 8) & 255, (n >> 16) & 255, n >>> 24);
      h += String.fromCharCode(hdrLen & 255, hdrLen >> 8, this.recLen & 255, this.recLen >> 8);
      h += '\0'.repeat(20);
      for (const f of this.fields) {
        h += f.name.padEnd(11, '\0') + f.type + '\0\0\0\0' + String.fromCharCode(f.len, f.dec || 0) + '\0'.repeat(14);
      }
      h += '\r';
      return toBytes(h + this.records.join('') + '\x1A');
    }
    lastUpdate() { return this.updated; }
  }

  function readDbf(bytes, name, memo) {
    if (typeof bytes === 'string') bytes = toBytes(bytes);
    if (bytes.length < 33 || [0x03, 0x83, 0x02, 0x30, 0xF5, 0x8B].indexOf(bytes[0]) < 0) throw err('Not a dBASE database.');
    const u16 = o => bytes[o] | (bytes[o + 1] << 8);
    const u32 = o => (bytes[o] | (bytes[o + 1] << 8) | (bytes[o + 2] << 16) | (bytes[o + 3] << 24)) >>> 0;
    const count = u32(4), hdrLen = u16(8), recLen = u16(10);
    const fields = [];
    let offset = 1;
    for (let p = 32; p + 32 <= hdrLen && bytes[p] !== 0x0D; p += 32) {
      let fname = '';
      for (let i = 0; i < 11 && bytes[p + i]; i++) fname += String.fromCharCode(bytes[p + i]);
      const f = { name: fname.trim().toUpperCase(), type: String.fromCharCode(bytes[p + 11]).toUpperCase(), len: bytes[p + 16], dec: bytes[p + 17], offset };
      if (f.type === 'C') f.dec = 0;
      fields.push(f);
      offset += f.len;
    }
    if (!fields.length || offset !== recLen) throw err('Not a dBASE database.');
    const records = [];
    const fit = Math.max(0, Math.floor((bytes.length - hdrLen) / recLen));
    const n = Math.min(count, fit);
    for (let i = 0; i < n; i++) {
      const o = hdrLen + i * recLen;
      records.push(latin1(bytes.subarray(o, o + recLen)));
    }
    const t = new Table(name, fields, records, memo || null);
    t.updated = { y: 1900 + bytes[1], m: bytes[2], d: bytes[3] };
    return t;
  }

  // a new, empty table with these fields (CREATE, COPY STRUCTURE)
  function createTable(name, fields) {
    let offset = 1;
    const fs = fields.map(f => { const o = { name: f.name.toUpperCase().slice(0, 10), type: f.type, len: f.len, dec: f.dec || 0, offset }; offset += f.len; return o; });
    const t = new Table(name, fs, []);
    t.changed = true;
    return t;
  }

  // .NDX: the key expression sits at byte 24 of the header
  function readNdxExpr(bytes) {
    if (typeof bytes === 'string') bytes = toBytes(bytes);
    let s = '';
    for (let i = 24; i < Math.min(bytes.length, 24 + 100) && bytes[i]; i++) s += String.fromCharCode(bytes[i]);
    return s.trim();
  }
  // a minimal index file: header + an empty root page. The emulator rebuilds
  // indexes from their expression, so only the header matters here.
  function makeNdx(expr, keyType) {
    const b = new Uint8Array(1024);
    const keyLen = keyType === 'C' ? 10 : 8;
    const put32 = (o, v) => { b[o] = v & 255; b[o + 1] = (v >> 8) & 255; b[o + 2] = (v >> 16) & 255; b[o + 3] = v >>> 24; };
    put32(0, 1); put32(4, 2);
    b[12] = keyLen; b[14] = Math.floor(504 / (keyLen + 8)); b[16] = keyType === 'C' ? 0 : 1; b[18] = keyLen + 8;
    for (let i = 0; i < expr.length && i < 99; i++) b[24 + i] = expr.charCodeAt(i) & 255;
    return b;
  }

  Object.assign(DB, { Table, readDbf, createTable, readNdxExpr, makeNdx, latin1, toBytes });
})();
