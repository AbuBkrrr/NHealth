// Data retention (NDPA s.24(1)(d): keep personal data no longer than needed). Runs once a day from the scheduler.
// The periods are the ones in docs/policies/DATA_RETENTION.md - change both together.
import { prisma } from '../config/prisma';

const DAY = 86400_000;
export const RETENTION = {
  usedOrExpiredCodesDays: 1,
  readNotificationsDays: 365,
  anyNotificationsDays: 730,
  marketingVisitsDays: 730, // campaign measurement
  preciseLocationDays: 90, // exact position of a marketing visit (only if the visitor allowed it)
  providerPageVisitsDays: 730,
  unsubscribedLeadNameDays: 30, // keep only the email/phone, so they are never messaged again
  closedTicketsDays: 1095, // support and privacy requests: 3 years (proof of how complaints were handled)
};

export async function runRetention(now = new Date()) {
  const ago = (d: number) => new Date(now.getTime() - d * DAY);
  const R = RETENTION;
  const out = await Promise.all([
    prisma.otpCode.deleteMany({ where: { OR: [{ expiresAt: { lt: ago(R.usedOrExpiredCodesDays) } }, { usedAt: { lt: ago(R.usedOrExpiredCodesDays) } }] } }),
    prisma.notification.deleteMany({ where: { OR: [{ readAt: { lt: ago(R.readNotificationsDays) } }, { createdAt: { lt: ago(R.anyNotificationsDays) } }] } }),
    prisma.marketingVisit.updateMany({ where: { lat: { not: null }, createdAt: { lt: ago(R.preciseLocationDays) } }, data: { lat: null, lng: null, accuracyM: null } }),
    prisma.marketingVisit.deleteMany({ where: { createdAt: { lt: ago(R.marketingVisitsDays) } } }).catch(() => ({ count: 0 })),
    prisma.providerPageVisit.deleteMany({ where: { createdAt: { lt: ago(R.providerPageVisitsDays) } } }).catch(() => ({ count: 0 })),
    prisma.marketingLead.updateMany({ where: { unsubscribed: true, name: { not: 'Unsubscribed' }, createdAt: { lt: ago(R.unsubscribedLeadNameDays) } }, data: { name: 'Unsubscribed' } }).catch(() => ({ count: 0 })),
    prisma.supportTicket.deleteMany({ where: { status: 'closed', closedAt: { lt: ago(R.closedTicketsDays) } } }).catch(() => ({ count: 0 })),
  ]);
  const [codes, notes, located, visits, pageVisits, leads, tickets] = out.map((x) => x.count);
  return { codes, notes, located, visits, pageVisits, leads, tickets };
}

let lastDay = '';
/** Called every minute by the scheduler; does the work once a day, at night (02:00-03:00 server time). */
export async function maybeRunRetention(now = new Date()) {
  const day = now.toISOString().slice(0, 10);
  if (day === lastDay || now.getHours() !== 2) return null;
  lastDay = day;
  const r = await runRetention(now);
  console.log('[retention]', JSON.stringify(r));
  return r;
}
