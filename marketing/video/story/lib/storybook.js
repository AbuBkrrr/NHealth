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

// ------------------------------------------------------------------ people
// p: { x, y (feet), s (height), skin, top, bottom, head: 'cap'|'hijab'|'gele'|'nurse'|'hair'|'kid',
//      headCol, robe (long top), pose: 'stand'|'sit'|'lie'|'walk', face: 'smile'|'worry'|'calm'|'pain'|'sleep',
//      arms: { l: [dx,dy], r: [dx,dy] } hand offsets from the shoulder in units of s, phone: 'l'|'r', t }
export function person(ctx, p) {
  const { x, y, s } = p;
  ctx.save();
  if (p.pose === 'lie') { ctx.translate(x, y); ctx.rotate(-Math.PI / 2); ctx.translate(-x, -y); }
  const t = p.t || 0;
  const breath = Math.sin(t * (p.fast ? 9 : 2.2)) * s * (p.fast ? 0.006 : 0.004);
  const r = s * 0.085;                         // head radius
  const sit = p.pose === 'sit';
  const hipY = y - s * (sit ? 0.30 : 0.47);
  const shY = y - s * (sit ? 0.66 : 0.80) - breath;
  const hx = x + (p.lean || 0) * s;
  const headY = shY - r * 1.25;
  const sw = s * 0.115;                        // half shoulder width
  const skin = p.skin, dark = shade(skin, -0.25);
  // legs
  const legW = s * 0.075, legCol = p.bottom || '#2B3A55';
  if (sit && !p.noSeat) {                     // a wooden stool under anyone sitting
    ctx.fillStyle = '#8B5E3C'; rrect(ctx, x - s * 0.17, hipY + s * 0.025, s * 0.34, s * 0.05, s * 0.015); ctx.fill();
    ctx.fillStyle = '#6F4A2F'; ctx.fillRect(x - s * 0.14, hipY + s * 0.07, s * 0.035, y - hipY - s * 0.07); ctx.fillRect(x + s * 0.105, hipY + s * 0.07, s * 0.035, y - hipY - s * 0.07);
  }
  if (sit) {
    limb2(ctx, x - sw * 0.5, hipY, x - sw * 0.5 + s * 0.2, hipY + s * 0.02, x - sw * 0.5 + s * 0.2, y - s * 0.03, legW, legCol);
    limb2(ctx, x + sw * 0.4, hipY, x + sw * 0.4 + s * 0.2, hipY + s * 0.02, x + sw * 0.4 + s * 0.2, y - s * 0.03, legW, shade(legCol, -0.12));
    circ(ctx, x - sw * 0.5 + s * 0.23, y - s * 0.02, s * 0.035, '#2A2018'); circ(ctx, x + sw * 0.4 + s * 0.23, y - s * 0.02, s * 0.035, '#2A2018');
  } else {
    const st = p.pose === 'walk' ? Math.sin(t * 6) * s * 0.06 : 0;
    limb(ctx, x - sw * 0.45, hipY, x - sw * 0.45 - st, y - s * 0.03, legW, shade(legCol, -0.12));
    limb(ctx, x + sw * 0.45, hipY, x + sw * 0.45 + st, y - s * 0.03, legW, legCol);
    circ(ctx, x - sw * 0.45 - st, y - s * 0.02, s * 0.035, '#2A2018'); circ(ctx, x + sw * 0.45 + st, y - s * 0.02, s * 0.035, '#2A2018');
  }
  // arms behind / body
  const arms = p.arms || { l: [-0.06, 0.34], r: [0.06, 0.34] };
  const handL = [x - sw + arms.l[0] * s, shY + arms.l[1] * s], handR = [x + sw + arms.r[0] * s, shY + arms.r[1] * s];
  const armW = s * 0.06, sleeve = p.sleeve || p.top;
  // torso (robe reaches the knees)
  const bottomY = p.robe ? (sit ? hipY + s * 0.05 : y - s * 0.2) : hipY + s * 0.04;
  const flare = p.robe ? s * 0.05 : 0;
  ctx.fillStyle = p.top;
  blob(ctx, [[x - sw, shY], [x + sw, shY], [x + sw + flare + s * 0.01, bottomY], [x - sw - flare - s * 0.01, bottomY]]);
  ctx.fill();
  rrect(ctx, x - sw - s * 0.012, shY - s * 0.015, sw * 2 + s * 0.024, s * 0.09, s * 0.04); ctx.fill();
  if (p.pattern) { ctx.save(); ctx.globalAlpha = 0.35; ctx.strokeStyle = p.pattern; ctx.lineWidth = s * 0.008;
    for (let k = 0; k < 4; k++) { ctx.beginPath(); ctx.moveTo(x - s * 0.03, shY + s * 0.05 + k * s * 0.06); ctx.lineTo(x + s * 0.03, shY + s * 0.08 + k * s * 0.06); ctx.stroke(); } ctx.restore(); }
  if (p.badge) { circ(ctx, x + sw * 0.5, shY + s * 0.08, s * 0.018, p.badge); }
  // neck + head
  limb(ctx, hx, shY + s * 0.01, hx, headY + r * 0.6, s * 0.045, dark);
  if (p.head === 'hijab' || p.head === 'nurse-hijab') {
    const hc = p.headCol || '#E07A3F';
    ctx.fillStyle = hc;
    blob(ctx, [[hx - r * 1.35, headY - r * 0.2], [hx + r * 1.35, headY - r * 0.2], [hx + sw * 1.15, shY + s * 0.14], [hx - sw * 1.15, shY + s * 0.14]]); ctx.fill();
    circ(ctx, hx, headY, r * 1.32, hc);
  }
  circ(ctx, hx, headY, r, skin);
  circ(ctx, hx - r * 0.98, headY + r * 0.1, r * 0.2, skin);
  circ(ctx, hx + r * 0.98, headY + r * 0.1, r * 0.2, skin);
  if (p.head === 'hijab' || p.head === 'nurse-hijab') {             // the scarf frames the face
    ctx.strokeStyle = p.headCol || '#E07A3F'; ctx.lineWidth = r * 0.42;
    ctx.beginPath(); ctx.arc(hx, headY + r * 0.05, r * 1.08, Math.PI * 0.95, Math.PI * 2.05); ctx.stroke();
    if (p.head === 'nurse-hijab') { ctx.fillStyle = '#fff'; rrect(ctx, hx - r * 0.8, headY - r * 1.55, r * 1.6, r * 0.45, r * 0.12); ctx.fill(); circ(ctx, hx, headY - r * 1.33, r * 0.13, C.red); }
  } else if (p.head === 'cap') {                                  // Hausa cap (hula)
    ctx.fillStyle = p.headCol || '#F2F2F2';
    rrect(ctx, hx - r * 0.98, headY - r * 1.45, r * 1.96, r * 0.85, r * 0.25); ctx.fill();
    ctx.save(); ctx.globalAlpha = 0.5; ctx.strokeStyle = p.capLine || '#3F7A4A'; ctx.lineWidth = r * 0.09;
    for (let k = 0; k < 3; k++) { ctx.beginPath(); ctx.moveTo(hx - r * 0.85, headY - r * (1.25 - k * 0.22)); ctx.lineTo(hx + r * 0.85, headY - r * (1.25 - k * 0.22)); ctx.stroke(); }
    ctx.restore();
  } else if (p.head === 'gele') {                                 // head-tie
    ctx.fillStyle = p.headCol || '#7B3FA0';
    blob(ctx, [[hx - r * 1.25, headY - r * 0.35], [hx - r * 0.9, headY - r * 1.5], [hx, headY - r * 1.85], [hx + r * 1.1, headY - r * 1.55], [hx + r * 1.35, headY - r * 0.4]]); ctx.fill();
    ctx.fillStyle = shade(p.headCol || '#7B3FA0', 0.25); blob(ctx, [[hx + r * 0.8, headY - r * 1.5], [hx + r * 1.7, headY - r * 1.9], [hx + r * 1.4, headY - r * 1.1]]); ctx.fill();
  } else if (p.head === 'nurse') {
    ctx.fillStyle = '#1C1410'; ctx.beginPath(); ctx.arc(hx, headY - r * 0.1, r * 1.06, Math.PI, TAU); ctx.fill();
    ctx.fillStyle = '#fff'; rrect(ctx, hx - r * 0.8, headY - r * 1.5, r * 1.6, r * 0.5, r * 0.12); ctx.fill(); circ(ctx, hx, headY - r * 1.25, r * 0.14, C.red);
  } else if (p.head === 'kid') {
    ctx.fillStyle = '#1C1410'; ctx.beginPath(); ctx.arc(hx, headY - r * 0.1, r * 1.05, Math.PI * 0.95, Math.PI * 2.05); ctx.fill();
    circ(ctx, hx - r * 0.9, headY - r * 0.75, r * 0.38, '#1C1410'); circ(ctx, hx + r * 0.9, headY - r * 0.75, r * 0.38, '#1C1410');
    circ(ctx, hx - r * 0.9, headY - r * 0.75, r * 0.14, p.headCol || '#F06292'); circ(ctx, hx + r * 0.9, headY - r * 0.75, r * 0.14, p.headCol || '#F06292');
  } else {
    ctx.fillStyle = '#1C1410'; ctx.beginPath(); ctx.arc(hx, headY - r * 0.08, r * 1.04, Math.PI * 1.02, Math.PI * 1.98); ctx.fill();
  }
  // face
  face(ctx, hx + (p.look || 0) * r * 0.18, headY, r, p.face || 'calm', t, p);
  // arms in front
  const shL = [x - sw * 0.92, shY + s * 0.04], shR = [x + sw * 0.92, shY + s * 0.04];
  const elb = (a, b, out) => [(a[0] + b[0]) / 2 + out * s * 0.05, (a[1] + b[1]) / 2 + s * 0.02];
  const eL = elb(shL, handL, -1), eR = elb(shR, handR, 1);
  limb2(ctx, shL[0], shL[1], eL[0], eL[1], handL[0], handL[1], armW, shade(sleeve, -0.08));
  limb2(ctx, shR[0], shR[1], eR[0], eR[1], handR[0], handR[1], armW, sleeve);
  circ(ctx, handL[0], handL[1], s * 0.033, skin); circ(ctx, handR[0], handR[1], s * 0.033, skin);
  if (p.phone) {                                                   // a phone in hand, screen glowing
    const [px, py] = p.phone === 'l' ? handL : handR;
    ctx.save(); ctx.translate(px, py - s * 0.02); ctx.rotate(p.phone === 'l' ? 0.15 : -0.15);
    ctx.fillStyle = '#111'; rrect(ctx, -s * 0.03, -s * 0.06, s * 0.06, s * 0.11, s * 0.01); ctx.fill();
    ctx.fillStyle = p.glow || '#8EC5FF'; rrect(ctx, -s * 0.024, -s * 0.052, s * 0.048, s * 0.092, s * 0.006); ctx.fill();
    ctx.restore();
  }
  if (p.extra) p.extra(ctx, { hx, headY, r, handL, handR, shY, hipY });
  ctx.restore();
}

