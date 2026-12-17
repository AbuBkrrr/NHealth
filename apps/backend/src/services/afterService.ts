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

/**
 * payment: PAID (confirmed), UNPAID, CASH_UNCONFIRMED (patient says cash, provider hasn't tapped "Received"),
 * DISPUTED (with an admin). blocking: the patient must settle it before using the app (pay or the provider confirms cash).
 */
export interface AfterItem { type: Kind; id: string; label: string; provider: string; providerUserId: string | null; at: Date; amount: number; needsReview: boolean; payment: 'UNPAID' | 'CASH_UNCONFIRMED' | 'PAID' | 'DISPUTED'; blocking: boolean }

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
  if (p.status === 'CONFIRMED') return 'PAID';
  if (p.disputeStatus === 'OPEN' || p.noShowReportedAt) return 'DISPUTED';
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
  const rows: { type: Kind; id: string; provider: string; providerUserId: string | null; at: Date }[] = [
    ...appts.map((a) => ({ type: 'APPOINTMENT' as Kind, id: a.id, provider: drName(a.doctor.user.name, a.doctor.profession), providerUserId: a.doctor.userId, at: a.scheduledAt })),
    ...nurses.map((n: any) => ({ type: 'NURSE_REQUEST' as Kind, id: n.id, provider: n.nurse?.user?.name || 'your nurse', providerUserId: n.nurse?.userId || null, at: n.scheduledAt || n.createdAt })),
    ...labs.map((t: any) => ({ type: 'LAB_TEST' as Kind, id: t.id, provider: t.lab.labName, providerUserId: t.lab.userId, at: t.scheduledAt || t.createdAt })),
    ...orders.map((o: any) => ({ type: 'PHARMACY_ORDER' as Kind, id: o.id, provider: o.pharmacy.pharmacyName, providerUserId: o.pharmacy.userId, at: o.updatedAt })),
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
    const pay = payment === 'UNPAID' && amount <= 0 ? 'PAID' : payment;
    out.push({ ...r, label: LABEL[r.type], amount, needsReview, payment: pay, blocking: pay === 'UNPAID' || pay === 'CASH_UNCONFIRMED' });
  }
  // Bills to settle first, then reviews.
  return out.filter((x) => x.needsReview || x.payment !== 'PAID').sort((a, b) => Number(b.blocking) - Number(a.blocking));
}

async function tellAdmins(title: string, body: string, data: Record<string, any>) {
  const admins = await prisma.user.findMany({ where: { role: 'ADMIN', isActive: true }, select: { id: true } });
  for (const a of admins) await notify(a.id, 'cash_check', title, body, { data });
}

/**
 * POST /patient/after-service { type, id, paid: 'APP' | 'CASH' | 'REMIND' | 'NOT_YET' | 'NO_SERVICE', note }
 *  - APP: re-checks the gateway; if still nothing, an admin is told the patient says they paid.
 *  - CASH: waits for the provider to tap "Received" (they are notified); REMIND nudges them again.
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
  if (paid === 'CASH' || paid === 'REMIND') return cashWaiting(userId, item, who?.name || 'A patient', paid === 'REMIND');
  if (paid !== 'NO_SERVICE') throw Object.assign(new Error('Choose how you paid'), { status: 400 });

  // "Didn't happen" is opened as a cash-check dispute for an admin (no commission until decided).
  const { patientAnswer } = await import('./cashChecks');
  let p = await prisma.payment.findFirst({ where: { payableType: type as any, payableId: id, method: 'CASH', status: 'PENDING' } });
  if (!p) {
    const { resolvePayable } = await import('../controllers/paymentController');
    const pp = await prisma.patientProfile.findUnique({ where: { userId }, select: { id: true } });
    const r = await resolvePayable(type, id, pp!.id);
    if (!r.providerUserId) throw Object.assign(new Error('This service has no provider to record'), { status: 400 });
    p = await prisma.payment.create({ data: { payerId: userId, payableType: type as any, payableId: id, amount: r.amount, method: 'CASH', providerUserId: r.providerUserId, reference: 'AS-' + Date.now().toString(36).toUpperCase() + '-' + id.slice(0, 6), expiresAt: new Date(Date.now() + 30 * 86400_000) } });
  }
  await patientAnswer(p.id, userId, false, 'Patient says the service did not happen' + (note ? ': ' + note : ''));
  return { ok: true, status: 'DISPUTE' };
}

const lastNudge = new Map<string, number>();
/**
 * "I paid cash": the bill stays open until the provider taps "Received" (Earnings -> Cash to collect).
 * The provider is told at once; the patient can remind them (at most every 10 minutes).
 */
async function cashWaiting(userId: string, item: AfterItem, patientName: string, remind: boolean) {
  let p = await prisma.payment.findFirst({ where: { payableType: item.type as any, payableId: item.id, method: 'CASH', status: 'PENDING' } });
  if (!p) {
    if (remind) throw Object.assign(new Error('Tell us how you paid first'), { status: 400 });
    const { resolvePayable } = await import('../controllers/paymentController');
    const pp = await prisma.patientProfile.findUnique({ where: { userId }, select: { id: true } });
    const r = await resolvePayable(item.type, item.id, pp!.id);
    if (!r.providerUserId) throw Object.assign(new Error('This service has no provider to confirm cash'), { status: 400 });
    const { markPaidCash } = await import('./checkout');
    p = await prisma.payment.create({ data: { payerId: userId, payableType: item.type as any, payableId: item.id, amount: r.amount, method: 'CASH', providerUserId: r.providerUserId, reference: 'AS-' + Date.now().toString(36).toUpperCase() + '-' + item.id.slice(0, 6), expiresAt: new Date(Date.now() + 30 * 86400_000) } });
    await markPaidCash(item.type as any, item.id, 'CASH_DUE').catch(() => null);
  }
  const key = p.id;
  if (remind && Date.now() - (lastNudge.get(key) || 0) < 10 * 60_000) return { ok: true, status: 'WAITING', reminded: false };
  lastNudge.set(key, Date.now());
  if (p.providerUserId) await notify(p.providerUserId, 'payment', remind ? '⏰ Please confirm cash received' : '💵 Confirm cash received',
    `${patientName} says they paid you ₦${Number(p.amount).toLocaleString()} in cash for their ${item.label}. Open Earnings → Cash to collect and tap Received.`, { data: { paymentId: p.id } });
  return { ok: true, status: 'WAITING', reminded: remind };
}
