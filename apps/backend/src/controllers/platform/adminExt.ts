import { syncProfileFromKyc } from '../kycController';
import { Request, Response } from 'express';
import { professionOf, PROFESSIONS } from '../../services/professions';
import { prisma } from '../../config/prisma';
import { ApiError } from '../../utils/ApiError';
import { notify } from '../../services/notify';
import { invalidateUserState } from '../../middleware/auth';
import { str, num, uid } from './util';
import { DIDIT_CONFIGURED, getDecision } from '../../services/didit';
import { missingProviderDocs } from '../../services/providerDocs';
import { licenceMissing } from '../../services/providerKyc';

const audit = (req: Request, action: string, targetType: string, targetId: string, detail?: string) =>
  prisma.adminAuditLog.create({ data: { actorId: uid(req), action, targetType, targetId, detail } }).catch(() => null);

/** GET /api/admin/verifications?status=PENDING - providers awaiting verification with their documents and KYC. */
export async function verificationQueue(req: Request, res: Response) {
  const status = String(req.query.status || 'PENDING').toUpperCase();
  const users = await prisma.user.findMany({
    where: { verificationStatus: status as any, role: { in: ['DOCTOR', 'PHARMACY', 'LAB', 'AMBULANCE', 'NURSE', 'INSTITUTION'] }, deletedAt: null,
      ...(req.query.q ? { OR: [{ name: { contains: String(req.query.q), mode: 'insensitive' as const } }, { email: { contains: String(req.query.q), mode: 'insensitive' as const } }] } : {}) },
    // Oldest first so nobody waits forever; 1,000 at a time, and the admin can search by name or email.
    orderBy: { createdAt: 'asc' }, take: 1000,
    select: { id: true, name: true, email: true, phone: true, role: true, kycStatus: true, verificationStatus: true, verificationNote: true, createdAt: true, country: true,
      providerDocuments: true, kycVerifications: { orderBy: { createdAt: 'desc' }, take: 1, select: { status: true, documentType: true, documentCountry: true, fullName: true, dateOfBirth: true } },
      doctorProfile: { select: { licenseNumber: true, specialty: true, hospital: true, profession: true } }, nurseProfile: { select: { licenseNumber: true, specialty: true, tier: true, school: true, graduationYear: true } },
      pharmacyProfile: { select: { licenseNumber: true, pharmacyName: true, address: true } }, labProfile: { select: { licenseNumber: true, labName: true, address: true } },
      ambulanceProfile: { select: { licenseNumber: true, vehicleNumber: true } }, institutionProfile: { select: { licenseNumber: true, name: true, type: true, address: true } } },
  });
  // The public listing each provider says is theirs (so the admin can compare name, address and registry code).
  const listings = await prisma.facilityListing.findMany({ where: { claimedByUserId: { in: users.map((u) => u.id) } }, select: { claimedByUserId: true, name: true, category: true, state: true, lga: true, address: true, nhfrCode: true, source: true } });
  // When each provider was last asked for missing information (Contact button).
  const contacts = await prisma.adminAuditLog.findMany({ where: { action: 'PROVIDER_CONTACTED', targetId: { in: users.map((u) => u.id) } }, orderBy: { createdAt: 'desc' }, select: { targetId: true, createdAt: true } });
  res.json(users.map((u) => ({ ...u, ...(u.doctorProfile ? { professionLabel: PROFESSIONS[professionOf(u.doctorProfile.profession)].label, licensingBoard: PROFESSIONS[professionOf(u.doctorProfile.profession)].board } : {}), missingDocuments: missingProviderDocs(u.providerDocuments, u.nurseProfile?.tier === 'GRADUATE'), claimedListing: listings.find((l) => l.claimedByUserId === u.id) || null,
    lastContactedAt: contacts.find((c) => c.targetId === u.id)?.createdAt || null })));
}

/**
 * POST /api/admin-ops/verifications/:userId/contact { message, email, whatsapp }
 * Tells a provider what they still need to do to be approved: in the app (always), by email and on WhatsApp.
 */
