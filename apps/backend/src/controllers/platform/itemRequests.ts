// Patients ask a pharmacy or lab for a medicine or test it has not listed. The provider replies whether it can
// supply it (and may add it to its store or catalogue). Providers see the patient's name only, never contacts.
import { Request, Response } from 'express';
import { prisma } from '../../config/prisma';
import { ApiError } from '../../utils/ApiError';
import { notify } from '../../services/notify';
import { str, uid } from './util';

const KIND_ROLE: Record<string, string> = { MEDICINE: 'PHARMACY', TEST: 'LAB' };
const WORD: Record<string, string> = { MEDICINE: 'medicine', TEST: 'test' };

/** POST /api/item-requests { kind: MEDICINE|TEST, profileId, itemName, quantity?, note? } */
export async function createItemRequest(req: Request, res: Response) {
  const kind = String(req.body?.kind || '').toUpperCase();
  if (!KIND_ROLE[kind]) throw ApiError.badRequest('Choose a medicine or a test');
  const itemName = str(req.body?.itemName, 120);
  if (!itemName || itemName.length < 2) throw ApiError.badRequest(`Type the ${WORD[kind]} you need`);
  const profileId = String(req.body?.profileId || '');
  const profile = kind === 'MEDICINE'
    ? await prisma.pharmacyProfile.findUnique({ where: { id: profileId }, select: { userId: true, pharmacyName: true } })
    : await prisma.labProfile.findUnique({ where: { id: profileId }, select: { userId: true, labName: true } });
  const provider = profile ? await prisma.user.findFirst({ where: { id: profile.userId, role: KIND_ROLE[kind] as any, isActive: true, deletedAt: null }, select: { id: true, name: true } }) : null;
  if (!profile || !provider) throw ApiError.notFound(kind === 'MEDICINE' ? 'Pharmacy not found' : 'Lab not found');
  const q = Number(req.body?.quantity);
  const quantity = Number.isInteger(q) && q > 0 && q <= 1000 ? q : null;
  // Asking twice for the same thing while the first is unanswered returns the first.
  const open = await prisma.itemRequest.findFirst({ where: { patientUserId: uid(req), providerUserId: provider.id, status: 'PENDING', itemName: { equals: itemName, mode: 'insensitive' } } });
  if (open) return res.json(open);
  const pending = await prisma.itemRequest.count({ where: { patientUserId: uid(req), status: 'PENDING' } });
  if (pending >= 20) throw ApiError.badRequest('You have 20 requests waiting for an answer. Please wait for replies first.');
  const me = await prisma.user.findUnique({ where: { id: uid(req) }, select: { name: true } });
  const r = await prisma.itemRequest.create({ data: { patientUserId: uid(req), providerUserId: provider.id, kind, itemName, quantity, note: str(req.body?.note, 300) ?? null } });
  await notify(provider.id, 'item-request', kind === 'MEDICINE' ? '💊 A customer is looking for a medicine' : '🔬 A patient is looking for a test',
    `${me?.name || 'A patient'} asked for "${itemName}"${quantity ? ' (' + quantity + ')' : ''}. Let them know if you can supply it.`, { data: { requestId: r.id } });
  res.status(201).json(r);
}

async function names(ids: string[]) {
  const users = await prisma.user.findMany({ where: { id: { in: [...new Set(ids)] } }, select: { id: true, name: true, role: true, pharmacyProfile: { select: { id: true, pharmacyName: true } }, labProfile: { select: { id: true, labName: true } } } });
  return new Map(users.map((u) => [u.id, u]));
}

/** GET /api/item-requests/mine - the patient's requests and replies. */
export async function myItemRequests(req: Request, res: Response) {
  const list = await prisma.itemRequest.findMany({ where: { patientUserId: uid(req) }, orderBy: { createdAt: 'desc' }, take: 100 });
  const who = await names(list.map((r) => r.providerUserId));
  res.json(list.map((r) => {
    const u: any = who.get(r.providerUserId);
    return { ...r, provider: { name: u?.pharmacyProfile?.pharmacyName || u?.labProfile?.labName || u?.name || 'Provider', profileId: u?.pharmacyProfile?.id || u?.labProfile?.id || null } };
  }));
}

/** GET /api/item-requests/incoming - what patients asked this pharmacy or lab for (name only). */
export async function incomingItemRequests(req: Request, res: Response) {
  const list = await prisma.itemRequest.findMany({ where: { providerUserId: uid(req), status: { not: 'CANCELLED' } }, orderBy: [{ status: 'desc' }, { createdAt: 'desc' }], take: 200 });
  const who = await names(list.map((r) => r.patientUserId));
  res.json(list.map((r) => ({ ...r, patient: { name: who.get(r.patientUserId)?.name || 'Patient' } })));
}

/** POST /api/item-requests/:id/respond { available: boolean, reply? } - the provider answers. */
export async function respondItemRequest(req: Request, res: Response) {
  const r = await prisma.itemRequest.findUnique({ where: { id: req.params.id } });
  if (!r || r.providerUserId !== uid(req)) throw ApiError.notFound('Request not found');
  if (r.status !== 'PENDING') throw ApiError.badRequest('This request has already been answered');
  const available = req.body?.available === true;
  const reply = str(req.body?.reply, 300) ?? null;
  const row = await prisma.itemRequest.update({ where: { id: r.id }, data: { status: available ? 'AVAILABLE' : 'UNAVAILABLE', reply, respondedAt: new Date() } });
  const u: any = (await names([r.providerUserId])).get(r.providerUserId);
  const from = u?.pharmacyProfile?.pharmacyName || u?.labProfile?.labName || u?.name || 'The provider';
  await notify(r.patientUserId, 'item-request', available ? `✅ "${r.itemName}" is available` : `"${r.itemName}" is not available`,
    `${from}: ${reply || (available ? (r.kind === 'MEDICINE' ? 'You can now order it from the store.' : 'You can now book it.') : 'Sorry, we cannot supply it at the moment.')}`, { data: { requestId: r.id } });
  res.json(row);
}

/** POST /api/item-requests/:id/cancel - the patient no longer needs it. */
export async function cancelItemRequest(req: Request, res: Response) {
  const r = await prisma.itemRequest.findUnique({ where: { id: req.params.id } });
  if (!r || r.patientUserId !== uid(req)) throw ApiError.notFound('Request not found');
  if (r.status !== 'PENDING') throw ApiError.badRequest('This request has already been answered');
  res.json(await prisma.itemRequest.update({ where: { id: r.id }, data: { status: 'CANCELLED' } }));
}
