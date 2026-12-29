// KSCHMA console: staff of the state health insurance agency review the claims behind KSCHMA-covered visits that
// desk officers recorded in their state, and look up enrollees. Admins can open it for any state.
import { Request, Response } from 'express';
import { z } from 'zod';
import { prisma } from '../config/prisma';
import { ApiError } from '../utils/ApiError';

const ci = (v: string) => ({ equals: v, mode: 'insensitive' as const });
const DAY = 86400000;
export const CLAIM_STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'QUERIED'] as const;

/** KSCHMA staff always see their own state; admins pick one (default Kano). */
async function kschmaState(req: Request) {
  if (req.user!.role === 'KSCHMA') {
    const u = await prisma.user.findUnique({ where: { id: req.user!.userId }, select: { govState: true } });
    if (!u?.govState) throw ApiError.forbidden('Your account has no state assigned yet. Ask your N-Health administrator.');
    return u.govState;
  }
  return String(req.query.state || 'Kano').trim() || 'Kano';
}

/** Why a claim deserves a closer look. */
function risks(v: { verifiedBy: string; faceMatch: string | null; recordedOffline: boolean; cost: any }, sameDayElsewhere: boolean) {
  const r: string[] = [];
  if (v.verifiedBy === 'NONE') r.push('Identity not confirmed');
  if (v.faceMatch === 'MANUAL') r.push('Face compared by eye');
  if (v.recordedOffline) r.push('Recorded offline');
  if (sameDayElsewhere) r.push('Seen at another facility the same day');
  return r;
}

/** GET /api/kschma/overview?days=30 - claims totals by status, risky claims and facilities with the most claims. */
export async function kschmaOverview(req: Request, res: Response) {
  const state = await kschmaState(req);
  const days = Math.min(Math.max(Number(req.query.days) || 30, 1), 366);
  const since = new Date(Date.now() - days * DAY);
  const claims = await prisma.facilityVisit.findMany({ where: { state: ci(state), kschmaCovered: true, createdAt: { gte: since } }, select: { id: true, facilityId: true, verifiedBy: true, faceMatch: true, recordedOffline: true, claimStatus: true, cost: true }, take: 50000 });
  const by = (s: string) => claims.filter((c) => (c.claimStatus || 'PENDING') === s);
  const sum = (xs: typeof claims) => xs.reduce((a, c) => a + Number(c.cost || 0), 0);
  const fac = new Map<string, { claims: number; value: number; unverified: number }>();
  for (const c of claims) { const f = fac.get(c.facilityId) || { claims: 0, value: 0, unverified: 0 }; f.claims++; f.value += Number(c.cost || 0); if (c.verifiedBy === 'NONE') f.unverified++; fac.set(c.facilityId, f); }
  const names = fac.size ? await prisma.facilityListing.findMany({ where: { id: { in: [...fac.keys()] } }, select: { id: true, name: true, lga: true } }) : [];
  const enrollees = await prisma.registryPatient.count({ where: { state: ci(state), kschmaId: { not: null } } });
  res.json({
    state, days, enrollees,
    totals: Object.fromEntries(CLAIM_STATUSES.map((s) => [s, { count: by(s).length, value: sum(by(s)) }])),
    claims: claims.length, value: sum(claims),
    unverified: claims.filter((c) => c.verifiedBy === 'NONE').length,
    faceByEye: claims.filter((c) => c.faceMatch === 'MANUAL').length,
    offline: claims.filter((c) => c.recordedOffline).length,
    facilities: names.map((n) => ({ ...n, ...fac.get(n.id)! })).sort((a, b) => b.value - a.value).slice(0, 20),
  });
}

