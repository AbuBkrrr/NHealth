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

describe('pharmacist as an individual provider', () => {
  afterAll(async () => { await prisma.$disconnect(); });
  it('signs up on the provider profile with the PHARMACIST profession, without "Dr."', async () => {
    const { drName, canPrescribe } = await import('../src/services/professions');
    const ph = await register('DOCTOR', { specialty: 'Medication review & counselling', profession: 'PHARMACIST', licenseNumber: 'PCN-' + uniq() });
    expect(await prisma.doctorProfile.findUniqueOrThrow({ where: { userId: ph.user.id } })).toMatchObject({ profession: 'PHARMACIST' });
    expect(drName('Amina Bello', 'PHARMACIST')).toBe('Amina Bello');
    expect(canPrescribe('PHARMACIST')).toBe(false);
    const cfg = await request(app).get('/api/config');
    expect(cfg.body.professions.map((p: any) => p.key)).toContain('PHARMACIST');
  });
});
