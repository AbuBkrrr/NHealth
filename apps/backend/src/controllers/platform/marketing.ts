import { Request, Response } from 'express';
import { parseContactsFile, Contact } from '../../services/contactImport';
import QRCode from 'qrcode';
import { prisma } from '../../config/prisma';
import { env } from '../../config/env';
import { ApiError } from '../../utils/ApiError';
import { sendEmail, sendMarketingEmail, brevoReady, brevoQuota } from '../../services/email';
import { sendWhatsAppNews, sendWahaText, wahaStatus, wahaWorking, whatsappReady } from '../../services/whatsapp';
import { sendSms, smsReady } from '../../services/sms';
import { http } from '../../services/http';
import { notify } from '../../services/notify';
import { str, uid } from './util';
import {
  parseUa, locate, hashIp, getMarketingSettings, saveMarketingSettings, linkUrl, unsubToken, readUnsubToken,
} from '../../services/marketing';

const CHANNELS = ['qr', 'whatsapp', 'instagram', 'facebook', 'tiktok', 'x', 'linkedin', 'youtube', 'email', 'flyer', 'radio', 'tv', 'partner', 'event', 'other'];
const AUDIENCES = ['ALL', 'PATIENT', 'PROVIDER', 'INSTITUTION'];
const INTERESTS = ['PATIENT', 'DOCTOR', 'PHARMACY', 'LAB', 'NURSE', 'AMBULANCE', 'INSTITUTION', 'PARTNER', 'INVESTOR'];
const slugify = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
const deviceKeyOf = (b: any) => {
  const id = str(b?.deviceId, 64);
  if (id && /^[A-Za-z0-9-]{8,64}$/.test(id)) return { key: 'd:' + id, source: 'id' };
  const sig = str(b?.signature, 64);
  if (sig && /^[a-f0-9]{16,64}$/i.test(sig)) return { key: 's:' + sig.toLowerCase(), source: 'signature' };
  return null;
};

// =================================================================== public
/** GET /api/mkt/config - what the pitch page needs (no secrets). */
export async function publicConfig(_req: Request, res: Response) {
  const s = await getMarketingSettings();
  res.json({ metaPixelId: s.metaPixelId || null, googleTagId: s.googleTagId || null, tiktokPixelId: s.tiktokPixelId || null, whatsappNumber: s.whatsappNumber || null, headline: s.headline, subheadline: s.subheadline });
}

/** POST /api/mkt/open - records one open of a marketing link by a device. */
export async function recordOpen(req: Request, res: Response) {
  const b = req.body || {};
  const dk = deviceKeyOf(b);
  if (!dk) throw ApiError.badRequest('Missing device identifier');
  let slug = str(b.slug, 60);
  // Members' invite links (inv-CODE) are created on first open.
  if (slug && /^inv-/i.test(slug)) { const { ensureInviteLink } = await import('../../services/marketing'); slug = (await ensureInviteLink(slug))?.slug || slug; }
  const link = slug ? await prisma.marketingLink.findUnique({ where: { slug } }) : null;
  const linkId = link && link.active ? link.id : null;

  const prev = await prisma.marketingVisit.findFirst({ where: { linkId, deviceKey: dk.key }, orderBy: { createdAt: 'asc' }, select: { deviceNo: true } });
  const openNo = (await prisma.marketingVisit.count({ where: { linkId, deviceKey: dk.key } })) + 1;
  let deviceNo = prev?.deviceNo;
  if (!deviceNo) deviceNo = (await prisma.marketingVisit.groupBy({ by: ['deviceKey'], where: { linkId } })).length + 1;

  const ua = parseUa(String(req.headers['user-agent'] || ''), str(b.model, 60));
  const utm = b.utm || {};
  const visit = await prisma.marketingVisit.create({
    data: {
      linkId, deviceKey: dk.key, idSource: dk.source, deviceNo, openNo, ipHash: hashIp(req.ip),
      timezone: str(b.timezone, 60), language: str(b.language, 20), screen: str(b.screen, 20),
      referrer: str(b.referrer, 300), utmSource: str(utm.source, 60), utmMedium: str(utm.medium, 60), utmCampaign: str(utm.campaign, 80),
      deviceType: ua.deviceType, os: ua.os, browser: ua.browser, model: ua.model, inApp: ua.inApp,
      path: str(b.path, 120), userId: (req as any).user?.userId || undefined,
    },
  });
  // Location lookup must not slow the page down.
  locate(req.ip, req.headers as any).then((g) => (g.country || g.city) && prisma.marketingVisit.update({ where: { id: visit.id }, data: { country: g.country, region: g.region, city: g.city } })).catch(() => null);

  res.json({
    visitId: visit.id, deviceNo, openNo, newDevice: openNo === 1,
    link: link && link.active ? { label: link.label, audience: link.audience, landing: link.landing } : null,
  });
}

/**
 * POST /api/mkt/locate { visitId, deviceId|signature, lat, lng, accuracy }
 * Precise position, sent only after the visitor allowed location in their browser.
 * Accepted only from the same device that made the open.
 */
