import crypto from 'crypto';
import { prisma } from '../config/prisma';
import { env } from '../config/env';
import { ApiError } from '../utils/ApiError';
import { getFinance } from './settings';
import { planFor, Payable, readyForCard, SplitPlan } from './splits';
import { enabledGateways, initialize, refund, Gateway } from './gateways';
import { notify } from './notify';
import { grantRewardCoins } from './coins';

/**
 * Booking deposits: when a patient books an appointment, orders from a pharmacy, books a lab test or has a
 * nurse accept their request, they pay part of the bill (Finance settings → deposit %, default 50%) online
 * within a short window. It shows the patient is serious before a provider spends time on them.
 *
 *  - Split at payment time: N-Health's commission + booking fee come out of the deposit first, the rest goes
 *    straight to the provider's bank. N-Health never holds the provider's money.
 *  - The provider can't confirm, start or complete until it is paid. Unpaid after the window: booking cancelled.
 *  - The balance is paid after the service, by card (split) or cash. Cash commission accounts for the deposit.
 *  - Cancellations and no-shows follow the policy the patient accepts before paying (see closeDeposit):
 *    refunds always go back to the card, never to coins.
 *  - Providers who can't take card payments yet (no verified bank): deposit waived, they are nudged to add one.
 *  - Emergencies are never asked for a deposit: dispatch never waits on payment.
 */
export const DEPOSIT_TYPES = ['APPOINTMENT', 'PHARMACY_ORDER', 'LAB_TEST', 'NURSE_REQUEST'] as const;
const r2 = (n: number) => Math.round(n * 100) / 100;
const label = (t: string) => t.replace('_', ' ').toLowerCase();
const liveGateways = () => enabledGateways().filter((g) => g === 'paystack' || g === 'flutterwave') as Gateway[];
const hasSub = (p: SplitPlan['payees'][number]) => !!(p.bank?.paystackSubaccount || p.bank?.flutterwaveSubaccount);

export const depositFor = (type: string, id: string) => prisma.bookingDeposit.findUnique({ where: { payableType_payableId: { payableType: type, payableId: id } } });

/** Paid deposit for a bill (used to work out the balance and the cash commission). */
export async function paidDeposit(type: string, id: string) {
  const d = await depositFor(type, id);
  if (!d || d.status !== 'PAID') return null;
  const shares: { userId: string; amount: number }[] = ((d.plan as any)?.shares || []);
  return { amount: Number(d.amount), platformPart: Number(d.platformPart), providerPart: Number(d.providerPart), shares };
}

/** Splits the deposit: N-Health's part first (up to its share of the whole bill), the rest across the payees. */
function splitDeposit(plan: SplitPlan, amount: number) {
  const platformPart = r2(Math.min(Math.max(0, plan.platformAmount), amount));
  const providerPart = r2(amount - platformPart);
  const owed = plan.payees.filter((p) => p.amount > 0);
  const sum = owed.reduce((a, b) => a + b.amount, 0);
  let left = providerPart;
  const shares = owed.map((p, i) => {
    const a = i === owed.length - 1 ? r2(left) : r2((providerPart * p.amount) / (sum || 1));
    left = r2(left - a);
    return { userId: p.userId, amount: a, paystack: p.bank?.paystackSubaccount || null, flutterwave: p.bank?.flutterwaveSubaccount || null };
  });
  return { platformPart, providerPart, shares };
}

