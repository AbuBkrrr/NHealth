// Five illustrated N-Health posters (English + Hausa), each A5 portrait, printed two per A4 landscape sheet.
// Usage (repo root): node scripts/marketing/posters-a5.cjs  -> marketing/posters/*.png and *.pdf (needs Playwright's Chromium).
// Every QR opens N-Health straight on the sign-up screen (patient or provider) and is tagged per poster (utm_campaign).
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
const QR = require(path.join(__dirname, '../../apps/backend/node_modules/qrcode'));
const ROOT = path.join(__dirname, '../..');
const OUT = ROOT + '/marketing/posters/';
const LOGO = fs.readFileSync(ROOT + '/brand/logo.svg', 'utf8');
const W = 561, H = 794; // A5 at 96 px per inch (148.5 x 210 mm)

const join = (side, campaign) => `https://www.nhealth.com.ng/?utm_source=poster&utm_medium=print&utm_campaign=${campaign}#/auth?side=${side}&mode=register`;
const STEPS = {
  patient: [['Scan the QR', 'Yi sikan QR'], ['Create your account', 'Yi rigista'], ['Find care near you', 'Samun ingattacen kulawa kusa da kai']],
  provider: [['Scan the QR', 'Yi sikan QR'], ['Create your account', 'Yi rigista'], ['Get verified and receive patients', 'Zamu bincika ingancin ka, kafin fara karɓar marasa lafiya']],
};

