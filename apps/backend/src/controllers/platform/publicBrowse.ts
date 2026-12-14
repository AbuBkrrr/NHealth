// Public browsing: anyone can find services, medicines, donation campaigns and health tips without an account.
// Using a service (book, order, request, donate, chat) needs sign-in. Only verified providers are listed, and
// nothing here shows a price, a stock quantity, a phone number, an email or a patient's details.
// The same data is also served as plain HTML pages with real web addresses (/find, /medicines, /donate,
// /health-tips) and a sitemap, so search engines can index N-Health and link people straight to it.
import { Request, Response } from 'express';
import { prisma } from '../../config/prisma';
import { env } from '../../config/env';
import { ApiError } from '../../utils/ApiError';
import { drName, professionOf, PROFESSIONS } from '../../services/professions';
import { str } from './util';

/** URL word -> role, and how each is named. */
export const KINDS: Record<string, { role: string; label: string; one: string; icon: string }> = {
  doctors: { role: 'DOCTOR', label: 'Doctors', one: 'Doctor', icon: '👨‍⚕️' },
  nurses: { role: 'NURSE', label: 'Nurses', one: 'Nurse', icon: '👩‍⚕️' },
  pharmacies: { role: 'PHARMACY', label: 'Pharmacies', one: 'Pharmacy', icon: '💊' },
  labs: { role: 'LAB', label: 'Labs and diagnostic centres', one: 'Diagnostic centre', icon: '🔬' },
  hospitals: { role: 'INSTITUTION', label: 'Hospitals and clinics', one: 'Hospital / clinic', icon: '🏥' },
  ambulances: { role: 'AMBULANCE', label: 'Ambulance services', one: 'Ambulance service', icon: '🚑' },
};
const KIND_OF_ROLE = Object.fromEntries(Object.entries(KINDS).map(([k, v]) => [v.role, k]));
const ACTION: Record<string, string> = { DOCTOR: 'Book an appointment', NURSE: 'Request home care', PHARMACY: 'Order medicines', LAB: 'Book a test', INSTITUTION: 'Book a visit', AMBULANCE: 'Save for emergencies' };
const CAMPAIGN_TYPES: Record<string, string> = { FUND: 'Fundraiser', PATIENT_CASE: 'Treatment request', BLOOD: 'Blood donation', ORGAN: 'Organ donation' };

export const slug = (s?: string | null) => String(s || '').toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/[\s_]+/g, '-').replace(/-+/g, '-').slice(0, 80);
const unslug = (s: string) => s.replace(/-/g, ' ').trim();
const INCLUDE = { doctorProfile: true, nurseProfile: true, pharmacyProfile: true, labProfile: true, ambulanceProfile: true, institutionProfile: true } as const;

/** Public card for one provider: business details only (no fees, phone, email or exact address). */
function card(u: any) {
  const d = u.doctorProfile, n = u.nurseProfile, p = u.pharmacyProfile, l = u.labProfile, a = u.ambulanceProfile, i = u.institutionProfile;
  const base = { id: u.id, role: u.role, kind: KIND_OF_ROLE[u.role], avatarUrl: u.avatarUrl || null, verified: u.verificationStatus === 'VERIFIED', action: ACTION[u.role] };
  if (d) return { ...base, name: drName(u.name, d.profession), title: d.specialty || PROFESSIONS[professionOf(d.profession)].label, place: d.hospital || null, city: d.city, state: d.state, rating: d.rating || null, reviews: d.reviewCount || 0, extras: [d.homeVisit ? 'Home visits' : null].filter(Boolean) };
  if (n) return { ...base, name: 'Nurse ' + u.name, title: n.specialty || 'Nursing care', city: n.city, state: n.state, rating: n.rating || null, reviews: n.reviewCount || 0, extras: ['Home care'] };
  if (p) return { ...base, profileId: p.id, name: p.pharmacyName || u.name, title: 'Pharmacy', city: p.city, state: p.state, rating: p.rating || null, reviews: p.reviewCount || 0, hours: p.operatingHours || null, extras: [p.homeDelivery ? 'Home delivery' : 'Pick-up'] };
  if (l) return { ...base, name: l.labName || u.name, title: 'Diagnostic centre', city: l.city, state: l.state, rating: l.rating || null, reviews: l.reviewCount || 0, hours: l.operatingHours || null, extras: [l.homeCollection ? 'Home sample collection' : null].filter(Boolean) };
  if (i) return { ...base, name: i.name || u.name, title: i.type ? i.type.charAt(0) + i.type.slice(1).toLowerCase() : 'Hospital', city: i.city, state: i.state, rating: i.rating || null, reviews: i.reviewCount || 0, extras: [i.emergencyCare ? '24-hour emergency care' : null].filter(Boolean) };
  if (a) return { ...base, name: a.operatorName || u.name, title: (a.vehicleType || 'Ambulance') + ' service', city: null, state: null, rating: a.rating || null, reviews: 0, extras: ['24/7 emergency response'] };
  return { ...base, name: u.name, title: KINDS[KIND_OF_ROLE[u.role]]?.one || 'Provider', city: null, state: null, rating: null, reviews: 0, extras: [] };
}

