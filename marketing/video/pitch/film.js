// N-Health pitch (60 s, 120 beats). Pure function of time: window.seek(t) paints frame t.
// Plan: docs/shotlist.md. Act 1 (b0-40) the problem, b40 the turn, act 2 (b44-104) the solution on real
// screens, b104-120 the wall and the end card. Copy in English and Hausa (film.json "lang").
import * as M from './lib/motion.js';
import { C, DISPLAY, UI, L, lang, headline, body, chip, phone, logo, wordmark, ecg, ecgY, nightBg, paperBg, grain, drawPolyline, PULSE, wrap } from './lib/nh.js';

const { W, H, FORMAT, E, prog, lerp, clamp, springU, springKeys, SPRING, font, rrect, bump, shake, hash01 } = M;
const P = FORMAT.portrait;
const S = FORMAT.safe;
const Q = FORMAT.name === '4x5';   // short portrait (feed ad): smaller type, smaller phone below the text

// ---------------------------------------------------------------- copy (EN / HA)
const T = {
  time: { en: '3:07 AM', ha: '3:07 na dare' },
  p1: { en: 'Someone you love can’t breathe.', ha: 'Wanda kake so yana fama da numfashi.' },
  p2a: { en: 'Who do you call?', ha: 'Wa za ka kira?' },
  p2b: { en: 'No ambulance comes.', ha: 'Babu motar asibiti da ta zo.' },
  p3: { en: 'Which hospital is open?', ha: 'Wane asibiti ne a buɗe?' },
  p4a: { en: 'Blood needed.', ha: 'Ana buƙatar jini.' },
  p4b: { en: 'None in the bank.', ha: 'Babu a bankin jini.' },
  p5a: { en: '4 hours in a queue…', ha: 'Awa 4 a kan layi…' },
  p5b: { en: '…for 10 minutes with a doctor.', ha: '…don minti 10 da likita.' },
  p6: { en: 'Is this drug even real?', ha: 'Shin wannan magani na gaske ne?' },
  p7: { en: 'Health insurance? Where do you even start?', ha: 'Inshorar lafiya? Ina za a fara?' },
  p8: { en: ['Too slow.', 'Too far.', 'Too hard.'], ha: ['Ya yi jinkiri.', 'Ya yi nisa.', 'Ya yi wuya.'] },
  turn: { en: 'There’s a better way.', ha: 'Akwai hanya mafi sauƙi.' },
  tag: { en: 'Healthcare in your hand.', ha: 'Kiwon lafiya a hannunka.' },
  wall: { en: 'Everything health. One app.', ha: 'Duk abin lafiya. Manhaja ɗaya.' },
  join: { en: 'Join free', ha: 'Shiga kyauta' },
  url: 'www.nhealth.com.ng',
  who: { en: 'For patients, doctors, nurses, pharmacies, labs, hospitals & ambulances', ha: 'Ga marasa lafiya, likitoci, masu jinya, kantunan magani, dakunan gwaje-gwaje, asibitoci da motocin asibiti' },
};
// Act 2: one feature per 6 beats. img/full are real screens; scroll in css px of the full-page shot.
const F = [
  { b: 44, img: 'emergency', chip: { en: 'Emergency', ha: 'Gaggawa' }, title: { en: 'Emergency? One tap.', ha: 'Gaggawa? Taɓa sau ɗaya.' }, sub: { en: 'The nearest ambulance comes to you, or the hospital gets ready before you arrive.', ha: 'Motar asibiti mafi kusa ta zo wurinka, ko asibiti ya shirya kafin ka iso.' }, scroll: [0, 260] },
  { b: 50, img: 'donations', chip: { en: 'Blood', ha: 'Jini' }, title: { en: 'Find blood. Give blood.', ha: 'Nemo jini. Ba da jini.' }, sub: { en: 'Urgent requests and donation centres near you. Never paid for, never sold.', ha: 'Buƙatun gaggawa da cibiyoyin bayar da jini kusa da kai. Ba a saye, ba a sayarwa.' }, scroll: [120, 520] },
  { b: 56, img: 'book', img2: 'providers', chip: { en: 'Appointments', ha: 'Alƙawari' }, title: { en: 'Skip the queue.', ha: 'Ka guji dogon layi.' }, sub: { en: 'Book verified doctors and nurses, at the clinic or at home.', ha: 'Yi alƙawari da likitoci da masu jinya da aka tantance, a asibiti ko a gida.' }, scroll: [0, 0] },
  { b: 62, img: 'pharmacy', img2: 'orders', chip: { en: 'Pharmacy', ha: 'Kantin magani' }, title: { en: 'Genuine medicines.', ha: 'Magunguna na gaske.' }, sub: { en: 'Order from licensed pharmacies near you, for pickup or delivery.', ha: 'Yi oda daga kantunan magani masu lasisi kusa da kai, ka karɓa ko a kawo maka.' }, scroll: [0, 0] },
  { b: 68, img: 'labs', chip: { en: 'Lab tests', ha: 'Gwaje-gwaje' }, title: { en: 'Lab tests. Results in the app.', ha: 'Gwaje-gwaje. Sakamako a cikin manhaja.' }, sub: { en: 'Book a test at a diagnostic centre and get your result on your phone.', ha: 'Yi rajistar gwaji a cibiyar gwaje-gwaje, sakamako ya zo wayarka.' }, scroll: [0, 0] },
  { b: 74, img: 'records', chip: { en: 'Records', ha: 'Bayanai' }, title: { en: 'Your health, on record.', ha: 'Tarihin lafiyarka a ajiye.' }, sub: { en: 'Visits, prescriptions, results and vaccines in one place. Reminders so you never miss a dose.', ha: 'Ziyara, magunguna, sakamako da allurai a wuri ɗaya. Tunatarwa don kada ka manta da magani.' }, scroll: [0, 180] },
  { b: 80, img: 'insurance', chip: { en: 'Insurance', ha: 'Inshora' }, title: { en: 'Health insurance, made simple.', ha: 'Inshorar lafiya cikin sauƙi.' }, sub: { en: 'Compare NHIA-accredited HMOs and request enrolment. The HMO covers you directly.', ha: 'Kwatanta HMO da NHIA ta amince da su, ka nemi rajista. HMO ce ke ba ka inshora kai tsaye.' }, scroll: [0, 330] },
  { b: 86, img: 'donations_organ', img2: 'donations', chip: { en: 'Give', ha: 'Taimako' }, title: { en: 'Help a patient. Pledge to save lives.', ha: 'Taimaki mara lafiya. Yi alƙawarin ceton rai.' }, sub: { en: 'Support hospital fundraisers and join the organ donor register.', ha: 'Tallafa wa asibitoci, ka shiga rajistar masu ba da gaɓoɓi.' }, scroll: [0, 0] },
  { b: 92, img: 'wallet', img2: 'jobs', chip: { en: 'Rewards & jobs', ha: 'Lada da ayyuka' }, title: { en: 'Healthy habits pay off.', ha: 'Kyawawan halaye suna da lada.' }, sub: { en: 'Free reward coins for check-ins and check-ups. Health workers find jobs too.', ha: 'Tsabar lada kyauta don duba lafiya. Ma’aikatan lafiya ma suna samun aiki.' }, scroll: [0, 260] },
  { b: 98, img: 'tfa_app', img2: 'support', chip: { en: 'Trust', ha: 'Amana' }, title: { en: 'Verified. Private. Secure.', ha: 'An tantance. Sirri. Tsaro.' }, sub: { en: 'Every provider’s licence is checked. 2-step verification. Help chat inside the app.', ha: 'Ana duba lasisin kowane mai bayarwa. Tabbatarwa mataki biyu. Taimako a cikin manhaja.' }, scroll: [0, 0] },
];
const WALL = ['home', 'emergency', 'donations', 'book', 'pharmacy', 'labs', 'records', 'insurance', 'wallet', 'doctor_home', 'pharmacy_pos', 'inst_er', 'providers', 'orders', 'jobs', 'support', 'amb_home', 'lab_home'];

