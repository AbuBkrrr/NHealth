// N-Health film toolkit shared by the pitch and the explainer: phone frame around REAL screenshots,
// kinetic type, the ECG/pulse line, the logo (drawn from brand/logo.svg's geometry), chips, grain.
// Everything is a pure function of its arguments (beats u in, pixels out).
import * as M from './motion.js';

const { W, H, FORMAT, E, prog, lerp, clamp, springU, SPRING, font, rrect, hash01, noise1 } = M;

export const C = {
  night: '#07111F', night2: '#0E1E36', red: '#E53935', blue: '#1A73E8', deep: '#0B4FB3', sky: '#2B8AF7',
  purple: '#7C4DFF', purpleDeep: '#4527A0', white: '#FFFFFF', paper: '#F5F7FA', ink: '#0F1B2D', grey: '#5F6368', line: '#DADCE0',
};
export const DISPLAY = 'Display', UI = 'UI';

export const lang = () => (M.CFG && M.CFG.lang) || 'en';
/** copy table entry -> string for the film's language */
export const L = (o) => (typeof o === 'string' ? o : o[lang()] ?? o.en);

// ---------------------------------------------------------------- text
export function wrap(ctx, str, f, maxW, track = 0) {
  ctx.font = f;
  const words = str.split(' ');
  const lines = [];
  let cur = '';
  for (const w of words) {
    const t = cur ? cur + ' ' + w : w;
    if (M.layout(ctx, t, f, track).width > maxW && cur) { lines.push(cur); cur = w; } else cur = t;
  }
  if (cur) lines.push(cur);
  return lines;
}

/** Largest size (<= max) at which `str` wraps into <= maxLines inside maxW. */
export function fitWrap(ctx, str, weight, family, maxW, max, maxLines, track = -0.03) {
  for (let s = max; s > 20; s -= 4) {
    const lines = wrap(ctx, str, font(s, weight, family), maxW, track * s);
    if (lines.length <= maxLines) return { size: s, lines };
  }
  return { size: 20, lines: wrap(ctx, str, font(20, weight, family), maxW) };
}

/**
 * Headline that rises out of a mask line by line, per glyph, on springs; exits upward at uOut.
 * Returns the y below the block. align: 'left' | 'center'.
 */
export function headline(ctx, str, x, y, maxW, { size = 120, maxLines = 3, color = C.ink, u, u0, uOut = 1e9, align = 'left', accent = null, accentColor = C.blue, lineH = 1.02, weight = 900, spring = SPRING.snappy } = {}) {
  const fit = fitWrap(ctx, str, weight, DISPLAY, maxW, size, maxLines);
  const s = fit.size, f = font(s, weight, DISPLAY), track = -0.035 * s;
  let yy = y;
  fit.lines.forEach((line, li) => {
    const Lo = M.layout(ctx, line, f, track);
    const x0 = align === 'center' ? x + (maxW - Lo.width) / 2 : x;
    const base = yy + s * 0.86;
    const out = E.inCubic(prog(u, uOut + li * 0.06, uOut + 0.5 + li * 0.06));
    ctx.save(); ctx.beginPath(); ctx.rect(x0 - s, base - s * 1.05 - out * s * 1.2, Lo.width + 2 * s, s * 1.35); ctx.clip();
    Lo.glyphs.forEach((g, j) => {
      const k = springU(u, u0 + li * 0.22 + j * 0.018, spring);
      if (k <= 0) return;
      const word = accent && line.includes(accent) && j >= line.indexOf(accent) && j < line.indexOf(accent) + accent.length;
      M.glyph(ctx, g.ch, x0 + g.cx, base + (1 - k) * s * 1.1 - out * s * 1.3, f, word ? accentColor : color);
    });
    ctx.restore();
    yy += s * lineH;
  });
  return yy;
}

