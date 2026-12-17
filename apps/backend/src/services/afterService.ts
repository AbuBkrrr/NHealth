import { prisma } from '../config/prisma';
import { notify } from './notify';
import { drName } from './professions';
import { settleCreditPurchase } from './creditSettlement';

/**
 * After-service check-in: when a consultation, nurse visit, lab test or pharmacy order is finished, the patient
 * gets a pop-up asking (1) to rate it and (2) how the bill was paid: in the app, in cash, not yet, or "it didn't
 * happen". Cash answers charge the provider's commission; "didn't happen" and "I paid but it says unpaid" go to an
 * admin. This stops jobs being done off the books and catches payments the app missed.
 */
type Kind = 'APPOINTMENT' | 'NURSE_REQUEST' | 'LAB_TEST' | 'PHARMACY_ORDER';
const WINDOW_DAYS = 14;
const LABEL: Record<Kind, string> = { APPOINTMENT: 'consultation', NURSE_REQUEST: 'nurse visit', LAB_TEST: 'lab test', PHARMACY_ORDER: 'pharmacy order' };

export interface AfterItem { type: Kind; id: string; label: string; provider: string; at: Date; amount: number; needsReview: boolean; payment: 'UNPAID' | 'CASH_UNCONFIRMED' | 'PAID' }

/** Card payments for this bill that are still "pending" here: ask the gateway again (the return or webhook was missed). */
export async function recheckCardPayments(type: string, id: string) {
  const logs = await prisma.paymentGatewayLog.findMany({ where: { status: 'pending', purpose: { in: ['direct_payment', 'booking_deposit'] }, createdAt: { gte: new Date(Date.now() - 30 * 86400_000) } }, select: { internalRef: true, requestPayload: true }, take: 200, orderBy: { createdAt: 'desc' } });
  let settled = 0;
  for (const l of logs) {
    const m: any = l.requestPayload || {};
    if (m.payableType !== type || m.payableId !== id) continue;
    const r = await settleCreditPurchase(l.internalRef).catch(() => null);
    if (r?.ok) settled++;
  }
  return settled;
}

/** Scheduler: card payments left "pending" for 2+ minutes are checked with the gateway (up to 2 days). */
export async function reconcilePendingCardPayments(now = new Date()) {
  const logs = await prisma.paymentGatewayLog.findMany({
    where: { status: 'pending', createdAt: { lt: new Date(now.getTime() - 2 * 60_000), gte: new Date(now.getTime() - 2 * 86400_000) } },
    select: { internalRef: true }, take: 50, orderBy: { createdAt: 'desc' },
  });
  let settled = 0;
  for (const l of logs) if ((await settleCreditPurchase(l.internalRef).catch(() => null))?.ok) settled++;
  return settled;
}

async function paymentState(type: string, id: string): Promise<AfterItem['payment']> {
  const p = await prisma.payment.findFirst({ where: { payableType: type as any, payableId: id, status: { in: ['PENDING', 'CONFIRMED'] } }, orderBy: { createdAt: 'desc' } });
  if (!p) return 'UNPAID';
  if (p.status === 'CONFIRMED' || p.patientAnswer) return 'PAID';
  return p.method === 'CASH' ? 'CASH_UNCONFIRMED' : 'UNPAID';
}

/** Finished services in the last 14 days that still need a review or a payment answer. */
export async function pendingAfterService(userId: string): Promise<AfterItem[]> {
  const pp = await prisma.patientProfile.findUnique({ where: { userId }, select: { id: true } });
  if (!pp) return [];
  const since = new Date(Date.now() - WINDOW_DAYS * 86400_000);
  const older = new Date(Date.now() - 2 * WINDOW_DAYS * 86400_000); // no 'updated' time on these: booked in the last 4 weeks
  const [appts, nurses, labs, orders] = await Promise.all([
    prisma.appointment.findMany({ where: { patientId: pp.id, status: 'COMPLETED', updatedAt: { gte: since } }, include: { doctor: { include: { user: { select: { name: true } } } } }, take: 20 }),
    prisma.nurseRequest.findMany({ where: { patientId: pp.id, status: 'COMPLETED', createdAt: { gte: older } }, include: { nurse: { include: { user: { select: { name: true } } } } }, take: 20 }),
    prisma.labTest.findMany({ where: { patientId: pp.id, status: 'COMPLETED', createdAt: { gte: older } }, include: { lab: true }, take: 20 }),
    prisma.pharmacyOrder.findMany({ where: { patientId: pp.id, status: 'DELIVERED', updatedAt: { gte: since } }, include: { pharmacy: true }, take: 20 }),
  ]);
  const rows: { type: Kind; id: string; provider: string; at: Date }[] = [
    ...appts.map((a) => ({ type: 'APPOINTMENT' as Kind, id: a.id, provider: drName(a.doctor.user.name, a.doctor.profession), at: a.scheduledAt })),
    ...nurses.map((n: any) => ({ type: 'NURSE_REQUEST' as Kind, id: n.id, provider: n.nurse?.user?.name || 'your nurse', at: n.scheduledAt || n.createdAt })),
    ...labs.map((t: any) => ({ type: 'LAB_TEST' as Kind, id: t.id, provider: t.lab.labName, at: t.scheduledAt || t.createdAt })),
    ...orders.map((o: any) => ({ type: 'PHARMACY_ORDER' as Kind, id: o.id, provider: o.pharmacy.pharmacyName, at: o.updatedAt })),
  ];
  if (!rows.length) return [];
  const reviews = await prisma.review.findMany({ where: { authorId: userId, contextId: { in: rows.map((r) => r.id) } }, select: { contextId: true } });
  const reviewed = new Set(reviews.map((r) => r.contextId));
  const { resolvePayable } = await import('../controllers/paymentController');
  const out: AfterItem[] = [];
  for (const r of rows.sort((a, b) => b.at.getTime() - a.at.getTime())) {
    const payment = await paymentState(r.type, r.id);
    const needsReview = !reviewed.has(r.id);
    if (!needsReview && payment === 'PAID') continue;
    const amount = await resolvePayable(r.type, r.id, pp.id).then((x) => x.amount).catch(() => 0);
    // Nothing left to pay and already reviewed: done. Nothing to pay but not reviewed: still ask for the review.
    out.push({ ...r, label: LABEL[r.type], amount, needsReview, payment: payment === 'UNPAID' && amount <= 0 ? 'PAID' : payment });
  }
  return out.filter((x) => x.needsReview || x.payment !== 'PAID');
}