async function findProviders(kind?: string, q?: string, state?: string, take = 60) {
  const roles = kind && KINDS[kind] ? [KINDS[kind].role] : Object.values(KINDS).map((k) => k.role);
  const where: any = { isActive: true, deletedAt: null, verificationStatus: 'VERIFIED', role: { in: roles } };
  const and: any[] = [];
  if (q) and.push({ OR: [
    { name: { contains: q, mode: 'insensitive' } },
    { doctorProfile: { specialty: { contains: q, mode: 'insensitive' } } },
    { doctorProfile: { hospital: { contains: q, mode: 'insensitive' } } },
    ...Object.entries(PROFESSIONS).filter(([, p]) => p.label.toLowerCase().includes(q.toLowerCase())).map(([k]) => ({ doctorProfile: { profession: k } })),
    { nurseProfile: { specialty: { contains: q, mode: 'insensitive' } } },
    { pharmacyProfile: { pharmacyName: { contains: q, mode: 'insensitive' } } },
    { labProfile: { labName: { contains: q, mode: 'insensitive' } } },
    { labProfile: { catalog: { some: { isActive: true, name: { contains: q, mode: 'insensitive' } } } } },
    { institutionProfile: { name: { contains: q, mode: 'insensitive' } } },
  ] });
  if (state) {
    const s = { contains: state, mode: 'insensitive' };
    and.push({ OR: [{ doctorProfile: { state: s } }, { nurseProfile: { state: s } }, { pharmacyProfile: { state: s } }, { labProfile: { state: s } }, { institutionProfile: { state: s } }, { doctorProfile: { city: s } }, { nurseProfile: { city: s } }, { pharmacyProfile: { city: s } }, { labProfile: { city: s } }, { institutionProfile: { city: s } }] });
  }
  if (and.length) where.AND = and;
  const users = await prisma.user.findMany({ where, take: 200, include: INCLUDE });
  return users.map(card).sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0) || (b.reviews ?? 0) - (a.reviews ?? 0)).slice(0, take);
}

