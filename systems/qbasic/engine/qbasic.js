/* A QBasic 1.1 compatible engine in plain JavaScript.
   Source lines are compiled once into a flat list of small instructions
   (closures). A virtual machine runs them a slice at a time so the page
   stays responsive, while timing, keyboard event traps (ON KEY / ON TIMER),
   blocking input and the PC-speaker queue behave the way they did in DOS. */
(function () {
  'use strict';
  const QB = window.QB = window.QB || {};

  // ====================================================================
  // Errors
  // ====================================================================
  const ERRMSG = {
    1: 'NEXT without FOR', 2: 'Syntax error', 3: 'RETURN without GOSUB', 4: 'Out of DATA',
    5: 'Illegal function call', 6: 'Overflow', 7: 'Out of memory', 8: 'Label not defined',
    9: 'Subscript out of range', 10: 'Duplicate definition', 11: 'Division by zero',
    13: 'Type mismatch', 14: 'Out of string space', 16: 'String formula too complex',
    26: 'FOR without NEXT', 28: 'Out of stack space', 35: 'Subprogram not defined',
    52: 'Bad file name or number', 53: 'File not found', 54: 'Bad file mode',
    55: 'File already open', 62: 'Input past end of file', 64: 'Bad file name',
    73: 'Advanced feature unavailable'
  };
  class BasicError extends Error {
    constructor(code, msg) { super(msg || ERRMSG[code] || ('Unprintable error ' + code)); this.code = code; }
  }
  class CompileError extends Error {
    constructor(msg, line) { super(msg); this.line = line; }
  }
  QB.BasicError = BasicError;
  QB.CompileError = CompileError;
  const NEED_KEY = { needKey: true };

  // ====================================================================
  // Number helpers
  // ====================================================================
  function cint(x) {                       // round half to even, like CINT
    const f = Math.floor(x), d = x - f;
    if (d > 0.5) return f + 1;
    if (d < 0.5) return f;
    return (f % 2 === 0) ? f : f + 1;
  }
  function toInt(v) {
    if (typeof v !== 'number') throw new BasicError(13);
    v = cint(v);
    if (v < -32768 || v > 32767) throw new BasicError(6);
    return v;
  }
  function toLong(v) {
    if (typeof v !== 'number') throw new BasicError(13);
    v = cint(v);
    if (v < -2147483648 || v > 2147483647) throw new BasicError(6);
    return v;
  }
  function toSingle(v) {
    if (typeof v !== 'number') throw new BasicError(13);
    v = Math.fround(v);
    if (!isFinite(v)) throw new BasicError(6);
    return v;
  }
  function toDouble(v) {
    if (typeof v !== 'number') throw new BasicError(13);
    if (!isFinite(v)) throw new BasicError(6);
    return v;
  }
  function toStr(v) { if (typeof v !== 'string') throw new BasicError(13); return v; }
  function icoord(v) {
    if (typeof v !== 'number' || v !== v) throw new BasicError(13);
    v = Math.round(v);
    if (v < -32768 || v > 32767) throw new BasicError(6);
    return v;
  }
  const COERCE = { i: toInt, l: toLong, s: toSingle, d: toDouble, $: toStr };
  const SFX_TYPE = { '%': 'i', '&': 'l', '!': 's', '#': 'd', '$': '$' };
  const TYPE_SFX = { i: '%', l: '&', s: '!', d: '#', $: '$' };
  const RANK = { i: 1, l: 2, s: 3, d: 4 };
  const isFloat = t => t === 's' || t === 'd';
  function numType(a, b) { return RANK[a] >= RANK[b] ? a : b; }

  function numToStr(v, t) {
    if (t === 'i' || t === 'l') return String(v);
    if (v === 0) return '0';
    const prec = t === 'd' ? 16 : 7;
    const x = t === 'd' ? v : Math.fround(v);
    let s = x.toPrecision(prec);
    let mant = s, exp = null;
    const ei = s.indexOf('e');
    if (ei >= 0) { mant = s.slice(0, ei); exp = parseInt(s.slice(ei + 1), 10); }
    if (mant.indexOf('.') >= 0) mant = mant.replace(/0+$/, '').replace(/\.$/, '');
    if (exp !== null) {
      const sign = exp < 0 ? '-' : '+';
      const ae = Math.abs(exp);
      return mant + (t === 'd' ? 'D' : 'E') + sign + (ae < 10 ? '0' : '') + ae;
    }
    if (mant.startsWith('0.')) mant = mant.slice(1);
    else if (mant.startsWith('-0.')) mant = '-' + mant.slice(2);
    return mant;
  }
  function strNum(v, t) { const s = numToStr(v, t); return v >= 0 ? ' ' + s : s; }
  function valOf(s) {
    s = s.replace(/[ \t\n]/g, '');
    let m = /^&H([0-9A-F]+)/i.exec(s);
    if (m) { let v = parseInt(m[1], 16); if (v > 32767 && v <= 65535) v -= 65536; return v; }
    m = /^&O?([0-7]+)/i.exec(s);
    if (m) return parseInt(m[1], 8);
    m = /^[+-]?(\d+\.?\d*|\.\d+)([EeDd][+-]?\d+)?/.exec(s);
    if (!m) return 0;
    return parseFloat(m[0].replace(/[Dd]/, 'e'));
  }

  // ====================================================================
  // Lexer
  // ====================================================================
  const isDigit = c => c >= '0' && c <= '9';
  const isAlpha = c => (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z');
  const isAlnum = c => isAlpha(c) || isDigit(c) || c === '.';
  const HASH_WORDS = new Set(['PRINT', 'INPUT', 'CLOSE', 'WRITE', 'OPEN', 'GET', 'PUT', 'LINE', 'EOF', 'SEEK', 'FIELD', 'WIDTH', 'LOCK', 'UNLOCK']);

  function lexLine(text, lineNo) {
    const toks = [];
    let i = 0;
    const n = text.length;
    while (i < n) {
      const c = text[i];
      if (c === ' ' || c === '\t' || c === '\x1a') { i++; continue; }
      if (c === "'") break;
      if (c === '"') {
        let j = i + 1;
        while (j < n && text[j] !== '"') j++;
        toks.push({ t: 'str', v: text.slice(i + 1, j) });
        i = j + 1;
        continue;
      }
      if (isDigit(c) || (c === '.' && isDigit(text[i + 1] || ''))) {
        let j = i, hasDot = false, hasExp = false, dExp = false;
        while (j < n && isDigit(text[j])) j++;
        if (text[j] === '.') { hasDot = true; j++; while (j < n && isDigit(text[j])) j++; }
        if (j < n && /[EeDd]/.test(text[j]) && (isDigit(text[j + 1] || '') || (/[+-]/.test(text[j + 1] || '') && isDigit(text[j + 2] || '')))) {
          hasExp = true; dExp = /[Dd]/.test(text[j]);
          j += 2; while (j < n && isDigit(text[j])) j++;
        }
        const raw = text.slice(i, j);
        let sfx = '';
        if (j < n && '%&!#'.indexOf(text[j]) >= 0) { sfx = text[j]; j++; }
        const v = parseFloat(raw.replace(/[Dd]/, 'e'));
        let t;
        if (sfx) t = SFX_TYPE[sfx];
        else if (hasDot || hasExp) t = (dExp || raw.replace(/[^0-9]/g, '').length > 7) ? 'd' : 's';
        else if (v <= 32767) t = 'i';
        else if (v <= 2147483647) t = 'l';
        else t = 'd';
        toks.push({ t: 'num', v, nt: t, raw, isLineNum: !hasDot && !hasExp && !sfx });
        i = j;
        continue;
      }
      if (c === '&' && /[HhOo0-7]/.test(text[i + 1] || '')) {
        let j = i + 1, base = 8;
        if (/[Hh]/.test(text[j])) { base = 16; j++; } else if (/[Oo]/.test(text[j])) j++;
        const st = j;
        while (j < n && (base === 16 ? /[0-9A-Fa-f]/ : /[0-7]/).test(text[j])) j++;
        let v = parseInt(text.slice(st, j), base) || 0;
        let t = 'i';
        if (text[j] === '&') { j++; t = 'l'; if (v > 2147483647) v -= 4294967296; }
        else if (v > 65535) t = 'l';
        else if (v > 32767) v -= 65536;
        toks.push({ t: 'num', v, nt: t });
        i = j;
        continue;
      }
      if (isAlpha(c)) {
        let j = i;
        while (j < n && isAlnum(text[j])) j++;
        let name = text.slice(i, j).toUpperCase();
        let sfx = '';
        if (j < n && '$%&!#'.indexOf(text[j]) >= 0) {
          if (!(text[j] === '#' && HASH_WORDS.has(name))) { sfx = text[j]; j++; }
        }
        if (name === 'REM' && !sfx && (toks.length === 0 || (toks[toks.length - 1].t === 'op' && toks[toks.length - 1].v === ':') ||
          (toks.length === 1 && toks[0].t === 'num'))) break;
        toks.push({ t: 'word', v: name, sfx });
        i = j;
        continue;
      }
      const two = text.substr(i, 2);
      if (two === '<>' || two === '<=' || two === '>=' || two === '><') {
        toks.push({ t: 'op', v: two === '><' ? '<>' : two }); i += 2; continue;
      }
      if (two === '=<' || two === '=>') { toks.push({ t: 'op', v: two === '=<' ? '<=' : '>=' }); i += 2; continue; }
      if ('+-*/\\^=<>(),;:#'.indexOf(c) >= 0) { toks.push({ t: 'op', v: c }); i++; continue; }
      if (c === '.' && isAlpha(text[i + 1] || '')) { toks.push({ t: 'op', v: '.' }); i++; continue; }
      throw new CompileError('Syntax error', lineNo);
    }
    return toks;
  }

  // ====================================================================
  // Compiler
  // ====================================================================
  const COST = { stmt: 1, iop: 0.25, fop: 7, sop: 1, jmp: 0.3 };

  const RESERVED = new Set(('ABS AND AS ASC ATN BASE BEEP BLOAD BSAVE CALL CASE CDBL CHAIN CHDIR CHR$ CINT CIRCLE CLEAR CLNG CLOSE CLS COLOR COM ' +
    'COMMON CONST COS CSNG CSRLIN CVD CVDMBF CVI CVL CVS CVSMBF DATA DATE$ DECLARE DEF DEFDBL DEFINT DEFLNG DEFSNG DEFSTR DIM DO DOUBLE DRAW ELSE ELSEIF ' +
    'END ENVIRON EOF EQV ERASE ERDEV ERL ERR ERROR EXIT EXP FIELD FILEATTR FILES FIX FOR FRE FREEFILE FUNCTION GET GOSUB GOTO HEX$ IF IMP INKEY$ INP INPUT ' +
    'INPUT$ INSTR INT INTEGER IOCTL IS KEY KILL LBOUND LCASE$ LEFT$ LEN LET LINE LIST LOC LOCATE LOCK LOF LOG LONG LOOP LPOS LPRINT LSET LTRIM$ MID$ MKDIR ' +
    'MOD NAME NEXT NOT OCT$ OFF ON OPEN OPTION OR OUT OUTPUT PAINT PALETTE PCOPY PEEK PEN PLAY PMAP POINT POKE POS PRESET PRINT PSET PUT RANDOM RANDOMIZE ' +
    'READ REDIM REM RESET RESTORE RESUME RETURN RIGHT$ RMDIR RND RSET RTRIM$ RUN SCREEN SEEK SELECT SGN SHARED SHELL SIN SINGLE SLEEP SOUND SPACE$ SPC SQR ' +
    'STATIC STEP STICK STOP STR$ STRIG STRING STRING$ SUB SWAP SYSTEM TAB TAN THEN TIME$ TIMER TO TROFF TRON TYPE UBOUND UCASE$ UNLOCK UNTIL USING VAL ' +
    'VARPTR VARPTR$ VARSEG VIEW WAIT WEND WHILE WIDTH WINDOW WRITE XOR').split(' '));

  // Initial value for a slot type: 'i','l','s','d', '$' or '$n' (fixed length), 'R:NAME' (record), 'arr'
  function initialValue(t, types) {
    if (t === 'arr') return null;
    if (t[0] === '$') return t.length > 1 ? ' '.repeat(+t.slice(1)) : '';
    if (t[0] === 'R') return makeRecord(types, t.slice(2));
    return 0;
  }
  function makeRecord(types, name) {
    const td = types.get(name);
    if (!td) throw new BasicError(13);
    const o = {};
    for (const f of td.fields) o[f.name] = initialValue(f.st, types);
    return o;
  }
  function copyRecord(o) {
    const c = {};
    for (const k in o) { const v = o[k]; c[k] = (v && typeof v === 'object') ? copyRecord(v) : v; }
    return c;
  }
  function fixStr(v, n) {
    if (typeof v !== 'string') throw new BasicError(13);
    return v.length >= n ? v.slice(0, n) : v + ' '.repeat(n - v.length);
  }

  class Proc {
    constructor(name, isModule, types) {
      this.name = name; this.isModule = isModule; this.types = types;
      this.code = []; this.labels = new Map();
      this.slots = new Map(); this.slotTypes = [];
      this.params = []; this.isStatic = false; this.asTypes = new Map();
      this.fixed = new Map();            // name -> fixed string length
      this.shared = new Set();           // keys named in a SHARED statement
      this.staticSlots = new Set();      // slots named in a STATIC statement
      this.consts = new Map();
      this.localBytes = 0;
    }
    slot(key, type) {
      let s = this.slots.get(key);
      if (s === undefined) {
        s = this.slotTypes.length;
        this.slots.set(key, s);
        this.slotTypes.push(type);
        if (key[0] !== '#' || key === '#RET') this.localBytes += type === 'i' ? 2 : type === 'd' ? 8 : 4;
      }
      return s;
    }
    newScope() {
      const sc = new Array(this.slotTypes.length);
      for (let i = 0; i < sc.length; i++) sc[i] = { v: initialValue(this.slotTypes[i], this.types) };
      if (this.staticSlots.size) {
        if (!this.staticCells) this.staticCells = new Map();
        for (const s of this.staticSlots) {
          let c = this.staticCells.get(s);
          if (!c) { c = sc[s]; this.staticCells.set(s, c); }
          sc[s] = c;
        }
      }
      return sc;
    }
  }

  class Compiler {
    constructor(src, fileName) {
      this.fileName = fileName;
      this.src = src.replace(/\r/g, '').split('\n');
      this.types = new Map();
      this.module = new Proc('(module)', true, this.types);
      this.proc = this.module;
      this.procs = [this.module];
      this.subs = new Map();
      this.subNames = new Set();
      this.funcs = new Map();          // FUNCTION name -> { t }
      this.deffnNames = new Set();
      this.deffns = new Map();          // DEF FN name -> { params, f, t } (filled while compiling)
      this.globalShared = new Set();    // keys declared DIM SHARED / COMMON SHARED
      this.sharedAs = new Map(); this.sharedFixed = new Map();
      this.data = []; this.dataLabels = new Map();
      this.fnParams = null; this.noHoist = 0;
      this.curErl = 0; this.inType = null;
      this.defTypes = new Array(26).fill('s');
      this.optionBase = 0;
      this.blocks = [];
      this.fixups = [];
      this.trapFixups = [];
      this.uid = 0;
      this.lineIf = 0;
    }

    err(msg) { throw new CompileError(msg || 'Syntax error', this.lineNo); }

    // ---------- token helpers ----------
    peek(o) { return this.toks[this.p + (o || 0)]; }
    next() { return this.toks[this.p++]; }
    atEnd() { return this.p >= this.toks.length; }
    isOp(v, o) { const t = this.peek(o); return t && t.t === 'op' && t.v === v; }
    isWord(v, o) { const t = this.peek(o); return t && t.t === 'word' && t.v === v && !t.sfx; }
    acceptOp(v) { if (this.isOp(v)) { this.p++; return true; } return false; }
    acceptWord(v) { if (this.isWord(v)) { this.p++; return true; } return false; }
    expectOp(v) { if (!this.acceptOp(v)) this.err('Expected: ' + v); }
    expectWord(v) { if (!this.acceptWord(v)) this.err('Expected: ' + v); }
    atStmtEnd() { return this.atEnd() || this.isOp(':') || (this.lineIf > 0 && this.isWord('ELSE')); }

    // ---------- emission ----------
    emit(exec, cost, extra) {
      const ins = { exec, cost: cost == null ? COST.stmt : cost, line: this.lineNo, erl: this.curErl };
      if (extra) Object.assign(ins, extra);
      this.proc.code.push(ins);
      return ins;
    }
    here() { return this.proc.code.length; }
    emitJump(target) { return this.emit(function (vm) { vm.pc = this.target; }, COST.jmp, { target }); }
    emitJumpIfFalse(cond, target) {
      const f = cond.f;
      return this.emit(function (vm) { if (!f(vm)) vm.pc = this.target; }, COST.stmt + cond.c, { target });
    }
    labelRef(ins, name, field) { this.fixups.push({ ins, name, proc: this.proc, field: field || 'target', line: this.lineNo }); }
    hidden(type) { return this.proc.slot('#' + (this.uid++), type); }

    // ---------- names & types ----------
    defType(name) {
      const c = name.charCodeAt(0) - 65;
      return this.defTypes[c >= 0 && c < 26 ? c : 18];
    }
    varType(tok) {
      if (tok.sfx) return SFX_TYPE[tok.sfx];
      const as = this.proc.asTypes.get(tok.v) || (!this.proc.isModule && this.sharedAs.get(tok.v));
      if (as) return as;
      return this.defType(tok.v);
    }
    keyOf(name, t, isArray) { return name + (t[0] === 'R' ? '@' + t.slice(2) : TYPE_SFX[t]) + (isArray ? '()' : ''); }
    varKey(tok, isArray) {
      const t = this.varType(tok);
      return { key: this.keyOf(tok.v, t, isArray), t };
    }
    fixedLen(name) { return this.proc.fixed.get(name) || (!this.proc.isModule && this.sharedFixed.get(name)) || 0; }
    slotTypeFor(t, fixed) { return t === '$' && fixed ? '$' + fixed : t; }
    // accessor (vm => cell) for a variable or array slot, following SHARED declarations
    cellOf(key, slotType) {
      const pr = this.proc;
      if (!pr.isModule && (this.globalShared.has(key) || pr.shared.has(key))) {
        const ms = this.module.slot(key, slotType);
        return vm => vm.moduleScope[ms];
      }
      const s = pr.slot(key, slotType);
      return vm => vm.scope[s];
    }
    coercer(t, fixed) {
      if (t[0] === 'R') return v => { if (!v || typeof v !== 'object') throw new BasicError(13); return copyRecord(v); };
      if (t === '$' && fixed) return v => fixStr(v, fixed);
      return COERCE[t];
    }
    elemMaker(t, fixed) {
      if (t[0] === 'R') { const types = this.types, n = t.slice(2); return () => makeRecord(types, n); }
      if (t === '$' && fixed) return () => ' '.repeat(fixed);
      return null;
    }
    lookupConst(tok) {
      return this.proc.consts.get(tok.v) || this.module.consts.get(tok.v) || null;
    }
    declareAs(pr, name, ty, shared) {
      pr.asTypes.set(name, ty.t);
      if (ty.len) pr.fixed.set(name, ty.len);
      if (shared) { this.sharedAs.set(name, ty.t); if (ty.len) this.sharedFixed.set(name, ty.len); }
    }

    // ================================================================
    compile() {
      // pre-scan SUB/FUNCTION names so implicit CALLs can be recognised
      const defs = new Array(26).fill('s');
      for (let L = 0; L < this.src.length; L++) {
        const line = this.src[L];
        const m = /^\s*(?:\d+\s+)?(?:DECLARE\s+)?SUB\s+([A-Za-z][A-Za-z0-9.]*)/i.exec(line);
        if (m) this.subNames.add(m[1].toUpperCase());
        const d = /^\s*(?:\d+\s+)?DEF(INT|LNG|SNG|DBL|STR)\s+([A-Za-z\s,-]+)/i.exec(line);
        if (d) {
          const ty = { INT: 'i', LNG: 'l', SNG: 's', DBL: 'd', STR: '$' }[d[1].toUpperCase()];
          for (const part of d[2].split(',')) {
            const r = /^\s*([A-Za-z])\s*(?:-\s*([A-Za-z]))?/.exec(part);
            if (!r) continue;
            const a = r[1].toUpperCase().charCodeAt(0) - 65, b = (r[2] || r[1]).toUpperCase().charCodeAt(0) - 65;
            for (let i = a; i <= b; i++) defs[i] = ty;
          }
        }
        const f = /^\s*(?:\d+\s+)?(DECLARE\s+)?FUNCTION\s+([A-Za-z][A-Za-z0-9.]*)([$%&!#]?)/i.exec(line);
        if (f) {
          const name = f[2].toUpperCase();
          const known = this.funcs.get(name);
          const ty = f[3] ? SFX_TYPE[f[3]] : (known && known.explicit ? known.t : defs[name.charCodeAt(0) - 65]);
          if (!known || !f[1] || f[3]) this.funcs.set(name, { t: ty, explicit: !!f[3] || (known && known.explicit) });
        }
        const fn = /\bDEF\s+(FN[A-Za-z0-9.]*)/i.exec(line);
        if (fn) this.deffnNames.add(fn[1].toUpperCase());
      }
      for (let L = 0; L < this.src.length; L++) {
        this.lineNo = L + 1;
        let toks;
        try { toks = lexLine(this.src[L], this.lineNo); } catch (e) { throw e; }
        this.toks = toks; this.p = 0;
        if (!toks.length) continue;
        if (this.inType) { this.typeLine(); continue; }
        // line number or label
        if (toks[0].t === 'num' && toks[0].isLineNum) { this.curErl = toks[0].v; this.defineLabel(String(toks[0].v)); this.p = 1; }
        else if (toks[0].t === 'word' && !toks[0].sfx && toks.length > 1 && toks[1].t === 'op' && toks[1].v === ':' &&
          !RESERVED.has(toks[0].v)) { this.defineLabel(toks[0].v); this.p = 2; }
        this.statements();
      }
      this.lineNo = this.src.length;
      if (this.blocks.length) {
        const b = this.blocks[this.blocks.length - 1];
        this.lineNo = b.line;
        this.err({ IF: 'Block IF without END IF', FOR: 'FOR without NEXT', DO: 'DO without LOOP', WHILE: 'WHILE without WEND', SELECT: 'SELECT without END SELECT' }[b.kind]);
      }
      if (this.inType) { this.lineNo = this.inType.line; this.err('TYPE without END TYPE'); }
      if (this.proc !== this.module) this.err(this.proc.isFunc ? 'FUNCTION without END FUNCTION' : 'SUB without END SUB');
      this.emitEndOfModule();
      return this.link();
    }
    emitEndOfModule() {
      const save = this.proc; this.proc = this.module;
      this.emit(vm => vm.doEnd(), 1);
      this.proc = save;
    }
    defineLabel(name) {
      if (this.proc.labels.has(name)) this.err('Duplicate label');
      this.proc.labels.set(name, this.here());
      if (!this.dataLabels.has(name)) this.dataLabels.set(name, this.data.length);
    }
    link() {
      const code = [];
      for (const pr of this.procs) {
        pr.base = code.length;
        for (const ins of pr.code) { if ('target' in ins && typeof ins.target === 'number') ins.target += pr.base; code.push(ins); }
      }
      for (const fx of this.fixups) {
        const pos = fx.proc.labels.get(fx.name);
        if (pos === undefined) throw new CompileError('Label not defined', fx.line);
        if (fx.field === 'targets') fx.ins.targets[fx.idx] = pos + fx.proc.base;
        else fx.ins[fx.field] = pos + fx.proc.base;
      }
      for (const pr of this.procs) pr.entry = pr.base;
      for (const fx of this.dataFixups || []) {
        if (!this.dataLabels.has(fx.lab)) throw new CompileError('Label not defined', fx.line);
        fx.ins.dataPos = this.dataLabels.get(fx.lab);
      }
      return { code, module: this.module, subs: this.subs, procs: this.procs, fileName: this.fileName, src: this.src, data: this.data, types: this.types };
    }

    // ---------- statement sequencing ----------
    statements() {
      while (!this.atEnd()) {
        if (this.acceptOp(':')) continue;
        const cont = this.statement();
        if (cont === 'line-done') return;
        if (cont === 'continue') continue;
        if (this.atEnd()) return;
        if (this.lineIf > 0 && this.isWord('ELSE')) return;
        if (!this.acceptOp(':')) this.err('Expected: end-of-statement');
      }
    }

    // ================================================================
    statement() {
      const t = this.peek();
      if (t.t === 'num' && t.isLineNum && this.lineIf > 0) {      // IF ... THEN 100
        this.p++;
        const ins = this.emitJump(0); this.labelRef(ins, String(t.v));
        return;
      }
      if (t.t !== 'word') this.err();
      const w = t.v;
      if (t.sfx && !(w === 'MID' || w === 'DATE' || w === 'TIME')) return this.assignment();
      if (t.sfx === '$' && (w === 'DATE' || w === 'TIME')) {
        if (this.isOp('=', 1)) return this.stmtSetClock(w);
        return this.assignment();
      }
      if (t.sfx === '$' && w === 'MID') return this.stmtMidAssign();
      const h = this['s_' + w];
      if (h && !t.sfx) { this.p++; return h.call(this); }
      if (this.subNames.has(w) && !this.isOp('=', 1)) { this.p++; return this.callSub(w, false); }
      if (this.funcs.has(w) && !(this.proc.isFunc && this.proc.funcName === w)) this.err('Expected: statement');
      return this.assignment();
    }

    // ---------- assignment ----------
    s_LET() { return this.assignment(); }
    assignment() {
      const lv = this.lvalue();
      this.expectOp('=');
      const e = this.expr();
      this.checkAssign(lv.t, e.t);
      const set = lv.set, f = e.f;
      this.emit(vm => set(vm, f(vm)), COST.stmt + e.c + lv.c + (isFloat(lv.t) && !isFloat(e.t) && e.k === undefined ? 1 : 0));
    }
    checkAssign(lt, et) {
      if (lt[0] === 'R' || et[0] === 'R') { if (lt !== et) this.err('Type mismatch'); return; }
      if ((lt === '$') !== (et === '$')) this.err('Type mismatch');
    }

    lvalue() {
      const tok = this.next();
      if (!tok || tok.t !== 'word') this.err('Expected: variable');
      if (RESERVED.has(tok.v) && !tok.sfx) this.err('Expected: variable');
      return this.reference(tok, true);
    }
    // a variable, array element, record field or FUNCTION return value
    reference(tok, isTarget) {
      const dot = tok.v.indexOf('.');
      if (dot > 0 && !this.isOp('(')) {
        const base = tok.v.slice(0, dot);
        const bt = this.varType({ v: base, sfx: '' });
        if (bt[0] === 'R') return this.fieldPath(this.scalarRef({ v: base, sfx: '' }, bt), bt, tok.v.slice(dot + 1).split('.'));
      }
      if (this.isOp('(')) {
        let lv = this.arrayElement(tok);
        if (this.isOp('.')) {
          this.p++;
          const w = this.next();
          if (!w || w.t !== 'word') this.err('Expected: element name');
          if (lv.t[0] !== 'R') this.err('Expected: record variable');
          lv = this.fieldPath(lv, lv.t, w.v.split('.'));
        }
        return lv;
      }
      if (this.proc.isFunc && tok.v === this.proc.funcName) {
        if (!isTarget) this.err('Expected: expression');
        const s = this.proc.retSlot, co = COERCE[this.proc.retType];
        return { t: this.proc.retType, c: 0, cell: vm => vm.scope[s], get: vm => vm.scope[s].v, set: (vm, v) => { vm.scope[s].v = co(v); }, ref: vm => vm.scope[s] };
      }
      if (this.lookupConst(tok) && isTarget) this.err('Duplicate definition');
      return this.scalarRef(tok);
    }
    scalarRef(tok, knownType) {
      if (this.fnParams && this.fnParams.has(tok.v)) {
        const p = this.fnParams.get(tok.v), ms = p.slot, co = COERCE[p.t];
        return { t: p.t, c: 0, cell: vm => vm.moduleScope[ms], get: vm => vm.moduleScope[ms].v, set: (vm, v) => { vm.moduleScope[ms].v = co(v); }, ref: vm => vm.moduleScope[ms] };
      }
      const t = knownType || this.varType(tok);
      const fixed = t === '$' ? this.fixedLen(tok.v) : 0;
      const cell = this.cellOf(this.keyOf(tok.v, t, false), this.slotTypeFor(t, fixed));
      const co = this.coercer(t, fixed);
      return { t, c: 0, cell, get: vm => cell(vm).v, set: (vm, v) => { cell(vm).v = co(v); }, ref: cell };
    }
    fieldPath(baseLv, t, names) {
      let td = this.types.get(t.slice(2)), f = null;
      const chain = [];
      for (const raw of names) {
        if (!td) this.err('Expected: record variable');
        const nm = raw.replace(/[$%&!#]$/, '');
        f = td.fields.find(x => x.name === nm);
        if (!f) this.err('Element not defined');
        chain.push(f.name);
        td = f.t[0] === 'R' ? this.types.get(f.t.slice(2)) : null;
      }
      const last = chain.pop(), bget = baseLv.get;
      const obj = chain.length === 0 ? bget : vm => { let o = bget(vm); for (const k of chain) o = o[k]; return o; };
      const co = this.coercer(f.t, f.len);
      return {
        t: f.t, c: baseLv.c + 0.3, isElem: true, fixed: f.len,
        get: vm => obj(vm)[last],
        set: (vm, v) => { obj(vm)[last] = co(v); },
        ref: vm => { const o = obj(vm); return { get v() { return o[last]; }, set v(x) { o[last] = x; } }; }
      };
    }

    // ---------- arrays ----------
    arraySlot(tok) {
      const { key, t } = this.varKey(tok, true);
      const fixed = t === '$' ? this.fixedLen(tok.v) : 0;
      return { cell: this.cellOf(key, 'arr'), t, fixed, maker: this.elemMaker(t, fixed), key };
    }
    arrayElement(tok) {
      const { cell, t, fixed, maker } = this.arraySlot(tok);
      this.expectOp('(');
      const idx = [];
      do { const e = this.expr(); if (e.t === '$' || e.t[0] === 'R') this.err('Type mismatch'); idx.push(e); } while (this.acceptOp(','));
      this.expectOp(')');
      const n = idx.length, base = this.optionBase, co = this.coercer(t, fixed);
      const getArr = vm => { const c = cell(vm); return c.v || vm.autoDim(c, n, t, base, maker); };
      let index;
      if (n === 1) { const f0 = idx[0].f; index = (a, vm) => a.index1(f0(vm)); }
      else { const fs = idx.map(e => e.f); index = (a, vm) => a.indexN(fs.map(f => f(vm))); }
      const c = 0.5 + idx.reduce((a, e) => a + e.c, 0);
      return {
        t, c, isElem: true, fixed,
        get: vm => { const a = getArr(vm); return a.data[index(a, vm)]; },
        set: (vm, v) => { const a = getArr(vm); a.data[index(a, vm)] = co(v); if (a.images) a.images = null; },
        ref: vm => { const a = getArr(vm); const i = index(a, vm); return { get v() { return a.data[i]; }, set v(x) { a.data[i] = x; if (a.images) a.images = null; } }; },
        at: vm => { const a = getArr(vm); return { a, i: index(a, vm) }; }
      };
    }

    // ================================================================
    // Expressions. Each node: { f(vm), t: type, c: cost, k?: constant }
    // ================================================================
    expr() { return this.parseImp(); }
    konst(v, t) { return { f: () => v, t, c: 0, k: v }; }
    fold(node) {
      if (node.k !== undefined) return node;
      return node;
    }
    binLogic(a, b, op) {
      if (a.t === '$' || b.t === '$') this.err('Type mismatch');
      const t = (a.t === 'i' && b.t === 'i') ? 'i' : 'l';
      const fa = a.f, fb = b.f;
      const conv = v => toLong(v);
      let f;
      switch (op) {
        case 'AND': f = vm => conv(fa(vm)) & conv(fb(vm)); break;
        case 'OR': f = vm => conv(fa(vm)) | conv(fb(vm)); break;
        case 'XOR': f = vm => conv(fa(vm)) ^ conv(fb(vm)); break;
        case 'EQV': f = vm => ~(conv(fa(vm)) ^ conv(fb(vm))); break;
        case 'IMP': f = vm => (~conv(fa(vm))) | conv(fb(vm)); break;
      }
      const c = a.c + b.c + COST.iop + (isFloat(a.t) ? COST.fop : 0) + (isFloat(b.t) ? COST.fop : 0);
      if (a.k !== undefined && b.k !== undefined) return this.konst(f(null), t);
      return { f, t, c };
    }
    parseImp() { let a = this.parseEqv(); while (this.acceptWord('IMP')) a = this.binLogic(a, this.parseEqv(), 'IMP'); return a; }
    parseEqv() { let a = this.parseXor(); while (this.acceptWord('EQV')) a = this.binLogic(a, this.parseXor(), 'EQV'); return a; }
    parseXor() { let a = this.parseOr(); while (this.acceptWord('XOR')) a = this.binLogic(a, this.parseOr(), 'XOR'); return a; }
    parseOr() { let a = this.parseAnd(); while (this.acceptWord('OR')) a = this.binLogic(a, this.parseAnd(), 'OR'); return a; }
    parseAnd() { let a = this.parseNot(); while (this.acceptWord('AND')) a = this.binLogic(a, this.parseNot(), 'AND'); return a; }
    parseNot() {
      if (this.acceptWord('NOT')) {
        const a = this.parseNot();
        if (a.t === '$') this.err('Type mismatch');
        const fa = a.f;
        const t = a.t === 'i' ? 'i' : 'l';
        const f = vm => ~toLong(fa(vm));
        if (a.k !== undefined) return this.konst(f(null), t);
        return { f, t, c: a.c + COST.iop + (isFloat(a.t) ? COST.fop : 0) };
      }
      return this.parseRel();
    }
    parseRel() {
      let a = this.parseAdd();
      for (;;) {
        const t = this.peek();
        if (!t || t.t !== 'op' || ['=', '<>', '<', '>', '<=', '>='].indexOf(t.v) < 0) return a;
        this.p++;
        const b = this.parseAdd();
        if ((a.t === '$') !== (b.t === '$')) this.err('Type mismatch');
        const fa = a.f, fb = b.f;
        let f;
        switch (t.v) {
          case '=': f = vm => fa(vm) === fb(vm) ? -1 : 0; break;
          case '<>': f = vm => fa(vm) !== fb(vm) ? -1 : 0; break;
          case '<': f = vm => fa(vm) < fb(vm) ? -1 : 0; break;
          case '>': f = vm => fa(vm) > fb(vm) ? -1 : 0; break;
          case '<=': f = vm => fa(vm) <= fb(vm) ? -1 : 0; break;
          case '>=': f = vm => fa(vm) >= fb(vm) ? -1 : 0; break;
        }
        const c = a.c + b.c + (a.t === '$' ? COST.sop : (isFloat(a.t) || isFloat(b.t)) ? COST.fop : COST.iop);
        a = (a.k !== undefined && b.k !== undefined) ? this.konst(f(null), 'i') : { f, t: 'i', c };
      }
    }
    arith(a, b, op) {
      if (op === '+' && a.t === '$' && b.t === '$') {
        const fa = a.f, fb = b.f;
        const f = vm => { const s = fa(vm) + fb(vm); if (s.length > 32767) throw new BasicError(14); return s; };
        if (a.k !== undefined && b.k !== undefined) return this.konst(a.k + b.k, '$');
        return { f, t: '$', c: a.c + b.c + COST.sop };
      }
      if (a.t === '$' || b.t === '$') this.err('Type mismatch');
      const fa = a.f, fb = b.f;
      let t = numType(a.t, b.t), f;
      let cost = isFloat(t) ? COST.fop : COST.iop;
      const chk = t === 'i' ? v => { if (v < -32768 || v > 32767) throw new BasicError(6); return v; }
        : t === 'l' ? v => { if (v < -2147483648 || v > 2147483647) throw new BasicError(6); return v; } : null;
      switch (op) {
        case '+': f = chk ? vm => chk(fa(vm) + fb(vm)) : vm => fa(vm) + fb(vm); break;
        case '-': f = chk ? vm => chk(fa(vm) - fb(vm)) : vm => fa(vm) - fb(vm); break;
        case '*': f = chk ? vm => chk(fa(vm) * fb(vm)) : vm => fa(vm) * fb(vm); break;
        case '/':
          t = (a.t === 'd' || b.t === 'd') ? 'd' : 's'; cost = COST.fop * 1.5;
          f = vm => { const d = fb(vm); if (d === 0) throw new BasicError(11); return fa(vm) / d; };
          break;
        case '\\':
          t = (a.t === 'i' && b.t === 'i') ? 'i' : 'l';
          cost = COST.iop + (isFloat(a.t) ? COST.fop : 0) + (isFloat(b.t) ? COST.fop : 0);
          f = vm => { const x = toLong(fa(vm)), d = toLong(fb(vm)); if (d === 0) throw new BasicError(11); return Math.trunc(x / d); };
          break;
        case 'MOD':
          t = (a.t === 'i' && b.t === 'i') ? 'i' : 'l';
          cost = COST.iop + (isFloat(a.t) ? COST.fop : 0) + (isFloat(b.t) ? COST.fop : 0);
          f = vm => { const x = toLong(fa(vm)), d = toLong(fb(vm)); if (d === 0) throw new BasicError(11); return x % d; };
          break;
        case '^':
          t = (a.t === 'd' || b.t === 'd') ? 'd' : 's'; cost = COST.fop * 3;
          f = vm => { const x = fa(vm), y = fb(vm); if (x < 0 && y !== Math.floor(y)) throw new BasicError(5); if (x === 0 && y < 0) throw new BasicError(11); return Math.pow(x, y); };
          break;
      }
      if (a.k !== undefined && b.k !== undefined) {
        try { return this.konst(f(null), t); } catch (e) { /* fall through to runtime error */ }
      }
      return { f, t, c: a.c + b.c + cost };
    }
    parseAdd() {
      let a = this.parseMod();
      for (;;) {
        if (this.acceptOp('+')) a = this.arith(a, this.parseMod(), '+');
        else if (this.acceptOp('-')) a = this.arith(a, this.parseMod(), '-');
        else return a;
      }
    }
    parseMod() { let a = this.parseIDiv(); while (this.acceptWord('MOD')) a = this.arith(a, this.parseIDiv(), 'MOD'); return a; }
    parseIDiv() { let a = this.parseMul(); while (this.acceptOp('\\')) a = this.arith(a, this.parseMul(), '\\'); return a; }
    parseMul() {
      let a = this.parseNeg();
      for (;;) {
        if (this.acceptOp('*')) a = this.arith(a, this.parseNeg(), '*');
        else if (this.acceptOp('/')) a = this.arith(a, this.parseNeg(), '/');
        else return a;
      }
    }
    negate(a) {
      if (a.t === '$') this.err('Type mismatch');
      if (a.k !== undefined) return this.konst(-a.k, a.t === 'i' && a.k === -32768 ? 'l' : a.t);
      const fa = a.f;
      return { f: a.t === 'i' ? vm => { const v = -fa(vm); if (v > 32767) throw new BasicError(6); return v; } : vm => -fa(vm), t: a.t, c: a.c + (isFloat(a.t) ? COST.fop / 2 : COST.iop) };
    }
    parseNeg() {
      if (this.acceptOp('-')) return this.negate(this.parseNeg());
      if (this.acceptOp('+')) return this.parseNeg();
      return this.parsePow();
    }
    parsePow() {
      let a = this.parseAtom();
      while (this.acceptOp('^')) {
        let b;
        if (this.acceptOp('-')) b = this.negate(this.parseAtom());
        else { this.acceptOp('+'); b = this.parseAtom(); }
        a = this.arith(a, b, '^');
      }
      return a;
    }
    parseAtom() {
      const t = this.next();
      if (!t) this.err('Expected: expression');
      if (t.t === 'num') return this.konst(t.v, t.nt);
      if (t.t === 'str') return this.konst(t.v, '$');
      if (t.t === 'op' && t.v === '(') {
        const e = this.expr(); this.expectOp(')');
        return { f: e.f, t: e.t, c: e.c, k: e.k };      // parenthesised => not a reference
      }
      if (t.t === 'word') {
        const fn = BUILTINS[t.v + t.sfx];
        if (fn) return fn.call(this, t);
        if (RESERVED.has(t.v) && !t.sfx) this.err('Expected: expression');
        if (this.subNames.has(t.v)) this.err('Expected: expression');
        if (this.funcs.has(t.v)) return this.funcCall(t);
        if (this.deffnNames.has(t.v)) return this.fnCall(t);
        const k = this.lookupConst(t);
        if (k && !this.isOp('(')) return this.konst(k.v, k.t);
        const lv = this.reference(t, false);
        return { f: lv.get, t: lv.t, c: lv.c, lv };
      }
      this.err('Expected: expression');
    }
    numExpr() { const e = this.expr(); if (e.t === '$' || e.t[0] === 'R') this.err('Type mismatch'); return e; }
    strExpr() { const e = this.expr(); if (e.t !== '$') this.err('Type mismatch'); return e; }
    args() {
      this.expectOp('(');
      const a = [];
      if (!this.isOp(')')) do { a.push(this.expr()); } while (this.acceptOp(','));
      this.expectOp(')');
      return a;
    }

    // ================================================================
    // Control flow
    // ================================================================
    s_GOTO() {
      const lab = this.labelName();
      const ins = this.emitJump(0); this.labelRef(ins, lab);
    }
    s_GOSUB() {
      const lab = this.labelName();
      const ins = this.emit(function (vm) { vm.gosub(this.target); }, 1.5, { target: 0 });
      this.labelRef(ins, lab);
    }
    s_RETURN() {
      if (!this.atStmtEnd()) {
        const lab = this.labelName();
        const ins = this.emit(function (vm) { vm.doReturn(); vm.pc = this.target; }, 1.5, { target: 0 });
        this.labelRef(ins, lab);
      } else this.emit(vm => vm.doReturn(), 1.5);
    }
    labelName() {
      const t = this.next();
      if (!t) this.err('Expected: label or line number');
      if (t.t === 'num') return String(t.v);
      if (t.t === 'word') return t.v;
      this.err('Expected: label or line number');
    }
    s_ON() {
      if (this.acceptWord('KEY')) {
        this.expectOp('('); const n = this.numExpr(); this.expectOp(')');
        this.expectWord('GOSUB');
        const lab = this.labelName();
        const fn = n.f;
        const ins = this.emit(function (vm) { vm.setKeyHandler(fn(vm), this.handler); }, 1, { handler: null });
        if (lab !== '0') this.trapRef(ins, lab);
        return;
      }
      if (this.acceptWord('TIMER')) {
        this.expectOp('('); const n = this.numExpr(); this.expectOp(')');
        this.expectWord('GOSUB');
        const lab = this.labelName();
        const fn = n.f;
        const ins = this.emit(function (vm) { vm.setTimerHandler(fn(vm), this.handler); }, 1, { handler: null });
        if (lab !== '0') this.trapRef(ins, lab);
        return;
      }
      if (this.acceptWord('ERROR')) {
        this.expectWord('GOTO');
        const lab = this.labelName();
        if (lab === '0') { this.emit(vm => vm.setErrorHandler(null), 1); return; }
        const ins = this.emit(function (vm) { vm.setErrorHandler(this.handler); }, 1, { handler: null });
        this.trapRef(ins, lab);
        return;
      }
      const e = this.numExpr();
      const isSub = this.acceptWord('GOSUB');
      if (!isSub) this.expectWord('GOTO');
      const labs = [];
      do { labs.push(this.labelName()); } while (this.acceptOp(','));
      const fe = e.f;
      const ins = this.emit(function (vm) {
        const i = toInt(fe(vm));
        if (i < 0 || i > 255) throw new BasicError(5);
        if (i >= 1 && i <= this.targets.length) { if (isSub) vm.gosub(this.targets[i - 1]); else vm.pc = this.targets[i - 1]; }
      }, 1.5 + e.c, { targets: labs.map(() => 0) });
      labs.forEach((l, idx) => this.fixups.push({ ins, name: l, proc: this.proc, field: 'targets', idx, line: this.lineNo }));
    }
    trapRef(ins, lab) { this.fixups.push({ ins, name: lab, proc: this.module, field: 'handler', line: this.lineNo }); }

    s_IF() {
      const cond = this.numExpr();
      if (this.acceptWord('GOTO')) {           // IF c GOTO label  (single line)
        const lab = this.labelName();
        const fc = cond.f;
        const ins = this.emit(function (vm) { if (fc(vm)) vm.pc = this.target; }, COST.stmt + cond.c, { target: 0 });
        this.labelRef(ins, lab);
        if (this.isWord('ELSE')) { this.p++; this.lineIf++; this.statements(); this.lineIf--; }
        return 'line-done';
      }
      this.expectWord('THEN');
      if (this.atEnd()) {                       // block IF
        const jz = this.emitJumpIfFalse(cond, 0);
        this.blocks.push({ kind: 'IF', jz, ends: [], line: this.lineNo });
        return;
      }
      // single-line IF
      const jz = this.emitJumpIfFalse(cond, 0);
      this.lineIf++;
      this.statements();
      if (this.acceptWord('ELSE')) {
        const j = this.emitJump(0);
        jz.target = this.here();
        this.statements();
        j.target = this.here();
      } else jz.target = this.here();
      this.lineIf--;
      return 'line-done';
    }
    topBlock(kind) {
      const b = this.blocks[this.blocks.length - 1];
      if (!b || b.kind !== kind) return null;
      return b;
    }
    s_ELSEIF() {
      const b = this.topBlock('IF');
      if (!b || b.hadElse) this.err('ELSEIF without IF');
      b.ends.push(this.emitJump(0));
      b.jz.target = this.here();
      const cond = this.numExpr();
      this.expectWord('THEN');
      b.jz = this.emitJumpIfFalse(cond, 0);
    }
    s_ELSE() {
      const b = this.topBlock('IF');
      if (!b || b.hadElse) this.err('ELSE without IF');
      b.ends.push(this.emitJump(0));
      b.jz.target = this.here();
      b.jz = null; b.hadElse = true;
      if (!this.atEnd() && !this.isOp(':')) return 'continue';
    }
    s_END() {
      if (this.acceptWord('IF')) {
        const b = this.topBlock('IF');
        if (!b) this.err('END IF without block IF');
        this.blocks.pop();
        if (b.jz) b.jz.target = this.here();
        b.ends.forEach(j => { j.target = this.here(); });
        return;
      }
      if (this.acceptWord('SELECT')) return this.endSelect();
      if (this.acceptWord('SUB')) return this.endProc(false);
      if (this.acceptWord('FUNCTION')) return this.endProc(true);
      if (this.isWord('TYPE')) this.err('END TYPE without TYPE');
      if (this.isWord('DEF')) this.err('Multi-line DEF FN is not supported by this engine; use a FUNCTION');
      this.emit(vm => vm.doEnd(), 1);
    }
    s_STOP() { this.emit(vm => vm.doEnd(), 1); }
    s_RESUME() {
      if (this.atStmtEnd()) { this.emit(vm => vm.resume('same'), 1); return; }
      if (this.acceptWord('NEXT')) { this.emit(vm => vm.resume('next'), 1); return; }
      const lab = this.labelName();
      if (lab === '0') { this.emit(vm => vm.resume('same'), 1); return; }
      const ins = this.emit(function (vm) { vm.resume('label', this.target); }, 1, { target: 0 });
      this.fixups.push({ ins, name: lab, proc: this.module, field: 'target', line: this.lineNo });
    }
    s_ERROR() {
      const e = this.numExpr(), f = e.f;
      this.emit(vm => { const n = toInt(f(vm)); if (n < 1 || n > 255) throw new BasicError(5); throw new BasicError(n); }, 1);
    }
    s_SYSTEM() { this.emit(vm => vm.doSystem(), 1); }

    s_FOR() {
      const tok = this.peek();
      const lv = this.lvalue();
      if (lv.isElem) this.err('Expected: simple variable');
      this.expectOp('=');
      const a = this.numExpr();
      this.expectWord('TO');
      const b = this.numExpr();
      let s = this.konst(1, 'i');
      if (this.acceptWord('STEP')) s = this.numExpr();
      const endSlot = this.hidden('d'), stepSlot = this.hidden('d');
      if (lv.t === '$' || lv.t[0] === 'R') this.err('Type mismatch');
      const fa = a.f, fb = b.f, fs = s.f, set = lv.set, cell = lv.cell;
      const fl = isFloat(lv.t);
      const init = this.emit(function (vm) {
        const sc = vm.scope;
        const end = fb(vm), step = fs(vm);
        set(vm, fa(vm));
        sc[endSlot].v = end; sc[stepSlot].v = step;
        const v = cell(vm).v;
        if (step >= 0 ? v > end : v < end) vm.pc = this.target;
      }, COST.stmt * 2 + a.c + b.c + s.c + (fl ? COST.fop * 2 : COST.iop * 2), { target: 0 });
      this.blocks.push({ kind: 'FOR', key: this.varKey(tok, false).key, init, body: this.here(), cell, set, endSlot, stepSlot, fl, exits: [], line: this.lineNo });
    }
    s_NEXT() {
      const closeOne = (tok) => {
        const b = this.topBlock('FOR');
        if (!b) this.err('NEXT without FOR');
        if (tok && this.varKey(tok, false).key !== b.key) this.err('NEXT without FOR');
        this.blocks.pop();
        const { cell, set, endSlot, stepSlot } = b;
        const ins = this.emit(function (vm) {
          const sc = vm.scope, step = sc[stepSlot].v;
          set(vm, cell(vm).v + step);
          const v = cell(vm).v;
          if (step >= 0 ? v <= sc[endSlot].v : v >= sc[endSlot].v) vm.pc = this.target;
        }, COST.stmt + (b.fl ? COST.fop * 2 : COST.iop * 2), { target: b.body });
        b.init.target = this.here();
        b.exits.forEach(j => { j.target = this.here(); });
        return ins;
      };
      if (this.atStmtEnd()) { closeOne(null); return; }
      do {
        const tok = this.next();
        if (!tok || tok.t !== 'word') this.err('Expected: variable');
        closeOne(tok);
      } while (this.acceptOp(','));
    }
    s_DO() {
      const top = this.here();
      const b = { kind: 'DO', top, exits: [], line: this.lineNo };
      if (this.acceptWord('WHILE')) { const c = this.numExpr(); b.exits.push(this.emitJumpIfFalse(c, 0)); }
      else if (this.acceptWord('UNTIL')) {
        const c = this.numExpr(), fc = c.f;
        b.exits.push(this.emit(function (vm) { if (fc(vm)) vm.pc = this.target; }, COST.stmt + c.c, { target: 0 }));
      }
      this.blocks.push(b);
    }
    s_LOOP() {
      const b = this.topBlock('DO');
      if (!b) this.err('LOOP without DO');
      this.blocks.pop();
      if (this.acceptWord('WHILE')) {
        const c = this.numExpr(), fc = c.f;
        this.emit(function (vm) { if (fc(vm)) vm.pc = this.target; }, COST.stmt + c.c, { target: b.top });
      } else if (this.acceptWord('UNTIL')) {
        const c = this.numExpr();
        this.emitJumpIfFalse(c, b.top);
      } else this.emitJump(b.top);
      b.exits.forEach(j => { j.target = this.here(); });
    }
    s_WHILE() {
      const top = this.here();
      const c = this.numExpr();
      const jz = this.emitJumpIfFalse(c, 0);
      this.blocks.push({ kind: 'WHILE', top, exits: [jz], line: this.lineNo });
    }
    s_WEND() {
      const b = this.topBlock('WHILE');
      if (!b) this.err('WEND without WHILE');
      this.blocks.pop();
      this.emitJump(b.top);
      b.exits.forEach(j => { j.target = this.here(); });
    }
    s_EXIT() {
      const w = this.next();
      if (!w || w.t !== 'word') this.err();
      if (w.v === 'SUB' || w.v === 'FUNCTION') {
        if (this.proc.isModule || !!this.proc.isFunc !== (w.v === 'FUNCTION')) this.err('EXIT ' + w.v + ' not within ' + w.v);
        this.emit(vm => vm.subReturn(), 1);
        return;
      }
      const kind = w.v === 'FOR' ? 'FOR' : w.v === 'DO' ? 'DO' : null;
      if (!kind) this.err();
      for (let i = this.blocks.length - 1; i >= 0; i--) {
        if (this.blocks[i].kind === kind) { this.blocks[i].exits.push(this.emitJump(0)); return; }
      }
      this.err('EXIT ' + kind + ' not within ' + kind);
    }
    s_SELECT() {
      this.expectWord('CASE');
      const e = this.expr();
      const slot = this.hidden(e.t === '$' ? '$' : 'd');
      const f = e.f;
      this.emit(vm => { vm.scope[slot].v = f(vm); }, COST.stmt + e.c);
      this.blocks.push({ kind: 'SELECT', slot, isStr: e.t === '$', fail: null, ends: [], any: false, line: this.lineNo });
    }
    s_CASE() {
      const b = this.topBlock('SELECT');
      if (!b) this.err('CASE without SELECT');
      if (b.any) b.ends.push(this.emitJump(0));
      if (b.fail) b.fail.target = this.here();
      b.any = true;
      if (this.acceptWord('ELSE')) { b.fail = null; b.hadElse = true; return; }
      const tests = [];
      const slot = b.slot;
      const cmpOps = { '=': (x, y) => x === y, '<>': (x, y) => x !== y, '<': (x, y) => x < y, '>': (x, y) => x > y, '<=': (x, y) => x <= y, '>=': (x, y) => x >= y };
      let c = 0;
      do {
        if (this.acceptWord('IS')) {
          const op = this.next();
          if (!op || op.t !== 'op' || !cmpOps[op.v]) this.err('Expected: relational operator');
          const e = this.expr(); this.checkCase(b, e);
          const fe = e.f, cmp = cmpOps[op.v];
          tests.push(vm => cmp(vm.scope[slot].v, fe(vm))); c += e.c + 1;
        } else {
          const e1 = this.expr(); this.checkCase(b, e1);
          if (this.acceptWord('TO')) {
            const e2 = this.expr(); this.checkCase(b, e2);
            const f1 = e1.f, f2 = e2.f;
            tests.push(vm => { const v = vm.scope[slot].v; return v >= f1(vm) && v <= f2(vm); }); c += e1.c + e2.c + 2;
          } else {
            const f1 = e1.f;
            tests.push(vm => vm.scope[slot].v === f1(vm)); c += e1.c + 1;
          }
        }
      } while (this.acceptOp(','));
      const ins = this.emit(function (vm) {
        for (let i = 0; i < tests.length; i++) if (tests[i](vm)) return;
        vm.pc = this.target;
      }, COST.stmt + c * (b.isStr ? 1 : 2), { target: 0 });
      b.fail = ins;
    }
    checkCase(b, e) { if ((e.t === '$') !== b.isStr) this.err('Type mismatch'); }
    endSelect() {
      const b = this.topBlock('SELECT');
      if (!b) this.err('END SELECT without SELECT CASE');
      this.blocks.pop();
      if (b.fail) b.fail.target = this.here();
      b.ends.forEach(j => { j.target = this.here(); });
    }

    // ---------- SUB procedures ----------
    s_DECLARE() { this.p = this.toks.length; return 'line-done'; }
    s_SUB() { return this.procHeader(false); }
    s_FUNCTION() { return this.procHeader(true); }
    procHeader(isFunc) {
      const kind = isFunc ? 'FUNCTION' : 'SUB';
      if (this.proc !== this.module) this.err(kind + ' not allowed here');
      if (this.blocks.length) this.err('Block not closed before ' + kind);
      const nt = this.next();
      if (!nt || nt.t !== 'word') this.err('Expected: ' + kind + ' name');
      if (this.subs.has(nt.v)) this.err('Duplicate definition');
      const pr = new Proc(nt.v, false, this.types);
      this.procs.push(pr);
      this.subs.set(nt.v, pr);
      this.proc = pr;
      if (isFunc) {
        const info = this.funcs.get(nt.v);
        pr.isFunc = true; pr.funcName = nt.v;
        pr.retType = nt.sfx ? SFX_TYPE[nt.sfx] : (info ? info.t : this.defType(nt.v));
        pr.retSlot = pr.slot('#RET', pr.retType);
      }
      if (this.acceptOp('(')) {
        if (!this.isOp(')')) do {
          const pt = this.next();
          if (!pt || pt.t !== 'word') this.err('Expected: parameter');
          const isArr = this.acceptOp('(') ? (this.expectOp(')'), true) : false;
          if (this.acceptWord('AS')) { const ty = this.typeName(); if (!pt.sfx) this.declareAs(pr, pt.v, ty, false); }
          const { key, t } = this.varKey(pt, isArr);
          const fixed = t === '$' ? this.fixedLen(pt.v) : 0;
          pr.params.push({ slot: pr.slot(key, isArr ? 'arr' : this.slotTypeFor(t, fixed)), isArr, t, co: isArr ? null : this.coercer(t, fixed) });
        } while (this.acceptOp(','));
        this.expectOp(')');
      }
      if (this.acceptWord('STATIC')) pr.isStatic = true;
    }
    endProc(isFunc) {
      if (this.proc === this.module || !!this.proc.isFunc !== isFunc) this.err('END ' + (isFunc ? 'FUNCTION' : 'SUB') + ' without ' + (isFunc ? 'FUNCTION' : 'SUB'));
      if (this.blocks.length) { this.lineNo = this.blocks[this.blocks.length - 1].line; this.err('Block not closed in ' + (isFunc ? 'FUNCTION' : 'SUB')); }
      this.emit(vm => vm.subReturn(), 1);
      this.proc = this.module;
    }
    typeName() {
      const t = this.next();
      if (!t || t.t !== 'word') this.err('Expected: type');
      const m = { INTEGER: 'i', LONG: 'l', SINGLE: 's', DOUBLE: 'd', STRING: '$' }[t.v];
      if (m === '$' && this.acceptOp('*')) {
        const n = this.next();
        let len = null;
        if (n && n.t === 'num') len = n.v;
        else if (n && n.t === 'word') { const k = this.lookupConst(n); if (k) len = k.v; }
        if (!len || len < 1 || len > 32767) this.err('Expected: string length');
        return { t: '$', len };
      }
      if (m) return { t: m, len: 0 };
      if (t.v === 'ANY') return { t: 's', len: 0 };
      if (this.types.has(t.v)) return { t: 'R:' + t.v, len: 0 };
      this.err('Type not defined');
    }
    s_CALL() {
      const t = this.next();
      if (!t || t.t !== 'word') this.err('Expected: SUB name');
      return this.callSub(t.v, true);
    }
    // argument list for SUB / FUNCTION calls; variables and elements are passed by reference
    callArgs() {
      const argNodes = [];
      const parseArg = () => {
        const t = this.peek();
        if (t && t.t === 'word' && this.isOp('(', 1) && this.isOp(')', 2)) {      // whole array: name()
          this.p += 3;
          const { cell } = this.arraySlot(t);
          argNodes.push({ arr: true, ref: cell, c: 0 });
          return;
        }
        const e = this.expr();
        if (e.lv) argNodes.push({ ref: e.lv.ref, t: e.t, c: e.c });
        else { const f = e.f; argNodes.push({ val: f, t: e.t, c: e.c }); }
      };
      this.expectOp('(');
      if (!this.isOp(')')) do { parseArg(); } while (this.acceptOp(','));
      this.expectOp(')');
      return argNodes;
    }
    callSub(name, withCall) {
      let argNodes = [];
      if (withCall) { if (this.isOp('(')) argNodes = this.callArgs(); }
      else if (!this.atStmtEnd()) {
        // implicit call: arguments without parentheses
        const save = this.toks;
        const rest = this.toks.slice(this.p);
        let end = rest.findIndex(x => (x.t === 'op' && x.v === ':') || (this.lineIf > 0 && x.t === 'word' && x.v === 'ELSE'));
        if (end < 0) end = rest.length;
        this.toks = [{ t: 'op', v: '(' }].concat(rest.slice(0, end), [{ t: 'op', v: ')' }], rest.slice(end));
        this.p = 0;
        argNodes = this.callArgs();
        const used = this.p - 2;
        this.toks = save; this.p = save.length - rest.length + used;
      }
      if (name === 'ABSOLUTE' || name === 'INTERRUPT' || name === 'INTERRUPTX') {
        this.emit(() => { throw new BasicError(73, 'CALL ' + name + ' runs machine code, which this engine cannot do'); }, 1);
        return;
      }
      const cost = 3 + argNodes.reduce((a, n) => a + (n.c || 0) + 0.5, 0);
      this.emit(function (vm) {
        const pr = vm.prog.subs.get(name);
        if (!pr || pr.isFunc) throw new BasicError(35);
        vm.callSub(pr, vm.bindArgs(pr, argNodes));
      }, cost);
    }
    // A FUNCTION call is run as its own instruction before the statement that uses it,
    // so the function can wait for keys or time without blocking the page.
    funcCall(tok) {
      if (this.noHoist) this.err('A FUNCTION cannot be called here');
      const name = tok.v, t = this.funcs.get(name).t;
      const argNodes = this.isOp('(') ? this.callArgs() : [];
      const tmp = this.hidden(t[0] === 'R' ? t : t === '$' ? '$' : 'd');
      const cost = 3 + argNodes.reduce((a, n) => a + (n.c || 0) + 0.5, 0);
      this.emit(function (vm) {
        const pr = vm.prog.subs.get(name);
        if (!pr || !pr.isFunc) throw new BasicError(35);
        vm.callFunc(pr, vm.bindArgs(pr, argNodes), tmp);
      }, cost);
      return { f: vm => vm.scope[tmp].v, t, c: 0.2 };
    }
    fnCall(tok) {
      const name = tok.v;
      const t = tok.sfx ? SFX_TYPE[tok.sfx] : this.defType(name);
      const args = this.isOp('(') ? this.args() : [];
      const fs = args.map(a => a.f), deffns = this.deffns;
      return {
        f: vm => {
          const d = deffns.get(name);
          if (!d) throw new BasicError(18, 'Function not defined');
          if (d.params.length !== fs.length) throw new BasicError(5, 'Argument-count mismatch');
          const vals = fs.map(f => f(vm)), ms = vm.moduleScope, saved = d.params.map(p => ms[p.slot].v);
          d.params.forEach((p, i) => { ms[p.slot].v = COERCE[p.t](vals[i]); });
          try { return d.f(vm); } finally { d.params.forEach((p, i) => { ms[p.slot].v = saved[i]; }); }
        }, t, c: 3 + args.reduce((a, x) => a + x.c, 0)
      };
    }

    // ---------- declarations ----------
    s_DIM() { return this.dim(false); }
    s_REDIM() { return this.dim(true); }
    dim(redim) {
      const shared = this.acceptWord('SHARED');
      if (shared && !this.proc.isModule) this.err('DIM SHARED is only allowed at module level');
      do {
        const tok = this.next();
        if (!tok || tok.t !== 'word') this.err('Expected: variable');
        if (this.isOp('(')) {
          this.p++;
          const dims = [];
          do {
            let lo = this.konst(this.optionBase, 'i'), hi = this.numExpr();
            if (this.acceptWord('TO')) { lo = hi; hi = this.numExpr(); }
            dims.push([lo.f, hi.f]);
          } while (this.acceptOp(','));
          this.expectOp(')');
          if (this.acceptWord('AS')) { const ty = this.typeName(); if (!tok.sfx) this.declareAs(this.proc, tok.v, ty, shared); }
          const { key } = this.varKey(tok, true);
          if (shared) this.globalShared.add(key);
          const { cell, t: at, maker } = this.arraySlot(tok);
          this.emit(vm => {
            const c = cell(vm);
            if (c.v && !redim) return;              // static array already allocated
            c.v = new BArray(at, dims.map(([l, h]) => [toLong(l(vm)), toLong(h(vm))]), maker);
          }, 2);
        } else {
          if (this.acceptWord('AS')) { const ty = this.typeName(); if (!tok.sfx) this.declareAs(this.proc, tok.v, ty, shared); }
          const { key, t: vt } = this.varKey(tok, false);
          if (shared) this.globalShared.add(key);
          this.cellOf(key, this.slotTypeFor(vt, vt === '$' ? this.fixedLen(tok.v) : 0));
        }
      } while (this.acceptOp(','));
    }
    s_ERASE() {
      do {
        const tok = this.next();
        const { cell } = this.arraySlot(tok);
        this.emit(vm => { cell(vm).v = null; }, 1);
      } while (this.acceptOp(','));
    }
    s_SHARED() {
      if (this.proc.isModule) this.err('SHARED is only allowed in a SUB or FUNCTION');
      do {
        const tok = this.next();
        if (!tok || tok.t !== 'word') this.err('Expected: variable');
        const isArr = this.acceptOp('(') ? (this.expectOp(')'), true) : false;
        if (this.acceptWord('AS')) { const ty = this.typeName(); if (!tok.sfx) this.declareAs(this.proc, tok.v, ty, false); }
        else if (!tok.sfx && this.module.asTypes.has(tok.v)) {
          this.proc.asTypes.set(tok.v, this.module.asTypes.get(tok.v));
          if (this.module.fixed.has(tok.v)) this.proc.fixed.set(tok.v, this.module.fixed.get(tok.v));
        }
        this.proc.shared.add(this.varKey(tok, isArr).key);
      } while (this.acceptOp(','));
    }
    s_STATIC() {
      if (this.proc.isModule) this.err('STATIC is only allowed in a SUB or FUNCTION');
      do {
        const tok = this.next();
        if (!tok || tok.t !== 'word') this.err('Expected: variable');
        let isArr = false;
        if (this.acceptOp('(')) { while (!this.acceptOp(')')) { if (this.atEnd()) this.err(); this.p++; } isArr = true; }
        if (this.acceptWord('AS')) { const ty = this.typeName(); if (!tok.sfx) this.declareAs(this.proc, tok.v, ty, false); }
        const { key, t: vt } = this.varKey(tok, isArr);
        const s = this.proc.slot(key, isArr ? 'arr' : this.slotTypeFor(vt, vt === '$' ? this.fixedLen(tok.v) : 0));
        this.proc.staticSlots.add(s);
      } while (this.acceptOp(','));
    }
    s_COMMON() {
      const shared = this.acceptWord('SHARED');
      if (this.acceptOp('/')) { this.next(); this.expectOp('/'); }
      do {
        const tok = this.next();
        if (!tok || tok.t !== 'word') this.err('Expected: variable');
        const isArr = this.acceptOp('(') ? (this.expectOp(')'), true) : false;
        if (this.acceptWord('AS')) { const ty = this.typeName(); if (!tok.sfx) this.declareAs(this.proc, tok.v, ty, shared); }
        const { key, t: vt } = this.varKey(tok, isArr);
        if (shared) this.globalShared.add(key);
        this.cellOf(key, isArr ? 'arr' : vt);
      } while (this.acceptOp(','));
    }
    s_CONST() {
      do {
        const tok = this.next();
        if (!tok || tok.t !== 'word') this.err('Expected: name');
        this.expectOp('=');
        const e = this.expr();
        if (e.k === undefined) this.err('Invalid constant');
        let ty = tok.sfx ? SFX_TYPE[tok.sfx] : e.t;
        let v = e.k;
        if (tok.sfx) { if ((ty === '$') !== (e.t === '$')) this.err('Type mismatch'); if (ty !== '$') v = COERCE[ty](v); }
        if (this.proc.consts.has(tok.v)) this.err('Duplicate definition');
        this.proc.consts.set(tok.v, { v, t: ty });
      } while (this.acceptOp(','));
    }
    // TYPE name ... END TYPE (field lines are read by typeLine)
    s_TYPE() {
      if (!this.proc.isModule) this.err('TYPE is only allowed at module level');
      const tok = this.next();
      if (!tok || tok.t !== 'word') this.err('Expected: type name');
      if (this.types.has(tok.v)) this.err('Duplicate definition');
      this.inType = { name: tok.v, fields: [], line: this.lineNo };
    }
    typeLine() {
      const toks = this.toks;
      if (toks[0].t === 'word' && toks[0].v === 'END' && toks[1] && toks[1].v === 'TYPE') {
        const td = this.inType;
        this.types.set(td.name, td);
        td.size = td.fields.reduce((a, f) => a + fieldSize(this.types, f), 0);
        this.inType = null;
        return;
      }
      this.p = 0;
      const nt = this.next();
      if (!nt || nt.t !== 'word') this.err('Expected: element name');
      this.expectWord('AS');
      const ty = this.typeName();
      if (!this.atEnd()) this.err('Expected: end-of-statement');
      this.inType.fields.push({ name: nt.v, t: ty.t, len: ty.len, st: this.slotTypeFor(ty.t, ty.len) });
    }
    s_DATA() {
      // DATA takes the rest of the raw line: items split on commas outside quotes
      const raw = this.src[this.lineNo - 1];
      let i = 0, q = false, pos = -1;
      while (i < raw.length) {
        const c = raw[i];
        if (c === '"') q = !q;
        else if (!q && c === "'") break;
        else if (!q && /[Dd]/.test(c) && /^DATA\b/i.test(raw.slice(i)) && (i === 0 || !/[A-Za-z0-9.$%&!#]/.test(raw[i - 1]))) { pos = i + 4; break; }
        i++;
      }
      const text = pos < 0 ? '' : raw.slice(pos);
      let cur = '', inQ = false, quoted = false;
      const push = () => { this.data.push(quoted ? { s: cur, q: true } : { s: cur.trim(), q: false }); cur = ''; quoted = false; };
      for (let k = 0; k < text.length; k++) {
        const c = text[k];
        if (c === '"') { if (!inQ && !cur.trim()) { inQ = true; quoted = true; cur = ''; continue; } if (inQ) { inQ = false; continue; } }
        if (c === ',' && !inQ) { push(); continue; }
        if (!inQ && quoted) continue;
        cur += c;
      }
      push();
      this.p = this.toks.length;
      return 'line-done';
    }
    s_READ() {
      const lvs = [];
      do { lvs.push(this.lvalue()); } while (this.acceptOp(','));
      this.emit(vm => {
        for (const lv of lvs) {
          const d = vm.prog.data[vm.dataPtr];
          if (!d) throw new BasicError(4);
          vm.dataPtr++;
          if (lv.t === '$') lv.set(vm, d.s);
          else {
            if (d.q || (d.s !== '' && !/^[+-]?(\d+\.?\d*|\.\d+)([EeDd][+-]?\d+)?[%&!#]?$|^&H[0-9A-F]+$|^&O?[0-7]+$/i.test(d.s))) throw new BasicError(2);
            lv.set(vm, valOf(d.s));
          }
        }
      }, 1 + lvs.length);
    }
    s_RESTORE() {
      if (this.atStmtEnd()) { this.emit(vm => { vm.dataPtr = 0; }, 1); return; }
      const lab = this.labelName();
      const ins = this.emit(function (vm) { vm.dataPtr = this.dataPos; }, 1, { dataPos: 0 });
      this.dataFixups = this.dataFixups || [];
      this.dataFixups.push({ ins, lab, line: this.lineNo });
    }
    defLetters(type) {
      do {
        const a = this.next();
        if (!a || a.t !== 'word') this.err();
        let from = a.v.charCodeAt(0) - 65, to = from;
        if (this.acceptOp('-')) { const b = this.next(); to = b.v.charCodeAt(0) - 65; }
        for (let i = from; i <= to; i++) this.defTypes[i] = type;
      } while (this.acceptOp(','));
    }
    s_DEFINT() { this.defLetters('i'); }
    s_DEFLNG() { this.defLetters('l'); }
    s_DEFSNG() { this.defLetters('s'); }
    s_DEFDBL() { this.defLetters('d'); }
    s_DEFSTR() { this.defLetters('$'); }
    s_OPTION() {
      this.expectWord('BASE');
      const n = this.next();
      if (!n || n.t !== 'num' || (n.v !== 0 && n.v !== 1)) this.err();
      this.optionBase = n.v;
    }
    s_DEF() {
      if (this.acceptWord('SEG')) {
        if (this.acceptOp('=')) { const e = this.numExpr(), f = e.f; this.emit(vm => { vm.defSeg = toLong(f(vm)) & 0xFFFF; }, 1 + e.c); }
        else this.emit(vm => { vm.defSeg = null; }, 1);
        return;
      }
      const nt = this.next();
      if (!nt || nt.t !== 'word' || !nt.v.startsWith('FN')) this.err('Expected: FN name');
      if (!this.proc.isModule) this.err('DEF FN is only allowed at module level');
      const t = nt.sfx ? SFX_TYPE[nt.sfx] : this.defType(nt.v);
      const params = [], map = new Map();
      if (this.acceptOp('(')) {
        if (!this.isOp(')')) do {
          const pt = this.next();
          if (!pt || pt.t !== 'word') this.err('Expected: parameter');
          const pty = pt.sfx ? SFX_TYPE[pt.sfx] : this.defType(pt.v);
          const p = { slot: this.hidden(pty === '$' ? '$' : 'd'), t: pty };
          params.push(p); map.set(pt.v, p);
        } while (this.acceptOp(','));
        this.expectOp(')');
      }
      if (!this.acceptOp('=')) this.err('Multi-line DEF FN is not supported by this engine; use a FUNCTION');
      this.fnParams = map; this.noHoist++;
      const e = this.expr();
      this.fnParams = null; this.noHoist--;
      if ((t === '$') !== (e.t === '$')) this.err('Type mismatch');
      const co = COERCE[t], f = e.f;
      this.deffns.set(nt.v, { params, t, f: vm => co(f(vm)) });
    }
    s_REM() { this.p = this.toks.length; return 'line-done'; }
    s_SWAP() {
      const a = this.lvalue(); this.expectOp(','); const b = this.lvalue();
      if ((a.t === '$') !== (b.t === '$')) this.err('Type mismatch');
      this.emit(vm => { const x = a.get(vm), y = b.get(vm); a.set(vm, y); b.set(vm, x); }, 2);
    }

    // ================================================================
    // Screen & text statements
    // ================================================================
    optArgs(max) {
      // comma-separated optional numeric arguments, e.g. LOCATE , 5
      const out = [];
      if (this.atStmtEnd()) return out;
      for (;;) {
        if (this.isOp(',')) { out.push(null); this.p++; continue; }
        if (this.atStmtEnd()) { out.push(null); break; }
        out.push(this.numExpr());
        if (!this.acceptOp(',')) break;
        if (out.length >= max) this.err();
      }
      return out;
    }
    evalOpt(nodes) { const fs = nodes.map(n => n ? n.f : null); return vm => fs.map(f => f ? f(vm) : null); }
    costOf(nodes) { return nodes.reduce((a, n) => a + (n ? n.c : 0), 0); }

    s_SCREEN() {
      const a = this.optArgs(4), ev = this.evalOpt(a);
      this.emit(vm => { const v = ev(vm).map(x => x == null ? null : toInt(x)); vm.setScreen(v[0], v[2], v[3]); }, 20 + this.costOf(a));
    }
    s_CLS() {
      const a = this.optArgs(1), ev = this.evalOpt(a);
      this.emit(vm => { const v = ev(vm); vm.screen.cls(v[0] == null ? null : toInt(v[0])); vm.xcost += vm.screen.w * vm.screen.h / 4000; }, 2);
    }
    s_COLOR() {
      const a = this.optArgs(3), ev = this.evalOpt(a);
      this.emit(vm => { const v = ev(vm).map(x => x == null ? null : toInt(x)); vm.screen.color(v[0], v[1], v[2]); }, 1 + this.costOf(a));
    }
    s_LOCATE() {
      const a = this.optArgs(5), ev = this.evalOpt(a);
      this.emit(vm => { const v = ev(vm).map(x => x == null ? null : toInt(x)); vm.screen.locate(v[0], v[1]); }, 1 + this.costOf(a));
    }
    s_WIDTH() {
      if (this.isOp('#') || (this.peek() && this.peek().t === 'str') || this.isWord('LPRINT')) { this.p = this.toks.length; return 'line-done'; }
      const a = this.optArgs(2), ev = this.evalOpt(a);
      this.emit(vm => { const v = ev(vm); vm.screen.setTextSize(v[0] == null ? null : toInt(v[0]), v[1] == null ? null : toInt(v[1])); }, 20);
    }
    s_PALETTE() {
      if (this.acceptWord('USING')) {
        const arr = this.arrayArg();
        this.emit(vm => {
          const { a, i } = arr(vm), s = vm.screen, n = s.m.colors === 256 ? 256 : 16;
          for (let k = 0; k < n && i + k < a.data.length; k++) { const v = a.data[i + k]; if (v !== -1) s.palette(k, toLong(v)); }
        }, 20);
        return;
      }
      const a = this.optArgs(2), ev = this.evalOpt(a);
      this.emit(vm => { const v = ev(vm); if (v[0] == null) vm.screen.resetPalette(); else vm.screen.palette(toInt(v[0]), toLong(v[1])); }, 2 + this.costOf(a));
    }
    s_KEY() {
      if (this.acceptOp('(')) {                   // KEY(n) ON|OFF|STOP
        const n = this.numExpr(); this.expectOp(')');
        const w = this.next();
        if (!w || w.t !== 'word' || ['ON', 'OFF', 'STOP'].indexOf(w.v) < 0) this.err('Expected: ON, OFF or STOP');
        const fn = n.f, state = w.v.toLowerCase();
        this.emit(vm => vm.setKeyState(toInt(fn(vm)), state), 1 + n.c);
        return;
      }
      if (this.acceptWord('ON') || this.acceptWord('OFF') || this.acceptWord('LIST')) return;
      const n = this.numExpr(); this.expectOp(',');
      const s = this.strExpr();
      const fn = n.f, fs = s.f;
      this.emit(vm => vm.defineKey(toInt(fn(vm)), fs(vm)), 1 + n.c + s.c);
    }
    s_TIMER() {
      const w = this.next();
      if (!w || w.t !== 'word' || ['ON', 'OFF', 'STOP'].indexOf(w.v) < 0) this.err('Expected: ON, OFF or STOP');
      const state = w.v.toLowerCase();
      this.emit(vm => vm.setTimerState(state), 1);
    }
    s_VIEW() {
      if (this.acceptWord('PRINT')) {
        if (this.atStmtEnd()) { this.emit(vm => vm.screen.viewPrint(null), 1); return; }
        const a = this.numExpr(); this.expectWord('TO'); const b = this.numExpr();
        const fa = a.f, fb = b.f;
        this.emit(vm => vm.screen.viewPrint(toInt(fa(vm)), toInt(fb(vm))), 1);
        return;
      }
      if (this.atStmtEnd()) { this.emit(vm => { vm.screen.resetView(); }, 1); return; }
      const scr = this.acceptWord('SCREEN');
      const p1 = this.coord(), _ = this.expectOp('-'), p2 = this.coord();
      void _;
      let fill = null, border = null;
      if (this.acceptOp(',')) {
        if (!this.isOp(',')) fill = this.numExpr();
        if (this.acceptOp(',')) border = this.numExpr();
      }
      this.emit(vm => {
        const s = vm.screen;
        const x1 = p1.x(vm), y1 = p1.y(vm), x2 = p2.x(vm), y2 = p2.y(vm);
        s.resetView();
        s.setView(x1, y1, x2, y2, scr);
        if (fill) { const c = s.colorArg(toInt(fill.f(vm))); for (let y = s.vy1; y <= s.vy2; y++) s.hline(s.vx1, s.vx2, y, c); }
        if (border) {
          const c = s.colorArg(toInt(border.f(vm)));
          const sv = [s.vx1, s.vy1, s.vx2, s.vy2];
          s.vx1 = 0; s.vy1 = 0; s.vx2 = s.w - 1; s.vy2 = s.h - 1;
          s.box(sv[0] - 1, sv[1] - 1, sv[2] + 1, sv[3] + 1, c, false);
          [s.vx1, s.vy1, s.vx2, s.vy2] = sv;
        }
      }, 3);
    }
    s_WINDOW() {
      if (this.atStmtEnd()) { this.emit(vm => vm.screen.clearWindow(), 1); return; }
      const scr = this.acceptWord('SCREEN');
      const p1 = this.coord(); this.expectOp('-'); const p2 = this.coord();
      this.emit(vm => vm.screen.setWindow(p1.x(vm), p1.y(vm), p2.x(vm), p2.y(vm), scr), 3);
    }
    // (x, y) with optional STEP; returns evaluators in logical coords
    coord(allowStep) {
      const step = allowStep !== false && this.acceptWord('STEP');
      this.expectOp('(');
      const x = this.numExpr(); this.expectOp(','); const y = this.numExpr();
      this.expectOp(')');
      const fx = x.f, fy = y.f;
      return {
        step, c: x.c + y.c,
        x: step ? vm => vm.screen.lastX + fx(vm) : fx,
        y: step ? vm => vm.screen.lastY + fy(vm) : fy
      };
    }
    s_PSET() { this.psetStmt(false); }
    s_PRESET() { this.psetStmt(true); }
    psetStmt(reset) {
      const p = this.coord();
      let c = null;
      if (this.acceptOp(',')) c = this.numExpr();
      const fc = c ? c.f : null;
      this.emit(vm => {
        const s = vm.screen;
        const lx = p.x(vm), ly = p.y(vm);
        const col = fc ? s.colorArg(toInt(fc(vm))) : (reset ? 0 : s.fg);
        s.pset(icoord(s.px(lx)), icoord(s.py(ly)), col);
        s.lastX = lx; s.lastY = ly;
      }, 1.5 + p.c + (c ? c.c : 0) + (this.usesFloat(p) ? COST.fop : 0));
    }
    usesFloat(p) { return p.c >= COST.fop; }
    s_LINE() {
      if (this.acceptWord('INPUT')) return this.lineInput();
      let p1 = null;
      if (!this.isOp('-')) p1 = this.coord();
      this.expectOp('-');
      const p2 = this.coord();
      let c = null, mode = null, style = null;
      if (this.acceptOp(',')) {
        if (!this.isOp(',') && !this.atStmtEnd()) c = this.numExpr();
        if (this.acceptOp(',')) {
          if (this.isWord('B')) { this.p++; mode = 'B'; } else if (this.isWord('BF')) { this.p++; mode = 'BF'; }
          if (this.acceptOp(',')) style = this.numExpr();
        }
      }
      const fc = c ? c.f : null, fst = style ? style.f : null;
      const cost = 1 + (p1 ? p1.c : 0) + p2.c + (c ? c.c : 0);
      this.emit(vm => {
        const s = vm.screen;
        let x1, y1;
        if (p1) { x1 = p1.x(vm); y1 = p1.y(vm); } else { x1 = s.lastX; y1 = s.lastY; }
        // STEP on the second point is relative to the first point
        const x2 = p2.step ? x1 + (p2.x(vm) - s.lastX) : p2.x(vm);
        const y2 = p2.step ? y1 + (p2.y(vm) - s.lastY) : p2.y(vm);
        const col = fc ? s.colorArg(toInt(fc(vm))) : s.fg;
        const X1 = icoord(s.px(x1)), Y1 = icoord(s.py(y1)), X2 = icoord(s.px(x2)), Y2 = icoord(s.py(y2));
        const sty = fst ? (toLong(fst(vm)) & 0xFFFF) : null;
        let n;
        if (mode) n = s.box(X1, Y1, X2, Y2, col, mode === 'BF', sty) / (mode === 'BF' ? 256 : 16);
        else n = s.line(X1, Y1, X2, Y2, col, sty) / 16;
        vm.xcost += n;
        s.lastX = x2; s.lastY = y2;
      }, cost);
    }
    s_CIRCLE() {
      const p = this.coord();
      this.expectOp(',');
      const r = this.numExpr();
      const rest = [];
      while (this.acceptOp(',')) {
        if (this.isOp(',') || this.atStmtEnd()) rest.push(null);
        else rest.push(this.numExpr());
      }
      const [c, st, en, asp] = [rest[0], rest[1], rest[2], rest[3]];
      const fr = r.f;
      this.emit(vm => {
        const s = vm.screen;
        const lx = p.x(vm), ly = p.y(vm);
        const col = c ? s.colorArg(toInt(c.f(vm))) : s.fg;
        const rad = s.scaleX(fr(vm));
        const defAsp = 4 * (s.h / s.w) / 3;
        const a = asp ? asp.f(vm) : defAsp;
        let rx, ry;
        if (a < 1) { rx = rad; ry = rad * a; } else { ry = rad; rx = rad / a; }
        const n = s.circle(icoord(s.px(lx)), icoord(s.py(ly)), rx, ry, col, st ? st.f(vm) : null, en ? en.f(vm) : null);
        vm.xcost += n / 8;
        s.lastX = lx; s.lastY = ly;
      }, 2 + p.c + r.c + COST.fop);
    }
    s_PAINT() {
      const p = this.coord();
      let paint = null, border = null;
      if (this.acceptOp(',')) {
        if (!this.isOp(',') && !this.atStmtEnd()) paint = this.expr();
        if (this.acceptOp(',')) {
          if (!this.isOp(',') && !this.atStmtEnd()) border = this.numExpr();
          if (this.acceptOp(',')) this.expr();
        }
      }
      this.emit(vm => {
        const s = vm.screen;
        const lx = p.x(vm), ly = p.y(vm);
        let col = s.fg;
        if (paint) { const v = paint.f(vm); col = typeof v === 'string' ? s.fg : s.colorArg(toInt(v)); }
        const bc = border ? s.colorArg(toInt(border.f(vm))) : col;
        const n = s.paint(Math.round(s.px(lx)), Math.round(s.py(ly)), col, bc);
        vm.xcost += n / 64;
        s.lastX = lx; s.lastY = ly;
      }, 3 + p.c);
    }
    arrayArg() {
      const t = this.next();
      if (!t || t.t !== 'word') this.err('Expected: array');
      const { cell, t: at, maker } = this.arraySlot(t);
      let idx = null;
      if (this.acceptOp('(')) {
        idx = [];
        if (!this.isOp(')')) do { idx.push(this.numExpr().f); } while (this.acceptOp(','));
        this.expectOp(')');
      }
      const base = this.optionBase;
      return vm => {
        const c = cell(vm);
        let a = c.v;
        if (!a) a = vm.autoDim(c, idx ? Math.max(1, idx.length) : 1, at, base, maker);
        const i = idx && idx.length ? (idx.length === 1 ? a.index1(idx[0](vm)) : a.indexN(idx.map(f => f(vm)))) : 0;
        return { a, i };
      };
    }
    s_GET() {
      if (this.isOp('#')) return this.fileGetPut(false);
      const p1 = this.coord(); this.expectOp('-'); const p2 = this.coord();
      this.expectOp(',');
      const arr = this.arrayArg();
      this.emit(vm => {
        const s = vm.screen;
        const x1 = p1.x(vm), y1 = p1.y(vm);
        const x2 = p2.step ? x1 + (p2.x(vm) - s.lastX) : p2.x(vm);
        const y2 = p2.step ? y1 + (p2.y(vm) - s.lastY) : p2.y(vm);
        const img = s.getImage(Math.round(s.px(x1)), Math.round(s.py(y1)), Math.round(s.px(x2)), Math.round(s.py(y2)));
        const { a, i } = arr(vm);
        vm.storeImage(a, i, img);
        vm.xcost += img.w * img.h / 32;
      }, 2 + p1.c + p2.c);
    }
    s_PUT() {
      if (this.isOp('#')) return this.fileGetPut(true);
      const p = this.coord();
      this.expectOp(',');
      const arr = this.arrayArg();
      let action = 'XOR';
      if (this.acceptOp(',')) {
        const w = this.next();
        if (!w || w.t !== 'word' || ['PSET', 'PRESET', 'AND', 'OR', 'XOR'].indexOf(w.v) < 0) this.err('Expected: PSET, PRESET, AND, OR or XOR');
        action = w.v;
      }
      this.emit(vm => {
        const s = vm.screen;
        const lx = p.x(vm), ly = p.y(vm);
        const { a, i } = arr(vm);
        const img = vm.loadImage(a, i);
        vm.xcost += s.putImage(Math.round(s.px(lx)), Math.round(s.py(ly)), img, action) / 32;
      }, 2 + p.c);
    }
    s_DRAW() {
      const e = this.strExpr(), f = e.f;
      this.emit(vm => vm.draw(f(vm)), 2 + e.c);
    }

    // ---------- PRINT / INPUT ----------
    s_PRINT() { this.printStmt(); }
    s_LPRINT() { this.printStmt(true); }
    printStmt(lpr) {
      let fileNum = null;
      if (this.acceptOp('#')) { fileNum = this.numExpr(); this.expectOp(','); }
      let using = null;
      if (this.acceptWord('USING')) { using = this.strExpr(); this.expectOp(';'); }
      const items = [];
      let trailing = null;
      while (!this.atStmtEnd()) {
        if (this.acceptOp(';')) { items.push({ k: 'semi' }); trailing = 'semi'; continue; }
        if (this.acceptOp(',')) { items.push({ k: 'comma' }); trailing = 'comma'; continue; }
        trailing = null;
        const t = this.peek();
        if (t.t === 'word' && (t.v === 'SPC' || t.v === 'TAB') && !t.sfx && this.isOp('(', 1)) {
          this.p += 2; const e = this.numExpr(); this.expectOp(')');
          items.push({ k: t.v === 'SPC' ? 'spc' : 'tab', f: e.f });
          continue;
        }
        const e = this.expr();
        items.push({ k: 'e', f: e.f, t: e.t });
      }
      const newline = trailing === null;
      const fn = fileNum ? fileNum.f : null, fu = using ? using.f : null;
      const cost = 1 + items.reduce((a, it) => a + (it.f ? 1 : 0.2), 0);
      this.emit(vm => {
        if (lpr) return;
        const out = fn ? vm.fileOut(toInt(fn(vm))) : vm.screenOut;
        if (fu) {
          const vals = [];
          for (const it of items) if (it.k === 'e') vals.push(it.f(vm));
          out.write(formatUsing(fu(vm), vals));
          if (newline) out.newline();
          return;
        }
        for (const it of items) {
          switch (it.k) {
            case 'e': {
              const v = it.f(vm);
              if (typeof v === 'number') {
                const s = strNum(v, it.t) + ' ';
                if (out.col > 1 && out.col + s.length - 1 > out.width && s.length <= out.width) out.newline();
                out.write(s);
              } else out.write(v);
              break;
            }
            case 'comma': {
              const zone = Math.floor((out.col - 1) / 14) + 1;
              const nc = zone * 14 + 1;
              if (nc + 13 > out.width + 1 && out.width) out.newline();
              else out.write(' '.repeat(nc - out.col));
              break;
            }
            case 'spc': { const n = toInt(it.f(vm)); out.write(' '.repeat(Math.max(0, n % (out.width || 255)))); break; }
            case 'tab': {
              let n = toInt(it.f(vm));
              if (out.width && n > out.width) n = n % out.width;
              if (n < 1) n = 1;
              if (out.col > n) out.newline();
              out.write(' '.repeat(n - out.col));
              break;
            }
          }
        }
        if (newline) out.newline();
        vm.xcost += 0.5;
      }, cost);
    }
    s_INPUT() {
      if (this.acceptOp('#')) {
        const fnum = this.numExpr(); this.expectOp(',');
        const lvs = [];
        do { lvs.push(this.lvalue()); } while (this.acceptOp(','));
        const ff = fnum.f;
        this.emit(vm => {
          const file = vm.fileIn(toInt(ff(vm)));
          for (const lv of lvs) {
            const tok = file.readField(lv.t === '$');
            lv.set(vm, lv.t === '$' ? tok : valOf(tok));
          }
        }, 3);
        return;
      }
      const noNewline = this.acceptOp(';');
      let prompt = '', q = true;
      if (this.peek() && this.peek().t === 'str' && (this.isOp(';', 1) || this.isOp(',', 1))) {
        prompt = this.next().v;
        q = this.next().v === ';';
      }
      const lvs = [];
      do { lvs.push(this.lvalue()); } while (this.acceptOp(','));
      this.emit(vm => vm.beginInput({ prompt: prompt + (q ? '? ' : ''), lvs, noNewline, line: false }), 2);
    }
    lineInput() {
      if (this.acceptOp('#')) {
        const fnum = this.numExpr(); this.expectOp(',');
        const lv = this.lvalue();
        if (lv.t !== '$') this.err('Type mismatch');
        const ff = fnum.f;
        this.emit(vm => { lv.set(vm, vm.fileIn(toInt(ff(vm))).readLine()); }, 3);
        return;
      }
      const noNewline = this.acceptOp(';');
      let prompt = '';
      if (this.peek() && this.peek().t === 'str') { prompt = this.next().v; if (!this.acceptOp(';')) this.expectOp(','); }
      const lv = this.lvalue();
      if (lv.t !== '$') this.err('Type mismatch');
      this.emit(vm => vm.beginInput({ prompt, lvs: [lv], noNewline, line: true }), 2);
    }
    s_WRITE() {
      let fileNum = null;
      if (this.acceptOp('#')) { fileNum = this.numExpr(); this.expectOp(','); }
      const items = [];
      if (!this.atStmtEnd()) do { items.push(this.expr()); } while (this.acceptOp(','));
      const fn = fileNum ? fileNum.f : null;
      this.emit(vm => {
        const out = fn ? vm.fileOut(toInt(fn(vm))) : vm.screenOut;
        out.write(items.map(e => { const v = e.f(vm); return typeof v === 'string' ? '"' + v + '"' : numToStr(v, e.t); }).join(','));
        out.newline();
      }, 2);
    }

    // ---------- sound ----------
    s_BEEP() { this.emit(vm => vm.waitSound(vm.sound.beep()), 2); }
    s_SOUND() {
      const f = this.numExpr(); this.expectOp(','); const d = this.numExpr();
      const ff = f.f, fd = d.f;
      this.emit(vm => {
        const freq = ff(vm), dur = fd(vm);
        if (dur < 0 || dur > 65535 || (dur > 0 && (freq < 37 || freq > 32767))) throw new BasicError(5);
        const end = vm.sound.sound(freq, dur);
        if (!vm.sound.play.background) vm.waitSound(end);
      }, 2 + f.c + d.c);
    }
    s_PLAY() {
      if (this.isWord('ON') || this.isWord('OFF') || this.isWord('STOP')) { this.p++; return; }
      const e = this.strExpr(), f = e.f;
      this.emit(vm => {
        const end = vm.sound.playString(f(vm), (bytes, numeric) => vm.resolveVarptr(bytes, numeric));
        if (!vm.sound.play.background) vm.waitSound(end);
      }, 3 + e.c);
    }

    // ---------- misc statements ----------
    s_SLEEP() {
      const a = this.atStmtEnd() ? null : this.numExpr();
      const fa = a ? a.f : null;
      this.emit(vm => vm.sleep(fa ? toLong(fa(vm)) : 0), 1);
    }
    s_RANDOMIZE() {
      const a = this.atStmtEnd() ? null : this.numExpr();
      const fa = a ? a.f : null;
      this.emit(vm => vm.randomize(fa ? fa(vm) : vm.timerValue()), 2 + (a ? a.c : 0));
    }
    s_POKE() {
      const a = this.numExpr(); this.expectOp(','); const b = this.numExpr();
      const fa = a.f, fb = b.f;
      this.emit(vm => vm.poke(toLong(fa(vm)), toInt(fb(vm))), 1 + a.c + b.c);
    }
    s_OUT() { this.numExpr(); this.expectOp(','); this.numExpr(); }
    s_WAIT() { this.err('WAIT is not supported by this engine'); }
    s_OPEN() {
      const first = this.strExpr();
      if (this.acceptOp(',')) {                     // OPEN "I", #1, "file"
        this.acceptOp('#');
        const num = this.numExpr(); this.expectOp(',');
        const name = this.strExpr();
        let rl = null; if (this.acceptOp(',')) rl = this.numExpr();
        const fm = first.f, fnn = num.f, fna = name.f, frl = rl ? rl.f : null;
        this.emit(vm => vm.openFile(fna(vm), fm(vm).toUpperCase()[0], toInt(fnn(vm)), frl ? toInt(frl(vm)) : null), 5);
        return;
      }
      let mode = 'R';
      if (this.acceptWord('FOR')) {
        const w = this.next();
        mode = { INPUT: 'I', OUTPUT: 'O', APPEND: 'A', RANDOM: 'R', BINARY: 'B' }[w && w.v];
        if (!mode) this.err('Expected: INPUT, OUTPUT, APPEND, RANDOM or BINARY');
      }
      while (!this.isWord('AS') && !this.atStmtEnd()) this.p++;          // ACCESS ... / SHARED / LOCK ...
      this.expectWord('AS'); this.acceptOp('#');
      const num = this.numExpr();
      let rl = null;
      if (this.acceptWord('LEN')) { this.expectOp('='); rl = this.numExpr(); }
      const fna = first.f, fnn = num.f, frl = rl ? rl.f : null;
      this.emit(vm => vm.openFile(fna(vm), mode, toInt(fnn(vm)), frl ? toInt(frl(vm)) : null), 5);
    }
    s_CLOSE() {
      const nums = [];
      if (!this.atStmtEnd()) do { this.acceptOp('#'); nums.push(this.numExpr().f); } while (this.acceptOp(','));
      this.emit(vm => vm.closeFiles(nums.length ? nums.map(f => toInt(f(vm))) : null), 3);
    }
    s_KILL() { const e = this.strExpr(), f = e.f; this.emit(vm => vm.killFile(f(vm)), 3); }
    s_CHAIN() { const e = this.strExpr(), f = e.f; this.emit(vm => vm.chain(f(vm), false), 50); }
    s_RUN() {
      if (this.atStmtEnd()) { this.emit(vm => vm.chain(null, true), 50); return; }
      const t = this.peek();
      if (t.t === 'num') {
        this.p++;
        const ins = this.emit(function (vm) { vm.chain(null, true, this.target); }, 50, { target: 0 });
        this.fixups.push({ ins, name: String(t.v), proc: this.module, field: 'target', line: this.lineNo });
        return;
      }
      const e = this.strExpr(), f = e.f;
      this.emit(vm => vm.chain(f(vm), true), 50);
    }
    s_CLEAR() {
      const a = this.optArgs(3), ev = this.evalOpt(a);
      this.emit(vm => { const v = ev(vm); vm.clear(v[2] != null ? toLong(v[2]) : null); }, 20);
    }
    s_PCOPY() {
      const a = this.numExpr(); this.expectOp(','); const b = this.numExpr();
      const fa = a.f, fb = b.f;
      this.emit(vm => { vm.screen.pcopy(toInt(fa(vm)), toInt(fb(vm))); vm.xcost += vm.screen.w * vm.screen.h / 8000; }, 3);
    }
    // statements that do nothing in a browser
    skipStmt() { while (!this.atStmtEnd()) this.p++; }
    s_SHELL() { this.skipStmt(); }
    s_MKDIR() { this.skipStmt(); }
    s_RMDIR() { this.skipStmt(); }
    s_CHDIR() { this.skipStmt(); }
    s_ENVIRON() { this.skipStmt(); }
    s_LOCK() { this.skipStmt(); }
    s_UNLOCK() { this.skipStmt(); }
    s_STRIG() { this.skipStmt(); }
    s_PEN() { this.skipStmt(); }
    s_COM() { this.skipStmt(); }
    s_IOCTL() { this.skipStmt(); }
    s_RESET() { this.emit(vm => vm.closeFiles(null), 2); }
    s_NAME() {
      const a = this.strExpr(); this.expectWord('AS'); const b = this.strExpr();
      const fa = a.f, fb = b.f;
      this.emit(vm => vm.renameFile(fa(vm), fb(vm)), 3);
    }
    s_FILES() {
      const a = this.atStmtEnd() ? null : this.strExpr();
      const fa = a ? a.f : null;
      this.emit(vm => vm.listFiles(fa ? fa(vm) : '*.*'), 5);
    }
    s_OUT() {
      const a = this.numExpr(); this.expectOp(','); const b = this.numExpr();
      const fa = a.f, fb = b.f;
      this.emit(vm => vm.out(toLong(fa(vm)) & 0xFFFF, toLong(fb(vm)) & 255), 1 + a.c + b.c);
    }
    s_WAIT() {
      const a = this.numExpr(); this.expectOp(','); const b = this.numExpr();
      let c = null; if (this.acceptOp(',')) c = this.numExpr();
      const fa = a.f, fb = b.f, fc = c ? c.f : null;
      this.emit(vm => {
        const v = (vm.inp(toLong(fa(vm)) & 0xFFFF) ^ (fc ? toLong(fc(vm)) : 0)) & toLong(fb(vm));
        if (!v) vm.pc--;                        // keep polling the port
      }, 2);
    }
    s_BSAVE() {
      const f = this.strExpr(); this.expectOp(','); const o = this.numExpr(); this.expectOp(','); const n = this.numExpr();
      const ff = f.f, fo = o.f, fn = n.f;
      this.emit(vm => vm.bsave(ff(vm), toLong(fo(vm)), toLong(fn(vm))), 20);
    }
    s_BLOAD() {
      const f = this.strExpr();
      let o = null; if (this.acceptOp(',')) o = this.numExpr();
      const ff = f.f, fo = o ? o.f : null;
      this.emit(vm => vm.bload(ff(vm), fo ? toLong(fo(vm)) : null), 20);
    }
    s_FIELD() {
      this.acceptOp('#');
      const n = this.numExpr();
      const parts = [];
      while (this.acceptOp(',')) {
        const w = this.numExpr(); this.expectWord('AS');
        const lv = this.lvalue();
        if (lv.t !== '$') this.err('Type mismatch');
        parts.push({ w: w.f, lv });
      }
      const fn = n.f;
      this.emit(vm => vm.field(toInt(fn(vm)), parts.map(p => ({ w: toInt(p.w(vm)), cell: p.lv.ref(vm) }))), 2);
    }
    s_LSET() { this.lrset(false); }
    s_RSET() { this.lrset(true); }
    lrset(right) {
      const lv = this.lvalue(); this.expectOp('=');
      const e = this.expr();
      if (lv.t !== '$' || e.t !== '$') this.err('Type mismatch');
      const fe = e.f;
      this.emit(vm => {
        const cur = lv.ref(vm), n = cur.v.length, v = fe(vm);
        cur.v = right ? (' '.repeat(n) + v).slice(-n || cur.v.length) : (v + ' '.repeat(n)).slice(0, n);
        if (n === 0) cur.v = '';
      }, 2);
    }
    s_SEEK() {
      this.acceptOp('#');
      const n = this.numExpr(); this.expectOp(','); const pos = this.numExpr();
      const fn = n.f, fp = pos.f;
      this.emit(vm => vm.seekFile(toInt(fn(vm)), toLong(fp(vm))), 2);
    }
    fileGetPut(isPut) {
      this.expectOp('#');
      const n = this.numExpr();
      let pos = null, lv = null;
      if (this.acceptOp(',')) {
        if (!this.isOp(',') && !this.atStmtEnd()) pos = this.numExpr();
        if (this.acceptOp(',')) lv = this.lvalue();
      }
      const fn = n.f, fp = pos ? pos.f : null;
      this.emit(vm => {
        const num = toInt(fn(vm)), p = fp ? fp(vm) : null;
        if (isPut) vm.filePut(num, p, lv); else vm.fileGet(num, p, lv);
      }, 4);
    }
    s_TRON() { } s_TROFF() { }
    stmtSetClock(w) {
      this.p += 2;
      const e = this.strExpr(), f = e.f;
      this.emit(vm => vm.setClock(w, f(vm)), 3);
    }
    stmtMidAssign() {
      this.p++;
      this.expectOp('(');
      const lv = this.lvalue();
      if (lv.t !== '$') this.err('Type mismatch');
      this.expectOp(',');
      const st = this.numExpr();
      let len = null;
      if (this.acceptOp(',')) len = this.numExpr();
      this.expectOp(')'); this.expectOp('=');
      const e = this.strExpr();
      const fs = st.f, fl = len ? len.f : null, fe = e.f;
      this.emit(vm => {
        const s = lv.get(vm), start = toLong(fs(vm)), r = fe(vm);
        if (start < 1 || start > s.length) throw new BasicError(5);
        let n = Math.min(r.length, s.length - start + 1);
        if (fl) n = Math.min(n, toLong(fl(vm)));
        lv.set(vm, s.slice(0, start - 1) + r.slice(0, n) + s.slice(start - 1 + n));
      }, 2);
    }
  }

  // ====================================================================
  // Built-in functions (called with the Compiler as `this`)
  // ====================================================================
  function pure(t, cost, fn, minA, maxA) {
    return function () {
      const a = this.isOp('(') ? this.args() : [];
      if (a.length < minA || a.length > maxA) this.err('Argument-count mismatch');
      const fs = a.map(x => x.f);
      const f = fs.length === 1 ? (vm => fn(fs[0](vm))) : fs.length === 2 ? (vm => fn(fs[0](vm), fs[1](vm))) : (vm => fn(...fs.map(g => g(vm))));
      const c = cost + a.reduce((s, x) => s + x.c, 0);
      if (a.length && a.every(x => x.k !== undefined)) {
        try { return { f: () => f(null), t, c: 0, k: f(null) }; } catch (e) { /* runtime error later */ }
      }
      return { f, t, c };
    };
  }
  function noArgs(t, cost, fn) { return function () { return { f: fn, t, c: cost }; }; }
  const num = v => { if (typeof v !== 'number') throw new BasicError(13); return v; };
  const str = v => { if (typeof v !== 'string') throw new BasicError(13); return v; };
  const F = COST.fop;
  const BUILTINS = {
    'ABS': function () { const a = this.args(); const x = a[0]; return { f: vm => Math.abs(num(x.f(vm))), t: x.t, c: x.c + (isFloat(x.t) ? F / 2 : 0.3) }; },
    'SGN': pure('i', 1, x => Math.sign(num(x)), 1, 1),
    'INT': function () { const a = this.args(); const x = a[0]; return { f: vm => Math.floor(num(x.f(vm))), t: isFloat(x.t) ? x.t : x.t, c: x.c + (isFloat(x.t) ? F : 0.3) }; },
    'FIX': function () { const a = this.args(); const x = a[0]; return { f: vm => Math.trunc(num(x.f(vm))), t: x.t, c: x.c + (isFloat(x.t) ? F : 0.3) }; },
    'CINT': pure('i', F, x => toInt(num(x)), 1, 1),
    'CLNG': pure('l', F, x => toLong(num(x)), 1, 1),
    'CSNG': pure('s', 1, x => toSingle(num(x)), 1, 1),
    'CDBL': pure('d', 1, x => num(x), 1, 1),
    'SQR': pure('s', F * 3, x => { if (num(x) < 0) throw new BasicError(5); return Math.sqrt(x); }, 1, 1),
    'SIN': pure('s', F * 4, x => Math.sin(num(x)), 1, 1),
    'COS': pure('s', F * 4, x => Math.cos(num(x)), 1, 1),
    'TAN': pure('s', F * 4, x => Math.tan(num(x)), 1, 1),
    'ATN': pure('s', F * 4, x => Math.atan(num(x)), 1, 1),
    'EXP': pure('s', F * 4, x => { const r = Math.exp(num(x)); if (!isFinite(r)) throw new BasicError(6); return r; }, 1, 1),
    'LOG': pure('s', F * 4, x => { if (num(x) <= 0) throw new BasicError(5); return Math.log(x); }, 1, 1),
    'ASC': pure('i', 1, s => { if (!str(s).length) throw new BasicError(5); return s.charCodeAt(0); }, 1, 1),
    'CHR$': pure('$', 1, x => { x = toInt(num(x)); if (x < 0 || x > 255) throw new BasicError(5); return String.fromCharCode(x); }, 1, 1),
    'LEN': function () {
      this.expectOp('(');
      const e = this.expr(); this.expectOp(')');
      if (e.t[0] === 'R') return this.konst(fieldSize(this.types, { t: e.t }), 'i');
      if (e.t !== '$') { const sz = { i: 2, l: 4, s: 4, d: 8 }[e.t]; return this.konst(sz, 'i'); }
      return { f: vm => e.f(vm).length, t: 'i', c: e.c + 1, k: e.k !== undefined ? e.k.length : undefined };
    },
    'LEFT$': pure('$', 1, (s, n) => { n = toLong(num(n)); if (n < 0) throw new BasicError(5); return str(s).slice(0, n); }, 2, 2),
    'RIGHT$': pure('$', 1, (s, n) => { n = toLong(num(n)); if (n < 0) throw new BasicError(5); return n === 0 ? '' : str(s).slice(-n); }, 2, 2),
    'MID$': pure('$', 1, (s, st, n) => {
      st = toLong(num(st)); if (st < 1) throw new BasicError(5);
      if (n === undefined) return str(s).slice(st - 1);
      n = toLong(num(n)); if (n < 0) throw new BasicError(5);
      return str(s).substr(st - 1, n);
    }, 2, 3),
    'UCASE$': pure('$', 1, s => str(s).replace(/[a-z]/g, c => c.toUpperCase()), 1, 1),
    'LCASE$': pure('$', 1, s => str(s).replace(/[A-Z]/g, c => c.toLowerCase()), 1, 1),
    'LTRIM$': pure('$', 1, s => str(s).replace(/^ +/, ''), 1, 1),
    'RTRIM$': pure('$', 1, s => str(s).replace(/ +$/, ''), 1, 1),
    'SPACE$': pure('$', 1, n => { n = toLong(num(n)); if (n < 0 || n > 32767) throw new BasicError(5); return ' '.repeat(n); }, 1, 1),
    'STRING$': pure('$', 1, (n, c) => {
      n = toLong(num(n)); if (n < 0 || n > 32767) throw new BasicError(5);
      const ch = typeof c === 'string' ? (c.length ? c[0] : (() => { throw new BasicError(5); })()) : String.fromCharCode(toInt(c) & 255);
      return ch.repeat(n);
    }, 2, 2),
    'STR$': function () { const a = this.args(); const x = a[0]; if (x.t === '$') this.err('Type mismatch'); return { f: vm => strNum(x.f(vm), x.t), t: '$', c: x.c + 3 }; },
    'VAL': pure('d', 3, s => valOf(str(s)), 1, 1),
    'HEX$': pure('$', 1, x => { x = toLong(num(x)); return (x < 0 ? (x < -32768 ? x >>> 0 : x & 0xFFFF) : x).toString(16).toUpperCase(); }, 1, 1),
    'OCT$': pure('$', 1, x => { x = toLong(num(x)); return (x < 0 ? (x < -32768 ? x >>> 0 : x & 0xFFFF) : x).toString(8); }, 1, 1),
    'INSTR': function () {
      const a = this.args();
      if (a.length < 2 || a.length > 3) this.err('Argument-count mismatch');
      const [fs, f1, f2] = a.length === 3 ? [a[0].f, a[1].f, a[2].f] : [null, a[0].f, a[1].f];
      return {
        f: vm => {
          const st = fs ? toLong(fs(vm)) : 1;
          if (st < 1) throw new BasicError(5);
          const h = str(f1(vm)), n = str(f2(vm));
          if (st > h.length) return 0;
          if (!n.length) return st;
          return h.indexOf(n, st - 1) + 1;
        }, t: 'i', c: 3
      };
    },
    'RND': function () {
      let a = null;
      if (this.isOp('(')) { const x = this.args(); a = x[0]; }
      const fa = a ? a.f : null;
      return { f: vm => vm.rnd(fa ? fa(vm) : 1), t: 's', c: F + 1 };
    },
    'TIMER': noArgs('s', 2, vm => vm.timerValue()),
    'INKEY$': noArgs('$', 2, vm => vm.inkey()),
    'DATE$': noArgs('$', 3, vm => vm.dateStr()),
    'TIME$': noArgs('$', 3, vm => vm.timeStr()),
    'CSRLIN': noArgs('i', 1, vm => vm.screen.row),
    'POS': function () { this.args(); return { f: vm => vm.screen.col > vm.screen.cols ? vm.screen.cols : vm.screen.col, t: 'i', c: 1 }; },
    'FRE': function () { const a = this.args(); const fa = a[0].f; return { f: vm => vm.fre(fa(vm)), t: 'l', c: 3 }; },
    'PEEK': function () { const a = this.args(); const fa = a[0].f; return { f: vm => vm.peek(toLong(fa(vm))), t: 'i', c: 1 }; },
    'INP': function () { const a = this.args(); const fa = a[0].f; return { f: vm => vm.inp(toLong(fa(vm)) & 0xFFFF), t: 'i', c: 1 }; },
    'ERR': noArgs('i', 1, vm => vm.errCode),
    'ERL': noArgs('l', 1, vm => vm.erl),
    'STICK': function () { const a = this.args(); const fa = a[0].f; return { f: vm => vm.stick(toInt(fa(vm))), t: 'i', c: 2 }; },
    'STRIG': function () { const a = this.args(); const fa = a[0].f; return { f: vm => vm.strig(toInt(fa(vm))), t: 'i', c: 2 }; },
    'PEN': pure('i', 1, () => 0, 1, 1),
    'PLAY': pure('i', 1, () => 0, 1, 1),
    'LPOS': pure('i', 1, () => 0, 1, 1),
    'SCREEN': function () {
      const a = this.args();
      if (a.length < 2 || a.length > 3) this.err('Argument-count mismatch');
      const fr = a[0].f, fc = a[1].f, ff = a[2] ? a[2].f : null;
      return { f: vm => vm.screen.readCell(toInt(fr(vm)), toInt(fc(vm)), ff ? toInt(ff(vm)) !== 0 : false), t: 'i', c: 3 };
    },
    'PMAP': function () {
      const a = this.args(); const fv = a[0].f, fn = a[1].f;
      return { f: vm => vm.pmap(fv(vm), toInt(fn(vm))), t: 's', c: 3 };
    },
    'LOC': function () { const a = this.args(); const fa = a[0].f; return { f: vm => vm.fileLoc(toInt(fa(vm))), t: 'l', c: 2 }; },
    'SEEK': function () { const a = this.args(); const fa = a[0].f; return { f: vm => vm.fileSeekPos(toInt(fa(vm))), t: 'l', c: 2 }; },
    'FILEATTR': function () { const a = this.args(); const fa = a[0].f; return { f: vm => ({ I: 1, O: 2, R: 4, A: 8, B: 32 })[vm.fileAny(toInt(fa(vm))).mode], t: 'l', c: 2 }; },
    'MKI$': pure('$', 1, x => packNum(num(x), 'i'), 1, 1),
    'MKL$': pure('$', 1, x => packNum(num(x), 'l'), 1, 1),
    'MKS$': pure('$', 1, x => packNum(num(x), 's'), 1, 1),
    'MKD$': pure('$', 1, x => packNum(num(x), 'd'), 1, 1),
    'CVI': pure('i', 1, s => { if (str(s).length < 2) throw new BasicError(5); return unpackNum(s, 0, 'i'); }, 1, 1),
    'CVL': pure('l', 1, s => { if (str(s).length < 4) throw new BasicError(5); return unpackNum(s, 0, 'l'); }, 1, 1),
    'CVS': pure('s', 1, s => { if (str(s).length < 4) throw new BasicError(5); return unpackNum(s, 0, 's'); }, 1, 1),
    'CVD': pure('d', 1, s => { if (str(s).length < 8) throw new BasicError(5); return unpackNum(s, 0, 'd'); }, 1, 1),
    'INPUT$': function () {
      this.expectOp('(');
      const n = this.numExpr();
      if (this.acceptOp(',')) {
        this.acceptOp('#');
        const fnum = this.numExpr(); this.expectOp(')');
        const fn2 = n.f, ff = fnum.f;
        return { f: vm => vm.fileReadChars(toInt(ff(vm)), toInt(fn2(vm))), t: '$', c: 3 };
      }
      this.expectOp(')');
      const fn = n.f;
      return { f: vm => vm.inputChars(toInt(fn(vm))), t: '$', c: 2 };
    },
    'VARPTR$': function () {
      this.expectOp('(');
      const t = this.next();
      if (!t || t.t !== 'word') this.err('Expected: variable');
      let ref;
      ref = this.reference(t, false).ref;
      this.expectOp(')');
      const tc = { i: 2, l: 20, s: 4, d: 8, $: 3 }[this.varType(t)];
      return { f: vm => vm.varptr(ref(vm), tc), t: '$', c: 2 };
    },
    'VARPTR': function () { return varAddr.call(this, false); },
    'VARSEG': function () { return varAddr.call(this, true); },
    'SADD': function () { this.args(); return this.konst(0, 'i'); },
    'POINT': function () {
      const a = this.args();
      if (a.length === 2) {
        const fx = a[0].f, fy = a[1].f;
        return { f: vm => { const s = vm.screen; return s.point(Math.round(s.px(fx(vm))), Math.round(s.py(fy(vm)))); }, t: 'i', c: 2 };
      }
      const fn = a[0].f;
      return { f: vm => { const n = toInt(fn(vm)), s = vm.screen; return n === 0 || n === 2 ? s.px(s.lastX) : s.py(s.lastY); }, t: 's', c: 2 };
    },
    'EOF': function () { const a = this.args(); const fa = a[0].f; return { f: vm => vm.fileEof(toInt(fa(vm))) ? -1 : 0, t: 'i', c: 2 }; },
    'LOF': function () { const a = this.args(); const fa = a[0].f; return { f: vm => vm.fileAny(toInt(fa(vm))).length(), t: 'l', c: 2 }; },
    'FREEFILE': noArgs('i', 1, vm => { let i = 1; while (vm.files.has(i)) i++; return i; }),
    'LBOUND': function () { return arrBound.call(this, 0); },
    'UBOUND': function () { return arrBound.call(this, 1); },
    'ENVIRON$': pure('$', 1, () => '', 1, 1),
    'COMMAND$': noArgs('$', 1, () => '')
  };
  // VARPTR / VARSEG: arrays get a pseudo segment so PEEK, POKE, BLOAD and BSAVE reach their bytes
  function varAddr(isSeg) {
    this.expectOp('(');
    const tok = this.next();
    if (!tok || tok.t !== 'word') this.err('Expected: variable');
    const lv = this.reference(tok, false);
    this.expectOp(')');
    if (!lv.at) return this.konst(0, 'i');
    const at = lv.at;
    return {
      f: vm => { const { a, i } = at(vm); return isSeg ? vm.segForArray(a) : i * elemSize(a.type); },
      t: 'l', c: 2
    };
  }
  function arrBound(which) {
    this.expectOp('(');
    const t = this.next();
    const { cell, t: at, maker } = this.arraySlot(t);
    let d = null;
    if (this.acceptOp(',')) d = this.numExpr().f;
    this.expectOp(')');
    const base = this.optionBase;
    return {
      f: vm => {
        const c = cell(vm);
        const a = c.v || vm.autoDim(c, 1, at, base, maker);
        const k = d ? toInt(d(vm)) - 1 : 0;
        if (k < 0 || k >= a.dims.length) throw new BasicError(9);
        return a.dims[k][which];
      }, t: 'i', c: 1
    };
  }

  // PRINT USING (numeric #, ., comma, +, -, $$, **; string &, !, \  \)
  function formatUsing(fmt, vals) {
    let out = '', vi = 0, i = 0, any = false;
    const nextVal = () => { if (vi >= vals.length) return undefined; any = true; return vals[vi++]; };
    while (i < fmt.length) {
      const c = fmt[i];
      if (c === '_') { out += fmt[i + 1] || ''; i += 2; continue; }
      if (c === '&' || c === '!' || c === '\\') {
        let w;
        if (c === '&') { w = -1; i++; } else if (c === '!') { w = 1; i++; }
        else { let j = i + 1; while (fmt[j] === ' ') j++; if (fmt[j] !== '\\') { out += c; i++; continue; } w = j - i + 1; i = j + 1; }
        const v = nextVal(); if (v === undefined) break;
        if (typeof v !== 'string') throw new BasicError(13);
        out += w < 0 ? v : (v + ' '.repeat(w)).slice(0, w);
        continue;
      }
      const m = /^(\+?)(\*\*\$?|\$\$)?([#,]*)(\.#*)?(\^\^\^\^)?([+-]?)/.exec(fmt.slice(i));
      if (m && (m[3].indexOf('#') >= 0 || m[2] || (m[4] && m[4].length > 1))) {
        const v = nextVal(); if (v === undefined) break;
        if (typeof v !== 'number') throw new BasicError(13);
        const lead = m[1], star = m[2] && m[2][0] === '*', dollar = m[2] && m[2].indexOf('$') >= 0;
        const intPart = m[3], dec = m[4] ? m[4].length - 1 : -1, trail = m[6];
        const comma = intPart.indexOf(',') >= 0;
        let width = intPart.length + (m[2] ? m[2].length : 0) + (lead ? 1 : 0);
        let av = Math.abs(v);
        let s = dec >= 0 ? av.toFixed(dec) : String(Math.round(av));
        if (dec >= 0 && s.startsWith('0') && intPart.length === 0) s = s.slice(1);
        if (comma) { const [ip, fp] = s.split('.'); s = ip.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (fp !== undefined ? '.' + fp : ''); }
        if (dollar) s = '$' + s;
        const neg = v < 0;
        if (lead) s = (neg ? '-' : '+') + s;
        else if (neg && !trail) s = '-' + s;
        const totalW = width + (dec >= 0 ? dec + 1 : 0);
        if (s.length > totalW) s = '%' + s;
        else s = (star ? '*' : ' ').repeat(totalW - s.length) + s;
        if (trail === '-') s += neg ? '-' : ' ';
        else if (trail === '+') s += neg ? '-' : '+';
        out += s;
        i += m[0].length;
        continue;
      }
      out += c; i++;
      if (i >= fmt.length && vi < vals.length && any) i = 0;
    }
    return out;
  }

  // ====================================================================
  // Arrays
  // ====================================================================
  // byte size of a TYPE field (for LEN, GET # and PUT #)
  function fieldSize(types, f) {
    if (f.t[0] === 'R') { const td = types.get(f.t.slice(2)); return td ? td.fields.reduce((a, g) => a + fieldSize(types, g), 0) : 0; }
    return f.t === '$' ? (f.len || 0) : { i: 2, l: 4, s: 4, d: 8 }[f.t];
  }

  class BArray {
    constructor(type, dims, maker) {
      this.type = type; this.dims = dims;
      let size = 1;
      for (const [lo, hi] of dims) { if (hi < lo) throw new BasicError(9); size *= (hi - lo + 1); }
      if (size > 1000000) throw new BasicError(7);
      if (maker) { this.data = new Array(size); for (let i = 0; i < size; i++) this.data[i] = maker(); }
      else this.data = type === '$' ? new Array(size).fill('') : new Float64Array(size);
      this.images = null;
    }
    index1(i) {
      i = cint(i);
      const [lo, hi] = this.dims[0];
      if (this.dims.length !== 1 || i < lo || i > hi) throw new BasicError(9);
      return i - lo;
    }
    indexN(idx) {
      if (idx.length !== this.dims.length) throw new BasicError(9);
      let off = 0;
      for (let k = 0; k < idx.length; k++) {
        const [lo, hi] = this.dims[k];
        const i = cint(idx[k]);
        if (i < lo || i > hi) throw new BasicError(9);
        off = off * (hi - lo + 1) + (i - lo);
      }
      return off;
    }
  }

  // ====================================================================
  // Virtual files (in memory, per page session)
  // ====================================================================
  // ---------- binary packing (MKI$/CVI, GET #/PUT #, sprites in arrays) ----------
  const scratch = new DataView(new ArrayBuffer(8));
  const NUMSIZE = { i: 2, l: 4, s: 4, d: 8 };
  function elemSize(t) { return NUMSIZE[t] || 4; }
  function packNum(v, t) {
    switch (t) {
      case 'i': scratch.setInt16(0, toInt(v), true); break;
      case 'l': scratch.setInt32(0, toLong(v), true); break;
      case 's': scratch.setFloat32(0, v, true); break;
      case 'd': scratch.setFloat64(0, v, true); break;
    }
    let s = '';
    for (let i = 0; i < NUMSIZE[t]; i++) s += String.fromCharCode(scratch.getUint8(i));
    return s;
  }
  function unpackNum(s, off, t) {
    for (let i = 0; i < NUMSIZE[t]; i++) scratch.setUint8(i, off + i < s.length ? s.charCodeAt(off + i) & 255 : 0);
    switch (t) {
      case 'i': return scratch.getInt16(0, true);
      case 'l': return scratch.getInt32(0, true);
      case 's': return scratch.getFloat32(0, true);
      default: return scratch.getFloat64(0, true);
    }
  }
  function packValue(v, t, len, types) {
    if (t[0] === 'R') { const td = types.get(t.slice(2)); return td.fields.map(f => packValue(v[f.name], f.t, f.len, types)).join(''); }
    if (t === '$') return len ? fixStr(v, len) : v;
    return packNum(v, t);
  }
  function valueSize(v, t, len, types) {
    if (t[0] === 'R') return fieldSize(types, { t });
    if (t === '$') return len || v.length;
    return NUMSIZE[t];
  }
  function unpackValue(s, off, t, len, types, strLen) {
    if (t[0] === 'R') {
      const td = types.get(t.slice(2)), o = {};
      let p = off;
      for (const f of td.fields) { o[f.name] = unpackValue(s, p, f.t, f.len, types); p += fieldSize(types, f); }
      return o;
    }
    if (t === '$') { const n = len || strLen || 0; const r = s.substr(off, n); return r.length < n ? r + '\0'.repeat(n - r.length) : r; }
    return unpackNum(s, off, t);
  }
  // bytes of a numeric array, starting at element i (arrays hold sprite data and BLOADed files)
  function arrayGetBytes(a, i, n) {
    const size = elemSize(a.type), out = new Uint8Array(n);
    if (a.type === '$' || a.type[0] === 'R') throw new BasicError(13);
    for (let k = 0; k < n; k++) {
      const e = i + Math.floor(k / size), b = k % size;
      if (e >= a.data.length) throw new BasicError(5);
      if (b === 0) { const s = packNum(a.type === 'i' || a.type === 'l' ? wrapInt(a.data[e], a.type) : a.data[e], a.type); for (let j = 0; j < size; j++) scratch.setUint8(j, s.charCodeAt(j)); }
      out[k] = scratch.getUint8(b);
    }
    return out;
  }
  function arraySetBytes(a, i, bytes, byteOff) {
    const size = elemSize(a.type);
    if (a.type === '$' || a.type[0] === 'R') throw new BasicError(13);
    byteOff = byteOff || 0;
    let k = 0;
    while (k < bytes.length) {
      const pos = byteOff + k, e = i + Math.floor(pos / size), b = pos % size;
      if (e >= a.data.length) throw new BasicError(5);
      const cur = packNum(a.type === 'i' || a.type === 'l' ? wrapInt(a.data[e], a.type) : a.data[e], a.type);
      let s = '';
      for (let j = 0; j < size; j++) {
        const src = pos - b + j - byteOff;
        s += (j >= b && src < bytes.length) ? String.fromCharCode(bytes[src]) : cur[j];
      }
      a.data[e] = unpackNum(s, 0, a.type);
      k += size - b;
    }
    a.images = null;
  }
  function wrapInt(v, t) {
    v = Math.round(v);
    if (t === 'i') { v = ((v % 65536) + 65536) % 65536; return v > 32767 ? v - 65536 : v; }
    return v | 0;
  }
  // QBasic's GET/PUT image layout: 2 words (width in bits per plane, height), then rows
  function imageLayout(mode) {
    if (mode === 13) return { bpp: 8, planes: 1 };
    if (mode === 1) return { bpp: 2, planes: 1 };
    if (mode === 2 || mode === 11) return { bpp: 1, planes: 1 };
    return { bpp: 1, planes: 4 };
  }
  function encodeImage(img, mode) {
    const { bpp, planes } = imageLayout(mode);
    const rowBytes = Math.ceil(img.w * bpp / 8);
    const out = new Uint8Array(4 + rowBytes * planes * img.h);
    const wbits = img.w * bpp;
    out[0] = wbits & 255; out[1] = wbits >> 8; out[2] = img.h & 255; out[3] = img.h >> 8;
    let o = 4;
    for (let y = 0; y < img.h; y++) {
      for (let p = 0; p < planes; p++) {
        for (let x = 0; x < img.w; x++) {
          const v = img.data[y * img.w + x];
          if (bpp === 8) out[o + x] = v;
          else if (planes === 4) { if ((v >> p) & 1) out[o + (x >> 3)] |= 0x80 >> (x & 7); }
          else { const bit = x * bpp; out[o + (bit >> 3)] |= (v & ((1 << bpp) - 1)) << (8 - bpp - (bit & 7)); }
        }
        o += rowBytes;
      }
    }
    return out;
  }
  function decodeImage(bytes, mode, readMore) {
    const { bpp, planes } = imageLayout(mode);
    const w = Math.floor((bytes[0] | (bytes[1] << 8)) / bpp), h = bytes[2] | (bytes[3] << 8);
    if (w < 1 || h < 1) throw new BasicError(5);
    const rowBytes = Math.ceil(w * bpp / 8);
    const all = readMore(4 + rowBytes * planes * h);
    const data = new Uint8Array(w * h);
    let o = 4;
    for (let y = 0; y < h; y++) {
      for (let p = 0; p < planes; p++) {
        for (let x = 0; x < w; x++) {
          if (bpp === 8) data[y * w + x] = all[o + x];
          else if (planes === 4) { if (all[o + (x >> 3)] & (0x80 >> (x & 7))) data[y * w + x] |= 1 << p; }
          else { const bit = x * bpp; data[y * w + x] = (all[o + (bit >> 3)] >> (8 - bpp - (bit & 7))) & ((1 << bpp) - 1); }
        }
        o += rowBytes;
      }
    }
    return { w, h, data };
  }

  class VFile {
    constructor(name, mode, store, recLen) {
      this.name = name; this.mode = mode; this.store = store;
      if (mode === 'O') store.set(name, '');
      else if (!store.has(name)) store.set(name, '');
      this.data = store.get(name);
      this.pos = 0; this.col = 1; this.width = 0;
      if (mode === 'A') this.pos = this.data.length;
      this.recLen = recLen || 128; this.fields = null; this.lastRec = 0; this.eofFlag = false;
    }
    writeAt(pos, s) {
      if (pos > this.data.length) this.data += '\0'.repeat(pos - this.data.length);
      this.data = this.data.slice(0, pos) + s + this.data.slice(pos + s.length);
      this.store.set(this.name, this.data);
    }
    read(n) { const s = this.data.substr(this.pos, n); this.pos += s.length; return s; }
    write(s) {
      this.data += s;
      const nl = s.lastIndexOf('\n');
      this.col = nl >= 0 ? s.length - nl : this.col + s.length;
      this.store.set(this.name, this.data);
    }
    newline() { this.write('\r\n'); this.col = 1; }
    eof() { return this.pos >= this.data.length; }
    length() { return this.data.length; }
    readLine() {
      if (this.eof()) throw new BasicError(62);
      let j = this.data.indexOf('\n', this.pos);
      if (j < 0) j = this.data.length;
      const line = this.data.slice(this.pos, j).replace(/\r$/, '');
      this.pos = j + 1;
      return line;
    }
    readField(isStr) {
      while (this.pos < this.data.length && /[ \r\n]/.test(this.data[this.pos])) this.pos++;
      if (this.eof()) throw new BasicError(62);
      let s = '';
      if (isStr && this.data[this.pos] === '"') {
        const j = this.data.indexOf('"', this.pos + 1);
        s = this.data.slice(this.pos + 1, j < 0 ? undefined : j);
        this.pos = j < 0 ? this.data.length : j + 1;
      } else {
        while (this.pos < this.data.length && !/[,\r\n]/.test(this.data[this.pos])) s += this.data[this.pos++];
        s = s.trim();
      }
      while (this.pos < this.data.length && this.data[this.pos] === ' ') this.pos++;
      if (this.data[this.pos] === ',') this.pos++;
      return s;
    }
  }

  // ====================================================================
  // Keyboard mapping (browser KeyboardEvent.code -> PC scan code)
  // ====================================================================
  const SCAN = {
    Escape: 1, Digit1: 2, Digit2: 3, Digit3: 4, Digit4: 5, Digit5: 6, Digit6: 7, Digit7: 8, Digit8: 9, Digit9: 10, Digit0: 11,
    Minus: 12, Equal: 13, Backspace: 14, Tab: 15, KeyQ: 16, KeyW: 17, KeyE: 18, KeyR: 19, KeyT: 20, KeyY: 21, KeyU: 22,
    KeyI: 23, KeyO: 24, KeyP: 25, BracketLeft: 26, BracketRight: 27, Enter: 28, ControlLeft: 29, KeyA: 30, KeyS: 31,
    KeyD: 32, KeyF: 33, KeyG: 34, KeyH: 35, KeyJ: 36, KeyK: 37, KeyL: 38, Semicolon: 39, Quote: 40, Backquote: 41,
    ShiftLeft: 42, Backslash: 43, KeyZ: 44, KeyX: 45, KeyC: 46, KeyV: 47, KeyB: 48, KeyN: 49, KeyM: 50, Comma: 51,
    Period: 52, Slash: 53, ShiftRight: 54, NumpadMultiply: 55, AltLeft: 56, Space: 57, CapsLock: 58,
    F1: 59, F2: 60, F3: 61, F4: 62, F5: 63, F6: 64, F7: 65, F8: 66, F9: 67, F10: 68, NumLock: 69, ScrollLock: 70,
    Numpad7: 71, Numpad8: 72, Numpad9: 73, NumpadSubtract: 74, Numpad4: 75, Numpad5: 76, Numpad6: 77, NumpadAdd: 78,
    Numpad1: 79, Numpad2: 80, Numpad3: 81, Numpad0: 82, NumpadDecimal: 83, F11: 87, F12: 88,
    Home: 71, ArrowUp: 72, PageUp: 73, ArrowLeft: 75, ArrowRight: 77, End: 79, ArrowDown: 80, PageDown: 81,
    Insert: 82, Delete: 83, NumpadEnter: 28, NumpadDivide: 53, ControlRight: 29, AltRight: 56
  };
  const JOY_BUTTON = { Space: 0, ControlLeft: 0, Enter: 1, AltLeft: 1, ControlRight: 2, AltRight: 3 };
  const ARROW_TRAP = { ArrowUp: 11, Numpad8: 11, ArrowLeft: 12, Numpad4: 12, ArrowRight: 13, Numpad6: 13, ArrowDown: 14, Numpad2: 14 };
  const NAV_EXT = { Home: 71, ArrowUp: 72, PageUp: 73, ArrowLeft: 75, ArrowRight: 77, End: 79, ArrowDown: 80, PageDown: 81, Insert: 82, Delete: 83, Clear: 76 };
  const UNI_TO_437 = (() => {
    const m = new Map();
    const hi = 'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■ ';
    for (let i = 0; i < hi.length; i++) m.set(hi[i], 128 + i);
    return m;
  })();

  function keyInfo(e) {
    // e: {code, key, shift, ctrl, alt, numLock, capsLock}
    const scan = SCAN[e.code] || 0;
    const ext = sc => '\0' + String.fromCharCode(sc);
    let s = '';
    const fkey = /^F(\d+)$/.exec(e.code);
    if (fkey) {
      const n = +fkey[1];
      if (n <= 10) s = ext((e.alt ? 104 : e.ctrl ? 94 : e.shift ? 84 : 59) + n - 1);
      else s = ext((e.alt ? 139 : e.ctrl ? 137 : e.shift ? 135 : 133) + n - 11);
    } else if (e.key === 'Enter') s = '\r';
    else if (e.key === 'Escape') s = '\x1b';
    else if (e.key === 'Backspace') s = '\b';
    else if (e.key === 'Tab') s = e.shift ? ext(15) : '\t';
    else if (NAV_EXT[e.key] !== undefined) {
      let sc = NAV_EXT[e.key];
      if (e.ctrl) sc = { 75: 115, 77: 116, 79: 117, 81: 118, 71: 119, 73: 132 }[sc] || sc;
      s = ext(sc);
    } else if (e.key && e.key.length === 1) {
      let ch = e.key;
      if (e.alt && scan) s = ext(scan);
      else if (e.ctrl && /^[a-z]$/i.test(ch)) s = String.fromCharCode(ch.toUpperCase().charCodeAt(0) - 64);
      else if (!e.ctrl) {
        const code = ch.charCodeAt(0);
        if (code < 128) s = ch;
        else if (UNI_TO_437.has(ch)) s = String.fromCharCode(UNI_TO_437.get(ch));
      }
    }
    return { scan, str: s };
  }

  // ====================================================================
  // Machine: runs compiled programs
  // ====================================================================
  const DEFAULT_STACK = 2048, STACK_OVERHEAD = 300;
  const DATE_BASE = Date.now() - performance.now();     // wall clock = DATE_BASE + performance.now()

  class Machine {
    constructor(opts) {
      opts = opts || {};
      this.sources = opts.files || {};          // name -> source text
      this.onStatus = opts.onStatus || (() => {});
      this.screen = new QB.Screen();
      this.sound = new QB.Sound();
      this.screen.onBeep = () => { this.sound.beep(); };
      this.store = new Map();                   // virtual disk for OPEN
      this.speed = 100000;                      // work units per second
      this.status = 'idle';
      this.compiled = new Map();
      this.clockOffset = 0;
      this.virtualCaps = null;
      this.realCaps = false; this.realNum = true;
      this.mem = new Map();
      this.seed = 0x50000;
      this.lastRnd = 0;
      this.stackSize = DEFAULT_STACK;
      const self = this;
      this.screenOut = {
        get col() { return self.screen.col; },
        get width() { return self.screen.cols; },
        write(s) { self.screen.write(s); },
        newline() { self.screen.newline(); }
      };
      this.varptrs = [];
      this.kbuf = [];
      this.held = new Set(); this.port60 = 0; this.strigLatch = [false, false, false, false];
      this.dacW = 0; this.dacR = 0; this.dacC = 0; this.dacTmp = [0, 0, 0];
      this.pit = 0; this.pitLow = null; this.port61 = 0;
      this.arraySegs = []; this.tickNow = 0; this.budgetLive = 0;
    }

    // ---------- program loading ----------
    sourceFor(name) {
      let n = name.trim().toUpperCase().replace(/^.*[\\/:]/, '');
      if (n.indexOf('.') < 0) n += '.BAS';
      return { name: n, src: this.sources[n] };
    }
    compileFile(name) {
      const { name: n, src } = this.sourceFor(name);
      if (src == null) return null;
      let prog = this.compiled.get(n);
      if (!prog) { prog = new Compiler(src, n).compile(); this.compiled.set(n, prog); }
      return prog;
    }
    start(name) {
      this.stop();
      this.screen.setMode(0, true);
      this.sound.stopAll(); this.sound.resetPlay();
      this.kbuf = [];
      this.virtualCaps = null;
      this.stackSize = DEFAULT_STACK;
      this.clockOffset = 0;
      this.files = new Map();
      this.pendingFile = this.sourceFor(name).name;   // so a compile error names the file
      try {
        const prog = this.compileFile(name);
        if (!prog) { const e = new BasicError(53); e.missing = this.pendingFile; throw e; }
        this.enter(prog, true);
      } catch (e) {
        this.fail(e);
        this.pendingFile = null;
        return;
      }
      this.pendingFile = null;
      this.setStatus('running');
    }
    enter(prog, closeFiles) {
      this.prog = prog;
      this.code = prog.code;
      this.pc = 0;
      this.moduleScope = prog.module.newScope();
      this.scope = this.moduleScope;
      this.stack = []; this.stackUsed = 0;
      this.wait = null;
      this.budget = 0; this.xcost = 0;
      this.eventFlag = false;
      this.keyTraps = [];
      for (let i = 0; i <= 31; i++) this.keyTraps.push({ state: 'off', handler: null, pending: false, def: null });
      this.timerTrap = { state: 'off', handler: null, pending: false, interval: 0, next: 0 };
      this.defSeg = null;
      this.drawState = { angle: 0, scale: 4 };
      this.dataPtr = 0;
      this.errHandler = null; this.inErr = null; this.errCode = 0; this.erl = 0;
      if (closeFiles || !this.files) this.files = new Map();
      this.varptrs = [];
      this.currentFile = prog.fileName;
      this.onStatus('file', prog.fileName);
    }
    stop() {
      if (this.status === 'running') this.setStatus('stopped');
      this.sound.stopAll();
    }
    setStatus(s, info) { this.status = s; this.onStatus(s, info); }
    fail(e) {
      this.sound.stopAll();
      if (e instanceof CompileError) {
        this.setStatus('error', { kind: 'compile', message: e.message, line: e.line, file: this.pendingFile || this.currentFile });
      } else if (e instanceof BasicError) {
        const ins = this.curIns;
        this.setStatus('error', { kind: 'runtime', message: e.message, code: e.code, missing: e.missing, line: ins ? ins.line : null, file: this.currentFile });
      } else {
        console.error(e);
        this.setStatus('error', { kind: 'internal', message: 'Internal error: ' + (e && e.message), line: this.curIns ? this.curIns.line : null, file: this.currentFile });
      }
    }

    // ---------- main loop ----------
    tick(now) {
      if (this.status !== 'running') { this.lastTick = now; return; }
      let dt = now - (this.lastTick || now);
      this.lastTick = now;
      if (dt > 100) dt = 100;
      this.tickNow = now;
      if (this.timerTrap.state !== 'off' && this.timerTrap.handler != null && this.timerTrap.interval > 0) {
        const t = this.timerTrap;
        if (now >= t.next) { t.pending = true; t.next = now + t.interval * 1000; if (t.state === 'on') this.eventFlag = true; }
      }
      if (this.wait && !this.checkWait(now)) { this.budget = 0; return; }
      if (this.speed === Infinity) this.budget = Infinity;
      else { this.budget += dt * this.speed / 1000; if (this.budget > this.speed / 10) this.budget = this.speed / 10; }
      const deadline = performance.now() + 14;
      try {
        const code = this.code;
        while (this.budget > 0 && this.status === 'running' && !this.wait) {
          let budget = this.budget;
          for (let k = 0; k < 4000 && budget > 0; k++) {
            const at = this.pc;
            const ins = code[this.pc++];
            this.curIns = ins;
            this.budgetLive = budget;
            try {
              ins.exec(this);
            } catch (e) {
              if (e === NEED_KEY) { this.pc = at; this.wait = { type: 'key' }; break; }
              if (e instanceof BasicError && this.errHandler != null && !this.inErr) { this.trapError(e, at); budget -= ins.cost; continue; }
              throw e;
            }
            budget -= ins.cost + this.xcost; this.xcost = 0;
            if (this.eventFlag) this.dispatchEvents();
            if (this.wait || this.status !== 'running') break;
          }
          this.budget = budget;
          if (performance.now() > deadline) { if (this.speed === Infinity) this.budget = 0; break; }
        }
      } catch (e) {
        if (e && e.chain) return this.doChain(e);
        this.fail(e);
      }
      if (this.status === 'running' && this.wait) this.checkWait(performance.now());
    }
    checkWait(now) {
      const w = this.wait;
      switch (w.type) {
        case 'time': if (now >= w.until) { this.wait = null; return true; } return false;
        case 'sleep':
          if (now >= w.until || this.kbuf.length > w.kcount || this.eventReady()) { this.wait = null; return true; }
          return false;
        case 'key': if (this.kbuf.length) { this.wait = null; return true; } return false;
        case 'input': return this.pumpInput();
        case 'end':
          if (this.kbuf.length) { this.kbuf = []; this.wait = null; this.setStatus('ended'); }
          return false;
      }
      return true;
    }
    waitSound(endMs) { const now = performance.now(); if (endMs > now + 1) this.wait = { type: 'time', until: endMs }; }
    sleep(sec) {
      if (this.kbuf.length) return;               // a waiting key ends SLEEP at once
      this.wait = { type: 'sleep', until: sec > 0 ? performance.now() + sec * 1000 : Infinity, kcount: this.kbuf.length };
    }
    doEnd() {
      this.sound.play.background = true;
      const s = this.screen;
      s.locate(s.rows, 1);
      const fg = s.fg; s.fg = s.isText ? 7 : s.maxColor === 255 ? 15 : s.maxColor;
      s.write('Press any key to continue');
      s.fg = fg;
      this.kbuf = [];
      this.wait = { type: 'end' };
    }
    doSystem() { this.sound.stopAll(); this.setStatus('ended', { system: true }); }
    chain(name, isRun, startPc) {
      throw { chain: true, name, isRun, startPc };
    }
    doChain(sig) {
      const name = sig.name == null ? this.currentFile : sig.name;
      let prog;
      try {
        this.pendingFile = this.sourceFor(name).name;
        prog = this.compileFile(name);
        this.pendingFile = null;
      } catch (e) { this.fail(e); this.pendingFile = null; return; }
      if (!prog) { const e = new BasicError(53); e.missing = this.sourceFor(name).name; this.fail(e); return; }
      this.sound.play.background = this.sound.play.background && !sig.isRun;
      this.enter(prog, sig.isRun);
      if (sig.startPc != null) this.pc = sig.startPc;
    }
    clear(stack) {
      if (stack != null) {
        if (stack < 0) throw new BasicError(5);
        this.stackSize = Math.max(stack, 512);
      }
      this.moduleScope = this.prog.module.newScope();
      this.scope = this.moduleScope;
      this.stack = []; this.stackUsed = 0;
      this.files = new Map();
    }

    // ---------- GOSUB / SUB stack ----------
    pushFrame(f) {
      this.stackUsed += f.bytes;
      if (this.stackUsed + STACK_OVERHEAD > this.stackSize) { this.stackUsed -= f.bytes; throw new BasicError(28); }
      this.stack.push(f);
    }
    gosub(target) {
      this.pushFrame({ kind: 'gosub', ret: this.pc, scope: this.scope, bytes: 8 });
      this.pc = target;
    }
    doReturn() {
      const f = this.stack[this.stack.length - 1];
      if (!f || f.kind === 'sub' || f.kind === 'func') throw new BasicError(3);
      this.stack.pop();
      this.stackUsed -= f.bytes;
      this.pc = f.ret; this.scope = f.scope;
      if (f.kind === 'trap') {
        const t = f.trap;
        if (t.state === 'stop') { t.state = 'on'; if (t.pending) this.eventFlag = true; }
      }
    }
    bindArgs(pr, argNodes) {
      if (pr.params.length !== argNodes.length) throw new BasicError(5, 'Argument-count mismatch');
      const cells = new Array(argNodes.length);
      for (let i = 0; i < argNodes.length; i++) {
        const a = argNodes[i], p = pr.params[i];
        if (a.val) { const v = a.val(this); cells[i] = { v: p.co ? p.co(v) : v }; }
        else cells[i] = a.ref(this);
      }
      return cells;
    }
    callSub(pr, cells) { this.enterProc(pr, cells, { kind: 'sub' }); }
    callFunc(pr, cells, tmp) { this.enterProc(pr, cells, { kind: 'func', tmp }); }
    enterProc(pr, cells, f) {
      let sc;
      if (pr.isStatic) { if (!pr.staticScope) pr.staticScope = pr.newScope(); sc = pr.staticScope; }
      else sc = pr.newScope();
      for (let i = 0; i < pr.params.length; i++) sc[pr.params[i].slot] = cells[i];
      if (pr.isFunc) sc[pr.retSlot] = { v: initialValue(pr.retType, pr.types) };
      f.ret = this.pc; f.scope = this.scope; f.pr = pr;
      f.bytes = 24 + 4 * pr.params.length + pr.localBytes;
      this.pushFrame(f);
      this.scope = sc;
      this.pc = pr.entry;
    }
    subReturn() {
      while (this.stack.length) {
        const f = this.stack.pop();
        this.stackUsed -= f.bytes;
        if (f.kind === 'sub' || f.kind === 'func') {
          if (f.kind === 'func') { const v = this.scope[f.pr.retSlot].v; f.scope[f.tmp].v = v; }
          this.pc = f.ret; this.scope = f.scope;
          return;
        }
      }
      throw new BasicError(3);
    }
    // ON ERROR GOTO / RESUME
    setErrorHandler(pc) {
      if (pc == null && this.inErr) { const e = new BasicError(this.errCode); this.inErr = null; throw e; }
      this.errHandler = pc;
    }
    trapError(e, at) {
      this.errCode = e.code; this.erl = this.code[at] ? this.code[at].erl : 0;
      this.inErr = { at, scope: this.scope };
      this.scope = this.moduleScope;
      this.pc = this.errHandler;
    }
    resume(how, target) {
      const r = this.inErr;
      if (!r) throw new BasicError(20);
      this.inErr = null;
      if (how === 'label') { this.pc = target; this.scope = this.moduleScope; return; }
      this.scope = r.scope;
      this.pc = how === 'next' ? r.at + 1 : r.at;
    }
    fre(arg) {
      if (typeof arg === 'string') return 41000;
      const n = Math.round(arg);
      if (n === -2) return Math.max(0, this.stackSize - STACK_OVERHEAD - this.stackUsed);
      if (n === -1) return 280000;
      return 41000;
    }
    autoDim(cell, n, t, base, maker) {
      const a = new BArray(t, new Array(n).fill(0).map(() => [base, 10]), maker);
      cell.v = a;
      return a;
    }

    // ---------- event traps ----------
    setKeyHandler(n, handler) {
      n = toInt(n);
      if (!this.validKey(n)) throw new BasicError(5);
      this.keyTraps[n].handler = handler;
    }
    validKey(n) { return (n >= 1 && n <= 25) || n === 30 || n === 31; }
    setKeyState(n, state) {
      if (n === 0) { for (let i = 1; i <= 31; i++) if (this.validKey(i)) this.setOneKey(i, state); return; }
      if (!this.validKey(n)) throw new BasicError(5);
      this.setOneKey(n, state);
    }
    setOneKey(n, state) {
      const t = this.keyTraps[n];
      t.state = state;
      if (state === 'off') t.pending = false;
      if (state === 'on' && t.pending) this.eventFlag = true;
    }
    defineKey(n, s) {
      if (n >= 1 && n <= 10) return;           // soft-key text: not displayed
      if ((n >= 15 && n <= 25)) {
        if (s.length !== 2) throw new BasicError(5);
        this.keyTraps[n].def = { flags: s.charCodeAt(0), scan: s.charCodeAt(1) };
        return;
      }
      if (n === 30 || n === 31) return;
      throw new BasicError(5);
    }
    setTimerHandler(sec, handler) {
      if (sec < 1 || sec > 86400) throw new BasicError(5);
      this.timerTrap.interval = sec; this.timerTrap.handler = handler;
      this.timerTrap.next = performance.now() + sec * 1000;
    }
    setTimerState(state) {
      const t = this.timerTrap;
      if (state === 'on' && t.state === 'off') t.next = performance.now() + t.interval * 1000;
      t.state = state;
      if (state === 'off') t.pending = false;
      if (state === 'on' && t.pending) this.eventFlag = true;
    }
    eventReady() {
      const t = this.timerTrap;
      if (t.pending && t.state === 'on' && t.handler != null) return true;
      for (let i = 1; i <= 31; i++) { const k = this.keyTraps[i]; if (k.pending && k.state === 'on' && k.handler != null) return true; }
      return false;
    }
    dispatchEvents() {
      this.eventFlag = false;
      let fire = null;
      const t = this.timerTrap;
      if (t.pending && t.state === 'on' && t.handler != null) fire = t;
      else {
        for (let i = 1; i <= 31; i++) {
          const k = this.keyTraps[i];
          if (k.pending && k.state === 'on' && k.handler != null) { fire = k; break; }
        }
      }
      if (!fire) return;
      fire.pending = false;
      fire.state = 'stop';
      this.pushFrame({ kind: 'trap', ret: this.pc, scope: this.scope, bytes: 8, trap: fire });
      this.scope = this.moduleScope;
      this.pc = fire.handler;
      if (this.eventReady()) this.eventFlag = true;
    }

    // ---------- keyboard ----------
    keyDown(e) {
      // e: {code, key, shift, ctrl, alt, numLock, capsLock}
      if (this.status !== 'running') return false;
      if (typeof e.capsLock === 'boolean') this.realCaps = e.capsLock;
      if (typeof e.numLock === 'boolean') this.realNum = e.numLock;
      const caps = this.virtualCaps != null ? this.virtualCaps : this.realCaps;
      let key = e.key;
      if (key && key.length === 1 && /[a-z]/i.test(key) && !e.ctrl && !e.alt) {
        const upper = (!!e.shift) !== caps;
        key = upper ? key.toUpperCase() : key.toLowerCase();
      }
      const info = keyInfo(Object.assign({}, e, { key }));
      if (info.scan) this.port60 = info.scan;
      if (!this.held.has(e.code)) {
        this.held.add(e.code);
        const b = JOY_BUTTON[e.code];
        if (b != null) this.strigLatch[b] = true;
      }
      // trapping
      const trap = this.matchTrap(e, info.scan, caps);
      if (trap) {
        if (trap.state !== 'off' && trap.handler != null) {
          trap.pending = true;
          if (trap.state === 'on') this.eventFlag = true;
          this.wakeOnEvent();
          return true;
        }
      }
      if (!info.str) return !!info.scan;
      if (this.kbuf.length < 16) this.kbuf.push(info.str);
      return true;
    }
    wakeOnEvent() { /* SLEEP wakes via eventReady() in checkWait */ }
    keyUp(e) {
      this.held.delete(e.code);
      const sc = SCAN[e.code];
      if (sc) this.port60 = sc | 0x80;
    }
    // joystick on the keyboard: arrows (stick A), W A S D (stick B); Space/Ctrl and Enter/Alt are the buttons
    stick(n) {
      const h = this.held;
      const ax = (l, r) => h.has(l) ? 1 : h.has(r) ? 200 : 100;
      switch (n) {
        case 0: return ax('ArrowLeft', 'ArrowRight');
        case 1: return ax('ArrowUp', 'ArrowDown');
        case 2: return ax('KeyA', 'KeyD');
        case 3: return ax('KeyW', 'KeyS');
      }
      throw new BasicError(5);
    }
    strig(n) {
      if (n < 0 || n > 7) throw new BasicError(5);
      const b = n >> 1;                       // 0: A1, 1: B1, 2: A2, 3: B2
      const btn = [0, 2, 1, 3][b];
      if (n & 1) { for (const [code, k] of Object.entries(JOY_BUTTON)) if (k === btn && this.held.has(code)) return -1; return 0; }
      const v = this.strigLatch[btn]; this.strigLatch[btn] = false;
      return v ? -1 : 0;
    }
    matchTrap(e, scan, caps) {
      if (!scan) return null;
      // user-defined keys first (15-25)
      const cands = [];
      for (let n = 15; n <= 25; n++) {
        const t = this.keyTraps[n], d = t.def;
        if (!d || d.scan !== scan || t.handler == null || t.state === 'off') continue;
        const shift = (d.flags & 3) !== 0, ctrl = (d.flags & 4) !== 0, alt = (d.flags & 8) !== 0;
        if (shift !== !!e.shift || ctrl !== !!e.ctrl || alt !== !!e.alt) continue;
        cands.push({ t, exact: ((d.flags & 32) !== 0) === !!this.realNum && ((d.flags & 64) !== 0) === !!caps });
      }
      if (cands.length) { const ex = cands.find(c => c.exact); return (ex || cands[0]).t; }
      const fk = /^F(\d+)$/.exec(e.code);
      if (fk && !e.shift && !e.ctrl && !e.alt) {
        const n = +fk[1];
        const idx = n <= 10 ? n : (n === 11 ? 30 : n === 12 ? 31 : 0);
        if (idx) { const t = this.keyTraps[idx]; if (t.handler != null && t.state !== 'off') return t; }
      }
      const a = ARROW_TRAP[e.code];
      if (a) { const t = this.keyTraps[a]; if (t.handler != null && t.state !== 'off') return t; }
      return null;
    }
    inkey() {
      return this.kbuf.length ? this.kbuf.shift() : '';
    }
    inputChars(n) {
      if (n < 1 || n > 32767) throw new BasicError(5);
      let have = 0;
      for (const k of this.kbuf) have += k.length;
      if (have < n) throw NEED_KEY;
      let s = '';
      while (s.length < n) {
        const k = this.kbuf[0];
        const need = n - s.length;
        if (k.length <= need) { s += k; this.kbuf.shift(); } else { s += k.slice(0, need); this.kbuf[0] = k.slice(need); }
      }
      return s;
    }
    // INPUT / LINE INPUT
    beginInput(req) {
      this.screen.write(req.prompt);
      this.wait = { type: 'input', req, buf: '' };
      this.pumpInput();
    }
    pumpInput() {
      const w = this.wait, s = this.screen;
      while (this.kbuf.length) {
        const k = this.kbuf.shift();
        if (k === '\r') {
          const req = w.req;
          if (!req.line) {
            const parts = splitInput(w.buf);
            let ok = parts.length === req.lvs.length;
            const vals = [];
            if (ok) for (let i = 0; i < parts.length; i++) {
              const lv = req.lvs[i];
              if (lv.t === '$') vals.push(parts[i]);
              else {
                const t = parts[i].trim();
                if (t !== '' && !/^[+-]?(\d+\.?\d*|\.\d+)([EeDd][+-]?\d+)?[%&!#]?$|^&H[0-9A-F]+$|^&O?[0-7]+$/i.test(t)) { ok = false; break; }
                vals.push(valOf(t));
              }
            }
            if (!ok) {
              s.newline(); s.write('Redo from start'); s.newline(); s.write(req.prompt);
              w.buf = '';
              continue;
            }
            try { req.lvs.forEach((lv, i) => lv.set(this, vals[i])); } catch (e) {
              if (e instanceof BasicError && e.code === 6) { s.newline(); s.write('Overflow'); s.newline(); s.write(req.prompt); w.buf = ''; continue; }
              throw e;
            }
          } else req.lvs[0].set(this, w.buf);
          if (!req.noNewline) s.newline();
          this.wait = null;
          return true;
        }
        if (k === '\b') {
          if (w.buf.length) {
            w.buf = w.buf.slice(0, -1);
            if (s.col > 1) { s.col--; s.write(' '); s.col--; }
          }
          continue;
        }
        if (k === '\x1b') {
          while (w.buf.length) { w.buf = w.buf.slice(0, -1); if (s.col > 1) { s.col--; s.write(' '); s.col--; } }
          continue;
        }
        if (k.length === 1 && k.charCodeAt(0) >= 32 && w.buf.length < 255) { w.buf += k; s.write(k); }
      }
      return false;
    }
    wantsCursor() { return this.status === 'running' && this.wait && this.wait.type === 'input'; }

    // ---------- clock, random ----------
    nowDate() { return new Date(DATE_BASE + this.emuNow() + this.clockOffset); }
    // time as the emulated CPU sees it: real time minus the work still owed in this slice
    emuNow() {
      if (this.speed === Infinity || !this.tickNow) return performance.now();
      return this.tickNow - Math.max(0, this.budgetLive) * 1000 / this.speed;
    }
    timerValue() {
      const d = this.nowDate();
      const sec = d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds() + d.getMilliseconds() / 1000;
      return Math.fround(Math.floor(sec * 18.2065) / 18.2065);
    }
    dateStr() {
      const d = this.nowDate(), p = n => (n < 10 ? '0' : '') + n;
      return p(d.getMonth() + 1) + '-' + p(d.getDate()) + '-' + d.getFullYear();
    }
    timeStr() {
      const d = this.nowDate(), p = n => (n < 10 ? '0' : '') + n;
      return p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
    }
    setClock(which, s) {
      const cur = this.nowDate();
      let target = new Date(cur.getTime());
      if (which === 'DATE') {
        const m = /^(\d{1,2})[-/](\d{1,2})[-/](\d{2}|\d{4})$/.exec(s.trim());
        if (!m) throw new BasicError(5);
        let y = +m[3]; if (y < 100) y += 1900;
        if (y < 1980 || y > 2099) throw new BasicError(5);
        target.setFullYear(y, +m[1] - 1, +m[2]);
      } else {
        const m = /^(\d{1,2})(?::(\d{1,2}))?(?::(\d{1,2}))?$/.exec(s.trim());
        if (!m) throw new BasicError(5);
        target.setHours(+m[1], +(m[2] || 0), +(m[3] || 0), 0);
      }
      this.clockOffset += target.getTime() - cur.getTime();
    }
    rnd(n) {
      if (n === 0) return this.lastRnd;
      if (n < 0) {
        const f = new DataView(new ArrayBuffer(4)); f.setFloat32(0, n);
        const b = f.getUint32(0);
        this.seed = (b + (b >>> 24)) & 0xFFFFFF;
      }
      this.seed = (this.seed * 0xFD43FD + 0xC39EC3) % 0x1000000;
      return (this.lastRnd = Math.fround(this.seed / 0x1000000));
    }
    randomize(n) {
      const dv = new DataView(new ArrayBuffer(8)); dv.setFloat64(0, n);
      const hi = dv.getUint32(0);
      const x = ((hi >>> 16) ^ (hi & 0xFFFF)) & 0xFFFF;
      this.seed = (this.seed & 0xFF) | (x << 8);
    }

    // ---------- I/O ports (OUT / INP / WAIT) ----------
    out(port, v) {
      switch (port) {
        case 0x3C8: this.dacW = v; this.dacC = 0; break;
        case 0x3C7: this.dacR = v; this.dacC = 0; break;
        case 0x3C9:
          this.dacTmp[this.dacC++] = v & 63;
          if (this.dacC === 3) { this.screen.setDac(this.dacW, this.dacTmp.slice()); this.dacW = (this.dacW + 1) & 255; this.dacC = 0; }
          break;
        case 0x43: this.pitLow = null; break;
        case 0x42:
          if (this.pitLow == null) this.pitLow = v;
          else { this.pit = this.pitLow | (v << 8); this.pitLow = null; if ((this.port61 & 3) === 3) this.sound.speaker(1193182 / (this.pit || 65536)); }
          break;
        case 0x61:
          this.port61 = v;
          if ((v & 3) === 3) this.sound.speaker(1193182 / (this.pit || 65536)); else this.sound.speaker(0);
          break;
      }
    }
    inp(port) {
      switch (port) {
        case 0x60: return this.port60;
        case 0x61: return this.port61;
        case 0x201: return 0xF0 & ~((this.held.has('Space') || this.held.has('ControlLeft') ? 16 : 0) | (this.held.has('Enter') || this.held.has('AltLeft') ? 32 : 0));
        case 0x3C9: {
          const d = this.screen.getDac(this.dacR); const v = d[this.dacC++];
          if (this.dacC === 3) { this.dacC = 0; this.dacR = (this.dacR + 1) & 255; }
          return v;
        }
        case 0x3DA: {                            // bit 3: vertical retrace (70 Hz), bit 0: display enable
          const t = this.emuNow(), phase = t % (1000 / 70);
          return (phase < 1.0 ? 8 : 0) | ((Math.floor(t * 31.5) & 1));
        }
      }
      return 0xFF;
    }

    // ---------- memory (PEEK / POKE) ----------
    linear(addr) {
      const seg = this.defSeg == null ? 0x1234 : this.defSeg;   // default: BASIC data segment
      return seg * 16 + (addr & 0xFFFF);
    }
    kbdFlags() {
      const caps = this.virtualCaps != null ? this.virtualCaps : this.realCaps;
      return (this.realNum ? 32 : 0) | (caps ? 64 : 0);
    }
    segForArray(a) {
      let i = this.arraySegs.indexOf(a);
      if (i < 0) { i = this.arraySegs.length; this.arraySegs.push(a); }
      return 0x9000 - 0x100 * (i % 64);
    }
    arrayForSeg(seg) {
      for (let i = 0; i < this.arraySegs.length; i++) if (0x9000 - 0x100 * (i % 64) === seg) return this.arraySegs[i];
      return null;
    }
    // byte access to memory the emulator models: arrays, video RAM, BIOS data area
    memRead(seg, off) {
      const arr = this.arrayForSeg(seg);
      if (arr) return arrayGetBytes(arr, 0, off + 1)[off];
      const s = this.screen, lin = seg * 16 + off;
      if (lin >= 0xA0000 && lin < 0xB0000) { const o = lin - 0xA0000; return s.mode === 13 && o < 64000 ? s.fb[o] : 0; }
      if (lin >= 0xB8000 && lin < 0xC0000 && s.isText) {
        const o = lin - 0xB8000, pageSize = s.cols * s.rows * 2 <= 4096 ? 4096 : 8192, p = Math.floor(o / pageSize), r = o % pageSize;
        const pg = s.pages[p]; if (!pg || r >= s.cols * s.rows * 2) return 0;
        return (r & 1) ? pg.attrs[r >> 1] : pg.chars[r >> 1];
      }
      switch (lin) {
        case 0x417: return this.kbdFlags();
        case 0x418: return 0;
        case 0x41A: return 0x1E; case 0x41B: return 0;
        case 0x41C: return 0x1E + 2 * this.kbuf.length; case 0x41D: return 0;
        case 0x449: return { 0: 3, 1: 4, 2: 6, 7: 0x0D, 8: 0x0E, 9: 0x10, 11: 0x11, 12: 0x12, 13: 0x13 }[s.mode];
        case 0x44A: return s.cols; case 0x44B: return 0;
        case 0x450: return s.col - 1; case 0x451: return s.row - 1;
        case 0x462: return s.apage;
        case 0x484: return s.rows - 1;
        case 0xCC: return 0x34; case 0xCD: return 0x00;   // INT 33h vector -> a fake mouse driver
        case 0xCE: return 0x12; case 0xCF: return 0x0E;
        case 0x0E12 * 16 + 0x34: return 0x55;
      }
      if (lin >= 0x46C && lin <= 0x46F) { const ticks = Math.floor(this.timerValue() * 18.2065); return (ticks >> (8 * (lin - 0x46C))) & 255; }
      return this.mem.get(lin) || 0;
    }
    memWrite(seg, off, v) {
      const arr = this.arrayForSeg(seg);
      if (arr) { arraySetBytes(arr, 0, [v], off); return; }
      const s = this.screen, lin = seg * 16 + off;
      if (lin >= 0xA0000 && lin < 0xB0000) { const o = lin - 0xA0000; if (s.mode === 13 && o < 64000) { s.fb[o] = v; if (s.apage === s.vpage) s.dirty = true; } return; }
      if (lin >= 0xB8000 && lin < 0xC0000 && s.isText) {
        const o = lin - 0xB8000, pageSize = s.cols * s.rows * 2 <= 4096 ? 4096 : 8192, p = Math.floor(o / pageSize), r = o % pageSize;
        if (r < s.cols * s.rows * 2) s.setCellOnPage(p, r >> 1, (r & 1) ? null : v, (r & 1) ? v : null);
        return;
      }
      if (lin === 0x417) { this.virtualCaps = !!(v & 64); this.realNum = !!(v & 32); return; }
      if (lin === 0x41A || lin === 0x41C) { this.kbufPoke = this.kbufPoke || {}; this.kbufPoke[lin] = v; if (this.kbufPoke[0x41A] === this.kbufPoke[0x41C]) { this.kbuf = []; this.kbufPoke = {}; } return; }
      this.mem.set(lin, v);
    }
    curSeg() { return this.defSeg == null ? 0x1234 : this.defSeg; }
    peek(addr) {
      if (addr < -65536 || addr > 65535) throw new BasicError(5);
      return this.memRead(this.curSeg(), addr < 0 ? addr + 65536 : addr);
    }
    bsave(name, off, len) {
      if (len < 0 || len > 65535) throw new BasicError(5);
      const seg = this.curSeg();
      let s = String.fromCharCode(0xFD, seg & 255, seg >> 8, off & 255, (off >> 8) & 255, len & 255, len >> 8);
      for (let i = 0; i < len; i++) s += String.fromCharCode(this.memRead(seg, off + i));
      this.store.set(this.fileName(name), s);
      this.xcost += len / 64;
    }
    bload(name, off) {
      const n = this.fileName(name);
      const data = this.store.get(n);
      if (data == null) { const e = new BasicError(53); e.missing = n; throw e; }
      if (data.charCodeAt(0) !== 0xFD) throw new BasicError(54);
      const len = data.charCodeAt(5) | (data.charCodeAt(6) << 8);
      const o = off != null ? off : (data.charCodeAt(3) | (data.charCodeAt(4) << 8));
      const seg = this.curSeg(), arr = this.arrayForSeg(seg);
      const bytes = new Uint8Array(len);
      for (let i = 0; i < len; i++) bytes[i] = data.charCodeAt(7 + i) & 255;
      if (arr) arraySetBytes(arr, 0, bytes, o);
      else for (let i = 0; i < len; i++) this.memWrite(seg, o + i, bytes[i]);
      this.xcost += len / 64;
    }
    // sprites saved with GET live in the array's bytes (QBasic's layout) plus a decoded cache
    storeImage(a, i, img) {
      const bytes = encodeImage(img, this.screen.mode);
      const room = (a.data.length - i) * elemSize(a.type);
      if (a.type === '$' || a.type[0] === 'R' || bytes.length > room) throw new BasicError(5);
      arraySetBytes(a, i, bytes);
      if (!a.images) a.images = new Map();
      a.images.set(i, img);
    }
    loadImage(a, i) {
      const cached = a.images && a.images.get(i);
      if (cached) return cached;
      const head = arrayGetBytes(a, i, 4);
      const img = decodeImage(head, this.screen.mode, n => arrayGetBytes(a, i, n));
      if (!a.images) a.images = new Map();
      a.images.set(i, img);
      return img;
    }
    poke(addr, v) {
      if (addr < -65536 || addr > 65535 || v < 0 || v > 255) throw new BasicError(5);
      this.memWrite(this.curSeg(), addr < 0 ? addr + 65536 : addr, v);
    }
    varptr(cell, tc) {
      let id = this.varptrs.indexOf(cell);
      if (id < 0) { id = this.varptrs.length; this.varptrs.push(cell); }
      return String.fromCharCode(tc, id & 255, (id >> 8) & 255);
    }
    resolveVarptr(bytes, numeric) {
      if (bytes.length < 3) throw new BasicError(5);
      const id = bytes.charCodeAt(1) | (bytes.charCodeAt(2) << 8);
      const cell = this.varptrs[id];
      if (!cell) throw new BasicError(5);
      const v = cell.v;
      if (numeric) { if (typeof v !== 'number') throw new BasicError(13); return Math.round(v); }
      if (typeof v !== 'string') throw new BasicError(13);
      return v;
    }

    // ---------- screen helpers ----------
    setScreen(mode, apage, vpage) {
      if (mode != null) {
        if (!QB.SCREEN_MODES[mode]) throw new BasicError(5);
        if (mode !== this.screen.mode || this.screen.m.custom) { this.screen.setMode(mode, true); this.xcost += 30; }
      }
      if (apage != null || vpage != null) this.screen.setPages(apage, vpage != null ? vpage : (apage != null && mode != null ? apage : null));
    }
    pmap(v, n) {
      const s = this.screen;
      switch (n) {
        case 0: return Math.round(s.px(v));
        case 1: return Math.round(s.py(v));
        case 2: return this.unpx(v);
        case 3: return this.unpy(v);
      }
      throw new BasicError(5);
    }
    draw(cmd) {
      const s = this.screen, st = this.drawState;
      let x = s.px(s.lastX), y = s.py(s.lastY);
      const up = cmd.replace(/[a-z]/g, ch => ch.toUpperCase());
      let i = 0, color = s.fg;
      if (st.color != null) color = st.color;
      const num = () => {
        while (up[i] === ' ') i++;
        if (up[i] === '=') { i++; const b = cmd.substr(i, 3); i += 3; return this.resolveVarptr(b, true); }
        let j = i; if (up[j] === '+' || up[j] === '-') j++;
        while (j < up.length && up[j] >= '0' && up[j] <= '9') j++;
        if (j === i || (j === i + 1 && (up[i] === '+' || up[i] === '-'))) return null;
        const v = parseInt(up.slice(i, j), 10); i = j; return v;
      };
      let blank = false, noMove = false, pixels = 0;
      const rot = (dx, dy) => {
        const ang = (st.ta != null ? st.ta : st.angle * 90) * Math.PI / 180;
        const c = Math.cos(ang), sn = Math.sin(ang);
        const asp = (4 / 3) * (s.h / s.w);
        let rx = dx * c + dy * sn / asp * (ang ? 1 : asp), ry = -dx * sn * asp + dy * c;
        if (!ang) { rx = dx; ry = dy; }
        const f = st.scale / 4;
        return [rx * f, ry * f];
      };
      const go = (dx, dy, absolute) => {
        let nx, ny;
        if (absolute) { nx = dx; ny = dy; } else { const [rx, ry] = rot(dx, dy); nx = x + rx; ny = y + ry; }
        if (!blank) pixels += s.line(Math.round(x), Math.round(y), Math.round(nx), Math.round(ny), color);
        if (!noMove) { x = nx; y = ny; }
        blank = false; noMove = false;
      };
      const DIRS = { U: [0, -1], D: [0, 1], L: [-1, 0], R: [1, 0], E: [1, -1], F: [1, 1], G: [-1, 1], H: [-1, -1] };
      while (i < up.length) {
        const c = up[i++];
        if (c === ' ' || c === ';') continue;
        if (DIRS[c]) { let n = num(); if (n == null) n = 1; go(DIRS[c][0] * n, DIRS[c][1] * n, false); continue; }
        switch (c) {
          case 'B': blank = true; break;
          case 'N': noMove = true; break;
          case 'M': {
            while (up[i] === ' ') i++;
            const rel = up[i] === '+' || up[i] === '-';
            const mx = num(); while (up[i] === ' ') i++;
            if (up[i] !== ',') throw new BasicError(5); i++;
            const my = num();
            if (mx == null || my == null) throw new BasicError(5);
            if (rel) go(mx, my, false); else go(s.px(mx), s.py(my), true);
            break;
          }
          case 'C': { const n = num(); if (n == null) throw new BasicError(5); color = s.colorArg(n); st.color = color; break; }
          case 'S': { const n = num(); if (n == null || n < 1 || n > 255) throw new BasicError(5); st.scale = n; break; }
          case 'A': { const n = num(); if (n == null || n < 0 || n > 3) throw new BasicError(5); st.angle = n; st.ta = null; break; }
          case 'T': {
            if (up[i] !== 'A') throw new BasicError(5); i++;
            const n = num(); if (n == null || n < -360 || n > 360) throw new BasicError(5);
            st.ta = n; break;
          }
          case 'P': {
            const p = num(); while (up[i] === ' ') i++;
            if (up[i] !== ',') throw new BasicError(5); i++;
            const b = num();
            if (p == null || b == null) throw new BasicError(5);
            pixels += s.paint(Math.round(x), Math.round(y), s.colorArg(p), s.colorArg(b)) / 4;
            break;
          }
          case 'X': {
            const b = cmd.substr(i, 3); i += 3;
            s.lastX = this.unpx(x); s.lastY = this.unpy(y);
            this.draw(this.resolveVarptr(b, false));
            x = s.px(s.lastX); y = s.py(s.lastY);
            break;
          }
          default: throw new BasicError(5);
        }
      }
      s.lastX = this.unpx(x); s.lastY = this.unpy(y);
      this.xcost += pixels / 16;
    }
    unpx(px) {
      const s = this.screen; let x = s.viewScreen ? px : px - s.vx1;
      if (s.win) x = s.win.x1 + x * (s.win.x2 - s.win.x1) / (s.vx2 - s.vx1);
      return x;
    }
    unpy(py) {
      const s = this.screen; let y = s.viewScreen ? py : py - s.vy1;
      if (s.win) y = s.win.screen ? s.win.y1 + y * (s.win.y2 - s.win.y1) / (s.vy2 - s.vy1) : s.win.y2 - y * (s.win.y2 - s.win.y1) / (s.vy2 - s.vy1);
      return y;
    }

    // ---------- files ----------
    fileName(name) {
      const n = name.trim().toUpperCase().replace(/^.*[\\/:]/, '');
      if (!n) throw new BasicError(64);
      return n;
    }
    openFile(name, mode, num, recLen) {
      if (num < 1 || num > 255) throw new BasicError(52);
      if (this.files.has(num)) throw new BasicError(55);
      if (['I', 'O', 'A', 'R', 'B'].indexOf(mode) < 0) throw new BasicError(54);
      if (recLen != null && (recLen < 1 || recLen > 32767)) throw new BasicError(5);
      const n = this.fileName(name);
      if (/^(CON|NUL|PRN|LPT\d|COM\d|SCRN:?|KYBD:?)$/.test(n)) { this.files.set(num, new VFile('#DEV-' + n, mode === 'I' ? 'I' : 'O', new Map(), recLen)); return; }
      if (mode === 'I' && !this.store.has(n)) { const e = new BasicError(53); e.missing = n; throw e; }
      this.files.set(num, new VFile(n, mode, this.store, recLen));
    }
    renameFile(a, b) {
      const x = this.fileName(a), y = this.fileName(b);
      if (!this.store.has(x)) throw new BasicError(53);
      if (this.store.has(y)) throw new BasicError(58, 'File already exists');
      this.store.set(y, this.store.get(x)); this.store.delete(x);
    }
    listFiles(spec) {
      // escape every regex character a name can hold (like dBase's wildcards), then turn * and ? into wildcards
      const name = this.fileName(spec || '*.*');
      const pat = name.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
      const re = new RegExp('^' + (name.includes('.') ? pat : pat + '(\\..*)?') + '$');
      const names = [...this.store.keys()].filter(n => !n.startsWith('#') && re.test(n)).sort();
      const s = this.screen;
      if (!names.length) { s.write('File not found'); s.newline(); return; }
      for (const n of names) {
        if (s.col + 18 > s.cols + 1) s.newline();
        s.write((n + ' '.repeat(18)).slice(0, 18));
      }
      s.newline();
      s.write(' 1048576 Bytes free'); s.newline();
    }
    field(num, parts) {
      const f = this.fileAny(num);
      if (f.mode !== 'R') throw new BasicError(54);
      let total = 0;
      for (const p of parts) { total += p.w; p.cell.v = ' '.repeat(p.w); }
      if (total > f.recLen) throw new BasicError(50, 'FIELD overflow');
      f.fields = parts;
    }
    fileGet(num, pos, lv) {
      const f = this.fileAny(num), types = this.prog.types;
      if (f.mode === 'R') {
        const rec = pos != null ? toLong(pos) : f.lastRec + 1;
        if (rec < 1) throw new BasicError(63, 'Bad record number');
        const off = (rec - 1) * f.recLen;
        f.lastRec = rec; f.eofFlag = off >= f.data.length;
        const r = f.data.substr(off, f.recLen);
        if (lv) lv.set(this, unpackValue(r, 0, lv.t, lv.fixed, types, f.recLen));
        else if (f.fields) {
          let p = 0;
          for (const fl of f.fields) { const s = r.substr(p, fl.w); fl.cell.v = s + ' '.repeat(fl.w - s.length); p += fl.w; }
        }
        return;
      }
      if (f.mode !== 'B' || !lv) throw new BasicError(54);
      const p0 = pos != null ? toLong(pos) - 1 : f.pos;
      if (p0 < 0) throw new BasicError(63, 'Bad record number');
      const n = valueSize(lv.get(this), lv.t, lv.fixed, types);
      f.eofFlag = p0 + n > f.data.length;
      lv.set(this, unpackValue(f.data, p0, lv.t, lv.fixed, types, n));
      f.pos = p0 + n;
    }
    filePut(num, pos, lv) {
      const f = this.fileAny(num), types = this.prog.types;
      if (f.mode === 'R') {
        const rec = pos != null ? toLong(pos) : f.lastRec + 1;
        if (rec < 1) throw new BasicError(63, 'Bad record number');
        let bytes = lv ? packValue(lv.get(this), lv.t, lv.fixed, types) : f.fields ? f.fields.map(fl => fixStr(fl.cell.v, fl.w)).join('') : '';
        if (bytes.length > f.recLen) throw new BasicError(50, 'FIELD overflow');
        bytes += (f.fields && !lv ? ' ' : '\0').repeat(f.recLen - bytes.length);
        f.writeAt((rec - 1) * f.recLen, bytes);
        f.lastRec = rec;
        return;
      }
      if (f.mode !== 'B' || !lv) throw new BasicError(54);
      const p0 = pos != null ? toLong(pos) - 1 : f.pos;
      if (p0 < 0) throw new BasicError(63, 'Bad record number');
      const bytes = packValue(lv.get(this), lv.t, lv.fixed, types);
      f.writeAt(p0, bytes);
      f.pos = p0 + bytes.length;
    }
    seekFile(num, pos) {
      const f = this.fileAny(num);
      if (pos < 1) throw new BasicError(63, 'Bad record number');
      if (f.mode === 'R') f.lastRec = pos - 1; else f.pos = pos - 1;
    }
    fileSeekPos(num) { const f = this.fileAny(num); return f.mode === 'R' ? f.lastRec + 1 : f.pos + 1; }
    fileLoc(num) {
      const f = this.fileAny(num);
      if (f.mode === 'R') return f.lastRec;
      if (f.mode === 'B') return f.pos;
      return Math.floor(f.pos / 128);
    }
    fileEof(num) {
      const f = this.fileAny(num);
      if (f.mode === 'R' || f.mode === 'B') return f.eofFlag;
      if (f.mode !== 'I') throw new BasicError(54);
      return f.eof();
    }
    fileReadChars(num, n) {
      const f = this.fileAny(num);
      if (f.mode !== 'I' && f.mode !== 'B') throw new BasicError(54);
      if (n < 1) throw new BasicError(5);
      if (f.pos + n > f.data.length) throw new BasicError(62);
      return f.read(n);
    }
    closeFiles(nums) { if (!nums) this.files.clear(); else nums.forEach(n => this.files.delete(n)); }
    killFile(name) {
      const n = name.trim().toUpperCase();
      if (!this.store.has(n)) throw new BasicError(53);
      this.store.delete(n);
    }
    fileAny(n) { const f = this.files.get(n); if (!f) throw new BasicError(52); return f; }
    fileOut(n) { const f = this.fileAny(n); if (f.mode === 'I') throw new BasicError(54); return f; }
    fileIn(n) { const f = this.fileAny(n); if (f.mode !== 'I') throw new BasicError(54); return f; }
  }

  function splitInput(s) {
    const out = [];
    let cur = '', inQ = false;
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (c === '"') { inQ = !inQ; continue; }
      if (c === ',' && !inQ) { out.push(cur.trim()); cur = ''; continue; }
      cur += c;
    }
    out.push(inQ ? cur : cur.trim());
    return out;
  }

  QB.Machine = Machine;
  QB.Compiler = Compiler;
  QB.lexLine = lexLine;
  QB.numToStr = numToStr;
})();
