// N-Health explained (60 s, 120 beats). Pure function of time. Plan: docs/shotlist.md.
// b0-8 logo + question, b8-24 what it is, b24-56 how it works (3 steps), b58-72 everything in one place,
// b72-88 for providers (purple), b88-104 safe by design, b104-120 end card. EN / HA via film.json "lang".
import * as M from './lib/motion.js';
import { C, DISPLAY, UI, L, lang, headline, body, chip, phone, logo, wordmark, paperBg, grain } from './lib/nh.js';

const { W, H, FORMAT, E, prog, lerp, clamp, springU, springKeys, SPRING, font, rrect, bump, hash01 } = M;
const P = FORMAT.portrait;
const S = FORMAT.safe;
const Q = FORMAT.name === '4x5';   // short portrait (feed ad): smaller type, phones lower

const T = {
  q: { en: 'What is N-Health?', ha: 'Menene N-Health?' },
  what: { en: 'One app for healthcare in Nigeria.', ha: 'Manhaja ɗaya don kiwon lafiya a Najeriya.' },
  whatSub: { en: 'Find verified health providers near you, book them, and get care.', ha: 'Nemo masu ba da kiwon lafiya da aka tantance kusa da kai, ka yi alƙawari, ka samu kulawa.' },
  roles: { en: ['Doctors', 'Nurses', 'Pharmacies', 'Diagnostic centres', 'Hospitals', 'Ambulances', 'Blood banks'], ha: ['Likitoci', 'Masu jinya', 'Kantunan magani', 'Cibiyoyin gwaje-gwaje', 'Asibitoci', 'Motocin asibiti', 'Bankunan jini'] },
  how: { en: 'How it works', ha: 'Yadda yake aiki' },
  steps: [
    { b: 24, img: 'home', img2: 'kyc', title: { en: 'Sign up free. Verify once.', ha: 'Yi rajista kyauta. Tantance sau ɗaya.' }, sub: { en: 'Create your account on your phone, then confirm your identity a single time.', ha: 'Buɗe asusu a wayarka, sannan ka tabbatar da kanka sau ɗaya kawai.' } },
    { b: 34, img: 'providers', img2: 'find', title: { en: 'Find verified care near you.', ha: 'Nemo kulawa da aka tantance kusa da kai.' }, sub: { en: 'Doctors, nurses, pharmacies, labs and hospitals, nearest first.', ha: 'Likitoci, masu jinya, kantunan magani, dakunan gwaje-gwaje da asibitoci, mafi kusa da farko.' } },
    { b: 44, img: 'book', img2: 'orders', title: { en: 'Book. Pay the provider directly.', ha: 'Yi alƙawari. Biya mai bayarwa kai tsaye.' }, sub: { en: 'By card or cash. Get care at the clinic or at home.', ha: 'Da kati ko tsabar kuɗi. Samu kulawa a asibiti ko a gida.' } },
  ],
  all: { en: 'Everything in one place.', ha: 'Komai a wuri ɗaya.' },
  tour: [['emergency', { en: 'Emergency', ha: 'Gaggawa' }], ['donations', { en: 'Blood', ha: 'Jini' }], ['pharmacy', { en: 'Pharmacy', ha: 'Kantin magani' }], ['labs', { en: 'Lab tests', ha: 'Gwaje-gwaje' }], ['records', { en: 'Records & reminders', ha: 'Bayanai da tunatarwa' }], ['insurance', { en: 'Insurance via HMOs', ha: 'Inshora ta HMO' }], ['donations_organ', { en: 'Organ donor pledge', ha: 'Alƙawarin ba da gaɓa' }], ['wallet', { en: 'Reward coins', ha: 'Tsabar lada' }]],
  prov: { en: 'For providers: get found, get booked, get paid directly.', ha: 'Ga masu bayarwa: a same ku, a yi muku alƙawari, a biya ku kai tsaye.' },
  provSub: { en: 'Free to join. Your licence is checked before you go live.', ha: 'Shiga kyauta ne. Ana duba lasisinka kafin a fara.' },
  provApps: [['doctor_home', { en: 'Doctors', ha: 'Likitoci' }], ['pharmacy_pos', { en: 'Pharmacy POS', ha: 'Kantin magani' }], ['lab_home', { en: 'Labs', ha: 'Gwaje-gwaje' }], ['inst_er', { en: 'Hospitals', ha: 'Asibitoci' }], ['amb_home', { en: 'Ambulances', ha: 'Motocin asibiti' }], ['jobs', { en: 'Health jobs', ha: 'Ayyukan lafiya' }]],
  safe: { en: 'Safe by design.', ha: 'An gina shi da tsaro.' },
  ticks: { en: ['Every provider’s licence checked', 'Identity verification', '2-step verification', 'Your data protected (NDPA)', 'Help chat in the app'], ha: ['Ana duba lasisin kowane mai bayarwa', 'Tantance shaidar mutum', 'Tabbatarwa mataki biyu', 'Kariyar bayananka (NDPA)', 'Taimako ta hira a manhaja'] },
  tag: { en: 'Healthcare in your hand.', ha: 'Kiwon lafiya a hannunka.' },
  join: { en: 'Join free', ha: 'Shiga kyauta' },
  url: 'www.nhealth.com.ng',
  who: { en: 'For patients, doctors, nurses, pharmacies, labs, hospitals & ambulances', ha: 'Ga marasa lafiya, likitoci, masu jinya, kantunan magani, dakunan gwaje-gwaje, asibitoci da motocin asibiti' },
};