export async function contactProvider(req: Request, res: Response) {
  const u = await prisma.user.findUnique({ where: { id: req.params.userId }, select: { id: true, name: true, email: true, phone: true, role: true } });
  if (!u || u.role === 'PATIENT' || u.role === 'ADMIN') throw ApiError.notFound('Provider not found');
  const message = str(req.body?.message, 3000);
  if (!message) throw ApiError.badRequest('Write the message');
  const sent: string[] = ['in-app'];
  await notify(u.id, 'kyc', 'Action needed for your N-Health approval', message, { email: req.body?.email !== false, data: { verification: true } });
  if (req.body?.email !== false) sent.push('email');
  if (req.body?.whatsapp !== false && u.phone) {
    const { sendWhatsApp } = await import('../../services/whatsapp');
    if (await sendWhatsApp(u.phone, 'Action needed for your N-Health approval. ' + message)) sent.push('WhatsApp');
  }
  await audit(req, 'PROVIDER_CONTACTED', 'User', u.id, message.slice(0, 500));
  res.json({ ok: true, sent });
}
/** POST /api/admin/verifications/:userId { decision: VERIFIED|REJECTED|SUSPENDED, note } */
export async function decideVerification(req: Request, res: Response) {
  const decision = String(req.body.decision || '').toUpperCase();
  if (!['VERIFIED', 'REJECTED', 'SUSPENDED', 'PENDING'].includes(decision)) throw ApiError.badRequest('Invalid decision');
  const u = await prisma.user.findUnique({ where: { id: req.params.userId } });
  if (!u) throw ApiError.notFound('User not found');
  if (decision === 'VERIFIED') {
    const np = await prisma.nurseProfile.findUnique({ where: { userId: u.id }, select: { tier: true } });
    const missing = missingProviderDocs(await prisma.providerDocument.findMany({ where: { userId: u.id } }), np?.tier === 'GRADUATE');
    if (missing.length) throw ApiError.badRequest('Cannot approve yet. Missing or expired: ' + missing.join(', ') + '. Ask the provider to upload them under Profile → Verification.');
    if (await licenceMissing(u.id, u.role)) throw ApiError.badRequest('Cannot approve yet: no licence / registration number. Ask the provider to add it in their Profile.');
  }
  if (decision === 'VERIFIED' && u.kycStatus !== 'APPROVED' && !req.body.overrideKyc) throw ApiError.badRequest('Identity (KYC) must be approved first, or tick override after manual checks');
  await prisma.user.update({ where: { id: u.id }, data: { verificationStatus: decision as any, verificationNote: str(req.body.note, 1000) ?? null, verifiedAt: decision === 'VERIFIED' ? new Date() : null } });
  await prisma.providerDocument.updateMany({ where: { userId: u.id, status: 'PENDING' }, data: { status: decision === 'VERIFIED' ? 'APPROVED' : decision === 'REJECTED' ? 'REJECTED' : 'PENDING', reviewedById: uid(req), reviewedAt: new Date(), reviewNote: str(req.body.note, 1000) } });
  invalidateUserState(u.id);
  await audit(req, 'VERIFY_' + decision, 'User', u.id, str(req.body.note, 500));
  const msg: Record<string, string> = { VERIFIED: 'Your provider account is verified ✅. Patients can now book you.', REJECTED: 'Your verification was not approved. ' + (str(req.body.note) || 'Please re-upload valid documents.'), SUSPENDED: 'Your provider account was suspended. Contact support.', PENDING: 'Your verification is back under review.' };
  await notify(u.id, 'kyc', 'Verification update', msg[decision], { email: true });
  res.json({ ok: true });
}
export async function campaignQueue(req: Request, res: Response) {
  res.json(await prisma.donationCampaign.findMany({ where: { status: String(req.query.status || 'PENDING_REVIEW') }, orderBy: { createdAt: 'asc' }, include: { organizer: { select: { name: true, email: true, phone: true, kycStatus: true } } } }));
}
export async function decideCampaign(req: Request, res: Response) {
  const status = String(req.body.status || '').toUpperCase();
  if (!['ACTIVE', 'REJECTED', 'CLOSED', 'COMPLETED'].includes(status)) throw ApiError.badRequest('Invalid status');
  const before = await prisma.donationCampaign.findUnique({ where: { id: req.params.id } });
  if (!before) throw ApiError.notFound('Campaign not found');
  // A vetted treatment request first goes to verified providers for offers and an anonymous vote.
  if (status === 'ACTIVE' && before.tender && before.status === 'PENDING_REVIEW') {
    const { openBidding } = await import('./cases');
    const opened = await openBidding(before.id);
    await audit(req, 'CAMPAIGN_BIDDING', 'DonationCampaign', before.id);
    return res.json(opened);
  }
  const c = await prisma.donationCampaign.update({ where: { id: req.params.id }, data: { status } });
  await audit(req, 'CAMPAIGN_' + status, 'DonationCampaign', c.id);
  await notify(c.organizerId, 'donation', 'Campaign ' + status.toLowerCase(), `"${c.title}" is now ${status.toLowerCase()}.`, { email: true });
  res.json(c);
}
export async function kycList(req: Request, res: Response) {
  const q = req.query.q ? String(req.query.q).slice(0, 80) : '';
  const userQ = q ? { OR: [{ name: { contains: q, mode: 'insensitive' as const } }, { email: { contains: q, mode: 'insensitive' as const } }] } : {};
  // ?status=none: every account (patients included) that has not submitted an identity check yet
  if (req.query.status === 'none') {
    const users = await prisma.user.findMany({ where: { deletedAt: null, role: { not: 'ADMIN' }, kycVerifications: { none: {} }, ...userQ }, orderBy: { createdAt: 'desc' }, take: 1000,
      select: { id: true, name: true, email: true, role: true, createdAt: true, kycStatus: true } });
    const last = await lastKycReminders(users.map((u) => u.id));
    return res.json(users.map((u) => ({ id: 'user-' + u.id, provider: null, status: 'Not submitted', createdAt: u.createdAt, remindedAt: last.get(u.id) || null, user: { id: u.id, name: u.name, email: u.email, role: u.role } })));
  }
  res.json(await prisma.kycVerification.findMany({ orderBy: { createdAt: 'desc' }, take: 1000, where: { ...(req.query.status ? { status: String(req.query.status) } : {}), ...(q ? { user: userQ } : {}) },
    select: { id: true, provider: true, status: true, purpose: true, documentType: true, documentCountry: true, fullName: true, createdAt: true, user: { select: { id: true, name: true, email: true, role: true } } } }));
}
/** When each person was last reminded to verify their identity. */
async function lastKycReminders(ids: string[]) {
  const rows = ids.length ? await prisma.adminAuditLog.findMany({ where: { action: 'KYC_REMINDED', targetId: { in: ids } }, orderBy: { createdAt: 'desc' }, select: { targetId: true, createdAt: true } }) : [];
  const m = new Map<string, Date>();
  for (const r of rows) if (r.targetId && !m.has(r.targetId)) m.set(r.targetId, r.createdAt);
  return m;
}

