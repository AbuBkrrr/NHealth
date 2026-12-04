import crypto from 'crypto';
import { Prisma } from '@prisma/client';
import { prisma } from '../config/prisma';
import { getFinance } from './settings';
import { notify } from './notify';
import { sendTransfer, gatewayReady, PayoutGateway } from './transfers';
import { payeesFor, SplitPlan } from './splits';
import { coinsText } from './coins';
import { coinCredit } from './coinParts';

type Source = 'APPOINTMENT' | 'PHARMACY_ORDER' | 'LAB_TEST' | 'NURSE_REQUEST' | 'EMERGENCY' | 'POS_SALE';
const round2 = (n: number) => Math.round(n * 100) / 100;

/** Inserts a ledger entry once per (provider, type, source). Returns false if it already existed. */
async function entry(data: Prisma.ProviderLedgerEntryUncheckedCreateInput): Promise<boolean> {
  try { await prisma.providerLedgerEntry.create({ data }); }
  catch (e: any) { if (e?.code === 'P2002') return false; throw e; }
  await syncRequestPause(data.providerUserId).catch((e) => console.error('[pause]', e?.message));
  return true;
}

/**
 * Bolt-style debt limit: a provider who owes more commission from cash jobs than the limit (Admin -> Finance ->
 * cash debt limit) is paused: hidden from search and can't take new requests until the balance is paid or recovered
 * from card payments. Runs after every ledger change; also hourly in case the limit changed.
 */
export async function syncRequestPause(providerUserId: string) {
  const fin = await getFinance();
  const [b, u] = await Promise.all([balanceOf(providerUserId), prisma.user.findUnique({ where: { id: providerUserId }, select: { requestsPausedAt: true } })]);
  if (!u) return;
  const over = b.owed > fin.cashDebtLimit;
  if (over && !u.requestsPausedAt) {
    await prisma.user.update({ where: { id: providerUserId }, data: { requestsPausedAt: new Date() } });
    await notify(providerUserId, 'payment', '⏸️ New requests paused', `You owe ${b.owed.toLocaleString()} in commission from cash jobs, above the ${fin.cashDebtLimit.toLocaleString()} limit. Patients can't find or book you until you pay your balance (Earnings → Pay balance). Card payments you receive also reduce it.`, { email: true });
  } else if (!over && u.requestsPausedAt) {
    await prisma.user.update({ where: { id: providerUserId }, data: { requestsPausedAt: null } });
    await notify(providerUserId, 'payment', '▶️ You are receiving requests again', 'Your commission balance is back under the limit. Patients can find and book you again.');
  }
}
/** Re-checks every provider with a ledger (e.g. after the admin changes the limit). */
export async function syncAllRequestPauses() {
  const ids = await prisma.providerLedgerEntry.groupBy({ by: ['providerUserId'] });
  const paused = await prisma.user.findMany({ where: { requestsPausedAt: { not: null } }, select: { id: true } });
  for (const id of new Set([...ids.map((r) => r.providerUserId), ...paused.map((u) => u.id)])) await syncRequestPause(id).catch(() => null);
}
/** Throws when a provider is paused for unpaid commission (used wherever a new request reaches a provider). */
export async function assertTakingRequests(providerUserId: string, self = false) {
  const u = await prisma.user.findUnique({ where: { id: providerUserId }, select: { requestsPausedAt: true } });
  if (u?.requestsPausedAt) throw Object.assign(new Error(self
    ? 'New requests are paused because you owe commission from cash jobs. Pay your balance in Earnings to start receiving requests again.'
    : 'This provider is not taking new requests right now. Please choose another.'), { status: 409 });
}

/**
 * Card payment for a provider who owes cash commission: their split is reduced by what they owe (up to their whole
 * share) and N-Health keeps that part. When the payment clears, recordDirectSettlement posts it as DEBT_RECOVERED.
 */