// ---------- illustration kit (flat style, viewBox 0 0 500 250, ground at y=232) ----------
const SKIN = ['#8D5524', '#6F3F1D', '#A86B3C', '#7A4522'];
function arm(sx, sy, pts, col, skin) {
  const d = `M${sx} ${sy} ` + pts.map((p) => `L${p[0]} ${p[1]}`).join(' ');
  const h = pts[pts.length - 1];
  return `<path d="${d}" stroke="${col}" stroke-width="13" fill="none" stroke-linecap="round" stroke-linejoin="round"/><circle cx="${h[0]}" cy="${h[1]}" r="7" fill="${skin}"/>`;
}
function person(o) {
  const { x, y, s = 1, skin = SKIN[0], top = '#2E7D32', bottom = '#263238', head = 'short', dress = false, coat = false, steth = false, hair = '#1B1B1B', acc = '#E53935', flip = false, armL = [[-42, -108], [-40, -80]], armR = [[42, -108], [40, -80]], extra = '' } = o;
  const sleeve = coat ? '#FFFFFF' : top;
  let g = `<ellipse cx="0" cy="2" rx="40" ry="7" fill="#000" opacity=".22"/>`;
  if (dress) g += `<rect x="-14" y="-30" width="11" height="28" rx="5" fill="${skin}"/><rect x="3" y="-30" width="11" height="28" rx="5" fill="${skin}"/>`;
  else g += `<rect x="-17" y="-80" width="15" height="78" rx="7" fill="${bottom}"/><rect x="2" y="-80" width="15" height="78" rx="7" fill="${bottom}"/>`;
  g += `<ellipse cx="-11" cy="-2" rx="12" ry="5" fill="#1F1F1F"/><ellipse cx="11" cy="-2" rx="12" ry="5" fill="#1F1F1F"/>`;
  if (head === 'hijab') g += `<path d="M0 -214 Q33 -214 35 -180 Q37 -156 48 -142 L-48 -142 Q-37 -156 -35 -180 Q-33 -214 0 -214Z" fill="${acc}"/>`;
  g += dress
    ? `<path d="M-27 -150 Q-37 -150 -39 -138 L-47 -26 Q-47 -18 -39 -18 L39 -18 Q47 -18 47 -26 L39 -138 Q37 -150 27 -150Z" fill="${top}"/>`
    : `<path d="M-28 -150 Q-38 -150 -39 -138 L-40 -78 Q-40 -72 -34 -72 L34 -72 Q40 -72 40 -78 L39 -138 Q38 -150 28 -150Z" fill="${top}"/>`;
  if (coat) g += `<path d="M-30 -150 Q-40 -150 -41 -138 L-44 -56 Q-44 -50 -38 -50 L38 -50 Q44 -50 44 -56 L41 -138 Q40 -150 30 -150 L10 -150 L0 -120 L-10 -150Z" fill="#FFFFFF"/><path d="M0 -120 L0 -52" stroke="#CFD8DC" stroke-width="2"/><rect x="16" y="-110" width="14" height="10" rx="2" fill="#E3F2FD"/>`;
  if (head === 'hijab') g += `<path d="M-30 -150 Q0 -132 30 -150 L26 -140 Q0 -126 -26 -140Z" fill="${acc}" opacity=".9"/>`;
  else g += `<rect x="-7" y="-164" width="14" height="18" rx="4" fill="${skin}"/>`;
  g += arm(-32, -140, armL, sleeve, skin) + arm(32, -140, armR, sleeve, skin);
  if (steth) g += `<path d="M-13 -149 Q-16 -118 -2 -112 Q10 -108 12 -128 L12 -149" stroke="#37474F" stroke-width="3" fill="none"/><circle cx="-2" cy="-111" r="5" fill="#90A4AE" stroke="#37474F" stroke-width="2"/>`;
  // head
  if (head === 'hijab') g += `<ellipse cx="0" cy="-178" rx="19" ry="22" fill="${skin}"/>`;
  else g += `<circle cx="-23" cy="-178" r="5" fill="${skin}"/><circle cx="23" cy="-178" r="5" fill="${skin}"/><circle cx="0" cy="-180" r="24" fill="${skin}"/>`;
  if (head === 'short') g += `<path d="M-24 -184 Q-25 -209 0 -209 Q25 -209 24 -184 Q20 -197 0 -198 Q-20 -197 -24 -184Z" fill="${hair}"/>`;
  if (head === 'cap') g += `<path d="M-24 -190 Q-24 -214 0 -214 Q24 -214 24 -190Z" fill="${acc}"/><path d="M-24 -190 L24 -190" stroke="#000" stroke-opacity=".15" stroke-width="3"/><path d="M-14 -202 h6 M-2 -205 h6 M10 -202 h6" stroke="#fff" stroke-opacity=".55" stroke-width="2.4" stroke-linecap="round"/>`;
  if (head === 'gele') g += `<path d="M-24 -186 Q-24 -206 0 -206 Q24 -206 24 -186 Q12 -196 0 -196 Q-12 -196 -24 -186Z" fill="${hair}"/><path d="M-38 -190 Q-46 -224 -10 -228 Q2 -246 18 -228 Q48 -226 38 -190 Q0 -202 -38 -190Z" fill="${acc}"/><path d="M-22 -200 Q-6 -222 8 -232 M2 -199 Q16 -214 30 -218" stroke="#000" stroke-opacity=".18" stroke-width="2.4" fill="none"/>`;
  if (head === 'nurse') g += `<path d="M-24 -184 Q-25 -209 0 -209 Q25 -209 24 -184 Q20 -197 0 -198 Q-20 -197 -24 -184Z" fill="${hair}"/><circle cx="0" cy="-212" r="9" fill="${hair}"/><path d="M-17 -200 L17 -200 L13 -214 L-13 -214Z" fill="#FFFFFF"/><path d="M0 -211 v9 M-4.5 -206.5 h9" stroke="#E53935" stroke-width="2.6"/>`;
  // face
  g += `<ellipse cx="-8" cy="-182" rx="2.7" ry="3.3" fill="#1A0F08"/><ellipse cx="8" cy="-182" rx="2.7" ry="3.3" fill="#1A0F08"/>
    <circle cx="-13" cy="-172" r="4" fill="#FF8A80" opacity=".28"/><circle cx="13" cy="-172" r="4" fill="#FF8A80" opacity=".28"/>
    <path d="M-8 -170 Q0 -162 8 -170" stroke="#3A1D0E" stroke-width="2.6" fill="none" stroke-linecap="round"/>`;
  g += extra;
  return `<g transform="translate(${x} ${y}) scale(${flip ? -s : s} ${s})">${g}</g>`;
}
const glow = (id, c) => `<radialGradient id="${id}"><stop offset="0" stop-color="${c}" stop-opacity=".55"/><stop offset="1" stop-color="${c}" stop-opacity="0"/></radialGradient>`;
const plus = (x, y, r, c, o = 1) => `<path d="M${x - r} ${y} h${2 * r} M${x} ${y - r} v${2 * r}" stroke="${c}" stroke-width="${r * 0.7}" stroke-linecap="round" opacity="${o}"/>`;
const drop = (x, y, s, fill) => `<path transform="translate(${x} ${y}) scale(${s})" d="M0 -60 C0 -60 -40 -12 -40 14 A40 40 0 0 0 40 14 C40 -12 0 -60 0 -60Z" fill="${fill}"/>`;
const heart = (x, y, s, fill) => `<path transform="translate(${x} ${y}) scale(${s})" d="M0 12 C-22 -4 -22 -22 -10 -22 C-4 -22 0 -16 0 -12 C0 -16 4 -22 10 -22 C22 -22 22 -4 0 12Z" fill="${fill}"/>`;
const pin = (x, y, s, fill, inner = '') => `<g transform="translate(${x} ${y}) scale(${s})"><path d="M0 0 C-4 -10 -18 -20 -18 -34 A18 18 0 0 1 18 -34 C18 -20 4 -10 0 0Z" fill="${fill}"/><circle cx="0" cy="-34" r="8" fill="#fff"/>${inner}</g>`;
const txt = (x, y, t, size, fill, w = 700, anchor = 'start') => `<text x="${x}" y="${y}" font-family="Inter" font-size="${size}" font-weight="${w}" fill="${fill}" text-anchor="${anchor}">${t}</text>`;

