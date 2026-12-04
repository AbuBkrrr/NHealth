import { prisma } from '../config/prisma';
import { getOrCreateLedger, purchaseCredits } from './creditsService';
import { verify, Gateway } from './gateways';
import { notify } from './notify';
import { coinsText } from './coins';


/**
 * Credits a pending top-up exactly once, only after the gateway has confirmed the amount.
 * Safe to call from both the browser-return path and the webhook path (idempotent on internalRef).
 */
export async function settleCreditPurchase(internalRef: string, verified?: { amount: number; currency: string; gatewayRef: string; raw?: any }) {
  const log = await prisma.paymentGatewayLog.findUnique({ where: { internalRef } });
  if (!log || !log.userId) return { ok: false, reason: 'unknown_reference' as const };
  if (log.status === 'success') return { ok: true, already: true, log };

  const v = verified ?? (await verify(log.gateway as Gateway, internalRef).then((r) => (r.success ? r : null)).catch(() => null));
  if (!v) return { ok: false, reason: 'not_paid' as const };
  if (v.currency !== log.currency || v.amount + 0.001 < Number(log.amount)) {
    await prisma.paymentGatewayLog.update({ where: { id: log.id }, data: { status: 'failed', responsePayload: (v.raw ?? v) as any } });
    return { ok: false, reason: 'amount_mismatch' as const };
  }

  // Claim the log atomically so concurrent webhook + confirm calls can't both credit.
  const claimed = await prisma.paymentGatewayLog.updateMany({ where: { id: log.id, status: 'pending' }, data: { status: 'processing' } });
  if (claimed.count === 0) return { ok: true, already: true, log };

  // Direct card payment for a service: shares already settled to payees by the gateway split.
  if (log.purpose === 'direct_payment') {
    const meta: any = log.requestPayload || {};
    const { markPaid } = await import('./checkout');
    const { recordDirectSettlement } = await import('./earnings');
    const now = new Date();
    const payment = await prisma.payment.create({ data: {
      payerId: log.userId, payableType: meta.payableType, payableId: meta.payableId, amount: Number(log.amount), method: 'CARD', status: 'CONFIRMED',
      reference: internalRef, providerUserId: meta.plan?.providerUserId ?? null, expiresAt: now, confirmedAt: now,
    } });
    await markPaid(meta.payableType, meta.payableId);
    // Paid in full before the deposit: no deposit needed any more.
    await prisma.bookingDeposit.updateMany({ where: { payableType: meta.payableType, payableId: meta.payableId, status: 'PENDING' }, data: { status: 'WAIVED', note: 'Paid in full', closedAt: now } });
    if (meta.plan) await recordDirectSettlement(meta.payableType, meta.payableId, meta.plan, meta.settled || {}, log.gateway);
    await prisma.paymentGatewayLog.update({ where: { id: log.id }, data: { status: 'success', gatewayRef: v.gatewayRef } });
    await notify(log.userId, 'payment', 'Payment successful ✅', `${Number(log.amount).toLocaleString()} paid for your ${String(meta.payableType).replace('_', ' ').toLowerCase()}.`, { email: true, data: { paymentId: payment.id } });
    return { ok: true, log };
  }

  // Booking deposit (part of the bill paid when booking), split to provider and N-Health by the gateway.
  if (log.purpose === 'booking_deposit') {
    const meta: any = log.requestPayload || {};
    const { settleDeposit } = await import('./deposits');
    await prisma.paymentGatewayLog.update({ where: { id: log.id }, data: { status: 'success', gatewayRef: v.gatewayRef } });
    await settleDeposit(meta.depositId, v.gatewayRef);
    return { ok: true, log };
  }

  // Provider paying off a negative balance (cash commissions) - goes to their earnings ledger, not coins.
  if (log.purpose === 'provider_settlement') {
    const { recordSettlement } = await import('./earnings');
    await recordSettlement(log.userId, Number(log.amount), internalRef);
    await prisma.paymentGatewayLog.update({ where: { id: log.id }, data: { status: 'success', gatewayRef: v.gatewayRef } });
    return { ok: true, log };
  }

  await getOrCreateLedger(log.userId);
  const txn = await purchaseCredits(log.userId, Number(log.amount), internalRef, 'Coins top-up via ' + log.gateway, { gateway: log.gateway, gatewayRef: v.gatewayRef });
  await prisma.paymentGatewayLog.update({ where: { id: log.id }, data: { status: 'success', gatewayRef: v.gatewayRef, responsePayload: (v.raw ?? undefined) as any } });
  await notify(log.userId, 'payment', 'Coins added 💰', `${coinsText(Number(log.amount))} have been added to your balance.`, { email: true, data: { internalRef } });
  // (Invite rewards are given when the invited person confirms their email or phone: see services/coins.ts.)
  return { ok: true, txn, log };
}