export async function recoverDebtFromPlan(plan: SplitPlan): Promise<SplitPlan> {
  const payees = [];
  let recoveredTotal = 0;
  for (const p of plan.payees) {
    if (!p.userId || p.amount <= 0) { payees.push(p); continue; }
    const { owed } = await balanceOf(p.userId);
    const take = round2(Math.min(owed, p.amount));
    if (take <= 0) { payees.push(p); continue; }
    recoveredTotal += take;
    const full = (p as any).fullAmount;
    payees.push({ ...p, amount: round2(p.amount - take), recovered: take, ...(full != null ? { fullAmount: round2(full - take) } : {}) } as any);
  }
  return recoveredTotal ? { ...plan, payees, platformAmount: round2(plan.platformAmount + recoveredTotal) } : plan;
}

/** Is the underlying service finished (earnings only accrue for delivered services)? */
async function completedSource(type: Source, id: string): Promise<{ done: boolean; providerUserId?: string; gross?: number }> {
  switch (type) {
    case 'APPOINTMENT': {
      const a = await prisma.appointment.findUnique({ where: { id }, include: { doctor: { select: { userId: true } } } });
      return { done: a?.status === 'COMPLETED', providerUserId: a?.doctor.userId, gross: a ? Number(a.fee) || undefined : undefined };
    }
    case 'PHARMACY_ORDER': {
      const o = await prisma.pharmacyOrder.findUnique({ where: { id }, include: { pharmacy: { select: { userId: true } } } });
      return { done: o?.status === 'DELIVERED', providerUserId: o?.pharmacy.userId, gross: o ? Number(o.total) : undefined };
    }
    case 'LAB_TEST': {
      const t = await prisma.labTest.findUnique({ where: { id }, include: { lab: { select: { userId: true } } } });
      return { done: t?.status === 'COMPLETED', providerUserId: t?.lab.userId, gross: t ? Number(t.fee) : undefined };
    }
    case 'NURSE_REQUEST': {
      const n = await prisma.nurseRequest.findUnique({ where: { id }, include: { nurse: { select: { userId: true } } } });
      return { done: n?.status === 'COMPLETED', providerUserId: n?.nurse?.userId };
    }
    case 'EMERGENCY': {
      const e = await prisma.emergencyRequest.findUnique({ where: { id }, include: { ambulance: { select: { userId: true } } } });
      return { done: e?.status === 'COMPLETED', providerUserId: e?.ambulance?.userId };
    }
    default:
      return { done: false };
  }
}

/**
 * Posts provider earnings for a completed, paid service. Idempotent - safe to call from every
 * completion and payment-confirmation path.
 *  - IN_APP (coins): +gross EARNING, -commission COMMISSION  → paid out on schedule
 *  - CASH: provider already holds the money → -commission CASH_COMMISSION (debt)
 *  - ESCROW (PayScrow): settled directly to the provider's bank → informational entry only
 */