const HITS = [
  [0, 'logo pulse', 'bell', { pitch: 'F6' }],
  [3.5, 'question', 'pop', { pitch: 'C6' }],
  [8.5, 'phone lands', 'thud', { pitch: 120 }],
  ...[12, 13, 14, 15, 16, 17, 18].map((b, i) => [b, 'role ' + i, 'blip', { pitch: ['C6', 'D6', 'E6', 'F6', 'G6', 'A6', 'C7'][i] }]),
  ...T.steps.map((s, i) => [s.b, 'step ' + (i + 1), 'thud', { pitch: 100 }]),
  [58, 'all in one', 'impact'],
  ...[60, 61.5, 63, 64.5, 66, 67.5, 69, 70.5].map((b, i) => [b, 'tour ' + i, 'tick']),
  [72, 'providers', 'whoosh', { len: 0.5, from: 600, to: 4000 }],
  ...[74, 75, 76, 77, 78, 79].map((b, i) => [b, 'deal ' + i, 'click']),
  [88, 'safe', 'thud', { pitch: 90 }],
  ...[92, 94, 96, 98, 100].map((b, i) => [b, 'tick ' + i, 'bell', { pitch: ['A5', 'C6', 'D6', 'E6', 'F6'][i] }]),
  [104, 'end', 'impact'],
  [105.2, 'url', 'type', { n: 10, len: 0.8 }],
];

// ---------------------------------------------------------------- scenes
function intro(ctx, u) {
  paperBg(ctx, u);
  const size = P ? 360 : 300;
  const out = E.inCubic(prog(u, 7.4, 8.1));
  const lx = W / 2 - size / 2, ly = (P ? H * 0.34 : H * 0.36) - size / 2 - out * H;
  logo(ctx, lx, ly, size, { tile: springU(u, 0.3, SPRING.bouncy), cross: springU(u, 0.6, SPRING.bouncy), pulse: E.outCubic(prog(u, -1.2, 1.4)) });
  const ws = P ? 150 : 130;
  const f = font(ws, 900, DISPLAY);
  const Lo = M.layout(ctx, 'N-Health', f, -0.03 * ws);
  wordmark(ctx, W / 2 - Lo.width / 2, ly + size + (P ? 180 : 150), ws, { u, u0: 1.6 });
  headline(ctx, L(T.q), S.x, ly + size + (P ? 260 : 200), S.w, { size: P ? 96 : 80, color: C.ink, u, u0: 3.5, uOut: 7.3, align: 'center', maxLines: 2, accent: 'N-Health', accentColor: C.blue });
}