/**
 * POST /api/admin-ops/kyc/remind { userIds } or { all: true } - reminds people to verify their identity (in the app,
 * by push and by email). Only people still without an approved or pending check; anyone reminded in the last 24 hours
 * is skipped so nobody gets spammed.
 */
export async function kycRemind(req: Request, res: Response) {
  const ids: string[] = Array.isArray(req.body?.userIds) ? req.body.userIds.map(String).slice(0, 1000) : [];
  if (!req.body?.all && !ids.length) throw ApiError.badRequest('Choose who to remind');
  const users = await prisma.user.findMany({
    where: { deletedAt: null, isActive: true, role: { not: 'ADMIN' }, kycStatus: { in: ['NOT_STARTED', 'DECLINED', 'EXPIRED'] }, ...(req.body?.all ? {} : { id: { in: ids } }) },
    select: { id: true, kycStatus: true }, take: 5000,
  });
  const last = await lastKycReminders(users.map((u) => u.id));
  const dayAgo = Date.now() - 86400_000;
  let sent = 0, skipped = 0;
  for (const u of users) {
    if ((last.get(u.id)?.getTime() || 0) > dayAgo) { skipped++; continue; }
    const again = u.kycStatus !== 'NOT_STARTED';
    await notify(u.id, 'kyc', again ? '🪪 Please verify your identity again' : '🪪 Verify your identity',
      again ? 'Your last documents could not be accepted. Open N-Health and send them again - it only takes a few minutes.'
        : 'Verify your identity on N-Health to unlock emergency dispatch, insurance, donations and payouts. It only takes a few minutes.',
      { email: true }).catch(() => null);
    await audit(req, 'KYC_REMINDED', 'User', u.id);
    sent++;
  }
  res.json({ sent, skipped, notEligible: req.body?.all ? 0 : Math.max(0, ids.length - users.length) });
}

