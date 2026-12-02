// Premium dark N-Health flyer: three phones with real app screens, glass feature tiles, logo and a QR that opens sign-up.
// Usage (repo root): node scripts/marketing/flyer-dark.cjs -> marketing/ads/nhealth-dark-{feed,story,square}.png and nhealth-dark-a4.pdf
// Screens come from marketing/video/shots (scripts/marketing/video-shots.cjs).
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright');
const QR = require(path.join(__dirname, '../../apps/backend/node_modules/qrcode'));
const ROOT = path.join(__dirname, '../..');
const OUT = ROOT + '/marketing/ads/';
const SHOTS = ROOT + '/marketing/video/shots/';
const LOGO = fs.readFileSync(ROOT + '/brand/logo.svg', 'utf8');
const URL = 'https://www.nhealth.com.ng/?utm_source=flyer&utm_medium=print&utm_campaign=dark#/auth?mode=register';
const font = (f) => 'data:font/otf;base64,' + fs.readFileSync(ROOT + '/marketing/video/pitch/fonts/' + f).toString('base64');
const img = (n) => 'data:image/png;base64,' + fs.readFileSync(SHOTS + n + '.png').toString('base64');

const SIZES = { feed: [1080, 1350], story: [1080, 1920], square: [1080, 1080] };

