/* The QBasic page: screen, program menu, about panel, keypad and editor.
   The shell (shell/shell.js) owns the address, the title and drag and drop;
   this file shows whatever package the shell hands it. */
(function () {
  'use strict';
  const QB = window.QB;

  const TEMPLATE = `
  <div class="qb">
    <div class="qb-main">
      <section class="frame screen-frame" aria-labelledby="monitor-title">
        <h2 class="frame-title" id="monitor-title"><span id="current-file">QBASIC</span></h2>
        <div class="screen-wrap" id="screen-wrap" tabindex="0" aria-label="Program screen. Click here, then use your keyboard.">
          <canvas id="screen" width="640" height="480"></canvas>
          <div class="dialog error-dialog" id="error-dialog" role="alertdialog" aria-labelledby="error-message" hidden>
            <p class="dialog-msg" id="error-message"></p>
            <p class="dialog-where" id="error-where"></p>
            <pre class="dialog-line" id="error-line"></pre>
            <p class="buttons dialog-buttons">
              <button type="button" class="btn" id="err-source">Edit the line</button>
              <button type="button" class="btn" id="err-again">Run again</button>
            </p>
          </div>
        </div>
      </section>
      <div class="toolbar" role="toolbar" aria-label="Program">
        <button type="button" class="btn" id="btn-run">Run</button>
        <button type="button" class="btn" id="btn-close">Stop</button>
        <button type="button" class="btn" id="btn-edit" aria-pressed="false" aria-controls="editor-win">Edit</button>
        <button type="button" class="btn" id="btn-keys" aria-pressed="false" aria-controls="keypad">Keys</button>
        <button type="button" class="btn" id="btn-sound" aria-pressed="true">Sound on</button>
        <button type="button" class="btn" id="btn-full">Full screen</button>
        <label class="speed">Speed
          <select id="speed">
            <option value="25000">Slow (25%)</option>
            <option value="50000">Half speed</option>
            <option value="100000" selected>1990s PC</option>
            <option value="200000">2&times; faster</option>
            <option value="400000">4&times; faster</option>
            <option value="1000000">10&times; faster</option>
            <option value="max">As fast as possible</option>
          </select>
        </label>
      </div>

      <section class="frame editor-frame" id="editor-win" aria-labelledby="editor-title" hidden>
        <h2 class="frame-title" id="editor-title"><span id="editor-name">UNTITLED.BAS</span></h2>
        <div class="editor">
          <pre class="gutter" id="gutter" aria-hidden="true">1</pre>
          <textarea id="editor" wrap="off" spellcheck="false" autocomplete="off" autocapitalize="off"
            aria-label="Program text" placeholder="Type or paste a QBasic program."></textarea>
        </div>
        <div class="toolbar editor-bar">
          <button type="button" class="btn" id="ed-run">Run</button>
          <button type="button" class="btn" id="ed-revert" hidden>Undo my changes</button>
          <button type="button" class="btn" id="ed-save">Save to your computer</button>
          <button type="button" class="btn" id="btn-editor-close">Close</button>
          <p class="ed-status" id="ed-status" role="status"></p>
        </div>
      </section>

      <section class="dialog keypad" id="keypad" aria-labelledby="keypad-title" hidden>
        <h2 class="dialog-title" id="keypad-title"><span>Keys</span></h2>
        <p class="hint">Keys your keyboard may not have, or that the browser keeps for itself.</p>
        <div class="keypad-keys">
          <div class="special-keys">
            <button type="button" class="key" data-code="Escape" data-key="Escape">Esc</button>
            <button type="button" class="key" data-code="Escape" data-key="Escape" data-mods="ctrl">Ctrl+Esc</button>
            <button type="button" class="key" data-code="F4" data-key="F4" data-mods="alt">Alt+F4</button>
            <button type="button" class="key" data-code="F4" data-key="F4" data-mods="ctrl">Ctrl+F4</button>
            <button type="button" class="key" data-code="F2" data-key="F2">F2</button>
            <button type="button" class="key" data-code="F3" data-key="F3">F3</button>
            <button type="button" class="key" data-code="F4" data-key="F4">F4</button>
            <button type="button" class="key" data-code="F10" data-key="F10">F10</button>
          </div>
          <div class="numpad" aria-label="Numeric keypad">
            <button type="button" class="key" data-code="Numpad7" data-key="7">7</button>
            <button type="button" class="key" data-code="Numpad8" data-key="8" aria-label="8, up">8<span aria-hidden="true">&uarr;</span></button>
            <button type="button" class="key" data-code="Numpad9" data-key="9">9</button>
            <button type="button" class="key" data-code="NumpadSubtract" data-key="-" aria-label="minus">&minus;</button>
            <button type="button" class="key" data-code="Numpad4" data-key="4" aria-label="4, left">4<span aria-hidden="true">&larr;</span></button>
            <button type="button" class="key" data-code="Numpad5" data-key="5">5</button>
            <button type="button" class="key" data-code="Numpad6" data-key="6" aria-label="6, right">6<span aria-hidden="true">&rarr;</span></button>
            <button type="button" class="key" data-code="NumpadAdd" data-key="+" aria-label="plus">+</button>
            <button type="button" class="key" data-code="Numpad1" data-key="1">1</button>
            <button type="button" class="key" data-code="Numpad2" data-key="2" aria-label="2, down">2<span aria-hidden="true">&darr;</span></button>
            <button type="button" class="key" data-code="Numpad3" data-key="3">3</button>
            <button type="button" class="key tall" data-code="NumpadEnter" data-key="Enter">Enter</button>
            <button type="button" class="key wide" data-code="Numpad0" data-key="0">0</button>
            <button type="button" class="key" data-code="NumpadDecimal" data-key=".">.</button>
          </div>
        </div>
        <button type="button" class="btn type-btn" id="btn-type">Type letters</button>
        <input type="text" id="type-input" class="type-input" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="Type to send keys to the program">
      </section>
    </div>

    <aside class="qb-side">
      <section class="dialog programs" aria-labelledby="programs-title">
        <h2 class="dialog-title" id="programs-title"><span>Programs</span></h2>
        <p class="pkg-name" id="pkg-name">QBasic</p>
        <div class="pkg-notes" id="pkg-notes" hidden></div>
        <nav class="menu" id="menu" aria-label="Programs"></nav>
        <p class="buttons side-buttons">
          <button type="button" class="btn" id="btn-open">Open files</button>
          <button type="button" class="btn" id="btn-open-folder">Open a folder</button>
          <a class="btn" id="btn-new" href="/qbasic/new">New program</a>
        </p>
      </section>
      <section class="dialog info" aria-labelledby="info-title">
        <h2 class="dialog-title" id="info-title"><span>About</span></h2>
        <div id="info"></div>
      </section>
    </aside>
  </div>`;

  const lines = s => s.replace(/\r\n|\r|\n/g, '\r\n');

  function mount(root, shell) {
    root.innerHTML = TEMPLATE;
    const $ = id => document.getElementById(id);

    // ---------- packages ----------
    const NEW_FILE = 'UNTITLED.BAS';
    const startPackage = () => ({ start: true, name: 'QBasic', programs: {}, data: new Map(), info: {}, names: [], notes: [] });
    const freshPackage = () => ({ fresh: true, name: 'New program', programs: { [NEW_FILE]: '' }, data: new Map(), info: {}, names: [NEW_FILE], notes: [] });
    const waitingPackage = hash => ({ waiting: true, hash, name: 'Waiting for files', programs: {}, data: new Map(), info: {}, names: [], notes: [] });

    let pkg = startPackage();
    let selected = null;
    let lastError = null;
    let awaitingPick = false;          // nothing to run until the person picks or types

    const machine = new QB.Machine({ files: {}, onStatus });
    QB.machine = machine;              // handy from the browser console

    function usePackage(p, note) {
      pkg = p;
      machine.stop();
      machine.sources = p.programs;
      machine.compiled = new Map();
      machine.store = new Map(p.data);
      hideError();
      buildMenu();
      $('pkg-name').textContent = p.name;
      $('btn-new').hidden = !!p.fresh;

      shell.setTitle(p.start ? null : p.fresh ? 'New program' : p.waiting ? 'Files needed' : p.name);

      const out = [];
      if (p.waiting) {
        out.push('Nothing is stored online yet, so a link only opens in the browser tab that made it.');
        out.push('Drop the same files here to run them. If they match, this address works again in this tab.');
        out.push('Fingerprint: ' + p.hash);
      } else if (!p.start && !p.fresh) {
        const n = p.names.length, d = p.data.size;
        out.push(n + (n === 1 ? ' program' : ' programs') + (d ? ', ' + d + (d === 1 ? ' data file' : ' data files') + ' on the virtual disk' : '') + '.');
        if (p.entry) out.push('Started ' + p.entry + ' because ' + p.entryReason + '.');
        out.push(...p.notes);
        if (note) out.push(note);
        out.push('Nothing is stored online, so this address works until you close the tab.');
      }
      const notes = $('pkg-notes');
      notes.textContent = '';
      for (const l of out) { const el = document.createElement('p'); el.textContent = l; notes.appendChild(el); }
      notes.hidden = !out.length;
    }

    // ---------- canvas rendering ----------
    const canvas = $('screen');
    const ctx = canvas.getContext('2d');
    const off = document.createElement('canvas');
    const offCtx = off.getContext('2d');
    let img = null, needResize = true, lastCursor = null, raf = 0;

    function resizeCanvas() {
      const r = canvas.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      const w = Math.max(320, Math.round(r.width * dpr)), h = Math.max(240, Math.round(r.height * dpr));
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
      needResize = false;
      machine.screen.dirty = true;
    }
    new ResizeObserver(() => { needResize = true; }).observe(canvas);

    function render(now) {
      const s = machine.screen;
      if (needResize) resizeCanvas();
      const cursor = machine.wantsCursor() ? (Math.floor(now / 267) % 2 === 0) : false;
      if (!s.dirty && cursor === lastCursor && !s.sizeChanged) return;
      if (s.sizeChanged || !img || off.width !== s.w || off.height !== s.h) {
        off.width = s.w; off.height = s.h;
        img = offCtx.createImageData(s.w, s.h);
        s.sizeChanged = false;
      }
      s.render(img, cursor);
      lastCursor = cursor;
      offCtx.putImageData(img, 0, 0);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(off, 0, 0, canvas.width, canvas.height);
    }
    function frame(now) {
      machine.tick(now);
      render(now);
      raf = requestAnimationFrame(frame);
    }

    // ---------- idle screen: a DOS prompt ----------
    function showPrompt(mode, file) {
      const s = machine.screen;
      s.setMode(0, true);
      s.color(7, 0);
      s.write('emulator.sh\r\r');
      if (mode === 'run') {
        s.write('C:\\BASIC>qbasic /run ' + file.toLowerCase() + '\r\r');
        s.color(15, 0);
        s.write('Press Enter or click here to run it.');
      } else if (mode === 'pick') {
        s.write('C:\\BASIC>dir /w *.bas\r\r');
        pkg.names.slice(0, 60).forEach(n => { if (s.col + 16 > s.cols) s.newline(); s.write((n + ' '.repeat(16)).slice(0, 16)); });
        s.write('\r\r');
        s.color(15, 0);
        s.write('Pick a program on the right to run it.');
      } else if (mode === 'start') {
        s.write('C:\\BASIC>qbasic\r\r');
        s.color(15, 0);
        s.write('Drop .BAS files, a folder or a .zip anywhere on this page to run them, or press New program to write one.');
      } else if (mode === 'new') {
        s.write('C:\\BASIC>qbasic\r\r');
        s.color(15, 0);
        s.write('Type a program in the editor below, then press F5 or Ctrl+Enter to run it.');
      } else if (mode === 'waiting') {
        s.write('C:\\BASIC>qbasic /run ' + pkg.hash.slice(0, 8) + '\r\r');
        s.write('File not found\r\r');
        s.color(15, 0);
        s.write('Drop the files for this link on the page to run them.');
      }
      s.color(7, 0);
      s.dirty = true;
    }

    // ---------- running ----------
    function runProgram(file, opts) {
      selected = file;
      awaitingPick = false;
      hideError();
      machine.sound.ensure();
      machine.sound.resume();
      machine.start(file);
      markCurrent(file);
      showInfo(file);
      followInEditor(file);
      if (!opts || !opts.keepFocus) $('screen-wrap').focus({ preventScroll: true });
      try { history.replaceState(history.state, '', location.pathname + '#' + encodeURIComponent(file)); } catch (e) { /* ignore */ }
    }

    function onStatus(status, info) {
      switch (status) {
        case 'file':
          $('current-file').textContent = info;
          if (machine.status === 'running') shell.setStatus('Running ' + info + '.');
          markCurrent(info);
          followInEditor(info);
          break;
        case 'running':
          shell.setStatus('Running ' + machine.currentFile + '.');
          $('btn-run').textContent = 'Restart';
          break;
        case 'ended':
          shell.setStatus(machine.currentFile + (info && info.system ? ' ended (SYSTEM).' : ' ended.') + ' Press Run to start it again.');
          $('btn-run').textContent = 'Run';
          break;
        case 'stopped':
          shell.setStatus('Stopped ' + machine.currentFile + '.');
          $('btn-run').textContent = 'Run';
          break;
        case 'error':
          $('btn-run').textContent = 'Run';
          showError(info);
          break;
      }
    }

    // ---------- errors ----------
    function showError(info) {
      lastError = info;
      const file = info.file || machine.currentFile;
      $('error-message').textContent = info.message;
      const src = machine.sources[file];
      $('error-where').textContent = (info.kind === 'compile' ? 'While loading ' : 'In ') + file + (info.line ? ', line ' + info.line : '');
      $('error-line').textContent = src && info.line ? QB.toUnicode(src.split(/\r?\n/)[info.line - 1] || '').trim() : '';
      shell.setStatus(info.message + ' in ' + file + (info.line ? ', line ' + info.line : '') + '.');
      $('err-source').hidden = !src;
      if (info.missing) $('error-where').textContent += '. ' + info.missing + ' is not in this package.';
      $('error-dialog').hidden = false;
      $('err-again').focus({ preventScroll: true });
    }
    function hideError() { $('error-dialog').hidden = true; lastError = null; }
    $('err-again').addEventListener('click', () => runProgram(selected));
    $('err-source').addEventListener('click', () => {
      if (!lastError) return;
      const file = lastError.file || machine.currentFile, line = lastError.line;
      hideError();
      openEditor(file, line);
    });

    // ---------- menu ----------
    function groupsForPackage() {
      if (pkg.waiting || pkg.start) return [];
      return [{ group: 'Programs', open: true, items: pkg.names.map(n => ({ file: n, title: n, date: (pkg.info[n] || {}).date })) }];
    }
    function buildMenu() {
      const nav = $('menu');
      nav.textContent = '';
      const groups = groupsForPackage();
      for (const g of groups) {
        const d = document.createElement(groups.length > 1 ? 'details' : 'div');
        if (g.open) d.open = true;
        if (groups.length > 1) {
          const sum = document.createElement('summary');
          sum.textContent = g.group;
          d.appendChild(sum);
        }
        const ul = document.createElement('ul');
        for (const it of g.items) {
          const li = document.createElement('li');
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'prog';
          b.dataset.file = it.file;
          const n = document.createElement('span'); n.className = 'name'; n.textContent = it.title;
          const m = document.createElement('span'); m.className = 'meta';
          const edited = pkg.edited && pkg.edited.has(it.file);
          if (edited) m.textContent = pkg.written ? 'written in this tab' : 'edited in this tab';
          else {
            const about = pkg.info[it.file] && pkg.info[it.file].about;
            m.textContent = about || (it.date ? 'saved ' + it.date : '');
          }
          b.append(n);
          if (m.textContent) b.append(m);
          b.addEventListener('click', () => runProgram(it.file));
          li.appendChild(b);
          ul.appendChild(li);
        }
        d.appendChild(ul);
        nav.appendChild(d);
      }
      if (pkg.waiting || pkg.start) {
        const p = document.createElement('p');
        p.className = 'data-files';
        p.textContent = 'No programs yet.';
        nav.appendChild(p);
      }
      if (pkg.data.size) {
        const d = document.createElement('details');
        const sum = document.createElement('summary');
        sum.textContent = 'Data files';
        const p = document.createElement('p');
        p.className = 'data-files';
        p.textContent = [...pkg.data.keys()].sort().join('  ');
        d.append(sum, p);
        nav.appendChild(d);
      }
    }
    function markCurrent(file) {
      root.querySelectorAll('.prog').forEach(b => {
        if (b.dataset.file === file) { b.setAttribute('aria-current', 'true'); const d = b.closest('details'); if (d) d.open = true; }
        else b.removeAttribute('aria-current');
      });
    }

    // ---------- about panel ----------
    function showInfo(file) {
      const box = $('info');
      box.textContent = '';
      box.closest('section').hidden = !file;
      if (!file) return;
      const edited = pkg.edited && pkg.edited.has(file);
      const inf = pkg.info[file] || { file };
      const it = {
        file, title: file, date: inf.date, about: inf.about,
        extra: inf.lines ? inf.lines + ' lines' + (inf.encoding === 'utf-8' ? ', converted from UTF-8 to PC characters' : '') : '',
        keys: [], generic: true
      };
      if (edited) it.note = pkg.written ? 'You wrote this program in the editor. Save it to your computer to keep it.'
        : 'You changed this program in the editor. This address runs your version.';
      const h = document.createElement('h3'); h.textContent = it.title;
      const f = document.createElement('p'); f.className = 'file';
      f.textContent = (it.title !== it.file ? it.file + ', ' : '') + (it.date ? 'saved ' + it.date : '') + (it.extra ? (it.date || it.title !== it.file ? ', ' : '') + it.extra : '');
      box.append(h);
      if (f.textContent) box.append(f);
      if (it.about) { const p = document.createElement('p'); p.className = 'about'; p.textContent = it.about; box.appendChild(p); }
      if (it.note) { const p = document.createElement('p'); p.className = 'note'; p.textContent = it.note; box.appendChild(p); }
      const keys = it.keys || [];
      if (keys.length) {
        const dl = document.createElement('dl'); dl.className = 'keys';
        for (const [k, what] of keys) {
          const dt = document.createElement('dt');
          const kb = document.createElement('kbd'); kb.textContent = k; dt.appendChild(kb);
          const dd = document.createElement('dd'); dd.textContent = what;
          dl.append(dt, dd);
        }
        box.appendChild(dl);
      } else if (it.generic) {
        const p = document.createElement('p'); p.className = 'about';
        p.textContent = 'The program shows its own keys. Programs that read a joystick get the arrow keys as the stick and Space and Enter as the buttons.';
        box.appendChild(p);
      } else if (!it.about && !edited) {
        const p = document.createElement('p'); p.className = 'about'; p.textContent = 'An earlier version, kept as it was saved.'; box.appendChild(p);
      }
    }

    // ---------- editor ----------
    const editorWin = $('editor-win'), ta = $('editor'), gutter = $('gutter');
    let edFile = null, edBase = '', gutterCount = 0, confirmNew = false, escaped = false;

    const editorText = () => lines(QB.fromUnicode(ta.value));
    const dirty = () => edFile != null && editorText() !== edBase;

    function updateGutter() {
      let n = 1;
      for (let i = 0; i < ta.value.length; i++) if (ta.value.charCodeAt(i) === 10) n++;
      if (n !== gutterCount) {
        gutterCount = n;
        let s = '';
        for (let i = 1; i <= n; i++) s += i + '\n';
        gutter.textContent = s;
      }
      gutter.scrollTop = ta.scrollTop;
    }
    function updateEditorStatus(text) {
      const changed = dirty();
      $('ed-revert').hidden = !changed || pkg.fresh;
      $('ed-status').textContent = text || (changed
        ? 'Changed. Run it to try your version; that gives it a new address.'
        : 'F5 or Ctrl+Enter runs the program.');
    }
    function loadEditor(file, line) {
      edFile = file;
      edBase = lines(pkg.programs[file] || '');
      ta.value = QB.toUnicode(edBase.replace(/\r\n/g, '\n'));
      $('editor-name').textContent = file;
      ta.scrollTop = 0;
      updateGutter();
      updateEditorStatus();
      if (line) selectLine(line);
    }
    function selectLine(line) {
      const parts = ta.value.split('\n');
      let start = 0;
      for (let i = 0; i < line - 1 && i < parts.length; i++) start += parts[i].length + 1;
      const end = start + (parts[line - 1] || '').length;
      ta.focus({ preventScroll: true });
      ta.setSelectionRange(start, end);
      const lh = parseFloat(getComputedStyle(ta).lineHeight) || 16;
      ta.scrollTop = Math.max(0, (line - 1) * lh - ta.clientHeight / 2);
      updateGutter();
    }
    function openEditor(file, line) {
      editorWin.hidden = false;
      $('btn-edit').setAttribute('aria-pressed', 'true');
      if (file && file !== edFile) {
        if (dirty()) updateEditorStatus('Run or undo your changes to ' + edFile + ' before opening ' + file + '.');
        else loadEditor(file, line);
      } else if (file && line) selectLine(line);
      else updateEditorStatus();
      editorWin.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      if (!line) ta.focus({ preventScroll: true });
    }
    function closeEditor() {
      editorWin.hidden = true;
      $('btn-edit').setAttribute('aria-pressed', 'false');
    }
    // when another program starts (from the menu, or by CHAIN), show it unless there are unrun changes
    function followInEditor(file) {
      if (!editorWin.hidden && file !== edFile && !dirty()) loadEditor(file);
    }
    async function runEditor() {
      if (!edFile) return;
      const text = editorText();
      if (!dirty() && !pkg.fresh && pkg.programs[edFile] != null) { runProgram(edFile); return; }
      if (!text.trim()) { updateEditorStatus('Type a program first.'); return; }
      const base = pkg.fresh || pkg.waiting ? null : pkg;
      const next = QB.withProgram(base, edFile, text);
      edBase = text;
      updateEditorStatus('Running your version\u2026');
      await shell.commit(next, { run: edFile, editor: true });
    }
    function saveEditor() {
      if (!edFile) return;
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([QB.toBytes(editorText())], { type: 'application/octet-stream' }));
      a.download = edFile;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      updateEditorStatus('Saved ' + edFile + ' to your downloads. Drop it here later to run it again.');
    }

    ta.addEventListener('input', () => { confirmNew = false; updateGutter(); updateEditorStatus(); });
    ta.addEventListener('scroll', () => { gutter.scrollTop = ta.scrollTop; });
    ta.addEventListener('keydown', e => {
      const wasEscaped = escaped;
      escaped = e.key === 'Escape';
      if (e.key === 'F5' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) { e.preventDefault(); runEditor(); return; }
      // Tab moves to the next tab stop, as in QBasic. Press Esc first to leave the editor with Tab.
      if (e.key === 'Tab' && !wasEscaped && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) {
        e.preventDefault();
        const start = ta.selectionStart;
        const col = start - (ta.value.lastIndexOf('\n', start - 1) + 1);
        const spaces = ' '.repeat(8 - (col % 8));
        let done = false;
        try { done = document.execCommand('insertText', false, spaces); } catch (err) { done = false; }
        if (!done) { ta.setRangeText(spaces, start, ta.selectionEnd, 'end'); ta.dispatchEvent(new Event('input')); }
      }
    });
    $('ed-run').addEventListener('click', runEditor);
    $('ed-save').addEventListener('click', saveEditor);
    $('ed-revert').addEventListener('click', () => {
      ta.value = QB.toUnicode(edBase.replace(/\r\n/g, '\n'));
      updateGutter(); updateEditorStatus('Back to the version that last ran.');
    });
    $('btn-editor-close').addEventListener('click', closeEditor);
    $('btn-edit').addEventListener('click', () => {
      if (!editorWin.hidden) { closeEditor(); return; }
      if (edFile) { openEditor(); return; }
      const order = machine.status === 'running' ? [machine.currentFile, selected] : [selected, machine.currentFile];
      const file = order.find(f => f && pkg.programs[f] != null) || NEW_FILE;
      openEditor(file);
    });
    $('btn-new').addEventListener('click', e => {
      // links normally go through the shell; stop here first if there are unrun changes
      if (dirty() && !confirmNew) {
        e.preventDefault(); e.stopPropagation();
        confirmNew = true;
        openEditor();
        updateEditorStatus('You have changes that have not run. Press New program again to start over without them.');
      }
    });

    // ---------- controls ----------
    $('btn-open').addEventListener('click', shell.openFiles);
    $('btn-open-folder').addEventListener('click', shell.openFolder);
    for (const s of (QB.samples || [])) {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'btn'; b.textContent = s.name + ' sample';
      if (s.about) b.title = s.about;
      b.addEventListener('click', () => {
        shell.commit(QB.prepare({ name: s.name, notes: [], files: [{ path: s.file, bytes: QB.toBytes(s.source) }] }), { run: s.file });
      });
      $('btn-open-folder').parentNode.appendChild(b);
    }
    $('btn-run').addEventListener('click', () => {
      if (pkg.fresh || (awaitingPick && editorWin.hidden === false)) runEditor();
      else if (selected && pkg.programs[selected] != null) runProgram(selected);
    });
    $('btn-close').addEventListener('click', () => { machine.stop(); });
    $('btn-full').addEventListener('click', () => {
      const el = $('screen-wrap');
      if (document.fullscreenElement) document.exitFullscreen();
      else if (el.requestFullscreen) el.requestFullscreen().then(() => el.focus()).catch(() => {});
    });
    const speedSel = $('speed');
    function applySpeed() { machine.speed = speedSel.value === 'max' ? Infinity : +speedSel.value; }
    speedSel.addEventListener('change', () => { applySpeed(); try { localStorage.setItem('qb-speed', speedSel.value); } catch (e) { /* ignore */ } });
    try { const v = localStorage.getItem('qb-speed'); if (v && speedSel.querySelector('option[value="' + v + '"]')) speedSel.value = v; } catch (e) { /* ignore */ }
    applySpeed();
    const soundBtn = $('btn-sound');
    function applySound(on) {
      machine.sound.setMuted(!on);
      soundBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
      soundBtn.textContent = on ? 'Sound on' : 'Sound off';
    }
    soundBtn.addEventListener('click', () => {
      const on = soundBtn.getAttribute('aria-pressed') !== 'true';
      applySound(on);
      try { localStorage.setItem('qb-sound', on ? '1' : '0'); } catch (e) { /* ignore */ }
    });
    try { applySound(localStorage.getItem('qb-sound') !== '0'); } catch (e) { applySound(true); }
    // browsers only allow sound after the person interacts with the page
    const unlockAudio = () => { if (machine.sound.ctx) machine.sound.resume(); };
    document.addEventListener('pointerdown', unlockAudio);
    document.addEventListener('keydown', unlockAudio);

    // ---------- keyboard ----------
    const wrap = $('screen-wrap');
    let active = false;
    wrap.addEventListener('mousedown', () => { wrap.focus({ preventScroll: true }); });
    wrap.addEventListener('click', e => {
      if (e.target.closest('.dialog')) return;
      if (machine.status !== 'running' && $('error-dialog').hidden && !awaitingPick && selected) runProgram(selected);
    });
    function capturing() {
      if (!active) return false;
      const a = document.activeElement;
      return a === wrap || a === document.body || a === document.documentElement || a === null || a === $('type-input');
    }
    const ALWAYS_BLOCK = /^(F\d+|Tab|Backspace|Space|Arrow\w+|PageUp|PageDown|Home|End|Numpad\w+|Enter|Escape|Quote|Slash)$/;
    document.addEventListener('keydown', e => {
      if (!capturing()) return;
      if (e.target === $('type-input') && e.key.length === 1 && !e.ctrlKey && !e.altKey) return;  // handled by the input event
      if (machine.status !== 'running') {
        if (e.key === 'Enter' && document.activeElement === wrap && $('error-dialog').hidden && !awaitingPick && selected) { e.preventDefault(); runProgram(selected); }
        return;
      }
      const used = machine.keyDown({
        code: e.code, key: e.key, shift: e.shiftKey, ctrl: e.ctrlKey, alt: e.altKey,
        numLock: e.getModifierState ? e.getModifierState('NumLock') : undefined,
        capsLock: e.getModifierState ? e.getModifierState('CapsLock') : undefined
      });
      if (used || ALWAYS_BLOCK.test(e.code)) e.preventDefault();
    });
    document.addEventListener('keyup', e => { if (active) machine.keyUp({ code: e.code }); });
    window.addEventListener('blur', () => { machine.held.clear(); });

    const keypad = $('keypad');
    function showKeys(on) {
      keypad.hidden = !on;
      $('btn-keys').setAttribute('aria-pressed', on ? 'true' : 'false');
    }
    $('btn-keys').addEventListener('click', () => {
      showKeys(keypad.hidden);
      if (!keypad.hidden) keypad.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
    showKeys(window.matchMedia && matchMedia('(hover: none)').matches);

    // on-screen keys (press and hold repeats, like a real keyboard)
    function sendKey(btn, up) {
      const mods = (btn.dataset.mods || '').split(',');
      if (machine.status !== 'running') return;
      if (up) { machine.keyUp({ code: btn.dataset.code }); return; }
      machine.keyDown({ code: btn.dataset.code, key: btn.dataset.key, shift: mods.includes('shift'), ctrl: mods.includes('ctrl'), alt: mods.includes('alt'), numLock: true });
    }
    root.querySelectorAll('.key').forEach(btn => {
      let delay = null, rep = null;
      const stop = () => { clearTimeout(delay); clearInterval(rep); if (btn.classList.contains('is-down')) sendKey(btn, true); btn.classList.remove('is-down'); };
      btn.addEventListener('pointerdown', e => {
        e.preventDefault();                     // keep keyboard focus on the screen
        btn.classList.add('is-down');
        sendKey(btn);
        delay = setTimeout(() => { rep = setInterval(() => sendKey(btn), 50); }, 400);
        try { btn.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      });
      btn.addEventListener('pointerup', stop);
      btn.addEventListener('pointercancel', stop);
      btn.addEventListener('lostpointercapture', stop);
      btn.addEventListener('click', e => { if (e.detail === 0) { sendKey(btn); sendKey(btn, true); } });   // keyboard activation
    });

    // typing on touch devices
    const typeInput = $('type-input');
    $('btn-type').addEventListener('click', () => typeInput.focus());
    typeInput.addEventListener('input', () => {
      for (const ch of typeInput.value) {
        const up = ch.toUpperCase();
        const code = /[A-Z]/.test(up) ? 'Key' + up : /[0-9]/.test(ch) ? 'Digit' + ch : ch === ' ' ? 'Space' :
          ({ ';': 'Semicolon', "'": 'Quote', ',': 'Comma', '.': 'Period', '/': 'Slash', '\\': 'Backslash', '-': 'Minus', '=': 'Equal' })[ch] || '';
        machine.keyDown({ code, key: ch === '\u2019' ? "'" : ch, shift: ch !== ch.toLowerCase(), ctrl: false, alt: false });
        machine.keyUp({ code });
      }
      typeInput.value = '';
    });

    // ---------- what the shell calls ----------
    const fromFragment = () => { try { return decodeURIComponent(location.hash.slice(1)).toUpperCase(); } catch (e) { return ''; } };

    function waitFor(mode, title, status) {
      selected = null;
      awaitingPick = true;
      markCurrent(null); showInfo(null);
      $('current-file').textContent = title;
      showPrompt(mode);
      shell.setStatus(status);
      $('btn-run').textContent = 'Run';
    }

    function show(state) {
      active = true;
      if (!raf) raf = requestAnimationFrame(frame);
      const keepEditor = !!state.editor;
      if (!keepEditor) { closeEditor(); edFile = null; }

      if (state.kind === 'default') {
        usePackage(startPackage());
        waitFor('start', 'QBASIC', 'Drop QBasic files on this page, or press New program to write one.');
      } else if (state.kind === 'new') {
        usePackage(freshPackage());
        waitFor('new', NEW_FILE, 'Type a program in the editor, then run it.');
        loadEditor(NEW_FILE);
        openEditor(NEW_FILE);
      } else if (state.kind === 'missing') {
        usePackage(waitingPackage(state.hash));
        waitFor('waiting', 'File not found', 'This link needs its files. Drop them anywhere on this page.');
      } else if (state.kind === 'package') {
        const p = state.pkg;
        usePackage(p, state.note);
        const f = fromFragment();
        const start = state.run || (f && p.programs[f] != null ? f : null) || p.entry;
        if (keepEditor) { edBase = lines(p.programs[state.run] || ''); updateEditorStatus(); }
        if (start) runProgram(start, { keepFocus: false });
        else waitFor('pick', p.name, 'Loaded ' + p.name + '. Pick a program to run.');
      }
    }
    function hide() {
      active = false;
      machine.stop();
      if (raf) { cancelAnimationFrame(raf); raf = 0; }
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    }
    return { show, hide };
  }

  window.Emu.defineSystem('qbasic', { prepare: QB.prepare, canonical: QB.canonical, mount });
})();