export async function accrueForSource(type: Source, id: string, opts: { force?: boolean } = {}) {
  const src = await completedSource(type, id);
  // force: the patient confirmed they paid cash (or the job was charged after 48h), even if the provider never closed it.
  if ((!src.done && !opts.force) || !src.providerUserId) return null;
  const payment = await prisma.payment.findFirst({ where: { payableType: type as any, payableId: id, status: 'CONFIRMED' }, orderBy: { createdAt: 'desc' } });
  const escrow = payment ? null : await prisma.escrowTransaction.findFirst({ where: { purposeId: id, status: { in: ['in_escrow', 'completed', 'released'] } } });
  if (!payment && !escrow) return null;
  const fin = await getFinance();
  const rate = fin.commission[type as keyof typeof fin.commission] ?? 0;
  // Reward coins applied to part of the bill: N-Health pays that part, so it counts towards what the patient paid.
  const credit = payment ? await coinCredit(type, id) : 0;
  // Booking deposit paid online (split at payment time): part of the bill, already settled to provider and N-Health.
  const { paidDeposit } = await import('./deposits');
  const dep = payment ? await paidDeposit(type, id) : null;
  const paidTotal = round2(Number(payment?.amount ?? escrow?.amount ?? 0) + credit + (dep?.amount || 0));
  // Appointment payments include the patient booking fee, which is platform revenue - providers earn the consultation fee.
  // Fees carried from the patient's earlier cancellation are N-Health's, not part of the provider's gross.
  const { appliedTotal } = await import('./patientCharges');
  const carried = payment ? await appliedTotal(type, id) : 0;
  const gross = round2(type === 'APPOINTMENT' && src.gross ? src.gross : paidTotal - carried);
  const commission = round2((gross * rate) / 100);
  const base = { providerUserId: src.providerUserId, sourceType: type, sourceId: id, gross, commissionRate: rate };
  const label = type.replace('_', ' ').toLowerCase();

  if (escrow && !payment) {
    const split = (escrow.metadata as any)?.split;
    if (split?.payees) {
      for (const p of split.payees) {
        const b = { ...base, providerUserId: p.userId };
        if (p.direct) await entry({ ...b, type: 'ESCROW_SETTLED', amount: 0, method: 'ESCROW', description: `Escrow-settled ${label} - ${Number(p.amount).toLocaleString()} paid to your bank by PayScrow` });
        else await entry({ ...b, type: 'EARNING', amount: p.amount, method: 'ESCROW', description: `Escrow ${label} - add a bank account for direct settlement` });
      }
      // Platform account wasn't configured, so the provider received the platform's share too.
      if (!split.platformDirect && split.platformAmount > 0) await entry({ ...base, type: 'ESCROW_COMMISSION', amount: -split.platformAmount, method: 'ESCROW', description: `Commission & booking fee on escrow ${label} (paid to you by PayScrow)` });
    } else {
      await entry({ ...base, type: 'ESCROW_SETTLED', amount: 0, method: 'ESCROW', description: `Escrow-settled ${label} (paid to your bank by PayScrow)` });
    }
    return { method: 'ESCROW', gross };
  }
  if (payment!.method === 'CASH') {
    // The provider also collected the patient booking fee (payment amount above their own fee) - that belongs to the platform.
    const collected = round2(Number(payment!.amount));
    // N-Health already took its part of the deposit, so only the rest of the commission/fee is owed.
    const full = round2(commission + Math.max(0, collected + credit + (dep?.amount || 0) - gross));
    const owed = round2(Math.max(0, full - (dep?.platformPart || 0)));
    const fee = round2(full - commission);
    // N-Health pays the part of the bill the patient covered with reward coins.
    if (credit > 0) await entry({ ...base, type: 'COIN_REDEMPTION', amount: credit, method: 'IN_APP', description: `Patient's reward coins on a cash ${label} (paid by N-Health)` });
    if (owed > 0 && await entry({ ...base, type: 'CASH_COMMISSION', amount: -owed, method: 'CASH', description: `Commission on cash ${label} (${rate}%)${fee > 0 ? ` + booking fee ${fee.toLocaleString()}` : ''}` })) {
      await notify(src.providerUserId, 'payment', 'Cash job recorded', `You collected ${collected.toLocaleString()} in cash. ${owed.toLocaleString()} (commission${fee > 0 ? ' + booking fee' : ''}) was deducted from your balance.`);
    }
    return { method: 'CASH', gross, commission: owed };
  }
  // Card payments with split settlement were recorded when the payment cleared (see recordDirectSettlement).
  if (payment!.method === 'CARD') return { method: 'DIRECT', gross };
  const created = await entry({ ...base, type: 'EARNING', amount: gross, method: 'IN_APP', description: `Earning: ${label}` });
  if (commission > 0) await entry({ ...base, type: 'COMMISSION', amount: -commission, method: 'IN_APP', description: `Platform commission (${rate}%)` });
  // The provider's part of the deposit already went to their bank.
  for (const sh of dep?.shares || []) if (sh.amount > 0) await entry({ ...base, providerUserId: sh.userId, type: 'DEPOSIT_RECEIVED', amount: -sh.amount, method: 'DIRECT', description: `Booking deposit already paid to your bank` });
  // Affiliated staff: the institution's share moves from the provider's balance to the institution's.
  const shares = await payeesFor(src.providerUserId, round2(gross - commission));
  const inst = shares.find((x) => x.role === 'INSTITUTION');
  if (inst) {
    await entry({ ...base, type: 'INSTITUTION_SHARE', amount: -inst.amount, method: 'IN_APP', description: 'Institution share' });
    await entry({ ...base, providerUserId: inst.userId, type: 'EARNING', amount: inst.amount, method: 'IN_APP', description: `Staff ${label} earning`, commissionRate: null });
  }
  if (created) await notify(src.providerUserId, 'payment', 'Earning added 💰', `${round2(gross - commission - (inst?.amount || 0)).toLocaleString()} added to your balance for a ${label}.`);
  return { method: 'IN_APP', gross, commission };
}

