import { prisma } from '../config/prisma';
import { env } from '../config/env';
import { http } from './http';
import { getFinance } from './settings';

/**
 * Who gets paid for a service, and how much.
 *
 * A provider's net (gross - platform commission) goes to the provider, unless they are ACTIVE staff of an
 * institution: then `staffSharePercent` of it goes to the institution and the rest to the provider.
 * The platform keeps the commission plus any patient booking fee.
 */
export type Payable = 'APPOINTMENT' | 'PHARMACY_ORDER' | 'LAB_TEST' | 'NURSE_REQUEST' | 'EMERGENCY' | 'DONATION';
const r2 = (n: number) => Math.round(n * 100) / 100;

export interface Payee {
  userId: string;
  role: 'PROVIDER' | 'INSTITUTION';
  amount: number;
  bank?: { bankCode: string; bankName: string; accountNumber: string; accountName: string; paystackSubaccount: string | null; flutterwaveSubaccount: string | null } | null;
}
export interface SplitPlan { total: number; gross: number; commissionRate: number; commission: number; patientFee: number; platformAmount: number; payees: Payee[]; providerUserId: string; coinCredit?: number; depositPaid?: number }

/** Institution an active staff provider belongs to (first ACTIVE affiliation). */
export async function institutionFor(providerUserId: string) {
  const staff = await prisma.institutionStaff.findFirst({ where: { userId: providerUserId, status: 'ACTIVE' }, include: { institution: true }, orderBy: { joinedAt: 'asc' } });
  return staff?.institution ?? null;
}

/** Splits a provider's net between the provider and (if affiliated) their institution. */
export async function payeesFor(providerUserId: string, net: number): Promise<{ userId: string; role: 'PROVIDER' | 'INSTITUTION'; amount: number }[]> {
  const inst = await institutionFor(providerUserId);
  if (!inst || inst.userId === providerUserId || net <= 0) return [{ userId: providerUserId, role: 'PROVIDER', amount: r2(net) }];
  const pct = Math.min(100, Math.max(0, inst.staffSharePercent));
  const instAmt = r2((net * pct) / 100);
  const out: { userId: string; role: 'PROVIDER' | 'INSTITUTION'; amount: number }[] = [];
  if (instAmt > 0) out.push({ userId: inst.userId, role: 'INSTITUTION', amount: instAmt });
  if (r2(net - instAmt) > 0) out.push({ userId: providerUserId, role: 'PROVIDER', amount: r2(net - instAmt) });
  return out;
}

