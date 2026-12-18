/* dBase III Plus values: numbers, dates, comparisons and how they look on screen.

   C  a JS string of CP437 characters (one per byte)
   N  a DB.Num {n, d}: the value and how many decimals it shows
   D  a DB.Day {jd}: a Julian day number, or null for a blank date
   L  a JS boolean */
(function () {
  'use strict';
  const DB = window.DB = window.DB || {};

  class DBError extends Error {
    constructor(message, extra) { super(message); Object.assign(this, extra || {}); }
  }
  class Num { constructor(n, d) { this.n = n; this.d = d || 0; } }
  class Day { constructor(jd) { this.jd = jd == null ? null : jd; } }

  const N = (n, d) => new Num(n, d);
  const D = jd => new Day(jd);

  function type(v) {
    if (typeof v === 'string') return 'C';
    if (v instanceof Num) return 'N';
    if (v instanceof Day) return 'D';
    if (typeof v === 'boolean') return 'L';
    return 'U';
  }

  // ---------- numbers ----------
  function roundTo(n, d) {
    const f = Math.pow(10, d);
    const r = Math.floor(Math.abs(n) * f + 0.5 + 1e-9) / f;
    return n < 0 ? -r : r;
  }
  // "3.14", "-7"; null when the number cannot be shown (overflow, division by zero)
  function fixed(n, d) {
    if (!isFinite(n)) return null;
    const r = roundTo(n, d);
    let s = Math.abs(r).toFixed(d);
    if (r < 0 && /[1-9]/.test(s)) s = '-' + s;
    return s;
  }
  // a number in a field of a given width, as STR() and numeric fields show it
  function str(n, len, dec) {
    len = len == null ? 10 : len; dec = dec == null ? 0 : dec;
    let s = fixed(n, dec);
    if (s != null && s.length > len) {
      // drop decimals before giving up
      const whole = fixed(n, 0);
      if (whole.length < len - 1) s = fixed(n, len - whole.length - 1);
      else if (whole.length <= len) s = whole;
      else s = null;
    }
    return s == null ? '*'.repeat(len) : s.padStart(len);
  }
  // how ? and @SAY show a number that is not a field: integer part in 10 columns
  function numShow(v) {
    const s = fixed(v.n, v.d);
    if (s == null) return '*'.repeat(10);
    const dot = s.indexOf('.');
    return dot < 0 ? s.padStart(10) : s.slice(0, dot).padStart(10) + s.slice(dot);
  }

  // ---------- dates ----------
  function julian(y, m, d) {
    const a = Math.floor((14 - m) / 12), yy = y + 4800 - a, mm = m + 12 * a - 3;
    return d + Math.floor((153 * mm + 2) / 5) + 365 * yy + Math.floor(yy / 4) - Math.floor(yy / 100) + Math.floor(yy / 400) - 32045;
  }
  function civil(jd) {
    const a = jd + 32044, b = Math.floor((4 * a + 3) / 146097), c = a - Math.floor(146097 * b / 4);
    const d = Math.floor((4 * c + 3) / 1461), e = c - Math.floor(1461 * d / 4), m = Math.floor((5 * e + 2) / 153);
    return { y: 100 * b + d - 4800 + Math.floor(m / 10), m: m + 3 - 12 * Math.floor(m / 10), d: e - Math.floor((153 * m + 2) / 5) + 1 };
  }
  const leap = y => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  const daysIn = (y, m) => [31, leap(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const dow = jd => ((jd + 1) % 7) + 1;           // 1 = Sunday

  // SET DATE formats: order of the parts and the separator
  const FORMATS = {
    AMERICAN: ['mdy', '/'], ANSI: ['ymd', '.'], BRITISH: ['dmy', '/'], FRENCH: ['dmy', '/'],
    GERMAN: ['dmy', '.'], ITALIAN: ['dmy', '-'], USA: ['mdy', '-'], JAPAN: ['ymd', '/']
  };
  const fmt = settings => FORMATS[settings.date] || FORMATS.AMERICAN;

  function dtoc(v, settings) {
    const [order, sep] = fmt(settings);
    const yw = settings.century ? 4 : 2;
    if (v.jd == null) return order.split('').map(p => ' '.repeat(p === 'y' ? yw : 2)).join(sep);
    const c = civil(v.jd);
    const part = { d: String(c.d).padStart(2, '0'), m: String(c.m).padStart(2, '0'), y: String(settings.century ? c.y : c.y % 100).padStart(yw, '0') };
    return order.split('').map(p => part[p]).join(sep);
  }
  // lenient, as dBase is: spaces inside parts, one- or two-digit parts, 2-digit years are 19xx
  function ctod(s, settings) {
    const [order] = fmt(settings);
    const parts = String(s).split(/[^0-9 ]/).map(p => p.replace(/ /g, ''));
    if (parts.length !== 3 || parts.some(p => !/^\d+$/.test(p))) return D(null);
    const v = {};
    order.split('').forEach((p, i) => { v[p] = +parts[i]; });
    if (parts[order.indexOf('y')].length <= 2) v.y += 1900;
    if (v.m < 1 || v.m > 12 || v.d < 1 || v.d > daysIn(v.y, v.m) || v.y > 9999) return D(null);
    return D(julian(v.y, v.m, v.d));
  }

  // ---------- showing values ----------
  function display(v, settings) {
    switch (type(v)) {
      case 'C': return v;
      case 'N': return v.w ? str(v.n, v.w, v.d) : numShow(v);   // a field shows at its own width
      case 'D': return dtoc(v, settings);
      case 'L': return v ? '.T.' : '.F.';
    }
    return '';
  }

  // ---------- comparing ----------
  function compareStrings(a, b, exact) {
    if (exact) { a = a.replace(/ +$/, ''); b = b.replace(/ +$/, ''); }
    else if (b.length < a.length) a = a.slice(0, b.length);   // "begins with"
    if (exact) {
      const n = Math.max(a.length, b.length);
      a = a.padEnd(n); b = b.padEnd(n);
    }
    return a < b ? -1 : a > b ? 1 : 0;
  }
  // a op b, for = <> # < > <= >=
  function compare(a, b, op, settings) {
    const ta = type(a), tb = type(b);
    if (ta !== tb) throw new DBError('Data type mismatch.');
    let c;
    if (ta === 'C') c = compareStrings(a, b, settings.exact);
    else if (ta === 'N') { const x = a.n, y = b.n; c = Math.abs(x - y) <= 1e-9 * Math.max(1, Math.abs(x), Math.abs(y)) ? 0 : x < y ? -1 : 1; }
    else if (ta === 'D') { const x = a.jd == null ? -Infinity : a.jd, y = b.jd == null ? -Infinity : b.jd; c = x === y ? 0 : x < y ? -1 : 1; }
    else if (ta === 'L') {
      if (op !== '=' && op !== '<>' && op !== '#') throw new DBError('Data type mismatch.');
      c = a === b ? 0 : 1;
    } else throw new DBError('Data type mismatch.');
    switch (op) {
      case '=': return c === 0;
      case '<>': case '#': case '!=': return c !== 0;
      case '<': return c < 0;
      case '>': return c > 0;
      case '<=': case '=<': return c <= 0;
      case '>=': case '=>': return c >= 0;
    }
    throw new DBError('Syntax error.');
  }

  // ---------- PICTURE ----------
  // "@!B 999.99" -> { funcs: '!B', template: '999.99' }
  function splitPicture(pic) {
    pic = pic || '';
    if (pic[0] !== '@') return { funcs: '', template: pic };
    const sp = pic.indexOf(' ');
    return sp < 0 ? { funcs: pic.slice(1).toUpperCase(), template: '' } : { funcs: pic.slice(1, sp).toUpperCase(), template: pic.slice(sp + 1) };
  }
  const NUM_SLOTS = /[9#*$]/;

  function transformNumber(n, template, funcs, defWidth, defDec) {
    let out;
    if (template) {
      const dot = template.indexOf('.');
      const intSlots = (dot < 0 ? template : template.slice(0, dot)).replace(/[^9#*$]/g, '').length;
      const decSlots = dot < 0 ? 0 : template.slice(dot + 1).replace(/[^9#*$]/g, '').length;
      let s = fixed(Math.abs(n), decSlots);
      const neg = n < 0 && s != null && /[1-9]/.test(s);
      let ip = s == null ? null : s.split('.')[0], dp = s == null ? '' : (s.split('.')[1] || '');
      if (ip === '0' && decSlots) ip = '0';
      if (ip != null && neg) ip = '-' + ip;
      if (ip == null || ip.length > intSlots) return template.replace(/[9#*$]/g, '*');
      // fill integer slots from the right
      const intT = dot < 0 ? template : template.slice(0, dot);
      const chars = intT.split('');
      let k = ip.length - 1;
      let fill = ' ';
      for (let i = chars.length - 1; i >= 0; i--) {
        const c = chars[i];
        if (NUM_SLOTS.test(c)) {
          if (k >= 0) chars[i] = ip[k--];
          else chars[i] = c === '*' ? '*' : c === '$' ? '$' : ' ';
          if (c === '*' || c === '$') fill = c;
        } else if (c === ',') chars[i] = k >= 0 ? ',' : (fill !== ' ' ? fill : ' ');
      }
      out = chars.join('');
      if (dot >= 0) {
        const decT = template.slice(dot + 1).split('');
        let j = 0;
        out += '.' + decT.map(c => NUM_SLOTS.test(c) ? (dp[j++] || '0') : c).join('');
      }
    } else {
      out = str(n, defWidth == null ? 10 : defWidth, defDec || 0);
    }
    if (funcs.indexOf('Z') >= 0 && n === 0) out = ' '.repeat(out.length);
    if (funcs.indexOf('(') >= 0 && n < 0) out = '(' + out.replace('-', ' ').trim().padStart(out.length - 1) + ')';
    if (funcs.indexOf('C') >= 0 && n > 0) out += ' CR';
    if (funcs.indexOf('X') >= 0 && n < 0) out += ' DB';
    if (funcs.indexOf('B') >= 0) out = out.trim().padEnd(out.length);
    return out;
  }

  function transformString(s, template, funcs) {
    let out = s;
    if (template) {
      out = '';
      let k = 0;
      for (const c of template) {
        if ('9#ANXYL!'.indexOf(c) >= 0) {
          const ch = k < s.length ? s[k++] : ' ';
          out += c === '!' ? ch.toUpperCase() : ch;
        } else { out += c; if (funcs.indexOf('R') < 0) k++; }
      }
    }
    if (funcs.indexOf('!') >= 0) out = out.toUpperCase();
    return out;
  }

  // TRANSFORM() and @...SAY ... PICTURE
  function transform(v, pic, settings, width, dec) {
    const { funcs, template } = splitPicture(pic);
    switch (type(v)) {
      case 'N': return transformNumber(v.n, template, funcs, width, dec == null ? v.d : dec);
      case 'C': return transformString(v, template, funcs);
      case 'D': return dtoc(v, settings);
      case 'L': {
        const t = template.toUpperCase();
        if (t.indexOf('Y') >= 0) return v ? 'Y' : 'N';
        return v ? 'T' : 'F';
      }
    }
    return '';
  }

  Object.assign(DB, {
    Error: DBError, Num, Day, N, D, type, roundTo, fixed, str, numShow,
    julian, civil, daysIn, leap, dow, MONTHS, DAYS, dtoc, ctod, display, compare, compareStrings,
    splitPicture, transform, dateFormat: fmt
  });
})();