/**
 * Charges the ambulance base fee when a trip completes: from the patient's coins when they have enough
 * (in-app), otherwise it is recorded as collected in cash by the crew. Then posts earnings.
 */
export async function settleEmergencyTrip(requestId: string) {
  const e = await prisma.emergencyRequest.findUnique({ where: { id: requestId }, include: { ambulance: true, patient: true } });
  if (!e?.ambulance || e.status !== 'COMPLETED') return null;
  const fee = Number(e.ambulance.baseFee || 0);
  const exists = await prisma.payment.findFirst({ where: { payableType: 'EMERGENCY', payableId: e.id, status: 'CONFIRMED' } });
  if (fee > 0 && !exists) {
    const reference = 'EM-' + crypto.randomBytes(5).toString('hex').toUpperCase();
    const ledger = await prisma.creditLedger.findUnique({ where: { userId: e.patient.userId } });
    const inApp = !!ledger && Number(ledger.balance) >= fee;
    if (inApp) {
      const { spendCredits } = await import('./creditsService');
      await spendCredits(e.patient.userId, fee, reference, 'Ambulance trip', { emergencyId: e.id });
    }
    const now = new Date();
    await prisma.payment.create({ data: { payerId: e.patient.userId, payableType: 'EMERGENCY', payableId: e.id, amount: fee, method: inApp ? 'WALLET' : 'CASH', status: 'CONFIRMED', reference, providerUserId: e.ambulance.userId, expiresAt: now, confirmedAt: now } });
    await notify(e.patient.userId, 'payment', 'Ambulance fee', inApp ? `${coinsText(fee)} were paid for your ambulance trip.` : `Please pay the crew ${fee.toLocaleString()} for your ambulance trip.`);
  }
  return accrueForSource('EMERGENCY', e.id);
}

/** POS sale paid with the patient's coins: platform collected the money, pharmacy earns it less commission. */
export async function accruePosCoins(saleId: string, pharmacyUserId: string, total: number) {
  const fin = await getFinance();
  const rate = fin.commission.PHARMACY_ORDER;
  const commission = round2((total * rate) / 100);
  const base = { providerUserId: pharmacyUserId, sourceType: 'POS_SALE', sourceId: saleId, gross: total, commissionRate: rate };
  await entry({ ...base, type: 'EARNING', amount: total, method: 'IN_APP', description: 'POS sale paid with N-Health coins' });
  if (commission > 0) await entry({ ...base, type: 'COMMISSION', amount: -commission, method: 'IN_APP', description: `Platform commission (${rate}%)` });
}

/** Balance breakdown. `available` excludes earnings still inside the hold (dispute) window. */
export async function balanceOf(providerUserId: string) {
  const fin = await getFinance();
  const since = new Date(Date.now() - fin.holdHours * 3600_000);
  const [all, recent, inFlight] = await Promise.all([
    prisma.providerLedgerEntry.aggregate({ where: { providerUserId }, _sum: { amount: true } }),
    prisma.providerLedgerEntry.aggregate({ where: { providerUserId, type: { in: ['EARNING', 'COMMISSION'] }, createdAt: { gt: since } }, _sum: { amount: true } }),
    prisma.payout.aggregate({ where: { providerUserId, status: { in: ['PENDING', 'PROCESSING'] } }, _sum: { amount: true } }),
  ]);
  const balance = round2(Number(all._sum.amount || 0));
  const pending = Math.max(0, round2(Number(recent._sum.amount || 0)));
  const available = round2(Math.max(0, balance - pending));
  return { balance, pending, available, owed: balance < 0 ? round2(-balance) : 0, inFlight: round2(Number(inFlight._sum.amount || 0)) };
}

