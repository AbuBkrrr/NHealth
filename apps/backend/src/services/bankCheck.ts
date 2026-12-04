import { prisma } from '../config/prisma';
import { notify } from './notify';

// Words that say what kind of business it is, not whose it is ("XYZ PHARMACY LTD" vs "ABC PHARMACY LTD").
const GENERIC = new Set(('ltd limited nig nigeria enterprise enterprises venture ventures global services service company plc and the of int international '
  + 'pharmacy pharmacies pharma pharmaceutical pharmaceuticals chemist chemists store stores hospital hospitals clinic clinics medical medicals centre center '
  + 'lab labs laboratory laboratories diagnostic diagnostics health healthcare care specialist specialists foundation initiative ngo mr mrs dr miss alhaji hajiya').split(' '));
const words = (s: string) => String(s || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter((w) => w.length >= 3 && !GENERIC.has(w));

/** True when the name the bank returned shares a real name word with one of the names we know for this person or business. */
const LEGAL = new Set('ltd limited plc nig nigeria the of and'.split(' '));
const whole = (s: string) => String(s || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter((w) => w.length >= 2 && !LEGAL.has(w)).sort().join(' ');
export function nameMatches(bankName: string, known: string[]): boolean {
  const b = new Set(words(bankName));
  if (known.some((k) => whole(k) && whole(k) === whole(bankName))) return true; // e.g. "Care Foundation" = "CARE FOUNDATION LTD"
  if (!b.size) return false;
  return known.some((k) => words(k).some((w) => b.has(w)));
}

/** Every name a payee is known by on N-Health: their own, their verified ID, and their business. */
export async function knownNames(userId: string): Promise<string[]> {
  const u = await prisma.user.findUnique({ where: { id: userId }, select: {
    name: true, pharmacyProfile: { select: { pharmacyName: true } }, labProfile: { select: { labName: true } }, institutionProfile: { select: { name: true } },
  } });
  const kyc = await prisma.kycVerification.findMany({ where: { userId, fullName: { not: null } }, select: { fullName: true }, orderBy: { createdAt: 'desc' }, take: 3 }).catch(() => [] as { fullName: string | null }[]);
  return [u?.name, u?.pharmacyProfile?.pharmacyName, u?.labProfile?.labName, u?.institutionProfile?.name, ...kyc.map((k) => k.fullName)].filter(Boolean) as string[];
}

export function mismatchError(bankName: string, who = 'your name or business name on N-Health') {
  return Object.assign(new Error(`Your bank says this account belongs to "${bankName}", which doesn't match ${who}. Use an account in your own or your business's name. If the name is right, contact support to update your details.`), { status: 400 });
}

/** Holds an account whose bank name doesn't match the provider for an admin (Admin -> Finance -> Bank checks). */
export async function flagBankForReview(bankAccountId: string) {
  const b = await prisma.bankAccount.update({ where: { id: bankAccountId }, data: { nameReview: 'PENDING', nameReviewNote: null, nameReviewedById: null, nameReviewedAt: null }, include: { user: { select: { name: true } } } });
  const admins = await prisma.user.findMany({ where: { role: 'ADMIN', isActive: true }, select: { id: true } });
  for (const a of admins) await notify(a.id, 'bank_review', '🏦 Bank account to check', `${b.user.name} saved an account the bank says belongs to "${b.verifiedName || b.accountName}". Check it with them, then approve or decline.`, { data: { bankAccountId: b.id } });
}

/** Admin decision on a flagged account. Approve -> the card split is created; decline -> the provider is told why. */
export async function decideBankReview(bankAccountId: string, approve: boolean, note: string, adminId: string) {
  const b = await prisma.bankAccount.findUnique({ where: { id: bankAccountId } });
  if (!b || !b.nameReview) throw Object.assign(new Error('This account is not waiting for a check'), { status: 404 });
  if (!approve && !note) throw Object.assign(new Error('Say why the account was declined'), { status: 400 });
  await prisma.bankAccount.update({ where: { id: b.id }, data: { nameReview: approve ? 'APPROVED' : 'DECLINED', nameReviewNote: note || null, nameReviewedById: adminId, nameReviewedAt: new Date() } });
  let direct = false;
  if (approve) {
    const { ensureSubaccounts } = await import('./splits');
    await ensureSubaccounts(b.id);
    const fresh = await prisma.bankAccount.findUnique({ where: { id: b.id } });
    direct = !!(fresh?.paystackSubaccount || fresh?.flutterwaveSubaccount);
    await notify(b.userId, 'payment', '✅ Bank account approved', `Your account ${b.bankName} ••${b.accountNumber.slice(-4)} was approved.${direct ? ' Card payments now go straight into it.' : ' We are connecting it for card payments.'}`, { email: true });
  } else {
    await notify(b.userId, 'payment', 'Bank account not approved', `We could not approve ${b.bankName} ••${b.accountNumber.slice(-4)}: ${note}. Please add an account in your own or your business's name (Earnings → Change).`, { email: true });
  }
  return { ok: true, direct };
}
