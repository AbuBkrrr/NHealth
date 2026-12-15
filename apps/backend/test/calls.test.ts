import crypto from 'crypto';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { prisma } from '../src/config/prisma';
import { mayCall, iceServers } from '../src/sockets/calls';

const app = createApp();
const uniq = () => crypto.randomBytes(4).toString('hex');
const auth = (t: string) => ({ Authorization: 'Bearer ' + t });
async function register(role: string, profile: Record<string, unknown> = {}) {
  const r = await request(app).post('/api/auth/register').send({ email: `${role.toLowerCase()}-${uniq()}@test.io`, password: 'Clinic-Pass-2026', name: role + ' Tester', role, phone: '+234803' + Math.floor(1000000 + Math.random() * 8999999), profile, acceptTerms: true, dataConsent: true, providerTerms: true });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  await prisma.user.update({ where: { id: r.body.user.id }, data: { emailVerifiedAt: new Date(), ...(role === 'PATIENT' ? {} : { verificationStatus: 'VERIFIED' }) } });
  return { token: r.body.token as string, user: r.body.user };
}

describe('in-app calls', () => {
  afterAll(async () => { await prisma.$disconnect(); });

  it('providers no longer show phone numbers or emails; calls go through the app', async () => {
    const patient = await register('PATIENT');
    const doc = await register('DOCTOR', { licenseNumber: 'MDCN-' + uniq(), specialty: 'General Practice' });
    const d = await request(app).get('/api/directory/' + doc.user.id).set(auth(patient.token));
    expect(d.status).toBe(200);
    expect(d.body.phone).toBeUndefined();
    expect(d.body.email).toBeUndefined();
    const ice = await request(app).get('/api/calls/ice').set(auth(patient.token));
    expect(ice.body.iceServers[0].urls.length).toBeGreaterThan(0);
  });

  it('a patient may call a provider; two strangers who are both patients may not', async () => {
    const a = await register('PATIENT'), b = await register('PATIENT');
    const nurse = await register('NURSE', { licenseNumber: 'N-' + uniq() });
    expect(await mayCall(a.user.id, 'PATIENT', nurse.user.id)).toBeTruthy();
    expect(await mayCall(nurse.user.id, 'NURSE', a.user.id)).toBeTruthy();
    expect(await mayCall(a.user.id, 'PATIENT', b.user.id)).toBeNull();
    expect(await mayCall(a.user.id, 'PATIENT', a.user.id)).toBeNull();
    await prisma.message.create({ data: { senderId: b.user.id, receiverId: a.user.id, content: 'hi' } });
    expect(await mayCall(a.user.id, 'PATIENT', b.user.id)).toBeTruthy();
  });

  it('gives short-lived TURN credentials when a shared secret is set', () => {
    process.env.TURN_URLS = 'turn:turn.example.ng:3478'; process.env.TURN_SECRET = 'test-secret';
    const list = iceServers('user-1');
    delete process.env.TURN_URLS; delete process.env.TURN_SECRET;
    const turn = list.find((s: any) => s.username);
    expect(turn.username).toMatch(/^\d+:user-1$/);
    expect(turn.credential).toBe(crypto.createHmac('sha1', 'test-secret').update(turn.username).digest('base64'));
  });
});