/** Whether a provider may take another cash job (Bolt blocks cash rides past a debt limit). */
export async function cashAllowed(providerUserId: string) {
  const fin = await getFinance();
  if (!fin.cashEnabled) return { ok: false, reason: 'Cash payments are not available' };
  const b = await balanceOf(providerUserId);
  if (b.owed > fin.cashDebtLimit) return { ok: false, reason: 'This provider can only accept in-app payment right now' };
  return { ok: true };
}

const ref = () => 'nhpo_' + Date.now().toString(36) + '_' + crypto.randomBytes(5).toString('hex');

/**
 * Pays a provider's available balance to their verified primary bank account.
 * Creates the Payout + a PAYOUT ledger debit atomically, then calls the transfer API.
 * A failed transfer is reversed back onto the balance.
 */
export async function payoutProvider(providerUserId: string, opts: { initiatedById?: string; force?: boolean } = {}) {
  const fin = await getFinance();
  const open = await prisma.payout.count({ where: { providerUserId, status: { in: ['PENDING', 'PROCESSING'] } } });
  if (open) return { skipped: 'A payout is already in progress' };
  const b = await balanceOf(providerUserId);
  if (b.available <= 0 || (!opts.force && b.available < fin.minPayout)) return { skipped: `Available balance below minimum payout (${fin.minPayout})` };
  const bank = await prisma.bankAccount.findFirst({ where: { userId: providerUserId, isPrimary: true } });
  if (!bank) return { skipped: 'No payout bank account' };
  const gateway: PayoutGateway | 'manual' = fin.payoutGateway !== 'manual' && gatewayReady(fin.payoutGateway) ? fin.payoutGateway : 'manual';
  const amount = b.available;
  const reference = ref();
  const payout = await prisma.$transaction(async (tx) => {
    const p = await tx.payout.create({ data: { providerUserId, amount, gateway, reference, status: gateway === 'manual' ? 'PENDING' : 'PROCESSING', bankName: bank.bankName, bankCode: bank.bankCode, accountNumber: bank.accountNumber, accountName: bank.verifiedName || bank.accountName, initiatedById: opts.initiatedById } });
    await tx.providerLedgerEntry.create({ data: { providerUserId, type: 'PAYOUT', amount: -amount, method: 'PAYOUT', payoutId: p.id, description: `Payout to ${bank.bankName} ••${bank.accountNumber.slice(-4)}`, createdById: opts.initiatedById } });
    return p;
  });
  if (gateway === 'manual') return { payout };
  const r = await sendTransfer(gateway, { reference, amount, accountNumber: bank.accountNumber, bankCode: bank.bankCode, accountName: bank.verifiedName || bank.accountName, recipientCode: gateway === 'paystack' ? bank.recipientCode : null, reason: 'N-Health earnings payout' });
  if (r.raw?.recipient?.recipient_code && !bank.recipientCode) await prisma.bankAccount.update({ where: { id: bank.id }, data: { recipientCode: r.raw.recipient.recipient_code } }).catch(() => null);
  if (!r.ok) { await markPayout(reference, 'FAILED', r.message); return { payout: { ...payout, status: 'FAILED', failureReason: r.message } }; }
  const upd = await prisma.payout.update({ where: { id: payout.id }, data: { transferCode: r.transferCode } });
  if (r.status === 'PAID') await markPayout(reference, 'PAID');
  return { payout: upd };
}

