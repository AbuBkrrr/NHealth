import crypto from 'crypto';
import { Request, Response } from 'express';
import { openUploadRef } from '../services/privateFiles';
import { prisma } from '../config/prisma';
import { env } from '../config/env';
import { ApiError } from '../utils/ApiError';
import * as didit from '../services/didit';
import { onKycDecision } from '../services/kyc';

/** GET /api/kyc/status */
export async function kycStatus(req: Request, res: Response) {
  const user = await prisma.user.findUnique({ where: { id: req.user!.userId }, select: { kycStatus: true, verificationStatus: true, verificationNote: true } });
  const sessions = await prisma.kycVerification.findMany({
    where: { userId: req.user!.userId }, orderBy: { createdAt: 'desc' }, take: 5,
    select: { id: true, provider: true, purpose: true, status: true, sessionUrl: true, documentType: true, documentCountry: true, documentLast4: true, fullName: true, createdAt: true, decision: true },
  });
  const reviewNote = (sessions.find((x) => x.provider === 'manual')?.decision as any)?.review?.note || null;
  res.json({ ...user, configured: didit.DIDIT_CONFIGURED(), reviewNote, sessions: sessions.map((x) => ({ ...x, decision: undefined })) });
}

/** POST /api/kyc/session - starts (or resumes) a Didit hosted verification. */
export async function startKyc(req: Request, res: Response) {
  if (!didit.DIDIT_CONFIGURED()) throw ApiError.badRequest('Identity verification is not configured yet. Please try again later.');
  const userId = req.user!.userId;
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) throw ApiError.notFound('User not found');
  if (user.kycStatus === 'APPROVED') return res.json({ status: 'APPROVED' });

  const purpose = req.user!.role === 'PATIENT' ? 'identity' : req.user!.role === 'INSTITUTION' ? 'institution' : 'provider';
  const open = await prisma.kycVerification.findFirst({ where: { userId, status: { in: ['Not Started', 'In Progress'] }, createdAt: { gt: new Date(Date.now() - 23 * 3600_000) } }, orderBy: { createdAt: 'desc' } });
  if (open?.sessionUrl) return res.json({ url: open.sessionUrl, sessionId: open.sessionId, status: open.status });

  const returnUrl = typeof req.body?.returnUrl === 'string' && /^https?:\/\//.test(req.body.returnUrl) ? req.body.returnUrl : env.appUrl + '/?kyc=done';
  const workflowId = purpose === 'identity' ? env.raw.DIDIT_WORKFLOW_ID : env.raw.DIDIT_PROVIDER_WORKFLOW_ID || env.raw.DIDIT_WORKFLOW_ID;
  const s = await didit.createSession({ userId, purpose, callback: returnUrl, workflowId, metadata: { role: req.user!.role } });
  await prisma.kycVerification.create({ data: { userId, purpose, sessionId: s.session_id, sessionUrl: s.url, status: s.status || 'Not Started' } });
  await prisma.user.update({ where: { id: userId }, data: { kycStatus: 'PENDING' } });
  res.status(201).json({ url: s.url, sessionId: s.session_id, status: s.status });
}

/** POST /api/kyc/refresh - polls Didit for the latest decision (fallback if a webhook was missed). */
export async function refreshKyc(req: Request, res: Response) {
  const rec = await prisma.kycVerification.findFirst({ where: { userId: req.user!.userId }, orderBy: { createdAt: 'desc' } });
  if (!rec) throw ApiError.notFound('No verification started');
  if (!didit.DIDIT_CONFIGURED()) return res.json({ status: rec.status });
  const d = await didit.getDecision(rec.sessionId);
  const mapped = await onKycDecision(rec.sessionId, d.status, d, d.vendor_data);
  res.json({ status: d.status, kycStatus: mapped });
}

// ------------------------------------------------------------------ in-app KYC form (reviewed by an N-Health admin)
const ID_TYPES: Record<string, string> = { NIN: 'National ID (NIN slip / card)', PASSPORT: 'International passport', DRIVERS_LICENCE: "Driver's licence", VOTERS_CARD: "Voter's card" };
/** ID type labels used on the profile's "National ID" field. */
const PROFILE_ID_TYPE: Record<string, string> = { NIN: 'NIN', PASSPORT: 'Passport', DRIVERS_LICENCE: "Driver's licence", VOTERS_CARD: "Voter's card" };

/**
 * Copies identity-check details into the person's profile so they never type them twice.
 * overwrite=false (on submit) fills only empty fields; overwrite=true (on approval) uses the verified values.
 */
export async function syncProfileFromKyc(userId: string, form: any, overwrite: boolean) {
  if (!form) return;
  const user = await prisma.user.findUnique({ where: { id: userId }, include: { patientProfile: true } });
  if (!user) return;
  const p: any = user.patientProfile || {};
  const want: any = {
    dateOfBirth: form.dateOfBirth ? new Date(form.dateOfBirth) : undefined,
    gender: form.gender, address: form.address, city: form.city, state: form.state, country: 'Nigeria',
    nationalIdType: PROFILE_ID_TYPE[form.idType], nationalIdLast4: form.idNumber ? String(form.idNumber).slice(-4) : undefined,
  };
  const data: any = {};
  for (const [k, v] of Object.entries(want)) if (v !== undefined && v !== null && v !== '' && (overwrite || p[k] === null || p[k] === undefined || p[k] === '')) data[k] = v;
  if (Object.keys(data).length) await prisma.patientProfile.upsert({ where: { userId }, create: { userId, ...data }, update: data });
  const u: any = {};
  if (form.phone && (overwrite ? !user.phoneVerifiedAt : !user.phone) && form.phone !== user.phone) {
    const taken = await prisma.user.findFirst({ where: { phone: form.phone, NOT: { id: userId } }, select: { id: true } });
    if (!taken) u.phone = form.phone;
  }
  if (overwrite && form.fullName && form.fullName !== user.name) u.name = form.fullName;
  if (Object.keys(u).length) await prisma.user.update({ where: { id: userId }, data: u });
}