// ---------------------------------------------------------------- hits (picture accents -> sfx.mjs)
const HITS = [
  [0, 'clock', 'thud', { pitch: 70 }],
  [10, 'no ambulance', 'thud', { pitch: 60 }],
  ...[12.5, 13, 13.5, 14, 14.5, 15, 15.5].map((b, i) => [b, 'pin off ' + i, 'tick']),
  [26, 'doctor 10 min', 'thud', { pitch: 64 }],
  [29, 'pill splits', 'click'],
  [36, 'too slow', 'thud', { pitch: 80 }], [37, 'too far', 'thud', { pitch: 90 }], [38, 'too hard', 'thud', { pitch: 100 }],
  [40, 'the turn', 'impact'],
  [41, 'logo', 'bell', { pitch: 'D6' }],
  ...F.flatMap((f, i) => [[f.b - 0.4, 'whip ' + i, 'whoosh', { len: 0.45, from: 500, to: 3500 }], [f.b + 0.5, 'phone lands ' + i, 'thud', { pitch: 120 }], [f.b + 1.5, 'chip ' + i, 'blip', { pitch: 'A5' }]]),
  [92.5, 'coins', 'coins'],
  [99, 'shield', 'bell', { pitch: 'A5' }],
  [104, 'wall', 'impact'],
  [110, 'end card', 'thud', { pitch: 90 }],
  [111, 'url', 'type', { n: 10, len: 0.8 }],
];

