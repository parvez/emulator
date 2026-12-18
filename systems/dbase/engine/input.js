/* Keyboard input for the dBase machine: the typeahead buffer, INKEY(), Esc,
   WAIT, ACCEPT, INPUT and READ (the full-screen editor for @...GET fields).

   Keys and READKEY() codes follow dBase III Plus. READ leaves with
   READKEY() = 0 Left/Backspace past the first field, 1 Right past the last,
   2 Home, 3 End, 4 Up from the first field, 5 Down from the last, 6 PgUp,
   7 PgDn, 12 Esc, 14 Ctrl+W or Ctrl+End, 15 Enter or typing past the last
   field; 256 is added when something was changed. Esc puts every field back
   to what it was before READ (dBase III Plus does not keep any of them). */
(function () {
  'use strict';
  const DB = window.DB;
  const M = DB.Machine.prototype;
  const err = (m, extra) => new DB.Error(m, extra);

  const INKEY = {
    Enter: 13, Escape: 27, Backspace: 127, Tab: 9, ArrowUp: 5, ArrowDown: 24, ArrowLeft: 19, ArrowRight: 4,
    Home: 1, End: 6, PageUp: 18, PageDown: 3, Insert: 22, Delete: 7,
    CtrlArrowLeft: 26, CtrlArrowRight: 2, CtrlHome: 29, CtrlEnd: 23, CtrlPageUp: 31, CtrlPageDown: 30,
    F1: 28, F2: -1, F3: -2, F4: -3, F5: -4, F6: -5, F7: -6, F8: -7, F9: -8, F10: -9
  };
  // Unicode letters people can type -> PC (CP437) characters
  const CP437_HIGH = 'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»';

  // a browser key event -> { ch } for a character, or { k } for a named key
  function keyOf(e) {
    const k = e.key;
    if (!k) return null;
    if (k.length === 1) {
      if (e.ctrl && /[a-z]/i.test(k)) return { k: 'Ctrl' + k.toUpperCase() };
      const code = k.charCodeAt(0);
      if (code >= 32 && code < 127) return { ch: k };
      const i = CP437_HIGH.indexOf(k);
      return i >= 0 ? { ch: String.fromCharCode(128 + i) } : null;
    }
    if (k === 'Spacebar') return { ch: ' ' };
    if (/^(Shift|Control|Alt|Meta|CapsLock|NumLock|ScrollLock|OS|Dead)$/.test(k)) return null;
    return { k: (e.ctrl ? 'Ctrl' : '') + k };
  }
  function inkeyCode(key) {
    if (key.ch) return key.ch.charCodeAt(0);
    if (INKEY[key.k] != null) return INKEY[key.k];
    const m = /^Ctrl([A-Z])$/.exec(key.k);
    return m ? m[1].charCodeAt(0) - 64 : 0;
  }

  M.keyDown = function (e) {
    if (this.status !== 'running') return false;
    const key = keyOf(e);
    if (!key) return false;
    const reading = this.wait && this.wait.type === 'read';
    if (key.k === 'Escape' && this.settings.escape && !reading) {
      this.kbuf = [];
      this.fail(err('*** INTERRUPTED ***', { interrupt: true }));
      return true;
    }
    if (this.kbuf.length < 20) this.kbuf.push(key);
    return true;
  };
  M.inkey = function () { const k = this.kbuf.shift(); return k ? inkeyCode(k) : 0; };
  M.beep = function () { if (this.settings.bell && this.screen.onBeep) this.screen.onBeep(); };

  // called each tick while waiting: use the keys that have arrived
  M.checkWait = function () {
    const w = this.wait;
    while (this.kbuf.length && this.wait === w && this.status === 'running') {
      const key = this.kbuf.shift();
      if (w.type === 'wait') this.waitKey(w, key);
      else if (w.type === 'line') this.lineKey(w, key);
      else if (w.type === 'read') this.readKey(w.st, key);
    }
    if (this.status !== 'running') return false;
    if (!this.wait) { this.screen.showCursor(null); return true; }
    return false;
  };
  M.cursorHere = function () { this.screen.showCursor(this.screen.r, Math.min(79, this.screen.c), this.std); };

  // ---------- WAIT ----------
  M.c_WAIT = function (c) {
    let prompt = 'Press any key to continue...', to = null;
    if (!c.eof() && !c.is('TO')) prompt = this.str(c.value());
    if (c.take('TO')) to = c.name();
    c.done();
    this.screen.newline(this.std);
    this.out(prompt);
    this.wait = { type: 'wait', to };
    this.cursorHere();
  };
  M.waitKey = function (w, key) {
    let v = '';
    if (key.ch) { v = key.ch; this.out(v); }
    if (w.to) this.setVar(w.to, v);
    this.wait = null;
  };

  // ---------- ACCEPT and INPUT ----------
  M.c_ACCEPT = function (c) { this.lineInput(c, 'accept'); };
  M.c_INPUT = function (c) { this.lineInput(c, 'input'); };
  M.lineInput = function (c, kind) {
    let prompt = '';
    if (!c.is('TO')) prompt = this.str(c.value());
    if (!c.take('TO')) throw err('Syntax error.');
    const to = c.name();
    c.done();
    this.screen.newline(this.std);
    this.out(prompt);
    this.wait = { type: 'line', kind, to, buf: '', r: this.screen.r, c: this.screen.c };
    this.cursorHere();
  };
  M.lineKey = function (w, key) {
    const s = this.screen;
    if (key.ch) {
      if (w.buf.length >= 254) { this.beep(); return; }
      s.text(w.r, w.c + w.buf.length, key.ch, this.std);
      w.buf += key.ch;
    } else if (key.k === 'Backspace' || key.k === 'ArrowLeft') {
      if (!w.buf) return;
      w.buf = w.buf.slice(0, -1);
      s.text(w.r, w.c + w.buf.length, ' ', this.std);
      s.r = w.r; s.c = w.c + w.buf.length;
    } else if (key.k === 'Enter') {
      if (w.kind === 'accept') this.setVar(w.to, w.buf);
      else {
        if (!w.buf.trim()) return;               // INPUT waits for something
        this.setVar(w.to, this.evalText(w.buf));
      }
      this.wait = null;
      return;
    }
    s.r = w.r; s.c = w.c + w.buf.length;
    this.cursorHere();
  };

  // ---------- READ ----------
  const C_SLOT = '9#ANXYL!';
  function slotsOf(g) {
    const out = [];
    for (let i = 0; i < g.tpl.length; i++) {
      const ch = g.tpl[i];
      if (g.type === 'N' ? ch === '9' || ch === '#' : g.type === 'D' ? ch === '9' : g.type === 'L' ? true : C_SLOT.indexOf(ch) >= 0) out.push(i);
    }
    return out;
  }
  function fits(g, slotCh, ch) {
    const f = g.funcs || '';
    if (f.indexOf('A') >= 0 && !/[A-Za-z]/.test(ch)) return false;
    if (g.type === 'N') return /[0-9 \-.]/.test(ch);
    if (g.type === 'D') return /[0-9]/.test(ch);
    if (g.type === 'L') return /[TtFfYyNn]/.test(ch);
    switch (slotCh) {
      case '9': return /[0-9]/.test(ch);
      case '#': return /[0-9 +\-.]/.test(ch);
      case 'A': return /[A-Za-z]/.test(ch);
      case 'N': return /[A-Za-z0-9]/.test(ch);
      case 'Y': return /[YyNn]/.test(ch);
      case 'L': return /[TtFfYyNn]/.test(ch);
    }
    return true;
  }
  function shape(g, slotCh, ch) {
    if (g.type === 'L') return /[TtYy]/.test(ch) ? (g.tpl === 'Y' ? 'Y' : 'T') : (g.tpl === 'Y' ? 'N' : 'F');
    if (slotCh === '!' || slotCh === 'Y' || (g.funcs || '').indexOf('!') >= 0) return ch.toUpperCase();
    return ch;
  }

  M.c_READ = function (c) {
    const save = c.take('SAVE');
    c.done();
    if (!this.gets.length) return;
    const st = { gets: this.gets, save, changed: false, ins: false, orig: this.gets.map(g => this.getValue(g)), i: 0, pos: 0, fresh: true, msg: null };
    for (const g of st.gets) { g.slots = slotsOf(g); g.buf = this.getText(g, this.getValue(g)); }
    this.wait = { type: 'read', st };
    this.enterField(st, 0);
  };
  M.enterField = function (st, i) {
    st.i = i; st.fresh = true;
    const g = st.gets[i];
    st.pos = g.slots.length ? g.slots[0] : 0;
    this.showReadCursor(st);
  };
  M.showReadCursor = function (st) {
    const g = st.gets[st.i];
    const attr = this.settings.intensity ? this.enh : this.std;
    this.screen.showCursor(g.r + Math.floor((g.c + st.pos) / 80), (g.c + st.pos) % 80, attr);
  };
  M.redrawGet = function (g) { this.drawGet(g, g.buf); };

  // the value a field's text stands for, or a message saying why it can't be used
  M.parseGet = function (g) {
    const b = g.buf;
    switch (g.type) {
      case 'C': {
        let v = (g.funcs || '').indexOf('R') >= 0 ? g.slots.map(i => b[i]).join('') : b;
        const old = this.getValue(g);
        if (!g.field && old.length > v.length) v += old.slice(v.length);
        return { v };
      }
      case 'N': {
        const s = b.replace(/[^0-9.\-]/g, '');
        const n = s === '' || s === '-' || s === '.' ? 0 : parseFloat(s);
        if (isNaN(n)) return { msg: 'Invalid input' };
        const dot = g.tpl.indexOf('.');
        const d = g.field ? g.field.dec : dot >= 0 ? g.tpl.length - dot - 1 : this.getValue(g).d;
        return { v: DB.N(n, d) };
      }
      case 'D': {
        if (!/[0-9]/.test(b)) return { v: DB.D(null) };
        const v = DB.ctod(b, this.settings);
        return v.jd == null ? { msg: 'Invalid date. (press SPACE)' } : { v };
      }
      case 'L': return { v: /^[TtYy]/.test(b) };
    }
    return { v: this.getValue(g) };
  };
  M.inRange = function (g, v) {
    if (!g.range) return null;
    const [lo, hi] = g.range;
    const below = lo != null && DB.compare(v, lo, '<', this.settings);
    const above = hi != null && DB.compare(v, hi, '>', this.settings);
    if (!below && !above) return null;
    const show = x => x == null ? '' : DB.display(x, this.settings).trim();
    return 'RANGE is ' + show(lo) + ' to ' + show(hi) + ' (press SPACE)';
  };
  // keep what the field's text means, or show why not (and stay in the field)
  M.commitField = function (st) {
    const g = st.gets[st.i];
    const p = this.parseGet(g);
    const msg = p.msg || this.inRange(g, p.v);
    if (msg) { this.readMessage(st, msg); return false; }
    this.putValue(g, p.v);
    g.buf = this.getText(g, p.v);
    this.redrawGet(g);
    return true;
  };
  M.readMessage = function (st, msg) {
    const s = this.screen;
    st.msg = { chars: s.chars.slice(0, 80), attrs: s.attrs.slice(0, 80) };
    s.fill(0, 0, 0, 79, 32, this.std);
    s.text(0, 0, msg, this.std);
    this.beep();
    const g = st.gets[st.i];
    st.pos = g.slots.length ? g.slots[0] : 0;
    st.fresh = true;
    this.showReadCursor(st);
  };
  M.leaveField = function (st, dir, code) {
    if (!this.commitField(st)) return;
    const n = st.i + dir;
    if (n < 0 || n >= st.gets.length) return this.endRead(st, code);
    this.enterField(st, n);
  };
  M.endRead = function (st, code) {
    this.readkey = code + (st.changed && code !== 12 ? 256 : 0);
    if (!st.save) this.gets = [];
    this.wait = null;
    this.screen.showCursor(null);
  };
  M.readKey = function (st, key) {
    const s = this.screen;
    if (st.msg) {                                   // a message on row 0 waits for a key
      for (let c = 0; c < 80; c++) s.put(0, c, st.msg.chars[c], st.msg.attrs[c]);
      st.msg = null;
      if (key.ch !== ' ') return this.readKey(st, key);
      return;
    }
    const g = st.gets[st.i];
    const slots = g.slots;
    const k = slots.indexOf(st.pos);
    const set = (pos, ch) => { g.buf = g.buf.slice(0, pos) + ch + g.buf.slice(pos + 1); };
    if (key.ch) {
      let ch = key.ch;
      if (g.type === 'N' && ch === '.' && g.tpl.indexOf('.') >= 0) {
        if (st.fresh) { for (const i of slots) set(i, ' '); st.fresh = false; }
        const after = slots.find(i => i > g.tpl.indexOf('.'));
        if (after != null) st.pos = after;
        this.redrawGet(g); this.showReadCursor(st);
        return;
      }
      if (k < 0) { if (!this.settings.confirm) this.leaveField(st, 1, 15); else this.beep(); return; }
      if (!fits(g, g.tpl[st.pos], ch)) { this.beep(); return; }
      if (st.fresh && g.type === 'N') { for (const i of slots) set(i, ' '); }
      st.fresh = false;
      ch = shape(g, g.tpl[st.pos], ch);
      if (st.ins && g.type === 'C') {
        const tail = slots.slice(k).map(i => g.buf[i]).join('');
        const moved = (ch + tail).slice(0, tail.length);
        slots.slice(k).forEach((i, j) => set(i, moved[j]));
      } else set(st.pos, ch);
      st.changed = true;
      this.redrawGet(g);
      if (k + 1 < slots.length) { st.pos = slots[k + 1]; this.showReadCursor(st); return; }
      st.pos = g.tpl.length;
      if (!this.settings.confirm) { this.beep(); this.leaveField(st, 1, 15); }
      else this.showReadCursor(st);
      return;
    }
    switch (key.k) {
      case 'Enter': case 'CtrlM': return this.leaveField(st, 1, 15);
      case 'ArrowUp': case 'CtrlE': return this.leaveField(st, -1, 4);
      case 'ArrowDown': case 'CtrlX': return this.leaveField(st, 1, 5);
      case 'PageUp': case 'CtrlR': if (this.commitField(st)) this.endRead(st, 6); return;
      case 'PageDown': case 'CtrlC': if (this.commitField(st)) this.endRead(st, 7); return;
      case 'CtrlW': case 'CtrlEnd': if (this.commitField(st)) this.endRead(st, 14); return;
      case 'Escape': case 'CtrlQ':
        st.gets.forEach((x, j) => { this.putValue(x, st.orig[j]); x.buf = this.getText(x, st.orig[j]); this.redrawGet(x); });
        return this.endRead(st, 12);
      case 'ArrowLeft': case 'CtrlS': case 'Backspace': case 'CtrlH': {
        const prev = k < 0 ? slots[slots.length - 1] : slots[k - 1];
        if (prev == null) return this.leaveField(st, -1, 0);
        st.pos = prev;
        if (key.k === 'Backspace' || key.k === 'CtrlH') { this.deleteAt(g, st, slots.indexOf(prev)); }
        st.fresh = false;
        break;
      }
      case 'ArrowRight': case 'CtrlD':
        if (k < 0 || k + 1 >= slots.length) return this.leaveField(st, 1, 1);
        st.pos = slots[k + 1]; st.fresh = false;
        break;
      case 'Home': case 'CtrlA':
        if (k === 0 && st.i === 0) return this.leaveField(st, -1, 2);
        st.pos = slots[0];
        break;
      case 'End': case 'CtrlF':
        if (k < 0 && st.i === st.gets.length - 1) return this.leaveField(st, 1, 3);
        st.pos = g.tpl.length;
        break;
      case 'Insert': case 'CtrlV': st.ins = !st.ins; break;
      case 'Delete': case 'CtrlG': if (k >= 0) this.deleteAt(g, st, k); st.fresh = false; break;
      case 'CtrlY': for (const i of slots) set(i, ' '); st.changed = true; this.redrawGet(g); break;
      default: return;
    }
    this.showReadCursor(st);
  };
  M.deleteAt = function (g, st, k) {
    const slots = g.slots;
    const set = (pos, ch) => { g.buf = g.buf.slice(0, pos) + ch + g.buf.slice(pos + 1); };
    if (g.type === 'C') {
      const tail = slots.slice(k + 1).map(i => g.buf[i]).join('') + ' ';
      slots.slice(k).forEach((i, j) => set(i, tail[j]));
    } else set(slots[k], ' ');
    st.changed = true;
    this.redrawGet(g);
  };

  DB.keyOf = keyOf;
  DB.inkeyCode = inkeyCode;
})();