export async function recordLocation(req: Request, res: Response) {
  const b = req.body || {};
  const dk = deviceKeyOf(b);
  const lat = Number(b.lat), lng = Number(b.lng), acc = Number(b.accuracy);
  if (!dk || !str(b.visitId, 60)) throw ApiError.badRequest('Missing visit');
  if (!(lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180)) throw ApiError.badRequest('Invalid position');
  const v = await prisma.marketingVisit.findUnique({ where: { id: String(b.visitId) } });
  if (!v || v.deviceKey !== dk.key) throw ApiError.notFound('Visit not found');
  await prisma.marketingVisit.update({ where: { id: v.id }, data: { lat: Math.round(lat * 1e6) / 1e6, lng: Math.round(lng * 1e6) / 1e6, accuracyM: Number.isFinite(acc) ? Math.round(acc * 10) / 10 : null, locatedAt: new Date() } });
  res.json({ ok: true });
}

/** POST /api/mkt/lead - "talk to us" form on the pitch page. */
export async function createLead(req: Request, res: Response) {
  const b = req.body || {};
  const name = str(b.name, 120);
  const email = str(b.email, 160)?.toLowerCase();
  const phone = str(b.phone, 30);
  if (!name) throw ApiError.badRequest('Please enter your name');
  if (!email && !phone) throw ApiError.badRequest('Please enter an email or phone number');
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw ApiError.badRequest('Please enter a valid email');
  const dk = deviceKeyOf(b);
  const slug = str(b.slug, 60);
  const link = slug ? await prisma.marketingLink.findUnique({ where: { slug } }) : null;
  const opensBefore = dk ? await prisma.marketingVisit.count({ where: { deviceKey: dk.key, ...(link ? { linkId: link.id } : {}) } }) : 0;
  const lastVisit = dk ? await prisma.marketingVisit.findFirst({ where: { deviceKey: dk.key }, orderBy: { createdAt: 'desc' } }) : null;
  const lead = await prisma.marketingLead.create({
    data: {
      linkId: link?.id ?? null, deviceKey: dk?.key ?? null, opensBefore, name, email, phone,
      interest: INTERESTS.includes(String(b.interest)) ? String(b.interest) : 'PATIENT',
      organization: str(b.organization, 160), country: str(b.country, 2)?.toUpperCase() || lastVisit?.country || null,
      city: str(b.city, 80) || lastVisit?.city || null, message: str(b.message, 1000), consent: b.consent === true,
    },
  });
  res.status(201).json({ ok: true, id: lead.id });
  // Tell the super admins straight away (in the admin console, the app and by email), so no enquiry waits unseen.
  prisma.user.findMany({ where: { isSuperAdmin: true, isActive: true }, select: { id: true } })
    .then((admins) => Promise.all(admins.map((a) => notify(a.id, 'lead', 'New enquiry 📝', `${name} (${lead.interest.toLowerCase()}${lead.organization ? ', ' + lead.organization : ''}) wrote via "Talk to our team"${lead.message ? ': "' + lead.message.slice(0, 140) + '"' : ''}. Reply from Admin console → Enquiries.`, { email: true, data: { leadId: lead.id } }).catch(() => null))))
    .catch(() => null);
}

/** GET /api/admin-ops/marketing/leads/summary - how many enquiries are waiting for a reply. */
export async function leadSummary(_req: Request, res: Response) {
  const [newCount, total, latest] = await Promise.all([
    prisma.marketingLead.count({ where: { status: 'NEW' } }),
    prisma.marketingLead.count(),
    prisma.marketingLead.findFirst({ orderBy: { createdAt: 'desc' }, select: { createdAt: true } }),
  ]);
  res.json({ newCount, total, latestAt: latest?.createdAt ?? null });
}

/** GET /api/mkt/unsubscribe?t=... - one-click unsubscribe from marketing messages. */
export async function unsubscribe(req: Request, res: Response) {
  const t = readUnsubToken(String(req.query.t || ''));
  if (t?.kind === 'u') await prisma.user.updateMany({ where: { id: t.id }, data: { marketingOptIn: false } });
  if (t?.kind === 'l') await prisma.marketingLead.updateMany({ where: { id: t.id }, data: { unsubscribed: true, consent: false } });
  res.type('html').send(`<!doctype html><meta name="viewport" content="width=device-width"><body style="font-family:system-ui;padding:40px;text-align:center"><h2>${t ? 'You are unsubscribed' : 'Link not valid'}</h2><p>${t ? 'You will no longer receive marketing messages from N-Health. Service messages about your account still arrive.' : 'This unsubscribe link is invalid or expired.'}</p></body>`);
}

// =================================================================== admin
/** GET /api/admin-ops/marketing/links */
export async function listLinks(_req: Request, res: Response) {
  // Members' personal invite links are reported in the Invites tab, not listed here.
  const links = await prisma.marketingLink.findMany({ where: { inviterId: null }, orderBy: { createdAt: 'desc' } });
  res.json(links.map((l) => ({ ...l, url: linkUrl(l.slug) })));
}