// ---------------------------------------------------------------- act 1 helpers
const ECG_Y = P ? H * 0.735 : H * 0.8;
function problemText(ctx, u, str, u0, uOut, { color = C.white, size = P ? 128 : 104, y = P ? S.y + 130 : S.y + 150, accent, maxLines = 4 } = {}) {
  const maxW = P ? S.w : W * 0.52;
  return headline(ctx, str, S.x, y, maxW, { size, color, u, u0, uOut, accent, accentColor: C.red, maxLines, spring: SPRING.snappy });
}
// a person in the queue
function person(ctx, x, y, s, color) {
  ctx.fillStyle = color;
  ctx.beginPath(); ctx.arc(x, y - s * 1.55, s * 0.42, 0, Math.PI * 2); ctx.fill();
  rrect(ctx, x - s * 0.55, y - s * 1.05, s * 1.1, s * 1.05, s * 0.45); ctx.fill();
}
function pin(ctx, x, y, s, color) {
  ctx.fillStyle = color;
  ctx.beginPath(); ctx.arc(x, y - s, s * 0.62, Math.PI * 0.85, Math.PI * 2.15); ctx.lineTo(x, y); ctx.closePath(); ctx.fill();
  ctx.fillStyle = C.night; ctx.beginPath(); ctx.arc(x, y - s, s * 0.26, 0, Math.PI * 2); ctx.fill();
}
function drop(ctx, x, y, s, level, color) {
  const path = () => { ctx.beginPath(); ctx.moveTo(x, y - s); ctx.bezierCurveTo(x + s * 0.15, y - s * 0.6, x + s * 0.72, y - s * 0.1, x + s * 0.72, y + s * 0.35); ctx.arc(x, y + s * 0.35, s * 0.72, 0, Math.PI); ctx.bezierCurveTo(x - s * 0.72, y - s * 0.1, x - s * 0.15, y - s * 0.6, x, y - s); ctx.closePath(); };
  path(); ctx.strokeStyle = color; ctx.lineWidth = s * 0.06; ctx.stroke();
  ctx.save(); path(); ctx.clip();
  const top = y + s * 1.07 - level * s * 2.1;
  ctx.fillStyle = color; ctx.fillRect(x - s, top, s * 2, s * 2.2);
  ctx.restore();
}

// where the act-1 visual lives
const VIS = P ? { x: W / 2, y: H * 0.5, s: 1.7 } : { x: W * 0.76, y: H * 0.44, s: 1.1 };