function ambulance(x, y, s) {
  return `<g transform="translate(${x} ${y}) scale(${s})">
    <ellipse cx="90" cy="2" rx="100" ry="8" fill="#000" opacity=".25"/>
    <path d="M30 -88 h138 a12 12 0 0 1 12 12 v68 a8 8 0 0 1 -8 8 h-168 a8 8 0 0 1 -8 -8 v-36 l28 -36 a10 10 0 0 1 6 -8z" fill="#FFFFFF"/>
    <path d="M8 -50 l24 -30 h22 v30z" fill="#81D4FA"/>
    <rect x="-4" y="-38" width="184" height="11" fill="#E53935"/>
    <rect x="104" y="-76" width="44" height="30" rx="5" fill="#E3F2FD"/>
    ${plus(126, -61, 9, '#E53935')}
    <rect x="62" y="-78" width="30" height="32" rx="4" fill="#B3E5FC"/>
    <rect x="70" y="-100" width="26" height="12" rx="4" fill="#E53935"/><circle cx="83" cy="-100" r="22" fill="url(#gSiren)"/>
    <circle cx="36" cy="0" r="17" fill="#263238"/><circle cx="36" cy="0" r="7" fill="#B0BEC5"/>
    <circle cx="142" cy="0" r="17" fill="#263238"/><circle cx="142" cy="0" r="7" fill="#B0BEC5"/>
    <path d="M196 -70 h34 M204 -52 h40 M196 -34 h28" stroke="#fff" stroke-opacity=".45" stroke-width="5" stroke-linecap="round"/>
  </g>`;
}
function phone(x, y, w, h, inner, frame = '#0B1220') {
  return `<g transform="translate(${x} ${y})"><rect x="-4" y="-4" width="${w + 8}" height="${h + 8}" rx="20" fill="${frame}"/><rect width="${w}" height="${h}" rx="16" fill="#FFFFFF"/><rect x="${w / 2 - 16}" y="6" width="32" height="7" rx="3.5" fill="${frame}"/>${inner}</g>`;
}