/** Body text: wraps, slides up and fades in line by line. Returns y below. */
export function body(ctx, str, x, y, maxW, { size = 40, color = C.grey, u, u0, uOut = 1e9, align = 'left', weight = 600, lineH = 1.3, maxLines = 4 } = {}) {
  const fit = fitWrap(ctx, str, weight, UI, maxW, size, maxLines, 0);
  const f = font(fit.size, weight, UI);
  let yy = y;
  fit.lines.forEach((line, i) => {
    const k = E.outCubic(prog(u, u0 + i * 0.12, u0 + 0.9 + i * 0.12));
    const o = 1 - E.inCubic(prog(u, uOut, uOut + 0.4));
    if (k <= 0 || o <= 0) { yy += fit.size * lineH; return; }
    ctx.globalAlpha = k * o;
    ctx.font = f; ctx.fillStyle = color; ctx.textAlign = align;
    ctx.fillText(line, align === 'center' ? x + maxW / 2 : x, yy + fit.size + (1 - k) * 30);
    ctx.textAlign = 'left'; ctx.globalAlpha = 1;
    yy += fit.size * lineH;
  });
  return yy;
}

/** Pill chip with optional emoji-free dot. */
export function chip(ctx, label, x, y, { size = 30, bg = C.blue, fg = C.white, k = 1, align = 'left' } = {}) {
  if (k <= 0) return 0;
  const f = font(size, 700, UI);
  ctx.font = f;
  const w = ctx.measureText(label).width + size * 1.3, h = size * 1.75;
  const x0 = align === 'center' ? x - w / 2 : x;
  ctx.save();
  ctx.translate(x0 + w / 2, y + h / 2); ctx.scale(k, k); ctx.translate(-(x0 + w / 2), -(y + h / 2));
  rrect(ctx, x0, y, w, h, h / 2); ctx.fillStyle = bg; ctx.fill();
  ctx.fillStyle = fg; ctx.fillText(label, x0 + size * 0.65, y + h * 0.68);
  ctx.restore();
  return w;
}

// ---------------------------------------------------------------- phone
const SCREEN_AR = 412 / 892;          // the captured viewport (412 x 892 css px)
/**
 * A phone holding a real screenshot. cx, cy = centre; h = body height.
 * yaw: -1..1 fake 3-D turn (scaleX + skew), rot: radians, scroll: px of the full-page shot (css px),
 * img: viewport shot, full: optional full-page shot used when scroll > 0.
 */
export function phone(ctx, img, cx, cy, h, { yaw = 0, rot = 0, scroll = 0, full = null, alpha = 1, light = 0.5, shadow = 1, scale = 1 } = {}) {
  if (alpha <= 0 || !img) return;
  const bw = h * 0.49, bh = h;                 // body
  const pad = h * 0.022, sw = bw - pad * 2, sh = sw / SCREEN_AR;
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(cx, cy);
  ctx.rotate(rot);
  ctx.scale(scale, scale);
  // soft floor shadow (a gradient, not shadowBlur: cheap under motion blur)
  if (shadow > 0) {
    const g = ctx.createRadialGradient(bw * 0.08, bh * 0.52, 0, bw * 0.08, bh * 0.52, bw * 0.9);
    g.addColorStop(0, `rgba(0,0,0,${0.28 * shadow})`); g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.save(); ctx.scale(1, 0.22); ctx.fillStyle = g; ctx.fillRect(-bw * 1.2, bh * 2.1, bw * 2.6, bh * 1.2); ctx.restore();
  }
  // fake 3-D: squash in x, skew in y
  const sx = Math.cos(yaw * 0.9), sk = Math.sin(yaw * 0.9) * 0.16;
  ctx.transform(sx, sk, 0, 1, 0, 0);
  // body
  rrect(ctx, -bw / 2, -bh / 2, bw, bh, bw * 0.15);
  const bg = ctx.createLinearGradient(-bw / 2, 0, bw / 2, 0);
  bg.addColorStop(0, '#2A2F38'); bg.addColorStop(0.5, '#0C0E12'); bg.addColorStop(1, '#2A2F38');
  ctx.fillStyle = bg; ctx.fill();
  // screen
  const x0 = -sw / 2, y0 = -bh / 2 + (bh - sh) / 2;
  ctx.save();
  rrect(ctx, x0, y0, sw, sh, bw * 0.115); ctx.clip();
  ctx.fillStyle = '#fff'; ctx.fillRect(x0, y0, sw, sh);
  const src = scroll > 0 && full ? full : img;
  const k = src.naturalWidth / 412;                       // image px per css px
  const vh = 892 * k;
  const sy = clamp(scroll * k, 0, Math.max(0, src.naturalHeight - vh));
  ctx.drawImage(src, 0, sy, src.naturalWidth, vh, x0, y0, sw, sh);
  // glass sheen
  const gl = ctx.createLinearGradient(x0, y0, x0 + sw, y0 + sh);
  const p = clamp(light);
  gl.addColorStop(clamp(p - 0.25), 'rgba(255,255,255,0)');
  gl.addColorStop(clamp(p), 'rgba(255,255,255,0.16)');
  gl.addColorStop(clamp(p + 0.25), 'rgba(255,255,255,0)');
  ctx.fillStyle = gl; ctx.fillRect(x0, y0, sw, sh);
  ctx.restore();
  // dynamic island
  rrect(ctx, -sw * 0.14, y0 + sh * 0.012, sw * 0.28, sh * 0.026, sh * 0.013); ctx.fillStyle = '#05060A'; ctx.fill();
  // rim light
  rrect(ctx, -bw / 2 + 1, -bh / 2 + 1, bw - 2, bh - 2, bw * 0.15);
  ctx.strokeStyle = 'rgba(255,255,255,0.18)'; ctx.lineWidth = Math.max(1.5, h * 0.003); ctx.stroke();
  ctx.restore();
}