export async function platformStats(_req: Request, res: Response) {
  const since = new Date(Date.now() - 30 * 86400_000);
  const [users, byRole, appts, orders, emerg, topups, coinsOut, pendingVerif, pendingCampaigns, openTickets, unverifiedEmails, kycToReview] = await Promise.all([
    prisma.user.count({ where: { deletedAt: null } }),
    prisma.user.groupBy({ by: ['role'], _count: true, where: { deletedAt: null } }),
    prisma.appointment.count({ where: { createdAt: { gte: since } } }),
    prisma.pharmacyOrder.count({ where: { createdAt: { gte: since } } }),
    prisma.emergencyRequest.count({ where: { requestedAt: { gte: since } } }),
    prisma.paymentGatewayLog.aggregate({ where: { status: 'success', createdAt: { gte: since } }, _sum: { amount: true }, _count: true }),
    prisma.creditLedger.aggregate({ _sum: { balance: true } }),
    prisma.user.count({ where: { verificationStatus: 'PENDING' } }),
    prisma.donationCampaign.count({ where: { status: 'PENDING_REVIEW' } }),
    prisma.supportTicket.count({ where: { status: 'open' } }),
    prisma.user.count({ where: { emailVerifiedAt: null, isActive: true, deletedAt: null, role: { not: 'ADMIN' } } }),
    prisma.kycVerification.count({ where: { status: 'In Review' } }),
  ]);
  res.json({ users, byRole: Object.fromEntries(byRole.map((r) => [r.role, r._count])), last30: { appointments: appts, orders, emergencies: emerg, topups: Number(topups._sum.amount || 0), topupCount: topups._count },
    outstandingCoins: Number(coinsOut._sum.balance || 0), pendingVerifications: pendingVerif, pendingCampaigns, openTickets, unverifiedEmails, kycToReview });
}
/** Provider payouts owed: confirmed coin payments to providers (settled to their bank account off-platform). */
export async function payoutsOwed(_req: Request, res: Response) {
  const rows = await prisma.payment.groupBy({ by: ['providerUserId'], where: { status: 'CONFIRMED', method: 'WALLET', providerUserId: { not: null } }, _sum: { amount: true }, _count: true });
  const users = await prisma.user.findMany({ where: { id: { in: rows.map((r) => r.providerUserId!) } }, select: { id: true, name: true, role: true, bankAccounts: { where: { isPrimary: true } } } });
  const m = Object.fromEntries(users.map((u) => [u.id, u]));
  res.json(rows.map((r) => ({ provider: m[r.providerUserId!], amount: Number(r._sum.amount || 0), payments: r._count })));
}
// Generic catalog CRUD for admin-managed reference data.
const CATALOGS: Record<string, any> = { 'insurance-plans': 'insurancePlan', 'donation-centers': 'donationCenter', articles: 'healthArticle' };
export async function catalogList(req: Request, res: Response) {
  const m = CATALOGS[req.params.kind]; if (!m) throw ApiError.notFound('Unknown catalog');
  res.json(await (prisma as any)[m].findMany({ take: 500 }));
}
export async function catalogUpsert(req: Request, res: Response) {
  const m = CATALOGS[req.params.kind]; if (!m) throw ApiError.notFound('Unknown catalog');
  const { id, ...data } = req.body || {};
  if (data.monthlyPremium !== undefined) data.monthlyPremium = num(data.monthlyPremium);
  const row = id ? await (prisma as any)[m].update({ where: { id }, data }) : await (prisma as any)[m].create({ data });
  await audit(req, 'CATALOG_UPSERT', m, row.id);
  res.json(row);
}
export async function catalogDelete(req: Request, res: Response) {
  const m = CATALOGS[req.params.kind]; if (!m) throw ApiError.notFound('Unknown catalog');
  await (prisma as any)[m].delete({ where: { id: req.params.id } });
  await audit(req, 'CATALOG_DELETE', m, req.params.id);
  res.json({ ok: true });
}
export async function setRate(req: Request, res: Response) {
  const code = String(req.body.code || '').toUpperCase(); const perNgn = num(req.body.perNgn);
  if (code.length !== 3 || !perNgn || perNgn <= 0) throw ApiError.badRequest('Provide code and perNgn');
  res.json(await prisma.currencyRate.upsert({ where: { code }, create: { code, perNgn }, update: { perNgn } }));
}
export async function listTickets(req: Request, res: Response) {
  // Newest activity first, so a new message on an older chat comes to the top instead of being buried.
  const rows = await prisma.supportTicket.findMany({ where: req.query.status ? { status: String(req.query.status) } : {}, orderBy: [{ lastMessageAt: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }], take: 200 });
  // Privacy requests carry the legal deadline (30 days to resolve), so staff can see what is due.
  res.json(rows.map((t) => (t.category === 'privacy' && t.status !== 'closed' ? { ...t, dueAt: new Date(t.createdAt.getTime() + 30 * 86400_000) } : t)));
}
export async function replyTicket(req: Request, res: Response) {
  const t = await prisma.supportTicket.update({ where: { id: req.params.id }, data: { adminReply: str(req.body.reply, 5000), repliedById: uid(req), repliedAt: new Date(), status: req.body.close ? 'closed' : 'answered', closedAt: req.body.close ? new Date() : undefined } });
  if (t.userId) await notify(t.userId, 'system', 'Support replied', (t.adminReply || '').slice(0, 140), { email: true, data: { ticketId: t.id } });
  res.json(t);
}

