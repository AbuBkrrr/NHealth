// Storybook narrated films: illustrated people and places drawn in code, real app screens in a phone,
// burned-in captions timed to the narration (vo.json), and the N-Health end card.
// A film is a list of scenes, one per narrated line: { bg, cast, props, screen, caption }.
// Time: beats.json has a 1-second grid, so u = seconds.
import * as M from './motion.js';
import { C, UI, DISPLAY, phone, logo, wordmark, chip, wrap } from './nh.js';

const { W, H, FORMAT, E, prog, lerp, clamp, springU, SPRING, font, rrect } = M;
export const WIDE = W / H > 1.4;
const TAU = Math.PI * 2;

// ------------------------------------------------------------------ world camera
// Scenes are drawn in a 1920x1080 world. Wide frames show it whole with room for the phone on the
// right; tall frames (4x5) crop to the centre, so people stay within x 560-1360.
const WW = 1920, WH = 1080;
function camera(ctx, push, shiftX = 0) {
  // wide: a little smaller and higher, so feet stay clear of the captions along the bottom
  const sc = WIDE ? Math.max(W / WW, H / WH) * 0.92 : W / 980;
  const z = sc * (1 + push * 0.06);
  ctx.translate(W / 2 + (WIDE ? shiftX * W : 0), H / 2 - (WIDE ? H * 0.09 : H * 0.07));
  ctx.scale(z, z);
  ctx.translate(-WW / 2, -WH / 2);
}

// ------------------------------------------------------------------ palette
export const SKIN = { musa: '#6B4226', mama: '#5A3720', amina: '#7A4A2A', fatima: '#83532F', nurse: '#4E2F1B', doctor: '#6E4428', rider: '#5B3A22' };
const sky = {
  night: ['#0B1830', '#1B2D52'], dawn: ['#F6C58B', '#FBE3C2'], day: ['#BFE3FF', '#EAF6FF'],
  ward: ['#DDF1EE', '#F4FBFA'], room: ['#F7E7D2', '#FFF6EA'], dusk: ['#F29B6B', '#FCD9A8'], blue: ['#1A73E8', '#0B4FB3'],
};

// ------------------------------------------------------------------ shapes
function blob(ctx, pts) { ctx.beginPath(); pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath(); }
function circ(ctx, x, y, r, fill) { ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fillStyle = fill; ctx.fill(); }
function limb(ctx, x1, y1, x2, y2, w, col) { ctx.strokeStyle = col; ctx.lineWidth = w; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke(); }
function limb2(ctx, x1, y1, xm, ym, x2, y2, w, col) { ctx.strokeStyle = col; ctx.lineWidth = w; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(xm, ym); ctx.lineTo(x2, y2); ctx.stroke(); }
const shade = (hex, f) => {   // f<0 darker, f>0 lighter
  const n = parseInt(hex.slice(1), 16); let r = n >> 16, g = (n >> 8) & 255, b = n & 255;
  const t = f < 0 ? 0 : 255, p = Math.abs(f);
  r = Math.round((t - r) * p + r); g = Math.round((t - g) * p + g); b = Math.round((t - b) * p + b);
  return `rgb(${r},${g},${b})`;
};