function act1(ctx, u, t) {
  nightBg(ctx, u);
  // ECG: draws in over b0-3, scrolls, goes erratic at b36, flatlines at b39.5
  const chaos = E.inCubic(prog(u, 34, 39.4)) * 1.2;
  const flat = E.outCubic(prog(u, 39.3, 39.8));
  const head = E.outCubic(prog(u, -0.6, 3));
  const amp = (P ? 120 : 95) * (1 + 0.35 * bump(u % 2, 0.15, 0.3));
  ctx.save();
  if (u > 34) { const k = E.inCubic(prog(u, 34, 39.5)); ctx.translate((M.noise1(u * 9, 1) - 0.5) * 24 * k, (M.noise1(u * 9, 2) - 0.5) * 24 * k); }
  ecg(ctx, ECG_Y, { head, amp, period: P ? 0.5 : 0.25, scroll: u * 0.125, chaos, flat, color: flat > 0.5 ? '#9AA4B2' : C.red, width: P ? 7 : 6 });

  // b0-4: the time
  if (u < 4.6) {
    const s = P ? 300 : 250;
    const str = L(T.time);
    const f = font(s, 900, DISPLAY);
    const Lo = M.layout(ctx, str, f, -0.04 * s);
    const sc = Math.min(1, (P ? S.w : W * 0.55) / Lo.width);
    ctx.save(); ctx.translate(S.x, (P ? S.y + 380 : S.y + 360)); ctx.scale(sc, sc);
    const out = E.inCubic(prog(u, 3.8, 4.4));
    Lo.glyphs.forEach((g, j) => {
      const k = springU(u, -0.3 + j * 0.06, SPRING.bouncy);
      if (k > 0) M.glyph(ctx, g.ch, g.cx, (1 - k) * 120 - out * 500, f, j < 4 ? C.white : C.red, 1, k);
    });
    ctx.restore();
    body(ctx, L(T.p1), S.x + 4, P ? S.y + 450 : S.y + 420, P ? S.w : W * 0.5, { size: P ? 58 : 46, color: '#C9D3E0', u, u0: 1.2, uOut: 3.8, maxLines: 3 });
  }
  // b4-8: "Someone you love can't breathe." big
  if (u >= 3.9 && u < 8.6) problemText(ctx, u, L(T.p1), 4, 7.8);
  // b8-12: who do you call / no ambulance
  if (u >= 7.9 && u < 12.6) {
    const y2 = problemText(ctx, u, L(T.p2a), 8, 11.8);
    headline(ctx, L(T.p2b), S.x, y2 + 20, P ? S.w : W * 0.52, { size: P ? 112 : 104, color: C.red, u, u0: 10, uOut: 11.8, maxLines: 2 });
    // a siren ring pulsing and fading out (nobody is coming)
    const k = prog(u, 8, 12);
    for (let i = 0; i < 3; i++) {
      const p = ((u * 0.5 + i / 3) % 1);
      ctx.strokeStyle = `rgba(229,57,53,${(1 - p) * 0.5 * (1 - k)})`; ctx.lineWidth = 6;
      ctx.beginPath(); ctx.arc(VIS.x, VIS.y, 60 * VIS.s + p * 260 * VIS.s, 0, Math.PI * 2); ctx.stroke();
    }
    ctx.fillStyle = `rgba(229,57,53,${0.9 * (1 - k)})`; ctx.beginPath(); ctx.arc(VIS.x, VIS.y, 46 * VIS.s, 0, Math.PI * 2); ctx.fill();
  }
  // b12-16: hospital pins blink off one by one
  if (u >= 11.9 && u < 16.6) {
    problemText(ctx, u, L(T.p3), 12, 15.8);
    const n = 7;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + 0.3;
      const r = (P ? 380 : 260) * (0.55 + 0.45 * hash01(i, 4));
      const x = VIS.x + Math.cos(a) * r, y = VIS.y + Math.sin(a) * r * 0.75 + 60;
      const k = springU(u, 12 + i * 0.12, SPRING.bouncy);
      const off = u > 12.5 + i * 0.5;
      const out = E.inCubic(prog(u, 15.8, 16.4));
      if (k > 0) pin(ctx, x, y + (1 - k) * -80 + out * 900, 46 * VIS.s * k, off ? '#3A4A60' : C.red);
    }
  }
  // b16-20: blood drop drains
  if (u >= 15.9 && u < 20.6) {
    const y2 = problemText(ctx, u, L(T.p4a), 16, 19.8, { color: C.red });
    headline(ctx, L(T.p4b), S.x, y2 + 10, P ? S.w : W * 0.52, { size: P ? 112 : 104, color: C.white, u, u0: 17.5, uOut: 19.8, maxLines: 2 });
    const k = springU(u, 16, SPRING.gentle);
    const lvl = lerp(0.95, 0.02, E.inOutCubic(prog(u, 17, 19.5)));
    const out = E.inCubic(prog(u, 19.8, 20.4));
    drop(ctx, VIS.x, VIS.y + 80 + out * 700, 170 * VIS.s * k, lvl, C.red);
  }
  // b20-28: queue + clock
  if (u >= 19.9 && u < 28.6) {
    const y2 = problemText(ctx, u, L(T.p5a), 20, 27.8);
    headline(ctx, L(T.p5b), S.x, y2 + 10, P ? S.w : W * 0.52, { size: P ? 96 : 88, color: C.red, u, u0: 24, uOut: 27.8, maxLines: 3 });
    const out = E.inCubic(prog(u, 27.8, 28.4));
    const n = P ? 8 : 11, gap = P ? 120 : 70;
    const step = Math.floor(clamp(u - 21, 0, 6));            // the queue inches forward once a beat
    const ease = E.outBack(prog(u - 21 - step, 0, 0.4));
    for (let i = 0; i < n; i++) {
      const x = (P ? S.x + 40 : W * 0.55) + (i - Math.min(i, step - 1 + ease) * 0) * 0 + i * gap - (step + (u > 21 ? ease : 0)) * gap * 0.25;
      const k = springU(u, 20.2 + i * 0.06, SPRING.snappy);
      person(ctx, x, (P ? H * 0.64 : H * 0.62) + out * 900, (P ? 52 : 34) * k, i === 0 ? C.red : '#506079');
    }
    // clock with spinning hands
    const cx = P ? W * 0.5 : W * 0.8, cy = P ? H * 0.46 : H * 0.36, r = P ? 170 : 110;
    const ck = springU(u, 20.5, SPRING.bouncy) * (1 - out);
    if (ck > 0) {
      ctx.save(); ctx.translate(cx, cy); ctx.scale(ck, ck);
      ctx.strokeStyle = '#C9D3E0'; ctx.lineWidth = 10; ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.stroke();
      const spin = E.inOutCubic(prog(u, 21, 27)) * Math.PI * 2 * 4;
      ctx.lineCap = 'round';
      ctx.strokeStyle = C.white; ctx.lineWidth = 12; ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(Math.sin(spin / 12) * r * 0.5, -Math.cos(spin / 12) * r * 0.5); ctx.stroke();
      ctx.strokeStyle = C.red; ctx.lineWidth = 8; ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(Math.sin(spin) * r * 0.78, -Math.cos(spin) * r * 0.78); ctx.stroke();
      ctx.restore();
    }
  }
  // b28-32: is this drug real? capsule splits
  if (u >= 27.9 && u < 32.6) {
    problemText(ctx, u, L(T.p6), 28, 31.8, { accent: lang() === 'en' ? 'real?' : 'gaske' });
    const k = springU(u, 28, SPRING.bouncy), sp = E.outBack(prog(u, 29, 29.6)) * 60;
    const out = E.inCubic(prog(u, 31.8, 32.4));
    ctx.save(); ctx.translate(VIS.x, VIS.y + 60 + out * 900); ctx.rotate(-0.5 + 0.1 * Math.sin(u)); ctx.scale(k * VIS.s, k * VIS.s);
    rrect(ctx, -230 - sp, -70, 230, 140, 70); ctx.fillStyle = C.red; ctx.fill();
    rrect(ctx, sp, -70, 230, 140, 70); ctx.fillStyle = '#E8ECF2'; ctx.fill();
    if (sp > 2) { ctx.fillStyle = '#C9D3E0'; for (let i = 0; i < 9; i++) { ctx.beginPath(); ctx.arc((hash01(i, 2) - 0.5) * sp * 1.6, (hash01(i, 3) - 0.5) * 80, 6, 0, Math.PI * 2); ctx.fill(); } }
    ctx.restore();
  }
  // b32-36: insurance - where to start? words scatter in
  if (u >= 31.9 && u < 36.6) problemText(ctx, u, L(T.p7), 32, 35.8, { size: P ? 104 : 96 });
  // b36-40: too slow / too far / too hard, accelerating
  if (u >= 35.9 && u < 40) {
    const lines = L(T.p8);
    lines.forEach((ln, i) => {
      const size = (P ? 140 : 130) * (1 + i * 0.08);
      headline(ctx, ln, S.x, (P ? S.y + 140 : S.y + 120) + i * size * 1.05, P ? S.w : W * 0.6, { size, color: i === 2 ? C.red : C.white, u, u0: 36 + i, uOut: 39.6, maxLines: 1 });
    });
  }
  ctx.restore();
}