const ROLE_POS = P
  ? [[0.08, 0.40], [0.62, 0.43], [0.02, 0.52], [0.58, 0.56], [0.06, 0.66], [0.6, 0.71], [0.12, 0.8]]
  : [[0.06, 0.62], [0.06, 0.71], [0.06, 0.8], [0.26, 0.62], [0.26, 0.71], [0.26, 0.8], [0.46, 0.62]];
function what(ctx, u, IMG) {
  paperBg(ctx, u);
  const out = E.inCubic(prog(u, 23.3, 24));
  ctx.save(); ctx.translate(-out * W, 0);
  const tw = P ? S.w : W * 0.5;
  const hy = headline(ctx, L(T.what), S.x, P ? S.y + 10 : H * 0.14, tw, { size: Q ? 80 : P ? 104 : 92, color: C.ink, u, u0: 8.3, maxLines: 3, accent: lang() === 'en' ? 'healthcare' : 'kiwon lafiya', accentColor: C.blue });
  body(ctx, L(T.whatSub), S.x + 2, hy + 8, tw, { size: Q ? 34 : P ? 42 : 36, u, u0: 9.4, maxLines: 3 });
  const land = springU(u, 8.4, SPRING.gentle);
  const px = P ? W * 0.5 : W * 0.75, py = Q ? H * 0.8 : P ? H * 0.74 : H * 0.53, ph = Q ? 880 : P ? 1060 : 900;
  phone(ctx, IMG.home, px, py + (1 - land) * 300 + Math.sin(u * 0.5) * 8, ph, { yaw: lerp(0.5, -0.12, land), scroll: lerp(0, 380, E.inOutCubic(prog(u, 14, 22))), full: IMG.home_full, light: prog(u, 8, 24) * 1.4 - 0.2 });
  L(T.roles).forEach((r, i) => {
    const k = springU(u, 12 + i, SPRING.bouncy);
    const [fx, fy] = ROLE_POS[i];
    const floatY = Math.sin(u * 0.7 + i * 1.3) * 10;
    chip(ctx, r, (P ? W * fx + 20 : W * fx), H * fy + floatY, { size: P ? 36 : 30, bg: i % 2 ? C.deep : C.blue, k });
  });
  ctx.restore();
}