const SCENES = {
  emergency: (c) => `
    <defs>${glow('gA', c)}${glow('gSiren', '#FF5252')}</defs>
    <circle cx="350" cy="120" r="150" fill="url(#gA)"/>
    <rect x="0" y="232" width="500" height="18" fill="#0A1326"/><path d="M10 241 H490" stroke="#F5C24B" stroke-opacity=".5" stroke-width="3" stroke-dasharray="22 16"/>
    ${ambulance(270, 230, 1.0)}
    ${person({ x: 74, y: 232, s: 0.56, head: 'short', top: '#FFB300', bottom: '#3949AB', skin: SKIN[2], armR: [[48, -150], [52, -190]] })}
    ${person({ x: 150, y: 232, s: 0.98, head: 'hijab', acc: '#26A69A', dress: true, top: '#5C6BC0', skin: SKIN[1], armL: [[-46, -112], [-70, -116]], armR: [[50, -120], [40, -150]] })}
    ${phone(170, 76, 38, 66, `<circle cx="19" cy="38" r="13" fill="#E53935"/>${txt(19, 42, 'SOS', 9, '#fff', 900, 'middle')}`)}
    <path d="M218 92 q14 14 0 28 M228 84 q22 22 0 44 M238 76 q30 30 0 60" stroke="#F5C24B" stroke-width="4" fill="none" stroke-linecap="round" opacity=".85"/>
    ${plus(40, 40, 7, '#fff', 0.25)}${plus(470, 30, 6, '#fff', 0.3)}${plus(250, 30, 5, c, 0.8)}`,
  blood: (c) => `
    <defs>${glow('gA', c)}<linearGradient id="gD" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FF6B6B"/><stop offset="1" stop-color="#C62828"/></linearGradient></defs>
    <circle cx="290" cy="110" r="140" fill="url(#gA)"/>
    ${drop(290, 120, 1.75, 'url(#gD)')}
    <path d="M262 108 a30 30 0 0 1 20 -40" stroke="#fff" stroke-opacity=".45" stroke-width="7" fill="none" stroke-linecap="round"/>
    ${heart(290, 152, 1.9, '#FFFFFF')}
    ${person({ x: 120, y: 232, s: 1.0, head: 'cap', acc: '#3949AB', dress: true, top: '#26A69A', skin: SKIN[0], armL: [[-44, -110], [-42, -84]], armR: [[56, -150], [62, -190]], extra: '<rect x="-49" y="-104" width="14" height="7" rx="2" fill="#FFE0B2"/>' })}
    ${person({ x: 430, y: 232, s: 0.92, head: 'nurse', dress: true, top: '#4FC3F7', skin: SKIN[3], armL: [[-46, -116], [-64, -106]], armR: [[42, -108], [40, -80]],
      extra: '<rect x="-84" y="-122" width="24" height="32" rx="6" fill="#E53935"/><rect x="-80" y="-112" width="16" height="10" rx="2" fill="#fff" opacity=".7"/><path d="M-72 -90 q0 20 14 26" stroke="#E53935" stroke-width="3" fill="none"/>' })}
    ${heart(60, 60, 0.9, c)}${heart(470, 70, 0.7, '#fff')}${plus(200, 36, 6, '#fff', 0.35)}${plus(380, 30, 7, c, 0.9)}`,
  family: (c) => `
    <defs>${glow('gA', c)}</defs>
    <circle cx="250" cy="115" r="150" fill="url(#gA)"/>
    ${phone(205, 28, 90, 170, `<rect y="0" width="90" height="34" rx="16" fill="${c}"/><rect x="10" y="16" width="44" height="6" rx="3" fill="#fff" opacity=".9"/>
      ${[['#E53935', 0, 0], ['#F5A524', 1, 0], ['#22A06B', 2, 0], ['#8B5CF6', 0, 1], ['#2B8AF7', 1, 1], ['#E8505B', 2, 1], ['#26A69A', 0, 2], ['#FFB300', 1, 2], ['#5C6BC0', 2, 2]].map(([f, i, j]) => `<rect x="${9 + i * 25}" y="${46 + j * 28}" width="22" height="22" rx="6" fill="${f}" opacity=".9"/>`).join('')}
      <rect x="9" y="134" width="72" height="22" rx="8" fill="#EEF3FB"/><rect x="16" y="142" width="40" height="6" rx="3" fill="#B0BEC5"/>`)}
    ${[[150, 46, '#E53935', 'amb'], [350, 46, '#22A06B', 'pill'], [140, 140, '#E8505B', 'drop'], [360, 140, '#8B5CF6', 'lab']].map(([x, y, f, k]) => `<circle cx="${x}" cy="${y}" r="22" fill="#fff"/><circle cx="${x}" cy="${y}" r="18" fill="${f}"/>` + (k === 'amb' ? plus(x, y, 8, '#fff') : k === 'pill' ? `<rect x="${x - 11}" y="${y - 5}" width="22" height="10" rx="5" fill="#fff"/><rect x="${x}" y="${y - 5}" width="11" height="10" rx="5" fill="#FFD54F"/>` : k === 'drop' ? drop(x, y + 2, 0.22, '#fff') : `<path d="M${x - 4} ${y - 10} v8 l-7 12 h22 l-7 -12 v-8z" fill="#fff"/>`)).join('')}
    ${person({ x: 78, y: 232, s: 0.98, head: 'cap', acc: '#ECEFF1', dress: true, top: '#1E88E5', skin: SKIN[1], armR: [[52, -128], [74, -140]] })}
    ${person({ x: 176, y: 232, s: 0.55, head: 'short', top: '#FFB300', bottom: '#5E35B1', skin: SKIN[2], armR: [[48, -150], [54, -186]] })}
    ${person({ x: 418, y: 232, s: 0.96, head: 'gele', acc: '#E91E63', hair: '#1B1B1B', dress: true, top: '#8E24AA', skin: SKIN[0], armL: [[-54, -128], [-76, -140]] })}`,
  doctors: (c) => `
    <defs>${glow('gA', c)}</defs>
    <circle cx="350" cy="110" r="150" fill="url(#gA)"/>
    ${phone(288, 22, 150, 196, `<rect width="150" height="40" rx="16" fill="${c}"/>${txt(14, 26, 'Today', 13, '#fff', 800)}
      ${[['New booking', '10:30 · Clinic visit', '#22A06B'], ['Home visit', '2:00 pm · Nearby', '#2B8AF7'], ['Paid', 'Card payment received', '#F5A524']].map(([a, b, f], i) => `<g transform="translate(10 ${52 + i * 46})"><rect width="130" height="38" rx="10" fill="#F3F6FB"/><circle cx="19" cy="19" r="11" fill="${f}"/><path d="M13 19 l4 4 l8 -9" stroke="#fff" stroke-width="2.6" fill="none" stroke-linecap="round"/>${txt(36, 17, a, 10, '#0E1A33', 800)}${txt(36, 29, b, 8, '#5F6B7A', 500)}</g>`).join('')}`)}
    <g transform="translate(432 34)"><circle r="20" fill="#22A06B"/><path d="M-8 0 l5 6 l11 -12" stroke="#fff" stroke-width="4" fill="none" stroke-linecap="round"/></g>
    ${person({ x: 96, y: 232, s: 1.0, head: 'short', coat: true, steth: true, top: '#3949AB', bottom: '#263238', skin: SKIN[0], armR: [[54, -150], [60, -188]] })}
    ${person({ x: 200, y: 232, s: 0.94, head: 'hijab', acc: '#1565C0', dress: true, top: '#4FC3F7', skin: SKIN[2], armR: [[52, -124], [80, -136]] })}
    ${plus(40, 40, 7, '#fff', 0.3)}${plus(250, 34, 6, c, 0.9)}`,
  pharmacy: (c) => `
    <defs>${glow('gA', c)}</defs>
    <circle cx="140" cy="110" r="150" fill="url(#gA)"/>
    <g transform="translate(16 28)"><rect width="230" height="150" rx="10" fill="#13233F"/>
      ${[0, 1, 2].map((r) => `<rect x="8" y="${44 + r * 48}" width="214" height="5" rx="2" fill="#2A3D63"/>` + Array.from({ length: 8 }, (_, i) => { const f = ['#22A06B', '#F5A524', '#2B8AF7', '#E8505B', '#ECEFF1', '#8B5CF6'][(i + r * 3) % 6]; const hgt = 22 + ((i * 7 + r * 5) % 14); return i % 3 === 1 ? `<rect x="${14 + i * 26}" y="${44 + r * 48 - hgt}" width="16" height="${hgt}" rx="7" fill="${f}"/>` : `<rect x="${12 + i * 26}" y="${44 + r * 48 - hgt}" width="22" height="${hgt}" rx="3" fill="${f}"/>`; }).join('')).join('')}</g>
    ${person({ x: 130, y: 250, s: 1.0, head: 'hijab', acc: '#00897B', coat: true, dress: true, top: '#00695C', skin: SKIN[0], armL: [[-44, -118], [-30, -96]], armR: [[50, -126], [76, -132]], extra: '<rect x="68" y="-150" width="24" height="34" rx="5" fill="#fff" stroke="#22A06B" stroke-width="3"/><path d="M80 -140 v14 M73 -133 h14" stroke="#22A06B" stroke-width="3"/>' })}
    <rect x="0" y="182" width="262" height="68" rx="8" fill="#22A06B"/><rect x="0" y="182" width="262" height="12" rx="6" fill="#1B8A5A"/>
    <g transform="translate(110 222)"><circle r="16" fill="#fff"/>${plus(0, 0, 8, '#22A06B')}</g>
    <g transform="translate(286 22)"><rect width="200" height="206" rx="16" fill="#EAF6EF"/>
      <path d="M0 70 H200 M0 150 H200 M60 0 V206 M140 0 V206" stroke="#FFFFFF" stroke-width="12"/><path d="M0 30 Q100 110 200 120" stroke="#FFFFFF" stroke-width="8" fill="none"/>
      <rect x="74" y="84" width="52" height="52" rx="8" fill="#CFE9DA"/>
      ${pin(100, 112, 1.25, c, plus(0, -34, 5, c))}${pin(36, 54, 0.7, '#2B8AF7')}${pin(170, 60, 0.7, '#E8505B')}${pin(44, 184, 0.7, '#F5A524')}${pin(168, 188, 0.7, '#8B5CF6')}
      <g transform="translate(14 14)"><rect width="104" height="26" rx="13" fill="#fff"/><circle cx="13" cy="13" r="7" fill="${c}"/>${txt(26, 17, 'Open now · 0.8 km', 9, '#0E1A33', 700)}</g></g>
    <g transform="translate(262 186)"><rect width="128" height="40" rx="12" fill="#fff"/><circle cx="20" cy="20" r="11" fill="#F5A524"/><path d="M14 20 l4 4 l8 -9" stroke="#fff" stroke-width="2.6" fill="none" stroke-linecap="round"/>${txt(38, 18, 'New order', 11, '#0E1A33', 800)}${txt(38, 31, 'Paracetamol ×2', 9, '#5F6B7A', 500)}</g>`,
};