// ---------------------------------------------------------------- the turn (b40-44)
function turn(ctx, u) {
  // blue floods out from where the flatline ended (right edge of the ECG)
  const k = E.outExpo(prog(u, 40, 40.9));
  ctx.fillStyle = C.night; ctx.fillRect(0, 0, W, H);
  const ox = W * 0.5, oy = ECG_Y;
  ctx.fillStyle = C.deep; ctx.beginPath(); ctx.arc(ox, oy, k * Math.hypot(W, H), 0, Math.PI * 2); ctx.fill();
  const g = ctx.createRadialGradient(W / 2, H * 0.45, 0, W / 2, H * 0.45, Math.max(W, H) * 0.7);
  g.addColorStop(0, `rgba(43,138,247,${0.85 * k})`); g.addColorStop(1, 'rgba(43,138,247,0)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  // the flat line rises out of the flood and becomes the logo's pulse stroke
  const size = P ? 360 : 300;
  const lx = W / 2 - size / 2, ly = (P ? H * 0.36 : H * 0.36) - size / 2;
  const tile = springU(u, 40.6, SPRING.bouncy), cross = springU(u, 40.9, SPRING.bouncy);
  const lineK = E.inOutCubic(prog(u, 40.1, 41.2));
  // the line travels from full width (ECG) to the logo's pulse width
  const s = size / 512;
  if (lineK < 1) {
    const pts = PULSE.map(([x, y]) => [lerp(lerp(0, W, (x - 112) / 288), lx + x * s, lineK), lerp(ECG_Y + (y - 256) * 0.0, ly + y * s, lineK)]);
    ctx.save(); drawPolyline(ctx, pts, 1, '#fff', lerp(7, 22 * s, lineK)); ctx.restore();
  }
  logo(ctx, lx, ly, size, { tile, cross, pulse: lineK >= 1 ? 1 : 0 });
  // wordmark + line
  const wy = ly + size + (P ? 170 : 130);
  const ws = P ? 150 : 120;
  ctx.save();
  const f = font(ws, 900, DISPLAY);
  const Lo = M.layout(ctx, 'N-Health', f, -0.03 * ws);
  wordmark(ctx, W / 2 - Lo.width / 2, wy, ws, { color: C.white, accent: '#BFDBFF', u, u0: 41.2 });
  ctx.restore();
  headline(ctx, L(T.turn), S.x, wy + (P ? 60 : 40), S.w, { size: P ? 80 : 64, color: C.white, u, u0: 42, uOut: 1e9, align: 'center', maxLines: 2, weight: 800 });
}

// ---------------------------------------------------------------- act 2 (b44-104): features on a panning stage
function featureCam(u) {
  const keys = [[0, 0], ...F.map((f, i) => [f.b - 0.45, i])];
  return springKeys(u, keys, { stiffness: 210, damping: 24 });
}
function feature(ctx, u, IMG, i, dx) {
  const f = F[i];
  const lu = u - f.b;                               // local beats
  const side = P ? 0 : (i % 2 ? -1 : 1);            // landscape: phone right/left alternating
  // text block
  const tx = P ? S.x : (side > 0 ? S.x : W * 0.54);
  const tw = P ? S.w : W * 0.4;
  const ty = P ? S.y + 10 : H * 0.24;
  ctx.save(); ctx.translate(dx, 0);
  const ck = springU(u, f.b + 0.2, SPRING.bouncy);
  chip(ctx, L(f.chip).toUpperCase(), tx, ty, { size: P ? 34 : 26, bg: C.blue, k: ck });
  const hy = headline(ctx, L(f.title), tx, ty + (P ? 80 : 70), tw, { size: Q ? 78 : P ? 104 : 88, color: C.ink, u, u0: f.b + 0.3, maxLines: P ? 2 : 3, accentColor: C.blue });
  body(ctx, L(f.sub), tx + 2, hy + 8, tw, { size: Q ? 34 : P ? 44 : 36, color: C.grey, u, u0: f.b + 1.2, maxLines: P ? 2 : 4 });
  // phones
  const ph = Q ? 1000 : P ? 1240 : 900;
  const px = P ? W * 0.5 : (side > 0 ? W * 0.74 : W * 0.26);
  const py = Q ? H * 0.76 : P ? H * 0.69 : H * 0.53;
  const land = springU(u, f.b - 0.2, SPRING.gentle);
  const yaw = lerp(side >= 0 ? 0.55 : -0.55, side >= 0 ? -0.18 : 0.18, land) + Math.sin(u * 0.4 + i) * 0.04;
  const bob = Math.sin(u * 0.6 + i) * 8;
  const scroll = lerp(f.scroll[0], f.scroll[1], E.inOutCubic(prog(lu, 1.5, 5.2)));
  if (f.img2) {
    const k2 = springU(u, f.b + 1.4, SPRING.gentle);
    const off = (P ? 250 : 230) * k2 * (side >= 0 ? -1 : 1) * (P ? 1 : 1);
    phone(ctx, IMG[f.img2], px + off, py + 30 - (P ? 40 : 0) * k2 + bob * 0.5, ph * 0.86, { yaw: yaw * 0.8 + (side >= 0 ? -0.15 : 0.15) * k2, rot: (side >= 0 ? -0.06 : 0.06) * k2, alpha: clamp(k2 * 1.5), light: 0.2 + 0.15 * Math.sin(u * 0.3) });
  }
  phone(ctx, IMG[f.img], px, py + bob + (1 - land) * 160, ph, { yaw, rot: (1 - land) * 0.12 * (side >= 0 ? 1 : -1), scroll, full: IMG[f.img + '_full'], light: lerp(-0.2, 1.2, prog(lu, 0, 6)) });
  ctx.restore();
}

function act2(ctx, u, IMG) {
  paperBg(ctx, u);
  const cam = featureCam(u);
  const i0 = Math.floor(cam), frac = cam - i0;
  for (const i of [i0, i0 + 1]) {
    if (i < 0 || i >= F.length) continue;
    feature(ctx, u, IMG, i, (i - cam) * W * 1.08);
  }
  // progress dots (which feature of ten)
  const n = F.length, dy = P ? S.y + S.h + 90 : H - 46, dw = 14;
  for (let k = 0; k < n; k++) {
    const on = bump(cam, k, 0.7);
    rrect(ctx, W / 2 - (n * 26) / 2 + k * 26, dy, dw + on * 18, dw, dw / 2);
    ctx.fillStyle = on > 0.3 ? C.blue : '#C5CDD8'; ctx.fill();
  }
}

// ---------------------------------------------------------------- wall (b104-110) + end card (b110-120)
function wall(ctx, u, IMG) {
  ctx.fillStyle = C.ink; ctx.fillRect(0, 0, W, H);
  const cols = P ? 3 : 6, rows = P ? 6 : 3;
  const ph = P ? 640 : 520, gx = ph * 0.56, gy = ph * 1.06;
  const zoom = 1.25 * (0.78 / 1.25) ** E.inOutSine(prog(u, 104, 110));    // log zoom out
  const pan = (u - 104) * (P ? 22 : 30);
  ctx.save();
  ctx.translate(W / 2, H / 2); ctx.scale(zoom, zoom); ctx.rotate(-0.08);
  for (let r = -1; r <= rows; r++) for (let c = -1; c <= cols; c++) {
    const idx = ((r + 3) * 7 + c * 5 + 99) % WALL.length;
    const x = (c - (cols - 1) / 2) * gx + (r % 2 ? gx / 2 : 0) - pan * (r % 2 ? 1 : -1);
    const y = (r - (rows - 1) / 2) * gy;
    const k = springU(u, 103.3 + hash01(r * 13 + c, 7) * 1.0, SPRING.snappy);
    if (k <= 0) continue;
    phone(ctx, IMG[WALL[idx]], x, y + (1 - k) * 200, ph, { alpha: k, shadow: 0, light: 0.5 });
  }
  ctx.restore();
  // dark scrim + line
  const g = ctx.createLinearGradient(0, H * 0.3, 0, H * 0.7);
  g.addColorStop(0, 'rgba(15,27,45,0)'); g.addColorStop(0.5, 'rgba(15,27,45,0.82)'); g.addColorStop(1, 'rgba(15,27,45,0)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  headline(ctx, L(T.wall), S.x, H / 2 - (P ? 130 : 90), S.w, { size: P ? 120 : 110, color: C.white, u, u0: 104.6, align: 'center', maxLines: 2, accent: lang() === 'en' ? 'One app.' : 'Manhaja ɗaya.', accentColor: '#8AB8FF' });
}

function endCard(ctx, u) {
  ctx.fillStyle = C.white; ctx.fillRect(0, 0, W, H);
  paperBg(ctx, u);
  const size = P ? 340 : 230;
  const lx = P ? W / 2 - size / 2 : S.x + 40, ly = P ? H * 0.24 : H / 2 - size / 2 - 60;
  const tile = springU(u, 109.4, SPRING.bouncy);
  logo(ctx, lx, ly, size, { tile, cross: springU(u, 109.6, SPRING.bouncy), pulse: E.outCubic(prog(u, 109.7, 110.6)) });
  const ws = P ? 150 : 140;
  const f = font(ws, 900, DISPLAY);
  const Lo = M.layout(ctx, 'N-Health', f, -0.03 * ws);
  const wx = P ? W / 2 - Lo.width / 2 : lx + size + 60;
  const wy = P ? ly + size + 190 : ly + size * 0.62;
  wordmark(ctx, wx, wy, ws, { u, u0: 109.8 });
  const tx = P ? S.x : wx, tw = P ? S.w : W - wx - S.x;
  const al = P ? 'center' : 'left';
  const y2 = body(ctx, L(T.tag), tx, wy + 30, tw, { size: P ? 56 : 50, color: C.ink, u, u0: 110.8, align: al, weight: 600, maxLines: 2 });
  // join + URL pill
  const k = springU(u, 111.2, SPRING.bouncy);
  const label = `${L(T.join)}  ·  ${T.url}`;
  chip(ctx, label, P ? W / 2 : tx, y2 + 40, { size: P ? 46 : 40, bg: C.blue, k, align: P ? 'center' : 'left' });
  body(ctx, L(T.who), tx, y2 + (P ? 190 : 160), tw, { size: P ? 34 : 30, color: C.grey, u, u0: 112, align: al, maxLines: 3 });
}

// ---------------------------------------------------------------- film
const images = {};
for (const n of new Set([...F.flatMap((f) => [f.img, f.img2].filter(Boolean)), ...WALL])) {
  images[n] = `assets/shots/${n}.png`;
  images[n + '_full'] = `assets/shots/${n}_full.png`;
}

M.film({
  fonts: [font(100, 900, DISPLAY), font(40, 600, UI), font(40, 700, UI)],
  images,
  hits: HITS,
  samples: (t) => (t > 55.5 ? 6 : 12),
  draw(ctx, u, t, IMG) {
    if (u < 40) act1(ctx, u, t);
    else if (u < 43.6) turn(ctx, u);
    else if (u < 104) {
      act2(ctx, u, IMG);
      if (u < 44.3) {                         // the blue lifts away like a curtain into act 2
        const k = E.inOutCubic(prog(u, 43.6, 44.3));
        ctx.save(); ctx.beginPath(); ctx.rect(0, 0, W, H * (1 - k)); ctx.clip(); turn(ctx, u); ctx.restore();
      }
    } else if (u < 109.6) wall(ctx, u, IMG);
    else endCard(ctx, u);
  },
  post(ctx, u, t) { grain(ctx, t, u < 40 ? 0.06 : 0.03, u < 40 ? 0.45 : 0.18); },
});
