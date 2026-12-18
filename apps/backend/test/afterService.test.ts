import crypto from 'crypto';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { prisma } from '../src/config/prisma';

const app = createApp();
const uniq = () => crypto.randomBytes(4).toString('hex');
const auth = (t: string) => ({ Authorization: 'Bearer ' + t });
async function register(role: string, profile: Record<string, unknown> = {}) {
  const r = await request(app).post('/api/auth/register').send({ email: `${role.toLowerCase()}-${uniq()}@test.io`, password: 'Clinic-Pass-2026', name: role + ' Tester', role, profile, acceptTerms: true, dataConsent: true, providerTerms: true, pharmacySla: true });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  await prisma.user.update({ where: { id: r.body.user.id }, data: { emailVerifiedAt: new Date(), ...(role === 'PATIENT' ? {} : { verificationStatus: 'VERIFIED' }) } });
  return { token: r.body.token as string, user: r.body.user };
}

describe('after-service check-in (review + how did you pay)', () => {
  afterAll(async () => { await prisma.$disconnect(); });

  it('asks about finished consultations; cash waits for the provider, "did not happen" goes to an admin', async () => {
    const doc = await register('DOCTOR', { specialty: 'GP', licenseNumber: 'MDCN-A' + uniq(), consultationFee: 2000 });
    const pat = await register('PATIENT');
    const dprof = await prisma.doctorProfile.findUniqueOrThrow({ where: { userId: doc.user.id } });
    const pp = await prisma.patientProfile.findUniqueOrThrow({ where: { userId: pat.user.id } });
    const mk = () => prisma.appointment.create({ data: { patientId: pp.id, doctorId: dprof.id, scheduledAt: new Date(Date.now() - 3600_000), status: 'COMPLETED', fee: 2000, serviceFee: 100, currency: 'NGN' } });
    const [cash, gone, unpaid] = [await mk(), await mk(), await mk()];

    const list = await request(app).get('/api/patient/after-service').set(auth(pat.token)).expect(200);
    expect(list.body.map((x: any) => x.id).sort()).toEqual([cash.id, gone.id, unpaid.id].sort());
    expect(list.body[0]).toMatchObject({ type: 'APPOINTMENT', label: 'consultation', amount: 2100, needsReview: true, payment: 'UNPAID' });

    // Paid cash: stays open (blocking) until the doctor taps "Received"; the doctor is told at once.
    expect(list.body[0].blocking).toBe(true);
    expect((await request(app).post('/api/patient/after-service').set(auth(pat.token)).send({ type: 'APPOINTMENT', id: cash.id, paid: 'CASH' })).body).toMatchObject({ status: 'WAITING' });
    const cp = await prisma.payment.findFirstOrThrow({ where: { payableId: cash.id } });
    expect(cp).toMatchObject({ method: 'CASH', status: 'PENDING' });
    expect(await prisma.notification.count({ where: { userId: doc.user.id, title: { contains: 'Confirm cash received' } } })).toBe(1);
    const waiting = (await request(app).get('/api/patient/after-service').set(auth(pat.token))).body.find((x: any) => x.id === cash.id);
    expect(waiting).toMatchObject({ payment: 'CASH_UNCONFIRMED', blocking: true });
    // a reminder right away is not sent twice
    expect((await request(app).post('/api/patient/after-service').set(auth(pat.token)).send({ type: 'APPOINTMENT', id: cash.id, paid: 'REMIND' })).body).toMatchObject({ status: 'WAITING', reminded: false });
    await request(app).post(`/api/payments/${cp.id}/confirm`).set(auth(doc.token)).expect(200);
    expect(await prisma.providerLedgerEntry.count({ where: { providerUserId: doc.user.id, type: 'CASH_COMMISSION', sourceId: cash.id } })).toBe(1);
    expect((await request(app).get('/api/patient/after-service').set(auth(pat.token))).body.find((x: any) => x.id === cash.id)).toMatchObject({ payment: 'PAID', blocking: false });

    // Did not happen: open dispute for an admin, no commission.
    expect((await request(app).post('/api/patient/after-service').set(auth(pat.token)).send({ type: 'APPOINTMENT', id: gone.id, paid: 'NO_SERVICE', note: 'No one came' })).body).toMatchObject({ status: 'DISPUTE' });
    expect(await prisma.payment.findFirstOrThrow({ where: { payableId: gone.id } })).toMatchObject({ disputeStatus: 'OPEN', patientAnswer: 'NOT_PAID' });
    expect((await request(app).get('/api/patient/after-service').set(auth(pat.token))).body.find((x: any) => x.id === gone.id)).toMatchObject({ payment: 'DISPUTED', blocking: false });

    // Not paid yet: the app offers to pay the balance.
    expect((await request(app).post('/api/patient/after-service').set(auth(pat.token)).send({ type: 'APPOINTMENT', id: unpaid.id, paid: 'NOT_YET' })).body).toMatchObject({ status: 'PAY', amount: 2100 });

    // After a review, the cash one no longer asks.
    await request(app).post('/api/reviews').set(auth(pat.token)).send({ contextType: 'APPOINTMENT', contextId: cash.id, rating: 5 }).expect(201);
    const after = await request(app).get('/api/patient/after-service').set(auth(pat.token));
    expect(after.body.map((x: any) => x.id)).not.toContain(cash.id);
    expect(after.body.find((x: any) => x.id === gone.id)).toMatchObject({ payment: 'DISPUTED', needsReview: true });
  });
});
