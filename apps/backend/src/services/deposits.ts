import crypto from 'crypto';
import { prisma } from '../config/prisma';
import { env } from '../config/env';
import { ApiError } from '../utils/ApiError';
import { getFinance } from './settings';
import { planFor, Payable, readyForCard, SplitPlan } from './splits';
import { enabledGateways, initialize, refund, Gateway } from './gateways';
import { notify } from './notify';

/**
 * Booking deposits: when a patient books an appointment, orders from a pharmacy, books a lab test or has a
 * nurse accept their request, they pay part of the bill (Finance settings → deposit %, default 50%) online
 * within a short window. It shows the patient is serious before a provider spends time on them.
 *
 *  - Split at payment time: N-Health's commission + booking fee come out of the deposit first, the rest goes
 *    straight to the provider's bank. N-Health never holds the provider's money.
 *  - The provider can't confirm, start or complete until it is paid. Unpaid after the window: booking cancelled.
 *  - The balance is paid after the service, by card (split) or cash. Cash commission accounts for the deposit.
 *  - Provider declines/cancels, or the patient cancels before the provider confirms: deposit refunded.
 *    Patient cancels after the provider confirmed: the deposit is kept (cancellation fee).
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
  await prisma.bookingDeposit.update({ where: { id: d.id }, data: { internalRef, gateway, platformPart: sp.platformPart, providerPart: sp.providerPart, plan: { shares } as any } });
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
  const shares: { userId: string; amount: number }[] = ((d.plan as any)?.shares || []);
  await recordDepositSettlement(d.payableType, d.payableId, shares, d.gateway || 'card');
  // Paid after the window closed and the booking was cancelled: give it straight back.
  if (d.status === 'CANCELLED') return closeDeposit(d.payableType, d.payableId, 'SYSTEM', 'paid after the booking was cancelled');
  await notify(d.payerId, 'payment', 'Deposit paid ✅', `Your ${Number(d.amount).toLocaleString()} deposit for your ${label(d.payableType)} is paid. You pay the rest after the service.`, { data: { payableType: d.payableType, payableId: d.payableId } });
  if (d.providerUserId) await notify(d.providerUserId, 'payment', 'Deposit paid - you can go ahead 👍', `The patient paid a ${Number(d.amount).toLocaleString()} deposit for a ${label(d.payableType)}. Your share is being settled to your bank.`, { email: true, data: { payableType: d.payableType, payableId: d.payableId } });
  return prisma.bookingDeposit.findUnique({ where: { id: d.id } });
}

/**
 * The booking was cancelled. by = who cancelled. Patient cancelling after the provider confirmed keeps the
 * deposit with the provider and N-Health (cancellation fee); every other case refunds it in full.
 */
export async function closeDeposit(type: string, id: string, by: 'PATIENT' | 'PROVIDER' | 'SYSTEM', reason: string, providerConfirmed = false) {
  const d = await depositFor(type, id);
  if (!d) return null;
  if (d.status === 'PENDING') return prisma.bookingDeposit.update({ where: { id: d.id }, data: { status: 'CANCELLED', closedAt: new Date(), note: reason } });
  if (d.status !== 'PAID') return d;
  if (by === 'PATIENT' && providerConfirmed) {
    await notify(d.payerId, 'payment', 'Deposit kept', `You cancelled after the provider confirmed, so your ${Number(d.amount).toLocaleString()} deposit is kept as a cancellation fee.`);
    return prisma.bookingDeposit.update({ where: { id: d.id }, data: { status: 'KEPT', closedAt: new Date(), note: reason } });
  }
  const claimed = await prisma.bookingDeposit.updateMany({ where: { id: d.id, status: 'PAID' }, data: { status: 'REFUNDED', closedAt: new Date(), note: reason } });
  if (!claimed.count) return d;
  try {
    if (d.gateway && d.gatewayRef) await refund(d.gateway as Gateway, d.gatewayRef, Number(d.amount));
  } catch (e: any) {
    console.error('[deposit] refund failed', d.id, e?.message);
    await prisma.bookingDeposit.update({ where: { id: d.id }, data: { status: 'REFUND_DUE', note: `${reason} - refund failed: ${String(e?.message || e).slice(0, 200)}` } });
    const admins = await prisma.user.findMany({ where: { role: { in: ['ADMIN', 'SUPER_ADMIN'] as any } }, select: { id: true } });
    for (const a of admins) await notify(a.id, 'payment', 'Deposit refund failed', `A ${Number(d.amount).toLocaleString()} deposit (${d.internalRef}) could not be refunded automatically. Refund it in the gateway dashboard.`);
  }
  // The provider's share already reached their bank: it is taken back from their balance.
  const { clawbackDeposit } = await import('./earnings');
  await clawbackDeposit(type, id, ((d.plan as any)?.shares || []), reason);
  await notify(d.payerId, 'payment', 'Deposit refunded 💸', `Your ${Number(d.amount).toLocaleString()} deposit is being refunded to your card (${reason}).`, { email: true });
  return prisma.bookingDeposit.findUnique({ where: { id: d.id } });
}

/** Scheduler: bookings whose deposit wasn't paid in time are cancelled. */
export async function expireDeposits(now = new Date()) {
  const due = await prisma.bookingDeposit.findMany({ where: { status: 'PENDING', dueAt: { lt: now } }, take: 200 });
  let n = 0;
  for (const d of due) {
    const ok = await prisma.bookingDeposit.updateMany({ where: { id: d.id, status: 'PENDING' }, data: { status: 'CANCELLED', closedAt: now, note: 'Deposit not paid in time' } });
    if (!ok.count) continue;
    const where = { id: d.payableId };
    if (d.payableType === 'APPOINTMENT') await prisma.appointment.updateMany({ where: { ...where, status: { in: ['PENDING', 'CONFIRMED'] } }, data: { status: 'CANCELLED', cancelReason: 'Deposit not paid in time', cancelledBy: 'SYSTEM' } as any });
    else if (d.payableType === 'PHARMACY_ORDER') await cancelOrder(d.payableId);
    else if (d.payableType === 'LAB_TEST') await prisma.labTest.updateMany({ where: { ...where, status: 'REQUESTED' }, data: { status: 'CANCELLED' } });
    else if (d.payableType === 'NURSE_REQUEST') await prisma.nurseRequest.updateMany({ where: { ...where, status: { in: ['REQUESTED', 'ACCEPTED'] } }, data: { status: 'CANCELLED' } });
    const { returnCoins } = await import('./coinParts');
    await returnCoins(d.payableType, d.payableId, 'booking cancelled').catch(() => null);
    await notify(d.payerId, 'payment', 'Booking cancelled', `Your ${label(d.payableType)} was cancelled because the deposit wasn't paid in time. You can book again.`);
    if (d.providerUserId) await notify(d.providerUserId, 'appointment', 'Booking cancelled', `A ${label(d.payableType)} was cancelled: the patient didn't pay the deposit.`);
    n++;
  }
  return n;
}

async function cancelOrder(orderId: string) {
  const o = await prisma.pharmacyOrder.findUnique({ where: { id: orderId } });
  if (!o || o.status !== 'PENDING') return;
  await prisma.$transaction([
    prisma.pharmacyOrder.update({ where: { id: o.id }, data: { status: 'CANCELLED', declineReason: 'Deposit not paid in time' } }),
    ...((o.items as any[]) || []).filter((i) => i.inventoryId).map((i) => prisma.inventory.updateMany({ where: { id: i.inventoryId }, data: { stock: { increment: i.qty } } })),
  ]);
}
