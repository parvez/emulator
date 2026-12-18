/* dBase III Plus expressions: lexer, parser (text -> tree) and evaluator.
   No eval: the page's security policy does not allow it, and a tree walker
   gives dBase's own error messages.

   env (from the machine, or a test):
     settings          { exact, decimals, date, century }
     lookup(name, alias)  a field or memory variable, or throws "Variable not found."
     call(name, args)  functions that need the machine (EOF, RECNO, INKEY ...)
     today(), now()    the clock */
(function () {
  'use strict';
  const DB = window.DB;
  const { N, D, type } = DB;
  const err = m => new DB.Error(m);
  const SYNTAX = 'Syntax error.';
  const BADARG = 'Invalid function argument.';

  // ---------- lexer ----------
  const DOT_WORDS = { T: ['bool', true], F: ['bool', false], Y: ['bool', true], N: ['bool', false], AND: ['op', '.AND.'], OR: ['op', '.OR.'], NOT: ['op', '.NOT.'] };
  const isIdStart = c => /[A-Za-z_]/.test(c);
  const isId = c => /[A-Za-z0-9_]/.test(c);

  function lexAt(text, pos) {
    while (pos < text.length && (text[pos] === ' ' || text[pos] === '\t')) pos++;
    const s = pos;
    if (pos >= text.length) return { t: 'eof', s, e: s };
    const c = text[pos];
    if (c === '"' || c === "'" || c === '[') {
      const close = c === '[' ? ']' : c;
      const end = text.indexOf(close, pos + 1);
      if (end < 0) return { t: 'bad', v: c, s, e: text.length };
      return { t: 'str', v: text.slice(pos + 1, end), s, e: end + 1 };
    }
    if (c === '.') {
      const m = /^\.([A-Za-z]+)\./.exec(text.slice(pos, pos + 6));
      if (m && DOT_WORDS[m[1].toUpperCase()]) {
        const [t, v] = DOT_WORDS[m[1].toUpperCase()];
        return { t, v, s, e: pos + m[0].length };
      }
    }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(text[pos + 1] || ''))) {
      const m = /^[0-9]*\.?[0-9]*/.exec(text.slice(pos));
      const raw = m[0];
      const dot = raw.indexOf('.');
      return { t: 'num', v: N(parseFloat(raw), dot < 0 ? 0 : raw.length - dot - 1), s, e: pos + raw.length };
    }
    if (isIdStart(c)) {
      let e = pos + 1;
      while (e < text.length && isId(text[e])) e++;
      return { t: 'id', v: text.slice(pos, e).toUpperCase(), raw: text.slice(pos, e), s, e };
    }
    const two = text.slice(pos, pos + 2);
    if (['**', '<>', '<=', '>=', '=<', '=>', '->', '!='].indexOf(two) >= 0) return { t: 'op', v: two, s, e: pos + 2 };
    if ('+-*/^=<>#$(),'.indexOf(c) >= 0) return { t: c === '(' || c === ')' || c === ',' ? c : 'op', v: c, s, e: pos + 1 };
    return { t: 'bad', v: c, s, e: pos + 1 };
  }

  // ---------- parser ----------
  class Parser {
    constructor(text, pos) { this.text = text; this.tok = lexAt(text, pos || 0); }
    next() { const t = this.tok; this.tok = lexAt(this.text, t.e); return t; }
    isOp(v) { return this.tok.t === 'op' && this.tok.v === v; }
    expect(t) { if (this.tok.t !== t) throw err(SYNTAX); return this.next(); }

    expr() { return this.or(); }
    or() {
      let a = this.and();
      while (this.isOp('.OR.')) { this.next(); a = { k: 'or', a, b: this.and() }; }
      return a;
    }
    and() {
      let a = this.not();
      while (this.isOp('.AND.')) { this.next(); a = { k: 'and', a, b: this.not() }; }
      return a;
    }
    not() {
      if (this.isOp('.NOT.')) { this.next(); return { k: 'not', a: this.not() }; }
      return this.rel();
    }
    rel() {
      const a = this.add();
      const REL = ['=', '<>', '#', '!=', '<', '>', '<=', '>=', '=<', '=>', '$'];
      if (this.tok.t === 'op' && REL.indexOf(this.tok.v) >= 0) {
        const op = this.next().v;
        return { k: 'bin', op, a, b: this.add() };
      }
      return a;
    }
    add() {
      let a = this.mul();
      while (this.isOp('+') || this.isOp('-')) { const op = this.next().v; a = { k: 'bin', op, a, b: this.mul() }; }
      return a;
    }
    mul() {
      let a = this.pow();
      while (this.isOp('*') || this.isOp('/')) { const op = this.next().v; a = { k: 'bin', op, a, b: this.pow() }; }
      return a;
    }
    pow() {
      let a = this.unary();
      while (this.isOp('**') || this.isOp('^')) { this.next(); a = { k: 'bin', op: '^', a, b: this.unary() }; }
      return a;
    }
    unary() {
      if (this.isOp('-') || this.isOp('+')) { const op = this.next().v; return { k: 'neg', op, a: this.unary() }; }
      return this.primary();
    }
    primary() {
      const t = this.tok;
      switch (t.t) {
        case 'num': this.next(); return { k: 'lit', v: t.v };
        case 'str': this.next(); return { k: 'lit', v: t.v };
        case 'bool': this.next(); return { k: 'lit', v: t.v };
        case '(': {
          this.next();
          const e = this.expr();
          this.expect(')');
          return e;
        }
        case 'id': {
          this.next();
          if (this.tok.t === '(') {
            this.next();
            const args = [];
            if (this.tok.t !== ')') {
              for (;;) {
                args.push(this.expr());
                if (this.tok.t === ',') { this.next(); continue; }
                break;
              }
            }
            this.expect(')');
            return { k: 'call', name: t.v, args };
          }
          if (this.isOp('->')) {
            this.next();
            const f = this.expect('id');
            return { k: 'name', alias: t.v, name: f.v };
          }
          return { k: 'name', name: t.v };
        }
      }
      throw err(SYNTAX);
    }
  }

  // an expression at the start of text, and where it ends (commands carry on after it)
  function parseExprAt(text, pos) {
    const p = new Parser(text, pos);
    const ast = p.expr();
    return { ast, end: p.tok.s };
  }
  function parseExpr(text) {
    const p = new Parser(text, 0);
    if (p.tok.t === 'eof') throw err(SYNTAX);
    const ast = p.expr();
    if (p.tok.t !== 'eof') throw err(SYNTAX);
    return ast;
  }

  // ---------- evaluator ----------
  const num = v => { if (!(v instanceof DB.Num)) throw err('Data type mismatch.'); return v; };
  const bool = v => { if (typeof v !== 'boolean') throw err('Data type mismatch.'); return v; };

  function binary(op, a, b, env) {
    const ta = type(a), tb = type(b);
    const s = env.settings;
    switch (op) {
      case '+':
        if (ta === 'N' && tb === 'N') return N(a.n + b.n, Math.max(a.d, b.d));
        if (ta === 'C' && tb === 'C') return a + b;
        if (ta === 'D' && tb === 'N') return D(a.jd == null ? null : a.jd + Math.round(b.n));
        if (ta === 'N' && tb === 'D') return D(b.jd == null ? null : b.jd + Math.round(a.n));
        break;
      case '-':
        if (ta === 'N' && tb === 'N') return N(a.n - b.n, Math.max(a.d, b.d));
        if (ta === 'C' && tb === 'C') { const t = a.replace(/ +$/, ''); return t + b + ' '.repeat(a.length - t.length); }
        if (ta === 'D' && tb === 'N') return D(a.jd == null ? null : a.jd - Math.round(b.n));
        if (ta === 'D' && tb === 'D') return N((a.jd || 0) - (b.jd || 0));
        break;
      case '*':
        if (ta === 'N' && tb === 'N') return N(a.n * b.n, Math.min(15, a.d + b.d));
        break;
      case '/':
        if (ta === 'N' && tb === 'N') return N(b.n === 0 ? Infinity : a.n / b.n, Math.max(s.decimals, a.d, b.d));
        break;
      case '^': {
        if (ta === 'N' && tb === 'N') {
          const r = Math.pow(a.n, b.n);
          return N(r, Number.isInteger(r) && a.d === 0 && b.d === 0 ? 0 : Math.max(s.decimals, a.d));
        }
        break;
      }
      case '$':
        if (ta === 'C' && tb === 'C') return a.length > 0 && b.indexOf(a) >= 0;
        break;
      default:
        return DB.compare(a, b, op, s);
    }
    throw err('Data type mismatch.');
  }

  function evaluate(node, env) {
    switch (node.k) {
      case 'lit': return node.v;
      case 'name': return env.lookup(node.name, node.alias || null);
      case 'neg': {
        const v = num(evaluate(node.a, env));
        return node.op === '-' ? N(-v.n, v.d) : v;
      }
      case 'not': return !bool(evaluate(node.a, env));
      case 'and': return bool(evaluate(node.a, env)) ? bool(evaluate(node.b, env)) : (bool(evaluate(node.b, env)), false);
      case 'or': return bool(evaluate(node.a, env)) ? true : bool(evaluate(node.b, env));
      case 'bin': return binary(node.op, evaluate(node.a, env), evaluate(node.b, env), env);
      case 'call': return callFunction(node, env);
    }
    throw err(SYNTAX);
  }

  // ---------- functions ----------
  const C = v => { if (typeof v !== 'string') throw err(BADARG); return v; };
  const Nn = v => { if (!(v instanceof DB.Num)) throw err(BADARG); return v.n; };
  const Dd = v => { if (!(v instanceof DB.Day)) throw err(BADARG); return v; };
  const Ll = v => { if (typeof v !== 'boolean') throw err(BADARG); return v; };
  const int = v => Math.trunc(Nn(v));
  const civ = d => d.jd == null ? null : DB.civil(d.jd);
  const upper = s => s.replace(/[a-z]/g, c => c.toUpperCase());
  const lower = s => s.replace(/[A-Z]/g, c => c.toLowerCase());
  const today = env => env.today ? env.today() : (() => { const n = new Date(); return DB.julian(n.getFullYear(), n.getMonth() + 1, n.getDate()); })();

  // name: [min args, max args, fn(args, env)]
  const FUNCTIONS = {
    ABS: [1, 1, a => N(Math.abs(Nn(a[0])), a[0].d)],
    ASC: [1, 1, a => N(C(a[0]).length ? a[0].charCodeAt(0) : 0)],
    AT: [2, 2, a => N(C(a[0]).length ? C(a[1]).indexOf(a[0]) + 1 : 0)],
    CDOW: [1, 1, a => { const d = Dd(a[0]); return d.jd == null ? '' : DB.DAYS[DB.dow(d.jd) - 1]; }],
    CHR: [1, 1, a => String.fromCharCode(int(a[0]) & 255)],
    CMONTH: [1, 1, a => { const c = civ(Dd(a[0])); return c ? DB.MONTHS[c.m - 1] : ''; }],
    CTOD: [1, 1, (a, env) => DB.ctod(C(a[0]), env.settings)],
    DATE: [0, 0, (a, env) => D(today(env))],
    DAY: [1, 1, a => { const c = civ(Dd(a[0])); return N(c ? c.d : 0); }],
    DISKSPACE: [0, 0, () => N(1048576)],
    DOW: [1, 1, a => { const d = Dd(a[0]); return N(d.jd == null ? 0 : DB.dow(d.jd)); }],
    DTOC: [1, 1, (a, env) => DB.dtoc(Dd(a[0]), env.settings)],
    EXP: [1, 1, (a, env) => N(Math.exp(Nn(a[0])), Math.max(env.settings.decimals, a[0].d))],
    GETENV: [1, 1, a => (C(a[0]), '')],
    INT: [1, 1, a => N(Math.trunc(Nn(a[0])))],
    ISALPHA: [1, 1, a => /^[A-Za-z]/.test(C(a[0]))],
    ISCOLOR: [0, 0, () => true],
    ISLOWER: [1, 1, a => /^[a-z]/.test(C(a[0]))],
    ISUPPER: [1, 1, a => /^[A-Z]/.test(C(a[0]))],
    LEFT: [2, 2, a => C(a[0]).slice(0, Math.max(0, int(a[1])))],
    LEN: [1, 1, a => N(C(a[0]).length)],
    LOG: [1, 1, (a, env) => { const n = Nn(a[0]); if (n <= 0) throw err(BADARG); return N(Math.log(n), Math.max(env.settings.decimals, a[0].d)); }],
    LOWER: [1, 1, a => lower(C(a[0]))],
    LTRIM: [1, 1, a => C(a[0]).replace(/^ +/, '')],
    MAX: [2, 2, a => maxMin(a, 1)],
    MIN: [2, 2, a => maxMin(a, -1)],
    MOD: [2, 2, a => { const x = Nn(a[0]), y = Nn(a[1]); if (y === 0) return N(x, a[0].d); const r = x - y * Math.floor(x / y); return N(r, Math.max(a[0].d, a[1].d)); }],
    MONTH: [1, 1, a => { const c = civ(Dd(a[0])); return N(c ? c.m : 0); }],
    OS: [0, 0, () => 'DOS 6.22'],
    REPLICATE: [2, 2, a => C(a[0]).repeat(Math.max(0, int(a[1])))],
    RIGHT: [2, 2, a => { const s = C(a[0]), n = Math.max(0, int(a[1])); return n ? s.slice(-n) : ''; }],
    ROUND: [2, 2, a => { const k = int(a[1]); return N(DB.roundTo(Nn(a[0]), Math.max(0, k)), Math.max(0, k)); }],
    RTRIM: [1, 1, a => C(a[0]).replace(/ +$/, '')],
    SPACE: [1, 1, a => { const n = int(a[0]); if (n < 0) throw err(BADARG); return ' '.repeat(n); }],
    SQRT: [1, 1, (a, env) => { const n = Nn(a[0]); if (n < 0) throw err(BADARG); return N(Math.sqrt(n), Math.max(env.settings.decimals, a[0].d)); }],
    STR: [1, 3, a => {
      const n = Nn(a[0]);
      const len = a.length > 1 ? int(a[1]) : 10, dec = a.length > 2 ? int(a[2]) : 0;
      if (len < 1 || dec < 0) throw err(BADARG);
      return DB.str(n, len, dec);
    }],
    STUFF: [4, 4, a => { const s = C(a[0]), st = Math.max(1, int(a[1])), n = Math.max(0, int(a[2])); return s.slice(0, st - 1) + C(a[3]) + s.slice(st - 1 + n); }],
    SUBSTR: [2, 3, a => {
      const s = C(a[0]), st = int(a[1]);
      if (st < 1 || st > s.length) return '';
      return a.length > 2 ? s.substr(st - 1, Math.max(0, int(a[2]))) : s.slice(st - 1);
    }],
    TIME: [0, 0, (a, env) => { const d = env.now ? env.now() : new Date(); return [d.getHours(), d.getMinutes(), d.getSeconds()].map(x => String(x).padStart(2, '0')).join(':'); }],
    TRANSFORM: [2, 2, (a, env) => DB.transform(a[0], C(a[1]), env.settings)],
    TRIM: [1, 1, a => C(a[0]).replace(/ +$/, '')],
    TYPE: [1, 1, (a, env) => {
      const text = C(a[0]);
      try { const v = evaluate(parseExpr(text), env); const ty = type(v); return env.typeOf ? env.typeOf(text, ty) : ty; } catch (e) { return 'U'; }
    }],
    UPPER: [1, 1, a => upper(C(a[0]))],
    VAL: [1, 1, a => {
      const m = /^ *([-+]?)([0-9]*)(\.([0-9]*))?/.exec(C(a[0]));
      if (!m || (!m[2] && !m[4])) return N(0);
      const v = parseFloat((m[1] || '') + (m[2] || '0') + (m[3] ? '.' + (m[4] || '0') : ''));
      return N(v, m[4] ? m[4].length : 0);
    }],
    VERSION: [0, 0, () => 'dBASE III PLUS version 1.1 (emulator.sh)'],
    YEAR: [1, 1, a => { const c = civ(Dd(a[0])); return N(c ? c.y : 0); }]
  };
  function maxMin(a, sign) {
    const t0 = type(a[0]);
    if (t0 !== type(a[1]) || (t0 !== 'N' && t0 !== 'D')) throw err(BADARG);
    if (t0 === 'N') { const pick = (a[0].n - a[1].n) * sign >= 0 ? a[0] : a[1]; return N(pick.n, Math.max(a[0].d, a[1].d)); }
    const x = a[0].jd == null ? -Infinity : a[0].jd, y = a[1].jd == null ? -Infinity : a[1].jd;
    return (x - y) * sign >= 0 ? a[0] : a[1];
  }
  // functions the machine answers: [min, max]
  const MACHINE = {
    BOF: [0, 1], EOF: [0, 1], RECNO: [0, 1], RECCOUNT: [0, 1], RECSIZE: [0, 1], DELETED: [0, 1], FOUND: [0, 1],
    FIELD: [1, 2], DBF: [0, 1], NDX: [1, 2], FILE: [1, 1], INKEY: [0, 0], READKEY: [0, 0], ROW: [0, 0], COL: [0, 0],
    PROW: [0, 0], PCOL: [0, 0], ERROR: [0, 0], MESSAGE: [0, 0], LUPDATE: [0, 1], FKLABEL: [1, 1], FKMAX: [0, 0]
  };
  const ALL = Object.keys(FUNCTIONS).concat(Object.keys(MACHINE)).sort();
  // dBase III Plus reads function names by their first four letters: REPL( is REPLICATE(
  function resolveFunction(name) {
    if (FUNCTIONS[name] || MACHINE[name]) return name;
    if (name.length >= 4) {
      const hit = ALL.find(f => f.startsWith(name));
      if (hit) return hit;
    }
    return null;
  }

  function callFunction(node, env) {
    const name = resolveFunction(node.name);
    if (!name) throw err('Invalid function name.');
    const spec = FUNCTIONS[name] || MACHINE[name];
    if (node.args.length < spec[0] || node.args.length > spec[1]) throw err(BADARG);
    // IIF evaluates only the branch it returns
    if (name === 'IIF') return Ll(evaluate(node.args[0], env)) ? evaluate(node.args[1], env) : evaluate(node.args[2], env);
    const args = node.args.map(a => evaluate(a, env));
    if (FUNCTIONS[name]) return FUNCTIONS[name][2](args, env);
    if (!env.call) throw err('Invalid function name.');
    return env.call(name, args);
  }
  FUNCTIONS.IIF = [3, 3, null];

  Object.assign(DB, { lexAt, parseExpr, parseExprAt, evaluate, FUNCTIONS, MACHINE_FUNCTIONS: MACHINE, resolveFunction, upper, lower });
})();
