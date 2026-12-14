import crypto from 'crypto';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { prisma } from '../src/config/prisma';

const app = createApp();
const uniq = () => crypto.randomBytes(4).toString('hex');
const auth = (t: string) => ({ Authorization: 'Bearer ' + t });
async function register(role: string, profile: Record<string, unknown> = {}, phone?: string) {
  const r = await request(app).post('/api/auth/register').send({ email: `${role.toLowerCase()}-${uniq()}@test.io`, password: 'Clinic-Pass-2026', name: role + ' Tester', role, phone, profile, acceptTerms: true, dataConsent: true, providerTerms: true });
  expect(r.status).toBe(201);
  await prisma.user.update({ where: { id: r.body.user.id }, data: { emailVerifiedAt: new Date(), ...(role === 'PATIENT' ? {} : { verificationStatus: 'VERIFIED' }) } });
  return { token: r.body.token as string, user: r.body.user };
}

describe('health records requests', () => {
  afterAll(async () => { await prisma.$disconnect(); });

  it('hides patient contact on home-visit requests; the patient chooses what to share', async () => {
    const patient = await register('PATIENT', { address: '12 Hidden Street' }, '+2348000000' + Math.floor(Math.random() * 90 + 10));
    const nurse = await register('NURSE', { licenseNumber: 'N-' + uniq() });
    const pp = await prisma.patientProfile.findUnique({ where: { userId: patient.user.id } });
    await prisma.patientProfile.update({ where: { id: pp!.id }, data: { address: '12 Hidden Street', bloodType: 'O+' } });
    await prisma.nurseRequest.create({ data: { patientId: pp!.id, serviceType: 'Wound care', address: '12 Hidden Street', status: 'REQUESTED' } as any });

    // the nurse sees the patient's name, but not their phone or address
    const list = await request(app).get('/api/nurse/requests/available').set(auth(nurse.token));
    expect(list.status).toBe(200);
    const mine = list.body.find((r: any) => r.patient?.userId === patient.user.id);
    expect(mine.patient.user.name).toBe('PATIENT Tester');
    expect(JSON.stringify(mine)).not.toContain('12 Hidden Street');
    expect(JSON.stringify(mine)).not.toContain(patient.user.phone || 'no-phone');

    // the nurse asks; the patient shares only the address
    const ask = await request(app).post('/api/record-requests').set(auth(nurse.token)).send({ patientUserId: patient.user.id, note: 'For the visit' });
    expect(ask.status).toBe(201);
    const inbox = await request(app).get('/api/record-requests/incoming').set(auth(patient.token));
    expect(inbox.body.requests[0].note).toBe('For the visit');
    const ok = await request(app).post(`/api/record-requests/${ask.body.id}/respond`).set(auth(patient.token)).send({ fields: ['address'] });
    expect(ok.status).toBe(200);
    const sent = await request(app).get('/api/record-requests/sent').set(auth(nurse.token));
    const got = sent.body.requests.find((r: any) => r.id === ask.body.id);
    expect(got.status).toBe('SHARED');
    expect(got.shared).toEqual({ address: '12 Hidden Street' });   // blood group was not chosen, so not shared

    // another patient can't answer it, and it can't be answered twice
    const other = await register('PATIENT');
    expect((await request(app).post(`/api/record-requests/${ask.body.id}/respond`).set(auth(other.token)).send({ fields: ['phone'] })).status).toBe(404);
    expect((await request(app).post(`/api/record-requests/${ask.body.id}/respond`).set(auth(patient.token)).send({ fields: ['phone'] })).status).toBe(400);
  });
});
