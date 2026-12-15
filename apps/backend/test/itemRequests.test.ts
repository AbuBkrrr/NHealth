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

describe('requests for unlisted medicines and tests', () => {
  afterAll(async () => { await prisma.$disconnect(); });

  it('a patient asks a pharmacy for a medicine it has not listed; the pharmacy replies', async () => {
    const patient = await register('PATIENT');
    const pharm = await register('PHARMACY', { pharmacyName: 'Ask Pharmacy ' + uniq(), licenseNumber: 'PCN-' + uniq(), address: '1 Test Road', city: 'Kano', state: 'Kano' });
    const other = await register('PHARMACY', { pharmacyName: 'Other Pharmacy ' + uniq(), licenseNumber: 'PCN-' + uniq(), address: '1 Test Road', city: 'Kano', state: 'Kano' });
    const pp = await prisma.pharmacyProfile.findUnique({ where: { userId: pharm.user.id } });

    const ask = await request(app).post('/api/item-requests').set(auth(patient.token)).send({ kind: 'MEDICINE', profileId: pp!.id, itemName: 'Amoxicillin 500mg', quantity: 2, note: 'Need today' });
    expect(ask.status).toBe(201);
    // asking again for the same item returns the same request
    const again = await request(app).post('/api/item-requests').set(auth(patient.token)).send({ kind: 'MEDICINE', profileId: pp!.id, itemName: 'amoxicillin 500MG' });
    expect(again.body.id).toBe(ask.body.id);
    // the wrong kind for the profile is refused
    expect((await request(app).post('/api/item-requests').set(auth(patient.token)).send({ kind: 'TEST', profileId: pp!.id, itemName: 'Malaria' })).status).toBe(404);

    const inbox = await request(app).get('/api/item-requests/incoming').set(auth(pharm.token));
    expect(inbox.status).toBe(200);
    expect(inbox.body[0]).toMatchObject({ itemName: 'Amoxicillin 500mg', quantity: 2, patient: { name: 'PATIENT Tester' } });
    expect((await prisma.notification.findFirst({ where: { userId: pharm.user.id, type: 'item-request' } }))).toBeTruthy();

    // another pharmacy cannot answer it
    expect((await request(app).post(`/api/item-requests/${ask.body.id}/respond`).set(auth(other.token)).send({ available: true })).status).toBe(404);
    const ok = await request(app).post(`/api/item-requests/${ask.body.id}/respond`).set(auth(pharm.token)).send({ available: true, reply: 'In stock now' });
    expect(ok.status).toBe(200);
    expect(ok.body.status).toBe('AVAILABLE');

    const mine = await request(app).get('/api/item-requests/mine').set(auth(patient.token));
    expect(mine.body[0]).toMatchObject({ status: 'AVAILABLE', reply: 'In stock now', provider: { profileId: pp!.id } });
    expect((await prisma.notification.findFirst({ where: { userId: patient.user.id, type: 'item-request' } }))?.title).toContain('available');
    // answered requests cannot be cancelled
    expect((await request(app).post(`/api/item-requests/${ask.body.id}/cancel`).set(auth(patient.token))).status).toBe(400);
  });

  it('a patient asks a lab for a test and can cancel it; providers cannot create requests', async () => {
    const patient = await register('PATIENT');
    const lab = await register('LAB', { labName: 'Ask Lab ' + uniq(), licenseNumber: 'L-' + uniq(), address: '2 Test Road', city: 'Kano', state: 'Kano' });
    const lp = await prisma.labProfile.findUnique({ where: { userId: lab.user.id } });
    const ask = await request(app).post('/api/item-requests').set(auth(patient.token)).send({ kind: 'TEST', profileId: lp!.id, itemName: 'Hepatitis B profile' });
    expect(ask.status).toBe(201);
    expect((await request(app).post('/api/item-requests').set(auth(lab.token)).send({ kind: 'TEST', profileId: lp!.id, itemName: 'X ray' })).status).toBe(403);
    const c = await request(app).post(`/api/item-requests/${ask.body.id}/cancel`).set(auth(patient.token));
    expect(c.body.status).toBe('CANCELLED');
    const inbox = await request(app).get('/api/item-requests/incoming').set(auth(lab.token));
    expect(inbox.body.find((r: any) => r.id === ask.body.id)).toBeUndefined();
  });
});
