/* Turns dropped files into a dBase package, and back into the files its address
   is made from.

   A package: { name, disk: Map(path -> bytes), programs: [path], info: {path: {...}},
                entry, entryReason, notes }
   Paths keep their folders (dBase apps live in folders of their own, and the
   same name can turn up in two of them), upper-cased with / between folders.
   Programs get DOS line endings, so a copy saved anywhere gets the same address.
   dBase's own files and other machine code are left out: they don't run here. */
(function () {
  'use strict';
  const DB = window.DB;

  const PROGRAM = /\.(PRG|PRC)$/;
  const DBASE_OWN = /^(DBASE\.(EXE|COM|OVL|MSG)|DBASEINL\.OVL|HELP\.DBS|ASSIST\.HLP)$/;
  const MACHINE_CODE = /\.(EXE|COM|OVL|SYS|DLL|BIN|PIF)$/;
  const base = p => p.replace(/^.*\//, '');
  const dir = p => { const i = p.lastIndexOf('/'); return i < 0 ? '' : p.slice(0, i); };
  const join = (d, n) => d ? d + '/' + n : n;
  const toCrlf = bytes => DB.toBytes(DB.latin1(bytes).replace(/\r\n|\r|\n/g, '\r\n'));
  const normName = n => n.toUpperCase().replace(/\\/g, '/').replace(/^[A-Z]:/, '').replace(/^\.?\/+/, '');
  const withPrg = n => base(n).indexOf('.') >= 0 ? n : n + '.PRG';
  const list = (paths, n) => paths.slice(0, n).join(', ') + (paths.length > n ? ' and ' + (paths.length - n) + ' more' : '');

  // a one-line description from the comments at the top of a program
  function describe(text) {
    const words = [];
    for (const raw of text.split(/\r\n|\r|\n/).slice(0, 30)) {
      const line = raw.trim();
      if (!line) { if (words.length) break; continue; }
      const m = /^(?:\*+|NOTE\b|&&)(.*)$/i.exec(line);
      if (!m) break;
      const t = m[1].replace(/\*+/g, ' ').replace(/[=#~_\-]{3,}/g, ' ').trim();
      if (t && /[A-Za-z]/.test(t)) words.push(t);
      if (words.join(' ').length > 140) break;
    }
    let d = words.join(' ').replace(/\s+/g, ' ').trim();
    if (d.length > 160) d = d.slice(0, 157).replace(/\s+\S*$/, '') + '…';
    return d;
  }

  // programs that some other program runs (DO name, SET PROCEDURE TO name)
  function runBy(disk, programs) {
    const used = new Set();
    const refRe = [/^\s*DO\s+(?!WHIL|CASE)([A-Za-z0-9_\\/.:-]+)/gim, /^\s*SET\s+PROC\w*\s+TO\s+([A-Za-z0-9_\\/.:-]+)/gim];
    for (const p of programs) {
      const text = DB.latin1(disk.get(p));
      for (const re of refRe) {
        re.lastIndex = 0;
        let m;
        while ((m = re.exec(text))) {
          const n = withPrg(normName(m[1]));
          for (const cand of [join(dir(p), n), n]) if (cand !== p && disk.has(cand)) { used.add(cand); break; }
        }
      }
    }
    return used;
  }

  function chooseEntry(disk, programs) {
    // only a CONFIG.DB at the top decides: one inside an app's folder doesn't speak for the others
    if (disk.has('CONFIG.DB')) {
      const m = /^\s*COMMAND\s*=\s*DO\s+(\S+)/im.exec(DB.latin1(disk.get('CONFIG.DB')));
      const target = m && withPrg(normName(m[1]));
      if (target && disk.has(target)) return { entry: target, entryReason: 'CONFIG.DB starts it' };
    }
    if (programs.length === 1) return { entry: programs[0], entryReason: 'it is the only program' };
    const used = runBy(disk, programs);
    const roots = programs.filter(p => !used.has(p));
    if (roots.length === 1) return { entry: roots[0], entryReason: 'no other program runs it' };
    return { entry: null, entryReason: '' };
  }

  // read: { name, files: [{path, bytes, date}], notes } from Emu.files.read
  function prepare(read) {
    const notes = read.notes.slice();
    const disk = new Map(), info = {}, own = [], machine = [], dupes = [];
    for (const f of read.files) {
      const p = normName(f.path);
      if (!base(p)) continue;
      if (DBASE_OWN.test(base(p))) { own.push(base(p)); continue; }
      if (MACHINE_CODE.test(p)) { machine.push(p); continue; }
      if (disk.has(p)) { dupes.push(f.path); continue; }
      if (PROGRAM.test(p)) {
        const bytes = toCrlf(f.bytes);
        disk.set(p, bytes);
        const text = DB.latin1(bytes);
        info[p] = { file: p, folder: dir(p), lines: text.split('\r\n').length, about: describe(text), date: f.date || null };
      } else disk.set(p, f.bytes);
    }
    if (own.length) notes.push('Left out dBase\u2019s own files (' + list([...new Set(own)], 4) + '): they are not needed here.');
    if (machine.length) notes.push('Left out programs that cannot run in the browser: ' + list(machine, 4) + '.');
    if (dupes.length) notes.push('Some files appeared twice; the first copy was used: ' + list(dupes, 4) + '.');
    const programs = [...disk.keys()].filter(p => PROGRAM.test(p)).sort((a, b) => (dir(a) + '\u0000' + base(a)) < (dir(b) + '\u0000' + base(b)) ? -1 : 1);
    if (!programs.length) throw new Error('No dBase programs (.PRG files) were found in what you dropped.');
    return Object.assign({ name: read.name, disk, programs, info, notes }, chooseEntry(disk, programs));
  }

  // the files a package runs, for the fingerprint
  function canonical(pkg) {
    return [...pkg.disk].map(([name, bytes]) => ({ name, bytes }));
  }

  DB.prepare = prepare;
  DB.canonical = canonical;
  DB.describeProgram = describe;
})();
