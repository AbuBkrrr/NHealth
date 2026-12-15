import crypto from 'crypto';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { prisma } from '../src/config/prisma';

const app = createApp();
const uniq = () => crypto.randomBytes(4).toString('hex');
async function register(role: string, profile: Record<string, unknown> = {}, verified = true) {
  const r = await request(app).post('/api/auth/register').send({ email: `${role.toLowerCase()}-${uniq()}@test.io`, password: 'Clinic-Pass-2026', name: role + ' Tester', role, profile, acceptTerms: true, dataConsent: true, providerTerms: true, pharmacySla: true });
  expect(r.status).toBe(201);
  await prisma.user.update({ where: { id: r.body.user.id }, data: { emailVerifiedAt: new Date(), verificationStatus: verified ? 'VERIFIED' : 'PENDING' } });
  return r.body.user;
}

describe('public browsing without an account', () => {
  afterAll(async () => { await prisma.$disconnect(); });

  it('lists verified providers and medicines in stock, with no prices or contact details', async () => {
    const tag = uniq();
    const ph = await register('PHARMACY', { pharmacyName: 'Open Pharm ' + tag, licenseNumber: 'PCN-' + tag, address: '9 Secret Lane', city: 'Kano', state: 'Kano' });
    const hidden = await register('PHARMACY', { pharmacyName: 'Pending Pharm ' + tag, licenseNumber: 'PCN-X' + tag, city: 'Kano', state: 'Kano' }, false);
    const prof = await prisma.pharmacyProfile.update({ where: { userId: ph.id }, data: { city: 'Kano', state: 'Kano' } });
    const prof2 = await prisma.pharmacyProfile.findUnique({ where: { userId: hidden.id } });
    await prisma.inventory.create({ data: { pharmacyId: prof!.id, name: 'Zentamol ' + tag, stock: 7, price: 4321.57 } });
    await prisma.inventory.create({ data: { pharmacyId: prof2!.id, name: 'Zentamol ' + tag, stock: 3, price: 999.83 } });

    const list = await request(app).get('/api/public/browse/providers?kind=pharmacies&q=' + tag);
    expect(list.status).toBe(200);
    expect(list.body.map((p: any) => p.id)).toEqual([ph.id]);          // unverified pharmacy not listed
    const meds = await request(app).get('/api/public/browse/medicines?q=Zentamol ' + tag);
    expect(meds.status).toBe(200);
    expect(meds.body[0].pharmacies.map((p: any) => p.id)).toEqual([prof!.id]);
    const all = JSON.stringify([list.body, meds.body]);
    for (const secret of ['4321.57', '999.83', '4,321', '9 Secret Lane', ph.email, '"stock"', '"price"', '"fee"']) expect(all).not.toContain(secret);

    // pages for search engines
    const html = await request(app).get('/medicines/zentamol-' + tag);
    expect(html.status).toBe(200);
    expect(html.text).toContain('Open Pharm ' + tag);
    expect(html.text).not.toMatch(/4,?321\.57/);
    expect(html.text).toContain('/?next=%2Fpatient%2Fpharmacy%2F' + prof!.id);   // ordering asks to sign in first
    expect((await request(app).get('/find/pharmacies/kano')).text).toContain('Open Pharm ' + tag);
    expect((await request(app).get('/find/provider/' + hidden.id)).status).toBe(404);
    const map = await request(app).get('/sitemap.xml');
    expect(map.text).toContain('/find/provider/' + ph.id);
    expect(map.text).not.toContain(hidden.id);
    expect((await request(app).get('/robots.txt')).text).toContain('Sitemap:');
  });
});
