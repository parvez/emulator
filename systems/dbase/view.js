/* The dBase page: the screen, dBase's status bar, programs by folder, the
   tables a program changed (to download) and an error box with Cancel and
   Ignore. The shell (shell/shell.js) owns the address, the title and drag and
   drop; this file shows whatever package the shell hands it. */
(function () {
  'use strict';
  const DB = window.DB;

  const TEMPLATE = `
  <div class="db">
    <div class="db-main">
      <div class="screen-wrap" id="db-screen-wrap" tabindex="0" aria-label="dBase screen. Click here, then use your keyboard.">
        <canvas id="db-screen" width="720" height="400"></canvas>
        <div class="db-error" id="db-error" role="alertdialog" aria-labelledby="db-error-message" hidden>
          <p class="db-error-message" id="db-error-message"></p>
          <p class="db-error-where" id="db-error-where"></p>
          <pre class="db-error-line" id="db-error-line"></pre>
          <p class="db-error-ask">Cancel, or Ignore this line and carry on?</p>
          <p class="db-buttons">
            <button type="button" class="db-btn" id="db-err-cancel">Cancel</button>
            <button type="button" class="db-btn" id="db-err-ignore">Ignore</button>
          </p>
        </div>
      </div>
      <p class="db-statusline" id="db-statusline" aria-hidden="true"><span id="db-st-prog">Command Line</span><span>&lt;C:&gt;</span><span id="db-st-table"></span><span id="db-st-rec"></span><span id="db-st-ins"></span></p>
      <div class="db-toolbar" role="toolbar" aria-label="Program">
        <button type="button" class="db-btn" id="db-run">Run</button>
        <button type="button" class="db-btn" id="db-stop">Stop</button>
        <button type="button" class="db-btn" id="db-keys" aria-pressed="false" aria-controls="db-keypad">Keys</button>
        <button type="button" class="db-btn" id="db-full">Full screen</button>
      </div>
      <section class="db-panel db-keypad" id="db-keypad" aria-labelledby="db-keypad-title" hidden>
        <h2 class="db-panel-title" id="db-keypad-title">Keys</h2>
        <p class="db-hint">Keys your keyboard may not have, or that the browser keeps for itself.</p>
        <div class="db-keys">
          <button type="button" class="db-key" data-key="Escape">Esc</button>
          <button type="button" class="db-key" data-key="Enter">Enter</button>
          <button type="button" class="db-key" data-key="PageUp">PgUp</button>
          <button type="button" class="db-key" data-key="PageDown">PgDn</button>
          <button type="button" class="db-key" data-key="Home">Home</button>
          <button type="button" class="db-key" data-key="End">End</button>
          <button type="button" class="db-key" data-key="Insert">Ins</button>
          <button type="button" class="db-key" data-key="Delete">Del</button>
          <button type="button" class="db-key" data-key="w" data-ctrl="1">Ctrl+W</button>
          <button type="button" class="db-key" data-key="ArrowUp" aria-label="Up">&uarr;</button>
          <button type="button" class="db-key" data-key="ArrowDown" aria-label="Down">&darr;</button>
          <button type="button" class="db-key" data-key="ArrowLeft" aria-label="Left">&larr;</button>
          <button type="button" class="db-key" data-key="ArrowRight" aria-label="Right">&rarr;</button>
          <button type="button" class="db-key" data-key="F1">F1</button>
          <button type="button" class="db-key" data-key="F10">F10</button>
        </div>
        <button type="button" class="db-btn" id="db-type-btn">Type letters</button>
        <input type="text" id="db-type" class="db-type" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="Type to send keys to the program">
      </section>
    </div>

    <aside class="db-side">
      <section class="db-panel" aria-labelledby="db-programs-title">
        <h2 class="db-panel-title" id="db-programs-title">Programs</h2>
        <p class="db-pkg-name" id="db-pkg-name">dBase III Plus</p>
        <div class="db-notes" id="db-notes" hidden></div>
        <nav class="db-menu" id="db-menu" aria-label="Programs"></nav>
        <p class="db-buttons">
          <button type="button" class="db-btn" id="db-open">Open files</button>
          <button type="button" class="db-btn" id="db-open-folder">Open a folder</button>
        </p>
      </section>
      <section class="db-panel" aria-labelledby="db-tables-title">
        <h2 class="db-panel-title" id="db-tables-title">Tables</h2>
        <div id="db-tables"></div>
        <p class="db-buttons"><button type="button" class="db-btn" id="db-reset" hidden>Start over with the original files</button></p>
      </section>
      <section class="db-panel" aria-labelledby="db-info-title" hidden>
        <h2 class="db-panel-title" id="db-info-title">About</h2>
        <div id="db-info"></div>
      </section>
    </aside>
  </div>`;

  const base = p => p.replace(/^.*\//, '');
  const folderOf = p => { const i = p.lastIndexOf('/'); return i < 0 ? '' : p.slice(0, i); };

  function mount(root, shell) {
    root.innerHTML = TEMPLATE;
    const $ = id => document.getElementById(id);

    const machine = new DB.Machine({ disk: new Map(), onStatus, onNote: text => shell.setStatus(text) });
    DB.machine = machine;                         // handy from the browser console
    let pkg = null, selected = null, active = false, raf = 0;

    // ---------- beep (SET BELL) ----------
    let audio = null;
    machine.screen.onBeep = () => {
      try {
        audio = audio || new (window.AudioContext || window.webkitAudioContext)();
        const o = audio.createOscillator(), g = audio.createGain();
        o.type = 'square'; o.frequency.value = 800; g.gain.value = 0.05;
        o.connect(g); g.connect(audio.destination);
        o.start(); o.stop(audio.currentTime + 0.08);
      } catch (e) { /* no sound */ }
    };

    // ---------- packages ----------
    function usePackage(p, note) {
      pkg = p;
      machine.stop();
      machine.disk = new Map(p ? p.disk : []);
      machine.tables = new Map();
      machine.written = new Set();
      hideError();
      buildMenu();
      $('db-pkg-name').textContent = p ? p.name : 'dBase III Plus';
      shell.setTitle(p && !p.waiting ? p.name : p && p.waiting ? 'Files needed' : null);
      const out = [];
      if (p && p.waiting) {
        out.push('Nothing is stored online, so a link only opens in the browser tab that made it.');
        out.push('Drop the same files here to run them. If they match, this address works again in this tab.');
        out.push('Fingerprint: ' + p.hash);
      } else if (p) {
        const tables = [...p.disk.keys()].filter(k => /\.DBF$/.test(k)).length;
        out.push(p.programs.length + (p.programs.length === 1 ? ' program' : ' programs') + (tables ? ', ' + tables + (tables === 1 ? ' table' : ' tables') : '') + '.');
        if (p.entry) out.push('Started ' + p.entry + ' because ' + p.entryReason + '.');
        out.push(...p.notes);
        if (note) out.push(note);
        out.push('Nothing is stored online. Changes to tables stay in this tab until you download them.');
      }
      const notes = $('db-notes');
      notes.textContent = '';
      for (const l of out) { const el = document.createElement('p'); el.textContent = l; notes.appendChild(el); }
      notes.hidden = !out.length;
      resetArmed = false;
      showTables();
    }

    // ---------- canvas ----------
    const canvas = $('db-screen');
    const ctx = canvas.getContext('2d');
    const off = document.createElement('canvas');
    const offCtx = off.getContext('2d');
    let img = null, needResize = true, lastCursor = null, lastStatus = '';
    new ResizeObserver(() => { needResize = true; }).observe(canvas);
    function resizeCanvas() {
      const r = canvas.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
      const w = Math.max(320, Math.round(r.width * dpr)), h = Math.max(240, Math.round(r.height * dpr));
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
      needResize = false;
      machine.screen.dirty = true;
    }
    function render(now) {
      const s = machine.screen;
      if (needResize) resizeCanvas();
      const cursor = !!s.cursor && Math.floor(now / 267) % 2 === 0;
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
    // dBase's status bar: program, drive, table, record, Ins
    function statusLine() {
      const a = machine.areas[machine.cur];
      const prog = machine.status === 'running' || machine.status === 'error' ? base((machine.frames[machine.frames.length - 1] || { prog: { path: machine.mainPath || '' } }).prog.path) : 'Command Line';
      const table = a && a.table ? a.alias : '';
      const rec = a && a.table ? (a.eof ? 'Rec: EOF/' + a.table.count : 'Rec: ' + a.recno + '/' + a.table.count) : '';
      const ins = machine.wait && machine.wait.type === 'read' && machine.wait.st.ins ? 'Ins' : '';
      const key = prog + '|' + table + '|' + rec + '|' + ins;
      if (key === lastStatus) return;
      lastStatus = key;
      $('db-st-prog').textContent = prog; $('db-st-table').textContent = table; $('db-st-rec').textContent = rec; $('db-st-ins').textContent = ins;
    }
    let lastTables = 0;
    function frame(now) {
      machine.tick(now);
      render(now);
      statusLine();
      if (now - lastTables > 1000) { lastTables = now; showTables(); }
      raf = requestAnimationFrame(frame);
    }

    // ---------- idle screens, as at dBase's dot prompt ----------
    function prompt(lines) {
      const s = machine.screen;
      s.clearAll(0x07);
      s.text(0, 0, 'dBASE III PLUS  (emulator.sh)', 0x0F);
      let r = 2;
      for (const [text, attr] of lines) { s.text(r++, 0, text, attr || 0x07); }
      s.showCursor(null);
    }
    function waitFor(kind) {
      selected = null;
      markCurrent(null); showInfo(null);
      if (kind === 'start') {
        prompt([['. '], [''], ['Drop .PRG programs and their .DBF tables, a folder or a .zip', 0x0F], ['anywhere on this page to run them.', 0x0F]]);
        shell.setStatus('Drop dBase programs and tables on this page to run them.');
      } else if (kind === 'pick') {
        const lines = [['. DIR *.PRG'], ['']];
        for (const p of pkg.programs.slice(0, 18)) lines.push([p]);
        lines.push([''], ['Pick a program on the right to run it.', 0x0F]);
        prompt(lines);
        shell.setStatus('Loaded ' + pkg.name + '. Pick a program to run.');
      } else if (kind === 'waiting') {
        prompt([['. DO ' + pkg.hash.slice(0, 8)], ['File does not exist.'], [''], ['Drop the files for this link on the page to run them.', 0x0F]]);
        shell.setStatus('This link needs its files. Drop them anywhere on this page.');
      }
      $('db-run').textContent = 'Run';
    }

    // ---------- running ----------
    function runProgram(path, opts) {
      selected = path;
      hideError();
      machine.start(path);
      markCurrent(path);
      showInfo(path);
      if (!opts || !opts.keepFocus) $('db-screen-wrap').focus({ preventScroll: true });
      try { history.replaceState(history.state, '', location.pathname + '#' + encodeURIComponent(path)); } catch (e) { /* ignore */ }
    }
    function onStatus(status, info) {
      switch (status) {
        case 'running': shell.setStatus('Running ' + (selected || '') + '.'); $('db-run').textContent = 'Restart'; break;
        case 'ended': shell.setStatus((selected || 'The program') + (info && info.quit ? ' ended (QUIT).' : ' ended.') + ' Press Run to start it again.'); $('db-run').textContent = 'Run'; showTables(); break;
        case 'stopped': shell.setStatus('Stopped ' + (selected || '') + '.'); $('db-run').textContent = 'Run'; showTables(); break;
        case 'error': showError(info); showTables(); break;
      }
    }

    // ---------- errors ----------
    function showError(info) {
      $('db-error-message').textContent = info.message;
      $('db-error-where').textContent = info.file ? 'In ' + info.file + (info.line ? ', line ' + info.line : '') + (info.missing ? '. ' + info.missing + ' is not in this package.' : '') : '';
      $('db-error-line').textContent = info.text ? DB.toUnicode(info.text) : '';
      $('db-error-line').hidden = !info.text;
      shell.setStatus(info.message.replace(/\.$/, '') + (info.file ? ' in ' + info.file + (info.line ? ', line ' + info.line : '') : '') + '.');
      $('db-error').hidden = false;
      $('db-err-ignore').focus({ preventScroll: true });
    }
    function hideError() { $('db-error').hidden = true; }
    $('db-err-cancel').addEventListener('click', () => {
      hideError();
      machine.cancel();
      shell.setStatus('Cancelled ' + (selected || '') + '. Press Run to start it again.');
      $('db-screen-wrap').focus({ preventScroll: true });
    });
    $('db-err-ignore').addEventListener('click', () => {
      hideError();
      machine.ignore();
      $('db-screen-wrap').focus({ preventScroll: true });
    });

    // ---------- programs, by folder ----------
    function buildMenu() {
      const nav = $('db-menu');
      nav.textContent = '';
      if (!pkg || pkg.waiting) { const p = document.createElement('p'); p.className = 'db-empty'; p.textContent = 'No programs yet.'; nav.appendChild(p); return; }
      const groups = new Map();
      for (const p of pkg.programs) { const f = folderOf(p); if (!groups.has(f)) groups.set(f, []); groups.get(f).push(p); }
      for (const [folder, progs] of groups) {
        const several = groups.size > 1;
        const box = document.createElement(several ? 'details' : 'div');
        if (several) {
          const sum = document.createElement('summary');
          sum.textContent = folder ? folder + '\\' : 'Top folder';
          box.appendChild(sum);
          if (pkg.entry ? folderOf(pkg.entry) === folder : false) box.open = true;
        }
        const ul = document.createElement('ul');
        for (const p of progs) {
          const li = document.createElement('li');
          const b = document.createElement('button');
          b.type = 'button'; b.className = 'db-prog'; b.dataset.file = p;
          const n = document.createElement('span'); n.className = 'name'; n.textContent = base(p);
          b.appendChild(n);
          const about = pkg.info[p] && pkg.info[p].about;
          if (about) { const m = document.createElement('span'); m.className = 'meta'; m.textContent = about; b.appendChild(m); }
          b.addEventListener('click', () => runProgram(p));
          li.appendChild(b); ul.appendChild(li);
        }
        box.appendChild(ul);
        nav.appendChild(box);
      }
    }
    function markCurrent(file) {
      root.querySelectorAll('.db-prog').forEach(b => {
        if (b.dataset.file === file) { b.setAttribute('aria-current', 'true'); const d = b.closest('details'); if (d) d.open = true; }
        else b.removeAttribute('aria-current');
      });
    }
    function showInfo(file) {
      const box = $('db-info');
      box.textContent = '';
      box.closest('section').hidden = !file;
      if (!file) return;
      const inf = (pkg && pkg.info[file]) || {};
      const h = document.createElement('h3'); h.textContent = file;
      const f = document.createElement('p'); f.className = 'db-file';
      f.textContent = [inf.date ? 'saved ' + inf.date : '', inf.lines ? inf.lines + ' lines' : ''].filter(Boolean).join(', ');
      box.append(h);
      if (f.textContent) box.append(f);
      if (inf.about) { const p = document.createElement('p'); p.textContent = inf.about; box.appendChild(p); }
      const p = document.createElement('p'); p.className = 'db-hint';
      p.textContent = 'The program shows its own keys. Esc leaves a form; most dBase programs use PgUp and PgDn too (see Keys).';
      box.appendChild(p);
    }

    // ---------- tables that changed ----------
    let resetArmed = false, shown = '';
    const urls = [];
    function showTables() {
      const box = $('db-tables');
      const changed = pkg && !pkg.waiting ? machine.changedFiles() : [];
      const key = changed.map(f => f.path + ':' + f.bytes.length).join('|') + (pkg ? pkg.name : '');
      $('db-reset').hidden = !changed.length;
      if (key === shown) return;
      shown = key;
      while (urls.length) URL.revokeObjectURL(urls.pop());
      box.textContent = '';
      if (!pkg || pkg.waiting) { const p = document.createElement('p'); p.className = 'db-empty'; p.textContent = 'No tables yet.'; box.appendChild(p); return; }
      if (!changed.length) {
        const p = document.createElement('p'); p.className = 'db-empty';
        p.textContent = 'Tables a program changes appear here, to download.';
        box.appendChild(p);
        return;
      }
      const ul = document.createElement('ul'); ul.className = 'db-files';
      for (const f of changed) {
        const li = document.createElement('li');
        const a = document.createElement('a');
        const url = URL.createObjectURL(new Blob([f.bytes], { type: 'application/octet-stream' }));
        urls.push(url);
        a.href = url; a.download = base(f.path); a.className = 'db-btn';
        a.textContent = 'Download ' + base(f.path);
        const n = document.createElement('span'); n.className = 'meta';
        n.textContent = /\.DBF$/.test(f.path) ? recordsText(f.bytes) : f.path;
        li.append(a, n);
        ul.appendChild(li);
      }
      box.appendChild(ul);
    }
    function recordsText(bytes) {
      try { const t = DB.readDbf(bytes, 'x'); return t.count + (t.count === 1 ? ' record' : ' records'); } catch (e) { return ''; }
    }
    $('db-reset').addEventListener('click', () => {
      if (!resetArmed) { resetArmed = true; $('db-reset').textContent = 'Press again to throw away the changes'; return; }
      resetArmed = false;
      $('db-reset').textContent = 'Start over with the original files';
      const again = selected;
      usePackage(pkg, 'Back to the files you dropped.');
      if (again) runProgram(again);
    });

    // ---------- controls ----------
    $('db-open').addEventListener('click', shell.openFiles);
    $('db-open-folder').addEventListener('click', shell.openFolder);
    const unb64 = b64 => { const bin = atob(b64); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u; };
    for (const s of (DB.samples || [])) {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'db-btn'; b.textContent = s.name + ' sample';
      if (s.about) b.title = s.about;
      b.addEventListener('click', () => {
        const files = [{ path: s.file, bytes: DB.toBytes(s.source) }];
        for (const d of (s.files || [])) files.push({ path: d.path, bytes: unb64(d.b64) });
        shell.commit(DB.prepare({ name: s.name, notes: [], files }), { run: s.file });
      });
      $('db-open-folder').parentNode.appendChild(b);
    }
    $('db-run').addEventListener('click', () => { if (selected) runProgram(selected); });
    $('db-stop').addEventListener('click', () => { hideError(); machine.stop(); });
    $('db-full').addEventListener('click', () => {
      const el = $('db-screen-wrap');
      if (document.fullscreenElement) document.exitFullscreen();
      else if (el.requestFullscreen) el.requestFullscreen().then(() => el.focus()).catch(() => {});
    });

    // ---------- keyboard ----------
    const wrap = $('db-screen-wrap');
    wrap.addEventListener('mousedown', () => { wrap.focus({ preventScroll: true }); });
    wrap.addEventListener('click', e => {
      if (e.target.closest('.db-error')) return;
      if (machine.status !== 'running' && $('db-error').hidden && selected) runProgram(selected);
    });
    function capturing() {
      if (!active) return false;
      const a = document.activeElement;
      return a === wrap || a === document.body || a === document.documentElement || a === null || a === $('db-type');
    }
    const BLOCK = /^(F\d+|Tab|Backspace|Space|Arrow\w+|PageUp|PageDown|Home|End|Insert|Delete|Enter|Escape|Quote|Slash)$/;
    document.addEventListener('keydown', e => {
      if (!capturing() || e.metaKey) return;
      if (e.target === $('db-type') && e.key.length === 1 && !e.ctrlKey && !e.altKey) return;
      if (machine.status !== 'running') {
        if (e.key === 'Enter' && document.activeElement === wrap && $('db-error').hidden && selected) { e.preventDefault(); runProgram(selected); }
        return;
      }
      const used = machine.keyDown({ key: e.key, code: e.code, shift: e.shiftKey, ctrl: e.ctrlKey, alt: e.altKey });
      if (used || BLOCK.test(e.code)) e.preventDefault();
    });

    const keypad = $('db-keypad');
    function showKeys(on) { keypad.hidden = !on; $('db-keys').setAttribute('aria-pressed', on ? 'true' : 'false'); }
    $('db-keys').addEventListener('click', () => { showKeys(keypad.hidden); if (!keypad.hidden) keypad.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); });
    showKeys(window.matchMedia && matchMedia('(hover: none)').matches);
    root.querySelectorAll('.db-key').forEach(btn => {
      btn.addEventListener('pointerdown', e => e.preventDefault());       // keep focus on the screen
      btn.addEventListener('click', () => { machine.keyDown({ key: btn.dataset.key, code: btn.dataset.key, ctrl: !!btn.dataset.ctrl }); });
    });
    const typeInput = $('db-type');
    $('db-type-btn').addEventListener('click', () => typeInput.focus());
    typeInput.addEventListener('input', () => {
      for (const ch of typeInput.value) machine.keyDown({ key: ch === '\u2019' ? "'" : ch, code: '' });
      typeInput.value = '';
    });

    // ---------- what the shell calls ----------
    const fromFragment = () => { try { return decodeURIComponent(location.hash.slice(1)).toUpperCase(); } catch (e) { return ''; } };
    function show(state) {
      active = true;
      if (!raf) raf = requestAnimationFrame(frame);
      if (state.kind === 'package') {
        const p = state.pkg;
        usePackage(p, state.note);
        const f = fromFragment();
        const start = (f && p.disk.has(f) && /\.PR[GC]$/.test(f) ? f : null) || p.entry;
        if (start) runProgram(start, { keepFocus: false });
        else waitFor('pick');
      } else if (state.kind === 'missing') {
        usePackage({ waiting: true, hash: state.hash, name: 'Waiting for files', disk: new Map(), programs: [], info: {}, notes: [] });
        waitFor('waiting');
      } else {
        usePackage(null);
        waitFor('start');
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

  // PC characters -> Unicode, for showing a program line in the error box
  const HIGH = 'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■\u00a0';
  DB.toUnicode = s => s.replace(/[\x80-\xff]/g, c => HIGH[c.charCodeAt(0) - 128]);

  window.Emu.defineSystem('dbase', { prepare: DB.prepare, canonical: DB.canonical, mount });
})();
