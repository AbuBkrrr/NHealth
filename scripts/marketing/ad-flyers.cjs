// Renders N-Health ad flyers (patients + providers) in feed, story and print sizes.
// Usage (repo root): node scripts/marketing/ad-flyers.cjs  -> marketing/ads/*.png and *-a4.pdf (needs Playwright's Chromium).
const { chromium } = require('playwright');
const QR = require(require('path').join(__dirname, '../../apps/backend/node_modules/qrcode'));
const fs = require('fs');
const ROOT = require('path').join(__dirname, '../..');
const OUT = ROOT + '/marketing/ads/';
const LOGO = fs.readFileSync(ROOT + '/brand/logo.svg', 'utf8');
const URLS = {
  patient: 'https://www.nhealth.com.ng/?utm_source=flyer&utm_medium=ad&utm_campaign=patients',
  provider: 'https://www.nhealth.com.ng/?utm_source=flyer&utm_medium=ad&utm_campaign=providers',
};
const AD = {
  patient: {
    c1: '#1A73E8', c2: '#0B4FB3', accent: '#FFD54F',
    kicker: 'Free health app for Nigeria',
    title: 'Your health,<br>one tap away.',
    sub: 'Find verified doctors, nurses, pharmacies and diagnostic centers near you, and book in minutes.',
    items: [['🩺', 'Book doctor & nurse visits', 'At the clinic or at home'], ['💊', 'Order medicines', 'From licensed pharmacies'], ['🔬', 'Lab tests & scans', 'Book and get results in the app'], ['🚑', 'Emergency help', 'Nearest ambulance or hospital'], ['🩸', 'Give blood', 'Find donation centres near you'], ['🎁', 'Free reward coins', 'For healthy habits']],
    trust: '✔ Every provider is licence-checked (MDCN · PCN · MLSCN · NMCN)',
    cta: 'Join free today',
  },
  provider: {
    c1: '#7C4DFF', c2: '#4527A0', accent: '#FFD54F',
    kicker: 'For doctors, nurses, pharmacies, labs & hospitals',
    title: 'Get more patients<br>near you.',
    sub: 'List your practice on N-Health for free. Patients nearby find you, book you and pay you directly.',
    items: [['📅', 'Bookings & requests', 'Appointments, orders, tests'], ['💳', 'Paid directly', 'Card split or cash, to your account'], ['📍', 'Found on the map', 'By patients near you'], ['🧾', 'Pharmacy POS & stock', 'Sales, stock intake, audits'], ['👩‍⚕️', 'Hire health workers', 'Post jobs, get applicants'], ['🪪', 'Verified badge', 'Builds patient trust']],
    trust: '✔ Free to join · Your licence is verified before you go live',
    cta: 'Join free as a provider',
  },
};
const page = (k, fmt, qr) => {
  const a = AD[k];
  const W = fmt === 'story' ? 1080 : fmt === 'a4' ? 1240 : 1080, H = fmt === 'story' ? 1920 : fmt === 'a4' ? 1754 : 1080;
  const sq = fmt === 'square';
  const s = sq ? 0.82 : 1; // scale text down a bit for the square
  return `<!doctype html><html><head><meta charset="utf-8"><style>
  *{box-sizing:border-box;margin:0;padding:0}
  body{width:${W}px;height:${H}px;font-family:'Inter','Segoe UI',Roboto,Arial,sans-serif;background:linear-gradient(160deg,${a.c1} 0%,${a.c2} 100%);color:#fff;overflow:hidden;position:relative}
  .blob{position:absolute;border-radius:50%;background:rgba(255,255,255,.08)}
  .wrap{position:relative;height:100%;display:flex;flex-direction:column;padding:${sq ? 56 : 80}px ${sq ? 64 : 80}px}
  .brand{display:flex;align-items:center;gap:18px;font-weight:800;font-size:${46 * s}px;letter-spacing:-.5px}
  .brand svg{width:${84 * s}px;height:${84 * s}px;border-radius:22px;box-shadow:0 8px 24px rgba(0,0,0,.25)}
  .brand b{color:${a.accent}}
  .kicker{margin-top:${sq ? 34 : 70}px;display:inline-block;align-self:flex-start;background:rgba(255,255,255,.16);border:1px solid rgba(255,255,255,.3);padding:10px 22px;border-radius:40px;font-size:${26 * s}px;font-weight:600}
  h1{margin-top:${sq ? 22 : 34}px;font-size:${(fmt === 'story' ? 104 : 92) * s}px;line-height:1.02;font-weight:900;letter-spacing:-2px}
  .sub{margin-top:${sq ? 18 : 28}px;font-size:${34 * s}px;line-height:1.35;opacity:.92;max-width:${sq ? 900 : 920}px}
  .grid{margin-top:${sq ? 30 : 56}px;display:grid;grid-template-columns:repeat(${sq ? 3 : 2},1fr);gap:${sq ? 16 : 22}px}
  .it{background:#fff;color:#202124;border-radius:${sq ? 20 : 26}px;padding:${sq ? '18px 18px' : '26px 26px'};display:flex;gap:${sq ? 12 : 18}px;align-items:center;box-shadow:0 10px 28px rgba(0,0,0,.18)}
  .it .ic{font-size:${sq ? 40 : 54}px;line-height:1}
  .it .t{font-weight:800;font-size:${sq ? 22 : 30}px;line-height:1.15}
  .it .d{font-size:${sq ? 17 : 23}px;color:#5F6368;margin-top:4px;line-height:1.25}
  .trust{margin-top:${sq ? 22 : 40}px;font-size:${26 * s}px;font-weight:600;opacity:.95}
  .foot{margin-top:auto;display:flex;align-items:center;gap:${sq ? 28 : 40}px;background:rgba(0,0,0,.18);border-radius:30px;padding:${sq ? 22 : 34}px}
  .qr{background:#fff;border-radius:18px;padding:12px;flex:none}
  .qr img{width:${sq ? 150 : fmt === 'story' ? 230 : 210}px;height:${sq ? 150 : fmt === 'story' ? 230 : 210}px;display:block}
  .cta{font-size:${(sq ? 44 : 58)}px;font-weight:900;color:${a.accent};line-height:1.05}
  .how{font-size:${sq ? 24 : 30}px;margin-top:10px;opacity:.95}
  .url{font-size:${sq ? 30 : 40}px;font-weight:800;margin-top:12px;letter-spacing:.3px}
  </style></head><body>
  <div class="blob" style="width:${W * 0.8}px;height:${W * 0.8}px;right:-${W * 0.35}px;top:-${W * 0.3}px"></div>
  <div class="blob" style="width:${W * 0.5}px;height:${W * 0.5}px;left:-${W * 0.25}px;bottom:${H * 0.18}px"></div>
  <div class="wrap">
    <div class="brand">${LOGO}<span>N-<b>Health</b></span></div>
    <div class="kicker">${a.kicker}</div>
    <h1>${a.title}</h1>
    <div class="sub">${a.sub}</div>
    <div class="grid">${a.items.map(([i, t, d]) => `<div class="it"><div class="ic">${i}</div><div><div class="t">${t}</div><div class="d">${d}</div></div></div>`).join('')}</div>
    <div class="trust">${a.trust}</div>
    <div class="foot"><div class="qr"><img src="${qr}"></div><div><div class="cta">${a.cta}</div><div class="how">Scan the code or visit</div><div class="url">www.nhealth.com.ng</div></div></div>
  </div></body></html>`;
};
(async () => {
  const br = await chromium.launch();
  for (const k of ['patient', 'provider']) {
    const qr = await QR.toDataURL(URLS[k], { margin: 1, width: 600, color: { dark: AD[k].c2, light: '#ffffff' } });
    for (const fmt of ['square', 'story', 'a4']) {
      const W = fmt === 'story' ? 1080 : fmt === 'a4' ? 1240 : 1080, H = fmt === 'story' ? 1920 : fmt === 'a4' ? 1754 : 1080;
      const pg = await br.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: fmt === 'a4' ? 2 : 1 });
      await pg.setContent(page(k, fmt, qr)); await pg.waitForTimeout(300);
      const name = `nhealth-${k}-${fmt}`;
      if (fmt !== 'a4') await pg.screenshot({ path: OUT + name + '.png' });
      if (fmt === 'a4') await pg.pdf({ path: OUT + name + '.pdf', width: W + 'px', height: H + 'px', printBackground: true, pageRanges: '1' });
      // overflow check: content must fit
      const over = await pg.evaluate(() => document.querySelector('.foot').getBoundingClientRect().bottom > window.innerHeight - 10 || document.querySelector('.trust').getBoundingClientRect().bottom > document.querySelector('.foot').getBoundingClientRect().top);
      console.log(name, over ? 'OVERFLOW' : 'ok');
      await pg.close();
    }
  }
  await br.close();
})().catch((e) => { console.error(e); process.exit(1); });
