import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import request from 'supertest';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { prisma } from '../src/config/prisma';
import { luhnDigit } from '../src/controllers/govController';

vi.mock('../src/services/faceMatch', async (orig) => ({
  ...(await orig<typeof import('../src/services/faceMatch')>()),
  matchFaces: vi.fn(async () => ({ status: 'Approved', score: 90 })),
}));

const app = createApp();
const uniq = () => crypto.randomBytes(4).toString('hex');
const auth = (t: string) => ({ Authorization: 'Bearer ' + t });
const PASS = 'Desk-Cards-Pass-2026';
const PIXEL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const state = () => 'Cardland' + uniq();
const phone = () => '0803' + String(crypto.randomInt(1000000, 9999999));

async function login(email: string) {
  const r = await request(app).post('/api/auth/login').send({ email, password: PASS });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body.token as string;
}
async function superAdmin() {
  const email = `super-${uniq()}@test.io`;
  await prisma.user.create({ data: { email, name: 'Super', role: 'ADMIN', isSuperAdmin: true, passwordHash: await bcrypt.hash(PASS, 4), emailVerifiedAt: new Date() } });
  return login(email);
}
async function account(sa: string, body: any) {
  const email = `${body.kind.toLowerCase()}-${uniq()}@test.io`;
  const r = await request(app).post('/api/gov/accounts').set(auth(sa)).send({ name: body.kind, email, password: PASS, ...body });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return login(email);
}
async function facility(st: string, name = 'Card PHC') {
  return prisma.facilityListing.create({ data: { source: 'ADMIN', sourceId: uniq(), name: `${name} ${uniq()}`, category: 'PRIMARY_HEALTH_CENTRE', state: st, lga: 'Dala', ownership: 'Public', phone: '08030000000' } });
}