/** Called right after a booking is created (nurse requests: when a nurse accepts). Returns the deposit to show. */
export async function openDeposit(type: Payable, id: string, patientUserId: string) {
  try {
    if (!(DEPOSIT_TYPES as readonly string[]).includes(type)) return null;
    const existing = await depositFor(type, id);
    if (existing) return existing;
    const fin = await getFinance();
    if (!(fin.depositPercent > 0) || !liveGateways().length) return null;
    let plan = await planFor(type, id, patientUserId).catch(() => null);
    if (!plan) return null; // price not known yet (e.g. lab test without a listed price)
    const amount = r2((plan.total * fin.depositPercent) / 100);
    if (!(amount > 0)) return null;
    // Connect providers whose bank was saved before card payments went live.
    if (plan.payees.some((p) => p.amount > 0 && !hasSub(p))) {
      const accts = await prisma.bankAccount.findMany({ where: { userId: { in: plan.payees.map((p) => p.userId) }, isPrimary: true }, select: { id: true } });
      for (const a of accts) await readyForCard(a.id).catch(() => null);
      plan = await planFor(type, id, patientUserId);
    }
    const ready = plan.payees.every((p) => p.amount <= 0 || hasSub(p));
    const d = await prisma.bookingDeposit.create({ data: {
      payerId: patientUserId, payableType: type, payableId: id, providerUserId: plan.providerUserId || null, amount,
      status: ready ? 'PENDING' : 'WAIVED', note: ready ? null : 'Provider has no verified bank account for card payments yet',
      dueAt: new Date(Date.now() + fin.depositWindowMin * 60_000),
    } });
    if (!ready && plan.providerUserId) {
      await notify(plan.providerUserId, 'payment', 'Add your bank account', `A patient booked you but couldn't pay a deposit because your bank account isn't verified for card payments. Add it in Earnings so bookings are secured with a ${fin.depositPercent}% deposit.`);
    }
    return d;
  } catch (e: any) {
    if (e?.code === 'P2002') return depositFor(type, id);
    console.error('[deposit] open', e?.message);
    return null;
  }
}

/** Providers can't act on a booking whose deposit is still unpaid. */
export async function assertDepositSettled(type: string, id: string) {
  const d = await depositFor(type, id);
  if (d?.status === 'PENDING') throw ApiError.conflict('Waiting for the patient to pay the booking deposit. You will be notified when it is paid.');
}