function stepCam(u) {
  return springKeys(u, [[0, 0], [33.55, 1], [43.55, 2]], { stiffness: 210, damping: 24 });
}
function step(ctx, u, IMG, i, dx) {
  const s = T.steps[i];
  ctx.save(); ctx.translate(dx, 0);
  const tx = S.x, tw = P ? S.w : W * 0.46;
  const ty = P ? S.y : H * 0.16;
  // "How it works" + big numeral
  const nk = springU(u, s.b + 0.1, SPRING.bouncy);
  ctx.font = font(P ? 34 : 30, 700, UI); ctx.fillStyle = C.blue; ctx.globalAlpha = clamp(nk);
  ctx.fillText(L(T.how).toUpperCase() + `  ·  ${i + 1}/3`, tx, ty + 30); ctx.globalAlpha = 1;
  const ns = Q ? 180 : P ? 240 : 220;
  M.glyph(ctx, String(i + 1), tx + ns * 0.3, ty + 60 + ns * 0.8 + (1 - nk) * 80, font(ns, 900, DISPLAY), C.blue, nk, nk);
  const hy = headline(ctx, L(s.title), tx + (P ? ns * 0.75 : 0), ty + (P ? 80 : 300), tw - (P ? ns * 0.75 : 0), { size: Q ? 70 : P ? 84 : 80, color: C.ink, u, u0: s.b + 0.3, maxLines: 4 });
  body(ctx, L(s.sub), tx + 2, Math.max(hy, P ? ty + 60 + ns : 0) + 10, tw, { size: Q ? 34 : P ? 42 : 36, u, u0: s.b + 1.2, maxLines: 3 });
  // two phones
  const px = P ? W * 0.5 : W * 0.72, py = Q ? H * 0.8 : P ? H * 0.72 : H * 0.53, ph = Q ? 860 : P ? 1040 : 880;
  const land = springU(u, s.b - 0.2, SPRING.gentle), k2 = springU(u, s.b + 1.6, SPRING.gentle);
  phone(ctx, IMG[s.img2], px + (P ? 230 : 240) * k2, py + 30, ph * 0.86, { yaw: -0.3 * k2, rot: 0.06 * k2, alpha: clamp(k2 * 1.5), light: 0.3 });
  phone(ctx, IMG[s.img], px - (P ? 60 : 70) * k2, py + (1 - land) * 200 + Math.sin(u * 0.5 + i) * 8, ph, { yaw: lerp(0.5, 0.12, land), light: lerp(-0.2, 1.2, prog(u, s.b, s.b + 10)) });
  ctx.restore();
}
function how(ctx, u, IMG) {
  paperBg(ctx, u);
  const cam = stepCam(u);
  const i0 = Math.floor(cam);
  for (const i of [i0, i0 + 1]) if (i >= 0 && i < 3) step(ctx, u, IMG, i, (i - cam) * W * 1.08);
  // breath at b56: the frame clears to white before "everything in one place"
  const k = E.inOutCubic(prog(u, 55.6, 56.6));
  if (k > 0) { ctx.fillStyle = `rgba(245,247,250,${k})`; ctx.fillRect(0, 0, W, H); }
}

function tour(ctx, u, IMG) {
  ctx.fillStyle = C.paper; ctx.fillRect(0, 0, W, H);
  paperBg(ctx, u);
  headline(ctx, L(T.all), S.x, P ? S.y + 10 : H * 0.1, S.w, { size: Q ? 88 : P ? 110 : 100, color: C.ink, u, u0: 57, uOut: 71.4, align: 'center', maxLines: 2, accent: lang() === 'en' ? 'one place.' : 'wuri ɗaya.', accentColor: C.blue });
  const n = T.tour.length;
  const ph = Q ? 760 : P ? 1060 : 680, gap = ph * 0.6;
  const cam = lerp(-0.6, n - 0.4, E.inOutSine(prog(u, 58, 71.5)));  // carousel travels through all eight
  const cy = Q ? H * 0.62 : P ? H * 0.6 : H * 0.6;
  for (let i = 0; i < n; i++) {
    const d = i - cam;
    if (Math.abs(d) > 2.6) continue;
    const x = W / 2 + d * gap;
    const sc = 1 - Math.min(0.28, Math.abs(d) * 0.18);
    const k = springU(u, 58 + i * 0.15, SPRING.snappy);
    phone(ctx, IMG[T.tour[i][0]], x, cy + (1 - k) * 400, ph * sc, { yaw: clamp(-d * 0.5, -0.7, 0.7), alpha: k * (1 - Math.min(0.6, Math.abs(d) * 0.25)), light: 0.5 - d * 0.2, shadow: 1 - Math.abs(d) * 0.3 });
    const lk = bump(d, 0, 0.9);
    if (lk > 0.05) chip(ctx, L(T.tour[i][1]), x, cy + ph * sc * 0.5 + 24, { size: P ? 38 : 30, bg: C.blue, k: lk, align: 'center' });
  }
}

