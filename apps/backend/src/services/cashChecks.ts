import { prisma } from '../config/prisma';
import { notify } from './notify';
import { accrueForSource } from './earnings';
import { markPaidCash } from './checkout';
import { grantRewardCoins } from './coins';

/**
 * Cash jobs can't be hidden by a provider who never taps "Received":
 *  1. A couple of hours after the service, the patient is asked "Did you pay ₦X cash to …?" (coins for answering).
 *     "Yes" confirms the payment and charges the commission, whatever the provider did.
 *     "No / it didn't happen" goes to an admin (Admin -> Cash checks).
 *  2. A cash job nobody answered or disputed 48h after the service is treated as done and paid: commission charged.
 *     A provider avoids that only by cancelling it or reporting a no-show.
 */
export const ASK_AFTER_H = 2;
export const AUTO_AFTER_H = 48;
export const ANSWER_COINS = 5;
const H = 3600_000;
type Kind = 'APPOINTMENT' | 'PHARMACY_ORDER' | 'LAB_TEST' | 'NURSE_REQUEST';
const KINDS: Kind[] = ['APPOINTMENT', 'PHARMACY_ORDER', 'LAB_TEST', 'NURSE_REQUEST'];
const LABEL: Record<Kind, string> = { APPOINTMENT: 'appointment', PHARMACY_ORDER: 'pharmacy order', LAB_TEST: 'lab test', NURSE_REQUEST: 'nurse visit' };

/** When the service happened (or was due), whether it was cancelled, and who provided it. */
export async function serviceOf(type: string, id: string): Promise<{ at: Date; cancelled: boolean; provider: string } | null> {
  switch (type) {
    case 'APPOINTMENT': { const a = await prisma.appointment.findUnique({ where: { id }, include: { doctor: { include: { user: { select: { name: true } } } } } }); return a && { at: a.scheduledAt, cancelled: a.status === 'CANCELLED', provider: a.doctor.user.name }; }
    case 'PHARMACY_ORDER': { const o = await prisma.pharmacyOrder.findUnique({ where: { id }, include: { pharmacy: true } }); return o && { at: o.createdAt, cancelled: o.status === 'CANCELLED', provider: o.pharmacy.pharmacyName }; }
    case 'LAB_TEST': { const t = await prisma.labTest.findUnique({ where: { id }, include: { lab: true } }); return t && { at: t.createdAt, cancelled: t.status === 'CANCELLED', provider: t.lab.labName }; }
    case 'NURSE_REQUEST': { const n = await prisma.nurseRequest.findUnique({ where: { id }, include: { nurse: { include: { user: { select: { name: true } } } } } }); return n && { at: n.scheduledAt || n.createdAt, cancelled: n.status === 'CANCELLED', provider: n.nurse?.user.name || 'the nurse' }; }
    default: return null;
  }
}

/** Confirms a cash payment on someone else's word (patient, admin or the 48h rule) and charges the commission. */
async function chargeCash(paymentId: string, how: 'PATIENT' | 'AUTO' | 'ADMIN', byId: string | null) {
  const p = await prisma.payment.findUnique({ where: { id: paymentId } });
  if (!p || p.method !== 'CASH') return false;
  if (p.status === 'PENDING') {
    const { count } = await prisma.payment.updateMany({ where: { id: p.id, status: 'PENDING' }, data: { status: 'CONFIRMED', confirmedAt: new Date(), confirmedById: byId, ...(how === 'AUTO' ? { autoConfirmedAt: new Date() } : {}) } });
    if (!count) return false;
    await markPaidCash(p.payableType as any, p.payableId, 'PAID_CASH').catch(() => null);
  } else if (p.status !== 'CONFIRMED') return false;
  const r = await accrueForSource(p.payableType as any, p.payableId, { force: true });
  if (p.providerUserId && r && how !== 'PATIENT') {
    const label = LABEL[p.payableType as Kind] || 'job';
    await notify(p.providerUserId, 'payment', how === 'AUTO' ? 'Cash job recorded automatically' : 'Cash job recorded by N-Health',
      how === 'AUTO' ? `A cash ${label} (₦${Number(p.amount).toLocaleString()}) was not confirmed, cancelled or reported as a no-show within ${AUTO_AFTER_H}h, so it was recorded as paid and its commission charged. Contact support if this is wrong.`
        : `After checking, N-Health recorded a cash ${label} (₦${Number(p.amount).toLocaleString()}) as paid and charged its commission.`);
  }
  return true;
}

