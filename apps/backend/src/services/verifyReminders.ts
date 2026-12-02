import { prisma } from '../config/prisma';
import { env } from '../config/env';
import { sendEmail } from './email';
import { notify } from './notify';

/**
 * "Please verify your email" reminders for accounts that never confirmed their address.
 * Automatic: 1, 3 and 7 days after sign-up (at most 3), from the scheduler. Admins can also send one at any time,
 * but never more than one per person every 12 hours. Google sign-ups are verified already and never get one.
 */
export const AUTO_SCHEDULE_DAYS = [1, 3, 7];
const MIN_GAP_MS = 12 * 3600_000;

/** Accounts still waiting to verify their email (not suspended or deleted). */
export const unverifiedWhere = { emailVerifiedAt: null, isActive: true, deletedAt: null, role: { not: 'ADMIN' as const } };

export async function sendVerifyReminder(user: { id: string; email: string; name: string; verifyRemindedAt: Date | null }, now = new Date()) {
  if (user.verifyRemindedAt && now.getTime() - user.verifyRemindedAt.getTime() < MIN_GAP_MS) return false;
  const link = `${(env.raw.APP_URL || '').replace(/\/$/, '')}/#/profile`;
  const first = (user.name || '').split(' ')[0] || 'there';
  await sendEmail(user.email, 'Please confirm your email for N-Health', 'Confirm your email',
    `<p>Hi ${escapeHtml(first)},</p><p>You haven't confirmed your email address yet. Confirming it keeps your account safe and lets you reset your password if you ever forget it.</p>
     <p><a href="${link}" style="display:inline-block;background:#1A73E8;color:#fff;padding:12px 20px;border-radius:10px;text-decoration:none;font-weight:700">Confirm my email</a></p>
     <p style="color:#5F6368">Sign in, open your Profile and tap <b>Verify</b>. We'll send you a 6-digit code.</p>`);
  await notify(user.id, 'system', '📧 Confirm your email', 'Please confirm your email address to secure your account. Open Profile and tap Verify.').catch(() => null);
  await prisma.user.update({ where: { id: user.id }, data: { verifyRemindersSent: { increment: 1 }, verifyRemindedAt: now } });
  return true;
}

/** Scheduler step: sends the automatic reminders that are due. */
export async function runVerifyReminders(now = new Date()) {
  let sent = 0;
  for (let i = 0; i < AUTO_SCHEDULE_DAYS.length; i++) {
    const due = new Date(now.getTime() - AUTO_SCHEDULE_DAYS[i] * 86400_000);
    const gap = new Date(now.getTime() - MIN_GAP_MS);
    // in batches until everyone due has had this reminder (each one sent leaves the batch's filter)
    for (let page = 0; page < 20; page++) {
      const users = await prisma.user.findMany({
        where: { ...unverifiedWhere, verifyRemindersSent: i, createdAt: { lte: due }, NOT: { passwordHash: { startsWith: 'GOOGLE_OAUTH_' } }, OR: [{ verifyRemindedAt: null }, { verifyRemindedAt: { lt: gap } }] },
        select: { id: true, email: true, name: true, verifyRemindedAt: true }, orderBy: { createdAt: 'asc' }, take: 100,
      });
      let n = 0;
      for (const u of users) if (await sendVerifyReminder(u, now).catch(() => false)) { sent++; n++; }
      if (users.length < 100 || n === 0) break;
    }
  }
  return sent;
}

function escapeHtml(s: string) { return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!)); }