/** Medicines in stock at verified pharmacies, grouped by medicine. Never shows prices or quantities. */
async function findMedicines(q: string, state?: string) {
  const words = q.split(/\s+/).filter((w) => w.length > 1).slice(0, 4);
  if (!words.length) return [];
  const pharmacy: any = { user: { isActive: true, deletedAt: null, verificationStatus: 'VERIFIED' } };
  if (state) pharmacy.OR = [{ state: { contains: state, mode: 'insensitive' } }, { city: { contains: state, mode: 'insensitive' } }];
  const items = await prisma.inventory.findMany({
    where: { stock: { gt: 0 }, OR: [{ expiryDate: null }, { expiryDate: { gt: new Date() } }], pharmacy,
      AND: words.map((w) => ({ OR: [{ name: { contains: w, mode: 'insensitive' } }, { brand: { contains: w, mode: 'insensitive' } }] })) },
    take: 300,
    select: { name: true, brand: true, unit: true, category: true, requiresPrescription: true,
      pharmacy: { select: { id: true, userId: true, pharmacyName: true, city: true, state: true, homeDelivery: true, rating: true } } },
  });
  const groups = new Map<string, any>();
  for (const i of items) {
    const key = (i.name + '|' + (i.brand || '')).toLowerCase();
    const g = groups.get(key) || { name: i.name, brand: i.brand || null, unit: i.unit || null, category: i.category || null, requiresPrescription: !!i.requiresPrescription, pharmacies: [] as any[] };
    if (!g.pharmacies.some((p: any) => p.id === i.pharmacy.id)) g.pharmacies.push({ id: i.pharmacy.id, userId: i.pharmacy.userId, name: i.pharmacy.pharmacyName, city: i.pharmacy.city, state: i.pharmacy.state, homeDelivery: i.pharmacy.homeDelivery, rating: i.pharmacy.rating || null });
    groups.set(key, g);
  }
  return [...groups.values()].sort((a, b) => b.pharmacies.length - a.pharmacies.length).slice(0, 40);
}

/** Public view of a donation campaign: no beneficiary name, contacts or exact location. Progress is a percentage. */
function campaignCard(c: any, full = false) {
  const goal = Number(c.goalAmount) || 0, raised = Number(c.raisedAmount) || 0;
  const desc = String(c.description || '');
  return {
    id: c.id, type: c.type, typeLabel: CAMPAIGN_TYPES[c.type] || 'Campaign', title: c.title, urgency: c.urgency,
    summary: desc.length > 180 ? desc.slice(0, 177) + '…' : desc, ...(full ? { description: desc } : {}),
    imageUrl: c.imageUrl || null, location: c.location ? String(c.location).split(',').slice(-2).join(',').trim() : null,
    institution: c.institution?.name || null, organizerVerified: c.organizer?.verificationStatus === 'VERIFIED',
    progress: goal > 0 ? Math.min(100, Math.round((raised / goal) * 100)) : null, donors: c.donorCount || 0,
    bloodType: c.bloodType || null, organ: c.organ || null, unitsNeeded: c.unitsNeeded ?? null, unitsPledged: c.unitsPledged || 0,
    deadline: c.deadline || null, createdAt: c.createdAt,
  };
}
const LIVE = { in: ['ACTIVE', 'BIDDING', 'VOTING'] };
async function findCampaigns(type?: string) {
  const where: any = { status: LIVE, type: type && CAMPAIGN_TYPES[type] ? type : { not: 'GENERAL' } };
  const rows = await prisma.donationCampaign.findMany({ where, orderBy: [{ urgency: 'desc' }, { createdAt: 'desc' }], take: 60,
    include: { institution: { select: { name: true } }, organizer: { select: { verificationStatus: true } } } });
  return rows.map((c) => campaignCard(c));
}
async function oneCampaign(id: string) {
  const c = await prisma.donationCampaign.findFirst({ where: { id, status: LIVE, type: { not: 'GENERAL' } }, include: { institution: { select: { name: true } }, organizer: { select: { verificationStatus: true } } } });
  return c ? campaignCard(c, true) : null;
}