/** POST /api/booking-deposit { payableType, payableId, gateway, returnUrl } */
export async function startDepositPayment(userId: string, body: any) {
  const type = String(body?.payableType || ''), id = String(body?.payableId || '');
  const d = await depositFor(type, id);
  if (!d || d.payerId !== userId) throw ApiError.notFound('No deposit is due for this booking');
  if (d.status !== 'PENDING') throw ApiError.conflict(d.status === 'PAID' ? 'The deposit is already paid' : 'This deposit can no longer be paid');
  if (d.dueAt < new Date()) throw ApiError.conflict('The time to pay the deposit has passed - please book again');
  if (body?.agree !== true) throw ApiError.badRequest('Please accept the cancellation policy first');
  const live = liveGateways();
  const gateway = (live.includes(body?.gateway) ? body.gateway : live[0]) as Gateway;
  if (!gateway) throw ApiError.badRequest('Card payments are not configured yet');
  const plan = await planFor(type as Payable, id, userId).catch((e) => { throw new ApiError(e.status || 400, e.message); });
  const amount = Number(d.amount);
  const sp = splitDeposit(plan, amount);
  const split = { paystack: [] as { subaccount: string; amount: number }[], flutterwave: [] as { id: string; amount: number }[] };
  for (const s of sp.shares) {
    if (s.amount <= 0) continue;
    const sub = gateway === 'paystack' ? s.paystack : s.flutterwave;
    if (!sub) throw ApiError.conflict('This provider can\'t receive card payments yet. Try again later or choose another provider.');
    if (gateway === 'paystack') split.paystack.push({ subaccount: sub, amount: s.amount }); else split.flutterwave.push({ id: sub, amount: s.amount });
  }
  const user = await prisma.user.findUnique({ where: { id: userId } });
  const internalRef = 'DP-' + Date.now() + '-' + crypto.randomBytes(4).toString('hex').toUpperCase();
  const returnUrl = (typeof body?.returnUrl === 'string' && /^https?:\/\//.test(body.returnUrl) ? body.returnUrl : env.appUrl + '/') + '?paid=' + internalRef;
  const shares = sp.shares.map((s) => ({ userId: s.userId, amount: s.amount }));
  await prisma.bookingDeposit.update({ where: { id: d.id }, data: { agreedAt: new Date(), internalRef, gateway, platformPart: sp.platformPart, providerPart: sp.providerPart, plan: { shares } as any } });
  await prisma.paymentGatewayLog.create({ data: {
    userId, gateway, internalRef, gatewayRef: 'pending', amount, currency: 'NGN', status: 'pending', purpose: 'booking_deposit',
    requestPayload: { depositId: d.id, payableType: type, payableId: id, shares, platformPart: sp.platformPart } as any,
  } });
  const checkout = await initialize(gateway, { reference: internalRef, amount, currency: 'NGN', email: user!.email, name: user!.name, callbackUrl: returnUrl, split, description: 'N-Health booking deposit' });
  return { internalRef, gateway, amount, balanceAfter: r2(plan.total - amount), ...checkout };
}

/** Gateway confirmed the deposit (webhook / verify). */
export async function settleDeposit(depositId: string, gatewayRef: string) {
  const d = await prisma.bookingDeposit.findUnique({ where: { id: depositId } });
  if (!d) return null;
  const claimed = await prisma.bookingDeposit.updateMany({ where: { id: d.id, status: { in: ['PENDING', 'CANCELLED'] } }, data: { status: 'PAID', paidAt: new Date(), gatewayRef } });
  if (!claimed.count) return d;
  const { recordDepositSettlement } = await import('./earnings');
  // The deposit pays N-Health's part first, which includes fees carried from an earlier cancellation.
  await import('./patientCharges').then((m) => m.markChargesPaid(d.payableType, d.payableId));
  const shares: { userId: string; amount: number }[] = ((d.plan as any)?.shares || []);
  await recordDepositSettlement(d.payableType, d.payableId, shares, d.gateway || 'card');
  // Paid after the window closed and the booking was cancelled: give it straight back.
  if (d.status === 'CANCELLED') return closeDeposit(d.payableType, d.payableId, 'SYSTEM', 'paid after the booking was cancelled');
  await notify(d.payerId, 'payment', 'Deposit paid ✅', `Your ${Number(d.amount).toLocaleString()} deposit for your ${label(d.payableType)} is paid. You pay the rest after the service.`, { data: { payableType: d.payableType, payableId: d.payableId } });
  if (d.providerUserId) await notify(d.providerUserId, 'payment', 'Deposit paid - you can go ahead 👍', `The patient paid a ${Number(d.amount).toLocaleString()} deposit for a ${label(d.payableType)}. Your share is being settled to your bank.`, { email: true, data: { payableType: d.payableType, payableId: d.payableId } });
  return prisma.bookingDeposit.findUnique({ where: { id: d.id } });
}

/**
 * Cancellation policy (shown to the patient and accepted before they pay the deposit).
 * N-Health's fee (its commission + booking fee part of the deposit, `platformPart`) is earned on every booking
 * that was started, whoever cancels:
 *  - Patient cancels (any time) or doesn't show up: N-Health's fee is not refunded. Of the provider's part:
 *    cancelled before the provider confirms or `freeCancelHours`+ before the service -> refunded in full;
 *    later, or a no-show -> `lateCancelFeePercent` of it is kept for the provider, the rest refunded.
 *  - Provider declines or cancels (or reports a no-show N-Health finds false): the patient gets the whole deposit
 *    back, plus goodwill coins, and N-Health's fee is charged to the provider's balance instead.
 *  - N-Health cancels (e.g. a deposit paid after the booking expired): full refund, no fee.
 * Refunds always go back to the card the patient paid with (never to coins). Whatever is refunded from the
 * provider's part, which already reached their bank, is deducted from their balance and so from their next payout.
 */
export const GOODWILL_COINS = 20;
export const NO_SHOW_DISPUTE_HOURS = 48;

export async function cancelPolicy() {
  const fin = await getFinance();
  return { freeCancelHours: fin.freeCancelHours, lateCancelFeePercent: fin.lateCancelFeePercent };
}

/** When the service is due (null when the booking has no set time, e.g. pharmacy orders). */
async function serviceAt(type: string, id: string): Promise<Date | null> {
  if (type === 'APPOINTMENT') return (await prisma.appointment.findUnique({ where: { id }, select: { scheduledAt: true } }))?.scheduledAt ?? null;
  if (type === 'LAB_TEST') return (await prisma.labTest.findUnique({ where: { id }, select: { scheduledAt: true } }))?.scheduledAt ?? null;
  if (type === 'NURSE_REQUEST') return (await prisma.nurseRequest.findUnique({ where: { id }, select: { scheduledAt: true } }))?.scheduledAt ?? null;
  return null;
}

type Dep = NonNullable<Awaited<ReturnType<typeof depositFor>>>;

/**
 * Refunds `refundAmt` to the card. `fromProvider` of it is taken back from the provider's balance (their part already
 * reached their bank); `providerFee` charges N-Health's fee to the provider when they caused the cancellation.
 */
async function settleCancelled(d: Dep, o: { refund: number; fromProvider: number; providerFee?: number }, reason: string, patientMsg: string) {
  const amount = Number(d.amount);
  const refundAmt = r2(Math.min(amount, Math.max(0, o.refund)));
  const kept = r2(amount - refundAmt);
  const status = refundAmt <= 0 ? 'KEPT' : kept > 0 ? 'PART_REFUNDED' : 'REFUNDED';
  const claimed = await prisma.bookingDeposit.updateMany({ where: { id: d.id, status: 'PAID' }, data: { status, closedAt: new Date(), note: reason, refundedAmount: refundAmt, feeKept: kept } });
  if (!claimed.count) return d;
  if (refundAmt > 0) {
    try {
      if (d.gateway && d.gatewayRef) await refund(d.gateway as Gateway, d.gatewayRef, refundAmt);
    } catch (e: any) {
      console.error('[deposit] refund failed', d.id, e?.message);
      await prisma.bookingDeposit.update({ where: { id: d.id }, data: { status: 'REFUND_DUE', note: `${reason} - refund failed: ${String(e?.message || e).slice(0, 200)}` } });
      const admins = await prisma.user.findMany({ where: { role: 'ADMIN', isActive: true }, select: { id: true } });
      for (const a of admins) await notify(a.id, 'payment', 'Deposit refund failed', `A ${refundAmt.toLocaleString()} deposit refund (${d.internalRef}) failed. Refund it in the gateway dashboard.`);
    }
  }
  const { clawbackDeposit, chargeCancelFee } = await import('./earnings');
  const providerPart = Number(d.providerPart);
  const back = r2(Math.min(providerPart, Math.max(0, o.fromProvider)));
  if (back > 0 && providerPart > 0) {
    const shares: { userId: string; amount: number }[] = ((d.plan as any)?.shares || []).map((s: any) => ({ userId: s.userId, amount: r2((s.amount * back) / providerPart) }));
    await clawbackDeposit(d.payableType, d.payableId, shares, reason);
  }
  if ((o.providerFee || 0) > 0 && d.providerUserId) await chargeCancelFee(d.payableType, d.payableId, d.providerUserId, r2(o.providerFee!), reason);
  await notify(d.payerId, 'payment', refundAmt > 0 ? 'Deposit refunded 💸' : 'Deposit kept', patientMsg, { email: true, data: { payableType: d.payableType, payableId: d.payableId } });
  return prisma.bookingDeposit.findUnique({ where: { id: d.id } });
}

/** Patient-side cancellation or no-show: N-Health's fee is kept; `pct` % of the provider's part is kept for them. */
function patientSide(d: Dep, pct: number) {
  const providerPart = Number(d.providerPart);
  const refundAmt = r2(providerPart * (1 - pct / 100));
  return { refund: refundAmt, fromProvider: refundAmt, kept: r2(Number(d.amount) - refundAmt) };
}

/** Provider-side cancellation: full refund, N-Health's fee charged to the provider. */
const providerSide = (d: Dep) => ({ refund: Number(d.amount), fromProvider: Number(d.providerPart), providerFee: Number(d.platformPart) });

/** The booking was cancelled. by = who cancelled; providerConfirmed = the provider had accepted it. */
export async function closeDeposit(type: string, id: string, by: 'PATIENT' | 'PATIENT_FREE' | 'PROVIDER' | 'SYSTEM', reason: string, providerConfirmed = false) {
  const { releaseCharges } = await import('./patientCharges');
  const d = await depositFor(type, id);
  // Fees carried from an earlier cancellation go to the next booking unless this one kept N-Health's fee.
  if (!d || d.status !== 'PAID' || by !== 'PATIENT') await releaseCharges(type, id, !!d && d.status === 'PAID');
  if (!d) return null;
  if (d.status === 'PENDING') return prisma.bookingDeposit.update({ where: { id: d.id }, data: { status: 'CANCELLED', closedAt: new Date(), note: reason } });
  if (d.status !== 'PAID') return d;
  const amount = Number(d.amount);
  if (by === 'PATIENT') {
    const pol = await cancelPolicy();
    const at = await serviceAt(type, id);
    const late = providerConfirmed && (!at || at.getTime() - Date.now() < pol.freeCancelHours * 3600_000);
    const p = patientSide(d, late ? pol.lateCancelFeePercent : 0);
    return settleCancelled(d, p, reason, p.refund > 0
      ? `You cancelled, so ${p.kept.toLocaleString()} of your deposit is kept (N-Health booking fee${late ? ' and late-cancellation fee' : ''}, as agreed when booking). ${p.refund.toLocaleString()} is being refunded to your card.`
      : `You cancelled, so your ${amount.toLocaleString()} deposit is kept (booking and cancellation fees, as agreed when booking).`);
  }
  if (by === 'PROVIDER') {
    const r = await settleCancelled(d, providerSide(d), reason, `Your ${amount.toLocaleString()} deposit is being refunded to your card in full (${reason}).`);
    await grantRewardCoins(d.payerId, GOODWILL_COINS, 'deposit_goodwill_' + d.id, 'Sorry your booking was cancelled').catch(() => null);
    if (d.providerUserId && Number(d.platformPart) > 0) await notify(d.providerUserId, 'payment', 'Cancellation fee', `You cancelled a ${label(type)} the patient had paid a deposit for. The patient was refunded in full and N-Health's ${Number(d.platformPart).toLocaleString()} booking fee was charged to your balance.`);
    return r;
  }
  // SYSTEM, or PATIENT_FREE (e.g. a pharmacy order cancelled before dispatch): full refund, no fee.
  return settleCancelled(d, { refund: amount, fromProvider: Number(d.providerPart) }, reason, `Your ${amount.toLocaleString()} deposit is being refunded to your card in full (${reason}).`);
}

/** Puts a booking in CANCELLED (deposit expiry, no-show). */
async function cancelBooking(type: string, id: string, reason: string) {
  if (type === 'APPOINTMENT') await prisma.appointment.updateMany({ where: { id, status: { in: ['PENDING', 'CONFIRMED'] } }, data: { status: 'CANCELLED', cancelReason: reason, cancelledBy: 'SYSTEM' } as any });
  else if (type === 'PHARMACY_ORDER') await cancelOrder(id, reason);
  else if (type === 'LAB_TEST') await prisma.labTest.updateMany({ where: { id, status: 'REQUESTED' }, data: { status: 'CANCELLED' } });
  else if (type === 'NURSE_REQUEST') await prisma.nurseRequest.updateMany({ where: { id, status: { in: ['REQUESTED', 'ACCEPTED'] } }, data: { status: 'CANCELLED' } });
}

/** Provider: "the patient didn't come". The patient can dispute it within 48h; otherwise the late-cancel fee applies. */
export async function reportNoShow(providerUserId: string, type: string, id: string) {
  const d = await depositFor(type, id);
  if (!d || d.providerUserId !== providerUserId) throw ApiError.notFound('No paid deposit for this booking');
  if (d.status !== 'PAID') throw ApiError.conflict('There is no paid deposit to keep for this booking');
  if (d.noShowAt) throw ApiError.conflict('Already reported');
  const at = await serviceAt(type, id);
  if (at && at > new Date()) throw ApiError.conflict('You can report a no-show only after the booked time');
  await prisma.bookingDeposit.update({ where: { id: d.id }, data: { noShowAt: new Date() } });
  const pol = await cancelPolicy();
  const p = patientSide(d, pol.lateCancelFeePercent);
  await notify(d.payerId, 'deposit_noshow', 'The provider says you didn\'t come', `For your ${label(type)}. ${p.kept.toLocaleString()} of your deposit will be kept (booking fee and no-show fee) and ${p.refund.toLocaleString()} refunded to your card. If you did come, tap to tell us within ${NO_SHOW_DISPUTE_HOURS} hours.`, { email: true, data: { payableType: type, payableId: id } });
  return { ok: true };
}

/** Patient: "I did come" - the no-show goes to an admin instead of being charged. */
export async function disputeNoShow(userId: string, type: string, id: string, note: string) {
  const d = await depositFor(type, id);
  if (!d || d.payerId !== userId || !d.noShowAt) throw ApiError.notFound('No no-show to dispute');
  if (d.status !== 'PAID' || d.disputeStatus) throw ApiError.conflict('This has already been settled');
  if (Date.now() - d.noShowAt.getTime() > NO_SHOW_DISPUTE_HOURS * 3600_000) throw ApiError.conflict('The time to dispute has passed - contact support');
  await prisma.bookingDeposit.update({ where: { id: d.id }, data: { disputeStatus: 'OPEN', disputeNote: note || null } });
  const admins = await prisma.user.findMany({ where: { role: 'ADMIN', isActive: true }, select: { id: true } });
  for (const a of admins) await notify(a.id, 'cash_dispute', 'No-show disputed', `A patient says they did attend a ${label(type)} the provider marked as a no-show. Review it in Cash checks.`);
  return { ok: true };
}

/** Applies the no-show fee: booking cancelled, fee kept, the rest refunded to the card. */
async function chargeNoShow(d: Dep, why: string) {
  const pol = await cancelPolicy();
  const p = patientSide(d, pol.lateCancelFeePercent);
  await cancelBooking(d.payableType, d.payableId, 'No-show');
  const r = await settleCancelled(d, p, why, `No-show: ${p.kept.toLocaleString()} of your deposit is kept (N-Health booking fee and no-show fee, as agreed when booking)${p.refund > 0 ? `; ${p.refund.toLocaleString()} is being refunded to your card` : ''}.`);
  if (d.providerUserId) await notify(d.providerUserId, 'payment', 'No-show settled', `The no-show fee for a ${label(d.payableType)} was applied: you keep ${r2(Number(d.providerPart) - p.refund).toLocaleString()} of your deposit share.`);
  return r;
}

/** Scheduler: undisputed no-shows are charged after 48h. */
export async function runNoShows(now = new Date()) {
  const due = await prisma.bookingDeposit.findMany({ where: { status: 'PAID', disputeStatus: null, noShowAt: { lt: new Date(now.getTime() - NO_SHOW_DISPUTE_HOURS * 3600_000) } }, take: 100 });
  for (const d of due) await chargeNoShow(d, 'no-show (not disputed)');
  return due.length;
}

/** Admin: list disputed no-shows. */
export async function listNoShowDisputes(status = 'OPEN') {
  const rows = await prisma.bookingDeposit.findMany({ where: { disputeStatus: status }, orderBy: { noShowAt: 'desc' }, take: 200 });
  const ids = [...new Set(rows.flatMap((r) => [r.payerId, r.providerUserId].filter(Boolean) as string[]))];
  const users = await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, phone: true, email: true, role: true } });
  const u = (id: string | null) => users.find((x) => x.id === id) || null;
  return rows.map((r) => ({ id: r.id, payableType: r.payableType, payableId: r.payableId, amount: Number(r.amount), status: r.status, noShowAt: r.noShowAt, note: r.disputeNote, disputeStatus: r.disputeStatus, patient: u(r.payerId), provider: u(r.providerUserId) }));
}