/** POST /api/admin-ops/marketing/links */
export async function createLink(req: Request, res: Response) {
  const b = req.body || {};
  const label = str(b.label, 120);
  if (!label) throw ApiError.badRequest('Give the link a name, e.g. "Lagos flyers - December"');
  let slug = slugify(str(b.slug, 40) || label) || 'link';
  for (let i = 0; await prisma.marketingLink.findUnique({ where: { slug } }); i++) slug = slugify(label).slice(0, 34) + '-' + Math.random().toString(36).slice(2, 6);
  const link = await prisma.marketingLink.create({
    data: {
      slug, label, channel: CHANNELS.includes(b.channel) ? b.channel : 'other', campaign: str(b.campaign, 80),
      audience: AUDIENCES.includes(b.audience) ? b.audience : 'ALL', landing: b.landing === 'signup' ? 'signup' : 'pitch',
      country: str(b.country, 2)?.toUpperCase(), notes: str(b.notes, 500), createdById: uid(req),
    },
  });
  res.status(201).json({ ...link, url: linkUrl(link.slug) });
}

/** PATCH /api/admin-ops/marketing/links/:id */
export async function updateLink(req: Request, res: Response) {
  const b = req.body || {};
  const data: any = {};
  if (b.label !== undefined) data.label = str(b.label, 120) || undefined;
  if (b.channel !== undefined && CHANNELS.includes(b.channel)) data.channel = b.channel;
  if (b.campaign !== undefined) data.campaign = str(b.campaign, 80) ?? null;
  if (b.audience !== undefined && AUDIENCES.includes(b.audience)) data.audience = b.audience;
  if (b.landing !== undefined) data.landing = b.landing === 'signup' ? 'signup' : 'pitch';
  if (b.notes !== undefined) data.notes = str(b.notes, 500) ?? null;
  if (typeof b.active === 'boolean') data.active = b.active;
  const link = await prisma.marketingLink.update({ where: { id: req.params.id }, data });
  res.json({ ...link, url: linkUrl(link.slug) });
}

/** GET /api/admin-ops/marketing/links/:id/qr.(svg|png) - printable QR code of the link. */
export async function linkQr(req: Request, res: Response) {
  const link = await prisma.marketingLink.findUnique({ where: { id: req.params.id } });
  if (!link) throw ApiError.notFound('Link not found');
  const url = linkUrl(link.slug) + '?utm_source=' + encodeURIComponent(link.channel) + '&utm_medium=qr';
  const name = 'nhealth-qr-' + link.slug;
  if (req.params.fmt === 'png') {
    const buf = await QRCode.toBuffer(url, { width: Math.min(2000, Math.max(200, Number(req.query.size) || 1000)), margin: 2, errorCorrectionLevel: 'M' });
    res.setHeader('Content-Disposition', `inline; filename="${name}.png"`);
    return res.type('png').send(buf);
  }
  const svg = await QRCode.toString(url, { type: 'svg', margin: 2, errorCorrectionLevel: 'M' });
  res.setHeader('Content-Disposition', `inline; filename="${name}.svg"`);
  res.type('image/svg+xml').send(svg);
}

const count = (rows: any[], key: (r: any) => string | null | undefined, top = 12) => {
  const m = new Map<string, number>();
  for (const r of rows) { const k = key(r) || 'Unknown'; m.set(k, (m.get(k) || 0) + 1); }
  return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, top).map(([name, n]) => ({ name, n }));
};