// ======================= JSON for the app (no sign-in) =======================
/** GET /api/public/browse/providers?kind=doctors&q=&state= */
export async function browseProviders(req: Request, res: Response) {
  res.json(await findProviders(str(req.query.kind, 20), str(req.query.q, 80), str(req.query.state, 40)));
}
/** GET /api/public/browse/providers/:id */
export async function browseProvider(req: Request, res: Response) {
  const u = await prisma.user.findFirst({ where: { id: req.params.id, isActive: true, deletedAt: null, verificationStatus: 'VERIFIED', role: { in: Object.values(KINDS).map((k) => k.role) as any } },
    include: { ...INCLUDE, labProfile: { include: { catalog: { where: { isActive: true }, orderBy: { name: 'asc' }, take: 30, select: { name: true } } } }, institutionProfile: { include: { departments: { take: 20, select: { name: true } } } } } });
  if (!u) throw ApiError.notFound('This provider is not listed on N-Health');
  const c: any = card(u);
  // Names only: tests a lab offers and a hospital's departments (no prices).
  c.services = [...((u as any).labProfile?.catalog || []).map((x: any) => x.name), ...((u as any).institutionProfile?.departments || []).map((x: any) => x.name)];
  res.json(c);
}
/** GET /api/public/browse/medicines?q=paracetamol&state= */
export async function browseMedicines(req: Request, res: Response) {
  const q = str(req.query.q, 80);
  if (!q || q.length < 2) throw ApiError.badRequest('Type a medicine name');
  res.json(await findMedicines(q, str(req.query.state, 40)));
}
/** GET /api/public/browse/campaigns?type=BLOOD */
export async function browseCampaigns(req: Request, res: Response) {
  res.json(await findCampaigns(str(req.query.type, 20)?.toUpperCase()));
}
/** GET /api/public/browse/campaigns/:id */
export async function browseCampaign(req: Request, res: Response) {
  const c = await oneCampaign(req.params.id);
  if (!c) throw ApiError.notFound('This campaign is not open');
  res.json(c);
}

// ======================= Pages for search engines (HTML) =======================
const site = () => env.appUrl.replace(/\/+$/, '');
const esc = (s: any) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
/** Link into the app that first asks the person to sign in, then continues at `next`. */
const signIn = (next: string) => `/?next=${encodeURIComponent(next)}#/auth?mode=register`;
const STYLE = `*{box-sizing:border-box}body{margin:0;font:15px/1.5 system-ui,-apple-system,Segoe UI,Roboto,Arial,sans-serif;background:#F5F7FB;color:#1F2937}
a{color:#1A73E8}header{background:#1A73E8;color:#fff;padding:12px 16px;display:flex;gap:10px;align-items:center}header a{color:#fff;text-decoration:none}header b{font-size:18px}header .sp{flex:1}
main{max-width:860px;margin:0 auto;padding:16px}h1{font-size:22px;margin:8px 0 4px}h2{font-size:17px;margin:20px 0 8px}.muted{color:#6B7280;font-size:13px}
.card{background:#fff;border-radius:12px;padding:14px 16px;margin:10px 0;box-shadow:0 1px 3px rgba(0,0,0,.08)}.card h3{margin:0 0 2px;font-size:16px}
.btn{display:inline-block;background:#1A73E8;color:#fff;border-radius:8px;padding:8px 14px;text-decoration:none;font-weight:600;font-size:14px;margin-top:8px}.btn.o{background:#fff;color:#1A73E8;border:1px solid #1A73E8}
.chips a{display:inline-block;background:#fff;border:1px solid #DADCE0;border-radius:16px;padding:4px 10px;margin:3px;text-decoration:none;font-size:13px}
.badge{display:inline-block;background:#E8F0FE;color:#1A73E8;border-radius:10px;padding:1px 8px;font-size:12px;margin-right:4px}.bar{height:8px;background:#E5E7EB;border-radius:4px;overflow:hidden;margin-top:6px}.bar i{display:block;height:100%;background:#0F9D58}
form{display:flex;gap:8px;margin:10px 0}input{flex:1;padding:10px;border:1px solid #DADCE0;border-radius:8px;font-size:15px}button{padding:10px 14px;border:0;border-radius:8px;background:#1A73E8;color:#fff;font-weight:600}
footer{max-width:860px;margin:24px auto;padding:0 16px 24px;color:#6B7280;font-size:13px}`;

function page(res: Response, o: { title: string; description: string; path: string; body: string; ld?: any; status?: number; noindex?: boolean }) {
  const url = site() + o.path;
  res.status(o.status || 200)
    .set('Content-Type', 'text/html; charset=utf-8')
    .set('Cache-Control', 'public, max-age=600')
    .set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' https: data:; form-action 'self'; base-uri 'none'; frame-ancestors 'none'")
    .send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(o.title)} | N-Health</title><meta name="description" content="${esc(o.description)}"><link rel="canonical" href="${esc(url)}">
