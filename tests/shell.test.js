// Tests for the shell: reading files, fingerprints and picking a system.
'use strict';
const zlib = require('zlib');

const enc = s => new TextEncoder().encode(s);

// a small zip file, built here so the test needs no fixtures
function makeZip(files) {
  const locals = [], centrals = [];
  let offset = 0;
  for (const f of files) {
    const name = Buffer.from(f.path, 'utf8');
    const raw = Buffer.from(f.bytes);
    const data = f.store ? raw : zlib.deflateRawSync(raw);
    const crc = zlib.crc32 ? zlib.crc32(raw) : 0;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x800, 6);
    local.writeUInt16LE(f.store ? 0 : 8, 8); local.writeUInt16LE(0, 10); local.writeUInt16LE((14 << 9) | (6 << 5) | 3, 12);
    local.writeUInt32LE(crc, 14); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(name.length, 26); local.writeUInt16LE(0, 28);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(0x800, 8);
    central.writeUInt16LE(f.store ? 0 : 8, 10); central.writeUInt16LE(0, 12); central.writeUInt16LE((14 << 9) | (6 << 5) | 3, 14);
    central.writeUInt32LE(crc, 16); central.writeUInt32LE(data.length, 20); central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(name.length, 28); central.writeUInt32LE(offset, 42);
    locals.push(local, name, data);
    centrals.push(central, name);
    offset += 30 + name.length + data.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, cd, end]));
}