/** Applies a final transfer status (from webhook, gateway response or admin). Idempotent. */
export async function markPayout(reference: string, status: 'PAID' | 'FAILED' | 'REVERSED', reason?: string) {
  const p = await prisma.payout.findUnique({ where: { reference } });
  if (!p || ['PAID', 'FAILED', 'REVERSED', 'MANUAL'].includes(p.status) && !(p.status === 'PAID' && status === 'REVERSED')) return p;
  const upd = await prisma.payout.update({ where: { id: p.id }, data: { status, failureReason: reason ?? null, paidAt: status === 'PAID' ? new Date() : p.paidAt } });
  if (status === 'FAILED' || status === 'REVERSED') {
    await entry({ providerUserId: p.providerUserId, type: 'PAYOUT_REVERSAL', amount: Number(p.amount), method: 'PAYOUT', sourceType: 'PAYOUT', sourceId: p.id, payoutId: p.id, description: `Payout ${status.toLowerCase()} - returned to balance${reason ? ': ' + reason : ''}` });
    await notify(p.providerUserId, 'payment', 'Payout not completed', `Your payout of ${Number(p.amount).toLocaleString()} could not be completed and is back in your balance.${reason ? ' ' + reason : ''} Check your bank details.`, { email: true });
  } else {
    await notify(p.providerUserId, 'payment', 'Payout sent 🏦', `${Number(p.amount).toLocaleString()} was sent to ${p.bankName} ••${p.accountNumber.slice(-4)}.`, { email: true, whatsapp: true });
  }
  return upd;
}

/** Runs payouts for every provider with an available balance (scheduler / admin "Run payouts"). */
export async function runPayouts(initiatedById?: string) {
  const rows = await prisma.providerLedgerEntry.groupBy({ by: ['providerUserId'], _sum: { amount: true } });
  const results: any[] = [];
  for (const r of rows) {
    if (Number(r._sum.amount || 0) <= 0) continue;
    const out = await payoutProvider(r.providerUserId, { initiatedById }).catch((e) => ({ error: e.message }));
    results.push({ providerUserId: r.providerUserId, ...out });
  }
  return results;
}

/** Records money a provider paid to clear a negative (cash commission) balance. */
export async function recordSettlement(providerUserId: string, amount: number, reference: string) {
  await entry({ providerUserId, type: 'SETTLEMENT', amount, method: 'IN_APP', sourceType: 'SETTLEMENT', sourceId: reference, description: 'Balance settlement payment' });
  await notify(providerUserId, 'payment', 'Balance settled ✅', `Thanks - ${amount.toLocaleString()} was applied to your N-Health balance.`);
}

/** Admin adjustment (bonus, correction, chargeback). */
export async function adjust(providerUserId: string, amount: number, description: string, adminId: string) {
  await prisma.providerLedgerEntry.create({ data: { providerUserId, type: 'ADJUSTMENT', amount, method: 'MANUAL', description, createdById: adminId } });
  await syncRequestPause(providerUserId).catch(() => null);
  await notify(providerUserId, 'payment', 'Balance adjusted', `${amount >= 0 ? '+' : ''}${amount.toLocaleString()} - ${description}`);
}

/**
 * Records a card payment whose shares were settled directly to payees' bank accounts by the gateway split.
 * Payees without a subaccount had their share collected by the platform - that share is credited to their
 * balance and paid out on the normal schedule. Idempotent per payment reference.
 */
