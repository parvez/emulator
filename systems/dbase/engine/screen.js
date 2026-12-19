/* The dBase screen: QBasic's 80x25 VGA text screen (systems/qbasic/engine/screen.js)
   with dBase's 0-based rows and columns, whole attribute bytes (blink included,
   drawn on and off every 267 ms) and the output rules of ?, ?? and @...SAY. */
(function () {
  'use strict';
  const DB = window.DB, QB = window.QB;
  // screen.js only throws this for bad modes, which dBase never asks for
  if (!QB.BasicError) QB.BasicError = class extends Error {};

  const ROWS = 25, COLS = 80;

  class Screen extends QB.Screen {
    constructor() {
      super();
      this.blinkOn = true;
      this.r = 0; this.c = 0;          // where output goes next (0-based)
      this.cursor = null;              // {r, c} while dBase waits for typing
    }
    drawCell(r, c) {
      const i = (r - 1) * this.cols + (c - 1);
      const at = this.attrs[i];
      const bg = (at >> 4) & 7;
      const fg = (at & 0x80) && !this.blinkOn ? bg : at & 15;
      this.drawGlyph(this.chars[i], (c - 1) * this.m.cw, (r - 1) * this.m.ch, fg, bg);
    }
    put(r, c, code, attr) {
      if (r < 0 || r >= ROWS || c < 0 || c >= COLS) return;
      const i = r * COLS + c;
      if (this.chars[i] === code && this.attrs[i] === attr) return;
      this.chars[i] = code; this.attrs[i] = attr;
      this.drawCell(r + 1, c + 1);
    }
    // text at r,c, wrapping at the right edge; leaves the output position after it
    text(r, c, s, attr) {
      for (let k = 0; k < s.length; k++) {
        if (c >= COLS) { c = 0; r++; }
        if (r >= ROWS) { this.scroll(attr); r = ROWS - 1; }
        this.put(r, c, s.charCodeAt(k) & 255, attr);
        c++;
      }
      this.r = r; this.c = c;
    }
    fill(r1, c1, r2, c2, code, attr) {
      for (let r = Math.max(0, r1); r <= Math.min(ROWS - 1, r2); r++) for (let c = Math.max(0, c1); c <= Math.min(COLS - 1, c2); c++) this.put(r, c, code, attr);
    }
    clearAll(attr) { this.fill(0, 0, ROWS - 1, COLS - 1, 32, attr); this.r = 0; this.c = 0; }
    scroll(attr) {
      this.chars.copyWithin(0, COLS, ROWS * COLS);
      this.attrs.copyWithin(0, COLS, ROWS * COLS);
      this.chars.fill(32, (ROWS - 1) * COLS);
      this.attrs.fill(attr, (ROWS - 1) * COLS);
      for (let r = 1; r <= ROWS; r++) for (let c = 1; c <= COLS; c++) this.drawCell(r, c);
    }
    // ? starts a new line
    newline(attr) {
      this.c = 0;
      if (this.r >= ROWS - 1) this.scroll(attr); else this.r++;
    }
    // blinking text turns on and off; returns true when the picture changed
    blink(now) {
      const on = Math.floor(now / 267) % 2 === 0;
      if (on === this.blinkOn) return false;
      this.blinkOn = on;
      let any = false;
      for (let i = 0; i < ROWS * COLS; i++) if (this.attrs[i] & 0x80) { this.drawCell(Math.floor(i / COLS) + 1, (i % COLS) + 1); any = true; }
      return any;
    }
    // the blinking text cursor the view draws while dBase waits for typing
    showCursor(r, c, attr) {
      this.cursor = r == null ? null : { r, c };
      if (r != null) { this.row = r + 1; this.col = c + 1; this.fg = attr & 15; }
      this.dirty = true;
    }
  }

  DB.Screen = Screen;
  DB.ROWS = ROWS; DB.COLS = COLS;
})();