/** GET /api/kschma/claims?status=PENDING&q=&days=30 - claims to review, newest first, with their risk notes. */
export async function kschmaClaims(req: Request, res: Response) {
  const state = await kschmaState(req);
  const days = Math.min(Math.max(Number(req.query.days) || 30, 1), 366);
  const where: any = { state: ci(state), kschmaCovered: true, createdAt: { gte: new Date(Date.now() - days * DAY) }, AND: [] };
  const status = String(req.query.status || '');
  if (status === 'PENDING') where.AND.push({ OR: [{ claimStatus: 'PENDING' }, { claimStatus: null }] });
  else if ((CLAIM_STATUSES as readonly string[]).includes(status)) where.claimStatus = status;
  const q = String(req.query.q || '').trim();
  if (q) where.patient = { OR: [{ kschmaId: { contains: q, mode: 'insensitive' } }, { patientNo: q.toUpperCase() }, { name: { contains: q, mode: 'insensitive' } }] };
  if (req.query.risky === '1') where.AND.push({ OR: [{ verifiedBy: 'NONE' }, { faceMatch: 'MANUAL' }, { recordedOffline: true }] });
  const rows = await prisma.facilityVisit.findMany({ where, orderBy: { createdAt: 'desc' }, take: 300, include: { patient: { select: { id: true, name: true, patientNo: true, kschmaId: true, facePhoto: true, sex: true, dateOfBirth: true } } } });
  // same patient seen at another facility on the same day
  const pids = [...new Set(rows.map((r) => r.patientId))];
  const others = pids.length ? await prisma.facilityVisit.findMany({ where: { patientId: { in: pids }, createdAt: { gte: new Date(Date.now() - (days + 1) * DAY) } }, select: { patientId: true, facilityId: true, createdAt: true } }) : [];
  const key = (p: string, d: Date) => p + '|' + d.toISOString().slice(0, 10);
  const facByDay = new Map<string, Set<string>>();
  for (const o of others) { const k = key(o.patientId, o.createdAt); const s = facByDay.get(k) || new Set(); s.add(o.facilityId); facByDay.set(k, s); }
  const fids = [...new Set(rows.map((r) => r.facilityId))];
  const fac = fids.length ? await prisma.facilityListing.findMany({ where: { id: { in: fids } }, select: { id: true, name: true, lga: true } }) : [];
  const fname = new Map(fac.map((f) => [f.id, f]));
  res.json(rows.map((r) => ({
    id: r.id, createdAt: r.createdAt, patient: r.patient, facility: fname.get(r.facilityId) || null, service: r.service, programme: r.programme,
    diagnosis: r.diagnosis, drugs: r.drugs, cost: Number(r.cost || 0), verifiedBy: r.verifiedBy, faceMatch: r.faceMatch, faceScore: r.faceScore,
    recordedOffline: r.recordedOffline, claimStatus: r.claimStatus || 'PENDING', claimNote: r.claimNote, claimReviewedAt: r.claimReviewedAt,
    risks: risks(r, (facByDay.get(key(r.patientId, r.createdAt))?.size || 0) > 1),
  })));
}

const reviewSchema = z.object({ status: z.enum(['APPROVED', 'REJECTED', 'QUERIED', 'PENDING']), note: z.string().trim().max(500).optional() })
  .refine((d) => !['REJECTED', 'QUERIED'].includes(d.status) || (d.note && d.note.length >= 3), { message: 'Say why the claim is rejected or queried', path: ['note'] });

/** PATCH /api/kschma/claims/:id - approve, reject or query a claim. */
export async function kschmaReview(req: Request, res: Response) {
  const state = await kschmaState(req);
  const d = reviewSchema.parse(req.body);
  const v = await prisma.facilityVisit.findFirst({ where: { id: req.params.id, state: ci(state), kschmaCovered: true } });
  if (!v) throw ApiError.notFound('Claim not found');
  const updated = await prisma.facilityVisit.update({ where: { id: v.id }, data: { claimStatus: d.status, claimNote: d.note || null, claimReviewedById: req.user!.userId, claimReviewedAt: new Date() } });
  await prisma.adminAuditLog.create({ data: { actorId: req.user!.userId, action: `KSCHMA_CLAIM_${d.status}`, targetType: 'FacilityVisit', targetId: v.id, detail: d.note } });
  res.json({ id: updated.id, claimStatus: updated.claimStatus, claimNote: updated.claimNote, claimReviewedAt: updated.claimReviewedAt });
}

/** GET /api/kschma/enrollees?q= - registered patients with a KSCHMA number, and their covered visits. */
export async function kschmaEnrollees(req: Request, res: Response) {
  const state = await kschmaState(req);
  const q = String(req.query.q || '').trim();
  if (q.length < 3) return res.json([]);
  const rows = await prisma.registryPatient.findMany({
    where: { state: ci(state), kschmaId: { not: null }, OR: [{ kschmaId: { contains: q, mode: 'insensitive' } }, { patientNo: q.toUpperCase() }, { name: { contains: q, mode: 'insensitive' } }] },
    select: { id: true, name: true, patientNo: true, kschmaId: true, sex: true, dateOfBirth: true, lga: true, facePhoto: true, createdAt: true, visits: { where: { kschmaCovered: true }, orderBy: { createdAt: 'desc' }, take: 10, select: { id: true, createdAt: true, service: true, cost: true, claimStatus: true, verifiedBy: true } } },
    take: 20,
  });
  res.json(rows.map((r) => ({ ...r, visits: r.visits.map((v) => ({ ...v, cost: Number(v.cost || 0), claimStatus: v.claimStatus || 'PENDING' })) })));
}
