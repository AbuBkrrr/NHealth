import crypto from 'crypto';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { prisma } from '../src/config/prisma';
import { runOnce } from '../src/services/scheduler';

const app = createApp();
const uniq = () => crypto.randomBytes(4).toString('hex');
const auth = (t: string) => ({ Authorization: 'Bearer ' + t });
async function register(role: string) {
  const email = `${role.toLowerCase()}-${uniq()}@test.io`;
  const r = await request(app).post('/api/auth/register').send({ email, password: 'Clinic-Pass-2026', name: role + ' Tester', role, profile: {}, acceptTerms: true, dataConsent: true, providerTerms: true });
  expect(r.status).toBe(201);
  await prisma.user.update({ where: { id: r.body.user.id }, data: { emailVerifiedAt: new Date(), phone: '+2348000' + uniq().slice(0, 5) } });
  return { token: r.body.token as string, id: r.body.user.id as string };
}

describe('donation visits at directory facilities', () => {
  it('tells a facility only when it is on N-Health, lets it confirm, and reminds the donor', async () => {
    const donor = await register('PATIENT');
    const hosp = await register('INSTITUTION');
    const off = await prisma.facilityListing.create({ data: { source: 'ADMIN', sourceId: 'off-' + uniq(), name: 'Offline General Hospital', category: 'GENERAL_HOSPITAL', phone: '08011111111', address: 'Zoo Road', state: 'Kano', lat: 12, lng: 8.5 } });
    const on = await prisma.facilityListing.create({ data: { source: 'ADMIN', sourceId: 'on-' + uniq(), name: 'Joined Specialist Hospital', category: 'SPECIALIST_HOSPITAL', phone: '08022222222', state: 'Kano', claimedByUserId: hosp.id } });
    const soon = new Date(Date.now() + 2 * 3600_000).toISOString();

    // Not on N-Health: saved for the donor, with the phone to call; nobody is notified.
    const a = await request(app).post('/api/donations/pledges').set(auth(donor.token)).send({ type: 'BLOOD', centerId: 'fac:' + off.id, scheduledAt: soon });
    expect(a.status).toBe(201);
    expect(a.body.contact).toMatchObject({ name: 'Offline General Hospital', phone: '08011111111', notified: false });
    expect(a.body.facilityId).toBe(off.id);

    // On N-Health: the facility gets it in its bell and in Donation visits.
    const b = await request(app).post('/api/donations/pledges').set(auth(donor.token)).send({ type: 'BLOOD', centerId: 'fac:' + on.id, scheduledAt: soon });
    expect(b.body.contact.notified).toBe(true);
    expect(await prisma.notification.count({ where: { userId: hosp.id, type: 'donation' } })).toBe(1);
    const v = await request(app).get('/api/donations/visits').set(auth(hosp.token));
    expect(v.body.visits).toHaveLength(1);
    expect(Object.keys(v.body.visits[0].donor).sort()).toEqual(['name', 'phone']);

    // Only the facility can confirm; the donor is told.
    expect((await request(app).patch('/api/donations/pledges/' + b.body.id).set(auth(donor.token)).send({ status: 'CONFIRMED' })).status).toBe(403);
    expect((await request(app).patch('/api/donations/pledges/' + b.body.id).set(auth(hosp.token)).send({ status: 'CONFIRMED' })).status).toBe(200);
    expect(await prisma.notification.count({ where: { userId: donor.id, title: { contains: 'confirmed' } } })).toBe(1);
    // Another facility cannot touch it.
    const other = await register('INSTITUTION');
    expect((await request(app).patch('/api/donations/pledges/' + b.body.id).set(auth(other.token)).send({ status: 'CANCELLED' })).status).toBe(404);

    // Reminder 3 hours ahead, once per visit.
    await runOnce(new Date());
    await runOnce(new Date());
    expect(await prisma.notification.count({ where: { userId: donor.id, title: { contains: 'Donation visit today' } } })).toBe(2);

    await prisma.facilityListing.deleteMany({ where: { id: { in: [off.id, on.id] } } });
  });
});
