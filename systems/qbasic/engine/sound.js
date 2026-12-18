/* PC-speaker style sound for the QBasic engine: SOUND, BEEP and PLAY.
   Notes are queued back to back; endMs tells the engine when the queue
   empties so foreground music (the QBasic default) can block the program. */
(function () {
  'use strict';
  const QB = window.QB = window.QB || {};
  const TICK_MS = 1000 / 18.2065;

  class Sound {
    constructor() {
      this.ctx = null;
      this.muted = false;
      this.volume = 0.05;
      this.endMs = 0;
      this.nodes = [];
      this.resetPlay();
    }
    resetPlay() {
      this.play = { octave: 4, length: 4, tempo: 120, art: 7 / 8, background: false };
    }
    ensure() {
      if (this.ctx) return this.ctx;
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      try {
        this.ctx = new AC();
        this.master = this.ctx.createGain();
        this.master.gain.value = this.volume;
        this.master.connect(this.ctx.destination);
      } catch (e) { this.ctx = null; }
      return this.ctx;
    }
    resume() { if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume(); }
    setMuted(m) { this.muted = m; if (m) this.stopAll(); }
    // continuous tone for programs that program the speaker through ports &H42/&H43/&H61
    speaker(freq) {
      if (!freq || freq > 15000 || this.muted) {
        if (this.spk) { try { this.spk.stop(); } catch (e) { /* stopped */ } this.spk = null; }
        return;
      }
      const ctx = this.ensure();
      if (!ctx) return;
      if (!this.spk) {
        this.spk = ctx.createOscillator();
        this.spk.type = 'square';
        this.spk.connect(this.master);
        this.spk.start();
      }
      this.spk.frequency.setValueAtTime(freq, ctx.currentTime);
    }
    stopAll() {
      this.speaker(0);
      for (const n of this.nodes) { try { n.stop(); } catch (e) { /* already stopped */ } }
      this.nodes = [];
      this.endMs = Math.min(this.endMs, performance.now());
    }
    // Queue a tone (freq 0 = rest). Returns the time (performance.now ms) it ends.
    tone(freq, durMs, soundMs) {
      const now = performance.now();
      const start = Math.max(now, this.endMs);
      this.endMs = start + durMs;
      if (soundMs == null) soundMs = durMs;
      if (freq > 0 && freq < 15000 && soundMs > 0 && !this.muted) {
        const ctx = this.ensure();
        if (ctx) {
          const t0 = ctx.currentTime + (start - now) / 1000;
          const t1 = t0 + soundMs / 1000;
          const osc = ctx.createOscillator();
          const g = ctx.createGain();
          osc.type = 'square';
          osc.frequency.value = freq;
          g.gain.setValueAtTime(0, t0);
          g.gain.linearRampToValueAtTime(1, t0 + 0.002);
          g.gain.setValueAtTime(1, Math.max(t0 + 0.002, t1 - 0.003));
          g.gain.linearRampToValueAtTime(0, t1);
          osc.connect(g); g.connect(this.master);
          osc.start(t0); osc.stop(t1 + 0.01);
          this.nodes.push(osc);
          osc.onended = () => { const i = this.nodes.indexOf(osc); if (i >= 0) this.nodes.splice(i, 1); };
        }
      }
      return this.endMs;
    }
    sound(freq, ticks) {
      if (ticks === 0) { this.stopAll(); return performance.now(); }
      return this.tone(freq, ticks * TICK_MS);
    }
    beep() { return this.tone(800, 250); }

    // PLAY macro language. resolveX(bytes) returns the string for an X command.
    playString(str, resolveX, depth) {
      depth = depth || 0;
      if (depth > 8) throw new QB.BasicError(5);
      const st = this.play;
      let i = 0;
      const s = str.replace(/[a-z]/g, ch => ch.toUpperCase());
      const peek = () => s[i];
      const num = () => {
        while (s[i] === ' ') i++;
        if (s[i] === '=') {          // =VARPTR$(n)
          i++; const bytes = str.substr(i, 3); i += 3;
          return resolveX(bytes, true);
        }
        let j = i;
        while (j < s.length && s[j] >= '0' && s[j] <= '9') j++;
        if (j === i) return null;
        const v = parseInt(s.slice(i, j), 10); i = j; return v;
      };
      const dots = () => { let n = 0; while (s[i] === '.') { n++; i++; } return n; };
      const noteMs = (len, nd) => {
        let ms = (240000 / st.tempo) / len, add = ms;
        for (let k = 0; k < nd; k++) { add /= 2; ms += add; }
        return ms;
      };
      const playNote = (n, len, nd) => {
        const ms = noteMs(len, nd);
        if (n <= 0) this.tone(0, ms);
        else {
          const f = 261.6256 * Math.pow(2, (n - 37) / 12);
          this.tone(f, ms, ms * st.art);
        }
      };
      const SEMI = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
      while (i < s.length) {
        const c = s[i++];
        if (c === ' ' || c === ';') continue;
        if (SEMI[c] !== undefined) {
          let semi = SEMI[c];
          if (peek() === '#' || peek() === '+') { semi++; i++; } else if (peek() === '-') { semi--; i++; }
          const l = num();
          const nd = dots();
          let n = st.octave * 12 + semi + 1;
          playNote(n, l || st.length, nd);
          continue;
        }
        switch (c) {
          case 'O': { const v = num(); if (v == null || v > 6) throw new QB.BasicError(5); st.octave = v; break; }
          case '>': if (st.octave < 6) st.octave++; break;
          case '<': if (st.octave > 0) st.octave--; break;
          case 'L': { const v = num(); if (!v || v > 64) throw new QB.BasicError(5); st.length = v; break; }
          case 'T': { const v = num(); if (!v || v < 32 || v > 255) throw new QB.BasicError(5); st.tempo = v; break; }
          case 'P': { const v = num(); const nd = dots(); if (!v || v > 64) throw new QB.BasicError(5); this.tone(0, noteMs(v, nd)); break; }
          case 'N': { const v = num(); const nd = dots(); if (v == null || v > 84) throw new QB.BasicError(5); playNote(v, st.length, nd); break; }
          case 'M': {
            const m = s[i++];
            if (m === 'N') st.art = 7 / 8; else if (m === 'L') st.art = 1; else if (m === 'S') st.art = 3 / 4;
            else if (m === 'F') st.background = false; else if (m === 'B') st.background = true;
            else throw new QB.BasicError(5);
            break;
          }
          case 'X': {
            const bytes = str.substr(i, 3); i += 3;
            this.playString(resolveX(bytes, false), resolveX, depth + 1);
            break;
          }
          default: throw new QB.BasicError(5);
        }
      }
      return this.endMs;
    }
  }

  QB.Sound = Sound;
  QB.TICK_MS = TICK_MS;
})();