// ------------------------------------------------------------------ people (watercolour storybook style)
// p: { x, y (feet), s (height), skin, top, bottom, trim (embroidery colour), head: 'kufi'|'hijab'|'gele'|'nurse-hijab'|'hair'|'kid',
//      headCol, capPat, robe, beard, glasses, female, kid, pose: 'stand'|'sit'|'lie'|'walk',
//      face: 'smile'|'worry'|'calm'|'pain'|'sleep', arms: { l: [dx,dy], r: [dx,dy] } (hand offsets from the shoulder, units of s), phone: 'l'|'r', t }
export const INK = '#3A2A1E';
const GOLD = '#C9A24B';
function inkLimb(ctx, pts, w, col, iw) {      // a limb with an ink outline: dark wide stroke, then the colour
  for (const [c, ww] of [[INK, w + iw * 2], [col, w]]) {
    ctx.strokeStyle = c; ctx.lineWidth = ww; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.beginPath(); pts.forEach(([a, b], i) => (i ? ctx.lineTo(a, b) : ctx.moveTo(a, b))); ctx.stroke();
  }
}
function inkFill(ctx, fill, iw) { ctx.fillStyle = fill; ctx.fill(); ctx.strokeStyle = INK; ctx.lineWidth = iw; ctx.lineJoin = 'round'; ctx.stroke(); }
function zigzag(ctx, x1, y1, x2, y2, amp, n, col, w) {
  ctx.strokeStyle = col; ctx.lineWidth = w; ctx.lineJoin = 'round'; ctx.beginPath();
  for (let i = 0; i <= n; i++) { const k = i / n; const x = lerp(x1, x2, k), y = lerp(y1, y2, k) + (i % 2 ? amp : -amp); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
  ctx.stroke();
}
function diamonds(ctx, cx, y0, y1, w, col, iw) {   // embroidered placket: a column of small diamonds
  const n = Math.max(2, Math.floor((y1 - y0) / (w * 2.2)));
  for (let i = 0; i < n; i++) { const yy = y0 + (i + 0.5) * (y1 - y0) / n; ctx.beginPath(); ctx.moveTo(cx, yy - w); ctx.lineTo(cx + w * 0.7, yy); ctx.lineTo(cx, yy + w); ctx.lineTo(cx - w * 0.7, yy); ctx.closePath(); ctx.fillStyle = col; ctx.fill(); ctx.strokeStyle = shade(col, -0.35); ctx.lineWidth = iw * 0.5; ctx.stroke(); }
}
export function person(ctx, p) {
  const { x, y } = p, s = p.s * 1.12;   // storybook people read larger in the frame
  ctx.save();
  if (p.pose === 'lie') { ctx.translate(x, y); ctx.rotate(-Math.PI / 2); ctx.translate(-x, -y); }
  const t = p.t || 0;
  const iw = Math.max(1.5, s * 0.0055);                  // ink line width
  const breath = Math.sin(t * (p.fast ? 9 : 2.2)) * s * (p.fast ? 0.006 : 0.004);
  const kid = p.kid || p.head === 'kid';
  const r = s * (kid ? 0.125 : 0.097);                   // big storybook heads
  const sit = p.pose === 'sit';
  const hipY = y - s * (sit ? 0.30 : 0.45);
  const shY = y - s * (sit ? 0.64 : (kid ? 0.70 : 0.78)) - breath;
  const hx = x + (p.lean || 0) * s;
  const headY = shY - r * 1.12;
  const sw = s * (kid ? 0.11 : 0.12);                    // half shoulder width
  const skin = p.skin, trim = p.trim || GOLD;
  const top = p.top, sleeve = p.sleeve || top;
  // ---- legs and sandals
  const legW = s * 0.07, legCol = p.bottom || shade(top, -0.1);
  const foot = (fx, fy) => {
    ctx.beginPath(); ctx.ellipse(fx + s * 0.018, fy - s * 0.012, s * 0.045, s * 0.02, 0, 0, TAU); inkFill(ctx, skin, iw);
    ctx.beginPath(); ctx.ellipse(fx + s * 0.02, fy - s * 0.002, s * 0.05, s * 0.012, 0, 0, TAU); inkFill(ctx, '#7A4A28', iw * 0.8);
    ctx.strokeStyle = '#5A3418'; ctx.lineWidth = s * 0.012; ctx.beginPath(); ctx.moveTo(fx - s * 0.01, fy - s * 0.025); ctx.lineTo(fx + s * 0.04, fy - s * 0.02); ctx.stroke();
  };
  if (sit && !p.noSeat) {                                // a carved wooden stool
    ctx.beginPath(); rrect(ctx, x - s * 0.18, hipY + s * 0.02, s * 0.36, s * 0.055, s * 0.02); inkFill(ctx, '#9A6A42', iw);
    for (const lx of [-0.15, 0.115]) { ctx.beginPath(); ctx.rect(x + lx * s, hipY + s * 0.075, s * 0.035, y - hipY - s * 0.075); inkFill(ctx, '#7B5233', iw); }
  }
  if (sit) {
    for (const [ox, col] of [[-sw * 0.5, shade(legCol, -0.12)], [sw * 0.4, legCol]]) {
      inkLimb(ctx, [[x + ox, hipY], [x + ox + s * 0.2, hipY + s * 0.02], [x + ox + s * 0.2, y - s * 0.04]], legW, col, iw);
      foot(x + ox + s * 0.2, y);
    }
  } else {
    const st = p.pose === 'walk' ? Math.sin(t * 6) * s * 0.06 : 0;
    inkLimb(ctx, [[x - sw * 0.42, hipY], [x - sw * 0.42 - st, y - s * 0.04]], legW, shade(legCol, -0.12), iw); foot(x - sw * 0.42 - st, y);
    inkLimb(ctx, [[x + sw * 0.42, hipY], [x + sw * 0.42 + st, y - s * 0.04]], legW, legCol, iw); foot(x + sw * 0.42 + st, y);
  }
  // ---- hand positions
  const arms = p.arms || { l: [-0.06, 0.34], r: [0.06, 0.34] };
  const handL = [x - sw + arms.l[0] * s, shY + arms.l[1] * s], handR = [x + sw + arms.r[0] * s, shY + arms.r[1] * s];
  // ---- robe / kaftan: soft curved sides, folds, embroidered neckline, placket and hem
  const bottomY = p.robe ? (sit ? hipY + s * 0.06 : y - (kid ? s * 0.12 : s * 0.16)) : hipY + s * 0.05;
  const flare = p.robe ? s * 0.06 : s * 0.01;
  ctx.beginPath();
  ctx.moveTo(x - sw, shY + s * 0.02);
  ctx.quadraticCurveTo(x - sw - s * 0.02, shY - s * 0.02, x - sw * 0.35, shY - s * 0.01);
  ctx.lineTo(x + sw * 0.35, shY - s * 0.01);
  ctx.quadraticCurveTo(x + sw + s * 0.02, shY - s * 0.02, x + sw, shY + s * 0.02);
  ctx.quadraticCurveTo(x + sw + flare * 0.5, (shY + bottomY) / 2, x + sw + flare, bottomY);
  ctx.quadraticCurveTo(x, bottomY + s * 0.02, x - sw - flare, bottomY);
  ctx.quadraticCurveTo(x - sw - flare * 0.5, (shY + bottomY) / 2, x - sw, shY + s * 0.02);
  ctx.closePath(); inkFill(ctx, top, iw);
  ctx.save(); ctx.clip();                                // watercolour shading and folds inside the robe
  ctx.globalAlpha = 0.18; ctx.fillStyle = shade(top, -0.45); ctx.fillRect(x + sw * 0.35, shY - s * 0.05, sw * 2, bottomY - shY + s * 0.1);
  ctx.globalAlpha = 0.25; ctx.strokeStyle = shade(top, -0.4); ctx.lineWidth = iw * 0.8;
  for (const fx of [-0.55, 0.6]) { ctx.beginPath(); ctx.moveTo(x + sw * fx, hipY - s * 0.05); ctx.quadraticCurveTo(x + sw * fx * 1.1, (hipY + bottomY) / 2, x + sw * fx * 1.25, bottomY); ctx.stroke(); }
  ctx.restore();
  if (!p.plain) {
    const nk = s * 0.05;
    zigzag(ctx, x - sw * 0.38, shY + s * 0.005, x, shY + nk * 1.6, s * 0.006, 6, trim, iw * 1.1);
    zigzag(ctx, x + sw * 0.38, shY + s * 0.005, x, shY + nk * 1.6, s * 0.006, 6, trim, iw * 1.1);
    diamonds(ctx, x, shY + nk * 1.8, Math.min(bottomY - s * 0.04, shY + s * 0.32), s * 0.012, trim, iw);
    if (p.robe) zigzag(ctx, x - sw - flare * 0.9, bottomY - s * 0.025, x + sw + flare * 0.9, bottomY - s * 0.025, s * 0.006, 14, trim, iw);
  }
  if (p.badge) { circ(ctx, x + sw * 0.55, shY + s * 0.09, s * 0.02, p.badge); }
  // ---- hijab drape behind and over the shoulders (like the samples: a cape with an embroidered edge)
  const hijab = p.head === 'hijab' || p.head === 'nurse-hijab';
  if (hijab) {
    const hc = p.headCol || '#2E8C86';
    ctx.beginPath();
    ctx.moveTo(hx - r * 1.3, headY - r * 0.1);
    ctx.quadraticCurveTo(hx - r * 1.45, headY - r * 1.55, hx, headY - r * 1.5);
    ctx.quadraticCurveTo(hx + r * 1.45, headY - r * 1.55, hx + r * 1.3, headY - r * 0.1);
    ctx.quadraticCurveTo(hx + sw * 1.25, shY + s * 0.05, hx + sw * 0.95, shY + s * 0.2);
    ctx.quadraticCurveTo(hx, shY + s * 0.26, hx - sw * 0.95, shY + s * 0.2);
    ctx.quadraticCurveTo(hx - sw * 1.25, shY + s * 0.05, hx - r * 1.3, headY - r * 0.1);
    ctx.closePath(); inkFill(ctx, hc, iw);
    ctx.save(); ctx.clip(); ctx.globalAlpha = 0.2; ctx.fillStyle = shade(hc, -0.5); ctx.fillRect(hx + r * 0.3, headY - r * 2, r * 3, s); ctx.restore();
    ctx.beginPath(); ctx.moveTo(hx - sw * 0.92, shY + s * 0.17); ctx.quadraticCurveTo(hx, shY + s * 0.24, hx + sw * 0.92, shY + s * 0.17);
    ctx.strokeStyle = trim; ctx.lineWidth = iw * 1.6; ctx.setLineDash([iw * 2, iw * 1.5]); ctx.stroke(); ctx.setLineDash([]);
  }
  // ---- head: ears, face oval, hair
  const ear = (d) => { ctx.beginPath(); ctx.ellipse(hx + d * r * 0.93, headY + r * 0.08, r * 0.17, r * 0.22, 0, 0, TAU); inkFill(ctx, skin, iw); };
  if (!hijab) { ear(-1); ear(1); }
  ctx.beginPath(); ctx.ellipse(hx, headY, r * (hijab ? 0.86 : 0.92), r * 1.02, 0, 0, TAU); inkFill(ctx, skin, iw);
  ctx.save(); ctx.beginPath(); ctx.ellipse(hx, headY, r * 0.92, r * 1.02, 0, 0, TAU); ctx.clip();
  ctx.globalAlpha = 0.16; ctx.fillStyle = shade(skin, -0.5); ctx.beginPath(); ctx.ellipse(hx + r * 0.55, headY + r * 0.1, r * 0.5, r * 1.1, 0, 0, TAU); ctx.fill(); ctx.restore();
  if (hijab) {                                           // the scarf frames the face
    ctx.beginPath(); ctx.ellipse(hx, headY + r * 0.02, r * 0.98, r * 1.1, 0, Math.PI * 0.92, Math.PI * 2.08); ctx.strokeStyle = p.headCol || '#2E8C86'; ctx.lineWidth = r * 0.3; ctx.stroke();
    ctx.beginPath(); ctx.ellipse(hx, headY + r * 0.02, r * 0.86, r * 0.98, 0, Math.PI * 0.95, Math.PI * 2.05); ctx.strokeStyle = INK; ctx.lineWidth = iw; ctx.stroke();
    if (p.head === 'nurse-hijab') { ctx.beginPath(); rrect(ctx, hx - r * 0.75, headY - r * 1.52, r * 1.5, r * 0.42, r * 0.1); inkFill(ctx, '#fff', iw); circ(ctx, hx, headY - r * 1.31, r * 0.12, C.red); }
    zigzag(ctx, hx - r * 0.95, headY - r * 0.55, hx + r * 0.95, headY - r * 0.55, r * 0.05, 10, trim, iw);
  } else if (p.head === 'kufi') {                        // embroidered Hausa cap
    ctx.fillStyle = '#1C1410'; ctx.beginPath(); ctx.ellipse(hx, headY - r * 0.45, r * 0.9, r * 0.5, 0, Math.PI, TAU); ctx.fill();
    const cy = headY - r * 0.55, ch = r * 0.95, cw = r * 1.95;
    ctx.beginPath(); ctx.moveTo(hx - cw / 2, cy); ctx.lineTo(hx - cw / 2 + r * 0.06, cy - ch); ctx.quadraticCurveTo(hx, cy - ch - r * 0.22, hx + cw / 2 - r * 0.06, cy - ch); ctx.lineTo(hx + cw / 2, cy); ctx.quadraticCurveTo(hx, cy + r * 0.12, hx - cw / 2, cy); ctx.closePath();
    inkFill(ctx, p.headCol || '#F2EEE2', iw);
    ctx.save(); ctx.clip();
    const pat = p.capPat || '#2F4E8C';
    ctx.fillStyle = pat; ctx.fillRect(hx - cw, cy - r * 0.2, cw * 2, r * 0.16); ctx.fillRect(hx - cw, cy - ch + r * 0.05, cw * 2, r * 0.1);
    for (let k = -3; k <= 3; k++) { const dx = hx + k * r * 0.3, dy = cy - ch * 0.5; ctx.beginPath(); ctx.moveTo(dx, dy - r * 0.2); ctx.lineTo(dx + r * 0.14, dy); ctx.lineTo(dx, dy + r * 0.2); ctx.lineTo(dx - r * 0.14, dy); ctx.closePath(); ctx.fillStyle = k % 2 ? trim : pat; ctx.fill(); }
    ctx.restore();
    circ(ctx, hx, cy - ch - r * 0.15, r * 0.08, p.capPat || '#2F4E8C');
  } else if (p.head === 'gele') {
    ctx.beginPath(); ctx.moveTo(hx - r * 1.15, headY - r * 0.25); ctx.quadraticCurveTo(hx - r * 1.3, headY - r * 1.7, hx, headY - r * 1.85); ctx.quadraticCurveTo(hx + r * 1.4, headY - r * 1.8, hx + r * 1.2, headY - r * 0.3); ctx.quadraticCurveTo(hx, headY - r * 0.7, hx - r * 1.15, headY - r * 0.25); ctx.closePath();
    inkFill(ctx, p.headCol || '#B83B7A', iw);
    ctx.beginPath(); ctx.moveTo(hx + r * 0.7, headY - r * 1.55); ctx.lineTo(hx + r * 1.75, headY - r * 2.0); ctx.lineTo(hx + r * 1.35, headY - r * 1.15); ctx.closePath(); inkFill(ctx, shade(p.headCol || '#B83B7A', 0.25), iw);
    zigzag(ctx, hx - r * 1.05, headY - r * 0.55, hx + r * 1.1, headY - r * 0.6, r * 0.05, 9, trim, iw);
  } else if (kid) {
    ctx.fillStyle = '#1C1410'; ctx.beginPath(); ctx.ellipse(hx, headY - r * 0.25, r * 0.95, r * 0.8, 0, Math.PI * 1.02, Math.PI * 1.98); ctx.fill();
    for (const d of [-1, 1]) { circ(ctx, hx + d * r * 0.85, headY - r * 0.75, r * 0.32, '#1C1410'); circ(ctx, hx + d * r * 0.85, headY - r * 0.75, r * 0.12, p.headCol || '#F06292'); }
  } else {
    ctx.fillStyle = '#1C1410'; ctx.beginPath(); ctx.ellipse(hx, headY - r * 0.3, r * 0.94, r * 0.78, 0, Math.PI * 1.02, Math.PI * 1.98); ctx.fill();
  }
  if (p.beard) {                                         // full dark beard along the jaw
    ctx.beginPath(); ctx.moveTo(hx - r * 0.88, headY + r * 0.05);
    ctx.quadraticCurveTo(hx - r * 0.85, headY + r * 1.2, hx, headY + r * 1.32);
    ctx.quadraticCurveTo(hx + r * 0.85, headY + r * 1.2, hx + r * 0.88, headY + r * 0.05);
    ctx.quadraticCurveTo(hx + r * 0.6, headY + r * 0.5, hx + r * 0.3, headY + r * 0.42);
    ctx.quadraticCurveTo(hx, headY + r * 0.3, hx - r * 0.3, headY + r * 0.42);
    ctx.quadraticCurveTo(hx - r * 0.6, headY + r * 0.5, hx - r * 0.88, headY + r * 0.05);
    ctx.closePath(); ctx.fillStyle = '#1E1612'; ctx.fill();
  }
  face(ctx, hx + (p.look || 0) * r * 0.12, headY, r, p.face || 'calm', t, p);
  if (p.glasses) {
    ctx.strokeStyle = '#1A1210'; ctx.lineWidth = r * 0.07;
    for (const d of [-1, 1]) { ctx.beginPath(); ctx.ellipse(hx + d * r * 0.38, headY - r * 0.06, r * 0.27, r * 0.23, 0, 0, TAU); ctx.stroke(); }
    ctx.beginPath(); ctx.moveTo(hx - r * 0.11, headY - r * 0.1); ctx.lineTo(hx + r * 0.11, headY - r * 0.1); ctx.stroke();
  }
  // ---- arms in front: wide sleeves with embroidered cuffs, hands
  const armW = s * 0.068;
  const shL = [x - sw * 0.9, shY + s * 0.05], shR = [x + sw * 0.9, shY + s * 0.05];
  const elb = (a, b, out) => [(a[0] + b[0]) / 2 + out * s * 0.05, (a[1] + b[1]) / 2 + s * 0.02];
  const cuff = (e, h) => { const k = 0.78; return [lerp(e[0], h[0], k), lerp(e[1], h[1], k)]; };
  for (const [sh, hd, out, col] of [[shL, handL, -1, shade(sleeve, -0.08)], [shR, handR, 1, sleeve]]) {
    const e = elb(sh, hd, out), c = cuff(e, hd);
    inkLimb(ctx, [sh, e, c], armW, col, iw);
    if (!p.plain) { ctx.strokeStyle = trim; ctx.lineWidth = iw * 1.4; ctx.beginPath(); const a = Math.atan2(c[1] - e[1], c[0] - e[0]) + Math.PI / 2; ctx.moveTo(c[0] - Math.cos(a) * armW * 0.45, c[1] - Math.sin(a) * armW * 0.45); ctx.lineTo(c[0] + Math.cos(a) * armW * 0.45, c[1] + Math.sin(a) * armW * 0.45); ctx.stroke(); }
    ctx.beginPath(); ctx.ellipse(hd[0], hd[1], s * 0.032, s * 0.036, 0, 0, TAU); inkFill(ctx, skin, iw);
  }
  if (p.phone) {                                         // a phone in hand, screen glowing
    const [px, py] = p.phone === 'l' ? handL : handR;
    ctx.save(); ctx.translate(px, py - s * 0.02); ctx.rotate(p.phone === 'l' ? 0.15 : -0.15);
    ctx.beginPath(); rrect(ctx, -s * 0.03, -s * 0.06, s * 0.06, s * 0.11, s * 0.01); inkFill(ctx, '#151515', iw);
    ctx.fillStyle = p.glow || '#8EC5FF'; rrect(ctx, -s * 0.024, -s * 0.052, s * 0.048, s * 0.092, s * 0.006); ctx.fill();
    ctx.restore();
  }
  if (p.extra) p.extra(ctx, { hx, headY, r, handL, handR, shY, hipY });
  ctx.restore();
}

function face(ctx, x, y, r, mood, t, p) {
  const blinkT = ((t + (p.seed || 0)) % 3.7);
  const shut = mood === 'sleep' || blinkT < 0.12;
  const ey = y - r * 0.06, ex = r * 0.38;
  if (shut) {
    ctx.strokeStyle = INK; ctx.lineWidth = r * 0.08; ctx.lineCap = 'round';
    for (const d of [-1, 1]) { ctx.beginPath(); ctx.arc(x + d * ex, ey, r * 0.15, 0.15 * Math.PI, 0.85 * Math.PI); ctx.stroke(); }
  } else {
    for (const d of [-1, 1]) {                           // big expressive eyes with two highlights
      const cx = x + d * ex;
      ctx.beginPath(); ctx.ellipse(cx, ey, r * 0.2, r * 0.23, 0, 0, TAU); ctx.fillStyle = '#FFFDF8'; ctx.fill(); ctx.strokeStyle = INK; ctx.lineWidth = r * 0.04; ctx.stroke();
      const lx = (p.look || 0) * r * 0.06;
      circ(ctx, cx + lx, ey + r * 0.03, r * 0.15, '#5A3418');
      circ(ctx, cx + lx, ey + r * 0.03, r * 0.085, '#120C08');
      circ(ctx, cx + lx + r * 0.055, ey - r * 0.04, r * 0.045, '#fff');
      circ(ctx, cx + lx - r * 0.05, ey + r * 0.08, r * 0.022, '#fff');
      ctx.strokeStyle = INK; ctx.lineWidth = r * 0.075; ctx.lineCap = 'round';           // upper lid
      ctx.beginPath(); ctx.ellipse(cx, ey, r * 0.2, r * 0.23, 0, Math.PI * 1.12, Math.PI * 1.88); ctx.stroke();
      if (p.female || p.head === 'hijab' || p.head === 'kid' || p.head === 'gele' || p.head === 'nurse-hijab') {
        ctx.lineWidth = r * 0.045; ctx.beginPath(); ctx.moveTo(cx + d * r * 0.17, ey - r * 0.15); ctx.lineTo(cx + d * r * 0.27, ey - r * 0.24); ctx.stroke();
      }
    }
  }
  // brows
  ctx.strokeStyle = '#1A1210'; ctx.lineWidth = r * 0.085; ctx.lineCap = 'round';
  const worry = mood === 'worry' || mood === 'pain';
  for (const d of [-1, 1]) {
    ctx.beginPath();
    if (worry) { ctx.moveTo(x + d * (ex - r * 0.2), ey - r * 0.38); ctx.quadraticCurveTo(x + d * ex, ey - r * 0.36, x + d * (ex + r * 0.2), ey - r * 0.28); }
    else { ctx.moveTo(x + d * (ex - r * 0.2), ey - r * 0.33); ctx.quadraticCurveTo(x + d * ex, ey - r * 0.44, x + d * (ex + r * 0.2), ey - r * 0.36); }
    ctx.stroke();
  }
  // cheeks
  ctx.save(); ctx.globalAlpha = p.fever ? 0.5 : 0.22; circ(ctx, x - r * 0.55, y + r * 0.3, r * 0.17, p.fever ? '#E5483B' : '#D9785A'); circ(ctx, x + r * 0.55, y + r * 0.3, r * 0.17, p.fever ? '#E5483B' : '#D9785A'); ctx.restore();
  // nose
  ctx.strokeStyle = shade(p.skin, -0.45); ctx.lineWidth = r * 0.06; ctx.beginPath(); ctx.moveTo(x - r * 0.1, y + r * 0.22); ctx.quadraticCurveTo(x, y + r * 0.3, x + r * 0.1, y + r * 0.22); ctx.stroke();
  // mouth
  ctx.strokeStyle = '#3A1C14'; ctx.lineWidth = r * 0.06;
  ctx.beginPath();
  if (mood === 'smile') {
    ctx.moveTo(x - r * 0.26, y + r * 0.42); ctx.quadraticCurveTo(x, y + r * 0.78, x + r * 0.26, y + r * 0.42); ctx.quadraticCurveTo(x, y + r * 0.5, x - r * 0.26, y + r * 0.42);
    ctx.fillStyle = '#5A2218'; ctx.fill(); ctx.stroke();
    ctx.save(); ctx.clip(); ctx.fillStyle = '#fff'; ctx.fillRect(x - r * 0.3, y + r * 0.4, r * 0.6, r * 0.11); ctx.fillStyle = '#C8605A'; ctx.beginPath(); ctx.ellipse(x, y + r * 0.66, r * 0.14, r * 0.08, 0, 0, TAU); ctx.fill(); ctx.restore();
    return;
  }
  if (mood === 'worry') ctx.arc(x, y + r * 0.66, r * 0.18, 1.2 * Math.PI, 1.8 * Math.PI);
  else if (mood === 'pain') ctx.ellipse(x, y + r * 0.55, r * 0.12, r * (0.09 + 0.05 * Math.sin(t * 9)), 0, 0, TAU);
  else ctx.arc(x, y + r * 0.4, r * 0.17, 0.2 * Math.PI, 0.8 * Math.PI);
  ctx.stroke();
}

// ------------------------------------------------------------------ props & places
export function bed(ctx, x, y, w, { sheet = '#F2F2F2', frame = '#8C6A4F', blanket = '#4F7FC0' } = {}) {
  ctx.fillStyle = frame; rrect(ctx, x - w / 2, y - 140, 26, 200, 8); ctx.fill(); rrect(ctx, x + w / 2 - 26, y - 90, 26, 150, 8); ctx.fill();
  ctx.fillStyle = sheet; rrect(ctx, x - w / 2 + 10, y - 60, w - 20, 70, 18); ctx.fill();
  ctx.fillStyle = '#fff'; rrect(ctx, x - w / 2 + 30, y - 98, 170, 52, 22); ctx.fill();
}
export function blanket(ctx, x, y, w, col = '#4F7FC0', t = 0, fast = false) {
  const lift = Math.sin(t * (fast ? 9 : 2.2)) * (fast ? 6 : 3);
  ctx.fillStyle = col; rrect(ctx, x - w / 2 + 190, y - 92 - lift, w - 230, 70 + lift, 30); ctx.fill();
  ctx.save(); ctx.globalAlpha = 0.25; ctx.fillStyle = '#fff'; for (let k = 0; k < 5; k++) { circ(ctx, x - w / 2 + 240 + k * 80, y - 60 - lift, 8, '#fff'); } ctx.restore();
}
function windowFrame(ctx, x, y, w, h, inside) {
  ctx.fillStyle = '#5B4636'; rrect(ctx, x - 14, y - 14, w + 28, h + 28, 10); ctx.fill();
  ctx.save(); rrect(ctx, x, y, w, h, 4); ctx.clip(); inside(); ctx.restore();
  ctx.fillStyle = '#5B4636'; ctx.fillRect(x + w / 2 - 6, y, 12, h); ctx.fillRect(x, y + h / 2 - 6, w, 12);
}
function stars(ctx, n, seed, t) {
  for (let i = 0; i < n; i++) {
    const a = M.hash01(i + seed), b = M.hash01(i * 7 + seed), tw = 0.5 + 0.5 * Math.sin(t * 2 + i);
    ctx.globalAlpha = 0.35 + 0.5 * tw; circ(ctx, a * WW, b * WH * 0.45, 1.5 + a * 2.5, '#fff');
  }
  ctx.globalAlpha = 1;
}
function houses(ctx, y, col, seed, lit = 0) {
  let x = -40;
  for (let i = 0; x < WW + 100; i++) {
    const w = 160 + M.hash01(i + seed) * 140, h = 160 + M.hash01(i * 3 + seed) * 170;
    ctx.fillStyle = col; ctx.fillRect(x, y - h, w, h + 400);
    if (M.hash01(i * 5 + seed) > 0.5) { ctx.beginPath(); ctx.moveTo(x - 10, y - h); ctx.lineTo(x + w / 2, y - h - 60); ctx.lineTo(x + w + 10, y - h); ctx.fill(); }
    if (lit) for (let k = 0; k < 2; k++) { const on = M.hash01(i * 11 + k + seed) > 0.55; ctx.fillStyle = on ? `rgba(255,214,120,${lit})` : 'rgba(0,0,0,0.25)'; ctx.fillRect(x + 30 + k * 70, y - h + 50, 40, 50); ctx.fillStyle = col; }
    x += w + 8;
  }
}
function floor(ctx, y, col) { ctx.fillStyle = col; ctx.fillRect(-200, y, WW + 400, WH); }
function grad(ctx, a, b) { const g = ctx.createLinearGradient(0, 0, 0, WH); g.addColorStop(0, a); g.addColorStop(1, b); ctx.fillStyle = g; ctx.fillRect(-400, -200, WW + 800, WH + 400); }

// Backgrounds (world space).
export const BG = {
  bedroomNight(ctx, t) {
    grad(ctx, '#162746', '#0D1A31');
    windowFrame(ctx, 1240, 170, 360, 300, () => { grad(ctx, '#061022', '#12244A'); stars(ctx, 40, 3, t); circ(ctx, 1500, 250, 46, '#F6EFD2'); circ(ctx, 1520, 238, 40, '#12244A'); });
    floor(ctx, 860, '#0A1426');
    ctx.save(); ctx.globalAlpha = 0.18; const g = ctx.createRadialGradient(1420, 330, 10, 1420, 330, 700); g.addColorStop(0, '#9CC2FF'); g.addColorStop(1, 'rgba(0,0,0,0)'); ctx.fillStyle = g; ctx.fillRect(0, 0, WW, WH); ctx.restore();
  },
  streetNight(ctx, t) {
    grad(ctx, '#0B1830', '#1A2C50'); stars(ctx, 60, 9, t); circ(ctx, 1650, 160, 50, '#F6EFD2');
    houses(ctx, 780, '#101E38', 2, 0.15);
    floor(ctx, 860, '#0B1426'); ctx.fillStyle = '#2C3A55'; ctx.fillRect(-200, 840, WW + 400, 24);
    // street lamp, flickering
    ctx.fillStyle = '#2A3346'; ctx.fillRect(420, 380, 16, 480); ctx.fillRect(420, 380, 110, 12);
    const fl = 0.55 + 0.45 * (Math.sin(t * 23) > -0.7 ? 1 : 0.2);
    ctx.save(); ctx.globalAlpha = 0.35 * fl; const g = ctx.createRadialGradient(520, 400, 5, 520, 650, 460); g.addColorStop(0, '#FFD98A'); g.addColorStop(1, 'rgba(255,217,138,0)'); ctx.fillStyle = g; ctx.beginPath(); ctx.moveTo(500, 395); ctx.lineTo(300, 860); ctx.lineTo(760, 860); ctx.closePath(); ctx.fill(); ctx.restore();
    circ(ctx, 515, 400, 14, `rgba(255,220,150,${fl})`);
  },
  road(ctx, t) {
    grad(ctx, '#0E1D3A', '#2A3F6B'); stars(ctx, 30, 5, t);
    ctx.save(); ctx.translate(-(t * 260) % 520, 0); houses(ctx, 700, '#13254A', 7, 0.2); ctx.restore();
    floor(ctx, 760, '#1B2436');
    ctx.fillStyle = '#F2D06B'; for (let i = -1; i < 9; i++) { const x = i * 260 - ((t * 900) % 260); ctx.fillRect(x, 880, 130, 12); }
  },
  ward(ctx, t) {
    grad(ctx, '#DFF2EF', '#F5FBFA'); floor(ctx, 860, '#C9DDD8');
    ctx.fillStyle = '#BFD9D3'; ctx.fillRect(-200, 500, WW + 400, 14);
    // hospital sign
    ctx.fillStyle = '#fff'; rrect(ctx, 820, 120, 280, 110, 22); ctx.fill(); ctx.fillStyle = C.red; ctx.fillRect(940, 140, 40, 70); ctx.fillRect(925, 155, 70, 40);
    // drip stand + monitor
    ctx.fillStyle = '#7E8C99'; ctx.fillRect(1030, 330, 10, 530);
    ctx.fillStyle = '#26323F'; rrect(ctx, 300, 300, 260, 180, 16); ctx.fill();
    ctx.strokeStyle = '#4CE38A'; ctx.lineWidth = 5; ctx.beginPath();
    for (let i = 0; i <= 60; i++) { const xx = 320 + i * 3.7, ph = ((i / 60) + t * 0.8) % 1; const yy = 390 - (ph > 0.45 && ph < 0.5 ? 60 : ph > 0.5 && ph < 0.55 ? -30 : 0); i ? ctx.lineTo(xx, yy) : ctx.moveTo(xx, yy); }
    ctx.stroke();
  },
  homeDay(ctx, t) {
    grad(ctx, '#F7E3C8', '#FFF4E4'); floor(ctx, 860, '#D9B890');
    windowFrame(ctx, 1260, 180, 330, 270, () => { grad(ctx, '#9FD3FF', '#E1F3FF'); circ(ctx, 1520, 250, 40, '#FFE07A'); ctx.fillStyle = '#5FAF5A'; ctx.fillRect(1260, 400, 330, 60); });
    ctx.fillStyle = '#B5835A'; rrect(ctx, 220, 640, 360, 30, 10); ctx.fill(); ctx.fillRect(250, 660, 20, 200); ctx.fillRect(530, 660, 20, 200);
    circ(ctx, 330, 610, 34, '#E57373'); ctx.fillStyle = '#7CB342'; ctx.fillRect(440, 570, 30, 70);
  },
  bedroomDay(ctx, t) {
    grad(ctx, '#FBE7CC', '#FFF6EA'); floor(ctx, 860, '#E1C29B');
    windowFrame(ctx, 340, 170, 330, 270, () => { grad(ctx, '#FFD8A0', '#FFF0D6'); circ(ctx, 420, 360, 60, '#FFC34D'); });
    ctx.save(); ctx.globalAlpha = 0.25; const g = ctx.createRadialGradient(500, 300, 10, 500, 300, 900); g.addColorStop(0, '#FFE3A3'); g.addColorStop(1, 'rgba(255,227,163,0)'); ctx.fillStyle = g; ctx.fillRect(0, 0, WW, WH); ctx.restore();
  },
  doorway(ctx, t) {
    grad(ctx, '#F8E8D2', '#FFF7EC'); floor(ctx, 860, '#D8BA94');
    ctx.fillStyle = '#9A6B45'; rrect(ctx, 1240, 300, 300, 560, 12); ctx.fill(); ctx.fillStyle = '#BDE2FF'; ctx.fillRect(1270, 330, 240, 530);
    ctx.fillStyle = '#7FB86B'; ctx.fillRect(1270, 700, 240, 160);
  },
  streetDay(ctx, t) {
    grad(ctx, '#BFE3FF', '#EEF8FF'); circ(ctx, 1620, 170, 60, '#FFE07A');
    ctx.save(); ctx.translate(-(t * 120) % 600, 0); houses(ctx, 760, '#E8C9A0', 4, 0); ctx.restore();
    floor(ctx, 800, '#BFA582'); ctx.fillStyle = '#8F7A5E'; ctx.fillRect(-200, 790, WW + 400, 16);
  },
  clinic(ctx, t) {
    grad(ctx, '#E7F0FF', '#F7FAFF'); floor(ctx, 860, '#CAD6E8');
    ctx.fillStyle = '#fff'; rrect(ctx, 760, 110, 400, 110, 24); ctx.fill();
    ctx.fillStyle = C.red; ctx.beginPath(); ctx.moveTo(840, 150); ctx.bezierCurveTo(800, 120, 770, 175, 840, 205); ctx.bezierCurveTo(910, 175, 880, 120, 840, 150); ctx.fill();
    ctx.font = font(44, 800, UI); ctx.fillStyle = C.ink; ctx.fillText('Blood donation', 890, 182);
    ctx.fillStyle = '#9FB2CC'; rrect(ctx, 1240, 520, 360, 40, 14); ctx.fill(); ctx.fillRect(1260, 550, 20, 310); ctx.fillRect(1560, 550, 20, 310);
  },
  sunset(ctx, t) {
    grad(ctx, '#F59A6B', '#FCDDB0'); circ(ctx, 960, 760, 190, '#FFD27A');
    houses(ctx, 820, '#C9805B', 12, 0); floor(ctx, 860, '#B7714F');
  },
};

// Ambulance (world space), driving left to right.
export function ambulance(ctx, x, y, s = 1, t = 0) {
  ctx.save(); ctx.translate(x, y + Math.sin(t * 18) * 2); ctx.scale(s, s);
  ctx.fillStyle = '#fff'; rrect(ctx, -260, -190, 380, 170, 18); ctx.fill(); rrect(ctx, 110, -140, 150, 120, 18); ctx.fill();
  ctx.fillStyle = '#9FD0FF'; rrect(ctx, 150, -125, 90, 55, 8); ctx.fill();
  ctx.fillStyle = C.red; ctx.fillRect(-260, -95, 520, 20); ctx.fillRect(-110, -175, 30, 80); ctx.fillRect(-135, -150, 80, 30);
  const on = Math.sin(t * 14) > 0;
  ctx.fillStyle = on ? '#FF3B30' : '#2E6BFF'; rrect(ctx, -60, -215, 60, 26, 8); ctx.fill();
  ctx.save(); ctx.globalAlpha = 0.35; circ(ctx, -30, -205, 90, on ? '#FF3B30' : '#2E6BFF'); ctx.restore();
  for (const wx of [-170, 160]) { circ(ctx, wx, -18, 40, '#1C1C1C'); circ(ctx, wx, -18, 16, '#9AA5B1'); }
  ctx.restore();
}
export function moto(ctx, x, y, s = 1, t = 0, rider) {
  ctx.save(); ctx.translate(x, y + Math.sin(t * 20) * 2); ctx.scale(s, s);
  for (const wx of [-110, 120]) { circ(ctx, wx, -40, 46, '#1C1C1C'); circ(ctx, wx, -40, 18, '#B0BAC5'); }
  ctx.fillStyle = C.blue; blob(ctx, [[-120, -100], [60, -110], [130, -60], [-90, -50]]); ctx.fill();
  ctx.fillStyle = '#2C2C2C'; ctx.fillRect(100, -170, 14, 90);
  ctx.fillStyle = '#F4B400'; rrect(ctx, -190, -200, 110, 100, 12); ctx.fill(); ctx.fillStyle = '#fff'; ctx.font = font(30, 800, UI); ctx.fillText('Rx', -160, -140);
  ctx.restore();
  if (rider) person(ctx, { ...rider, x: x, y: y - 100 * s, s: 430 * s, pose: 'sit', noSeat: true, t });
}
export function bloodBag(ctx, x, y, s = 1, fill = 1) {
  ctx.save(); ctx.translate(x, y); ctx.scale(s, s);
  ctx.fillStyle = '#fff'; rrect(ctx, -50, -80, 100, 150, 24); ctx.fill();
  ctx.fillStyle = C.red; rrect(ctx, -42, -72 + 134 * (1 - fill), 84, 134 * fill, 18); ctx.fill();
  ctx.strokeStyle = C.red; ctx.lineWidth = 6; ctx.beginPath(); ctx.moveTo(0, 70); ctx.bezierCurveTo(0, 140, 80, 140, 100, 200); ctx.stroke();
  ctx.restore();
}
export function thermometer(ctx, x, y, s = 1, t = 0) {
  ctx.save(); ctx.translate(x, y); ctx.rotate(-0.6); ctx.scale(s, s);
  ctx.fillStyle = '#fff'; rrect(ctx, -10, -80, 20, 100, 10); ctx.fill(); circ(ctx, 0, 24, 16, C.red);
  ctx.fillStyle = C.red; ctx.fillRect(-4, -40 - 25 * (0.5 + 0.5 * Math.sin(t * 2)), 8, 60 + 25 * (0.5 + 0.5 * Math.sin(t * 2)));
  ctx.restore();
}
export function heatWaves(ctx, x, y, t) {
  ctx.save(); ctx.strokeStyle = 'rgba(229,72,59,0.55)'; ctx.lineWidth = 6; ctx.lineCap = 'round';
  for (let k = 0; k < 3; k++) { const o = ((t * 0.8 + k / 3) % 1); ctx.globalAlpha = 1 - o; ctx.beginPath();
    for (let i = 0; i <= 20; i++) { const yy = y - o * 120 - i * 4; const xx = x + (k - 1) * 40 + Math.sin(i * 0.6 + t * 5) * 8; i ? ctx.lineTo(xx, yy) : ctx.moveTo(xx, yy); } ctx.stroke(); }
  ctx.restore();
}
export function breathLines(ctx, x, y, t) {
  ctx.save(); ctx.strokeStyle = 'rgba(200,220,255,0.7)'; ctx.lineWidth = 5; ctx.lineCap = 'round';
  for (let k = 0; k < 3; k++) { const o = ((t * 1.6 + k / 3) % 1); ctx.globalAlpha = 1 - o; ctx.beginPath(); ctx.arc(x + o * 60, y - o * 30, 20 + o * 30, -0.9, 0.9); ctx.stroke(); }
  ctx.restore();
}
export function questionMarks(ctx, x, y, t) {
  ctx.save(); ctx.font = font(64, 900, DISPLAY); ctx.fillStyle = '#FF6B5E';
  for (let k = 0; k < 3; k++) { const o = ((t * 0.7 + k / 3) % 1); ctx.globalAlpha = Math.sin(o * Math.PI); ctx.fillText('?', x + (k - 1) * 90 + Math.sin(t * 2 + k) * 10, y - o * 160); }
  ctx.restore();
}
export function hearts(ctx, x, y, t, col = '#FF6B8A') {
  ctx.save();
  for (let k = 0; k < 4; k++) { const o = ((t * 0.5 + k / 4) % 1); ctx.globalAlpha = Math.sin(o * Math.PI) * 0.9; const hx = x + (k - 1.5) * 70 + Math.sin(t + k) * 14, hy = y - o * 200, s = 18 + k * 3;
    ctx.fillStyle = col; ctx.beginPath(); ctx.moveTo(hx, hy + s * 0.3); ctx.bezierCurveTo(hx - s, hy - s * 0.6, hx - s * 0.4, hy - s * 1.3, hx, hy - s * 0.5); ctx.bezierCurveTo(hx + s * 0.4, hy - s * 1.3, hx + s, hy - s * 0.6, hx, hy + s * 0.3); ctx.fill(); }
  ctx.restore();
}
export function coins(ctx, x, y, t) {
  for (let k = 0; k < 5; k++) { const o = ((t * 0.6 + k / 5) % 1); ctx.save(); ctx.globalAlpha = Math.sin(o * Math.PI); circ(ctx, x + (k - 2) * 60, y - o * 180, 26, '#F4B400'); ctx.font = font(26, 900, UI); ctx.fillStyle = '#8A5A00'; ctx.textAlign = 'center'; ctx.fillText('N', x + (k - 2) * 60, y - o * 180 + 9); ctx.restore(); }
}

// ------------------------------------------------------------------ captions
// One caption per narrated line; words appear as they are said (estimated by length).
function caption(ctx, text, t0, dur, t, k) {
  const words = text.split(' ');
  const size = WIDE ? 40 : 44;
  const f = font(size, 750, UI);
  const maxW = WIDE ? W * 0.56 : W - 120;
  const lines = wrap(ctx, text, f, maxW);
  const lh = size * 1.28;
  const bx = WIDE ? W * 0.05 : 60, by = H - (WIDE ? 40 : 70) - (lines.length - 1) * lh;
  ctx.save(); ctx.globalAlpha = k;
  ctx.font = f;
  const wmax = Math.max(...lines.map((l) => ctx.measureText(l).width));
  ctx.fillStyle = 'rgba(7,17,31,0.72)'; rrect(ctx, bx - 26, by - size - 14, wmax + 52, lines.length * lh + 34, 22); ctx.fill();
  // estimated word timing: proportional to characters
  const total = text.length; let acc = 0; const wt = words.map((w) => { const s = t0 + (acc / total) * dur * 0.95; acc += w.length + 1; return s; });
  let wi = 0;
  lines.forEach((ln, li) => {
    let x = bx; const y = by + li * lh;
    for (const w of ln.split(' ')) {
      const on = clamp((t - wt[wi] + 0.12) / 0.18);
      ctx.fillStyle = on > 0 ? '#FFFFFF' : 'rgba(255,255,255,0.35)';
      ctx.globalAlpha = k * (0.35 + 0.65 * on);
      ctx.fillText(w, x, y); x += ctx.measureText(w + ' ').width; wi++;
    }
  });
  ctx.restore();
}

// ------------------------------------------------------------------ phone overlay
function screen(ctx, IMG, sc, t, k) {
  if (!sc || k <= 0) return;
  const list = Array.isArray(sc.img) ? sc.img : [sc.img];
  const idx = Math.min(list.length - 1, Math.floor((t - sc.t0) / ((sc.t1 - sc.t0) / list.length)));
  const ph = WIDE ? H * 0.88 : H * 0.62;
  const px = WIDE ? W * 0.80 : W * 0.72, py = WIDE ? H * 0.52 : H * 0.5;
  const land = E.outBack ? E.outBack(clamp(k)) : clamp(k);
  ctx.save();
  phone(ctx, IMG[list[idx]], px + (1 - land) * W * 0.3, py + Math.sin(t * 0.8) * 6, ph, {
    yaw: lerp(0.5, -0.12, land), rot: -0.04, light: 0.6, full: IMG[list[idx] + '_full'],
    scroll: sc.scroll ? lerp(sc.scroll[0], sc.scroll[1], E.inOutCubic(prog(t, sc.t0 + 0.6, sc.t1 - 0.3))) : 0,
  });
  if (sc.tap) {                                    // finger tap ripple on the button
    const tp = prog(t, sc.t0 + sc.tap, sc.t0 + sc.tap + 0.7);
    if (tp > 0 && tp < 1) { ctx.save(); ctx.globalAlpha = 1 - tp; ctx.strokeStyle = C.red; ctx.lineWidth = 8; ctx.beginPath(); ctx.arc(px, py + ph * 0.12, 30 + tp * 120, 0, TAU); ctx.stroke(); ctx.restore(); }
  }
  if (sc.chip) chip(ctx, sc.chip, px, py - ph / 2 - (WIDE ? 6 : 16), { size: WIDE ? 30 : 30, bg: sc.chipCol || C.blue, k: clamp(k * 1.2), align: 'center' });
  ctx.restore();
}

// ------------------------------------------------------------------ end card
function endCard(ctx, t, t0, tag) {
  const k = E.outCubic(prog(t, t0, t0 + 0.6));
  const g = ctx.createLinearGradient(0, 0, 0, H); g.addColorStop(0, '#1A73E8'); g.addColorStop(1, '#0B4FB3');
  ctx.save(); ctx.globalAlpha = k; ctx.fillStyle = g; ctx.fillRect(0, 0, W, H); ctx.restore();
  if (k < 0.3) return;
  const size = WIDE ? 220 : 260;
  const lk = springU(t, t0 + 0.3, SPRING.bouncy);
  const cx = W / 2, top = WIDE ? H * 0.16 : H * 0.18;
  ctx.save(); ctx.translate(cx, top + size / 2); ctx.scale(lk, lk); logo(ctx, -size / 2, -size / 2, size); ctx.restore();
  ctx.font = font(WIDE ? 120 : 130, 900, DISPLAY);
  const ww = ctx.measureText('N-Health').width;
  wordmark(ctx, cx - ww / 2, top + size + (WIDE ? 130 : 150), WIDE ? 120 : 130, { color: '#fff', accent: '#BFDBFF', u: t, u0: t0 + 0.5 });
  const tk = clamp((t - t0 - 1.0) / 0.4);
  ctx.save(); ctx.globalAlpha = tk; ctx.font = font(WIDE ? 50 : 54, 700, UI); ctx.fillStyle = '#fff'; ctx.textAlign = 'center';
  ctx.fillText(tag, cx, top + size + (WIDE ? 215 : 245)); ctx.restore();
  chip(ctx, 'Join free  ·  www.nhealth.com.ng', cx, top + size + (WIDE ? 270 : 310), { size: WIDE ? 44 : 46, bg: '#fff', fg: C.blue, k: springU(t, t0 + 1.4, SPRING.bouncy), align: 'center' });
}

// ------------------------------------------------------------------ watercolour paper
let paper = null;
function makePaper() {
  const c = document.createElement('canvas'); c.width = c.height = 384;
  const g = c.getContext('2d'); const img = g.createImageData(384, 384);
  for (let i = 0; i < 384 * 384; i++) {
    const n = M.hash01(i, 7), f = M.hash01(Math.floor(i / 3), 11);
    const v = 255 - Math.floor(n * 22 + (f > 0.985 ? 30 : 0));
    img.data[i * 4] = v; img.data[i * 4 + 1] = v - 2; img.data[i * 4 + 2] = v - 8; img.data[i * 4 + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  g.globalAlpha = 0.06;                                  // a few soft pigment blooms
  for (let k = 0; k < 24; k++) { const x = M.hash01(k, 3) * 384, y = M.hash01(k, 5) * 384, rr = 20 + M.hash01(k, 9) * 60; const gr = g.createRadialGradient(x, y, 0, x, y, rr); gr.addColorStop(0, '#8A6A4A'); gr.addColorStop(1, 'rgba(138,106,74,0)'); g.fillStyle = gr; g.fillRect(x - rr, y - rr, rr * 2, rr * 2); }
  return c;
}

// ------------------------------------------------------------------ film
// spec: { vo (from vo.json), scenes: [{ bg, draw(ctx, t, lt), screen: {img, chip, tap, scroll}, shift }], tag, endHold }
export function story(spec) {
  const lines = spec.vo.lines;
  const starts = lines.map((l) => l.start);
  const endT0 = starts[starts.length - 1] - 0.2;            // last line plays over the end card
  const sceneAt = (t) => { let i = 0; for (let k = 0; k < spec.scenes.length; k++) if (t >= (starts[k] ?? 1e9) - 0.35) i = k; return i; };
  const images = {};
  for (const s of spec.scenes) for (const n of [].concat(s.screen?.img || [])) { images[n] = `assets/shots/${n}.png`; images[n + '_full'] = `assets/shots/${n}_full.png`; }
  M.film({
    fonts: [font(100, 900, DISPLAY), font(40, 600, UI), font(40, 750, UI)],
    images,
    samples: 4,
    draw(ctx, u, t, IMG) {
      const i = sceneAt(t);
      const drawScene = (j, alpha) => {
        const sc = spec.scenes[j]; if (!sc) return;
        const t0 = (starts[j] ?? 0) - 0.35, t1 = (starts[j + 1] ?? spec.vo.total) - 0.35;
        const lt = t - t0;
        ctx.save(); ctx.globalAlpha = alpha;
        ctx.save(); camera(ctx, prog(t, t0, t1), sc.screen ? -0.14 : 0); BG[sc.bg](ctx, t); sc.draw(ctx, t, lt); ctx.restore();
        if (!WIDE && sc.screen) {          // tall frame: dim the picture a little under the phone
          const k = clamp((lt - 0.2) / 0.5); ctx.fillStyle = `rgba(7,17,31,${0.18 * k})`; ctx.fillRect(0, 0, W, H);
        }
        if (sc.screen) screen(ctx, IMG, { ...sc.screen, t0, t1 }, t, springU(t, t0 + (sc.screen.at ?? 0.5), SPRING.gentle));
        ctx.restore();
      };
      // cross-fade into each scene over 0.4 s
      const t0 = (starts[i] ?? 0) - 0.35;
      const fade = clamp((t - t0) / 0.4);
      if (i > 0 && fade < 1) drawScene(i - 1, 1);
      drawScene(i, i > 0 ? fade : 1);
      if (t >= endT0) endCard(ctx, t, endT0, spec.tag);
      // captions
      lines.forEach((l, j) => {
        const a = l.start - 0.15, b = l.start + l.dur + 0.35;
        if (t < a || t > b) return;
        const k = clamp((t - a) / 0.25) * clamp((b - t) / 0.25);
        caption(ctx, l.text.replace(/\bN Health\b/g, 'N-Health').replace('n health dot com dot N G', 'nhealth.com.ng').replace('H M Os', 'HMOs'), l.start, l.dur, t, k);
      });
    },
    post(ctx, u, t) {
      // watercolour paper: fibre grain multiplied over everything, warm wash, soft deckled edge
      if (!paper) paper = makePaper();
      ctx.save(); ctx.globalCompositeOperation = 'multiply'; ctx.globalAlpha = 0.55; ctx.fillStyle = ctx.createPattern(paper, 'repeat'); ctx.fillRect(0, 0, W, H);
      ctx.globalAlpha = 0.10; ctx.fillStyle = '#F3D9B5'; ctx.fillRect(0, 0, W, H); ctx.restore();
      // gentle vignette for the storybook look
      const g = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.45, W / 2, H / 2, Math.max(W, H) * 0.75);
      g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,0.22)'); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    },
  });
}
