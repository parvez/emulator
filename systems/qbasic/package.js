/* Turns dropped files into a QBasic package, and back into the fixed list of
   files the fingerprint is made from.

   A package: { name, programs: {NAME.BAS: text}, data: Map(NAME: text),
                info: {NAME.BAS: {...}}, names, entry, entryReason, notes }
   Program text and data are strings of CP437 bytes (one character per byte),
   which is what the engine works with.

   Like DOS, QBasic sees one folder with upper-case names, so a package is
   flattened: "games/Nibbles.bas" becomes NIBBLES.BAS. */
(function () {
  'use strict';
  const QB = window.QB = window.QB || {};

  const PROGRAM_EXT = /\.(bas|old|bak|qb)$/i;
  const CP437_HIGH = 'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■\u00a0';
  const UNI_TO_437 = new Map();
  for (let i = 0; i < CP437_HIGH.length; i++) UNI_TO_437.set(CP437_HIGH[i], 128 + i);
  const CTRL_GLYPHS = '☺☻♥♦♣♠•◘○◙♂♀♪♫☼►◄↕‼¶§▬↨↑↓→←∟↔▲▼';
  for (let i = 0; i < CTRL_GLYPHS.length; i++) UNI_TO_437.set(CTRL_GLYPHS[i], i + 1);
  UNI_TO_437.set('⌂', 127);

  const latin1 = bytes => window.Emu.files.latin1(bytes);
  const toBytes = s => { const b = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i) & 255; return b; };
  // DOS line endings, so the same program saved on a Mac, on Windows or through git gets the same fingerprint
  const crlf = s => s.replace(/\r?\n/g, '\r\n');

  // CP437 bytes -> text to show people, and back (for the editor)
  const toUnicode = s => s.replace(/[\x80-\xff]/g, c => CP437_HIGH[c.charCodeAt(0) - 128]);
  function fromUnicode(text) {
    let out = '';
    for (const ch of text) {
      const c = ch.codePointAt(0);
      if (c < 128) out += ch;
      else if (UNI_TO_437.has(ch)) out += String.fromCharCode(UNI_TO_437.get(ch));
      else if (ch === '\u2018' || ch === '\u2019') out += "'";
      else if (ch === '\u201c' || ch === '\u201d') out += '"';
      else out += '?';
    }
    return out;
  }

  // file bytes -> CP437 text. Old files are CP437 already; files converted to
  // UTF-8 at some point are mapped back to PC characters.
  function decodeText(bytes) {
    let high = false;
    for (let i = 0; i < bytes.length; i++) if (bytes[i] >= 128) { high = true; break; }
    if (!high) return { text: latin1(bytes), encoding: 'ascii' };
    let utf;
    try { utf = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch (e) { utf = null; }
    if (utf == null) return { text: latin1(bytes), encoding: 'cp437' };
    utf = utf.replace(/^\ufeff/, '');
    // Two kinds of UTF-8 file turn up. A proper conversion has box drawing and
    // the like as real characters (U+2554 ...), and é as é. A file that was read
    // as Latin-1 before saving has every PC byte as the code point of the same
    // number, so it has nothing above U+00FF that PC characters use.
    let proper = false;
    for (const ch of utf) if (ch.codePointAt(0) > 255 && UNI_TO_437.has(ch)) { proper = true; break; }
    let out = '';
    for (const ch of utf) {
      const c = ch.codePointAt(0);
      if (c < 128) out += ch;
      else if (proper && UNI_TO_437.has(ch)) out += String.fromCharCode(UNI_TO_437.get(ch));
      else if (c < 256) out += String.fromCharCode(c);
      else if (UNI_TO_437.has(ch)) out += String.fromCharCode(UNI_TO_437.get(ch));
      else out += '?';
    }
    return { text: out, encoding: 'utf-8' };
  }

  // a one-line description from the comments at the top of a program
  function describe(src) {
    const lines = src.replace(/\r/g, '').split('\n').slice(0, 40);
    const words = [];
    for (const raw of lines) {
      const m = /^\s*(?:\d+\s+)?(?:'|REM\b)(.*)$/i.exec(raw);
      if (!m) { if (raw.trim() && words.length) break; else continue; }
      let t = m[1].replace(/[*=#~_\-]{3,}/g, ' ').replace(/^\s*\$\w+.*$/, '').trim();
      if (!t || /^[^A-Za-z]*$/.test(t)) continue;
      // "Q B a s i c   G o r i l l a s" -> "QBasic Gorillas"
      t = t.split(/\s{2,}/).map(seg => /^(\S )+\S$/.test(seg) ? seg.replace(/ /g, '') : seg).join(' ');
      words.push(t);
      if (words.join(' ').length > 160) break;
    }
    let d = words.join(' ').replace(/\s+/g, ' ').trim();
    if (d.length > 170) d = d.slice(0, 167).replace(/\s+\S*$/, '') + '…';
    return d;
  }

  // "QBASIC /RUN NIBBLES" in a .BAT file says which program starts the package
  function entryFromBat(text) {
    const m = /\b(?:QBASIC|QB|QBX)(?:\.EXE)?\s+\/RUN\s+([^\s"]+)/i.exec(text);
    if (!m) return null;
    let n = m[1].toUpperCase().replace(/^.*[\\/:]/, '');
    if (n.indexOf('.') < 0) n += '.BAS';
    return n;
  }

  function chooseEntry(programs, data) {
    const names = Object.keys(programs).sort();
    for (const [name, text] of data) {
      if (!/\.BAT$/.test(name)) continue;
      const e = entryFromBat(text);
      if (e && programs[e] != null) return { entry: e, entryReason: 'a .BAT file runs it' };
    }
    if (names.length === 1) return { entry: names[0], entryReason: 'it is the only program' };
    return { entry: null, entryReason: '' };
  }

  function programInfo(name, text, extra) {
    return Object.assign({ file: name, lines: text.split('\n').length, about: describe(text) }, extra || {});
  }

  // read: { name, files: [{path, bytes, date}], notes } from Emu.files.read
  function prepare(read) {
    const notes = read.notes.slice();
    const programs = {}, data = new Map(), info = {}, dupes = [];
    for (const f of read.files) {
      const base = f.path.replace(/^.*[\\/]/, '').toUpperCase();
      if (!base) continue;
      if (PROGRAM_EXT.test(base)) {
        if (programs[base] != null) { dupes.push(f.path); continue; }
        if (f.bytes[0] === 0xFC && f.bytes[1] === 0x00) {
          notes.push(base + ' was saved in QuickBASIC\u2019s binary format. Open it in QuickBASIC or QBasic, save it as text, and drop it again.');
          continue;
        }
        const d = decodeText(f.bytes);
        programs[base] = crlf(d.text);
        info[base] = programInfo(base, d.text, { date: f.date, encoding: d.encoding, path: f.path });
      } else if (data.has(base)) dupes.push(f.path);
      else data.set(base, latin1(f.bytes));
    }
    if (dupes.length) notes.push('Some files had the same name in different folders; the first one was used: ' + dupes.slice(0, 5).join(', ') + (dupes.length > 5 ? '…' : '') + '.');
    const names = Object.keys(programs).sort();
    if (!names.length) throw new Error('No QBasic programs (.BAS files) were found in what you dropped.');
    return Object.assign({ name: read.name, programs, data, info, names, notes }, chooseEntry(programs, data));
  }

  // the files a package runs, in a fixed form, for the fingerprint
  function canonical(pkg) {
    const out = [];
    for (const name of Object.keys(pkg.programs)) out.push({ name, bytes: toBytes(crlf(pkg.programs[name])) });
    for (const [name, text] of pkg.data) out.push({ name, bytes: toBytes(text) });
    return out;
  }

  // A copy of a package with one program added or changed (from the editor).
  // base is the package being edited, or null for a new program.
  function withProgram(base, file, text, baseInfo) {
    const programs = Object.assign({}, base ? base.programs : {});
    programs[file] = crlf(text);
    const data = new Map(base ? base.data : []);
    const info = {};
    for (const n of Object.keys(programs)) {
      info[n] = n === file ? programInfo(n, text, { edited: true })
        : (base && base.info && base.info[n]) || (baseInfo && baseInfo(n)) || programInfo(n, programs[n]);
    }
    const name = !base ? file
      : /, edited$/.test(base.name) ? base.name : base.name + ', edited';
    return {
      name, programs, data, info, names: Object.keys(programs).sort(),
      entry: file, entryReason: base ? 'you edited it' : 'you wrote it', notes: [],
      written: !base,
      edited: new Set([...(base && base.edited ? base.edited : []), file])
    };
  }

  QB.prepare = prepare;
  QB.canonical = canonical;
  QB.withProgram = withProgram;
  QB.toUnicode = toUnicode;
  QB.fromUnicode = fromUnicode;
  QB.toBytes = toBytes;
  QB.decodeBasText = decodeText;
})();
