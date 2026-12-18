/* Screen emulation for the QBasic engine: text + graphics modes, palettes,
   drawing primitives and text output. Everything is drawn into an indexed
   framebuffer (one byte per pixel) and converted to RGB when rendered. */
(function () {
  'use strict';
  const QB = window.QB = window.QB || {};

  // ---------- fonts ----------
  const FONTS = {};
  function decodeFont(key) {
    if (FONTS[key]) return FONTS[key];
    const d = QB.FONT_DATA[key];
    const bin = atob(d.b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return (FONTS[key] = { h: d.h, bytes });
  }

  // ---------- palettes ----------
  const CGA16 = [
    [0, 0, 0], [0, 0, 170], [0, 170, 0], [0, 170, 170], [170, 0, 0], [170, 0, 170], [170, 85, 0], [170, 170, 170],
    [85, 85, 85], [85, 85, 255], [85, 255, 85], [85, 255, 255], [255, 85, 85], [255, 85, 255], [255, 255, 85], [255, 255, 255]
  ];
  // EGA 64-colour value (rgbRGB bits) -> RGB
  function ega64(v) {
    const c = (hi, lo) => ((v >> hi) & 1) * 170 + ((v >> lo) & 1) * 85;
    return [c(2, 5), c(1, 4), c(0, 3)];
  }
  const EGA_DEFAULT = [0, 1, 2, 3, 4, 5, 20, 7, 56, 57, 58, 59, 60, 61, 62, 63];

  // Default VGA mode 13h palette (6-bit DAC values)
  function vgaDefaultPalette() {
    const p = [];
    for (let i = 0; i < 16; i++) p.push(CGA16[i].map(v => Math.round(v * 63 / 255)));
    const greys = [0, 5, 8, 11, 14, 17, 20, 24, 28, 32, 36, 40, 45, 50, 56, 63];
    greys.forEach(g => p.push([g, g, g]));
    const blocks = [
      [63, 0, 16, 31, 47], [63, 31, 39, 47, 55], [63, 45, 49, 54, 58],
      [28, 0, 7, 14, 21], [28, 14, 17, 21, 24], [28, 20, 22, 24, 26],
      [16, 0, 4, 8, 12], [16, 8, 10, 12, 14], [16, 11, 12, 13, 15]
    ];
    for (const [hi, lo, m1, m2, m3] of blocks) {
      const ramp = [lo, m1, m2, m3, hi], down = [hi, m3, m2, m1];
      // blue -> magenta -> red -> yellow -> green -> cyan -> (blue)
      for (let i = 0; i < 4; i++) p.push([ramp[i], lo, hi]);
      for (let i = 0; i < 4; i++) p.push([hi, lo, down[i]]);
      for (let i = 0; i < 4; i++) p.push([hi, ramp[i], lo]);
      for (let i = 0; i < 4; i++) p.push([down[i], hi, lo]);
      for (let i = 0; i < 4; i++) p.push([lo, hi, ramp[i]]);
      for (let i = 0; i < 4; i++) p.push([lo, down[i], hi]);
    }
    while (p.length < 256) p.push([0, 0, 0]);
    return p;                       // 6-bit DAC values
  }
  const VGA256_6 = vgaDefaultPalette();
  const EGA64_6 = []; for (let v = 0; v < 64; v++) EGA64_6.push(ega64(v).map(x => Math.round(x * 63 / 255)));
  const to8 = v => Math.round((v & 63) * 255 / 63);
  const PAGES = { 0: 8, 1: 1, 2: 1, 7: 8, 8: 4, 9: 2, 11: 1, 12: 1, 13: 1 };

  const MODES = {
    0: { w: 720, h: 400, cols: 80, rows: 25, cw: 9, ch: 16, colors: 16, font: 'f16', text: true },
    1: { w: 320, h: 200, cols: 40, rows: 25, cw: 8, ch: 8, colors: 4, font: 'f8' },
    2: { w: 640, h: 200, cols: 80, rows: 25, cw: 8, ch: 8, colors: 2, font: 'f8' },
    7: { w: 320, h: 200, cols: 40, rows: 25, cw: 8, ch: 8, colors: 16, font: 'f8' },
    8: { w: 640, h: 200, cols: 80, rows: 25, cw: 8, ch: 8, colors: 16, font: 'f8' },
    9: { w: 640, h: 350, cols: 80, rows: 25, cw: 8, ch: 14, colors: 16, font: 'f14' },
    11: { w: 640, h: 480, cols: 80, rows: 30, cw: 8, ch: 16, colors: 2, font: 'f16' },
    12: { w: 640, h: 480, cols: 80, rows: 30, cw: 8, ch: 16, colors: 16, font: 'f16' },
    13: { w: 320, h: 200, cols: 40, rows: 25, cw: 8, ch: 8, colors: 256, font: 'f8' }
  };

  class Screen {
    constructor() {
      this.onBeep = null;
      this.setMode(0, true);
    }

    // ----- mode & palette -----
    setMode(mode, force, geom) {
      const m = geom || MODES[mode];
      if (!m) throw new QB.BasicError(5);
      if (!force && !geom && mode === this.mode && !this.m.custom) return;
      this.mode = mode;
      this.m = m;
      this.w = m.w; this.h = m.h;
      this.cols = m.cols; this.rows = m.rows;
      this.font = decodeFont(m.font);
      this.isText = !!m.text;
      const pageCount = m.pages || PAGES[mode] || 1;
      this.pages = [];
      for (let i = 0; i < pageCount; i++) {
        this.pages.push({
          fb: new Uint8Array(m.w * m.h),
          chars: this.isText ? new Uint8Array(m.cols * m.rows).fill(32) : null,
          attrs: this.isText ? new Uint8Array(m.cols * m.rows).fill(7) : null
        });
      }
      this.apage = 0; this.vpage = 0;
      this.usePage(0);
      this.resetPalette();
      this.fg = this.isText ? 7 : (m.colors === 256 ? 15 : m.colors - 1);
      this.bg = 0;
      this.viewTop = 1; this.viewBottom = this.rows - 1;
      if (this.isText) this.viewBottom = this.rows - 1;
      this.row = 1; this.col = 1;
      this.resetView();
      this.cursorVisible = false;
      this.dirty = true;
      this.sizeChanged = true;
    }
    // ----- pages (SCREEN mode,,apage,vpage and PCOPY) -----
    usePage(p) {
      const pg = this.pages[p];
      this.fb = pg.fb; this.chars = pg.chars; this.attrs = pg.attrs;
    }
    setPages(a, v) {
      if (a != null) { if (a < 0 || a >= this.pages.length) throw new QB.BasicError(5); this.apage = a; this.usePage(a); }
      if (v != null) { if (v < 0 || v >= this.pages.length) throw new QB.BasicError(5); this.vpage = v; }
      this.dirty = true;
    }
    pcopy(src, dst) {
      if (src < 0 || dst < 0 || src >= this.pages.length || dst >= this.pages.length) throw new QB.BasicError(5);
      const s = this.pages[src], d = this.pages[dst];
      d.fb.set(s.fb);
      if (s.chars) { d.chars.set(s.chars); d.attrs.set(s.attrs); }
      if (dst === this.vpage) this.dirty = true;
    }
    // WIDTH in text mode: 40 or 80 columns, 25, 43 or 50 rows
    setTextSize(cols, rows) {
      if (!this.isText) return;
      cols = cols || this.cols; rows = rows || this.rows;
      if ((cols !== 40 && cols !== 80) || [25, 43, 50].indexOf(rows) < 0) throw new QB.BasicError(5);
      if (cols === this.cols && rows === this.rows) return;
      const ch = rows === 25 ? 16 : 8;
      this.setMode(0, true, { w: cols * 9, h: rows * ch, cols, rows, cw: 9, ch, colors: 16, font: ch === 16 ? 'f16' : 'f8', text: true, custom: true, pages: rows === 25 ? 8 : 4 });
    }

    // ----- palette: VGA DAC (256 x 6-bit RGB) behind 16 attribute registers -----
    resetPalette() {
      const m = this.m;
      this.pal = this.pal || new Uint32Array(256);
      this.dac = [];
      if (m.colors === 256) for (let i = 0; i < 256; i++) this.dac.push(VGA256_6[i].slice());
      else { for (let v = 0; v < 64; v++) this.dac.push(EGA64_6[v].slice()); while (this.dac.length < 256) this.dac.push([0, 0, 0]); }
      this.atr = EGA_DEFAULT.slice();
      this.cgaPalette = 1; this.cgaBg = 0;
      if (m.colors === 4) this.applyCga();
      else if (m.colors === 2) { this.atr[0] = 0; this.atr[1] = 63; }
      this.recompute();
    }
    recompute() {
      const pal = this.pal, dac = this.dac;
      const rgb = d => ((255 << 24) | (to8(d[2]) << 16) | (to8(d[1]) << 8) | to8(d[0])) >>> 0;
      if (this.m.colors === 256) for (let i = 0; i < 256; i++) pal[i] = rgb(dac[i]);
      else for (let a = 0; a < 16; a++) pal[a] = rgb(dac[this.atr[a] & 255]);
      this.dirty = true;
    }
    applyCga() {
      const set = this.cgaPalette ? [11, 13, 15] : [10, 12, 14];
      this.atr[0] = EGA_DEFAULT[this.cgaBg & 15];
      for (let i = 0; i < 3; i++) this.atr[i + 1] = EGA_DEFAULT[set[i]];
    }
    setCgaPalette(p, bg) {
      this.cgaPalette = p & 1;
      if (bg != null) this.cgaBg = bg & 15;
      this.applyCga(); this.recompute();
    }
    setDac(i, rgb6) { this.dac[i & 255] = rgb6.map(v => v & 63); this.recompute(); }
    getDac(i) { return this.dac[i & 255]; }
    // PALETTE attr, color
    palette(attr, color) {
      const m = this.m;
      if (attr < 0 || attr > (m.colors === 256 ? 255 : 15)) throw new QB.BasicError(5);
      if (m.colors === 256 || this.mode === 12 || this.mode === 11) {
        const d = [color & 63, (color >> 8) & 63, (color >> 16) & 63];
        this.dac[m.colors === 256 ? attr : this.atr[attr] & 255] = d;
      } else if (this.mode === 9 || this.isText) this.atr[attr] = color & 63;
      else this.atr[attr] = EGA_DEFAULT[color & 15];
      this.recompute();
    }
    // COLOR statement
    color(fg, bg, border) {
      const m = this.m;
      if (this.isText) {
        if (fg != null) this.fg = fg & 31;
        if (bg != null) this.bg = bg & 7;
        return;
      }
      if (m.colors === 4) {               // SCREEN 1: COLOR background, palette
        if (fg != null) this.cgaBg = fg & 15;
        if (bg != null) this.cgaPalette = bg & 1;
        this.applyCga(); this.recompute();
        return;
      }
      if (fg != null) {
        if (fg < 0 || fg >= m.colors) throw new QB.BasicError(5);
        this.fg = fg;
      }
      if (bg != null && (this.mode === 7 || this.mode === 8 || this.mode === 9)) {
        this.atr[0] = this.mode === 9 ? bg & 63 : EGA_DEFAULT[bg & 15];
        this.recompute();
      }
    }
    get maxColor() { return this.isText ? 15 : this.m.colors - 1; }
    colorArg(c) {
      if (c == null) return this.fg;
      return c & (this.m.colors === 256 ? 255 : this.m.colors - 1);
    }

    // ----- viewport / window -----
    resetView() {
      this.vx1 = 0; this.vy1 = 0; this.vx2 = this.w - 1; this.vy2 = this.h - 1;
      this.viewScreen = false; this.hasView = false;
      this.win = null;
      this.lastX = Math.floor(this.w / 2); this.lastY = Math.floor(this.h / 2);
    }
    setView(x1, y1, x2, y2, screenCoords) {
      x1 = Math.round(x1); y1 = Math.round(y1); x2 = Math.round(x2); y2 = Math.round(y2);
      if (x1 > x2) [x1, x2] = [x2, x1];
      if (y1 > y2) [y1, y2] = [y2, y1];
      if (x1 < 0 || y1 < 0 || x2 >= this.w || y2 >= this.h) throw new QB.BasicError(5);
      this.vx1 = x1; this.vy1 = y1; this.vx2 = x2; this.vy2 = y2;
      this.viewScreen = !!screenCoords; this.hasView = true;
      this.lastX = (x2 - x1) / 2; this.lastY = (y2 - y1) / 2;
      if (this.win) this.setWindow(this.win.x1, this.win.y1, this.win.x2, this.win.y2, this.win.screen);
    }
    setWindow(x1, y1, x2, y2, screen) {
      if (x1 === x2 || y1 === y2) throw new QB.BasicError(5);
      if (x1 > x2) [x1, x2] = [x2, x1];
      if (y1 > y2) [y1, y2] = [y2, y1];
      this.win = { x1, y1, x2, y2, screen: !!screen };
      this.lastX = (x1 + x2) / 2; this.lastY = (y1 + y2) / 2;
    }
    clearWindow() {
      this.win = null;
      this.lastX = (this.vx2 - this.vx1) / 2; this.lastY = (this.vy2 - this.vy1) / 2;
    }
    // logical -> physical (float)
    px(x) {
      const w = this.win;
      if (w) x = (x - w.x1) * (this.vx2 - this.vx1) / (w.x2 - w.x1);
      return this.viewScreen ? x : x + this.vx1;
    }
    py(y) {
      const w = this.win;
      if (w) {
        y = w.screen ? (y - w.y1) * (this.vy2 - this.vy1) / (w.y2 - w.y1)
          : (w.y2 - y) * (this.vy2 - this.vy1) / (w.y2 - w.y1);
      }
      return this.viewScreen ? y : y + this.vy1;
    }
    scaleX(d) { const w = this.win; return w ? d * (this.vx2 - this.vx1) / (w.x2 - w.x1) : d; }

    // ----- pixel primitives (physical coordinates, clipped to viewport) -----
    pset(x, y, c) {
      if (x < this.vx1 || x > this.vx2 || y < this.vy1 || y > this.vy2) return;
      this.fb[y * this.w + x] = c;
      this.dirty = true;
    }
    point(x, y) {
      if (x < 0 || x >= this.w || y < 0 || y >= this.h) return -1;
      return this.fb[y * this.w + x];
    }
    hline(x1, x2, y, c) {
      if (y < this.vy1 || y > this.vy2) return;
      if (x1 > x2) [x1, x2] = [x2, x1];
      if (x1 < this.vx1) x1 = this.vx1;
      if (x2 > this.vx2) x2 = this.vx2;
      if (x1 > x2) return;
      this.fb.fill(c, y * this.w + x1, y * this.w + x2 + 1);
      this.dirty = true;
    }
    line(x1, y1, x2, y2, c, style) {
      // clip to the viewport first (Liang-Barsky), so huge coordinates cost nothing
      if (style == null) {
        const L = this.vx1, R = this.vx2, T = this.vy1, B = this.vy2;
        const ddx = x2 - x1, ddy = y2 - y1;
        let t0 = 0, t1 = 1;
        const edges = [[-ddx, x1 - L], [ddx, R - x1], [-ddy, y1 - T], [ddy, B - y1]];
        for (const [p, q] of edges) {
          if (p === 0) { if (q < 0) return 0; continue; }
          const r = q / p;
          if (p < 0) { if (r > t1) return 0; if (r > t0) t0 = r; }
          else { if (r < t0) return 0; if (r < t1) t1 = r; }
        }
        if (t0 > 0 || t1 < 1) {
          const nx1 = Math.round(x1 + t0 * ddx), ny1 = Math.round(y1 + t0 * ddy);
          x2 = Math.round(x1 + t1 * ddx); y2 = Math.round(y1 + t1 * ddy);
          x1 = nx1; y1 = ny1;
        }
      }
      let dx = Math.abs(x2 - x1), dy = Math.abs(y2 - y1);
      const sx = x1 < x2 ? 1 : -1, sy = y1 < y2 ? 1 : -1;
      let err = dx - dy, bit = 0x8000;
      const n = Math.max(dx, dy);
      for (let i = 0; i <= n; i++) {
        if (style == null || (style & bit)) this.pset(x1, y1, c);
        bit = bit === 1 ? 0x8000 : bit >> 1;
        const e2 = 2 * err;
        if (e2 > -dy) { err -= dy; x1 += sx; }
        if (e2 < dx) { err += dx; y1 += sy; }
      }
      return n + 1;
    }
    box(x1, y1, x2, y2, c, fill, style) {
      if (x1 > x2) [x1, x2] = [x2, x1];
      if (y1 > y2) [y1, y2] = [y2, y1];
      if (fill) {
        const ya = Math.max(y1, this.vy1), yb = Math.min(y2, this.vy2);
        for (let y = ya; y <= yb; y++) this.hline(x1, x2, y, c);
        return Math.max(0, Math.min(x2, this.vx2) - Math.max(x1, this.vx1) + 1) * Math.max(0, yb - ya + 1);
      }
      this.line(x1, y1, x2, y1, c, style);
      this.line(x1, y2, x2, y2, c, style);
      this.line(x1, y1, x1, y2, c, style);
      this.line(x2, y1, x2, y2, c, style);
      return 2 * (x2 - x1 + y2 - y1);
    }
    // Ellipse / arc. Angles in radians, counter-clockwise from 3 o'clock.
    circle(cx, cy, rx, ry, c, start, end) {
      rx = Math.max(0, Math.round(rx)); ry = Math.max(0, Math.round(ry));
      if (rx > 32767 || ry > 32767) throw new QB.BasicError(6);
      // nothing to draw if the whole ellipse is outside the viewport
      if (cx + rx < this.vx1 || cx - rx > this.vx2 || cy + ry < this.vy1 || cy - ry > this.vy2) return 0;
      const arc = start != null || end != null;
      let a1 = 0, a2 = 2 * Math.PI, line1 = false, line2 = false;
      if (arc) {
        a1 = start == null ? 0 : start; a2 = end == null ? 2 * Math.PI : end;
        if (a1 < 0) { line1 = true; a1 = -a1; }
        if (a2 < 0) { line2 = true; a2 = -a2; }
        if (a1 > 2 * Math.PI + 1e-6 || a2 > 2 * Math.PI + 1e-6) throw new QB.BasicError(5);
      }
      const inArc = (dx, dy) => {
        if (!arc) return true;
        let a = Math.atan2(-dy / (ry || 1), dx / (rx || 1));
        if (a < 0) a += 2 * Math.PI;
        return a1 <= a2 ? (a >= a1 - 1e-9 && a <= a2 + 1e-9) : (a >= a1 - 1e-9 || a <= a2 + 1e-9);
      };
      const plot = (dx, dy) => { if (inArc(dx, dy)) this.pset(cx + dx, cy + dy, c); };
      const plot4 = (x, y) => { plot(x, y); plot(-x, y); plot(x, -y); plot(-x, -y); };
      // midpoint ellipse
      if (rx === 0 || ry === 0) {
        if (rx === 0) for (let y = -ry; y <= ry; y++) plot(0, y);
        else for (let x = -rx; x <= rx; x++) plot(x, 0);
      } else {
        let x = 0, y = ry;
        const a2r = rx * rx, b2r = ry * ry;
        let d1 = b2r - a2r * ry + 0.25 * a2r;
        let dx = 2 * b2r * x, dy = 2 * a2r * y;
        while (dx < dy) {
          plot4(x, y);
          if (d1 < 0) { x++; dx += 2 * b2r; d1 += dx + b2r; }
          else { x++; y--; dx += 2 * b2r; dy -= 2 * a2r; d1 += dx - dy + b2r; }
        }
        let d2 = b2r * (x + 0.5) * (x + 0.5) + a2r * (y - 1) * (y - 1) - a2r * b2r;
        while (y >= 0) {
          plot4(x, y);
          if (d2 > 0) { y--; dy -= 2 * a2r; d2 += a2r - dy; }
          else { y--; x++; dx += 2 * b2r; dy -= 2 * a2r; d2 += dx - dy + a2r; }
        }
      }
      if (line1) this.line(cx, cy, Math.round(cx + rx * Math.cos(a1)), Math.round(cy - ry * Math.sin(a1)), c);
      if (line2) this.line(cx, cy, Math.round(cx + rx * Math.cos(a2)), Math.round(cy - ry * Math.sin(a2)), c);
      return Math.round(2 * Math.PI * Math.max(rx, ry));
    }
    // Flood fill bounded by border colour. Returns number of pixels touched.
    paint(x, y, fill, border) {
      const { w, fb } = this;
      const x1 = this.vx1, x2 = this.vx2, y1 = this.vy1, y2 = this.vy2;
      if (x < x1 || x > x2 || y < y1 || y > y2) return 0;
      if (fb[y * w + x] === border) return 0;
      const seen = new Uint8Array(fb.length);
      const stack = [x, y];
      let count = 0;
      while (stack.length) {
        const sy = stack.pop(), sx = stack.pop();
        let i = sy * w + sx;
        if (seen[i] || fb[i] === border) continue;
        let lx = sx, rx = sx;
        while (lx > x1 && fb[i - (sx - lx) - 1] !== border && !seen[i - (sx - lx) - 1]) lx--;
        while (rx < x2 && fb[i + (rx - sx) + 1] !== border && !seen[i + (rx - sx) + 1]) rx++;
        const row = sy * w;
        for (let xx = lx; xx <= rx; xx++) { fb[row + xx] = fill; seen[row + xx] = 1; }
        count += rx - lx + 1;
        for (const ny of [sy - 1, sy + 1]) {
          if (ny < y1 || ny > y2) continue;
          const nrow = ny * w;
          let inRun = false;
          for (let xx = lx; xx <= rx; xx++) {
            const ok = fb[nrow + xx] !== border && !seen[nrow + xx];
            if (ok && !inRun) { stack.push(xx, ny); inRun = true; } else if (!ok) inRun = false;
          }
        }
      }
      this.dirty = true;
      return count;
    }
    getImage(x1, y1, x2, y2) {
      if (x1 > x2) [x1, x2] = [x2, x1];
      if (y1 > y2) [y1, y2] = [y2, y1];
      if (x1 < 0 || y1 < 0 || x2 >= this.w || y2 >= this.h) throw new QB.BasicError(5);
      const iw = x2 - x1 + 1, ih = y2 - y1 + 1;
      const data = new Uint8Array(iw * ih);
      for (let r = 0; r < ih; r++) data.set(this.fb.subarray((y1 + r) * this.w + x1, (y1 + r) * this.w + x2 + 1), r * iw);
      return { w: iw, h: ih, data };
    }
    putImage(x, y, img, action) {
      const { w: iw, h: ih, data } = img;
      if (x < this.vx1 || y < this.vy1 || x + iw - 1 > this.vx2 || y + ih - 1 > this.vy2) throw new QB.BasicError(5);
      const mask = this.m.colors === 256 ? 255 : this.m.colors - 1;
      for (let r = 0; r < ih; r++) {
        let o = (y + r) * this.w + x, s = r * iw;
        for (let cI = 0; cI < iw; cI++, o++, s++) {
          const p = data[s], d = this.fb[o];
          switch (action) {
            case 'PSET': this.fb[o] = p; break;
            case 'PRESET': this.fb[o] = (~p) & mask; break;
            case 'AND': this.fb[o] = d & p; break;
            case 'OR': this.fb[o] = d | p; break;
            default: this.fb[o] = d ^ p;
          }
        }
      }
      this.dirty = true;
      return iw * ih;
    }
    // CLS
    cls(mode) {
      if (this.isText) {
        for (let r = this.viewTop; r <= this.rows; r++) this.clearTextRow(r);
        this.row = this.viewTop; this.col = 1;
        this.dirty = true;
        return;
      }
      if ((mode == null && this.hasView) || mode === 1) {
        for (let y = this.vy1; y <= this.vy2; y++) this.fb.fill(0, y * this.w + this.vx1, y * this.w + this.vx2 + 1);
      } else if (mode === 2) {
        const top = (this.viewTop - 1) * this.m.ch, bot = this.viewBottom * this.m.ch;
        this.fb.fill(0, top * this.w, bot * this.w);
      } else {
        this.fb.fill(0);
      }
      if (mode !== 1) { this.row = this.viewTop; this.col = 1; }
      if (this.win) { this.lastX = (this.win.x1 + this.win.x2) / 2; this.lastY = (this.win.y1 + this.win.y2) / 2; }
      else { this.lastX = (this.vx2 - this.vx1) / 2; this.lastY = (this.vy2 - this.vy1) / 2; }
      this.dirty = true;
    }

    // ----- text -----
    clearTextRow(r) {
      const o = (r - 1) * this.cols;
      this.chars.fill(32, o, o + this.cols);
      this.attrs.fill((this.bg << 4) | (this.fg & 15), o, o + this.cols);
      for (let c = 1; c <= this.cols; c++) this.drawCell(r, c);
    }
    // text cell on any page (used for writes to video memory at &HB800)
    setCellOnPage(p, idx, ch, at) {
      const pg = this.pages[p];
      if (!pg || !pg.chars || idx < 0 || idx >= pg.chars.length) return;
      if (ch != null) pg.chars[idx] = ch;
      if (at != null) pg.attrs[idx] = at;
      const save = [this.fb, this.chars, this.attrs];
      this.fb = pg.fb; this.chars = pg.chars; this.attrs = pg.attrs;
      this.drawCell(Math.floor(idx / this.cols) + 1, (idx % this.cols) + 1);
      [this.fb, this.chars, this.attrs] = save;
      if (p === this.vpage) this.dirty = true;
    }
    // SCREEN(row, col[, colorflag]): character (or colour) at a text position
    readCell(r, c, wantColor) {
      if (r < 1 || r > this.rows || c < 1 || c > this.cols) throw new QB.BasicError(5);
      if (this.isText) {
        const i = (r - 1) * this.cols + (c - 1);
        return wantColor ? this.attrs[i] : this.chars[i];
      }
      const cw = this.m.cw, ch = this.font.h, x0 = (c - 1) * cw, y0 = (r - 1) * this.m.ch;
      const rows = []; let colour = 0;
      for (let y = 0; y < ch; y++) {
        let bits = 0;
        for (let x = 0; x < 8; x++) { const v = this.fb[(y0 + y) * this.w + x0 + x]; if (v) { bits |= 0x80 >> x; colour = v; } }
        rows.push(bits);
      }
      if (wantColor) return colour;
      const fbytes = this.font.bytes;
      const order = [];
      for (let k = 32; k < 127; k++) order.push(k);
      for (let k = 0; k < 256; k++) if (k < 32 || k >= 127) order.push(k);
      for (const k of order) {
        let ok = true;
        for (let y = 0; y < ch && ok; y++) if (fbytes[k * ch + y] !== rows[y]) ok = false;
        if (ok) return k;
      }
      return 0;
    }
    drawCell(r, c) {
      // text mode only
      const i = (r - 1) * this.cols + (c - 1);
      const ch = this.chars[i], at = this.attrs[i];
      this.drawGlyph(ch, (c - 1) * this.m.cw, (r - 1) * this.m.ch, at & 15, (at >> 4) & 7);
    }
    drawGlyph(code, x0, y0, fg, bg) {
      const f = this.font, h = f.h, cw = this.m.cw, w = this.w, fb = this.fb;
      const base = code * h;
      const ninth = cw === 9 && code >= 0xC0 && code <= 0xDF;
      for (let y = 0; y < h && y0 + y < this.h; y++) {
        const bits = f.bytes[base + y];
        let o = (y0 + y) * w + x0;
        for (let x = 0; x < 8; x++) fb[o + x] = (bits & (0x80 >> x)) ? fg : bg;
        if (cw === 9) fb[o + 8] = (ninth && (bits & 1)) ? fg : bg;
      }
      this.dirty = true;
    }
    putChar(code) {
      if (this.col > this.cols) this.newline();
      const r = this.row, c = this.col;
      if (this.isText) {
        const i = (r - 1) * this.cols + (c - 1);
        this.chars[i] = code;
        this.attrs[i] = ((this.bg & 7) << 4) | (this.fg & 15);
        this.drawCell(r, c);
      } else {
        const fg = this.m.colors === 256 ? this.fg & 255 : this.fg;
        this.drawGlyph(code, (c - 1) * this.m.cw, (r - 1) * this.m.ch, fg, 0);
      }
      this.col++;
    }
    newline() {
      this.col = 1;
      if (this.row >= this.viewBottom) {
        if (this.row === this.viewBottom || this.row > this.viewBottom) {
          this.scrollUp();
          this.row = this.viewBottom;
        }
      } else this.row++;
    }
    scrollUp() {
      const top = this.viewTop, bot = this.viewBottom;
      if (this.isText) {
        const cols = this.cols;
        this.chars.copyWithin((top - 1) * cols, top * cols, bot * cols);
        this.attrs.copyWithin((top - 1) * cols, top * cols, bot * cols);
        const o = (bot - 1) * cols;
        this.chars.fill(32, o, o + cols);
        this.attrs.fill((this.bg << 4) | (this.fg & 15), o, o + cols);
        for (let r = top; r <= bot; r++) for (let c = 1; c <= cols; c++) this.drawCell(r, c);
      } else {
        const ch = this.m.ch, w = this.w;
        this.fb.copyWithin((top - 1) * ch * w, top * ch * w, bot * ch * w);
        this.fb.fill(0, (bot - 1) * ch * w, bot * ch * w);
      }
      this.dirty = true;
    }
    // Write a string with control-character handling (as PRINT does)
    write(s) {
      for (let i = 0; i < s.length; i++) {
        const code = s.charCodeAt(i) & 255;
        switch (code) {
          case 7: if (this.onBeep) this.onBeep(); break;
          case 9: { const n = 8 - ((this.col - 1) % 8); for (let k = 0; k < n; k++) this.putChar(32); break; }
          case 10: this.newline(); break;
          case 11: this.row = this.viewTop; this.col = 1; break;
          case 12: this.cls(); break;
          case 13: this.newline(); break;
          case 28: if (this.col < this.cols) this.col++; break;
          case 29: if (this.col > 1) this.col--; break;
          case 30: if (this.row > this.viewTop) this.row--; break;
          case 31: if (this.row < this.viewBottom) this.row++; break;
          default: this.putChar(code);
        }
      }
    }
    locate(r, c) {
      if (r != null) {
        if (r < 1 || r > this.rows) throw new QB.BasicError(5);
        this.row = r;
      }
      if (c != null) {
        if (c < 1 || c > this.cols) throw new QB.BasicError(5);
        this.col = c;
      }
    }
    viewPrint(top, bottom) {
      if (top == null) { this.viewTop = 1; this.viewBottom = this.rows - 1; }
      else {
        if (top < 1 || bottom > this.rows || top > bottom) throw new QB.BasicError(5);
        this.viewTop = top; this.viewBottom = bottom;
      }
      this.row = this.viewTop; this.col = 1;
    }

    // ----- rendering -----
    render(imageData, cursorOn) {
      const out = new Uint32Array(imageData.data.buffer);
      const fb = this.pages[this.vpage].fb, pal = this.pal;
      for (let i = 0; i < fb.length; i++) out[i] = pal[fb[i]];
      if (cursorOn && this.apage === this.vpage) {
        const cw = this.m.cw, ch = this.m.ch;
        const x0 = (Math.min(this.col, this.cols) - 1) * cw, y0 = (this.row - 1) * ch;
        const col = this.isText ? pal[this.fg & 15] : pal[this.fg & 255];
        for (let y = ch - 2; y < ch; y++) for (let x = 0; x < cw; x++) {
          const yy = y0 + y, xx = x0 + x;
          if (yy < this.h && xx < this.w) out[yy * this.w + xx] = col;
        }
      }
      this.dirty = false;
    }
  }

  QB.Screen = Screen;
  QB.SCREEN_MODES = MODES;
})();