/** Fills empty profile fields from identity checks approved before this sync existed (runs once per start, cheap). */
export async function backfillProfilesFromKyc() {
  const recs = await prisma.kycVerification.findMany({ where: { provider: 'manual', status: 'Approved' }, orderBy: { createdAt: 'asc' }, select: { userId: true, decision: true } });
  for (const r of recs) await syncProfileFromKyc(r.userId, (r.decision as any)?.form, false).catch(() => null);
  return recs.length;
}

const strv = (v: any, n = 200) => (v === undefined || v === null || String(v).trim() === '' ? undefined : String(v).trim().slice(0, n));

/**
 * POST /api/kyc/manual - the person fills in their details and uploads their ID (front/back), a selfie
 * and proof of address (all as private uploads). Status becomes IN_REVIEW until an admin decides.
 */
export async function submitManualKyc(req: Request, res: Response) {
  const userId = req.user!.userId;
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) throw ApiError.notFound('User not found');
  if (user.kycStatus === 'APPROVED') throw ApiError.conflict('Your identity is already verified');
  const b = req.body || {};
  const required: [string, string][] = [['fullName', 'Full name as on your ID'], ['dateOfBirth', 'Date of birth'], ['address', 'Home address'], ['state', 'State'], ['idType', 'ID type'], ['idNumber', 'ID number'], ['idFront', 'Photo of the front of your ID'], ['selfie', 'Selfie holding your ID close to your face'], ['proofOfAddress', 'Proof of address']];
  const missing = required.filter(([k]) => !strv(b[k], 600)).map(([, l]) => l);
  if (missing.length) throw ApiError.badRequest('Please add: ' + missing.join(', '));
  if (!ID_TYPES[String(b.idType)]) throw ApiError.badRequest('Choose your ID type');
  const idNumber = String(b.idNumber).replace(/\s+/g, '');
  if (b.idType === 'NIN' && !/^\d{11}$/.test(idNumber)) throw ApiError.badRequest('A NIN has 11 digits');
  const dob = new Date(String(b.dateOfBirth));
  if (isNaN(dob.getTime())) throw ApiError.badRequest('Enter a valid date of birth');
  if (dob > new Date()) throw ApiError.badRequest('Your date of birth is in the future. Check the year.');
  if (new Date().getFullYear() - dob.getFullYear() > 120) throw ApiError.badRequest('Check the year of your date of birth');
  if (['NIN', 'VOTERS_CARD'].includes(String(b.idType))) b.idExpiry = undefined; // these IDs have no expiry date
  if (b.idExpiry && !isNaN(new Date(String(b.idExpiry)).getTime()) && String(b.idExpiry).slice(0, 10) < new Date().toISOString().slice(0, 10)) throw ApiError.badRequest('This ID has expired. Use an ID that is still valid, or leave the expiry date empty if it has none.');
  const files = ['idFront', 'idBack', 'selfie', 'proofOfAddress'].reduce((o: any, k) => { const r = strv(b[k], 2000); if (r) { const u = openUploadRef(r, req.user!.userId); if (!u) throw ApiError.badRequest('Upload the documents again'); o[k] = u; } return o; }, {});
  const form = {
    fullName: strv(b.fullName, 120), dateOfBirth: dob.toISOString().slice(0, 10), gender: strv(b.gender, 20), phone: strv(b.phone, 30) || user.phone,
    address: strv(b.address, 300), city: strv(b.city, 80), state: strv(b.state, 40), lga: strv(b.lga, 80),
    idType: b.idType, idNumber, idExpiry: strv(b.idExpiry, 20), files,
  };
  // Replace an earlier manual submission that is still waiting.
  await prisma.kycVerification.updateMany({ where: { userId, provider: 'manual', status: 'In Review' }, data: { status: 'Abandoned' } });
  const rec = await prisma.kycVerification.create({ data: {
    userId, provider: 'manual', purpose: 'identity', sessionId: 'manual-' + crypto.randomUUID(), status: 'In Review',
    documentType: ID_TYPES[b.idType], documentCountry: 'NG', documentLast4: idNumber.slice(-4), fullName: form.fullName, dateOfBirth: form.dateOfBirth, decision: { form } as any,
  } });
  await prisma.user.update({ where: { id: userId }, data: { kycStatus: 'IN_REVIEW' } });
  await syncProfileFromKyc(userId, form, false).catch((e) => console.warn('[kyc] profile sync', e?.message));
  const admins = await prisma.user.findMany({ where: { role: 'ADMIN', isActive: true }, select: { id: true }, take: 20 });
  const { notify } = await import('../services/notify');
  await Promise.all(admins.map((a) => notify(a.id, 'kyc', '🪪 Identity to review', `${form.fullName} submitted ${ID_TYPES[b.idType]} for verification.`, { data: { kycId: rec.id } }).catch(() => null)));
  res.status(201).json({ id: rec.id, status: 'IN_REVIEW' });
}