describe('N-Health cards, offline front desk and KSCHMA claims', () => {
  afterAll(async () => { await prisma.$disconnect(); });

  it('every registered patient gets a card in their facility\'s design; cards can be scanned and replaced', async () => {
    const st = state();
    const fac = await facility(st);
    const sa = await superAdmin();
    const desk = await account(sa, { kind: 'DESK_OFFICER', facilityId: fac.id });

    // the facility designs its card
    expect((await request(app).put('/api/desk/card-design').set(auth(desk)).send({ color: 'green', accent: '#F2C14E' })).status).toBe(400);
    const d = await request(app).put('/api/desk/card-design').set(auth(desk)).send({ color: '#123456', accent: '#ABCDEF', tagline: 'Dala Primary Health Centre', logo: PIXEL });
    expect(d.status, JSON.stringify(d.body)).toBe(200);
    expect(d.body).toMatchObject({ color: '#123456', accent: '#ABCDEF', tagline: 'Dala Primary Health Centre' });
    expect(d.body.logoUrl).toContain('/uploads/facility-logos/');
    expect((await request(app).get('/api/desk/me').set(auth(desk))).body.cardDesign.color).toBe('#123456');

    // registering issues a card number automatically (12 digits, Luhn check digit)
    const p = await request(app).post('/api/desk/patients').set(auth(desk)).send({ name: 'Hauwa Musa', sex: 'F', phone: phone(), facePhoto: PIXEL });
    expect(p.status).toBe(201);
    const n: string = p.body.cardNumber;
    expect(n).toMatch(/^6\d{11}$/);
    expect(luhnDigit(n.slice(0, 11))).toBe(n[11]);
    const card = await request(app).get(`/api/desk/patients/${p.body.id}/card`).set(auth(desk));
    expect(card.status).toBe(200);
    expect(card.body).toMatchObject({ qr: `NHEALTH:${p.body.patientNo}:${n}`, design: { color: '#123456' }, facility: { id: fac.id } });

    // found by the QR text, or by the number as printed (with spaces)
    expect((await request(app).get('/api/desk/patients').query({ q: card.body.qr }).set(auth(desk))).body[0].id).toBe(p.body.id);
    expect((await request(app).get('/api/desk/patients').query({ q: n.replace(/(\d{4})(?=\d)/g, '$1 ') }).set(auth(desk))).body[0].id).toBe(p.body.id);
    expect((await request(app).post('/api/desk/visits').set(auth(desk)).send({ patientId: p.body.id, verifiedBy: 'CARD', cardNumber: card.body.qr, service: 'OUTPATIENT' })).status).toBe(201);

    // a lost card is replaced: the old number stops working
    const re = await request(app).post(`/api/desk/patients/${p.body.id}/card`).set(auth(desk));
    expect(re.status).toBe(200);
    expect(re.body.cardNumber).not.toBe(n);
    expect((await request(app).post('/api/desk/visits').set(auth(desk)).send({ patientId: p.body.id, verifiedBy: 'CARD', cardNumber: n, service: 'OUTPATIENT' })).status).toBe(400);
    expect((await request(app).get('/api/desk/patients').query({ q: n }).set(auth(desk))).body).toHaveLength(0);

    // a desk officer in another state cannot open the card
    const other = await account(sa, { kind: 'DESK_OFFICER', facilityId: (await facility(state())).id });
    expect((await request(app).get(`/api/desk/patients/${p.body.id}/card`).set(auth(other))).status).toBe(404);
  });

  it('records kept offline are saved once, with the time they happened, and marked as offline', async () => {
    const st = state();
    const fac = await facility(st);
    const sa = await superAdmin();
    const desk = await account(sa, { kind: 'DESK_OFFICER', facilityId: fac.id });
    const regRef = 'reg-' + uniq() + uniq(), visitRef = 'vis-' + uniq() + uniq();
    const when = new Date(Date.now() - 2 * 3600000).toISOString();

    const reg = { name: 'Offline Patient', facePhoto: PIXEL, clientRef: regRef, occurredAt: when };
    const r1 = await request(app).post('/api/desk/patients').set(auth(desk)).send(reg);
    expect(r1.status, JSON.stringify(r1.body)).toBe(201);
    expect(new Date(r1.body.createdAt).toISOString()).toBe(when);
    const r2 = await request(app).post('/api/desk/patients').set(auth(desk)).send(reg); // sent again after a dropped connection
    expect(r2.status).toBe(200);
    expect(r2.body.id).toBe(r1.body.id);
    expect(await prisma.registryPatient.count({ where: { clientRef: regRef } })).toBe(1);

    // the visit was recorded before the registration was sent: it names the patient by the registration's clientRef
    const visit = { patientClientRef: regRef, clientRef: visitRef, occurredAt: when, verifiedBy: 'FACE', service: 'OUTPATIENT', cost: 800 };
    const v1 = await request(app).post('/api/desk/visits').set(auth(desk)).send(visit);
    expect(v1.status, JSON.stringify(v1.body)).toBe(201);
    expect(v1.body).toMatchObject({ patientId: r1.body.id, recordedOffline: true, faceMatch: 'MANUAL' });
    expect(new Date(v1.body.createdAt).toISOString()).toBe(when);
    expect((await request(app).post('/api/desk/visits').set(auth(desk)).send(visit)).body.id).toBe(v1.body.id);

    // limits: not older than 7 days, not in the future, no phone codes offline
    const old = new Date(Date.now() - 8 * 86400000).toISOString();
    expect((await request(app).post('/api/desk/visits').set(auth(desk)).send({ ...visit, clientRef: 'x' + uniq() + uniq(), occurredAt: old })).status).toBe(400);
    expect((await request(app).post('/api/desk/visits').set(auth(desk)).send({ ...visit, clientRef: 'y' + uniq() + uniq(), occurredAt: new Date(Date.now() + 3600000).toISOString() })).status).toBe(400);
    expect((await request(app).post('/api/desk/visits').set(auth(desk)).send({ ...visit, clientRef: 'z' + uniq() + uniq(), verifiedBy: 'PHONE_CODE', code: '123456' })).status).toBe(400);

    // another facility cannot claim the same record
    const desk2 = await account(sa, { kind: 'DESK_OFFICER', facilityId: (await facility(st, 'Other PHC')).id });
    expect((await request(app).post('/api/desk/patients').set(auth(desk2)).send(reg)).status).toBe(409);

    // the device's offline list: this facility's patients, without photos
    const cache = await request(app).get('/api/desk/offline-cache').set(auth(desk));
    expect(cache.status).toBe(200);
    const row = cache.body.patients.find((x: any) => x.id === r1.body.id);
    expect(row).toMatchObject({ patientNo: r1.body.patientNo, cardNumber: r1.body.cardNumber, hasFace: true });
    expect(row.facePhoto).toBeUndefined();
    expect((await request(app).get('/api/desk/offline-cache').set(auth(desk2))).body.patients.some((x: any) => x.id === r1.body.id)).toBe(false);

    // the state console counts offline check-ins and faces compared by eye
    const gov = await account(sa, { kind: 'GOVERNMENT', govState: st });
    const ov = await request(app).get('/api/gov/overview').set(auth(gov));
    expect(ov.body.flags).toMatchObject({ recordedOffline: 1, faceComparedByEye: 1 });
  });

  it('KSCHMA staff review the claims for covered visits in their own state only', async () => {
    const st = state();
    const fac = await facility(st);
    const sa = await superAdmin();
    const desk = await account(sa, { kind: 'DESK_OFFICER', facilityId: fac.id });
    const k = await account(sa, { kind: 'KSCHMA', govState: st });
    const kOther = await account(sa, { kind: 'KSCHMA', govState: state() });
    expect((await request(app).post('/api/gov/accounts').set(auth(sa)).send({ kind: 'KSCHMA', name: 'No state', email: `k-${uniq()}@test.io`, password: PASS })).status).toBe(400);
    expect((await request(app).get('/api/gov/accounts').set(auth(sa))).body.some((a: any) => a.role === 'KSCHMA' && a.govState === st)).toBe(true);

    const kid = 'KS-' + uniq();
    const p = await request(app).post('/api/desk/patients').set(auth(desk)).send({ name: 'Garba Yusuf', phone: phone(), kschmaId: kid, facePhoto: PIXEL });
    const card = p.body.cardNumber;
    const ok = await request(app).post('/api/desk/visits').set(auth(desk)).send({ patientId: p.body.id, verifiedBy: 'CARD', cardNumber: card, service: 'OUTPATIENT', kschmaCovered: true, cost: 4000, diagnosis: 'Malaria', drugs: [{ name: 'Artemether', qty: 6 }] });
    expect(ok.body.claimStatus).toBe('PENDING');
    const risky = await request(app).post('/api/desk/visits').set(auth(desk)).send({ patientId: p.body.id, verifiedBy: 'NONE', service: 'PHARMACY', kschmaCovered: true, cost: 9000 });
    await request(app).post('/api/desk/visits').set(auth(desk)).send({ patientId: p.body.id, verifiedBy: 'CARD', cardNumber: card, service: 'LAB', cost: 500 }); // not covered: not a claim

    const ov = await request(app).get('/api/kschma/overview').set(auth(k));
    expect(ov.status).toBe(200);
    expect(ov.body).toMatchObject({ state: st, claims: 2, value: 13000, unverified: 1, enrollees: 1, totals: { PENDING: { count: 2, value: 13000 } } });
    expect(ov.body.facilities[0]).toMatchObject({ id: fac.id, claims: 2, unverified: 1 });

    const list = await request(app).get('/api/kschma/claims').set(auth(k));
    expect(list.body).toHaveLength(2);
    // a claim recorded before claim review existed (no status) counts as waiting
    await prisma.facilityVisit.update({ where: { id: ok.body.id }, data: { claimStatus: null } });
    const waiting = await request(app).get('/api/kschma/claims').query({ status: 'PENDING', risky: 1 }).set(auth(k));
    expect(waiting.status, JSON.stringify(waiting.body)).toBe(200);
    expect(waiting.body.map((c: any) => c.id)).toEqual([risky.body.id]);
    expect((await request(app).get('/api/kschma/claims').query({ status: 'PENDING' }).set(auth(k))).body).toHaveLength(2);
    expect(list.body.find((c: any) => c.id === risky.body.id).risks).toContain('Identity not confirmed');
    expect((await request(app).get('/api/kschma/claims').query({ risky: 1 }).set(auth(k))).body.map((c: any) => c.id)).toEqual([risky.body.id]);
    expect((await request(app).get('/api/kschma/claims').query({ q: kid }).set(auth(k))).body).toHaveLength(2);

    // decisions: a rejection or query needs a reason
    expect((await request(app).patch(`/api/kschma/claims/${risky.body.id}`).set(auth(k)).send({ status: 'REJECTED' })).status).toBe(400);
    expect((await request(app).patch(`/api/kschma/claims/${risky.body.id}`).set(auth(k)).send({ status: 'REJECTED', note: 'Identity not confirmed at the desk' })).body.claimStatus).toBe('REJECTED');
    expect((await request(app).patch(`/api/kschma/claims/${ok.body.id}`).set(auth(k)).send({ status: 'APPROVED' })).body.claimStatus).toBe('APPROVED');
    const after = (await request(app).get('/api/kschma/overview').set(auth(k))).body.totals;
    expect(after).toMatchObject({ PENDING: { count: 0 }, APPROVED: { count: 1, value: 4000 }, REJECTED: { count: 1, value: 9000 } });
    expect((await request(app).get('/api/kschma/claims').query({ status: 'APPROVED' }).set(auth(k))).body.map((c: any) => c.id)).toEqual([ok.body.id]);

    // enrollee lookup
    const en = await request(app).get('/api/kschma/enrollees').query({ q: kid }).set(auth(k));
    expect(en.body[0]).toMatchObject({ id: p.body.id, kschmaId: kid });
    expect(en.body[0].visits).toHaveLength(2);

    // other states, other roles
    expect((await request(app).get('/api/kschma/claims').query({ state: st }).set(auth(kOther))).body).toHaveLength(0);
    expect((await request(app).patch(`/api/kschma/claims/${ok.body.id}`).set(auth(kOther)).send({ status: 'REJECTED', note: 'not mine' })).status).toBe(404);
    expect((await request(app).get('/api/kschma/overview').set(auth(desk))).status).toBe(403);
    expect((await request(app).get('/api/gov/overview').set(auth(k))).status).toBe(403);
    expect((await request(app).get('/api/desk/me').set(auth(k))).status).toBe(403);
    // admins can open any state
    expect((await request(app).get('/api/kschma/overview').query({ state: st }).set(auth(sa))).body.claims).toBe(2);
  });
});