function providers(ctx, u, IMG) {
  // provider purple world (the app's own provider colour)
  ctx.fillStyle = '#F4F0FF'; ctx.fillRect(0, 0, W, H);
  paperBg(ctx, u, C.purple);
  const wipe = E.inOutCubic(prog(u, 71.6, 72.4));
  const tw = P ? S.w : W * 0.46;
  const hy = headline(ctx, L(T.prov), S.x, P ? S.y + 10 : H * 0.14, tw, { size: Q ? 76 : P ? 92 : 80, color: C.ink, u, u0: 72.2, uOut: 87.4, maxLines: 4, accent: lang() === 'en' ? 'get paid directly.' : 'a biya ku kai tsaye.', accentColor: C.purple });
  body(ctx, L(T.provSub), S.x + 2, hy + 8, tw, { size: Q ? 34 : P ? 42 : 36, u, u0: 73.4, uOut: 87.4, maxLines: 3 });
  const apps = T.provApps;
  const cx = P ? W * 0.5 : FORMAT.name === '191x100' ? W * 0.79 : W * 0.73, cy = Q ? H * 0.78 : P ? H * 0.68 : H * 0.56, ph = Q ? 720 : P ? 900 : 720;
  const out = E.inCubic(prog(u, 87.3, 88));
  apps.forEach(([img, label], i) => {
    const k = springU(u, 74 + i, SPRING.snappy);
    if (k <= 0) return;
    const spread = (i - (apps.length - 1) / 2);
    const fan = E.outCubic(prog(u, 74 + i, 75 + i));
    const x = cx + spread * (P ? 120 : 130) * fan;
    const rot = spread * 0.09 * fan;
    const top = i === Math.min(apps.length - 1, Math.floor(clamp(u - 74, 0, 5.99)));
    phone(ctx, IMG[img], x, cy + Math.abs(spread) * 30 * fan + (1 - k) * 600 + out * H, ph, { rot, yaw: -spread * 0.08, light: 0.3 + i * 0.1, shadow: 0.6 });
  });
  // label of the most recent card
  const cur = Math.floor(clamp(u - 74, 0, 5.99));
  if (u >= 74 && u < 87.5) chip(ctx, L(apps[cur][1]), cx, (P ? cy - ph * 0.62 : cy - ph * 0.6), { size: P ? 40 : 32, bg: C.purple, k: springU(u, 74 + cur, SPRING.bouncy) * (1 - out), align: 'center' });
  if (wipe < 1) {                // the tour slides away under a purple bar
    ctx.save(); ctx.beginPath(); ctx.rect(0, 0, W * (1 - wipe), H); ctx.clip(); tour(ctx, u, IMG); ctx.restore();
    ctx.fillStyle = C.purple; ctx.fillRect(W * (1 - wipe) - 18, 0, 18, H);
  }
}

