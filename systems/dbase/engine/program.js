/* Loading a dBase program (.PRG): its logical lines and their block structure.

   Lines are not parsed here: dBase expands & macros when a line runs, so a
   line can only be read at that moment. What is worked out up front is the
   shape of the program (IF/ELSE/ENDIF, DO WHILE/ENDDO, DO CASE/ENDCASE,
   TEXT/ENDTEXT and PROCEDURE), so jumps are cheap. */
(function () {
  'use strict';
  const DB = window.DB;

  // dBase reads keywords by their first four letters: CLEA is CLEAR, ENDI is ENDIF
  function kw(word, full) { return word === full || (word.length >= 4 && full.startsWith(word)); }
  function firstWord(text) { const m = /^([A-Za-z_][A-Za-z0-9_]*)/.exec(text); return m ? m[1].toUpperCase() : ''; }
  function wordAfter(text, n) {
    const words = text.trim().split(/\s+/);
    return (words[n] || '').toUpperCase().replace(/[^A-Z0-9_].*$/, '');
  }
  // text after the first n words
  function after(text, n) {
    let s = text.trim();
    for (let i = 0; i < n; i++) s = s.replace(/^\S+\s*/, '');
    return s;
  }
  // drop a trailing && comment (outside quotes)
  function stripComment(text) {
    let q = null;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) { if (c === q) q = null; continue; }
      if (c === '"' || c === "'") q = c;
      else if (c === '[') q = ']';
      else if (c === '&' && text[i + 1] === '&') return text.slice(0, i);
    }
    return text;
  }
  const ASSIGN = /^[A-Za-z_][A-Za-z0-9_]*\s*=(?!=)/;

  function classify(text) {
    if (!text || text[0] === '*') return { kind: 'blank' };
    if (ASSIGN.test(text)) return { kind: 'cmd' };
    const w = firstWord(text);
    if (!w) return { kind: 'cmd' };
    if (kw(w, 'NOTE')) return { kind: 'blank' };
    if (w === 'IF') return { kind: 'if', cond: after(text, 1) };
    if (kw(w, 'ELSE')) return { kind: 'else' };
    if (kw(w, 'ENDIF')) return { kind: 'endif' };
    if (w === 'DO') {
      const w2 = wordAfter(text, 1);
      if (kw(w2, 'WHILE')) return { kind: 'while', cond: after(text, 2) };
      if (w2 === 'CASE') return { kind: 'docase' };
      return { kind: 'cmd' };
    }
    if (kw(w, 'ENDDO')) return { kind: 'enddo' };
    if (w === 'CASE') return { kind: 'case', cond: after(text, 1) };
    if (kw(w, 'OTHERWISE')) return { kind: 'otherwise' };
    if (kw(w, 'ENDCASE')) return { kind: 'endcase' };
    if (w === 'LOOP') return { kind: 'loop' };
    if (w === 'EXIT') return { kind: 'exit' };
    if (w === 'TEXT') return { kind: 'text' };
    if (kw(w, 'PROCEDURE')) return { kind: 'proc', name: wordAfter(text, 1).slice(0, 10) };
    return { kind: 'cmd' };
  }

  function compileProgram(source, name) {
    let src = source;
    const eof = src.indexOf('\x1A');
    if (eof >= 0) src = src.slice(0, eof);
    const phys = src.split(/\r\n|\r|\n/);
    const lines = [];
    for (let i = 0; i < phys.length; i++) {
      const lineNo = i + 1;
      let text = phys[i].replace(/^[\s]+/, '');
      const c = classify(stripComment(text).trim());
      if (c.kind === 'text') {
        const raw = [];
        let j = i + 1;
        for (; j < phys.length; j++) {
          if (kw(firstWord(phys[j].trim()), 'ENDTEXT')) break;
          raw.push(phys[j]);
        }
        lines.push({ kind: 'text', text: 'TEXT', line: lineNo, raw });
        i = j;
        continue;
      }
      if (c.kind === 'blank') { lines.push({ kind: 'blank', text: '', line: lineNo }); continue; }
      text = stripComment(text).trim();
      // a line ending in ; carries on to the next
      while (/;\s*$/.test(text) && i + 1 < phys.length) {
        text = text.replace(/;\s*$/, ' ') + stripComment(phys[++i].replace(/^[\s]+/, '')).trim();
      }
      const k = classify(text);
      lines.push(Object.assign({ text, line: lineNo }, k));
    }
    link(lines);
    const procs = new Map();
    lines.forEach((l, i) => { if (l.kind === 'proc' && l.name && !procs.has(l.name)) procs.set(l.name, i); });
    return { name, lines, procs };
  }

  function link(lines) {
    const stack = [];
    const nearest = k => { for (let s = stack.length - 1; s >= 0; s--) if (stack[s].k === k) return s; return -1; };
    const close = k => {
      const s = nearest(k);
      if (s < 0) return null;
      const open = stack[s];
      stack.length = s;
      return open;
    };
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      switch (l.kind) {
        case 'if': stack.push({ k: 'if', i }); break;
        case 'else': { const s = nearest('if'); if (s >= 0) { lines[stack[s].i].else = i; l.owner = stack[s].i; } break; }
        case 'endif': { const o = close('if'); if (o) lines[o.i].end = i; break; }
        case 'while': stack.push({ k: 'while', i }); break;
        case 'loop': case 'exit': { const s = nearest('while'); if (s >= 0) l.owner = stack[s].i; break; }
        case 'enddo': { const o = close('while'); if (o) { lines[o.i].end = i; l.start = o.i; } break; }
        case 'docase': stack.push({ k: 'case', i, branches: [] }); l.branches = stack[stack.length - 1].branches; break;
        case 'case': case 'otherwise': { const s = nearest('case'); if (s >= 0) { stack[s].branches.push(i); l.owner = stack[s].i; } break; }
        case 'endcase': { const o = close('case'); if (o) lines[o.i].end = i; break; }
        case 'proc': stack.length = 0; break;
      }
    }
    // blocks left open run to the end of their procedure (or the file)
    let next = lines.length;
    for (let i = lines.length - 1; i >= 0; i--) {
      const l = lines[i];
      if (l.kind === 'proc') { next = i; continue; }
      if ((l.kind === 'if' || l.kind === 'while' || l.kind === 'docase') && l.end == null) l.end = next - 1;
      if (l.kind === 'else' && l.owner != null && lines[l.owner].end == null) lines[l.owner].end = next - 1;
    }
  }

  Object.assign(DB, { compileProgram, kw, firstWord });
})();