/** Resolves amounts and payees for a patient-owned payable. Amounts come from the database only. */
export async function planFor(type: Payable, id: string, patientUserId: string): Promise<SplitPlan> {
  const p = await prisma.patientProfile.findUnique({ where: { userId: patientUserId } });
  if (!p) throw Object.assign(new Error('Patient profile not found'), { status: 404 });
  let total = 0, gross = 0, providerUserId = '';
  if (type === 'APPOINTMENT') {
    const a = await prisma.appointment.findUnique({ where: { id }, include: { doctor: true } });
    if (!a || a.patientId !== p.id) throw Object.assign(new Error('Appointment not found'), { status: 404 });
    gross = Number(a.fee) || Number(a.doctor.consultationFee);
    total = Number(a.fee) ? Number(a.fee) + Number(a.serviceFee) : gross;
    providerUserId = a.doctor.userId;
  } else if (type === 'PHARMACY_ORDER') {
    const o = await prisma.pharmacyOrder.findUnique({ where: { id }, include: { pharmacy: true } });
    if (!o || o.patientId !== p.id) throw Object.assign(new Error('Order not found'), { status: 404 });
    total = gross = Number(o.total); providerUserId = o.pharmacy.userId;
  } else if (type === 'LAB_TEST') {
    const t = await prisma.labTest.findUnique({ where: { id }, include: { lab: true } });
    if (!t || t.patientId !== p.id) throw Object.assign(new Error('Lab test not found'), { status: 404 });
    total = gross = Number(t.fee); providerUserId = t.lab.userId;
  } else if (type === 'NURSE_REQUEST') {
    const n = await prisma.nurseRequest.findUnique({ where: { id }, include: { nurse: true } });
    if (!n || n.patientId !== p.id) throw Object.assign(new Error('Request not found'), { status: 404 });
    if (!n.nurse) throw Object.assign(new Error('A nurse must accept the request before payment'), { status: 409 });
    total = gross = Number(n.fee) || Number(n.nurse.hourlyRate) * (n.durationHours || 1); providerUserId = n.nurse.userId;
  } else if (type === 'DONATION') {
    // Donations: everything goes to the receiving hospital, N-Health takes nothing.
    const d = await prisma.donation.findUnique({ where: { id } });
    const c = d?.campaignId ? await prisma.donationCampaign.findUnique({ where: { id: d.campaignId }, include: { institution: true } }) : null;
    if (!d || d.patientId !== p.id || d.status !== 'PENDING' || !c) throw Object.assign(new Error('Donation not found'), { status: 404 });
    const rcv = await donationReceiver(c);
    if (!rcv) throw Object.assign(new Error('This campaign has no receiving organisation yet'), { status: 400 });
    const amount = r2(Number(d.amount));
    // userId is empty for the partner NGO (it has no N-Health account): nothing is posted to an earnings ledger.
    const payee: Payee = { userId: rcv.userId || '', role: 'INSTITUTION', amount, bank: { bankCode: '', bankName: rcv.bankName, accountNumber: rcv.accountNumber, accountName: rcv.accountName, paystackSubaccount: rcv.paystackSubaccount, flutterwaveSubaccount: rcv.flutterwaveSubaccount } };
    return { total: amount, gross: amount, commissionRate: 0, commission: 0, patientFee: 0, platformAmount: 0, payees: [payee], providerUserId: rcv.userId || '' };
  } else {
    throw Object.assign(new Error('Direct payment is not available for this item'), { status: 400 });
  }
  if (!(total > 0)) throw Object.assign(new Error('Nothing to pay for this item'), { status: 400 });
  const fin = await getFinance();
  const commissionRate = fin.commission[type] ?? 0;
  const commission = r2((gross * commissionRate) / 100);
  const patientFee = r2(Math.max(0, total - gross));
  const net = r2(gross - commission);
  // Fees the patient owes from an earlier cancellation ride on this bill (N-Health's part).
  const { appliedTotal } = await import('./patientCharges');
  const carried = await appliedTotal(type, id);
  total = r2(total + carried);
  let shares = await payeesFor(providerUserId, net);
  // Reward coins applied to part of the bill: the patient pays less, the provider's card share shrinks by the coin
  // part, and N-Health credits that part to the provider's balance (fullAmount - amount) when the payment clears.
  const { coinCredit } = await import('./coinParts');
  const credit = await coinCredit(type, id);
  if (credit > 0) {
    total = r2(total - credit);
    const factor = net > 0 ? Math.max(0, net - credit) / net : 0;
    shares = shares.map((s) => ({ ...s, fullAmount: s.amount, amount: r2(s.amount * factor) }));
  }
  // Booking deposit already paid (split at the time): only the balance is left, minus each payee's deposit part.
  const { paidDeposit } = await import('./deposits');
  const dep = await paidDeposit(type, id);
  if (dep) {
    total = r2(Math.max(0, total - dep.amount));
    shares = shares.map((s) => {
      const got = dep.shares.filter((x) => x.userId === s.userId).reduce((a, b) => a + b.amount, 0);
      return { ...s, amount: r2(Math.max(0, s.amount - got)) };
    });
  }
  const banks = await prisma.bankAccount.findMany({ where: { userId: { in: shares.map((s) => s.userId) }, isPrimary: true } });
  const payees: Payee[] = shares.map((s) => {
    const b = banks.find((x) => x.userId === s.userId);
    return { ...s, bank: b ? { bankCode: b.bankCode, bankName: b.bankName, accountNumber: b.accountNumber, accountName: b.verifiedName || b.accountName, paystackSubaccount: b.paystackSubaccount, flutterwaveSubaccount: b.flutterwaveSubaccount } : null };
  });
  return { total: r2(total), gross: r2(gross), commissionRate, commission, patientFee, platformAmount: r2(Math.max(0, total - payees.reduce((a, b) => a + b.amount, 0))), payees, providerUserId, coinCredit: credit || undefined, depositPaid: dep?.amount };
}

