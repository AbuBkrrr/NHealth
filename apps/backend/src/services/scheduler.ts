import { drName } from './professions';
import { atLagos } from '../utils/time';
import { prisma } from '../config/prisma';
import { notify } from './notify';
import { getFinance } from './settings';
import { runPayouts } from './earnings';
import { runVerifyReminders } from './verifyReminders';
import { syncSubaccounts } from './splits';
import { syncAllRequestPauses } from './earnings';

/**
 * Lightweight in-process scheduler (runs every minute):
 * - appointment reminders 24h and 1h ahead
 * - medication reminders at their scheduled HH:MM (user's timezone)
 * - expiring pending payments
 * For multi-instance deployments only one instance should run it (SCHEDULER_DISABLED=1 on the others).
 */
export function startScheduler() {
  if (process.env.SCHEDULER_DISABLED === '1' || process.env.NODE_ENV === 'test') return;
  const tick = () => runOnce().catch((e) => console.error('[scheduler]', e));
  setInterval(tick, 60_000).unref();
  setTimeout(() => syncSubaccounts().catch((e) => console.error('[scheduler] subaccounts', e)), 30_000).unref(); // soon after each start
  setTimeout(tick, 5_000).unref();
}

function hhmmIn(tz: string, d = new Date()) {
  try {
    return new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: tz }).format(d);
  } catch { return new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Africa/Lagos' }).format(d); }
}