const POSTERS = [
  { slug: 'emergency', side: 'PATIENT', steps: 'patient', color: '#F5A524', tag: 'For patients & families', title: 'One tap.<br>Help is <em>on the way.</em>', ha: 'Taɓa emergency sau ɗaya dan samun taimakon gaggawa akan hanya.', sub: 'The nearest ambulance and on-call doctors get your live location, and your family is told.' },
  { slug: 'blood', side: 'PATIENT', steps: 'patient', color: '#E8505B', tag: 'For donors & families', title: 'Give blood,<br><em>save a life.</em>', ha: 'Ba da jini, don ceton rai.', sub: 'Find blood banks near you, plan a visit, and answer urgent blood requests close by.' },
  { slug: 'family', side: 'PATIENT', steps: 'patient', color: '#2B8AF7', tag: 'For you & your family', title: 'Healthcare<br>in your <em>hand.</em>', ha: 'Lafiyarka a hannunka.', sub: 'Doctors, nurses, pharmacies, labs and blood near you, in one free app made for Nigeria.' },
  { slug: 'doctors', side: 'PROVIDER', steps: 'provider', color: '#8B5CF6', tag: 'For doctors & nurses', title: 'Get more patients<br><em>near you.</em>', ha: 'Taimakon marasa lafiya a kusa da kai.', sub: 'List your practice free. Patients nearby find you, book you and pay you directly.' },
  { slug: 'pharmacy', side: 'PROVIDER', steps: 'provider', color: '#22A06B', tag: 'For pharmacies, labs & hospitals', title: 'Put your pharmacy<br>or lab <em>on the map.</em>', ha: 'Sanya kantin maganinka / ɗakin gwajinka a taswira internet.', sub: 'Get orders and bookings from people near you, plus free stock and sales tools.' },
];

