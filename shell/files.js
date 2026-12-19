/* Reads whatever the person drops or picks (a .zip, a folder, loose files)
   into one flat list of files. Nothing here knows about any one system:
   each system decides what the files mean. No libraries: zips are read with
   the browser's own DecompressionStream. Nothing is uploaded anywhere. */
(function () {
  'use strict';
  const Emu = window.Emu = window.Emu || {};

  // files that operating systems leave behind and that no program needs
  const JUNK = /(^|\/)(__MACOSX|\.DS_Store|Thumbs\.db|desktop\.ini|\._[^/]*)(\/|$)/i;

  // bytes -> a string with one character per byte (code points 0-255)
  function latin1(bytes) {
    let s = '';
    for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
    return s;
  }

  // ---------- zip ----------
  function dosDate(d) {
    if (!d) return null;
    const y = 1980 + (d >> 9), m = (d >> 5) & 15, day = d & 31;
    if (m < 1 || m > 12 || day < 1) return null;
    return y + '-' + String(m).padStart(2, '0') + '-' + String(day).padStart(2, '0');
  }
  async function inflateRaw(bytes) {
    if (typeof DecompressionStream === 'undefined') throw new Error('This browser cannot open zip files. Unzip it and drop the folder instead.');
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }
  async function readZip(bytes, zipName, depth) {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let eocd = -1;
    for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error(zipName + ' is not a zip file this page can read.');
    const count = dv.getUint16(eocd + 10, true);
    let p = dv.getUint32(eocd + 16, true);
    const files = [], skipped = [];
    for (let n = 0; n < count; n++) {
      if (p + 46 > bytes.length || dv.getUint32(p, true) !== 0x02014b50) break;
      const flags = dv.getUint16(p + 8, true), method = dv.getUint16(p + 10, true);
      const date = dv.getUint16(p + 14, true);
      const csize = dv.getUint32(p + 20, true);
      const nlen = dv.getUint16(p + 28, true), xlen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true);
      const local = dv.getUint32(p + 42, true);
      const nameBytes = bytes.subarray(p + 46, p + 46 + nlen);
      const name = (flags & 0x800) ? new TextDecoder().decode(nameBytes) : latin1(nameBytes);
      p += 46 + nlen + xlen + clen;
      if (/\/$/.test(name) || JUNK.test(name)) continue;
      if (flags & 1) { skipped.push(name + ' (password protected)'); continue; }
      const start = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true);
      const raw = bytes.subarray(start, start + csize);
      let data;
      if (method === 0) data = raw.slice();
      else if (method === 8) data = await inflateRaw(raw);
      else { skipped.push(name + ' (unsupported compression)'); continue; }
      if (/\.zip$/i.test(name) && depth < 2) {
        const inner = await readZip(data, name, depth + 1);
        files.push(...within(name, inner.files)); skipped.push(...inner.skipped);
        continue;
      }
      files.push({ path: name, bytes: data, date: dosDate(date) });
    }
    return { files, skipped };
  }

  // A zip that sits in a folder opens into a folder of its own name there
  // (CG/OLD.ZIP -> CG/OLD/...), so its files don't mix with the others.
  // A zip on its own, at the top, opens at the top.
  function within(zipPath, files) {
    const slash = zipPath.lastIndexOf('/');
    if (slash < 0) return files;
    const prefix = zipPath.slice(0, slash + 1) + zipPath.slice(slash + 1).replace(/\.zip$/i, '') + '/';
    return files.map(f => Object.assign({}, f, { path: prefix + f.path }));
  }

  // ---------- where files come from ----------
  function readEntry(entry, prefix) {
    return new Promise(resolve => {
      if (entry.isFile) {
        entry.file(f => resolve([{ path: prefix + f.name, file: f }]), () => resolve([{ path: prefix + entry.name, file: null }]));
      } else if (entry.isDirectory) {
        const reader = entry.createReader(), all = [];
        const more = () => reader.readEntries(async list => {
          if (!list.length) {
            const nested = await Promise.all(all.map(e => readEntry(e, prefix + entry.name + '/')));
            resolve([].concat(...nested));
          } else { all.push(...list); more(); }
        }, () => resolve([]));
        more();
      } else resolve([]);
    });
  }
  // a drop: { list: [{path, file}], rootName }
  async function fromDataTransfer(dt) {
    const items = dt.items ? [...dt.items].filter(i => i.kind === 'file') : [];
    const entries = items.map(i => i.webkitGetAsEntry && i.webkitGetAsEntry()).filter(Boolean);
    if (entries.length) {
      const lists = await Promise.all(entries.map(e => readEntry(e, '')));
      return { list: [].concat(...lists), rootName: entries.length === 1 ? entries[0].name : null };
    }
    return fromFileList(dt.files || []);
  }
  // a file picker (with or without webkitdirectory)
  function fromFileList(fileList) {
    const files = [...fileList];
    const rel = files.length && files[0].webkitRelativePath;
    return { list: files.map(f => ({ path: f.webkitRelativePath || f.name, file: f })), rootName: rel ? rel.split('/')[0] : null };
  }

  // Strip one folder that every file sits in, so a folder and a zip of that folder read the same.
  function stripCommonFolder(files) {
    for (;;) {
      if (!files.length) return files;
      const first = files[0].path.split('/');
      if (first.length < 2) return files;
      const top = first[0] + '/';
      if (!files.every(f => f.path.startsWith(top))) return files;
      files = files.map(f => Object.assign({}, f, { path: f.path.slice(top.length) }));
    }
  }

  // input: { list: [{path, file?|bytes?, date?}], rootName? }
  // returns { name, files: [{path, bytes, date}], notes: [string] }
  async function read(input) {
    const notes = [], files = [], unreadable = [];
    let zips = 0, zipName = null;
    for (const item of input.list) {
      if (JUNK.test(item.path)) continue;
      let bytes;
      try { bytes = item.bytes || new Uint8Array(await item.file.arrayBuffer()); }
      catch (e) { unreadable.push(item.path); continue; }
      const date = item.date || (item.file && item.file.lastModified ? new Date(item.file.lastModified).toISOString().slice(0, 10) : null);
      if (/\.zip$/i.test(item.path)) {
        zips++; zipName = item.path.replace(/^.*\//, '');
        const z = await readZip(bytes, zipName, 0);
        files.push(...within(item.path, z.files));
        z.skipped.forEach(s => notes.push('Skipped ' + s + '.'));
      } else files.push({ path: item.path, bytes, date });
    }
    if (unreadable.length) notes.push('Could not read ' + unreadable.slice(0, 3).join(', ') + (unreadable.length > 3 ? ' and ' + (unreadable.length - 3) + ' more' : '') + '.');
    const name = zips === 1 && input.list.length === 1 ? zipName
      : (input.rootName || (input.list.length === 1 ? input.list[0].path.replace(/^.*\//, '') : 'Your files'));
    return { name, files: stripCommonFolder(files), notes };
  }

  Emu.files = { read, fromDataTransfer, fromFileList, latin1 };
})();
