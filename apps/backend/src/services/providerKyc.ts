import { prisma } from '../config/prisma';
import { notify } from './notify';

/**
 * Providers can sign up without a licence / registration number. They must add it (and pass the ID check)
 * before an admin can verify them, and only verified providers receive or accept patient requests.
 */
const LICENCE_MODEL: Record<string, string> = {
  DOCTOR: 'doctorProfile', NURSE: 'nurseProfile', PHARMACY: 'pharmacyProfile', LAB: 'labProfile', AMBULANCE: 'ambulanceProfile', INSTITUTION: 'institutionProfile',
};

/** True when a provider has no licence number yet (graduate nurses awaiting their NMCN licence are exempt). */
export async function licenceMissing(userId: string, role: string): Promise<boolean> {
  const model = LICENCE_MODEL[role];
  if (!model) return false;
  const p = await (prisma as any)[model].findUnique({ where: { userId }, select: { licenseNumber: true, ...(role === 'NURSE' ? { tier: true } : {}) } });
  if (!p) return false;
  if (role === 'NURSE' && p.tier === 'GRADUATE') return false;
  return !String(p.licenseNumber || '').trim();
}

/** What a provider still has to do before they can receive or accept requests. */
export async function providerKycStatus(userId: string, role: string) {
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { kycStatus: true, verificationStatus: true } });
  const noLicence = await licenceMissing(userId, role);
  const idPending = u?.kycStatus !== 'APPROVED';
  return { licenceMissing: noLicence, kycStatus: u?.kycStatus || 'NOT_STARTED', verificationStatus: u?.verificationStatus || 'PENDING', canServe: u?.verificationStatus === 'VERIFIED', needsAction: noLicence || idPending };
}

/** Reminder times after sign-up: within the first hour, then 1, 3, 7, 14 and 30 days. */
const REMIND_AFTER_HOURS = [0, 24, 72, 168, 336, 720];

/** Scheduler step (hourly): reminds unverified providers to add their licence number and finish the ID check. */
export async function runProviderKycReminders(now = new Date()) {
  let sent = 0;
  for (const h of REMIND_AFTER_HOURS) {
    const to = new Date(now.getTime() - h * 3600_000), from = new Date(to.getTime() - 3600_000);
    const users = await prisma.user.findMany({
      where: { role: { in: Object.keys(LICENCE_MODEL) as any }, isActive: true, deletedAt: null, verificationStatus: { not: 'VERIFIED' }, createdAt: { gt: from, lte: to } },
      select: { id: true, role: true, kycStatus: true }, take: 500,
    });
    for (const u of users) {
      const noLicence = await licenceMissing(u.id, u.role);
      const idPending = u.kycStatus !== 'APPROVED';
      if (!noLicence && !idPending) continue;
      const todo = [noLicence ? 'add your licence / registration number (Profile)' : '', idPending ? 'verify your ID and upload your documents (Profile → Verification)' : ''].filter(Boolean).join(' and ');
      await notify(u.id, 'system', '⚕️ Complete your profile to receive patients',
        `You can't receive or accept patient requests yet. Please ${todo}. We verify you as soon as everything is in.`,
        { email: true, data: { go: noLicence ? (u.role === 'INSTITUTION' ? '/institution/profile' : '/profile') : '/kyc' } }).catch(() => null);
      sent++;
    }
  }
  return sent;
}