const CSS = `
*{margin:0;padding:0;box-sizing:border-box}
body{background:#fff;font-family:'Inter',Arial,sans-serif;-webkit-font-smoothing:antialiased}
.poster{width:${W}px;height:${H}px;position:relative;overflow:hidden;color:#fff;padding:24px 26px 22px;display:flex;flex-direction:column;
  background:radial-gradient(120% 60% at 85% 0%,color-mix(in srgb,var(--c) 26%,transparent) 0%,transparent 60%),linear-gradient(180deg,#0F1C38 0%,#0A1428 100%)}
.poster::before{content:'';position:absolute;inset:0;background-image:radial-gradient(rgba(255,255,255,.045) 1px,transparent 1px);background-size:14px 14px;pointer-events:none}
.top{display:flex;align-items:center;justify-content:space-between;position:relative}
.brand{display:flex;align-items:center;gap:9px;font-weight:900;font-size:24px;letter-spacing:-.6px}.brand svg{width:36px;height:36px;border-radius:10px;box-shadow:0 6px 18px rgba(43,138,247,.45)}
.brand b{color:#5AA7FF}
.pill{font-size:10.5px;font-weight:700;padding:6px 11px;border-radius:20px;border:1px solid rgba(255,255,255,.18);background:rgba(255,255,255,.06);display:flex;align-items:center;gap:6px}
.pill i{width:7px;height:7px;border-radius:50%;background:#22C55E;display:block}
.tag{margin-top:16px;align-self:flex-start;font-size:10.5px;font-weight:800;letter-spacing:1.1px;text-transform:uppercase;color:var(--c);background:color-mix(in srgb,var(--c) 16%,transparent);border:1px solid color-mix(in srgb,var(--c) 45%,transparent);padding:5px 10px;border-radius:6px;position:relative}
h1{margin-top:10px;font-size:40px;line-height:1.02;font-weight:900;letter-spacing:-1.4px;position:relative}
h1 em{font-style:normal;color:var(--c)}
.ha{margin-top:9px;font-size:15px;line-height:1.3;font-weight:700;color:#F5D58A;position:relative;padding-left:12px;border-left:3px solid var(--c)}
.sub{margin-top:9px;font-size:12.5px;line-height:1.42;color:#B9C5DB;position:relative}
.art{margin-top:12px;flex:1;min-height:0;border-radius:20px;background:linear-gradient(180deg,#172A50 0%,#12213F 100%);border:1px solid rgba(255,255,255,.08);overflow:hidden;position:relative}
.art svg{width:100%;height:100%;display:block}
.steps{margin-top:12px;display:grid;grid-template-columns:repeat(3,1fr);gap:8px;position:relative}
.st{background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.09);border-radius:12px;padding:9px 9px 10px}
.st .n{width:22px;height:22px;border-radius:50%;background:var(--c);color:#0A1428;font-weight:900;font-size:12px;display:flex;align-items:center;justify-content:center}
.st .e{margin-top:6px;font-size:11.5px;font-weight:800;line-height:1.2}
.st .h{margin-top:3px;font-size:10px;line-height:1.28;color:#C9D3E5;font-weight:500}
.qr{margin-top:12px;background:#fff;color:#0E1A33;border-radius:18px;padding:12px;display:flex;gap:14px;align-items:center;position:relative;box-shadow:0 10px 30px rgba(0,0,0,.35)}
.qr img{width:118px;height:118px;border-radius:8px;flex:none}
.qr .t{font-size:24px;font-weight:900;letter-spacing:-.7px;line-height:1.05}
.qr .h{margin-top:4px;font-size:11.5px;font-weight:700;color:#5A4A12}
.qr .u{margin-top:7px;font-size:16px;font-weight:900;color:var(--d)}
.qr .x{margin-top:7px;display:inline-flex;gap:6px;align-items:center;font-size:10px;color:#5F6B7A;font-weight:600}
.qr .go{position:absolute;right:12px;top:12px;background:var(--c);color:#0A1428;font-weight:900;font-size:11px;padding:6px 10px;border-radius:20px}
.sheet{width:297mm;height:210mm;display:flex;page-break-after:always;position:relative}
.sheet .cut{position:absolute;left:50%;top:0;bottom:0;border-left:1px dashed rgba(0,0,0,.35)}
.sheet .poster{width:148.5mm;height:210mm}
`;
const darker = (hex) => '#' + hex.slice(1).match(/../g).map((h) => Math.round(parseInt(h, 16) * 0.72).toString(16).padStart(2, '0')).join('');