// ---------------------------------------------------------------- logo (geometry of brand/logo.svg, 512 units)
const CROSS = [[206, 96], [306, 96], [320, 110], [320, 206], [416, 206], [430, 220], [430, 292], [416, 306], [320, 306], [320, 402], [306, 416], [206, 416], [192, 402], [192, 306], [96, 306], [82, 292], [82, 220], [96, 206], [192, 206], [192, 110]];
export const PULSE = [[112, 256], [200, 256], [224, 204], [260, 312], [288, 240], [302, 256], [400, 256]];

/** Logo tile at (x, y) top-left, size px. build 0..1 grows the tile, cross 0..1, pulse 0..1 draws the stroke. */
export function logo(ctx, x, y, size, { tile = 1, cross = 1, pulse = 1, alpha = 1 } = {}) {
  if (alpha <= 0) return;
  const s = size / 512;
  ctx.save(); ctx.globalAlpha = alpha; ctx.translate(x, y); ctx.scale(s, s);
  if (tile > 0) {
    ctx.save(); ctx.translate(256, 256); ctx.scale(tile, tile); ctx.translate(-256, -256);
    const g = ctx.createLinearGradient(0, 0, 512, 512); g.addColorStop(0, '#2B8AF7'); g.addColorStop(1, '#0B4FB3');
    rrect(ctx, 0, 0, 512, 512, 116); ctx.fillStyle = g; ctx.fill(); ctx.restore();
  }
  if (cross > 0) {
    ctx.save(); ctx.translate(256, 256); ctx.scale(cross, cross); ctx.translate(-256, -256);
    ctx.beginPath(); CROSS.forEach(([a, b], i) => (i ? ctx.lineTo(a, b) : ctx.moveTo(a, b))); ctx.closePath();
    ctx.fillStyle = '#fff'; ctx.fill(); ctx.restore();
  }
  if (pulse > 0) drawPolyline(ctx, PULSE, pulse, '#1A73E8', 22);
  ctx.restore();
}

export function drawPolyline(ctx, pts, k, color, width) {
  const segs = []; let total = 0;
  for (let i = 1; i < pts.length; i++) { const d = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); segs.push(d); total += d; }
  let left = clamp(k) * total;
  ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length && left > 0; i++) {
    const f = Math.min(1, left / segs[i - 1]);
    ctx.lineTo(lerp(pts[i - 1][0], pts[i][0], f), lerp(pts[i - 1][1], pts[i][1], f));
    left -= segs[i - 1];
  }
  ctx.strokeStyle = color; ctx.lineWidth = width; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.stroke();
}

/** Wordmark "N-Health" (Health in the accent). Returns width. */
export function wordmark(ctx, x, y, size, { color = C.ink, accent = C.blue, k = 1, u, u0 } = {}) {
  const f = font(size, 900, DISPLAY);
  const Lo = M.layout(ctx, 'N-Health', f, -0.03 * size);
  Lo.glyphs.forEach((g, j) => {
    const kk = u === undefined ? k : springU(u, u0 + j * 0.03, SPRING.bouncy);
    if (kk <= 0) return;
    M.glyph(ctx, g.ch, x + g.cx, y + (1 - kk) * size * 0.6, f, j >= 2 ? accent : color, kk, kk);
  });
  return Lo.width;
}