function safe(ctx, u, IMG) {
  paperBg(ctx, u);
  const tw = P ? S.w : W * 0.48;
  const hy = headline(ctx, L(T.safe), S.x, P ? S.y + 10 : H * 0.14, tw, { size: Q ? 96 : P ? 120 : 100, color: C.ink, u, u0: 88.3, uOut: 103.4, maxLines: 2 });
  const ticks = L(T.ticks);
  const ts = Q ? 36 : P ? 46 : 38;
  ticks.forEach((t, i) => {
    const k = springU(u, 92 + i * 2, SPRING.bouncy);
    if (k <= 0) return;
    const y = hy + 30 + i * ts * 1.9;
    const out = E.inCubic(prog(u, 103.2, 103.8));
    ctx.save(); ctx.globalAlpha = clamp(k) * (1 - out);
    ctx.fillStyle = C.blue; ctx.beginPath(); ctx.arc(S.x + ts * 0.5, y + ts * 0.55, ts * 0.55 * k, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#fff'; ctx.lineWidth = ts * 0.12; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.beginPath(); ctx.moveTo(S.x + ts * 0.27, y + ts * 0.57); ctx.lineTo(S.x + ts * 0.45, y + ts * 0.75); ctx.lineTo(S.x + ts * 0.76, y + ts * 0.36); ctx.stroke();
    ctx.font = font(ts, 700, UI); ctx.fillStyle = C.ink; ctx.fillText(t, S.x + ts * 1.5 + (1 - k) * 40, y + ts * 0.9);
    ctx.restore();
  });
  const px = P ? W * 0.5 : W * 0.74, py = Q ? H * 0.86 : P ? H * 0.75 : H * 0.53, ph = Q ? 820 : P ? 980 : 860;
  const land = springU(u, 88.6, SPRING.gentle), k2 = springU(u, 90, SPRING.gentle);
  const out = E.inCubic(prog(u, 103.2, 104));
  phone(ctx, IMG.support, px + (P ? 220 : 230) * k2, py + 30 + out * H, ph * 0.86, { yaw: -0.3 * k2, rot: 0.06 * k2, alpha: clamp(k2 * 1.5), light: 0.3 });
  phone(ctx, IMG.tfa_app, px - (P ? 60 : 70) * k2, py + (1 - land) * 300 + out * H, ph, { yaw: lerp(0.5, 0.12, land), light: lerp(-0.2, 1.2, prog(u, 88, 104)) });
}

function endCard(ctx, u) {
  paperBg(ctx, u);
  const b0 = 104;
  const size = P ? 340 : 230;
  const lx = P ? W / 2 - size / 2 : S.x + 40, ly = P ? H * 0.24 : H / 2 - size / 2 - 60;
  logo(ctx, lx, ly, size, { tile: springU(u, b0 - 0.5, SPRING.bouncy), cross: springU(u, b0 - 0.3, SPRING.bouncy), pulse: E.outCubic(prog(u, b0 - 0.2, b0 + 0.6)) });
  const ws = P ? 150 : 140;
  const f = font(ws, 900, DISPLAY);
  const Lo = M.layout(ctx, 'N-Health', f, -0.03 * ws);
  const wx = P ? W / 2 - Lo.width / 2 : lx + size + 60;
  const wy = P ? ly + size + 190 : ly + size * 0.62;
  wordmark(ctx, wx, wy, ws, { u, u0: b0 - 0.1 });
  const tx = P ? S.x : wx, tw = P ? S.w : W - wx - S.x;
  const al = P ? 'center' : 'left';
  const y2 = body(ctx, L(T.tag), tx, wy + 30, tw, { size: P ? 56 : 50, color: C.ink, u, u0: b0 + 0.8, align: al, maxLines: 2 });
  chip(ctx, `${L(T.join)}  ·  ${T.url}`, P ? W / 2 : tx, y2 + 40, { size: P ? 46 : 40, bg: C.blue, k: springU(u, b0 + 1.2, SPRING.bouncy), align: P ? 'center' : 'left' });
  body(ctx, L(T.who), tx, y2 + (P ? 190 : 160), tw, { size: P ? 34 : 30, color: C.grey, u, u0: b0 + 2, align: al, maxLines: 3 });
}

// ---------------------------------------------------------------- film
const names = ['home', 'kyc', 'providers', 'find', 'book', 'orders', 'support', 'tfa_app', ...T.tour.map((x) => x[0]), ...T.provApps.map((x) => x[0])];
const images = {};
for (const n of new Set(names)) { images[n] = `assets/shots/${n}.png`; images[n + '_full'] = `assets/shots/${n}_full.png`; }

M.film({
  fonts: [font(100, 900, DISPLAY), font(40, 600, UI), font(40, 700, UI)],
  images,
  hits: HITS,
  samples: 12,
  draw(ctx, u, t, IMG) {
    if (u < 8) intro(ctx, u);
    else if (u < 24) what(ctx, u, IMG);
    else if (u < 56.6) how(ctx, u, IMG);
    else if (u < 71.6) tour(ctx, u, IMG);
    else if (u < 88) providers(ctx, u, IMG);
    else if (u < 103.6) safe(ctx, u, IMG);
    else endCard(ctx, u);
  },
  post(ctx, u, t) { grain(ctx, t, 0.025, 0.12); },
});