function poster(p, qr) {
  return `<div class="poster" style="--c:${p.color};--d:${darker(p.color)}">
    <div class="top"><div class="brand">${LOGO}<span>N-<b>Health</b></span></div><div class="pill"><i></i>Free · Verified providers</div></div>
    <div class="tag">${p.tag}</div>
    <h1>${p.title}</h1>
    <div class="ha">${p.ha}</div>
    <div class="sub">${p.sub}</div>
    <div class="art"><svg viewBox="0 0 500 250" preserveAspectRatio="xMidYMax meet">${SCENES[p.slug](p.color)}</svg></div>
    <div class="steps">${STEPS[p.steps].map(([e, h], i) => `<div class="st"><div class="n">${i + 1}</div><div class="e">${e}</div><div class="h">${h}</div></div>`).join('')}</div>
    <div class="qr"><img src="${qr}"><div><div class="t">Scan to join free</div><div class="h">Yi sikan ɗin QR don yin rajista kyauta</div><div class="u">www.nhealth.com.ng</div><div class="x">Point your phone camera at the code</div></div><div class="go">Join free →</div></div>
  </div>`;
}
const doc = (body) => `<!doctype html><html><head><meta charset="utf-8"><style>${CSS}</style></head><body>${body}</body></html>`;

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const qrs = {};
  for (const p of POSTERS) qrs[p.slug] = await QR.toDataURL(join(p.side, p.slug), { margin: 1, width: 700, errorCorrectionLevel: 'M', color: { dark: '#0E1A33', light: '#FFFFFF' } });
  const br = await chromium.launch();
  // single posters (PNG, ~380 dpi)
  for (const [i, p] of POSTERS.entries()) {
    const pg = await br.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 4 });
    await pg.setContent(doc(poster(p, qrs[p.slug]))); await pg.waitForTimeout(250);
    await pg.screenshot({ path: `${OUT}nhealth-poster-${i + 1}-${p.slug}.png` });
    await pg.close();
  }
  // print: each A4 landscape page holds two copies of one poster, with a cut line
  const pg = await br.newPage();
  await pg.setContent(doc(POSTERS.map((p) => `<div class="sheet">${poster(p, qrs[p.slug])}${poster(p, qrs[p.slug])}<div class="cut"></div></div>`).join('')));
  await pg.waitForTimeout(300);
  await pg.pdf({ path: OUT + 'nhealth-posters-A4-2up.pdf', width: '297mm', height: '210mm', printBackground: true, margin: { top: 0, right: 0, bottom: 0, left: 0 } });
  // review sheet with all five side by side
  const rv = await br.newPage({ viewport: { width: W * 5 + 120, height: H + 40 }, deviceScaleFactor: 1 });
  await rv.setContent(doc(`<div style="display:flex;gap:20px;padding:20px;background:#E9EDF3">${POSTERS.map((p) => poster(p, qrs[p.slug])).join('')}</div>`));
  await rv.waitForTimeout(250); await rv.screenshot({ path: OUT + 'nhealth-posters-overview.png' });
  await br.close();
  console.log('Wrote', fs.readdirSync(OUT).join(', '));
})();