export async function runOnce(now = new Date()) {
  // Delete or trim personal data past its retention period (once a day, at night).
  await import('./retention').then((m) => m.maybeRunRetention(now)).catch((e) => console.error('[retention]', e));
  // Appointment reminders (24h window and 1h window)
  const soon = await prisma.appointment.findMany({
    where: { status: 'CONFIRMED', reminderSentAt: null, scheduledAt: { gt: now, lt: new Date(now.getTime() + 24 * 3600_000) } },
    include: { patient: { select: { userId: true } }, doctor: { include: { user: { select: { name: true, id: true } } } } },
    take: 200,
  });
  for (const a of soon) {
    const when = a.scheduledAt.toISOString();
    await notify(a.patient.userId, 'appointment', 'Appointment reminder', `You have an appointment with ${drName(a.doctor.user.name, a.doctor.profession)} on ${atLagos(a.scheduledAt)}.`, { email: true, whatsapp: true, data: { appointmentId: a.id, at: when } });
    await notify(a.doctor.user.id, 'appointment', 'Upcoming appointment', `Appointment scheduled on ${atLagos(a.scheduledAt)}.`, { data: { appointmentId: a.id } });
    await prisma.appointment.update({ where: { id: a.id }, data: { reminderSentAt: now } });
  }

  // Donation visit reminders, 3 hours ahead, with the place's address and phone (and directions in the app).
  const visits = await prisma.donorPledge.findMany({ where: { status: { in: ['SCHEDULED', 'CONFIRMED'] }, reminderSentAt: null, scheduledAt: { gt: now, lt: new Date(now.getTime() + 3 * 3600_000) } }, take: 200 });
  for (const v of visits) {
    const where = [v.centerName, v.centerAddress].filter(Boolean).join(', ');
    await notify(v.donorId, 'donation', 'Donation visit today 🩸', `${where || 'Your donation visit'} at ${atLagos(v.scheduledAt!, true)}.${v.centerPhone ? ' Call ' + v.centerPhone + ' to confirm they expect you.' : ''} Eat well and drink water before you go.`, { data: { pledgeId: v.id } });
    await prisma.donorPledge.update({ where: { id: v.id }, data: { reminderSentAt: now } });
  }

  // Medication reminders
  const reminders = await prisma.medicationReminder.findMany({
    where: { isActive: true, startDate: { lte: now }, OR: [{ endDate: null }, { endDate: { gte: now } }] },
    include: { user: { select: { timezone: true } } }, take: 5000,
  });
  for (const r of reminders) {
    const t = hhmmIn(r.user.timezone);
    if (Array.isArray(r.times) && (r.times as string[]).includes(t)) {
      await notify(r.userId, 'reminder', '💊 Medication reminder', `Time to take ${r.medication}${r.dosage ? ' (' + r.dosage + ')' : ''}.`, { data: { reminderId: r.id } });
    }
    if (r.refillAt && Math.abs(r.refillAt.getTime() - now.getTime()) < 30_000) {
      await notify(r.userId, 'reminder', 'Refill due', `Your ${r.medication} refill is due. Order from a pharmacy in the app.`, { email: true });
    }
  }

  // Card payments the app never confirmed (browser closed, webhook missed): ask the gateway again.
  if (now.getUTCMinutes() % 5 === 2) await import('./afterService').then((m) => m.reconcilePendingCardPayments(now)).catch((e) => console.error('[scheduler] reconcile', e));
  // Expire stale pending payments
  await prisma.payment.updateMany({ where: { status: 'PENDING', expiresAt: { lt: now } }, data: { status: 'EXPIRED' } });

  await maybeRunPayouts(now);

  // "Confirm your email" reminders, checked once an hour
  if (now.getUTCMinutes() === 17) await runVerifyReminders(now).catch((e) => console.error('[scheduler] verify reminders', e));
  // Providers without a licence number or ID check: reminders to complete their profile (they can't receive requests until verified)
  if (now.getUTCMinutes() === 23) await import('./providerKyc').then((m) => m.runProviderKycReminders(now)).catch((e) => console.error('[scheduler] provider KYC reminders', e));

  // Providers' bank accounts not yet connected for card split payments (e.g. saved before Paystack went live)
  if (now.getUTCMinutes() === 37) await syncSubaccounts().catch((e) => console.error('[scheduler] subaccounts', e));
  if (now.getUTCMinutes() % 15 === 7) await import('./cashChecks').then((m) => m.runCashChecks()).catch((e) => console.error('[scheduler] cash checks', e));
  await import('./deposits').then(async (m) => { await m.expireDeposits(now); if (now.getUTCMinutes() % 15 === 11) await m.runNoShows(now); }).catch((e) => console.error('[scheduler] deposits', e));
  if (now.getUTCMinutes() === 41) await syncAllRequestPauses().catch((e) => console.error('[scheduler] pauses', e));

  // Treatment requests: close offers / voting when their time is up
  if (now.getUTCMinutes() % 5 === 0) await import('../controllers/platform/cases').then((m) => m.advanceCases(now)).catch((e) => console.error('[scheduler] cases', e));
}

/** Automatic provider payouts on the admin-configured schedule (Africa/Lagos time). Runs once per slot. */
async function maybeRunPayouts(now: Date) {
  const fin = await getFinance();
  if (fin.payoutSchedule === 'MANUAL') return;
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'Africa/Lagos', weekday: 'short', hour: '2-digit', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now).map((p) => [p.type, p.value]));
  const dow = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(parts.weekday);
  if (Number(parts.hour) !== fin.payoutHour) return;
  if (fin.payoutSchedule === 'WEEKLY' && dow !== fin.payoutDay) return;
  const slot = `${parts.year}-${parts.month}-${parts.day}`;
  const claimed = await prisma.platformSetting.upsert({ where: { key: 'payoutRun:' + slot }, create: { key: 'payoutRun:' + slot, value: { startedAt: now.toISOString() } }, update: {} });
  if (new Date((claimed.value as any).startedAt).getTime() !== now.getTime()) return; // another tick/instance already ran this slot
  const results = await runPayouts();
  await prisma.platformSetting.update({ where: { key: 'payoutRun:' + slot }, data: { value: { startedAt: now.toISOString(), finishedAt: new Date().toISOString(), count: results.length } } });
  console.log(`[payouts] scheduled run ${slot}: ${results.length} providers processed`);
}