/** GET /api/admin-ops/marketing/overview?days=30&linkId= - the whole Marketing dashboard in one call. */
export async function overview(req: Request, res: Response) {
  const days = Math.min(365, Math.max(1, Number(req.query.days) || 30));
  const since = new Date(Date.now() - days * 86400_000);
  const linkFilter = req.query.linkId ? (req.query.linkId === 'none' ? { linkId: null } : { linkId: String(req.query.linkId) }) : {};
  const [visits, links, leads, conversions, referralTop] = await Promise.all([
    prisma.marketingVisit.findMany({ where: { createdAt: { gte: since }, ...linkFilter }, orderBy: { createdAt: 'desc' }, take: 50_000 }),
    prisma.marketingLink.findMany({ orderBy: { createdAt: 'desc' } }),
    prisma.marketingLead.findMany({ where: { createdAt: { gte: since }, ...linkFilter }, orderBy: { createdAt: 'desc' }, take: 500, include: { link: { select: { label: true } } } }),
    prisma.marketingConversion.findMany({ where: { createdAt: { gte: since }, ...linkFilter } }),
    prisma.referral.groupBy({ by: ['fromId'], _count: { _all: true }, orderBy: { _count: { fromId: 'desc' } }, take: 10 }).catch(() => [] as any[]),
  ]);
  const linkById = new Map(links.map((l) => [l.id, l]));
  // All members' invite links are summed into one row here (each member's link is in the Invites tab).
  const keyOf = (linkId: string | null) => (!linkId ? 'none' : linkById.get(linkId)?.inviterId ? 'invites' : linkId);

  // Per link: opens, distinct devices, repeat opens and the verdict.
  const groups = new Map<string, any[]>();
  for (const v of visits) { const k = keyOf(v.linkId); if (!groups.has(k)) groups.set(k, []); groups.get(k)!.push(v); }
  for (const l of links) if (!l.inviterId && !groups.has(l.id) && !req.query.linkId) groups.set(l.id, []);
  const perLink = [...groups.entries()].map(([k, vs]) => {
    const l = k === 'none' ? null : linkById.get(k);
    const byDevice = new Map<string, number>();
    for (const v of vs) byDevice.set(v.deviceKey, (byDevice.get(v.deviceKey) || 0) + 1);
    const devices = byDevice.size;
    const maxOpens = Math.max(0, ...byDevice.values());
    const signups = conversions.filter((c) => keyOf(c.linkId) === k).length;
    const leadN = leads.filter((x) => keyOf(x.linkId) === k).length;
    const verdict = vs.length === 0 ? 'No opens yet' : devices === 1 ? `1 device, opened ${vs.length}×` : `Shared · ${devices} devices`;
    return {
      id: k, slug: l?.slug ?? null, label: k === 'invites' ? "Members' invite links (see Invites tab)" : l?.label ?? '(no label)', channel: k === 'invites' ? 'invite' : l?.channel ?? '-', campaign: l?.campaign ?? null, active: l?.active ?? true,
      url: l ? linkUrl(l.slug) : null, opens: vs.length, devices, repeatOpens: vs.length - devices, maxOpensOneDevice: maxOpens,
      verdict, shared: devices > 1, leads: leadN, signups, conversionRate: devices ? Math.round((signups / devices) * 1000) / 10 : 0,
      lastOpen: vs[0]?.createdAt ?? null,
    };
  }).sort((a, b) => b.opens - a.opens);

  const devices = new Set(visits.map((v) => v.deviceKey)).size;
  const byDay: Record<string, { opens: number; devices: Set<string> }> = {};
  for (const v of visits) { const d = v.createdAt.toISOString().slice(0, 10); (byDay[d] ||= { opens: 0, devices: new Set() }).opens++; byDay[d].devices.add(v.deviceKey); }
  const series = Object.keys(byDay).sort().map((d) => ({ day: d, opens: byDay[d].opens, devices: byDay[d].devices.size }));
  const hours = Array.from({ length: 24 }, (_, h) => ({ hour: h, n: 0 }));
  for (const v of visits) hours[v.createdAt.getUTCHours()].n++;

  const referrers = referralTop.length
    ? await prisma.user.findMany({ where: { id: { in: referralTop.map((r: any) => r.fromId) } }, select: { id: true, name: true, role: true } })
    : [];

  res.json({
    days,
    totals: {
      opens: visits.length, devices, repeatOpens: visits.length - devices, leads: leads.length, signups: conversions.length,
      conversionRate: devices ? Math.round((conversions.length / devices) * 1000) / 10 : 0,
      signupsByRole: count(conversions, (c) => c.role, 10),
      fallbackIds: visits.filter((v) => v.idSource === 'signature').length,
      preciseOpens: visits.filter((v) => v.lat != null).length,
      within10m: visits.filter((v) => v.lat != null && v.accuracyM != null && v.accuracyM <= 10).length,
    },
    perLink,
    breakdown: {
      countries: count(visits, (v) => v.country), cities: count(visits, (v) => (v.city ? `${v.city}${v.country ? ', ' + v.country : ''}` : null)),
      deviceTypes: count(visits, (v) => v.deviceType), os: count(visits, (v) => v.os), browsers: count(visits, (v) => v.browser),
      inApp: count(visits, (v) => v.inApp || 'Normal browser'), models: count(visits, (v) => v.model), languages: count(visits, (v) => v.language),
      channels: count(visits, (v) => (v.linkId ? linkById.get(v.linkId)?.channel : 'direct')), utmSources: count(visits, (v) => v.utmSource),
      referrerSites: count(visits, (v) => { try { return v.referrer ? new URL(v.referrer).hostname : null; } catch { return null; } }),
    },
    series, hours,
    recentOpens: visits.slice(0, 150).map((v) => ({
      id: v.id, at: v.createdAt, link: v.linkId ? linkById.get(v.linkId)?.label : '(no label)', deviceNo: v.deviceNo, openNo: v.openNo, newDevice: v.openNo === 1,
      deviceType: v.deviceType, model: v.model, os: v.os, browser: v.browser, inApp: v.inApp, city: v.city, region: v.region, country: v.country,
      timezone: v.timezone, language: v.language, screen: v.screen, utmSource: v.utmSource, registered: !!v.userId, idSource: v.idSource,
      lat: v.lat, lng: v.lng, accuracyM: v.accuracyM,
    })),
    leads: leads.map((l) => ({ ...l, deviceKey: undefined, link: l.link?.label ?? '(no label)' })),
    topReferrers: referralTop.map((r: any) => ({ ...(referrers.find((u) => u.id === r.fromId) || { name: 'Unknown' }), referrals: r._count._all })),
  });
}

/** PATCH /api/admin-ops/marketing/leads/:id */
export async function updateLead(req: Request, res: Response) {
  const status = String(req.body?.status || '');
  if (!['NEW', 'CONTACTED', 'REGISTERED', 'LOST'].includes(status)) throw ApiError.badRequest('Invalid status');
  res.json(await prisma.marketingLead.update({ where: { id: req.params.id }, data: { status } }));
}