function face(ctx, x, y, r, mood, t, p) {
  const blinkT = ((t + (p.seed || 0)) % 3.7);
  const shut = mood === 'sleep' || blinkT < 0.12;
  const ey = y - r * 0.08, ex = r * 0.38;
  ctx.fillStyle = '#1A1210';
  if (shut) {
    ctx.strokeStyle = '#1A1210'; ctx.lineWidth = r * 0.09; ctx.lineCap = 'round';
    for (const d of [-1, 1]) { ctx.beginPath(); ctx.arc(x + d * ex, ey, r * 0.13, 0.15 * Math.PI, 0.85 * Math.PI); ctx.stroke(); }
  } else {
    for (const d of [-1, 1]) { circ(ctx, x + d * ex, ey, r * 0.16, '#fff'); circ(ctx, x + d * ex + (p.look || 0) * r * 0.05, ey + r * 0.02, r * 0.1, '#1A1210'); circ(ctx, x + d * ex + r * 0.03, ey - r * 0.02, r * 0.035, '#fff'); }
  }
  // brows
  ctx.strokeStyle = '#1A1210'; ctx.lineWidth = r * 0.08; ctx.lineCap = 'round';
  const worry = mood === 'worry' || mood === 'pain';
  for (const d of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(x + d * (ex - r * 0.17), ey - r * (worry ? 0.3 : 0.32) + (worry ? -d * 0 : 0));
    ctx.lineTo(x + d * (ex + r * 0.15), ey - r * (worry ? 0.4 : 0.34) + (worry ? d * 0 : 0));
    if (worry) { ctx.moveTo(x + d * (ex - r * 0.17), ey - r * 0.42); ctx.lineTo(x + d * (ex + r * 0.15), ey - r * 0.3); }
    ctx.stroke();
  }
  // cheeks
  ctx.save(); ctx.globalAlpha = p.fever ? 0.55 : 0.18; circ(ctx, x - r * 0.55, y + r * 0.28, r * 0.17, p.fever ? '#E5483B' : '#E08A6A'); circ(ctx, x + r * 0.55, y + r * 0.28, r * 0.17, p.fever ? '#E5483B' : '#E08A6A'); ctx.restore();
  // nose
  ctx.strokeStyle = shade(p.skin, -0.35); ctx.lineWidth = r * 0.07; ctx.beginPath(); ctx.arc(x, y + r * 0.14, r * 0.1, 0.1 * Math.PI, 0.9 * Math.PI); ctx.stroke();
  // mouth
  ctx.strokeStyle = '#3A1C14'; ctx.lineWidth = r * 0.085;
  ctx.beginPath();
  if (mood === 'smile') { ctx.fillStyle = '#5A2218'; ctx.arc(x, y + r * 0.36, r * 0.26, 0.1 * Math.PI, 0.9 * Math.PI); ctx.closePath(); ctx.fill(); ctx.stroke(); }
  else if (mood === 'worry') ctx.arc(x, y + r * 0.62, r * 0.2, 1.2 * Math.PI, 1.8 * Math.PI);
  else if (mood === 'pain') { ctx.ellipse(x, y + r * 0.52, r * 0.13, r * (0.1 + 0.05 * Math.sin(t * 9)), 0, 0, TAU); }
  else ctx.arc(x, y + r * 0.38, r * 0.17, 0.2 * Math.PI, 0.8 * Math.PI);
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
      // gentle vignette for the storybook look
      const g = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.45, W / 2, H / 2, Math.max(W, H) * 0.75);
      g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,0.22)'); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    },
  });
}