async function tellAdmins(title: string, body: string, data: Record<string, any>) {
  const admins = await prisma.user.findMany({ where: { role: 'ADMIN', isActive: true }, select: { id: true } });
  for (const a of admins) await notify(a.id, 'cash_check', title, body, { data });
}

/**
 * POST /patients/after-service { type, id, paid: 'APP' | 'CASH' | 'NOT_YET' | 'NO_SERVICE', note }
 *  - APP: re-checks the gateway; if still nothing, an admin is told the patient says they paid.
 *  - CASH: records the cash payment on the patient's word (commission charged to the provider).
 *  - NOT_YET: the app offers to pay now.
 *  - NO_SERVICE: opened as a dispute for an admin.
 */
export async function answerAfterService(userId: string, body: any) {
  const type = String(body?.type || '') as Kind, id = String(body?.id || ''), paid = String(body?.paid || ''), note = String(body?.note || '').slice(0, 500);
  const item = (await pendingAfterService(userId)).find((x) => x.type === type && x.id === id);
  if (!item) return { ok: true, status: 'PAID' };
  const who = await prisma.user.findUnique({ where: { id: userId }, select: { name: true } });
  const what = `${item.label} with ${item.provider} (₦${item.amount.toLocaleString()})`;

  if (paid === 'APP') {
    await recheckCardPayments(type, id);
    if ((await paymentState(type, id)) === 'PAID') return { ok: true, status: 'PAID' };
    await tellAdmins('💳 Payment to check', `${who?.name || 'A patient'} says they paid in the app for their ${what}, but no payment is recorded.${note ? ' Note: ' + note : ''}`, { payableType: type, payableId: id, payerId: userId });
    return { ok: true, status: 'CHECKING' };
  }
  if (paid === 'NOT_YET') return { ok: true, status: 'PAY', amount: item.amount };
  if (paid !== 'CASH' && paid !== 'NO_SERVICE') throw Object.assign(new Error('Choose how you paid'), { status: 400 });

  // Cash and "didn't happen" both go through the cash-check flow (patient answer -> commission or admin dispute).
  const { patientAnswer } = await import('./cashChecks');
  let p = await prisma.payment.findFirst({ where: { payableType: type as any, payableId: id, method: 'CASH', status: 'PENDING' } });
  if (!p) {
    const { resolvePayable } = await import('../controllers/paymentController');
    const pp = await prisma.patientProfile.findUnique({ where: { userId }, select: { id: true } });
    const r = await resolvePayable(type, id, pp!.id);
    if (!r.providerUserId) throw Object.assign(new Error('This service has no provider to record'), { status: 400 });
    const { markPaidCash } = await import('./checkout');
    p = await prisma.payment.create({ data: { payerId: userId, payableType: type as any, payableId: id, amount: r.amount, method: 'CASH', providerUserId: r.providerUserId, reference: 'AS-' + Date.now().toString(36).toUpperCase() + '-' + id.slice(0, 6), expiresAt: new Date(Date.now() + 30 * 86400_000) } });
    if (paid === 'CASH') await markPaidCash(type as any, id, 'CASH_DUE').catch(() => null);
  }
  await patientAnswer(p.id, userId, paid === 'CASH', paid === 'NO_SERVICE' ? ('Patient says the service did not happen' + (note ? ': ' + note : '')) : note);
  return { ok: true, status: paid === 'CASH' ? 'PAID' : 'DISPUTE' };
}