/** GET /api/admin-ops/marketing/leads.csv */
export async function leadsCsv(_req: Request, res: Response) {
  const rows = await prisma.marketingLead.findMany({ orderBy: { createdAt: 'desc' }, include: { link: { select: { label: true } } } });
  const q = (v: any) => '"' + String(v ?? '').replace(/"/g, '""') + '"';
  const csv = ['date,name,email,phone,interest,organization,country,city,link,opens_before,consent,status,message']
    .concat(rows.map((r) => [r.createdAt.toISOString(), r.name, r.email, r.phone, r.interest, r.organization, r.country, r.city, r.link?.label, r.opensBefore, r.consent, r.status, r.message].map(q).join(','))).join('\n');
  res.setHeader('Content-Disposition', 'attachment; filename="nhealth-leads.csv"');
  res.type('text/csv').send(csv);
}

/** GET/PUT /api/admin-ops/marketing/settings */
export async function getSettings(_req: Request, res: Response) { res.json(await getMarketingSettings()); }
export async function putSettings(req: Request, res: Response) { res.json(await saveMarketingSettings(req.body || {}, uid(req))); }

// ------------------------------------------------------------------ broadcasts
interface Audience { users?: boolean; roles?: string[]; countries?: string[]; leads?: boolean; leadInterests?: string[]; leadSources?: string[] }
async function recipients(a: Audience, channel: 'email' | 'whatsapp' | 'sms') {
  const out: { name: string; to: string; unsub: string }[] = [];
  const seen = new Set<string>();
  if (a.users) {
    const users = await prisma.user.findMany({
      where: {
        marketingOptIn: true, isActive: true, deletedAt: null,
        ...(a.roles?.length ? { role: { in: a.roles as any } } : {}), ...(a.countries?.length ? { country: { in: a.countries } } : {}),
      },
      select: { id: true, name: true, email: true, phone: true }, take: 50_000,
    });
    for (const u of users) { const to = channel === 'email' ? u.email : u.phone; if (to && !seen.has(to)) { seen.add(to); out.push({ name: u.name, to, unsub: unsubToken('u', u.id) }); } }
  }
  if (a.leads) {
    const leads = await prisma.marketingLead.findMany({
      where: { consent: true, unsubscribed: false, userId: null, ...(a.leadInterests?.length ? { interest: { in: a.leadInterests } } : {}), ...(a.leadSources?.length ? { source: { in: a.leadSources } } : {}), ...(a.countries?.length ? { country: { in: a.countries } } : {}) },
      take: 50_000,
    });
    for (const l of leads) { const to = channel === 'email' ? l.email : l.phone; if (to && !seen.has(to)) { seen.add(to); out.push({ name: l.name, to, unsub: unsubToken('l', l.id) }); } }
  }
  return out;
}

/** POST /api/admin-ops/marketing/broadcasts { channel, subject, body, audience, linkId, dryRun } */
/** Which provider each channel uses right now (the WhatsApp route falls back to whichever connection is set up). */
export async function outreachRoutes() {
  const s = await getMarketingSettings();
  // WAHA counts only while its WhatsApp session is connected; otherwise campaigns use the official API.
  const waha = await wahaWorking();
  const wa = s.whatsappRoute === 'official' ? (whatsappReady() ? 'official' : waha ? 'waha' : null) : (waha ? 'waha' : whatsappReady() ? 'official' : null);
  return {
    email: brevoReady() ? 'brevo' : env.raw.RESEND_API_KEY ? 'resend' : null,
    sms: smsReady() ? 'smsala' : null,
    whatsapp: wa as 'waha' | 'official' | null,
    whatsappRoute: s.whatsappRoute,
    brevo: brevoReady() ? await brevoQuota() : null,
  };
}

/** GET /api/admin-ops/marketing/outreach - the providers and sender numbers behind each broadcast channel, and today's email quota. */
export async function outreachStatus(_req: Request, res: Response) {
  const R = env.raw;
  const T = { timeout: 5000 };
  const [waha, official] = await Promise.all([
    R.WAHA_URL ? wahaStatus(true) : null,
    R.WHATSAPP_TOKEN && R.WHATSAPP_PHONE_NUMBER_ID ? http.get(`${R.WHATSAPP_API_BASE.replace(/\/$/, '')}/${R.WHATSAPP_API_VERSION}/${R.WHATSAPP_PHONE_NUMBER_ID}?fields=display_phone_number,verified_name`, { headers: { Authorization: `Bearer ${R.WHATSAPP_TOKEN}` }, ...T })
      .then((r) => ({ number: r.data?.display_phone_number || null, name: r.data?.verified_name || null })).catch(() => ({ number: null, name: null })) : null,
  ]);
  const sender = brevoReady() ? (R.BREVO_SENDER || R.EMAIL_FROM) : R.EMAIL_FROM;
  res.json({ ...(await outreachRoutes()), senders: { email: sender, sms: R.SMSALA_SENDER_ID || null, waha, official } });
}

const wait = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

export async function broadcast(req: Request, res: Response) {
  const b = req.body || {};
  const channel: 'email' | 'whatsapp' | 'sms' = b.channel === 'whatsapp' ? 'whatsapp' : b.channel === 'sms' ? 'sms' : 'email';
  const body = str(b.body, channel === 'whatsapp' ? 900 : channel === 'sms' ? 480 : 5000);
  const subject = str(b.subject, 150);
  const audience: Audience = { users: !!b.audience?.users, leads: !!b.audience?.leads, roles: b.audience?.roles || [], countries: (b.audience?.countries || []).map((c: string) => String(c).toUpperCase()), leadInterests: b.audience?.leadInterests || [], leadSources: (b.audience?.leadSources || []).map(String) };
  if (!audience.users && !audience.leads) throw ApiError.badRequest('Choose who receives it');
  const list = await recipients(audience, channel);
  const routes = await outreachRoutes();
  const provider = routes[channel];
  const quota = channel === 'email' && provider === 'brevo' ? routes.brevo : null;
  if (b.dryRun) return res.json({ recipients: list.length, sample: list.slice(0, 5).map((r) => r.name), provider, quota });
  if (!body) throw ApiError.badRequest('Write the message');
  if (channel === 'email' && !subject) throw ApiError.badRequest('Email needs a subject');
  if (!provider && env.nodeEnv === 'production') throw ApiError.badRequest(channel === 'sms' ? 'SMS is not set up - add SMSALA_API_TOKEN and SMSALA_SENDER_ID to the backend environment' : channel === 'whatsapp' ? 'WhatsApp is not set up - add WAHA_URL (marketing number) or the official WHATSAPP_* keys' : 'Email is not set up - add BREVO_API_KEY or RESEND_API_KEY');
  if (quota?.remaining != null && list.length > quota.remaining) throw ApiError.badRequest(`Brevo's daily limit allows ${quota.remaining} more emails today (${quota.used}/${quota.limit} used) - narrow the audience, e.g. pick one uploaded list, or send the rest tomorrow`);

  const link = b.linkId ? await prisma.marketingLink.findUnique({ where: { id: String(b.linkId) } }) : null;
  const trackUrl = link ? linkUrl(link.slug) + `?utm_source=${channel}&utm_medium=broadcast` : String(env.appUrl);
  const bc = await prisma.marketingBroadcast.create({ data: { channel, subject, body, audience: audience as any, linkId: link?.id, total: list.length, status: 'SENDING', createdById: uid(req) } });
  res.status(202).json({ id: bc.id, recipients: list.length });

  // Send in the background, gently (providers rate-limit bulk sending).
  (async () => {
    let sent = 0, failed = 0, wahaFails = 0;
    let via = provider;
    const unsubBase = String(env.publicUrl).replace(/\/$/, '') + '/api/mkt/unsubscribe?t=';
    for (const r of list) {
      const text = body.replace(/\{\{\s*name\s*\}\}/g, r.name.split(' ')[0]).replace(/\{\{\s*link\s*\}\}/g, trackUrl);
      let ok = false;
      try {
        const withLink = text.includes(trackUrl) ? text : text + ' ' + trackUrl;
        if (channel === 'email') ok = await sendMarketingEmail(r.to, subject!, `<p>${text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/\n/g, '<br>')}</p><p><a href="${trackUrl}">Open N-Health</a></p><p style="font-size:12px;color:#888">You receive this because you agreed to hear from N-Health. <a href="${unsubBase + r.unsub}">Unsubscribe</a></p>`);
        else if (channel === 'sms') ok = await sendSms(r.to, `${withLink}\nStop: ${unsubBase + r.unsub}`);
        else if (via === 'waha') ok = await sendWahaText(r.to, `${withLink}\n\nTo stop these messages: ${unsubBase + r.unsub}`);
        else ok = await sendWhatsAppNews(r.to, withLink);
      } catch { ok = false; }
      // If WAHA's session drops mid-campaign (phone logged out, number restricted), carry on through the official API.
      if (via === 'waha') {
        wahaFails = ok ? 0 : wahaFails + 1;
        if (wahaFails >= 3 && !(await wahaWorking(true)) && whatsappReady()) {
          via = 'official';
          console.warn('[marketing] WAHA is not connected - continuing broadcast', bc.id, 'through the official WhatsApp API');
          if (!ok) { try { ok = await sendWhatsAppNews(r.to, text.includes(trackUrl) ? text : text + ' ' + trackUrl); } catch { ok = false; } }
        }
      }
      ok ? sent++ : failed++;
      if ((sent + failed) % 20 === 0) await prisma.marketingBroadcast.update({ where: { id: bc.id }, data: { sent, failed } }).catch(() => null);
      // WAHA uses a normal WhatsApp number: send slowly and irregularly so it isn't flagged as spam.
      await wait(channel === 'whatsapp' && via === 'waha' ? 4000 + Math.random() * 6000 : channel === 'email' ? 150 : 250);
    }
    await prisma.marketingBroadcast.update({ where: { id: bc.id }, data: { sent, failed, status: 'DONE' } }).catch(() => null);
  })().catch(() => null);
}

/** GET /api/admin-ops/marketing/broadcasts */
export async function listBroadcasts(_req: Request, res: Response) {
  res.json(await prisma.marketingBroadcast.findMany({ orderBy: { createdAt: 'desc' }, take: 50 }));
}

/**
 * GET /api/admin-ops/marketing/invites?days=30 - how members invite: each member's invite link with opens, devices
 * (same phone again vs shared on to others), where it was shared from, sign-ups, confirmed sign-ups, coins earned,
 * and how many of their invitees went on to invite others.
 */
export async function inviteReport(req: Request, res: Response) {
  const days = Math.max(1, Math.min(3650, Number(req.query.days) || 30));
  const since = new Date(Date.now() - days * 86400_000);
  const links = await prisma.marketingLink.findMany({ where: { inviterId: { not: null } }, select: { id: true, slug: true, inviterId: true, createdAt: true } });
  const inviterIds = links.map((l) => l.inviterId!) as string[];
  const [visits, invitees, inviters, rewards] = await Promise.all([
    prisma.marketingVisit.findMany({ where: { linkId: { in: links.map((l) => l.id) }, createdAt: { gte: since } }, select: { linkId: true, deviceKey: true, openNo: true, utmSource: true, inApp: true, city: true, createdAt: true } }),
    prisma.user.findMany({ where: { referredById: { not: null }, createdAt: { gte: since } }, select: { id: true, referredById: true, emailVerifiedAt: true, phoneVerifiedAt: true } }),
    prisma.user.findMany({ where: { id: { in: inviterIds } }, select: { id: true, name: true, email: true, role: true, referralCode: true } }),
    prisma.creditTransaction.groupBy({ by: ['userId'], where: { reference: { startsWith: 'INVITE-' }, createdAt: { gte: since } }, _sum: { amount: true } }),
  ]);
  // Invitees who invited someone themselves (word of mouth spreading)
  const allInvitees = await prisma.user.findMany({ where: { referredById: { in: inviterIds } }, select: { id: true, referredById: true } });
  const spread = new Set((await prisma.user.findMany({ where: { referredById: { in: allInvitees.map((x) => x.id) } }, select: { referredById: true } })).map((x) => x.referredById));
  const { COIN_VALUE_NGN } = await import('../../services/coins');
  const who = new Map(inviters.map((u) => [u.id, u]));
  const rows = links.map((l) => {
    const v = visits.filter((x) => x.linkId === l.id);
    const devices = new Set(v.map((x) => x.deviceKey)).size;
    const channels: Record<string, number> = {};
    for (const x of v) { const c = x.utmSource || x.inApp || 'direct'; channels[c] = (channels[c] || 0) + 1; }
    const joined = invitees.filter((x) => x.referredById === l.inviterId);
    const u = who.get(l.inviterId!);
    const coins = Number(rewards.find((r) => r.userId === l.inviterId)?._sum.amount || 0) / COIN_VALUE_NGN;
    return {
      inviter: u ? { id: u.id, name: u.name, email: u.email, role: u.role, code: u.referralCode } : null, slug: l.slug,
      opens: v.length, devices, repeatOpens: v.length - devices,
      verdict: devices > 1 ? `Shared · ${devices} devices` : v.length > 1 ? 'Same device' : v.length ? 'Opened once' : 'Not opened',
      channels, cities: [...new Set(v.map((x) => x.city).filter(Boolean))].slice(0, 5),
      signups: joined.length, confirmed: joined.filter((x) => x.emailVerifiedAt || x.phoneVerifiedAt).length, coins,
      inviteesWhoInvited: allInvitees.filter((x) => x.referredById === l.inviterId && spread.has(x.id)).length,
      lastOpen: v.reduce((a: Date | null, x) => (!a || x.createdAt > a ? x.createdAt : a), null),
    };
  }).filter((r) => r.opens || r.signups).sort((a, b) => b.signups - a.signups || b.opens - a.opens);
  const sum = (k: 'opens' | 'devices' | 'signups' | 'confirmed' | 'coins') => rows.reduce((a, r) => a + (r[k] as number), 0);
  res.json({ days, totals: { inviters: rows.length, opens: sum('opens'), devices: sum('devices'), signups: sum('signups'), confirmed: sum('confirmed'), coins: sum('coins'), shared: rows.filter((r) => r.devices > 1).length }, rows });
}

/**
 * GET /admin-ops/marketing/devices?days=30&q=
 * Every device that opened the site (any page, with or without a marketing link), one row per device:
 * first/last seen, visits, phone/browser, where, how it arrived, and the account if it signed in or up.
 */
export async function devices(req: Request, res: Response) {
  const days = Math.min(365, Math.max(1, Number(req.query.days) || 30));
  const since = new Date(Date.now() - days * 86400_000);
  const visits = await prisma.marketingVisit.findMany({ where: { createdAt: { gte: since } }, orderBy: { createdAt: 'desc' }, take: 50_000, include: { link: { select: { label: true } } } });
  const byDevice = new Map<string, any>();
  for (const v of visits) {
    let d = byDevice.get(v.deviceKey);
    if (!d) {
      // newest visit first, so the first one seen holds the latest device details
      d = { deviceKey: v.deviceKey, idSource: v.idSource, lastSeen: v.createdAt, firstSeen: v.createdAt, visits: 0, model: v.model, os: v.os, browser: v.browser, deviceType: v.deviceType,
        screen: v.screen, inApp: v.inApp, language: v.language, timezone: v.timezone, city: v.city, region: v.region, country: v.country, lat: v.lat, lng: v.lng, accuracyM: v.accuracyM,
        sources: new Set<string>(), pages: new Set<string>(), userIds: new Set<string>() };
      byDevice.set(v.deviceKey, d);
    }
    d.visits++; d.firstSeen = v.createdAt;
    if (!d.city && v.city) Object.assign(d, { city: v.city, region: v.region, country: v.country });
    for (const k of ['model', 'os', 'browser', 'deviceType', 'screen', 'inApp', 'language', 'timezone'] as const) if (!d[k] && v[k]) d[k] = v[k];
    if (d.lat == null && v.lat != null) Object.assign(d, { lat: v.lat, lng: v.lng, accuracyM: v.accuracyM });
    d.sources.add(v.link?.label || v.utmSource || (v.referrer ? (() => { try { return new URL(v.referrer!).hostname; } catch { return 'referral'; } })() : 'Direct'));
    if (v.path) d.pages.add(v.path);
    if (v.userId) d.userIds.add(v.userId);
  }
  const allIds = [...new Set([...byDevice.values()].flatMap((d) => [...d.userIds]))] as string[];
  const users = allIds.length ? await prisma.user.findMany({ where: { id: { in: allIds } }, select: { id: true, name: true, email: true, role: true } }) : [];
  const uById = new Map(users.map((u) => [u.id, u]));
  const q = String(req.query.q || '').toLowerCase().trim();
  let rows = [...byDevice.values()].map((d, i) => ({ ...d, no: byDevice.size - i, sources: [...d.sources].slice(0, 6), pages: [...d.pages].slice(0, 10),
    accounts: [...d.userIds].map((id) => uById.get(id as string)).filter(Boolean), userIds: undefined }));
  if (q) rows = rows.filter((d) => JSON.stringify([d.model, d.os, d.browser, d.city, d.region, d.country, d.inApp, d.sources, d.accounts]).toLowerCase().includes(q));
  const count = (k: string) => Object.entries(rows.reduce((m: any, d: any) => { const v = d[k] || 'Unknown'; m[v] = (m[v] || 0) + 1; return m; }, {})).sort((a: any, b: any) => b[1] - a[1]).slice(0, 8);
  res.json({ total: rows.length, visits: visits.length, byType: count('deviceType'), byOs: count('os'), byCountry: count('country'), devices: rows.slice(0, 2000) });
}

const INTEREST_OK = ['PATIENT', 'DOCTOR', 'PHARMACY', 'LAB', 'NURSE', 'AMBULANCE', 'INSTITUTION', 'PARTNER', 'INVESTOR'];

/**
 * POST /api/admin-ops/marketing/import { filename, data (base64), interest, consent, preview }
 * Reads contacts from a .vcf / .txt / .csv / .doc / .docx file and adds them as leads for broadcasts. Only contacts
 * who agreed to hear from N-Health may be imported (NDPA): the admin must confirm that. Numbers and emails that are
 * already a lead or a registered user are skipped.
 */
export async function importContacts(req: Request, res: Response) {
  const b = req.body || {};
  const filename = str(b.filename, 200);
  if (!filename || typeof b.data !== 'string') throw ApiError.badRequest('Choose a file');
  const buf = Buffer.from(String(b.data).replace(/^data:[^,]*,/, ''), 'base64');
  if (!buf.length || buf.length > 10 * 1024 * 1024) throw ApiError.badRequest('The file must be under 10 MB');
  let contacts: Contact[];
  try { contacts = parseContactsFile(filename, buf); } catch (e: any) { throw ApiError.badRequest(/Use a/.test(e?.message) ? e.message : "We couldn't read contacts from this file"); }
  contacts = contacts.slice(0, 20_000);
  const phones = contacts.map((c) => c.phone).filter(Boolean) as string[];
  const emails = contacts.map((c) => c.email).filter(Boolean) as string[];
  const [leads, users] = await Promise.all([
    prisma.marketingLead.findMany({ where: { OR: [{ phone: { in: phones } }, { email: { in: emails } }] }, select: { phone: true, email: true } }),
    prisma.user.findMany({ where: { OR: [{ phone: { in: phones } }, { email: { in: emails } }] }, select: { phone: true, email: true } }),
  ]);
  const known = new Set([...leads, ...users].flatMap((x) => [x.phone, x.email?.toLowerCase()]).filter(Boolean) as string[]);
  const fresh = contacts.filter((c) => !(c.phone && known.has(c.phone)) && !(c.email && known.has(c.email)));
  const summary = { found: contacts.length, new: fresh.length, existing: contacts.length - fresh.length, withPhone: fresh.filter((c) => c.phone).length, withEmail: fresh.filter((c) => c.email).length };
  if (b.preview) return res.json({ ...summary, sample: fresh.slice(0, 8) });
  if (b.consent !== true) throw ApiError.badRequest('Confirm that these people agreed to receive messages from N-Health');
  const interest = INTEREST_OK.includes(String(b.interest)) ? String(b.interest) : 'PATIENT';
  const source = ('import: ' + filename).slice(0, 200);
  for (let i = 0; i < fresh.length; i += 500) {
    await prisma.marketingLead.createMany({ data: fresh.slice(i, i + 500).map((c) => ({ name: c.name, phone: c.phone, email: c.email, interest, consent: true, status: 'NEW', source })) });
  }
  await prisma.adminAuditLog.create({ data: { actorId: uid(req), action: 'MARKETING_CONTACTS_IMPORTED', targetType: 'MarketingLead', targetId: source, detail: `${fresh.length} added, ${summary.existing} already known` } }).catch(() => null);
  res.status(201).json({ ...summary, imported: fresh.length, source });
}

/** GET /api/admin-ops/marketing/imports - uploaded contact lists, to pick in a broadcast. */
export async function listImports(_req: Request, res: Response) {
  const g = await prisma.marketingLead.groupBy({ by: ['source'], where: { source: { startsWith: 'import: ' } }, _count: true, _max: { createdAt: true } });
  res.json(g.map((x) => ({ source: x.source, count: x._count, at: x._max.createdAt })).sort((a, b) => +new Date(b.at!) - +new Date(a.at!)));
}
