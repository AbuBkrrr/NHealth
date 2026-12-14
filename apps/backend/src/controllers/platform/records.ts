import { Request, Response } from 'express';
import { prisma } from '../../config/prisma';
import { ApiError } from '../../utils/ApiError';
import { notify } from '../../services/notify';
import { str, uid } from './util';

/**
 * Providers don't see patients' contact details or health records (except on emergencies).
 * They ask with "Request health records"; the patient chooses exactly what to share.
 */
export const SHARE_FIELDS: [string, string][] = [
  ['phone', 'Phone number'], ['email', 'Email'], ['address', 'Home address'], ['emergencyContact', 'Emergency contact'],
  ['dateOfBirth', 'Date of birth'], ['gender', 'Gender'], ['bloodType', 'Blood group'], ['genotype', 'Genotype'],
  ['allergies', 'Allergies'], ['bodySize', 'Height and weight'], ['nhisNumber', 'Health insurance (NHIA) number'],
  ['prescriptions', 'Recent prescriptions'], ['labResults', 'Recent lab results'], ['vaccinations', 'Vaccinations'],
];
const KEYS = new Set(SHARE_FIELDS.map(([k]) => k));

/** The chosen items, as they are right now. */
async function collect(userId: string, keys: string[]) {
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { phone: true, email: true, patientProfile: true } });
  const p: any = u?.patientProfile || {};
  const out: Record<string, any> = {};
  for (const k of keys) {
    if (k === 'phone') out.phone = u?.phone || null;
    else if (k === 'email') out.email = u?.email || null;
    else if (k === 'address') out.address = [p.address, p.city, p.state].filter(Boolean).join(', ') || null;
    else if (k === 'emergencyContact') out.emergencyContact = [p.emergencyContact, p.emergencyPhone].filter(Boolean).join(' · ') || null;
    else if (k === 'dateOfBirth') out.dateOfBirth = p.dateOfBirth ? new Date(p.dateOfBirth).toISOString().slice(0, 10) : null;
    else if (k === 'bodySize') out.bodySize = [p.height ? p.height + ' cm' : '', p.weight ? p.weight + ' kg' : ''].filter(Boolean).join(', ') || null;
    else if (k === 'prescriptions') {
      const rx = p.id ? await prisma.prescription.findMany({ where: { patientId: p.id }, orderBy: { issuedAt: 'desc' }, take: 20, select: { issuedAt: true, medications: true, notes: true } }) : [];
      out.prescriptions = rx.map((r) => ({ date: r.issuedAt.toISOString().slice(0, 10), medications: r.medications, notes: r.notes }));
    } else if (k === 'labResults') {
      const lt = p.id ? await prisma.labTest.findMany({ where: { patientId: p.id, result: { isNot: null } }, orderBy: { createdAt: 'desc' }, take: 20, select: { testType: true, createdAt: true, result: { select: { resultData: true } } } }) : [];
      out.labResults = lt.map((t) => ({ test: t.testType, date: t.createdAt.toISOString().slice(0, 10), result: t.result?.resultData ?? null }));
    } else if (k === 'vaccinations') {
      const v = await prisma.vaccination.findMany({ where: { userId, familyMemberId: null }, orderBy: { givenAt: 'desc' }, take: 50, select: { vaccine: true, dose: true, givenAt: true } });
      out.vaccinations = v.map((x) => ({ vaccine: x.vaccine, dose: x.dose, date: x.givenAt ? x.givenAt.toISOString().slice(0, 10) : null }));
    } else out[k] = p[k] ?? null;
  }
  return out;
}

/** POST /api/record-requests { patientUserId, note } - a provider asks a patient for records. */
export async function createRecordRequest(req: Request, res: Response) {
  const patientUserId = String(req.body?.patientUserId || '');
  const patient = await prisma.user.findUnique({ where: { id: patientUserId }, select: { id: true, role: true, deletedAt: true } });
  if (!patient || patient.role !== 'PATIENT' || patient.deletedAt) throw ApiError.notFound('Patient not found');
  const open = await prisma.recordShareRequest.findFirst({ where: { providerId: uid(req), patientUserId, status: 'PENDING' } });
  if (open) return res.json(open);
  const me = await prisma.user.findUnique({ where: { id: uid(req) }, select: { name: true } });
  const r = await prisma.recordShareRequest.create({ data: { providerId: uid(req), patientUserId, note: str(req.body?.note, 500) ?? null } });
  await notify(patientUserId, 'records', '📋 Health records request', `${me?.name || 'A provider'} asks to see some of your health information. You choose what to share.`, { data: { requestId: r.id } });
  res.status(201).json(r);
}

/** GET /api/record-requests/sent - the provider's requests and what each patient shared. */
export async function sentRecordRequests(req: Request, res: Response) {
  const list = await prisma.recordShareRequest.findMany({ where: { providerId: uid(req) }, orderBy: { createdAt: 'desc' }, take: 100, include: { patient: { select: { id: true, name: true, avatarUrl: true } } } });
  res.json({ fields: SHARE_FIELDS, requests: list });
}

/** GET /api/record-requests/incoming - requests a patient has received. */
export async function incomingRecordRequests(req: Request, res: Response) {
  const list = await prisma.recordShareRequest.findMany({ where: { patientUserId: uid(req) }, orderBy: { createdAt: 'desc' }, take: 100, include: { provider: { select: { id: true, name: true, role: true, avatarUrl: true } } } });
  res.json({ fields: SHARE_FIELDS, requests: list.map(({ shared, ...r }) => r) });
}

/** POST /api/record-requests/:id/respond { fields: string[] } or { decline: true } - the patient decides. */
export async function respondRecordRequest(req: Request, res: Response) {
  const r = await prisma.recordShareRequest.findUnique({ where: { id: req.params.id } });
  if (!r || r.patientUserId !== uid(req)) throw ApiError.notFound('Request not found');
  if (r.status !== 'PENDING') throw ApiError.badRequest('You have already answered this request');
  const fields = Array.isArray(req.body?.fields) ? [...new Set((req.body.fields as any[]).map(String).filter((k) => KEYS.has(k)))] : [];
  const decline = req.body?.decline === true || !fields.length;
  const me = await prisma.user.findUnique({ where: { id: uid(req) }, select: { name: true } });
  const row = await prisma.recordShareRequest.update({ where: { id: r.id }, data: decline
    ? { status: 'DECLINED', respondedAt: new Date() }
    : { status: 'SHARED', fields, shared: await collect(uid(req), fields), respondedAt: new Date() } });
  await notify(r.providerId, 'records', decline ? 'Records request declined' : '📋 Health records shared',
    decline ? `${me?.name || 'The patient'} chose not to share records.` : `${me?.name || 'The patient'} shared: ${fields.map((k) => SHARE_FIELDS.find(([x]) => x === k)![1].toLowerCase()).join(', ')}.`, { data: { requestId: r.id } });
  res.json({ ...row, shared: undefined });
}