/** Creates the Paystack / Flutterwave split subaccounts for a saved bank account (idempotent, best-effort). */
/** Creates Paystack / Flutterwave subaccounts for a verified bank account, so card payments settle straight into it. */
export async function createSubaccounts(o: { name: string; bankCode: string; accountNumber: string; email?: string | null; phone?: string | null; pct: number; description: string; paystack: boolean; flutterwave: boolean }) {
  const out: { paystackSubaccount?: string; flutterwaveSubaccount?: string; error?: string } = {};
  if (o.paystack && env.raw.PAYSTACK_SECRET_KEY) {
    try {
      const r = await http.post('https://api.paystack.co/subaccount', {
        business_name: o.name.slice(0, 100), settlement_bank: o.bankCode, account_number: o.accountNumber, percentage_charge: o.pct,
        description: o.description, primary_contact_email: o.email || undefined,
      }, { headers: { Authorization: `Bearer ${env.raw.PAYSTACK_SECRET_KEY}` } });
      out.paystackSubaccount = r.data.data.subaccount_code;
    } catch (e: any) { out.error = e?.response?.data?.message || e?.message; console.error('[subaccount:paystack]', e?.response?.data || e?.message); }
  }
  if (o.flutterwave && env.raw.FLUTTERWAVE_SECRET_KEY) {
    try {
      const r = await http.post('https://api.flutterwave.com/v3/subaccounts', {
        account_bank: o.bankCode, account_number: o.accountNumber, business_name: o.name.slice(0, 100), business_email: o.email || 'support@nhealth.com.ng',
        business_mobile: o.phone || '08000000000', country: 'NG', split_type: 'percentage', split_value: o.pct / 100,
      }, { headers: { Authorization: `Bearer ${env.raw.FLUTTERWAVE_SECRET_KEY}` } });
      out.flutterwaveSubaccount = r.data.data.subaccount_id;
    } catch (e: any) { out.error = out.error || e?.response?.data?.message || e?.message; console.error('[subaccount:flutterwave]', e?.response?.data || e?.message); }
  }
  return out;
}

/** A provider's payout account -> gateway subaccounts. Only for accounts whose name the bank has confirmed. Returns an error message if a gateway refused. */
export async function ensureSubaccounts(bankAccountId: string): Promise<string | null> {
  const b = await prisma.bankAccount.findUnique({ where: { id: bankAccountId }, include: { user: true } });
  if (!b || !b.isVerified || b.nameReview === 'PENDING' || b.nameReview === 'DECLINED') return null; // waiting for / refused by an admin
  const fin = await getFinance();
  const r = await createSubaccounts({
    name: b.verifiedName || b.accountName || b.user.name, bankCode: b.bankCode, accountNumber: b.accountNumber, email: b.user.email, phone: b.user.phone,
    pct: Math.max(...Object.values(fin.commission)), description: `N-Health ${b.user.role.toLowerCase()} ${b.userId}`,
    paystack: !b.paystackSubaccount, flutterwave: !b.flutterwaveSubaccount,
  });
  const data: any = {};
  if (r.paystackSubaccount) data.paystackSubaccount = r.paystackSubaccount;
  if (r.flutterwaveSubaccount) data.flutterwaveSubaccount = r.flutterwaveSubaccount;
  if (Object.keys(data).length) await prisma.bankAccount.update({ where: { id: b.id }, data });
  return r.error || null;
}

/** N-Health's own settlement account (used for the platform's share of PayScrow escrow settlements). */
export function platformAccount() {
  const R = process.env;
  if (!R.PLATFORM_BANK_CODE || !R.PLATFORM_ACCOUNT_NUMBER) return null;
  return { bankCode: R.PLATFORM_BANK_CODE, accountNumber: R.PLATFORM_ACCOUNT_NUMBER, accountName: R.PLATFORM_ACCOUNT_NAME || 'N-Health' };
}