/** GET /api/admin-ops/kyc/:id - one verification with the submitted form and documents (in-app submissions). */
export async function kycDetail(req: Request, res: Response) {
  const k = await prisma.kycVerification.findUnique({ where: { id: req.params.id }, include: { user: { select: { id: true, name: true, email: true, phone: true, role: true, kycStatus: true, createdAt: true } } } });
  if (!k) throw ApiError.notFound('Verification not found');
  // Didit photo links expire, so fetch the decision again for fresh ones (falls back to the stored copy)
  let decision: any = k.decision;
  if (k.provider !== 'manual' && k.sessionId && DIDIT_CONFIGURED()) decision = (await getDecision(k.sessionId).catch(() => null)) || decision;
  res.json({ ...k, form: k.provider === 'manual' ? (k.decision as any)?.form || null : null, decision: k.provider === 'manual' ? undefined : decision,
    files: k.provider === 'manual' ? (k.decision as any)?.form?.files || {} : diditImages(decision) });
}
/** Every image/video link in a Didit decision (ID front/back, portrait, selfie, liveness, face match), labelled. */
function diditImages(d: any): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (v: any, path: string) => {
    if (!v || Object.keys(out).length > 30) return;
    if (typeof v === 'string') { if (/^https?:\/\//.test(v) && /image|video|selfie|portrait|front|back|reference|source|target/i.test(path)) out[path] = v; return; }
    if (Array.isArray(v)) return v.forEach((x, i) => walk(x, path + (v.length > 1 ? ' ' + (i + 1) : '')));
    if (typeof v === 'object') for (const [key, val] of Object.entries(v)) walk(val, (path ? path + ' · ' : '') + key.replace(/_/g, ' '));
  };
  walk(d, '');
  return out;
}

/** POST /api/admin-ops/kyc/:id/decide { decision: APPROVED|DECLINED, note } - for in-app submissions. */
export async function kycDecide(req: Request, res: Response) {
  const decision = String(req.body?.decision || '').toUpperCase();
  if (!['APPROVED', 'DECLINED'].includes(decision)) throw ApiError.badRequest('Choose approve or decline');
  const k = await prisma.kycVerification.findUnique({ where: { id: req.params.id } });
  if (!k || k.provider !== 'manual') throw ApiError.notFound('Verification not found');
  if (k.status !== 'In Review') throw ApiError.conflict('This verification was already decided');
  const note = String(req.body?.note || '').slice(0, 500);
  await prisma.kycVerification.update({ where: { id: k.id }, data: { status: decision === 'APPROVED' ? 'Approved' : 'Declined', decision: { ...((k.decision as any) || {}), review: { by: req.user!.userId, at: new Date().toISOString(), decision, note } } as any } });
  const user = await prisma.user.findUnique({ where: { id: k.userId } });
  if (user) {
    const data: any = { kycStatus: decision };
    if (decision === 'APPROVED' && user.role !== 'PATIENT' && user.verificationStatus === 'UNVERIFIED') data.verificationStatus = 'PENDING';
    await prisma.user.update({ where: { id: user.id }, data });
    if (decision === 'APPROVED') await syncProfileFromKyc(user.id, (k.decision as any)?.form, true).catch((e) => console.warn('[kyc] profile sync', e?.message));
    invalidateUserState(user.id);
    await notify(user.id, 'kyc', decision === 'APPROVED' ? 'Identity verified ✅' : 'Identity verification declined',
      decision === 'APPROVED' ? 'Your identity has been verified. All services are unlocked.' : `We could not verify your identity${note ? ': ' + note : ''}. Please submit again with clear photos of a valid ID.`, { email: true });
  }
  await prisma.adminAuditLog.create({ data: { actorId: req.user!.userId, action: 'KYC_' + decision, targetType: 'User', targetId: k.userId, detail: `kyc ${k.id}${note ? ': ' + note : ''}` } }).catch(() => null);
  res.json({ ok: true });
}

/**
 * GET /admin-ops/activity?kind=appointments|orders|emergencies|payments|topups&status=&days=30&open=1
 * The records behind the dashboard tiles, newest first: who, what, status and amount (no clinical notes).
 * Each row names the people involved so the admin can open their account and act (contact, suspend, verify).
 */
export async function activity(req: Request, res: Response) {
  const kind = String(req.query.kind || 'appointments');
  const days = Math.min(365, Math.max(1, Number(req.query.days) || 30));
  const since = new Date(Date.now() - days * 86400_000);
  const status = req.query.status ? String(req.query.status) : '';
  const open = req.query.open === '1';
  const who = (label: string, u?: { id: string; name: string } | null) => (u ? { label, userId: u.id, name: u.name } : null);
  const U = { select: { id: true, name: true } };
  let rows: any[] = [];
  if (kind === 'appointments') {
    const list = await prisma.appointment.findMany({ where: { createdAt: { gte: since }, ...(status ? { status: status as any } : open ? { status: 'PENDING' } : {}) }, orderBy: { createdAt: 'desc' }, take: 200,
      select: { id: true, createdAt: true, scheduledAt: true, status: true, paymentStatus: true, fee: true, patient: { select: { user: U } }, doctor: { select: { specialty: true, user: U } } } });
    rows = list.map((a) => ({ id: a.id, at: a.createdAt, status: a.status, amount: Number(a.fee), detail: `For ${a.scheduledAt.toISOString().slice(0, 16).replace('T', ' ')} • ${a.doctor.specialty || 'Doctor'} • payment ${a.paymentStatus.toLowerCase()}`,
      people: [who('Patient', a.patient.user), who('Doctor', a.doctor.user)].filter(Boolean) }));
  } else if (kind === 'orders') {
    const list = await prisma.pharmacyOrder.findMany({ where: { createdAt: { gte: since }, ...(status ? { status: status as any } : open ? { status: { in: ['PENDING', 'PROCESSING', 'READY', 'OUT_FOR_DELIVERY'] } } : {}) }, orderBy: { createdAt: 'desc' }, take: 200,
      select: { id: true, createdAt: true, status: true, paymentStatus: true, total: true, deliveryMethod: true, items: true, patient: { select: { user: U } }, pharmacy: { select: { pharmacyName: true, user: U } } } });
    rows = list.map((o) => ({ id: o.id, at: o.createdAt, status: o.status, amount: Number(o.total), detail: `${Array.isArray(o.items) ? o.items.length : 0} item(s) • ${o.deliveryMethod.toLowerCase()} • payment ${o.paymentStatus.toLowerCase()}`,
      people: [who('Patient', o.patient.user), who('Pharmacy', o.pharmacy.user)].filter(Boolean) }));
  } else if (kind === 'emergencies') {
    const list = await prisma.emergencyRequest.findMany({ where: { requestedAt: { gte: since }, ...(status ? { status: status as any } : open ? { status: { in: ['REQUESTED', 'ACCEPTED', 'EN_ROUTE'] } } : {}) }, orderBy: { requestedAt: 'desc' }, take: 200,
      select: { id: true, requestedAt: true, status: true, type: true, etaMinutes: true, address: true, patient: { select: { user: U } }, ambulance: { select: { operatorName: true, user: U } } } });
    rows = list.map((e) => ({ id: e.id, at: e.requestedAt, status: e.status, amount: null, detail: `${e.type.toLowerCase()}${e.address ? ' • ' + e.address : ''}${e.etaMinutes ? ' • ETA ' + e.etaMinutes + ' min' : ''}${e.ambulance ? '' : ' • no ambulance yet'}`,
      people: [who('Patient', e.patient.user), who('Ambulance', e.ambulance?.user)].filter(Boolean) }));
  } else if (kind === 'payments') {
    const list = await prisma.payment.findMany({ where: { createdAt: { gte: since }, ...(status ? { status: status as any } : open ? { status: 'PENDING' } : {}) }, orderBy: { createdAt: 'desc' }, take: 200,
      select: { id: true, createdAt: true, status: true, amount: true, method: true, payableType: true, reference: true, payer: U, providerUserId: true } });
    const provs = await prisma.user.findMany({ where: { id: { in: list.map((p) => p.providerUserId).filter(Boolean) as string[] } }, select: { id: true, name: true } });
    rows = list.map((p) => ({ id: p.id, at: p.createdAt, status: p.status, amount: Number(p.amount), detail: `${p.payableType.replace(/_/g, ' ').toLowerCase()} • ${p.method.toLowerCase()} • ref ${p.reference}`,
      people: [who('Payer', p.payer), who('Provider', provs.find((x) => x.id === p.providerUserId))].filter(Boolean) }));
  } else if (kind === 'topups') {
    const list = await prisma.paymentGatewayLog.findMany({ where: { createdAt: { gte: since }, ...(status ? { status } : {}) }, orderBy: { createdAt: 'desc' }, take: 200,
      select: { id: true, createdAt: true, status: true, amount: true, gateway: true, purpose: true, internalRef: true, user: U } });
    rows = list.map((g) => ({ id: g.id, at: g.createdAt, status: g.status, amount: Number(g.amount), detail: `${g.purpose.replace(/_/g, ' ')} • ${g.gateway} • ref ${g.internalRef}`, people: [who('User', g.user)].filter(Boolean) }));
  } else if (kind === 'coins') {                       // unspent reward coins held by users (the liability tile)
    const list = await prisma.creditLedger.findMany({ where: { balance: { gt: 0 } }, orderBy: { balance: 'desc' }, take: 200,
      select: { id: true, updatedAt: true, balance: true, user: { select: { id: true, name: true, role: true } } } });
    rows = list.map((c) => ({ id: c.id, at: c.updatedAt, status: c.user.role, amount: Number(c.balance), detail: 'Unspent reward coins (last change)', people: [who('Holder', c.user)].filter(Boolean) }));
  } else throw ApiError.badRequest('Unknown activity kind');
  res.json({ kind, days, rows });
}

/**
 * POST /admin-ops/nurses/:userId/upgrade { licenseNumber } - a graduate health support worker has received their NMCN
 * licence: after checking the uploaded licence, they become a licensed nurse and can take clinical requests.
 */
export async function upgradeGraduateNurse(req: Request, res: Response) {
  const licenseNumber = str(req.body.licenseNumber, 60);
  if (!licenseNumber) throw ApiError.badRequest('Enter the NMCN licence number');
  const np = await prisma.nurseProfile.findUnique({ where: { userId: req.params.userId } });
  if (!np) throw ApiError.notFound('Nurse not found');
  if (np.tier !== 'GRADUATE') throw ApiError.badRequest('This nurse is already licensed');
  const lic = await prisma.providerDocument.findFirst({ where: { userId: np.userId, type: 'LICENSE', status: { not: 'REJECTED' } } });
  if (!lic) throw ApiError.badRequest('Ask them to upload their NMCN licence under Profile → Verification first');
  await prisma.nurseProfile.update({ where: { id: np.id }, data: { tier: 'LICENSED', licenseNumber, specialty: null } });
  await prisma.providerDocument.update({ where: { id: lic.id }, data: { status: 'APPROVED', reviewedById: uid(req), reviewedAt: new Date() } });
  await audit(req, 'NURSE_LICENSED', 'User', np.userId, licenseNumber);
  await notify(np.userId, 'system', '🎉 You are now a licensed nurse on N-Health', 'Your NMCN licence is verified. You can now accept clinical home-care requests.', { email: true });
  res.json({ ok: true });
}