/** Runs from the scheduler: asks patients, then charges jobs nobody answered. Returns what it did. */
export async function runCashChecks(now = new Date()) {
  const open = await prisma.payment.findMany({ where: { method: 'CASH', status: 'PENDING', payableType: { in: KINDS as any } }, take: 500, orderBy: { createdAt: 'asc' } });
  let asked = 0, charged = 0;
  for (const p of open) {
    const s = await serviceOf(p.payableType, p.payableId);
    if (!s) continue;
    if (s.cancelled) { await prisma.payment.update({ where: { id: p.id }, data: { status: 'CANCELLED' } }); continue; }
    const age = (now.getTime() - s.at.getTime()) / H;
    if (age >= ASK_AFTER_H && !p.cashAskedAt && !p.patientAnswer) {
      await prisma.payment.update({ where: { id: p.id }, data: { cashAskedAt: now } });
      await notify(p.payerId, 'cash_check', `Did you pay ₦${Number(p.amount).toLocaleString()} in cash?`, `For your ${LABEL[p.payableType as Kind]} with ${s.provider}. Tap to answer and get ${ANSWER_COINS} reward coins.`, { data: { paymentId: p.id } });
      asked++;
    }
    if (age >= AUTO_AFTER_H && !p.noShowReportedAt && p.patientAnswer !== 'NOT_PAID' && !p.disputeStatus) {
      if (await chargeCash(p.id, 'AUTO', null)) charged++;
    }
  }
  return { asked, charged };
}

/** Patient: POST /payments/:id/cash-answer { paid, note } */
export async function patientAnswer(paymentId: string, userId: string, paid: boolean, note: string) {
  const p = await prisma.payment.findUnique({ where: { id: paymentId } });
  if (!p || p.payerId !== userId || p.method !== 'CASH') throw Object.assign(new Error('Payment not found'), { status: 404 });
  if (p.patientAnswer) throw Object.assign(new Error('You already answered. Thank you!'), { status: 409 });
  if (!['PENDING', 'CONFIRMED'].includes(p.status)) throw Object.assign(new Error('This payment was cancelled'), { status: 409 });
  const s = await serviceOf(p.payableType, p.payableId);
  await prisma.payment.update({ where: { id: p.id }, data: { patientAnswer: paid ? 'PAID' : 'NOT_PAID', patientAnsweredAt: new Date(), ...(paid ? {} : { disputeStatus: 'OPEN', disputeNote: note.slice(0, 500) || null }) } });
  await grantRewardCoins(userId, ANSWER_COINS, 'cashcheck_' + p.id, 'Thanks for confirming a cash payment').catch(() => null);
  if (paid) {
    await chargeCash(p.id, 'PATIENT', null);
    // The patient says they paid but the provider reported a no-show: someone is wrong, so an admin looks at it.
    if (p.noShowReportedAt) await prisma.payment.update({ where: { id: p.id }, data: { disputeStatus: 'OPEN', disputeNote: 'Patient says they paid; provider reported a no-show' } });
  }
  if (!paid || p.noShowReportedAt) {
    const admins = await prisma.user.findMany({ where: { role: 'ADMIN', isActive: true }, select: { id: true } });
    for (const a of admins) await notify(a.id, 'cash_check', '💵 Cash job to check', `A patient ${paid ? 'says they paid' : 'says they did not pay'} ${s ? s.provider : 'a provider'} ₦${Number(p.amount).toLocaleString()} in cash${note ? ': ' + note.slice(0, 120) : ''}.`, { data: { paymentId: p.id } });
  }
  return { ok: true, coins: ANSWER_COINS };
}

/** Provider: POST /payments/:id/no-show - the patient never came, so the job must not be charged. */
export async function reportNoShow(paymentId: string, providerUserId: string) {
  const p = await prisma.payment.findUnique({ where: { id: paymentId } });
  if (!p || p.providerUserId !== providerUserId || p.method !== 'CASH') throw Object.assign(new Error('Payment not found'), { status: 404 });
  if (p.status !== 'PENDING') throw Object.assign(new Error(`This payment is already ${p.status.toLowerCase()}`), { status: 409 });
  await prisma.payment.update({ where: { id: p.id }, data: { noShowReportedAt: new Date(), ...(p.patientAnswer === 'PAID' ? { disputeStatus: 'OPEN', disputeNote: 'Provider reported a no-show; patient says they paid' } : {}) } });
  return { ok: true };
}

