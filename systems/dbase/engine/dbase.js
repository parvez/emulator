/* The dBase III Plus machine: runs .PRG programs against tables on a virtual disk.

   new DB.Machine({ disk, onStatus, onNote, today })
     disk      Map of path -> Uint8Array ("CG/CG.PRG", "CG/WDG9899.DBF" ...)
     onStatus  (status, info): 'running', 'ended', 'stopped', 'error', 'file', 'waiting'
     onNote    (text): things the browser skipped (DOS commands, machine code)
   .start(path)  .tick(now)  .keyDown(e)  .stop()  .ignore()  .changedFiles()

   Like QBasic's machine it runs in slices from the page's animation frames, and
   waits (without running) while dBase waits for the keyboard. */
(function () {
  'use strict';
  const DB = window.DB;
  const { N, D, kw } = DB;
  const err = (m, extra) => new DB.Error(m, extra);
  const SYNTAX = 'Syntax error.';
  const key10 = n => String(n).toUpperCase().slice(0, 10);

  // ---------- colours ----------
  const LETTERS = { N: 0, B: 1, G: 2, R: 4, W: 7, U: 1, X: 0 };
  function colorPart(s) {
    s = (s || '').toUpperCase().trim();
    let c = 0;
    for (const ch of s) if (LETTERS[ch] != null) c |= LETTERS[ch];
    return { c, bright: s.indexOf('+') >= 0, blink: s.indexOf('*') >= 0, inverse: s.indexOf('I') >= 0, blank: s.indexOf('X') >= 0 };
  }
  // "GR+/B" -> attribute byte; "" -> null (leave that colour as it is)
  function parseColor(spec) {
    spec = (spec || '').trim();
    if (!spec) return null;
    const [f, b] = spec.split('/');
    const fg = colorPart(f), bg = colorPart(b);
    let fc = fg.c | (fg.bright ? 8 : 0), bc = bg.c & 7;
    if (fg.inverse) { const t = fc & 7; fc = bc; bc = t; }
    if (fg.blank) fc = bc;
    return (fg.blink ? 0x80 : 0) | (bc << 4) | fc;
  }
  const DEFAULT_STD = 0x07, DEFAULT_ENH = 0x70;
  const BOX = { single: [218, 191, 192, 217, 196, 179], double: [201, 187, 200, 188, 205, 186] };

  // ---------- commands ----------
  // full names; any four or more leading letters work too (CLEA, REPL, APPE BLAN)
  const VERBS = ['ACCEPT', 'APPEND', 'ASSIST', 'AVERAGE', 'BROWSE', 'CALL', 'CANCEL', 'CHANGE', 'CLEAR', 'CLOSE', 'CONTINUE',
    'COPY', 'COUNT', 'CREATE', 'DELETE', 'DIR', 'DISPLAY', 'DO', 'EDIT', 'EJECT', 'ERASE', 'EXPORT', 'FIND', 'GO', 'GOTO',
    'HELP', 'IMPORT', 'INDEX', 'INPUT', 'INSERT', 'JOIN', 'LABEL', 'LIST', 'LOAD', 'LOCATE', 'MODIFY', 'ON', 'PACK',
    'PARAMETERS', 'PRIVATE', 'PUBLIC', 'QUIT', 'READ', 'RECALL', 'REINDEX', 'RELEASE', 'RENAME', 'REPLACE', 'REPORT',
    'RESTORE', 'RESUME', 'RETURN', 'RUN', 'SAVE', 'SEEK', 'SELECT', 'SET', 'SKIP', 'SORT', 'STORE', 'SUM', 'SUSPEND',
    'TOTAL', 'TYPE', 'UPDATE', 'USE', 'WAIT', 'ZAP'];
  const NOT_HERE = new Set(['ASSIST', 'BROWSE', 'CHANGE', 'CREATE', 'EDIT', 'EXPORT', 'HELP', 'IMPORT', 'INSERT', 'JOIN',
    'LABEL', 'MODIFY', 'ON', 'REPORT', 'TOTAL', 'UPDATE']);
  function resolveVerb(w) {
    if (VERBS.indexOf(w) >= 0) return w;
    if (w.length >= 4) return VERBS.find(v => v.startsWith(w)) || null;
    return null;
  }
  const SET_OPTIONS = ['ALTERNATE', 'BELL', 'CARRY', 'CATALOG', 'CENTURY', 'COLOR', 'CONFIRM', 'CONSOLE', 'DATE', 'DEBUG',
    'DECIMALS', 'DEFAULT', 'DELETED', 'DELIMITERS', 'DEVICE', 'DOHISTORY', 'ECHO', 'ESCAPE', 'EXACT', 'FIELDS', 'FILTER',
    'FIXED', 'FORMAT', 'FUNCTION', 'HEADING', 'HELP', 'HISTORY', 'INDEX', 'INTENSITY', 'MARGIN', 'MEMOWIDTH', 'MENUS',
    'MESSAGE', 'ORDER', 'PATH', 'PRINT', 'PROCEDURE', 'RELATION', 'SAFETY', 'SCOREBOARD', 'STATUS', 'STEP', 'TALK',
    'TITLE', 'TYPEAHEAD', 'UNIQUE', 'VIEW'];
  const ON_OFF = { BELL: 'bell', CARRY: 'carry', CENTURY: 'century', CONFIRM: 'confirm', CONSOLE: 'console', DEBUG: 'debug',
    DELETED: 'deleted', DELIMITERS: 'delimiters', DOHISTORY: 'dohistory', ECHO: 'echo', ESCAPE: 'escape', EXACT: 'exact',
    FIXED: 'fixed', HEADING: 'heading', HELP: 'help', HISTORY: 'history', INTENSITY: 'intensity', MENUS: 'menus',
    PRINT: 'print', SAFETY: 'safety', SCOREBOARD: 'scoreboard', STATUS: 'status', STEP: 'step', TALK: 'talk',
    TITLE: 'title', UNIQUE: 'unique', ALTERNATE: 'alternate' };
  const DATE_WORDS = ['AMERICAN', 'ANSI', 'BRITISH', 'FRENCH', 'GERMAN', 'ITALIAN', 'USA', 'JAPAN'];

  // reads a command line a piece at a time
  class Cur {
    constructor(m, text) { this.m = m; this.t = text; this.p = 0; }
    ws() { while (this.p < this.t.length && /\s/.test(this.t[this.p])) this.p++; }
    eof() { this.ws(); return this.p >= this.t.length; }
    peek() { this.ws(); const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(this.t.slice(this.p)); return m ? m[0].toUpperCase() : ''; }
    is(full) { const w = this.peek(); return !!w && kw(w, full); }
    take(full) { if (!this.is(full)) return false; this.p += this.peek().length; return true; }
    word() { const w = this.peek(); this.p += w.length; return w; }
    char(c) { this.ws(); if (this.t.startsWith(c, this.p)) { this.p += c.length; return true; } return false; }
    expr() { this.ws(); if (this.p >= this.t.length) throw err(SYNTAX); const r = this.m.parseAt(this.t, this.p); this.p = r.end; return r.ast; }
    exprText() { this.ws(); const s = this.p; const ast = this.expr(); return { ast, text: this.t.slice(s, this.p).trim() }; }
    value() { return this.m.eval(this.expr()); }
    // a file or routine name: up to a space or comma, quotes allowed
    name() {
      this.ws();
      const q = this.t[this.p];
      if (q === '"' || q === "'") { const e = this.t.indexOf(q, this.p + 1); const s = this.t.slice(this.p + 1, e < 0 ? undefined : e); this.p = e < 0 ? this.t.length : e + 1; return s; }
      const m = /^[^\s,]+/.exec(this.t.slice(this.p));
      if (!m) throw err(SYNTAX);
      this.p += m[0].length;
      return m[0];
    }
    names() { const out = [this.name()]; while (this.char(',')) out.push(this.name()); return out; }
    rest() { this.ws(); const r = this.t.slice(this.p).trim(); this.p = this.t.length; return r; }
    done() { if (!this.eof()) throw err(SYNTAX); }
  }

  // blank value of a field, as dBase shows at the end of file
  function blankFor(f) {
    switch (f.type) {
      case 'N': case 'F': { const v = N(0, f.dec); v.w = f.len; return v; }
      case 'D': return D(null);
      case 'L': return false;
      case 'M': return '';
      default: return ' '.repeat(f.len);
    }
  }
  const baseName = p => p.replace(/^.*\//, '');
  const dirName = p => { const i = p.lastIndexOf('/'); return i < 0 ? '' : p.slice(0, i); };
  const join = (dir, n) => dir ? dir + '/' + n : n;

  class Machine {
    constructor(opts) {
      opts = opts || {};
      this.disk = opts.disk || new Map();
      this.onStatus = opts.onStatus || (() => {});
      this.onNote = opts.onNote || (() => {});
      this.todayFn = opts.today || null;
      this.screen = new DB.Screen();
      this.status = 'idle';
      this.tables = new Map();          // path -> DB.Table, kept between runs so changes last
      this.written = new Set();         // other files programs made (indexes, .MEM, text)
      this.exprCache = new Map();
      this.kbuf = [];
      this.wait = null;
      this.error = null;
      const self = this;
      this.env = {
        get settings() { return self.settings; },
        lookup: (n, a) => self.lookup(n, a),
        call: (n, args) => self.callFn(n, args),
        today: () => self.today(),
        typeOf: (text, ty) => self.typeOf(text, ty)
      };
      this.reset();
    }

    reset() {
      this.settings = { talk: true, exact: false, decimals: 2, date: 'AMERICAN', century: false, deleted: false, confirm: false,
        bell: true, escape: true, intensity: true, delimiters: false, heading: true, safety: true, console: true, status: false,
        scoreboard: true, echo: false, fixed: false, print: false, unique: false };
      this.std = DEFAULT_STD; this.enh = DEFAULT_ENH;
      this.vars = new Map(); this.publics = new Set();
      this.frames = [];
      this.areas = [];
      for (let i = 0; i <= 10; i++) this.areas.push(this.newArea(i));
      this.cur = 1;
      this.procFile = null;
      this.gets = [];
      this.readkey = 0;
      this.programs = new Map();
      this.wait = null;
      this.error = null;
    }
    newArea(n) { return { n, table: null, path: null, alias: '', recno: 1, bof: false, eof: true, found: false, filter: null, indexes: [], order: 0, locate: null }; }
    today() { if (this.todayFn) return this.todayFn(); const d = new Date(); return DB.julian(d.getFullYear(), d.getMonth() + 1, d.getDate()); }

    // ---------- files ----------
    norm(name) {
      return String(name).trim().replace(/^["']|["']$/g, '').toUpperCase().replace(/\\/g, '/').replace(/^[A-Z]:/, '').replace(/^\.?\/+/, '').replace(/\/+/g, '/');
    }
    withExt(n, ext) { return !ext || baseName(n).indexOf('.') >= 0 ? n : n + ext; }
    exists(p) { return this.disk.has(p) || this.tables.has(p); }
    // an existing file: from the program's folder first, then from the top
    find(name, ext) {
      const n = this.withExt(this.norm(name), ext);
      for (const p of [join(this.cwd, n), n]) if (this.exists(p)) return p;
      return null;
    }
    // where a new file goes
    target(name, ext) {
      const n = this.withExt(this.norm(name), ext);
      return n.indexOf('/') >= 0 ? n : join(this.cwd, n);
    }
    readFile(p) {
      if (this.tables.has(p)) return this.tables.get(p).toBytes(this.ymd());
      return this.disk.get(p);
    }
    writeFile(p, bytes) { this.disk.set(p, bytes); this.written.add(p); }
    ymd() { const c = DB.civil(this.today()); return [c.y - 1900, c.m, c.d]; }
    program(path) {
      let prog = this.programs.get(path);
      if (!prog) {
        const bytes = this.disk.get(path);
        if (!bytes) throw err('File does not exist.', { missing: path });
        prog = DB.compileProgram(DB.latin1(bytes), path);
        prog.path = path;
        this.programs.set(path, prog);
      }
      return prog;
    }
    openTable(p) {
      let t = this.tables.get(p);
      if (!t) {
        const memo = this.disk.get(p.replace(/\.DBF$/, '.DBT'));
        t = DB.readDbf(this.disk.get(p), baseName(p), memo);
        this.tables.set(p, t);
      }
      return t;
    }
    changedFiles() {
      const out = [];
      for (const [p, t] of this.tables) if (t.changed) out.push({ path: p, bytes: t.toBytes(this.ymd()) });
      for (const p of this.written) if (!this.tables.has(p) && this.disk.has(p)) out.push({ path: p, bytes: this.disk.get(p) });
      return out.sort((a, b) => a.path < b.path ? -1 : 1);
    }

    // ---------- expressions ----------
    parseAt(text, pos) {
      const k = pos + '\u0000' + text;
      let r = this.exprCache.get(k);
      if (!r) {
        r = DB.parseExprAt(text, pos);
        if (this.exprCache.size > 5000) this.exprCache.clear();
        this.exprCache.set(k, r);
      }
      return r;
    }
    eval(ast) { return DB.evaluate(ast, this.env); }
    evalText(text) { return this.eval(DB.parseExpr(text)); }
    test(ast) { const v = this.eval(ast); if (typeof v !== 'boolean') throw err('Data type mismatch.'); return v; }
    show(v) { return DB.display(v, this.settings); }

    // ---------- memory variables ----------
    getVar(name) { return this.vars.get(key10(name)); }
    setVar(name, v) {
      const k = key10(name);
      const cell = this.vars.get(k);
      if (cell) { cell.v = v; return; }
      const c = { v };
      this.vars.set(k, c);
      const f = this.frames[this.frames.length - 1];
      if (f && !this.publics.has(k)) f.created.push([k, c]);
    }
    hide(f, k) { if (!f.hidden.has(k)) f.hidden.set(k, this.vars.get(k)); this.vars.delete(k); }
    lookup(name, alias) {
      if (alias === 'M') { const c = this.getVar(name); if (c) return c.v; throw err('Variable not found.'); }
      if (alias) {
        const a = this.areaByAlias(alias);
        if (!a || !a.table) throw err('ALIAS not found.');
        const fi = a.table.fieldIndex(name);
        if (fi < 0) throw err('Variable not found.');
        return this.fieldValue(a, fi);
      }
      const a = this.areas[this.cur];
      if (a.table) { const fi = a.table.fieldIndex(name); if (fi >= 0) return this.fieldValue(a, fi); }
      const c = this.getVar(name);
      if (c) return c.v;
      throw err('Variable not found.');
    }
    fieldValue(a, fi) {
      const f = a.table.fields[fi];
      if (a.eof || a.recno > a.table.count || a.recno < 1) return blankFor(f);
      const v = a.table.get(a.recno, fi);
      if (v instanceof DB.Num) v.w = f.len;
      return v;
    }
    typeOf(text, ty) {
      const w = text.trim().toUpperCase();
      const a = this.areas[this.cur];
      if (a.table && /^[A-Z_][A-Z0-9_]*$/.test(w)) { const fi = a.table.fieldIndex(w); if (fi >= 0 && a.table.fields[fi].type === 'M') return 'M'; }
      return ty;
    }

    // ---------- work areas ----------
    area() { return this.areas[this.cur]; }
    areaByAlias(al) {
      al = al.toUpperCase();
      if (/^[A-J]$/.test(al)) return this.areas[al.charCodeAt(0) - 64];
      if (/^\d+$/.test(al)) return this.areas[+al] || null;
      return this.areas.find(a => a.table && a.alias === al) || null;
    }
    need(a) { if (!a.table) throw err('No database is in use.'); return a; }
    closeArea(a) { Object.assign(a, this.newArea(a.n)); }
    withRecord(a, r, fn) {
      const save = [a.recno, a.eof, a.bof];
      a.recno = r; a.eof = false; a.bof = false;
      try { return fn(); } finally { [a.recno, a.eof, a.bof] = save; }
    }
    visible(a, r) {
      if (this.settings.deleted && a.table.isDeleted(r)) return false;
      if (a.filter) return this.withRecord(a, r, () => this.test(a.filter));
      return true;
    }
    // record numbers in the current order, or null for natural order
    orderList(a) {
      const idx = a.order > 0 ? a.indexes[a.order - 1] : null;
      if (!idx) return null;
      if (idx.version !== a.table.version || !idx.list) this.rebuild(a, idx);
      return idx.list;
    }
    rebuild(a, idx) {
      const t = a.table, rows = [];
      for (let r = 1; r <= t.count; r++) rows.push([this.withRecord(a, r, () => this.eval(idx.ast)), r]);
      rows.sort((x, y) => compareKeys(x[0], y[0]) || x[1] - y[1]);
      const seen = new Set();
      const keep = this.settings.unique || idx.unique ? rows.filter(([k]) => { const s = keyString(k); if (seen.has(s)) return false; seen.add(s); return true; }) : rows;
      idx.list = keep.map(x => x[1]);
      idx.keys = keep.map(x => x[0]);
      idx.version = t.version;
    }
    seqLength(a, list) { return list ? list.length : a.table.count; }
    seqAt(list, i) { return list ? list[i] : i + 1; }
    seqPos(a, list, r) { return list ? list.indexOf(r) : r - 1; }
    setRec(a, r) { a.recno = r; a.eof = false; a.bof = false; }
    setEof(a) { a.recno = a.table.count + 1; a.eof = true; }
    goTop(a) {
      const list = this.orderList(a), n = this.seqLength(a, list);
      for (let i = 0; i < n; i++) { const r = this.seqAt(list, i); if (this.visible(a, r)) { this.setRec(a, r); return; } }
      this.setEof(a); a.bof = true;
    }
    goBottom(a) {
      const list = this.orderList(a), n = this.seqLength(a, list);
      for (let i = n - 1; i >= 0; i--) { const r = this.seqAt(list, i); if (this.visible(a, r)) { this.setRec(a, r); return; } }
      this.setEof(a); a.bof = true;
    }
    skip(a, n) {
      if (n === 0) return;
      const list = this.orderList(a), len = this.seqLength(a, list);
      if (n > 0 && a.eof) throw err('End of file encountered.');
      let pos = a.eof ? len : this.seqPos(a, list, a.recno);
      if (pos < 0) pos = 0;
      const step = n > 0 ? 1 : -1;
      for (let k = Math.abs(n); k > 0; k--) {
        pos += step;
        while (pos >= 0 && pos < len && !this.visible(a, this.seqAt(list, pos))) pos += step;
        if (pos >= len) { this.setEof(a); a.bof = false; return; }
        if (pos < 0) { this.goTop(a); a.bof = true; return; }
      }
      this.setRec(a, this.seqAt(list, pos));
    }
    gotoRec(a, r) {
      if (r < 1 || r > a.table.count) throw err('Record is out of range.');
      this.setRec(a, r);
    }
    // runs fn(r) over a command's scope; fn returns true to stop
    scope(a, sc, fn) {
      const list = this.orderList(a), len = this.seqLength(a, list);
      const forOk = r => !sc.forAst || this.withRecord(a, r, () => this.test(sc.forAst));
      const whileOk = r => !sc.whileAst || this.withRecord(a, r, () => this.test(sc.whileAst));
      if (sc.kind === 'record') {
        this.gotoRec(a, sc.n);
        if (forOk(a.recno) && whileOk(a.recno)) fn(a.recno);
        return;
      }
      let pos;
      if (sc.kind === 'all') { this.goTop(a); if (a.eof) return; pos = this.seqPos(a, list, a.recno); }
      else { if (a.eof) return; pos = this.seqPos(a, list, a.recno); }
      let left = sc.kind === 'next' ? sc.n : Infinity;
      while (pos < len && left > 0) {
        const r = this.seqAt(list, pos);
        if (this.visible(a, r)) {
          this.setRec(a, r);
          if (!whileOk(r)) return;
          if (forOk(r) && fn(r)) return;
          left--;
          if (left <= 0) return;
        }
        pos++;
      }
      this.setEof(a);
    }
    // ALL / NEXT n / RECORD n / REST / FOR / WHILE, wherever they appear
    clause(c, sc) {
      if (c.take('ALL')) { sc.kind = 'all'; return true; }
      if (c.take('REST')) { sc.kind = 'rest'; return true; }
      if (c.take('NEXT')) { sc.kind = 'next'; sc.n = Math.trunc(this.num(c.value())); return true; }
      if (c.take('RECORD')) { sc.kind = 'record'; sc.n = Math.trunc(this.num(c.value())); return true; }
      if (c.take('FOR')) { sc.forAst = c.expr(); return true; }
      if (c.take('WHILE')) { sc.whileAst = c.expr(); if (!sc.kind) sc.kind = 'rest'; return true; }
      return false;
    }
    finishScope(sc, deflt) { if (!sc.kind) sc.kind = sc.forAst ? 'all' : deflt; return sc; }
    num(v) { if (!(v instanceof DB.Num)) throw err('Data type mismatch.'); return v.n; }
    str(v) { if (typeof v !== 'string') throw err('Data type mismatch.'); return v; }

    // ---------- running ----------
    start(path) {
      this.stop();
      this.reset();
      this.kbuf = [];
      this.screen.clearAll(DEFAULT_STD);
      this.screen.showCursor(null);
      this.mainPath = path;
      this.cwd = dirName(path);
      try {
        const prog = this.program(path);
        this.frames.push(this.frame(prog, 0, null));
        this.setStatus('running');
        this.onStatus('file', path);
      } catch (e) { this.fail(e); }
    }
    frame(prog, pc, args) { return { prog, pc, created: [], hidden: new Map(), args, proc: pc > 0 }; }
    stop() { if (this.status === 'running') this.setStatus('stopped'); this.wait = null; this.screen.showCursor(null); }
    setStatus(s, info) { this.status = s; this.onStatus(s, info); }
    end(info) { this.wait = null; this.screen.showCursor(null); this.setStatus('ended', info || {}); }
    fail(e) {
      this.wait = null;
      this.screen.showCursor(null);
      const at = this.at;
      const where = at ? { file: at.f.prog.path, line: at.L.line, text: at.L.text } : { file: this.mainPath, line: null, text: '' };
      if (e instanceof DB.Error) this.error = Object.assign({ message: e.message, missing: e.missing || null }, where);
      else { console.error(e); this.error = Object.assign({ message: 'Internal error: ' + (e && e.message) }, where); }
      this.setStatus('error', this.error);
    }
    // give up after an error (dBase's "Cancel")
    cancel() {
      if (this.status !== 'error') return;
      this.frames = []; this.wait = null; this.error = null;
      this.setStatus('stopped', { cancel: true });
    }
    // carry on after an error, skipping the line that failed (dBase's "Ignore")
    ignore() {
      if (this.status !== 'error' || !this.frames.length) return;
      this.error = null;
      this.setStatus('running');
    }
    tick(now) {
      this.now = now;
      this.screen.blink(now);
      if (this.status !== 'running') return;
      if (this.wait && !this.checkWait(now)) return;
      const deadline = performance.now() + 12;
      try {
        for (let n = 1; this.status === 'running' && !this.wait && n < 20000; n++) {
          this.step();
          if (n % 100 === 0 && performance.now() > deadline) break;
        }
      } catch (e) { this.fail(e); }
    }
    step() {
      const f = this.frames[this.frames.length - 1];
      if (!f) { this.end(); return; }
      const lines = f.prog.lines;
      if (f.pc >= lines.length) { this.ret(); return; }
      const i = f.pc, L = lines[i];
      this.at = { f, i, L };
      f.pc = i + 1;
      switch (L.kind) {
        case 'blank': case 'endif': case 'endcase': return;
        case 'if': if (!this.test(this.cond(L.cond))) f.pc = (L.else != null ? L.else : L.end) + 1; return;
        case 'else': f.pc = L.owner != null ? lines[L.owner].end + 1 : i + 1; return;
        case 'while': if (!this.test(this.cond(L.cond))) f.pc = L.end + 1; return;
        case 'enddo': if (L.start != null) f.pc = L.start; return;
        case 'loop': if (L.owner != null) f.pc = L.owner; return;
        case 'exit': if (L.owner != null) f.pc = lines[L.owner].end + 1; return;
        case 'docase':
          for (const b of L.branches) {
            const B = lines[b];
            if (B.kind === 'otherwise' || this.test(this.cond(B.cond))) { f.pc = b + 1; return; }
          }
          f.pc = L.end + 1; return;
        case 'case': case 'otherwise': f.pc = lines[L.owner].end + 1; return;
        case 'text': this.textBlock(L.raw); return;
        case 'proc': this.ret(); return;
        default: this.command(this.expand(L.text));
      }
    }
    // & macros: &NAME or &NAME. is replaced by the text in the memory variable NAME
    expand(text) {
      if (text.indexOf('&') < 0) return text;
      return text.replace(/&([A-Za-z_][A-Za-z0-9_]*)\.?/g, (m, n) => {
        const c = this.getVar(n);
        return c && typeof c.v === 'string' ? c.v : m;
      });
    }
    // the condition of IF, DO WHILE or CASE; nothing may follow it
    cond(text) {
      const t = this.expand(text);
      const r = this.parseAt(t, 0);
      if (t.slice(r.end).trim()) throw err(SYNTAX);
      return r.ast;
    }
    ret() {
      const f = this.frames.pop();
      for (const [k, c] of f.created) if (this.vars.get(k) === c) this.vars.delete(k);
      for (const [k, c] of f.hidden) { if (c) this.vars.set(k, c); else this.vars.delete(k); }
      if (!this.frames.length) { this.end(); return; }
      this.onStatus('file', this.frames[this.frames.length - 1].prog.path);
    }

    // ---------- one command ----------
    command(text) {
      const t = text.trim();
      if (!t) return;
      if (t.startsWith('??')) return this.print(new Cur(this, t.slice(2)), false);
      if (t[0] === '?') return this.print(new Cur(this, t.slice(1)), true);
      if (t[0] === '@') return this.atCmd(new Cur(this, t.slice(1)));
      if (t[0] === '!') return this.note('Skipped a DOS command: ' + t.slice(1).trim());
      const as = /^([A-Za-z_][A-Za-z0-9_]*)\s*=(?!=)/.exec(t);
      if (as) {
        const c = new Cur(this, t.slice(as[0].length));
        const v = c.value(); c.done();
        this.setVar(as[1], v);
        this.talk(this.show(v));
        return;
      }
      const c = new Cur(this, t);
      const w = c.word();
      const verb = w ? resolveVerb(w) : null;
      if (!verb) throw err('Unrecognized command verb.');
      if (NOT_HERE.has(verb)) throw err((verb === 'ON' ? 'ON ' + (c.peek() || '') : verb).trim() + ' is not available in this emulator.');
      const fn = this['c_' + verb];
      if (!fn) throw err('Unrecognized command verb.');
      fn.call(this, c);
    }
    note(text) { this.onNote(text); }
    talk(text) { if (this.settings.talk) { this.screen.newline(this.std); this.screen.text(this.screen.r, this.screen.c, text, this.std); } }
    out(text) { this.screen.text(this.screen.r, this.screen.c, text, this.std); }

    // ---------- screen ----------
    print(c, newline) {
      if (newline) this.screen.newline(this.std);
      if (c.eof()) return;
      const parts = [this.show(c.value())];
      while (c.char(',')) parts.push(this.show(c.value()));
      c.done();
      this.out(parts.join(' '));
    }
    textBlock(raw) {
      for (const line of raw) { this.screen.newline(this.std); this.out(line); }
    }
    sayText(v, pic) {
      if (pic != null) return DB.transform(v, pic, this.settings, v instanceof DB.Num && v.w ? v.w : 10, v instanceof DB.Num ? v.d : 0);
      return this.show(v);
    }
    atCmd(c) {
      const r = Math.trunc(this.num(c.value()));
      if (!c.char(',')) throw err(SYNTAX);
      const col = Math.trunc(this.num(c.value()));
      if (r < 0 || r > 24 || col < 0 || col > 79) throw err('Bad row/column coordinates.');
      const s = this.screen;
      if (c.eof()) { s.fill(r, col, r, 79, 32, this.std); s.r = r; s.c = col; return; }
      if (c.take('CLEAR')) {
        if (c.take('TO')) {
          const r2 = Math.trunc(this.num(c.value())); if (!c.char(',')) throw err(SYNTAX);
          const c2 = Math.trunc(this.num(c.value()));
          s.fill(r, col, r2, c2, 32, this.std);
        } else s.fill(r, col, 24, 79, 32, this.std);
        s.r = r; s.c = col;
        return c.done();
      }
      if (c.take('TO')) {
        const r2 = Math.trunc(this.num(c.value())); if (!c.char(',')) throw err(SYNTAX);
        const c2 = Math.trunc(this.num(c.value()));
        const dbl = c.take('DOUBLE');
        if (!dbl) c.take('PANEL');
        c.done();
        this.box(r, col, r2, c2, dbl ? BOX.double : BOX.single);
        // dBase leaves the cursor just past the bottom right corner
        s.r = Math.max(r, r2); s.c = Math.min(79, Math.max(col, c2) + 1);
        return;
      }
      let rr = r, cc = col, said = false;
      s.r = r; s.c = col;
      if (c.take('SAY')) {
        const v = c.value();
        const pic = c.take('PICTURE') ? this.str(c.value()) : null;
        s.text(r, col, this.sayText(v, pic), this.std);
        rr = s.r; cc = s.c; said = true;
      }
      if (c.take('GET')) {
        const g = this.makeGet(c, rr, said ? cc + 1 : cc);
        this.gets.push(g);
        this.drawGet(g);
      }
      c.done();
    }
    box(r1, c1, r2, c2, ch) {
      if (r1 > r2) [r1, r2] = [r2, r1];
      if (c1 > c2) [c1, c2] = [c2, c1];
      const s = this.screen, a = this.std;
      if (r1 === r2) { s.fill(r1, c1, r1, c2, ch[4], a); return; }
      if (c1 === c2) { s.fill(r1, c1, r2, c1, ch[5], a); return; }
      s.fill(r1, c1 + 1, r1, c2 - 1, ch[4], a); s.fill(r2, c1 + 1, r2, c2 - 1, ch[4], a);
      s.fill(r1 + 1, c1, r2 - 1, c1, ch[5], a); s.fill(r1 + 1, c2, r2 - 1, c2, ch[5], a);
      s.put(r1, c1, ch[0], a); s.put(r1, c2, ch[1], a); s.put(r2, c1, ch[2], a); s.put(r2, c2, ch[3], a);
    }

    // ---------- GET fields (READ edits them: see input.js) ----------
    makeGet(c, r, col) {
      const nameTok = c.name().toUpperCase();
      let alias = null, name = nameTok;
      const arrow = nameTok.indexOf('->');
      if (arrow > 0) { alias = nameTok.slice(0, arrow); name = nameTok.slice(arrow + 2); }
      const g = { r, c: col, name, alias, pic: null, range: null };
      // a field of the current (or named) area, else a memory variable
      const a = alias && alias !== 'M' ? this.areaByAlias(alias) : (alias === 'M' ? null : this.area());
      if (a && a.table && a.table.fieldIndex(name) >= 0) { g.area = a; g.fi = a.table.fieldIndex(name); g.field = a.table.fields[g.fi]; }
      else if (!this.getVar(name)) throw err('Variable not found.');
      for (;;) {
        if (c.take('PICTURE')) { g.pic = this.str(c.value()); continue; }
        if (c.take('RANGE')) {
          const lo = c.eof() || c.t[c.p] === ',' ? null : c.value();
          if (!c.char(',')) throw err(SYNTAX);
          const hi = c.eof() ? null : c.value();
          g.range = [lo, hi];
          continue;
        }
        break;
      }
      g.value = this.getValue(g);
      g.type = DB.type(g.value);
      this.layoutGet(g);
      g.text = this.getText(g, g.value);
      return g;
    }
    getValue(g) {
      if (g.field) return g.area.eof ? blankFor(g.field) : g.area.table.get(g.area.recno, g.fi);
      return this.getVar(g.name).v;
    }
    putValue(g, v) {
      if (g.field) { if (!g.area.eof) g.area.table.set(g.area.recno, g.fi, v); return; }
      this.getVar(g.name).v = v;
    }
    // the editing template: one character per screen column
    layoutGet(g) {
      const { funcs, template } = DB.splitPicture(g.pic);
      g.funcs = funcs;
      const t = g.type;
      if (t === 'C') g.tpl = template || 'X'.repeat(g.value.length || 1);
      else if (t === 'N') g.tpl = template || '9'.repeat(g.field ? g.field.len : 10);
      else if (t === 'D') { const w = this.settings.century ? 10 : 8; g.tpl = DB.dtoc(D(null), this.settings).replace(/ /g, '9').padEnd(w, '9').slice(0, w); }
      else g.tpl = template && /[Yy]/.test(template) ? 'Y' : 'L';
      if (t === 'N' && !template && g.field && g.field.dec) {
        const f = g.field; g.tpl = '9'.repeat(f.len - f.dec - 1) + '.' + '9'.repeat(f.dec);
      }
      g.width = g.tpl.length;
    }
    getText(g, v) {
      switch (g.type) {
        case 'C': return DB.transform(v, g.pic && DB.splitPicture(g.pic).template ? g.pic : (g.funcs.indexOf('!') >= 0 ? '@! ' + g.tpl : g.tpl), this.settings).padEnd(g.width).slice(0, g.width);
        case 'N': return DB.transform(v, '@' + g.funcs.replace(/[B]/g, '') + ' ' + g.tpl, this.settings).slice(0, g.width);
        case 'D': return DB.dtoc(v, this.settings);
        case 'L': return g.tpl === 'Y' ? (v ? 'Y' : 'N') : (v ? 'T' : 'F');
      }
      return '';
    }
    drawGet(g, text) {
      const attr = this.settings.intensity ? this.enh : this.std;
      const s = this.screen;
      const t = text != null ? text : g.text;
      if (this.settings.delimiters) { s.put(g.r, g.c - 1, 58, this.std); s.put(g.r, g.c + g.width, 58, this.std); }
      s.text(g.r, g.c, t, attr);
    }

    // ---------- commands, alphabetically ----------
    c_APPEND(c) {
      const a = this.need(this.area());
      if (c.take('BLANK')) { c.done(); this.setRec(a, a.table.appendBlank()); return; }
      if (c.take('FROM')) {
        const p = this.find(c.name(), '.DBF');
        if (!p) throw err('File does not exist.');
        const src = DB.readDbf(this.readFile(p), baseName(p));
        const sc = {};
        while (!c.eof()) if (!this.clause(c, sc)) throw err(SYNTAX);
        const map = a.table.fields.map(f => src.fieldIndex(f.name));
        let n = 0;
        for (let r = 1; r <= src.count; r++) {
          if (this.settings.deleted && src.isDeleted(r)) continue;
          const nr = a.table.appendBlank();
          map.forEach((si, fi) => { if (si >= 0) { try { a.table.set(nr, fi, src.get(r, si)); } catch (e) { /* different type: left blank */ } } });
          if (sc.forAst && !this.withRecord(a, nr, () => this.test(sc.forAst))) { a.table.records.pop(); a.table.touch(); continue; }
          n++;
        }
        this.talk(String(n).padStart(6) + ' records added');
        this.goBottom(a);
        return;
      }
      throw err('APPEND is not available in this emulator.');
    }
    c_AVERAGE(c) { this.sumAvg(c, true); }
    c_CALL(c) { this.note('Skipped CALL ' + c.rest() + ' (machine code does not run in the browser).'); }
    c_CANCEL(c) { c.done(); this.frames = []; this.end({ cancel: true }); }
    c_CLEAR(c) {
      if (c.eof()) { this.gets = []; this.screen.clearAll(this.std); return; }
      if (c.take('ALL')) { this.closeAll(); this.vars.clear(); this.publics.clear(); for (const f of this.frames) { f.created = []; f.hidden = new Map(); } this.procFile = null; this.gets = []; return c.done(); }
      if (c.take('GETS')) { this.gets = []; return c.done(); }
      if (c.take('MEMORY')) { this.vars.clear(); this.publics.clear(); for (const f of this.frames) { f.created = []; f.hidden = new Map(); } return c.done(); }
      if (c.take('TYPEAHEAD')) { this.kbuf = []; return c.done(); }
      if (c.take('FIELDS')) return c.done();
      throw err(SYNTAX);
    }
    closeAll() { for (const a of this.areas) this.closeArea(a); this.cur = 1; }
    c_CLOSE(c) {
      if (c.take('ALL')) { this.closeAll(); this.procFile = null; return; }
      if (c.take('DATABASES')) { this.closeAll(); return; }
      if (c.take('INDEX')) { const a = this.area(); a.indexes = []; a.order = 0; return; }
      if (c.take('PROCEDURE')) { this.procFile = null; return; }
      if (c.take('ALTERNATE') || c.take('FORMAT')) return;
      throw err(SYNTAX);
    }
    c_CONTINUE(c) {
      c.done();
      const a = this.need(this.area());
      if (!a.locate) throw err('CONTINUE without LOCATE.');
      if (a.eof) { a.found = false; return; }
      this.skip(a, 1);
      this.locate(a, Object.assign({}, a.locate, { kind: 'rest' }));
    }
    locate(a, sc) {
      a.found = false;
      this.scope(a, sc, r => { a.found = true; return true; });
      if (a.found) this.talk('Record = ' + String(a.recno).padStart(6));
      else this.talk('End of LOCATE scope');
    }
    c_COPY(c) {
      if (c.take('FILE')) {
        const from = this.find(c.name(), '');
        if (!from) throw err('File does not exist.');
        if (!c.take('TO')) throw err(SYNTAX);
        this.writeFile(this.target(c.name(), ''), this.readFile(from));
        return c.done();
      }
      const a = this.need(this.area());
      const structure = c.take('STRUCTURE');
      if (!c.take('TO')) throw err(SYNTAX);
      const p = this.target(c.name(), '.DBF');
      let fields = a.table.fields;
      const sc = {};
      let sdf = false, delim = null;
      while (!c.eof()) {
        if (c.take('FIELDS')) { const names = c.names().map(n => n.toUpperCase().slice(0, 10)); fields = names.map(n => { const f = a.table.fields.find(x => x.name === n); if (!f) throw err('Variable not found.'); return f; }); continue; }
        if (c.take('SDF')) { sdf = true; continue; }
        if (c.take('DELIMITED')) { delim = c.take('WITH') ? c.name() : '"'; continue; }
        if (!this.clause(c, sc)) throw err(SYNTAX);
      }
      if (this.tables.has(p) && Array.from(this.areas).some(x => x.path === p)) throw err('File is already open.');
      if (structure) {
        const t = DB.createTable(baseName(p), fields);
        this.tables.set(p, t); this.disk.set(p, t.toBytes(this.ymd()));
        return;
      }
      this.finishScope(sc, 'all');
      if (sdf || delim) {
        const lines = [];
        this.scope(a, sc, r => {
          const vals = fields.map(f => { const v = a.table.get(r, a.table.fieldIndex(f.name)); return f.type === 'C' ? (delim ? delim + v.replace(/ +$/, '') + delim : v) : f.type === 'D' ? (v.jd == null ? '        ' : a.table.raw(r, a.table.fieldIndex(f.name))) : f.type === 'L' ? (v ? 'T' : 'F') : (delim ? String(v.n) : DB.str(v.n, f.len, f.dec)); });
          lines.push(vals.join(delim ? ',' : ''));
        });
        const tp = this.target(baseName(p).replace(/\.DBF$/, '.TXT'), '');
        this.writeFile(tp, DB.toBytes(lines.map(l => l + '\r\n').join('') + '\x1A'));
        return;
      }
      const t = DB.createTable(baseName(p), fields);
      const map = fields.map(f => a.table.fieldIndex(f.name));
      let n = 0;
      this.scope(a, sc, r => {
        const nr = t.appendBlank();
        map.forEach((fi, j) => { const fld = t.fields[j]; const r0 = t.records[nr - 1]; t.records[nr - 1] = r0.slice(0, fld.offset) + a.table.raw(r, fi) + r0.slice(fld.offset + fld.len); });
        if (a.table.isDeleted(r)) t.setDeleted(nr, true);
        n++;
      });
      this.tables.set(p, t); this.disk.set(p, t.toBytes(this.ymd()));
      this.talk(String(n).padStart(6) + ' records copied');
    }
    c_COUNT(c) {
      const a = this.need(this.area());
      const sc = {}; let to = null;
      while (!c.eof()) { if (c.take('TO')) { to = c.name(); continue; } if (!this.clause(c, sc)) throw err(SYNTAX); }
      let n = 0;
      this.scope(a, this.finishScope(sc, 'all'), () => { n++; });
      if (to) this.setVar(to, N(n));
      this.talk(String(n).padStart(6) + ' records');
    }
    c_DELETE(c) {
      if (c.take('FILE')) return this.erase(c);
      this.mark(c, true);
    }
    mark(c, on) {
      const a = this.need(this.area());
      const sc = {};
      while (!c.eof()) if (!this.clause(c, sc)) throw err(SYNTAX);
      this.finishScope(sc, 'next1');
      if (sc.kind === 'next1') { sc.kind = 'next'; sc.n = 1; }
      let n = 0;
      if (a.eof) { this.talk('No records ' + (on ? 'deleted' : 'recalled')); return; }
      this.scope(a, sc, r => { a.table.setDeleted(r, on); n++; });
      this.talk(String(n).padStart(6) + (n === 1 ? ' record ' : ' records ') + (on ? 'deleted' : 'recalled'));
    }
    c_DIR(c) {
      const files = [...new Set([...this.disk.keys(), ...this.tables.keys()])].filter(p => dirName(p) === this.cwd && /\.DBF$/.test(p)).sort();
      this.screen.newline(this.std); this.out('Database Files    # Records    Last Update     Size');
      for (const p of files) {
        const t = this.openTable(p);
        this.screen.newline(this.std);
        this.out(baseName(p).padEnd(18) + String(t.count).padStart(9) + '    ' + DB.dtoc(D(DB.julian(t.updated ? t.updated.y : 1999, t.updated ? t.updated.m : 1, t.updated ? t.updated.d : 1)), this.settings).padEnd(12) + String(this.readFile(p).length).padStart(8));
      }
      c.rest();
    }
    c_DISPLAY(c) { this.list(c, false); }
    c_DO(c) {
      const raw = c.name();
      const args = [];
      if (c.take('WITH')) {
        do {
          const ast = c.expr();
          if (ast.k === 'name' && !ast.alias) {
            const a = this.area();
            const isField = a.table && a.table.fieldIndex(ast.name) >= 0;
            const cell = this.getVar(ast.name);
            if (!isField && cell) { args.push(cell); continue; }
          }
          args.push({ v: this.eval(ast) });
        } while (c.char(','));
      }
      c.done();
      this.call(raw, args);
    }
    call(raw, args) {
      if (this.frames.length >= 32) throw err('Maximum DO nesting exceeded.');
      const procName = key10(baseName(this.norm(raw)).replace(/\.[^.]*$/, ''));
      for (const prog of [this.procFile, this.frames.length ? this.frames[this.frames.length - 1].prog : null]) {
        if (prog && prog.procs.has(procName)) { this.frames.push(this.frame(prog, prog.procs.get(procName) + 1, args)); return; }
      }
      const p = this.find(raw, '.PRG');
      if (!p) throw err('File does not exist.', { missing: this.withExt(this.norm(raw), '.PRG') });
      const prog = this.program(p);
      this.frames.push(this.frame(prog, 0, args));
      this.onStatus('file', p);
    }
    c_EJECT(c) { c.rest(); }
    c_ERASE(c) { this.erase(c); }
    erase(c) {
      const p = this.find(c.name(), '');
      c.done();
      if (!p) throw err('File does not exist.');
      if (this.areas.some(a => a.path === p)) throw err('File is already open.');
      this.disk.delete(p); this.tables.delete(p); this.written.delete(p);
    }
    c_FIND(c) {
      let s = this.expand(c.rest());
      if (/^(["'])(.*)\1$/.test(s)) s = s.slice(1, -1);
      this.seek(s);
    }
    c_GO(c) {
      const a = this.need(this.area());
      if (c.take('TOP')) { c.done(); return this.goTop(a); }
      if (c.take('BOTTOM')) { c.done(); return this.goBottom(a); }
      c.take('RECORD');
      const r = Math.trunc(this.num(c.value()));
      c.done();
      this.gotoRec(a, r);
    }
    c_GOTO(c) { this.c_GO(c); }
    c_INDEX(c) {
      const a = this.need(this.area());
      if (!c.take('ON')) throw err(SYNTAX);
      const { ast, text } = c.exprText();
      if (!c.take('TO')) throw err(SYNTAX);
      const p = this.target(c.name(), '.NDX');
      const unique = c.take('UNIQUE');
      c.done();
      const first = a.table.count ? this.withRecord(a, 1, () => this.eval(ast)) : this.withRecord(a, a.table.count + 1, () => this.eval(ast));
      this.writeFile(p, DB.makeNdx(text, DB.type(first) === 'C' ? 'C' : 'N'));
      a.indexes = [{ path: p, expr: text, ast, unique, list: null, version: -1 }];
      a.order = 1;
      this.goTop(a);
      this.talk('100% indexed ' + String(a.table.count).padStart(10) + ' Records indexed');
    }
    c_LIST(c) { this.list(c, true); }
    list(c, all) {
      if (c.take('STRUCTURE')) return this.listStructure(c);
      if (c.take('MEMORY')) return this.listMemory(c);
      if (c.take('STATUS')) { c.rest(); this.screen.newline(this.std); this.out('Currently Selected Database: ' + (this.area().path || 'none')); return; }
      const a = this.need(this.area());
      const sc = {}; let off = false; const exprs = [];
      while (!c.eof()) {
        if (c.take('OFF')) { off = true; continue; }
        if (c.take('TO')) { c.take('PRINT'); continue; }
        if (this.clause(c, sc)) continue;
        if (c.char(',')) continue;
        exprs.push(c.exprText());
      }
      this.finishScope(sc, all ? 'all' : 'next1');
      if (sc.kind === 'next1') { sc.kind = 'next'; sc.n = 1; }
      const cols = exprs.length ? exprs : a.table.fields.map(f => ({ ast: { k: 'name', name: f.name }, text: f.name, f }));
      if (this.settings.heading) {
        this.screen.newline(this.std);
        this.out((off ? '' : 'Record# ') + cols.map(x => x.f ? x.text.padEnd(Math.max(x.f.len, x.text.length)) : x.text).join(' '));
      }
      const line = r => {
        this.screen.newline(this.std);
        const vals = cols.map(x => { const v = this.eval(x.ast); const s = this.show(v); return x.f ? s.padEnd(Math.max(x.f.len, x.text.length)) : s; });
        this.out((off ? '' : String(r).padStart(7) + (a.table.isDeleted(r) ? '*' : ' ')) + vals.join(' '));
      };
      this.scope(a, sc, r => { line(r); });
    }
    listStructure(c) {
      c.rest();
      const a = this.need(this.area()), t = a.table;
      const lines = ['Structure for database: ' + a.path, 'Number of data records: ' + String(t.count).padStart(7),
        'Field  Field Name  Type       Width    Dec'];
      const TYPES = { C: 'Character', N: 'Numeric', D: 'Date', L: 'Logical', M: 'Memo', F: 'Float' };
      t.fields.forEach((f, i) => lines.push(String(i + 1).padStart(5) + '  ' + f.name.padEnd(10) + '  ' + (TYPES[f.type] || f.type).padEnd(10) + String(f.len).padStart(6) + (f.dec ? String(f.dec).padStart(7) : '')));
      lines.push('** Total **' + String(t.recLen).padStart(30));
      for (const l of lines) { this.screen.newline(this.std); this.out(l); }
    }
    listMemory(c) {
      c.rest();
      const TY = { C: 'C', N: 'N', D: 'D', L: 'L' };
      for (const [k, cell] of [...this.vars].sort((x, y) => x[0] < y[0] ? -1 : 1)) {
        const ty = DB.type(cell.v);
        this.screen.newline(this.std);
        this.out(k.padEnd(10) + ' ' + (this.publics.has(k) ? 'pub' : 'priv') + '  ' + TY[ty] + '  ' + (ty === 'C' ? '"' + cell.v + '"' : this.show(cell.v).trim()));
      }
    }
    c_LOAD(c) { this.note('Skipped LOAD ' + c.rest() + ' (machine code does not run in the browser).'); }
    c_LOCATE(c) {
      const a = this.need(this.area());
      const sc = {};
      while (!c.eof()) if (!this.clause(c, sc)) throw err(SYNTAX);
      this.finishScope(sc, 'all');
      a.locate = { forAst: sc.forAst, whileAst: sc.whileAst };
      this.locate(a, sc);
    }
    c_PACK(c) {
      c.done();
      const a = this.need(this.area());
      const before = a.table.count;
      a.table.pack();
      this.goTop(a);
      this.talk(String(a.table.count).padStart(6) + ' records copied');
      void before;
    }
    c_PARAMETERS(c) {
      const f = this.frames[this.frames.length - 1];
      const names = c.names().map(key10);
      const args = f.args || [];
      if (args.length > names.length) throw err('Wrong number of parameters.');
      names.forEach((k, i) => {
        this.hide(f, k);
        this.vars.set(k, args[i] || { v: false });
      });
    }
    c_PRIVATE(c) {
      const f = this.frames[this.frames.length - 1];
      if (c.take('ALL')) {
        const pat = this.likeExcept(c);
        for (const k of [...this.vars.keys()]) if (pat(k)) this.hide(f, k);
        return;
      }
      for (const n of c.names()) this.hide(f, key10(n));
    }
    likeExcept(c) {
      const wild = p => new RegExp('^' + p.toUpperCase().replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$');
      if (c.take('LIKE')) { const r = wild(c.name()); c.done(); return k => r.test(k); }
      if (c.take('EXCEPT')) { const r = wild(c.name()); c.done(); return k => !r.test(k); }
      c.done();
      return () => true;
    }
    c_PUBLIC(c) {
      for (const n of c.names()) {
        const k = key10(n);
        if (!this.vars.has(k)) this.vars.set(k, { v: false });
        this.publics.add(k);
        for (const f of this.frames) f.created = f.created.filter(([x]) => x !== k);
      }
    }
    c_QUIT(c) { c.rest(); this.frames = []; this.end({ quit: true }); }
    c_RECALL(c) { this.mark(c, false); }
    c_REINDEX(c) {
      c.done();
      const a = this.need(this.area());
      for (const idx of a.indexes) idx.version = -1;
      this.talk('Rebuilding index - ' + a.indexes.map(i => baseName(i.path)).join(', '));
    }
    c_RELEASE(c) {
      if (c.take('ALL')) {
        const pat = this.likeExcept(c);
        const f = this.frames[this.frames.length - 1];
        const mine = new Set((f ? f.created : []).map(([k]) => k));
        for (const k of [...this.vars.keys()]) if ((mine.has(k) || this.frames.length <= 1) && !this.publics.has(k) && pat(k)) this.vars.delete(k);
        return;
      }
      for (const n of c.names()) { const k = key10(n); this.vars.delete(k); this.publics.delete(k); }
    }
    c_RENAME(c) {
      const from = this.find(c.name(), '');
      if (!c.take('TO')) throw err(SYNTAX);
      const to = this.target(c.name(), '');
      c.done();
      if (!from) throw err('File does not exist.');
      if (this.exists(to)) throw err('File already exists.');
      this.disk.set(to, this.readFile(from));
      if (this.tables.has(from)) { this.tables.set(to, this.tables.get(from)); this.tables.delete(from); }
      this.disk.delete(from); this.written.add(to);
    }
    c_REPLACE(c) {
      const a = this.need(this.area());
      const sc = {}, pairs = [];
      while (!c.eof()) {
        if (this.clause(c, sc)) continue;
        if (c.char(',')) continue;
        let n = c.name().toUpperCase();
        const arrow = n.indexOf('->');
        let area = a;
        if (arrow > 0) { area = this.areaByAlias(n.slice(0, arrow)); n = n.slice(arrow + 2); if (!area || !area.table) throw err('ALIAS not found.'); }
        const fi = area.table.fieldIndex(n);
        if (fi < 0) throw err('Variable not found.');
        if (!c.take('WITH')) throw err(SYNTAX);
        pairs.push({ area, fi, ast: c.expr() });
      }
      this.finishScope(sc, 'next1');
      if (sc.kind === 'next1') { sc.kind = 'next'; sc.n = 1; }
      if (a.eof && sc.kind === 'next') { this.talk('     0 records replaced'); return; }
      let n = 0;
      this.scope(a, sc, r => {
        for (const p of pairs) {
          const v = this.eval(p.ast);
          if (p.area === a) a.table.set(r, p.fi, v);
          else if (!p.area.eof) p.area.table.set(p.area.recno, p.fi, v);
        }
        n++;
      });
      this.talk(String(n).padStart(6) + (n === 1 ? ' record replaced' : ' records replaced'));
    }
    c_RESTORE(c) {
      if (!c.take('FROM')) throw err(SYNTAX);
      const p = this.find(c.name(), '.MEM');
      const additive = c.take('ADDITIVE');
      c.done();
      if (!p) throw err('File does not exist.');
      if (!additive) { for (const k of [...this.vars.keys()]) if (!this.publics.has(k)) this.vars.delete(k); }
      for (const [k, v] of readMem(this.readFile(p))) this.setVar(k, v);
    }
    c_RESUME(c) { c.rest(); }
    c_RETURN(c) {
      if (c.take('TO')) { c.take('MASTER'); while (this.frames.length > 1) this.ret(); return; }
      c.rest();
      this.ret();
    }
    c_RUN(c) { this.note('Skipped a DOS command: ' + c.rest()); }
    c_SAVE(c) {
      if (!c.take('TO')) throw err(SYNTAX);
      const p = this.target(c.name(), '.MEM');
      let pat = () => true;
      if (c.take('ALL')) pat = this.likeExcept(c); else c.done();
      this.writeFile(p, writeMem([...this.vars].filter(([k]) => pat(k)).map(([k, cell]) => [k, cell.v])));
    }
    c_SEEK(c) { const v = c.value(); c.done(); this.seek(v); }
    seek(v) {
      const a = this.need(this.area());
      const idx = a.order > 0 ? a.indexes[a.order - 1] : null;
      if (!idx) throw err('Database is not indexed.');
      const list = this.orderList(a);
      const keys = idx.keys;
      a.found = false;
      for (let i = 0; i < list.length; i++) {
        if (keyMatches(keys[i], v, this.settings.exact) && this.visible(a, list[i])) { this.setRec(a, list[i]); a.found = true; return; }
      }
      this.setEof(a);
      this.talk('No find.');
    }
    c_SELECT(c) {
      const w = c.name().toUpperCase();
      c.done();
      if (/^\d+$/.test(w)) { const n = +w; if (n < 1 || n > 10) throw err('Work area number out of range.'); this.cur = n; return; }
      const a = this.areaByAlias(w);
      if (!a) throw err('ALIAS not found.');
      this.cur = a.n;
    }
    c_SET(c) {
      if (c.eof()) return;
      const w = c.word();
      const opt = SET_OPTIONS.find(o => kw(w, o));
      if (!opt) throw err('Unrecognized phrase/keyword in command.');
      const s = this.settings;
      if (ON_OFF[opt] && (c.is('ON') || c.is('OFF'))) {
        const on = c.word() === 'ON';
        c.done();
        s[ON_OFF[opt]] = on;
        if ((opt === 'PRINT' && on)) this.note('Printing is not available in the browser; output stays on the screen.');
        return;
      }
      switch (opt) {
        case 'COLOR': {
          if (c.take('ON') || c.take('OFF')) return;
          if (!c.take('TO')) throw err(SYNTAX);
          const spec = c.rest();
          if (!spec) { this.std = DEFAULT_STD; this.enh = DEFAULT_ENH; return; }
          const parts = spec.split(',');
          const std = parseColor(parts[0]), enh = parseColor(parts[1]);
          if (std != null) this.std = std;
          if (enh != null) this.enh = enh;
          return;
        }
        case 'DATE': {
          c.take('TO');
          const d = c.word();
          const f = DATE_WORDS.find(x => kw(d, x));
          if (!f) throw err(SYNTAX);
          s.date = f; return;
        }
        case 'DECIMALS': { if (!c.take('TO')) throw err(SYNTAX); s.decimals = c.eof() ? 2 : Math.max(0, Math.min(15, Math.trunc(this.num(c.value())))); return; }
        case 'PROCEDURE': {
          if (!c.take('TO')) throw err(SYNTAX);
          if (c.eof()) { this.procFile = null; return; }
          const n = c.name(); c.done();
          const p = this.find(n, '.PRG');
          if (!p) throw err('File does not exist.', { missing: this.withExt(this.norm(n), '.PRG') });
          this.procFile = this.program(p);
          return;
        }
        case 'INDEX': {
          if (!c.take('TO')) throw err(SYNTAX);
          const a = this.need(this.area());
          const names = c.eof() ? [] : c.names();
          a.indexes = names.map(n => this.openIndex(n));
          a.order = a.indexes.length ? 1 : 0;
          if (a.indexes.length) this.goTop(a);
          return;
        }
        case 'ORDER': {
          if (!c.take('TO')) throw err(SYNTAX);
          const a = this.need(this.area());
          const n = c.eof() ? 0 : Math.trunc(this.num(c.value()));
          if (n < 0 || n > a.indexes.length) throw err('Invalid index number.');
          a.order = n; return;
        }
        case 'FILTER': {
          if (!c.take('TO')) throw err(SYNTAX);
          const a = this.need(this.area());
          if (c.eof()) { a.filter = null; return; }
          const ast = c.expr(); c.done();
          a.filter = ast; return;
        }
        case 'FORMAT': { if (!c.take('TO')) throw err(SYNTAX); if (!c.eof()) throw err('SET FORMAT is not available in this emulator.'); return; }
        case 'RELATION': { if (!c.take('TO')) throw err(SYNTAX); if (!c.eof()) throw err('SET RELATION is not available in this emulator.'); return; }
        case 'DEVICE': { if (!c.take('TO')) throw err(SYNTAX); if (c.take('PRINT')) this.note('Printing is not available in the browser; output stays on the screen.'); else c.rest(); return; }
        default:
          // settings with no effect in the browser: DEFAULT, PATH, MARGIN, MESSAGE, FUNCTION, TYPEAHEAD, ALTERNATE TO ...
          c.rest();
      }
    }
    openIndex(name) {
      const p = this.find(name, '.NDX');
      if (!p) throw err('File does not exist.');
      const text = DB.readNdxExpr(this.readFile(p));
      let ast;
      try { ast = DB.parseExpr(text); } catch (e) { throw err('Index file does not match database.'); }
      return { path: p, expr: text, ast, list: null, version: -1 };
    }
    c_SKIP(c) {
      const a = this.need(this.area());
      const n = c.eof() ? 1 : Math.trunc(this.num(c.value()));
      c.done();
      if (n < 0 && a.bof) throw err('Beginning of file encountered.');
      this.skip(a, n);
      if (this.settings.talk && !a.eof) this.talk('Record No. ' + String(a.recno).padStart(6));
    }
    c_SORT(c) {
      const a = this.need(this.area());
      if (!c.take('TO')) throw err(SYNTAX);
      const p = this.target(c.name(), '.DBF');
      if (!c.take('ON')) throw err(SYNTAX);
      const keys = [];
      do {
        const f = c.name().toUpperCase();
        let desc = false;
        const m = /\/([ACD]+)$/.exec(f);
        const name = m ? f.slice(0, f.length - m[0].length) : f;
        if (m) desc = m[1].indexOf('D') >= 0;
        if (c.char('/')) desc = /D/.test(c.word());
        const fi = a.table.fieldIndex(name);
        if (fi < 0) throw err('Variable not found.');
        keys.push({ fi, desc });
      } while (c.char(','));
      const sc = {};
      while (!c.eof()) if (!this.clause(c, sc)) throw err(SYNTAX);
      const recs = [];
      this.scope(a, this.finishScope(sc, 'all'), r => { recs.push(r); });
      recs.sort((x, y) => { for (const k of keys) { const d = compareKeys(a.table.get(x, k.fi), a.table.get(y, k.fi)); if (d) return k.desc ? -d : d; } return x - y; });
      const t = DB.createTable(baseName(p), a.table.fields);
      for (const r of recs) t.records.push(a.table.records[r - 1]);
      this.tables.set(p, t); this.disk.set(p, t.toBytes(this.ymd()));
      this.talk('100% Sorted ' + String(recs.length).padStart(10) + ' Records sorted');
    }
    c_STORE(c) {
      const v = c.value();
      if (!c.take('TO')) throw err(SYNTAX);
      for (const n of c.names()) this.setVar(n, v);
      this.talk(this.show(v));
    }
    c_SUM(c) { this.sumAvg(c, false); }
    sumAvg(c, avg) {
      const a = this.need(this.area());
      const exprs = [], sc = {}; let to = [];
      while (!c.eof()) {
        if (c.take('TO')) { to = c.names(); continue; }
        if (this.clause(c, sc)) continue;
        if (c.char(',')) continue;
        exprs.push(c.expr());
      }
      const cols = exprs.length ? exprs : a.table.fields.filter(f => f.type === 'N' || f.type === 'F').map(f => ({ k: 'name', name: f.name }));
      const sums = cols.map(() => 0), decs = cols.map(() => 0);
      let n = 0;
      this.scope(a, this.finishScope(sc, 'all'), () => {
        cols.forEach((x, i) => { const v = this.eval(x); sums[i] += this.num(v); decs[i] = Math.max(decs[i], v.d); });
        n++;
      });
      const vals = sums.map((s, i) => avg ? N(n ? s / n : 0, Math.max(decs[i], this.settings.decimals)) : N(s, decs[i]));
      if (to.length && to.length !== vals.length) throw err('Syntax error.');
      to.forEach((name, i) => this.setVar(name, vals[i]));
      this.talk(String(n).padStart(6) + ' records ' + (avg ? 'averaged' : 'summed'));
      this.talk(vals.map(v => this.show(v)).join(' '));
    }
    c_SUSPEND(c) { c.rest(); }
    c_TYPE(c) {
      const p = this.find(c.name(), '');
      c.rest();
      if (!p) throw err('File does not exist.');
      for (const l of DB.latin1(this.readFile(p)).replace(/\x1A[\s\S]*$/, '').split(/\r\n|\r|\n/)) { this.screen.newline(this.std); this.out(l); }
    }
    c_USE(c) {
      const a = this.area();
      this.closeArea(a);
      if (c.eof()) return;
      const n = c.name();
      const p = this.find(n, '.DBF');
      if (!p) throw err('File does not exist.', { missing: this.withExt(this.norm(n), '.DBF') });
      if (this.areas.some(x => x !== a && x.path === p)) throw err('File is already open.');
      let indexNames = [], alias = null;
      while (!c.eof()) {
        if (c.take('INDEX')) { indexNames = c.names(); continue; }
        if (c.take('ALIAS')) { alias = c.name().toUpperCase(); continue; }
        if (c.take('EXCLUSIVE')) continue;
        throw err(SYNTAX);
      }
      a.table = this.openTable(p);
      a.path = p;
      a.alias = alias || baseName(p).replace(/\.[^.]*$/, '');
      a.indexes = indexNames.map(x => this.openIndex(x));
      a.order = a.indexes.length ? 1 : 0;
      this.goTop(a);
    }
    c_ZAP(c) {
      c.done();
      const a = this.need(this.area());
      a.table.zap();
      this.goTop(a);
    }

    // ---------- machine functions ----------
    callFn(name, args) {
      const a = args.length && typeof args[0] !== 'string' && name !== 'FIELD' && name !== 'NDX' && name !== 'FKLABEL' ? (this.areas[Math.trunc(this.num(args[0]))] || this.area()) : this.area();
      switch (name) {
        case 'EOF': return a.table ? a.eof : false;
        case 'BOF': return a.table ? a.bof : false;
        case 'RECNO': return N(a.table ? a.recno : 0);
        case 'RECCOUNT': return N(a.table ? a.table.count : 0);
        case 'RECSIZE': return N(a.table ? a.table.recLen : 0);
        case 'DELETED': return a.table && !a.eof ? a.table.isDeleted(a.recno) : false;
        case 'FOUND': return a.table ? a.found : false;
        case 'FIELD': { const t = this.area().table; const i = Math.trunc(this.num(args[0])) - 1; return t && t.fields[i] ? t.fields[i].name : ''; }
        case 'DBF': return a.table ? 'C:' + baseName(a.path) : '';
        case 'NDX': { const ar = this.area(); const i = Math.trunc(this.num(args[0])) - 1; return ar.indexes[i] ? 'C:' + baseName(ar.indexes[i].path) : ''; }
        case 'FILE': return this.find(this.str(args[0]), '') != null;
        case 'INKEY': return N(this.inkey());
        case 'READKEY': return N(this.readkey);
        case 'ROW': return N(this.screen.r);
        case 'COL': return N(this.screen.c);
        case 'PROW': case 'PCOL': case 'ERROR': return N(0);
        case 'MESSAGE': return '';
        case 'LUPDATE': { const u = a.table && a.table.updated; return D(u ? DB.julian(u.y, u.m, u.d) : null); }
        case 'FKLABEL': return 'F' + (Math.trunc(this.num(args[0])) + 1);
        case 'FKMAX': return N(9);
      }
      throw err('Invalid function name.');
    }
  }

  // index keys
  function compareKeys(x, y) {
    if (typeof x === 'string') return x < y ? -1 : x > y ? 1 : 0;
    if (x instanceof DB.Num) return x.n - y.n;
    if (x instanceof DB.Day) return (x.jd == null ? -Infinity : x.jd) - (y.jd == null ? -Infinity : y.jd) || 0;
    if (typeof x === 'boolean') return (x ? 1 : 0) - (y ? 1 : 0);
    return 0;
  }
  function keyString(k) { return typeof k === 'string' ? 'C' + k : k instanceof DB.Num ? 'N' + k.n : k instanceof DB.Day ? 'D' + k.jd : 'L' + k; }
  function keyMatches(key, v, exact) {
    if (typeof key === 'string') {
      if (typeof v !== 'string') throw err('Data type mismatch.');
      return exact ? key.replace(/ +$/, '') === v.replace(/ +$/, '') : key.startsWith(v);
    }
    if (key instanceof DB.Num) { if (!(v instanceof DB.Num)) throw err('Data type mismatch.'); return Math.abs(key.n - v.n) < 1e-9; }
    if (key instanceof DB.Day) { if (!(v instanceof DB.Day)) throw err('Data type mismatch.'); return key.jd === v.jd; }
    return key === v;
  }

  // ---------- .MEM files (dBase III Plus format) ----------
  function readMem(bytes) {
    const out = [];
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (let p = 0; p + 32 <= bytes.length && bytes[p] !== 0x1A; ) {
      let name = '';
      for (let i = 0; i < 11 && bytes[p + i]; i++) name += String.fromCharCode(bytes[p + i]);
      const ty = String.fromCharCode(bytes[p + 11] & 0x7F), len = bytes[p + 16], dec = bytes[p + 17];
      p += 32;
      if (ty === 'C') { const n = len || 1; let s = ''; for (let i = 0; i < n - 1; i++) s += String.fromCharCode(bytes[p + i]); out.push([name, s]); p += n; }
      else if (ty === 'N') { out.push([name, N(dv.getFloat64(p, true), dec)]); p += 8; }
      else if (ty === 'D') { const v = dv.getFloat64(p, true); out.push([name, D(v ? Math.round(v) : null)]); p += 8; }
      else if (ty === 'L') { out.push([name, bytes[p] === 1]); p += 1; }
      else break;
    }
    return out;
  }
  function writeMem(vars) {
    const parts = [];
    for (const [k, v] of vars) {
      const h = new Uint8Array(32);
      for (let i = 0; i < k.length && i < 10; i++) h[i] = k.charCodeAt(i);
      const ty = DB.type(v);
      h[11] = ty.charCodeAt(0) | 0x80;
      let data;
      if (ty === 'C') { data = new Uint8Array(v.length + 1); for (let i = 0; i < v.length; i++) data[i] = v.charCodeAt(i) & 255; h[16] = Math.min(255, v.length + 1); }
      else if (ty === 'N' || ty === 'D') { data = new Uint8Array(8); new DataView(data.buffer).setFloat64(0, ty === 'N' ? v.n : (v.jd || 0), true); h[16] = ty === 'N' ? 19 : 8; h[17] = ty === 'N' ? v.d : 0; }
      else { data = new Uint8Array([v ? 1 : 0]); h[16] = 1; }
      parts.push(h, data);
    }
    parts.push(new Uint8Array([0x1A]));
    const total = parts.reduce((s, b) => s + b.length, 0);
    const out = new Uint8Array(total);
    let o = 0;
    for (const b of parts) { out.set(b, o); o += b.length; }
    return out;
  }

  // keyboard handling (READ, WAIT, ACCEPT, INPUT, INKEY) is added by input.js
  Machine.prototype.checkWait = function () { return true; };
  Machine.prototype.inkey = function () { return 0; };

  DB.Machine = Machine;
  DB.parseColor = parseColor;
  DB.readMem = readMem; DB.writeMem = writeMem;
  DB.blankFor = blankFor;
})();
