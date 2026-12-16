import { describe, it, expect, vi } from 'vitest';
import request from 'supertest';

vi.mock('../src/services/sms', async (orig) => ({ ...(await orig<any>()), sendSms: vi.fn(async () => true) }));
import { sendSms } from '../src/services/sms';
import { createApp } from '../src/app';
const app = createApp();
import { prisma } from '../src/config/prisma';

const rnd = () => Math.random().toString(16).slice(2, 10);

describe('phone verification by SMS', () => {
  it('sends a code to the number entered and verifies it', async () => {
    const reg = await request(app).post('/api/auth/register').send({ email: `p-${rnd()}@test.io`, password: 'Clinic-Pass-2026', name: 'Amina Bello', role: 'PATIENT', acceptTerms: true, dataConsent: true });
    const token = reg.body.token;
    const bad = await request(app).post('/api/auth/verify-phone/send').set('Authorization', `Bearer ${token}`).send({ phone: '12' });
    expect(bad.status).toBe(400);
    const r = await request(app).post('/api/auth/verify-phone/send').set('Authorization', `Bearer ${token}`).send({ phone: '0803 123 4567' });
    expect(r.status).toBe(200);
    expect(r.body.channel).toBe('sms');
    const [to, text, kind] = (sendSms as any).mock.calls.at(-1);
    expect(to).toBe('0803 123 4567');
    expect(kind).toBe('otp');
    const code = /(\d{6})/.exec(text)![1];
    const wrong = await request(app).post('/api/auth/verify-phone/confirm').set('Authorization', `Bearer ${token}`).send({ code: code === '000000' ? '111111' : '000000' });
    expect(wrong.status).toBe(400);
    const ok = await request(app).post('/api/auth/verify-phone/confirm').set('Authorization', `Bearer ${token}`).send({ code });
    expect(ok.status).toBe(200);
    const u = await prisma.user.findUnique({ where: { id: reg.body.user.id } });
    expect(u?.phone).toBe('0803 123 4567');
    expect(u?.phoneVerifiedAt).toBeTruthy();
  });
});