/** Admin: open cash disputes. */
export async function listDisputes(status = 'OPEN') {
  const rows = await prisma.payment.findMany({ where: { method: 'CASH', disputeStatus: status }, orderBy: { createdAt: 'desc' }, take: 200, include: { payer: { select: { id: true, name: true, phone: true } } } });
  const provIds = [...new Set(rows.map((r) => r.providerUserId).filter(Boolean))] as string[];
  const provs = await prisma.user.findMany({ where: { id: { in: provIds } }, select: { id: true, name: true, phone: true, role: true } });
  return Promise.all(rows.map(async (r) => ({ id: r.id, kind: LABEL[r.payableType as Kind] || r.payableType, amount: Number(r.amount), status: r.status, patientAnswer: r.patientAnswer, noShow: !!r.noShowReportedAt, note: r.disputeNote, createdAt: r.createdAt,
    service: await serviceOf(r.payableType, r.payableId), patient: r.payer, provider: provs.find((u) => u.id === r.providerUserId) || null })));
}

/** Admin: charge the commission (the job happened and was paid) or close it without charging. */
export async function decideDispute(paymentId: string, charge: boolean, note: string, adminId: string) {
  const p = await prisma.payment.findUnique({ where: { id: paymentId } });
  if (!p || p.disputeStatus !== 'OPEN') throw Object.assign(new Error('This cash job is not waiting for a decision'), { status: 404 });
  if (charge) await chargeCash(p.id, 'ADMIN', adminId);
  else if (p.status === 'PENDING') await prisma.payment.update({ where: { id: p.id }, data: { status: 'CANCELLED' } });
  await prisma.payment.update({ where: { id: p.id }, data: { disputeStatus: charge ? 'CHARGED' : 'CLOSED', disputeNote: [p.disputeNote, note && 'Admin: ' + note].filter(Boolean).join(' | ').slice(0, 1000) } });
  return { ok: true };
}

/**
 * Providers whose cash jobs look like they are dodging commission (last 90 days): jobs only the patient confirmed,
 * jobs charged by the 48h rule, no-shows, patients saying they didn't pay, and the same patient cancelling with them
 * again and again (a sign they moved the deal off N-Health).
 */
export async function cashRisk(days = 90) {
  const since = new Date(Date.now() - days * 24 * H);
  const pays = await prisma.payment.findMany({ where: { method: 'CASH', createdAt: { gte: since }, providerUserId: { not: null } }, select: { providerUserId: true, payerId: true, status: true, confirmedById: true, patientAnswer: true, autoConfirmedAt: true, noShowReportedAt: true } });
  const by = new Map<string, any>();
  for (const p of pays) {
    const r = by.get(p.providerUserId!) || { jobs: 0, recordedByProvider: 0, onlyPatientConfirmed: 0, autoCharged: 0, noShows: 0, patientSaidNotPaid: 0, cancelled: 0, pairs: new Map<string, number>() };
    r.jobs++;
    if (p.status === 'CONFIRMED' && p.confirmedById === p.providerUserId) r.recordedByProvider++;
    if (p.patientAnswer === 'PAID' && p.confirmedById !== p.providerUserId) r.onlyPatientConfirmed++;
    if (p.autoConfirmedAt) r.autoCharged++;
    if (p.noShowReportedAt) r.noShows++;
    if (p.patientAnswer === 'NOT_PAID') r.patientSaidNotPaid++;
    if (p.status === 'CANCELLED') { r.cancelled++; r.pairs.set(p.payerId, (r.pairs.get(p.payerId) || 0) + 1); }
    by.set(p.providerUserId!, r);
  }
  const users = await prisma.user.findMany({ where: { id: { in: [...by.keys()] } }, select: { id: true, name: true, role: true, phone: true, email: true, requestsPausedAt: true, verificationStatus: true } });
  return users.map((u) => {
    const r = by.get(u.id);
    const repeatCancels = [...r.pairs.values()].filter((n: number) => n >= 2).length;
    const score = r.onlyPatientConfirmed * 3 + r.autoCharged * 2 + r.noShows * 2 + repeatCancels * 3 + r.patientSaidNotPaid;
    const unrecorded = r.jobs ? Math.round(((r.onlyPatientConfirmed + r.autoCharged) / r.jobs) * 100) : 0;
    const { pairs, ...counts } = r;
    return { provider: u, ...counts, repeatCancels, unrecordedPct: unrecorded, score, flagged: score >= 6 || (r.jobs >= 4 && unrecorded >= 50) };
  }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score);
}