/**
 * Who receives a campaign's money: the partner NGO when one is switched on (Admin → Donation partner), otherwise the
 * campaign's hospital. Either way the money goes into the receiver's own account, never N-Health's.
 */
export async function donationReceiver(c: { institution?: { userId: string; name: string } | null }) {
  const { getDonationPartner } = await import('./settings');
  const ngo = await getDonationPartner();
  if (ngo.enabled) return { kind: 'NGO' as const, userId: null as string | null, name: ngo.name, regNumber: ngo.regNumber, bankName: ngo.bankName, accountNumber: ngo.accountNumber, accountName: ngo.accountName || ngo.name, paystackSubaccount: ngo.paystackSubaccount || null, flutterwaveSubaccount: ngo.flutterwaveSubaccount || null };
  if (!c.institution) return null;
  const b = await prisma.bankAccount.findFirst({ where: { userId: c.institution.userId, isPrimary: true } });
  return { kind: 'HOSPITAL' as const, userId: c.institution.userId as string | null, name: c.institution.name, regNumber: '', bankName: b?.bankName || '', accountNumber: b?.accountNumber || '', accountName: b?.verifiedName || b?.accountName || '', paystackSubaccount: b?.paystackSubaccount || null, flutterwaveSubaccount: b?.flutterwaveSubaccount || null };
}

/**
 * Makes a provider's saved bank account ready for card split settlement: verifies the name with the bank if it was
 * saved before a gateway was live, then creates the gateway subaccounts. Safe to call repeatedly.
 */
export async function readyForCard(bankAccountId: string) {
  let b = await prisma.bankAccount.findUnique({ where: { id: bankAccountId } });
  if (!b) return null;
  if (!b.isVerified && env.raw.PAYSTACK_SECRET_KEY && b.bankCode && /^\d{10}$/.test(b.accountNumber)) {
    const { resolveAccount } = await import('./transfers');
    const name = await resolveAccount('paystack' as any, b.accountNumber, b.bankCode).catch(() => null);
    const { nameMatches, knownNames } = await import('./bankCheck');
    if (name && !nameMatches(name, await knownNames(b.userId)) && !b.nameReview) {
      await prisma.bankAccount.update({ where: { id: b.id }, data: { verifiedName: name, isVerified: true } });
      const { flagBankForReview } = await import('./bankCheck');
      await flagBankForReview(b.id);
      return prisma.bankAccount.findUnique({ where: { id: b.id } });
    }
    if (name) b = await prisma.bankAccount.update({ where: { id: b.id }, data: { verifiedName: name, isVerified: true } });
  }
  if (b.isVerified && ((env.raw.PAYSTACK_SECRET_KEY && !b.paystackSubaccount) || (env.raw.FLUTTERWAVE_SECRET_KEY && !b.flutterwaveSubaccount))) await ensureSubaccounts(b.id);
  return prisma.bankAccount.findUnique({ where: { id: b.id } });
}
/** Backfill: every primary payout account without a gateway subaccount (e.g. saved before Paystack went live). */
export async function syncSubaccounts(limit = 50) {
  if (!env.raw.PAYSTACK_SECRET_KEY && !env.raw.FLUTTERWAVE_SECRET_KEY) return 0;
  const todo = await prisma.bankAccount.findMany({ where: { isPrimary: true, OR: [{ nameReview: null }, { nameReview: 'APPROVED' }], ...(env.raw.PAYSTACK_SECRET_KEY ? { paystackSubaccount: null } : { flutterwaveSubaccount: null }) }, take: limit, select: { id: true } });
  let ok = 0;
  for (const t of todo) { const b = await readyForCard(t.id).catch(() => null); if (b?.paystackSubaccount || b?.flutterwaveSubaccount) ok++; }
  if (todo.length) console.log(`[subaccounts] ${ok}/${todo.length} payout accounts ready for card payments`);
  return ok;
}
