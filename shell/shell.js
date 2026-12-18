/* The shell: addresses, the home page, drag and drop, file pickers, and
   loading a system's code when it is opened.

   Addresses
     /                 the home page: the systems, and a place to drop files
     /<system>         the system's own start page
     /<system>/new     a blank program, for systems that have an editor
     /<system>/<hash>  a package of files, named by its fingerprint (hash.js)

   Nothing is stored: packages live in this tab's memory. Opening a /<system>/<hash>
   link anywhere else asks for the same files, and runs them if they match.

   A system's code calls Emu.defineSystem(id, impl) with
     impl.prepare(read)       files from Emu.files.read -> a package (throws an Error to refuse)
     impl.canonical(pkg)      a package -> [{name, bytes}], the files it runs, for the fingerprint
     impl.mount(el, shell)    builds its view inside el and returns { show(state), hide() }
   The shell object it gets: setTitle(text), setStatus(text), openFiles(), openFolder(),
   go(path), and commit(pkg, opts) to run a package it made itself.
   show(state) gets one of
     { kind: 'default' }                     /<system>
     { kind: 'new' }                         /<system>/new
     { kind: 'package', pkg, hash, note?, run?, editor? }
     { kind: 'missing', hash }               a link to files this tab has not seen */
(function () {
  'use strict';
  const Emu = window.Emu;
  const $ = id => document.getElementById(id);

  const impls = new Map();      // system id -> its implementation, once its scripts have run
  const assets = new Map();     // system id -> promise for loading its scripts
  const views = new Map();      // system id -> { el, view }
  const packages = new Map();   // "<system>/<hash>" -> package (this tab only)
  let current = { home: true };
  let pending = null;           // options for the next package shown (set by commit)
  let routeToken = 0;

  Emu.defineSystem = (id, impl) => { impls.set(id, impl); };

  // ---------- the menu bar (the address, as a path) and the status line ----------
  function setTitle(title) {
    $('title').textContent = title || '';
    $('crumb-title').hidden = !title;
    const parts = [title, current.sys && current.sys.name].filter(Boolean);
    document.title = parts.length ? parts.join(' \u2013 ') + ' \u2013 emulator.sh' : 'emulator.sh';
  }
  // on the landing page messages appear under the drop area; on a system's page, in its footer
  function setStatus(text) { $(current.home ? 'home-status' : 'status').textContent = text; }

  // ---------- loading a system ----------
  function loadAssets(sys) {
    if (assets.has(sys.id)) return assets.get(sys.id);
    const p = (async () => {
      for (const href of sys.styles || []) {
        await new Promise(resolve => {
          const l = document.createElement('link');
          l.rel = 'stylesheet'; l.href = href;
          l.onload = l.onerror = resolve;
          document.head.appendChild(l);
        });
      }
      for (const src of sys.scripts) {
        await new Promise((resolve, reject) => {
          const s = document.createElement('script');
          s.src = src; s.async = false;
          s.onload = resolve;
          s.onerror = () => reject(new Error('Could not load ' + sys.name + '. Check your connection and reload the page.'));
          document.head.appendChild(s);
        });
      }
      if (!impls.has(sys.id)) throw new Error(sys.name + ' did not start.');
      return impls.get(sys.id);
    })();
    p.catch(() => assets.delete(sys.id));      // let a later try load it again
    assets.set(sys.id, p);
    return p;
  }

  async function openSystem(sys) {
    if (views.has(sys.id)) return views.get(sys.id);
    const impl = await loadAssets(sys);
    if (views.has(sys.id)) return views.get(sys.id);
    const el = document.createElement('div');
    el.className = 'view';
    el.dataset.system = sys.id;
    el.hidden = true;
    $('views').appendChild(el);
    const view = impl.mount(el, shellFor(sys));
    const entry = { el, view, impl };
    views.set(sys.id, entry);
    return entry;
  }

  // what a system's view can ask of the shell
  function shellFor(sys) {
    return {
      setTitle, setStatus,
      openFiles: () => $('open-files').click(),
      openFolder: () => $('open-folder').click(),
      go: navigate,
      // run a package the system made itself (for example from its editor)
      commit: (pkg, opts) => commit(sys, pkg, opts)
    };
  }

  // ---------- packages ----------
  async function commit(sys, pkg, opts) {
    let hash;
    try {
      const impl = await loadAssets(sys);
      hash = await Emu.fingerprint(sys.id, impl.canonical(pkg));
    } catch (e) {
      setStatus('Could not open these files: ' + (e && e.message || e));
      return null;
    }
    packages.set(sys.id + '/' + hash, pkg);
    pending = Object.assign({}, opts || {});
    if (current.sys === sys && current.missing) {
      pending.note = current.hash === hash
        ? 'These are the files the link was made for.'
        : 'These files are not the ones the link was made for, so the address changed to match them.';
    }
    const target = '/' + sys.id + '/' + hash;
    navigate(target, location.pathname === target);
    return hash;
  }

  async function loadInput(input) {
    setStatus('Reading files\u2026');
    try {
      const read = await Emu.files.read(input);
      if (!read.files.length) { setStatus('There were no files in what you dropped.'); return; }
      const here = current.sys;
      const sys = here && here.detect(read.files) > 0 ? here : Emu.detectSystem(read.files);
      if (!sys) {
        setStatus('None of the systems here can run these files. ' + Emu.systems.map(s => s.name + ' takes ' + s.accepts).join('; ') + '.');
        return;
      }
      setStatus('Opening ' + read.name + '\u2026');
      const impl = await loadAssets(sys);
      await commit(sys, impl.prepare(read));
    } catch (e) {
      setStatus(e && e.message ? e.message : 'Could not read those files.');
    }
  }

  // ---------- routing ----------
  function navigate(path, replace) {
    if (replace) history.replaceState(null, '', path);
    else history.pushState(null, '', path);
    route();
  }

  function leaveCurrent() {
    if (current.home) $('view-home').hidden = true;
    else { current.view.hide(); current.el.hidden = true; }
  }

  function showHome(message) {
    leaveCurrent();
    current = { home: true };
    document.body.dataset.view = 'home';
    $('view-home').hidden = false;
    $('crumb-system').hidden = true;
    setTitle(null);
    $('drop-label').textContent = 'Drop to run these files';
    $('status').textContent = '';
    setStatus(message || '');
  }

  async function route() {
    const token = ++routeToken;
    const parts = location.pathname.split('/').filter(Boolean);
    if (!parts.length) { showHome(); return; }
    const sys = Emu.findSystem(parts[0].toLowerCase());
    const arg = parts[1] ? parts[1].toLowerCase() : null;
    if (!sys || parts.length > 2 || (arg && arg !== 'new' && !Emu.isFingerprint(arg))) {
      showHome('There is nothing at ' + decodeURI(location.pathname) + '. Pick a system below.');
      return;
    }
    let entry;
    try { entry = await openSystem(sys); }
    catch (e) { if (token === routeToken) showHome(e.message); return; }
    if (token !== routeToken) return;

    let state;
    if (!arg) state = { kind: 'default' };
    else if (arg === 'new') state = { kind: 'new' };
    else {
      const pkg = packages.get(sys.id + '/' + arg);
      state = pkg ? Object.assign({ kind: 'package', pkg, hash: arg }, pending || {}) : { kind: 'missing', hash: arg };
    }
    pending = null;

    if (current.sys !== sys) {
      leaveCurrent();
      entry.el.hidden = false;
      document.body.dataset.view = sys.id;
      $('crumb-system-link').textContent = sys.name;
      $('crumb-system-link').href = '/' + sys.id;
      $('crumb-system').hidden = false;
      $('drop-label').textContent = 'Drop to open these files in ' + sys.name;
    }
    current = { sys, el: entry.el, view: entry.view, hash: arg, missing: state.kind === 'missing' };
    try { entry.view.show(state); }
    catch (e) { setStatus('Something went wrong showing this page: ' + (e && e.message || e)); }
  }

  // ---------- home page ----------
  function buildHome() {
    const list = $('system-list');
    for (const s of Emu.systems) {
      const li = document.createElement('li');
      li.className = 'system';
      const text = document.createElement('div');
      const h = document.createElement('h3'); h.textContent = s.name;
      const p = document.createElement('p'); p.textContent = s.about;
      text.append(h, p);
      const links = document.createElement('p'); links.className = 'system-links';
      for (const l of s.links) {
        const link = document.createElement('a');
        link.href = l.path; link.textContent = l.label;
        links.appendChild(link);
      }
      li.append(text, links);
      list.appendChild(li);
    }
    $('home-open').addEventListener('click', () => $('open-files').click());
    $('home-open-folder').addEventListener('click', () => $('open-folder').click());
  }

  // ---------- pickers, drag and drop, links ----------
  for (const id of ['open-files', 'open-folder']) {
    $(id).addEventListener('change', e => {
      if (e.target.files.length) loadInput(Emu.files.fromFileList(e.target.files));
      e.target.value = '';
    });
  }
  const overlay = $('drop-overlay');
  let dragDepth = 0;
  const hasFiles = e => e.dataTransfer && [...(e.dataTransfer.types || [])].indexOf('Files') >= 0;
  document.addEventListener('dragenter', e => { if (!hasFiles(e)) return; e.preventDefault(); dragDepth++; overlay.hidden = false; });
  document.addEventListener('dragover', e => { if (!hasFiles(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; });
  document.addEventListener('dragleave', e => { if (!hasFiles(e)) return; dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) overlay.hidden = true; });
  document.addEventListener('drop', async e => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth = 0; overlay.hidden = true;
    loadInput(await Emu.files.fromDataTransfer(e.dataTransfer));
  });
  // links inside the site change the page without reloading it, so packages stay in memory
  document.addEventListener('click', e => {
    const a = e.target.closest && e.target.closest('a[href]');
    if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || a.target) return;
    if (a.hasAttribute('download')) return;
    const url = new URL(a.href, location.href);
    if (url.origin !== location.origin || !/^https?:$/.test(url.protocol)) return;
    e.preventDefault();
    if (url.pathname !== location.pathname) navigate(url.pathname);
  });
  window.addEventListener('popstate', route);

  buildHome();
  route();
})();