export async function recordDirectSettlement(type: string, id: string, plan: SplitPlan, settled: Record<string, boolean>, gateway: string) {
  const label = type.replace('_', ' ').toLowerCase();
  for (const p of plan.payees) {
    if (!p.userId) continue; // the partner NGO (donations) has no earnings ledger
    const base = { providerUserId: p.userId, sourceType: type, sourceId: id, gross: plan.gross, commissionRate: plan.commissionRate };
    // The part of their share the patient covered with reward coins is paid by N-Health into their balance.
    const coinPart = round2(Number((p as any).fullAmount ?? p.amount) - p.amount);
    if (coinPart > 0) await entry({ ...base, type: 'COIN_REDEMPTION', amount: coinPart, method: 'IN_APP', description: `Patient's reward coins on a ${label} (paid by N-Health)` });
    const recovered = Number((p as any).recovered || 0);
    if (recovered > 0 && await entry({ ...base, type: 'DEBT_RECOVERED', amount: recovered, method: 'DIRECT', description: `Cash-job commission recovered from a card payment for a ${label}` })) {
      await notify(p.userId, 'payment', 'Commission balance reduced', `${recovered.toLocaleString()} of the commission you owed from cash jobs was taken from a card payment for a ${label}.`);
    }
    if (p.amount <= 0) continue; // the whole share went to the commission they owed
    if (settled[p.userId]) {
      await entry({ ...base, type: 'DIRECT_SETTLED', amount: 0, method: 'DIRECT', description: `${label} paid by card - ${p.amount.toLocaleString()} settled to your bank by ${gateway}` });
      await notify(p.userId, 'payment', 'Payment received 💳', `${p.amount.toLocaleString()} for a ${label} is being settled to your bank account by ${gateway}.`);
    } else {
      await entry({ ...base, type: 'EARNING', amount: p.amount, method: 'DIRECT', description: `${label} paid by card (net of commission) - add a verified bank account for direct settlement` });
      await notify(p.userId, 'payment', 'Earning added 💰', `${p.amount.toLocaleString()} added to your balance for a ${label}.`);
    }
  }
}

/** Booking deposit cleared: each payee's part was settled straight to their bank by the gateway split. */
export async function recordDepositSettlement(type: string, id: string, shares: { userId: string; amount: number }[], gateway: string) {
  const label = type.replace('_', ' ').toLowerCase();
  for (const s of shares) {
    if (!s.userId || !(s.amount > 0)) continue;
    await entry({ providerUserId: s.userId, type: 'DEPOSIT_SETTLED', amount: 0, method: 'DIRECT', sourceType: type, sourceId: id, gross: s.amount, description: `Booking deposit for a ${label} - ${s.amount.toLocaleString()} settled to your bank by ${gateway}` });
  }
}

/** Provider cancelled a booking the patient had paid a deposit for: N-Health's booking fee is charged to them. */
export async function chargeCancelFee(type: string, id: string, providerUserId: string, amount: number, reason: string) {
  await entry({ providerUserId, type: 'CANCEL_FEE', amount: -amount, method: 'DIRECT', sourceType: type, sourceId: id, description: `N-Health booking fee on a cancelled ${type.replace('_', ' ').toLowerCase()}: ${reason}` });
}

/** Refunded deposit: the provider's part (already in their bank) is taken back from their balance. */
export async function clawbackDeposit(type: string, id: string, shares: { userId: string; amount: number }[], reason: string) {
  for (const s of shares) {
    if (!s.userId || !(s.amount > 0)) continue;
    await entry({ providerUserId: s.userId, type: 'DEPOSIT_CLAWBACK', amount: -s.amount, method: 'DIRECT', sourceType: type, sourceId: id, description: `Deposit refunded to the patient: ${reason}` });
  }
}

/** Reverses earnings for a refunded direct card payment (recovered from future balances where already settled). */
export async function clawbackDirect(type: string, id: string, plan: SplitPlan, reason: string) {
  for (const p of plan.payees) {
    if (!p.userId) continue;
    await entry({ providerUserId: p.userId, type: 'REFUND_CLAWBACK', amount: -p.amount, method: 'DIRECT', sourceType: type, sourceId: id, description: `Refund to patient: ${reason}` });
  }
}

/** Reverses N-Health's coin credit to providers when a bill that was partly paid with coins is cancelled. */
export async function reverseCoinCredit(type: string, id: string, reason: string) {
  const credits = await prisma.providerLedgerEntry.findMany({ where: { type: 'COIN_REDEMPTION', sourceType: type, sourceId: id } });
  for (const c of credits) {
    await entry({ providerUserId: c.providerUserId, type: 'COIN_REDEMPTION_REVERSAL', amount: -Number(c.amount), method: 'IN_APP', sourceType: type, sourceId: id, description: `Cancelled: ${reason}` });
  }
}