module.exports = async function (t) {
  t.load('shell/files.js');
  t.load('shell/hash.js');
  t.load('shell/systems.js');
  const Emu = window.Emu;

  t.section('Fingerprints');
  // This value was worked out separately from the format described in shell/hash.js.
  // If it changes, every link anyone has made stops working: change the format version instead.
  const sample = [{ name: 'HELLO.BAS', bytes: enc('PRINT "Hello"\r\n') }, { name: 'A.DAT', bytes: new Uint8Array([0, 1, 2, 255]) }];
  const fp = await Emu.fingerprint('qbasic', sample);
  t.check(fp === '54qobtxwsomho5frqefkdhzbty', 'known fingerprint, got ' + fp);
  t.check(Emu.isFingerprint(fp), 'isFingerprint accepts a fingerprint');
  t.check(!Emu.isFingerprint('new') && !Emu.isFingerprint(fp.toUpperCase()) && !Emu.isFingerprint(fp + 'a'), 'isFingerprint rejects other words');
  t.check(await Emu.fingerprint('qbasic', [...sample].reverse()) === fp, 'file order does not matter');
  t.check(await Emu.fingerprint('other', sample) !== fp, 'the system is part of the fingerprint');
  t.check(await Emu.fingerprint('qbasic', [sample[0], { name: 'A.DAT', bytes: new Uint8Array([0, 1, 2, 254]) }]) !== fp, 'one changed byte changes the fingerprint');
  t.check(await Emu.fingerprint('qbasic', [{ name: 'AB', bytes: enc('C') }]) !== await Emu.fingerprint('qbasic', [{ name: 'A', bytes: enc('BC') }]), 'names and contents cannot run together');
  // the plain-JavaScript SHA-256 (used on pages without crypto.subtle) must match the real one
  const nodeCrypto = require('crypto');
  let same = true;
  for (const n of [0, 1, 55, 56, 63, 64, 65, 119, 120, 1000, 100000]) {
    const data = nodeCrypto.randomBytes(n);
    Emu.forceBuiltInSha256 = true;
    const mine = Buffer.from(await Emu.sha256(new Uint8Array(data))).toString('hex');
    Emu.forceBuiltInSha256 = false;
    if (mine !== nodeCrypto.createHash('sha256').update(data).digest('hex')) { same = false; t.check(false, 'built-in SHA-256 differs for ' + n + ' bytes'); }
  }
  t.check(same, 'the built-in SHA-256 matches the real one for every length tried');
  Emu.forceBuiltInSha256 = true;
  t.check(await Emu.fingerprint('qbasic', sample) === fp, 'pages without crypto.subtle give the same fingerprint');
  Emu.forceBuiltInSha256 = false;
  let threw = false;
  try { await Emu.fingerprint('qbasic', [sample[0], sample[0]]); } catch (e) { threw = true; }
  t.check(threw, 'two files with one name are refused');

  t.section('Reading files');
  const files = [
    { path: 'Games/NIBBLES.BAS', bytes: enc('PRINT 1\r\n') },
    { path: 'Games/data/SCORES.DAT', bytes: new Uint8Array([1, 2, 3]) },
    { path: 'Games/.DS_Store', bytes: new Uint8Array([9]) },
    { path: 'Games/__MACOSX/._NIBBLES.BAS', bytes: new Uint8Array([9]) }
  ];
  const folder = await Emu.files.read({ list: files, rootName: 'Games' });
  t.check(folder.name === 'Games', 'a folder is named after itself');
  t.check(folder.files.map(f => f.path).join() === 'NIBBLES.BAS,data/SCORES.DAT', 'junk files are dropped and the shared folder is stripped, got ' + folder.files.map(f => f.path).join());

  if (typeof DecompressionStream === 'undefined') {
    console.log('  (skipping zip checks: this Node has no DecompressionStream)');
  } else {
    const zip = makeZip([
      { path: 'Games/NIBBLES.BAS', bytes: enc('PRINT 1\r\n') },
      { path: 'Games/data/SCORES.DAT', bytes: new Uint8Array([1, 2, 3]), store: true },
      { path: '__MACOSX/Games/._NIBBLES.BAS', bytes: new Uint8Array([9]) }
    ]);
    const zipped = await Emu.files.read({ list: [{ path: 'games.zip', bytes: zip }] });
    t.check(zipped.name === 'games.zip', 'a zip is named after itself');
    t.check(zipped.files.map(f => f.path).join() === 'NIBBLES.BAS,data/SCORES.DAT', 'a zip reads the same as the folder, got ' + zipped.files.map(f => f.path).join());
    t.check(Buffer.from(zipped.files[0].bytes).equals(Buffer.from(enc('PRINT 1\r\n'))), 'deflated files come out byte for byte');
    t.check(zipped.files[0].date === '1994-06-03', 'zip dates are read, got ' + zipped.files[0].date);
    const nested = await Emu.files.read({ list: [{ path: 'outer.zip', bytes: makeZip([{ path: 'inner.zip', bytes: zip, store: true }]) }] });
    t.check(nested.files.length === 2, 'a zip inside a zip is opened');
    // a zip that sits in a folder opens into a folder of its own name, beside the other files
    const inFolder = await Emu.files.read({ list: [
      { path: 'Apps/CG/OLD.ZIP', bytes: makeZip([{ path: 'VIEW.PRG', bytes: enc('? 1\r\n') }]) },
      { path: 'Apps/CG/VIEW.PRG', bytes: enc('? 2\r\n') },
      { path: 'Apps/MENU.PRG', bytes: enc('? 3\r\n') }
    ], rootName: 'Apps' });
    t.check(inFolder.files.map(f => f.path).sort().join() === 'CG/OLD/VIEW.PRG,CG/VIEW.PRG,MENU.PRG', 'a zip inside a folder keeps its files apart from the folder\'s own, got ' + inFolder.files.map(f => f.path).sort().join());
    let bad = null;
    try { await Emu.files.read({ list: [{ path: 'broken.zip', bytes: enc('not a zip') }] }); } catch (e) { bad = e.message; }
    t.check(bad && /not a zip file/.test(bad), 'a broken zip gets a plain message');
  }

  t.section('Picking a system');
  t.check(Emu.detectSystem([{ path: 'x/GAME.bas' }]) === Emu.findSystem('qbasic'), '.bas files go to QBasic');
  const dbase = Emu.findSystem('dbase');
  t.check(!!dbase && Emu.detectSystem([{ path: 'CG/CG.PRG' }, { path: 'CG/W.DBF' }]) === dbase, '.prg and .dbf files go to dBase');
  t.check(Emu.detectSystem([{ path: 'A.BAS' }, { path: 'B.BAS' }, { path: 'C.BAS' }, { path: 'DATA.DBF' }]) === Emu.findSystem('qbasic'), 'a table among QBasic programs stays with QBasic');
  t.check(Emu.detectSystem([{ path: 'readme.txt' }, { path: 'x.old' }]) === null, 'files no system claims go nowhere');
  // a system's styles must only apply on its own pages, never on the landing page or other systems
  const fs = require('fs'), path = require('path');
  for (const s of Emu.systems) {
    for (const href of s.styles || []) {
      const css = fs.readFileSync(path.join(t.root, href), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
      const loose = [];
      for (const m of css.matchAll(/([^{}]+)\{/g)) {
        const head = m[1].trim();
        if (head.startsWith('@')) continue;
        for (const sel of head.split(',')) if (!sel.trim().startsWith('body[data-view="' + s.id + '"]')) loose.push(sel.trim());
      }
      t.check(!loose.length, href + ' scopes every rule to body[data-view="' + s.id + '"]' + (loose.length ? ', not: ' + loose.slice(0, 3).join(' | ') : ''));
    }
  }
  const ids = new Set();
  for (const s of Emu.systems) {
    t.check(/^[a-z0-9-]+$/.test(s.id) && s.id !== 'new' && !ids.has(s.id), 'system id ' + s.id + ' is a plain, unique word');
    ids.add(s.id);
    t.check(s.name && s.about && s.accepts && Array.isArray(s.links) && s.scripts.length, s.id + ' has everything the home page needs');
  }
};