// ---------------------------------------------------------------- ECG line
/** Heartbeat trace: y offset for x in [0,1] given phase; spikes repeat every `period` of x. */
export function ecgY(x, amp, period = 0.25, chaos = 0) {
  const p = ((x % period) + period) % period / period;
  let y = 0;
  if (p > 0.40 && p < 0.44) y = -0.15 * Math.sin((p - 0.40) / 0.04 * Math.PI);          // P
  else if (p > 0.48 && p < 0.50) y = 0.18 * (p - 0.48) / 0.02;                               // Q
  else if (p >= 0.50 && p < 0.53) y = lerp(0.18, -1, (p - 0.50) / 0.03);                     // R up
  else if (p >= 0.53 && p < 0.57) y = lerp(-1, 0.35, (p - 0.53) / 0.04);                     // S
  else if (p >= 0.57 && p < 0.60) y = lerp(0.35, 0, (p - 0.57) / 0.03);
  else if (p > 0.66 && p < 0.76) y = -0.25 * Math.sin((p - 0.66) / 0.10 * Math.PI);         // T
  if (chaos) y += chaos * (noise1(x * 40, 9) - 0.5) * 1.6;
  return y * amp;
}

/** Draws a glowing ECG across the frame. head 0..1 = how far it has drawn; scroll shifts the trace. */
export function ecg(ctx, y, { head = 1, amp = 120, period = 0.25, scroll = 0, chaos = 0, flat = 0, color = C.red, width = 6, x0 = 0, x1 = W } = {}) {
  const n = 360;
  ctx.save();
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  for (const [lw, a] of [[width * 5, 0.10], [width * 2.2, 0.25], [width, 1]]) {
    ctx.beginPath();
    for (let i = 0; i <= n * head; i++) {
      const fx = i / n;
      const xx = lerp(x0, x1, fx);
      const yy = y + ecgY(fx + scroll, amp, period, chaos) * (1 - flat);
      i ? ctx.lineTo(xx, yy) : ctx.moveTo(xx, yy);
    }
    ctx.strokeStyle = color; ctx.globalAlpha = a; ctx.lineWidth = lw; ctx.stroke();
  }
  // bright head dot
  if (head < 1 || true) {
    const fx = clamp(head), xx = lerp(x0, x1, fx), yy = y + ecgY(fx + scroll, amp, period, chaos) * (1 - flat);
    ctx.globalAlpha = 1; ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(xx, yy, width * 1.3, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
}

// ---------------------------------------------------------------- backgrounds + post
export function nightBg(ctx, u) {
  const g = ctx.createRadialGradient(W * 0.5, H * 0.45, 0, W * 0.5, H * 0.45, Math.max(W, H) * 0.8);
  g.addColorStop(0, C.night2); g.addColorStop(1, C.night);
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
}
export function paperBg(ctx, u, tint = C.blue) {
  ctx.fillStyle = C.paper; ctx.fillRect(0, 0, W, H);
  // two slow light blobs in the brand colour (subtle depth, not a "gradient title card")
  for (let i = 0; i < 2; i++) {
    const cx = W * (0.15 + 0.7 * i) + Math.sin(u * 0.05 + i * 2) * W * 0.06;
    const cy = H * (0.2 + 0.6 * i) + Math.cos(u * 0.04 + i) * H * 0.05;
    const r = Math.max(W, H) * 0.55;
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
    g.addColorStop(0, tint + '22'); g.addColorStop(1, tint + '00');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  }
}

/** Film grain + vignette, applied after motion blur (post). */
export function grain(ctx, t, amount = 0.05, vignette = 0.35) {
  if (vignette > 0) {
    const g = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.max(W, H) * 0.75);
    g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, `rgba(0,0,0,${vignette})`);
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  }
  if (amount > 0) {
    const f = Math.floor(t * 24);
    ctx.globalAlpha = amount;
    const cell = 3;
    for (let i = 0; i < 900; i++) {
      const x = hash01(i * 2 + f * 7919, 3) * W, y = hash01(i * 2 + 1 + f * 7919, 5) * H;
      ctx.fillStyle = hash01(i + f, 11) > 0.5 ? '#fff' : '#000';
      ctx.fillRect(x, y, cell, cell);
    }
    ctx.globalAlpha = 1;
  }
}