${o.noindex ? '<meta name="robots" content="noindex">' : ''}<meta property="og:title" content="${esc(o.title)}"><meta property="og:description" content="${esc(o.description)}"><meta property="og:url" content="${esc(url)}"><meta property="og:type" content="website"><meta property="og:site_name" content="N-Health">
<link rel="icon" href="/icons/icon-192.png"><style>${STYLE}</style>${o.ld ? `<script type="application/ld+json">${JSON.stringify(o.ld).replace(/</g, '\\u003c')}</script>` : ''}</head>
<body><header><a href="/find"><b>✚ N-Health</b></a><span class="sp"></span><a href="/find">Find care</a>&nbsp;·&nbsp;<a href="/medicines">Medicines</a>&nbsp;·&nbsp;<a href="/donate">Donate</a>&nbsp;·&nbsp;<a href="/#/auth">Sign in</a></header>
<main>${o.body}</main><footer>N-Health connects patients with verified doctors, nurses, pharmacies, labs, hospitals and ambulances. Browsing is free; sign in to book, order, request care or donate. <a href="/health-tips">Health tips</a> · <a href="/#/legal/privacy">Privacy</a> · <a href="/#/legal/terms">Terms</a></footer></body></html>`);
}
const kindChips = (state?: string) => `<div class="chips">${Object.entries(KINDS).map(([k, v]) => `<a href="/find/${k}${state ? '/' + slug(state) : ''}">${v.icon} ${esc(v.label)}</a>`).join('')}</div>`;
const providerCard = (p: any) => `<div class="card"><h3>${esc(p.name)}</h3><div class="muted">${esc(p.title)}${p.place ? ' · ' + esc(p.place) : ''}</div>
  <div>${p.verified ? '<span class="badge">✔ Verified</span>' : ''}${p.rating ? `<span class="badge">⭐ ${Number(p.rating).toFixed(1)}${p.reviews ? ` (${p.reviews})` : ''}</span>` : ''}${(p.extras || []).map((x: string) => `<span class="badge">${esc(x)}</span>`).join('')}</div>
  ${p.city || p.state ? `<div class="muted">📍 ${esc([p.city, p.state].filter(Boolean).join(', '))}</div>` : ''}
  <a class="btn" href="${signIn('/provider/' + p.id)}">${esc(p.action)}</a> <a class="btn o" href="/find/provider/${p.id}">Details</a></div>`;

/** GET /find, /find/:kind, /find/:kind/:state */
export async function findPage(req: Request, res: Response) {
  const kind = req.params.kind && KINDS[req.params.kind] ? req.params.kind : undefined;
  if (req.params.kind && !kind) return notFound(res);
  const st = req.params.state ? unslug(req.params.state) : undefined;
  const q = str(req.query.q, 80);
  const list = await findProviders(kind, q, st);
  const what = kind ? KINDS[kind].label : 'Doctors, pharmacies, labs and hospitals';
  const where = st ? ' in ' + st.replace(/\b\w/g, (c) => c.toUpperCase()) : ' in Nigeria';
  const title = (q ? `"${q}" - ` : '') + what + where;
  const states = [...new Set(list.map((p) => p.state).filter(Boolean))].slice(0, 30) as string[];
  page(res, {
    title, path: req.path + (q ? '?q=' + encodeURIComponent(q) : ''), noindex: !!q,
    description: `Find verified ${what.toLowerCase()}${where} on N-Health. Compare ratings and services, then book, order or request care in the app.`,
    body: `<h1>${esc(title)}</h1><p class="muted">Verified providers on N-Health. Browsing is free; sign in to book or order.</p>
      <form action="${esc(req.path)}" method="get"><input name="q" value="${esc(q || '')}" placeholder="Search by name, specialty or test" aria-label="Search"><button>Search</button></form>
      ${kindChips(st)}${list.length ? list.map(providerCard).join('') : `<div class="card">No verified providers found${where} yet. <a href="/find">See all</a></div>`}
      ${!st && states.length ? `<h2>By state</h2><div class="chips">${states.map((s) => `<a href="/find/${kind || 'doctors'}/${slug(s)}">${esc(s)}</a>`).join('')}</div>` : ''}`,
    ld: { '@context': 'https://schema.org', '@type': 'ItemList', name: title, itemListElement: list.slice(0, 30).map((p, i) => ({ '@type': 'ListItem', position: i + 1, url: site() + '/find/provider/' + p.id, name: p.name })) },
  });
}
/** GET /find/provider/:id */
export async function providerPage(req: Request, res: Response) {
  const u = await prisma.user.findFirst({ where: { id: req.params.id, isActive: true, deletedAt: null, verificationStatus: 'VERIFIED', role: { in: Object.values(KINDS).map((k) => k.role) as any } },
    include: { ...INCLUDE, labProfile: { include: { catalog: { where: { isActive: true }, orderBy: { name: 'asc' }, take: 30, select: { name: true } } } }, institutionProfile: { include: { departments: { take: 20, select: { name: true } } } } } });
  if (!u) return notFound(res);
  const p: any = card(u);
  const services = [...((u as any).labProfile?.catalog || []).map((x: any) => x.name), ...((u as any).institutionProfile?.departments || []).map((x: any) => x.name)];
  const place = [p.city, p.state].filter(Boolean).join(', ');
  const type = { DOCTOR: 'Physician', NURSE: 'MedicalBusiness', PHARMACY: 'Pharmacy', LAB: 'DiagnosticLab', INSTITUTION: 'Hospital', AMBULANCE: 'EmergencyService' }[u.role as string] || 'MedicalBusiness';
  page(res, {
    title: `${p.name} - ${p.title}${place ? ', ' + place : ''}`, path: req.path,
    description: `${p.name}, ${p.title}${place ? ' in ' + place : ''}. Verified on N-Health. ${p.action} in the N-Health app.`,
    body: `<p class="muted"><a href="/find/${p.kind}">${esc(KINDS[p.kind]?.label || 'Providers')}</a></p>${providerCard(p).replace(/<a class="btn o"[^>]*>Details<\/a>/, '')}
      ${services.length ? `<h2>${u.role === 'LAB' ? 'Tests offered' : 'Departments'}</h2><div class="chips">${services.map((s) => `<a>${esc(s)}</a>`).join('')}</div>` : ''}
      ${p.hours ? `<p class="muted">🕘 ${esc(p.hours)}</p>` : ''}`,
    ld: { '@context': 'https://schema.org', '@type': type, name: p.name, url: site() + req.path, ...(place ? { address: { '@type': 'PostalAddress', addressLocality: p.city || undefined, addressRegion: p.state || undefined, addressCountry: 'NG' } } : {}),
      ...(p.rating && p.reviews ? { aggregateRating: { '@type': 'AggregateRating', ratingValue: p.rating, reviewCount: p.reviews } } : {}) },
  });
}
/** GET /medicines, /medicines/:name */
export async function medicinesPage(req: Request, res: Response) {
  const q = req.params.name ? unslug(req.params.name) : str(req.query.q, 80);
  const st = str(req.query.state, 40);
  const list = q && q.length >= 2 ? await findMedicines(q, st) : [];
  const title = q ? `Where to buy ${q.replace(/\b\w/g, (c) => c.toUpperCase())}` : 'Find medicines at pharmacies near you';
  page(res, {
    title, path: req.params.name ? req.path : '/medicines', noindex: !req.params.name && !!q,
    description: q ? `Pharmacies on N-Health with ${q} in stock. Order in the N-Health app for pick-up or home delivery.` : 'Search medicines in stock at verified pharmacies on N-Health, then order for pick-up or home delivery.',
    body: `<h1>${esc(title)}</h1><p class="muted">Shows which verified pharmacies have it in stock. Sign in to see prices and order.</p>
      <form action="/medicines" method="get"><input name="q" value="${esc(q || '')}" placeholder="e.g. Paracetamol, Amoxicillin" aria-label="Medicine name"><button>Search</button></form>
      ${q && !list.length ? `<div class="card">No verified pharmacy has "${esc(q)}" in stock on N-Health right now.</div>` : ''}
      ${list.map((m) => `<div class="card"><h3>${esc(m.name)}${m.brand ? ` <span class="muted">(${esc(m.brand)})</span>` : ''}</h3>
        <div>${m.unit ? `<span class="badge">${esc(m.unit)}</span>` : ''}${m.requiresPrescription ? '<span class="badge">Prescription needed</span>' : ''}<span class="badge">In stock at ${m.pharmacies.length} ${m.pharmacies.length === 1 ? 'pharmacy' : 'pharmacies'}</span></div>
        ${m.pharmacies.slice(0, 8).map((p: any) => `<div style="margin-top:8px"><b>${esc(p.name)}</b> <span class="muted">${esc([p.city, p.state].filter(Boolean).join(', '))}${p.homeDelivery ? ' · 🛵 Delivery' : ''}</span><br><a class="btn" href="${signIn('/patient/pharmacy/' + p.id)}">Order</a></div>`).join('')}</div>`).join('')}`,
  });
}
/** GET /donate, /donate/:id */
export async function donatePage(req: Request, res: Response) {
  if (req.params.id) {
    const c = await oneCampaign(req.params.id);
    if (!c) return notFound(res);
    return page(res, {
      title: c.title, path: req.path, description: c.summary || `${c.typeLabel} on N-Health`,
      body: `<p class="muted"><a href="/donate">Donation campaigns</a></p><div class="card">${c.imageUrl ? `<img src="${esc(c.imageUrl)}" alt="" style="width:100%;border-radius:8px;max-height:320px;object-fit:cover">` : ''}
        <h1>${esc(c.title)}</h1><div><span class="badge">${esc(c.typeLabel)}</span>${c.urgency !== 'NORMAL' ? `<span class="badge">${esc(c.urgency)}</span>` : ''}${c.bloodType ? `<span class="badge">🩸 ${esc(c.bloodType)}</span>` : ''}${c.organizerVerified ? '<span class="badge">✔ Verified organiser</span>' : ''}</div>
        ${c.institution ? `<div class="muted">🏥 ${esc(c.institution)}</div>` : ''}${c.location ? `<div class="muted">📍 ${esc(c.location)}</div>` : ''}
        ${c.progress != null ? `<div class="bar"><i style="width:${c.progress}%"></i></div><div class="muted">${c.progress}% of goal · ${c.donors} donors</div>` : ''}
        ${c.unitsNeeded ? `<div class="muted">${c.unitsPledged} of ${c.unitsNeeded} units pledged</div>` : ''}
        ${esc(c.description).split('\n').map((x) => `<p>${x}</p>`).join('')}
        <a class="btn" href="${signIn('/donations/campaign/' + c.id)}">${c.type === 'BLOOD' || c.type === 'ORGAN' ? 'Pledge to donate' : 'Donate'}</a></div>`,
    });
  }
  const list = await findCampaigns();
  page(res, {
    title: 'Donate to patients and blood drives', path: '/donate',
    description: 'Verified fundraisers, treatment requests and blood donation drives on N-Health. Sign in to donate or pledge.',
    body: `<h1>Donation campaigns</h1><p class="muted">Reviewed by N-Health before they go live. Sign in to donate or pledge.</p>
      ${list.length ? list.map((c) => `<div class="card"><h3><a href="/donate/${c.id}">${esc(c.title)}</a></h3><div><span class="badge">${esc(c.typeLabel)}</span>${c.urgency !== 'NORMAL' ? `<span class="badge">${esc(c.urgency)}</span>` : ''}${c.bloodType ? `<span class="badge">🩸 ${esc(c.bloodType)}</span>` : ''}</div>
        <p>${esc(c.summary)}</p>${c.progress != null ? `<div class="bar"><i style="width:${c.progress}%"></i></div><div class="muted">${c.progress}% of goal · ${c.donors} donors</div>` : ''}<a class="btn o" href="/donate/${c.id}">Read more</a></div>`).join('') : '<div class="card">No open campaigns right now.</div>'}`,
  });
}
/** GET /health-tips, /health-tips/:slug */
export async function tipsPage(req: Request, res: Response) {
  if (req.params.slug) {
    const a = await prisma.healthArticle.findUnique({ where: { slug: req.params.slug } });
    if (!a) return notFound(res);
    return page(res, {
      title: a.title, path: req.path, description: a.summary || a.title,
      body: `<p class="muted"><a href="/health-tips">Health tips</a> · ${esc(a.category)}</p><div class="card"><h1>${esc(a.title)}</h1>${esc(a.body).split('\n').map((x) => `<p>${x}</p>`).join('')}
        <p class="muted">General information only - not a substitute for professional medical advice.</p><a class="btn" href="${signIn('/patient/find')}">Talk to a doctor</a></div>`,
      ld: { '@context': 'https://schema.org', '@type': 'Article', headline: a.title, datePublished: a.publishedAt, publisher: { '@type': 'Organization', name: 'N-Health' } },
    });
  }
  const list = await prisma.healthArticle.findMany({ orderBy: { publishedAt: 'desc' }, take: 100, select: { slug: true, title: true, summary: true, category: true } });
  page(res, {
    title: 'Health tips', path: '/health-tips', description: 'Free health tips and guides from N-Health.',
    body: `<h1>Health tips</h1>${list.map((a) => `<div class="card"><h3><a href="/health-tips/${esc(a.slug)}">${esc(a.title)}</a></h3><div class="muted">${esc(a.category)}</div><p>${esc(a.summary)}</p></div>`).join('') || '<div class="card">No articles yet.</div>'}`,
  });
}
function notFound(res: Response) {
  page(res, { status: 404, noindex: true, title: 'Not found', path: '/find', description: 'This page is not on N-Health.', body: `<h1>Not found</h1><p>This page is no longer on N-Health.</p><a class="btn" href="/find">Find care</a>` });
}
/** GET /robots.txt */
export function robots(_req: Request, res: Response) {
  res.type('text/plain').set('Cache-Control', 'public, max-age=3600').send(`User-agent: *\nAllow: /find\nAllow: /medicines\nAllow: /donate\nAllow: /health-tips\nDisallow: /api/\nDisallow: /uploads/\nSitemap: ${site()}/sitemap.xml\n`);
}
/** GET /sitemap.xml - every public page: provider listings by type and state, providers, medicines in stock, campaigns and tips. */
export async function sitemap(_req: Request, res: Response) {
  const [providers, meds, campaigns, tips] = await Promise.all([
    findProviders(undefined, undefined, undefined, 5000),
    prisma.inventory.findMany({ where: { stock: { gt: 0 }, pharmacy: { user: { isActive: true, deletedAt: null, verificationStatus: 'VERIFIED' } } }, distinct: ['name'], select: { name: true }, take: 3000 }),
    prisma.donationCampaign.findMany({ where: { status: LIVE, type: { not: 'GENERAL' } }, select: { id: true, updatedAt: true }, take: 1000 }),
    prisma.healthArticle.findMany({ select: { slug: true, publishedAt: true }, take: 1000 }),
  ]);
  const urls = new Set<string>(['/find', '/medicines', '/donate', '/health-tips', ...Object.keys(KINDS).map((k) => '/find/' + k)]);
  for (const p of providers) { urls.add('/find/provider/' + p.id); if (p.state && p.kind) urls.add(`/find/${p.kind}/${slug(p.state)}`); }
  for (const m of meds) { const s = slug(m.name); if (s.length >= 2) urls.add('/medicines/' + s); }
  for (const c of campaigns) urls.add('/donate/' + c.id);
  for (const t of tips) urls.add('/health-tips/' + encodeURIComponent(t.slug));
  res.type('application/xml').set('Cache-Control', 'public, max-age=3600')
    .send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${[...urls].slice(0, 50000).map((u) => `<url><loc>${esc(site() + u)}</loc></url>`).join('\n')}\n</urlset>\n`);
}