/** Admin decides a disputed no-show: fee = it was a no-show; otherwise full refund. */
export async function decideNoShow(depositId: string, fee: boolean, note: string) {
  const d = await prisma.bookingDeposit.findUnique({ where: { id: depositId } });
  if (!d || d.disputeStatus !== 'OPEN') throw ApiError.notFound('No open dispute');
  await prisma.bookingDeposit.update({ where: { id: d.id }, data: { disputeStatus: fee ? 'FEE' : 'REFUND', disputeNote: [d.disputeNote, note && 'Admin: ' + note].filter(Boolean).join(' | ') || null } });
  if (fee) return chargeNoShow(d, 'no-show (confirmed by N-Health)');
  await cancelBooking(d.payableType, d.payableId, 'Disputed no-show');
  // The provider's no-show report was wrong: like a provider cancellation, the fee is charged to them.
  return settleCancelled(d, providerSide(d), 'no-show disputed - refunded', `We checked the no-show report and refunded your ${Number(d.amount).toLocaleString()} deposit to your card in full.`);
}

/** Scheduler: bookings whose deposit wasn't paid in time are cancelled. */
export async function expireDeposits(now = new Date()) {
  const due = await prisma.bookingDeposit.findMany({ where: { status: 'PENDING', dueAt: { lt: now } }, take: 200 });
  let n = 0;
  for (const d of due) {
    const ok = await prisma.bookingDeposit.updateMany({ where: { id: d.id, status: 'PENDING' }, data: { status: 'CANCELLED', closedAt: now, note: 'Deposit not paid in time' } });
    if (!ok.count) continue;
    await cancelBooking(d.payableType, d.payableId, 'Deposit not paid in time');
    await import('./patientCharges').then((m) => m.releaseCharges(d.payableType, d.payableId));
    const { returnCoins } = await import('./coinParts');
    await returnCoins(d.payableType, d.payableId, 'booking cancelled').catch(() => null);
    await notify(d.payerId, 'payment', 'Booking cancelled', `Your ${label(d.payableType)} was cancelled because the deposit wasn't paid in time. You can book again.`);
    if (d.providerUserId) await notify(d.providerUserId, 'appointment', 'Booking cancelled', `A ${label(d.payableType)} was cancelled: the patient didn't pay the deposit.`);
    n++;
  }
  return n;
}

async function cancelOrder(orderId: string, reason = 'Deposit not paid in time') {
  const o = await prisma.pharmacyOrder.findUnique({ where: { id: orderId } });
  if (!o || !['PENDING', 'READY'].includes(o.status)) return;
  await prisma.$transaction([
    prisma.pharmacyOrder.update({ where: { id: o.id }, data: { status: 'CANCELLED', declineReason: reason } }),
    ...((o.items as any[]) || []).filter((i) => i.inventoryId).map((i) => prisma.inventory.updateMany({ where: { id: i.inventoryId }, data: { stock: { increment: i.qty } } })),
  ]);
}