function html(size, qr) {
  const [W, H] = SIZES[size];
  const tall = size === 'story', sq = size === 'square';
  const phoneH = tall ? 770 : sq ? 470 : 515;
  const phone = (shot, cls) => `<div class="phone ${cls}"><div class="island"></div><img src="${img(shot)}"></div>`;
  return `<!doctype html><html><head><meta charset="utf-8"><style>
  @font-face { font-family: D; src: url(${font('display.otf')}); }
  @font-face { font-family: U; src: url(${font('ui.otf')}); font-weight: 400 650; }
  @font-face { font-family: U; src: url(${font('ui-bold.otf')}); font-weight: 651 900; }
  * { box-sizing: border-box; margin: 0; }
  body { width: ${W}px; height: ${H}px; overflow: hidden; font-family: U, sans-serif; color: #EAF1FB;
    background: radial-gradient(900px 600px at 50% ${tall ? 38 : 42}%, #1D3557 0%, #13233D 45%, #0B1424 100%); position: relative; }
  .grain { position: absolute; inset: 0; opacity: .06; background-image: radial-gradient(#fff 1px, transparent 1px); background-size: 3px 3px; }
  .top { position: absolute; left: 64px; right: 64px; top: ${tall ? 90 : 56}px; display: flex; align-items: center; justify-content: space-between; }
  .brand { display: flex; align-items: center; gap: 16px; } .brand svg { width: ${sq ? 64 : 76}px; height: ${sq ? 64 : 76}px; border-radius: 20px; box-shadow: 0 10px 30px rgba(26,115,232,.45); }
  .brand b { font-family: D; font-size: ${sq ? 46 : 54}px; letter-spacing: -1.5px; } .brand b span { color: #7FB4FF; }
  .pill { display: flex; align-items: center; gap: 10px; padding: 12px 20px; border-radius: 999px; background: rgba(255,255,255,.07); border: 1px solid rgba(255,255,255,.14); font-weight: 700; font-size: 22px; }
  .dot { width: 12px; height: 12px; border-radius: 50%; background: #3DDC84; box-shadow: 0 0 12px #3DDC84; }
  h1 { position: absolute; left: 64px; right: 64px; top: ${tall ? 210 : sq ? 150 : 160}px; font-family: D; font-size: ${tall ? 92 : sq ? 64 : 78}px; line-height: 1.0; letter-spacing: -2.5px; }
  h1 em { font-style: normal; background: linear-gradient(90deg, #F5D27A, #D8A93B); -webkit-background-clip: text; color: transparent; }
  .sub { position: absolute; left: 64px; right: ${sq ? 420 : 64}px; top: ${tall ? 430 : sq ? 300 : 345}px; font-size: ${tall ? 32 : sq ? 24 : 27}px; line-height: 1.35; color: #B8C7DD; font-weight: 600; }
  .stage { position: absolute; left: 0; right: 0; top: ${tall ? 560 : sq ? 360 : 430}px; height: ${phoneH + 40}px; ${sq ? 'left: 380px;' : ''} }
  .phone { position: absolute; height: ${phoneH}px; aspect-ratio: 9/19.5; border-radius: ${phoneH * 0.085}px; background: #05080E; padding: ${phoneH * 0.018}px;
    box-shadow: 0 0 0 2px #3A4A63, 0 30px 70px rgba(0,0,0,.55), inset 0 0 0 1px rgba(255,255,255,.08); overflow: hidden; }
  .phone img { width: 100%; height: 100%; object-fit: cover; object-position: top; border-radius: ${phoneH * 0.07}px; display: block; }
  .island { position: absolute; left: 50%; top: ${phoneH * 0.022}px; width: 26%; height: ${phoneH * 0.03}px; transform: translateX(-50%); background: #05080E; border-radius: 99px; z-index: 2; }
  .c { left: 50%; transform: translateX(-50%); z-index: 3; top: 0; }
  .l { left: ${sq ? -10 : 56}px; top: ${phoneH * 0.1}px; height: ${phoneH * 0.86}px; transform: perspective(1400px) rotateY(18deg); opacity: .95; }
  .r { right: ${sq ? -10 : 56}px; top: ${phoneH * 0.1}px; height: ${phoneH * 0.86}px; transform: perspective(1400px) rotateY(-18deg); opacity: .95; }
  .tiles { position: absolute; left: 64px; right: 64px; ${sq ? 'top: 400px; right: auto; width: 290px; display: grid; grid-template-columns: 1fr;' : `bottom: ${tall ? 430 : 250}px; display: grid; grid-template-columns: repeat(4, 1fr);`} gap: 14px; }
  .tile { border-radius: 22px; padding: ${sq ? '14px 18px' : '18px 18px'}; min-height: ${sq ? 0 : 128}px; position: relative; overflow: hidden; border: 1px solid rgba(255,255,255,.14); box-shadow: 0 12px 30px rgba(0,0,0,.35); }
  .tile .i { font-size: ${sq ? 26 : 34}px; } .tile b { display: block; font-size: ${sq ? 21 : 23}px; margin-top: ${sq ? 0 : 6}px; letter-spacing: -.3px; } .tile small { display: block; font-size: 17px; opacity: .85; font-weight: 600; margin-top: 2px; }
  .tile.sq { display: flex; gap: 12px; align-items: center; } .tile.sq div { flex: 1; }
  .g { background: linear-gradient(140deg, #2E9E6A, #1D6B4A); } .y { background: linear-gradient(140deg, #D9B14F, #A27A1E); color: #1B1405; }
  .b { background: linear-gradient(140deg, #2F6FD6, #1B4FA6); } .rd { background: linear-gradient(140deg, #D84A4A, #9E2B2B); }
  .foot { position: absolute; left: 64px; right: 64px; bottom: ${tall ? 110 : 56}px; display: flex; align-items: center; gap: 28px; padding: 22px 26px; border-radius: 28px;
    background: rgba(255,255,255,.06); border: 1px solid rgba(255,255,255,.14); backdrop-filter: blur(6px); }
  .qr { width: ${sq ? 132 : 150}px; height: ${sq ? 132 : 150}px; border-radius: 18px; background: #fff; padding: 10px; flex: none; }
  .qr img { width: 100%; height: 100%; display: block; }
  .cta b { font-family: D; font-size: ${sq ? 40 : 46}px; letter-spacing: -1px; display: block; } .cta span { font-size: 25px; color: #F5D27A; font-weight: 800; }
  .cta small { display: block; margin-top: 8px; font-size: 18px; color: #9FB2CC; font-weight: 600; }
  .gold { margin-left: auto; align-self: center; padding: 18px 26px; border-radius: 999px; background: linear-gradient(90deg, #F5D27A, #D8A93B); color: #1B1405; font-weight: 900; font-size: 24px; white-space: nowrap; box-shadow: 0 10px 26px rgba(216,169,59,.35); }
  </style></head><body><div class="grain"></div>
  <div class="top"><div class="brand">${LOGO.replace('<svg', '<svg')}<b>N-<span>Health</span></b></div>${sq ? '' : '<div class="pill"><span class="dot"></span>Free · Verified providers</div>'}</div>
  <h1>Healthcare<br>in your <em>hand.</em></h1>
  <div class="sub">Doctors, nurses, pharmacies, labs, blood and emergency help near you, in one app made for Nigeria.</div>
  <div class="stage">${sq ? '' : phone('records', 'l')}${phone('home', 'c')}${sq ? '' : phone('emergency', 'r')}</div>
  <div class="tiles">
    ${[['g', '🩺', 'Book care', 'Clinic or home visit'], ['y', '🚑', 'Emergency', 'One tap, nearest help'], ['b', '💊', 'Medicines', 'Licensed pharmacies'], ['rd', '🩸', 'Blood', 'Donors & blood banks']]
      .map(([c, i, t, s]) => `<div class="tile ${c}${sq ? ' sq' : ''}"><div class="i">${i}</div><div><b>${t}</b><small>${s}</small></div></div>`).join('')}
  </div>
  <div class="foot"><div class="qr"><img src="${qr}"></div>
    <div class="cta"><b>Scan to join free</b><span>www.nhealth.com.ng</span><small>For patients, doctors, nurses, pharmacies, labs & hospitals</small></div>
    ${sq || size === 'feed' ? '' : '<div class="gold">Join free →</div>'}</div>
  </body></html>`;
}

(async () => {
  const qr = await QR.toDataURL(URL, { margin: 1, width: 600, errorCorrectionLevel: 'M', color: { dark: '#0B1424', light: '#ffffff' } });
  const b = await chromium.launch();
  for (const size of Object.keys(SIZES)) {
    const [W, H] = SIZES[size];
    const p = await b.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 2 });
    await p.setContent(html(size, qr), { waitUntil: 'load' });
    await p.evaluate(() => document.fonts.ready);
    await p.screenshot({ path: `${OUT}nhealth-dark-${size}.png` });
    if (size === 'feed') await p.pdf({ path: `${OUT}nhealth-dark-a4.pdf`, width: `${W}px`, height: `${H}px`, printBackground: true });
    await p.close();
    console.log('wrote', `marketing/ads/nhealth-dark-${size}.png`);
  }
  await b.close();
})();
