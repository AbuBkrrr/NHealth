import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import request from 'supertest';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { prisma } from '../src/config/prisma';
import { issueOtp } from '../src/services/otp';
import { luhnDigit } from '../src/controllers/govController';

// Didit's face match is not called from tests: it answers "same person, 91%" unless a test says otherwise.
const faceResult = vi.hoisted(() => ({ next: [] as any[] }));
vi.mock('../src/services/faceMatch', async (orig) => ({
  ...(await orig<typeof import('../src/services/faceMatch')>()),
  matchFaces: vi.fn(async () => faceResult.next.shift() ?? { status: 'Approved', score: 91 }),
}));

const app = createApp();
const uniq = () => crypto.randomBytes(4).toString('hex');
const auth = (t: string) => ({ Authorization: 'Bearer ' + t });
const PASS = 'Gov-Console-Pass-2026';
const PIXEL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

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
const state = () => 'Testland' + uniq();

describe('government console and desk officers', () => {
  afterAll(async () => { await prisma.$disconnect(); });

  it('nobody can sign up as government or desk officer', async () => {
    for (const role of ['GOVERNMENT', 'DESK_OFFICER', 'KSCHMA']) {
      const r = await request(app).post('/api/auth/register').send({ email: `x-${uniq()}@test.io`, password: 'Clinic-Pass-2026', name: 'X', role, acceptTerms: true, dataConsent: true });
      expect(r.status).toBe(403);
    }
  });

  it('a desk officer registers and checks in patients; the state console shows it; access is limited by role and state', async () => {
    const st = state();
    const fac = await prisma.facilityListing.create({ data: { source: 'ADMIN', sourceId: uniq(), name: 'Gov Test PHC ' + uniq(), category: 'PRIMARY_HEALTH_CENTRE', state: st, lga: 'Nassarawa', ownership: 'Public' } });
    const fac2 = await prisma.facilityListing.create({ data: { source: 'ADMIN', sourceId: uniq(), name: 'Gov Test Hospital ' + uniq(), category: 'GENERAL_HOSPITAL', state: st, lga: 'Fagge', ownership: 'Public' } });
    const sa = await superAdmin();

    // super admin creates the accounts
    const deskEmail = `desk-${uniq()}@test.io`, desk2Email = `desk2-${uniq()}@test.io`, govEmail = `gov-${uniq()}@test.io`, otherGovEmail = `gov2-${uniq()}@test.io`;
    expect((await request(app).post('/api/gov/accounts').set(auth(sa)).send({ kind: 'DESK_OFFICER', name: 'Desk One', email: deskEmail, password: PASS, facilityId: fac.id })).status).toBe(201);
    expect((await request(app).post('/api/gov/accounts').set(auth(sa)).send({ kind: 'DESK_OFFICER', name: 'Desk Two', email: desk2Email, password: PASS, facilityId: fac2.id })).status).toBe(201);
    expect((await request(app).post('/api/gov/accounts').set(auth(sa)).send({ kind: 'GOVERNMENT', name: 'Commissioner', email: govEmail, password: PASS, govState: st })).status).toBe(201);
    expect((await request(app).post('/api/gov/accounts').set(auth(sa)).send({ kind: 'GOVERNMENT', name: 'Other State', email: otherGovEmail, password: PASS, govState: state() })).status).toBe(201);
    expect((await request(app).post('/api/gov/accounts').set(auth(sa)).send({ kind: 'GOVERNMENT', name: 'No state', email: `n-${uniq()}@test.io`, password: PASS })).status).toBe(400);
    expect((await request(app).get('/api/gov/accounts').set(auth(sa))).body.some((a: any) => a.email === deskEmail && a.facility?.id === fac.id)).toBe(true);

    const desk = await login(deskEmail), desk2 = await login(desk2Email), gov = await login(govEmail), otherGov = await login(otherGovEmail);

    // desk officer basics
    const me = await request(app).get('/api/desk/me').set(auth(desk));
    expect(me.status).toBe(200);
    expect(me.body.facility.id).toBe(fac.id);

    // register by phone with a confirmed code
    const phone = '0803' + String(crypto.randomInt(1000000, 9999999));
    const code = await issueOtp('+234' + phone.slice(1), 'desk_verify');
    const p1 = await request(app).post('/api/desk/patients').set(auth(desk)).send({ name: 'Amina Bello', sex: 'F', phone, code, kschmaId: 'KS-' + uniq(), facePhoto: PIXEL });
    expect(p1.status, JSON.stringify(p1.body)).toBe(201);
    expect(p1.body.patientNo).toMatch(/^[A-Z]{2}-\d{7}$/);
    expect(p1.body.phoneVerified).toBe(true);
    // the same phone cannot be registered twice
    const dup = await request(app).post('/api/desk/patients').set(auth(desk2)).send({ name: 'Amina B', phone });
    expect(dup.status).toBe(409);
    expect(dup.body.patient.patientNo).toBe(p1.body.patientNo);
    // a patient given a pre-printed card (12 digits, the last a check digit)
    const body11 = '6' + String(crypto.randomInt(0, 1e10)).padStart(10, '0');
    const card = body11 + luhnDigit(body11);
    expect((await request(app).post('/api/desk/patients').set(auth(desk)).send({ name: 'Bad Card', cardNumber: '123456789012' })).status).toBe(400);
    const p2 = await request(app).post('/api/desk/patients').set(auth(desk)).send({ name: 'Musa Ali', sex: 'M', cardNumber: card });
    expect(p2.status).toBe(201);
    // every patient gets a card automatically: the card number identifies them at the next visit
    const auto = await request(app).post('/api/desk/patients').set(auth(desk)).send({ name: 'Nobody Else' });
    expect(auto.status).toBe(201);
    expect(auto.body.cardNumber).toMatch(/^6\d{11}$/);

    // lookup by patient number, phone and card
    expect((await request(app).get('/api/desk/patients').query({ q: p1.body.patientNo }).set(auth(desk))).body[0].id).toBe(p1.body.id);
    expect((await request(app).get('/api/desk/patients').query({ q: phone }).set(auth(desk2))).body[0].id).toBe(p1.body.id);
    expect((await request(app).get('/api/desk/patients').query({ q: card }).set(auth(desk))).body[0].id).toBe(p2.body.id);

    // check-ins: card must match, phone code must be right
    expect((await request(app).post('/api/desk/visits').set(auth(desk)).send({ patientId: p2.body.id, verifiedBy: 'CARD', cardNumber: 'WRONG', service: 'OUTPATIENT' })).status).toBe(400);
    expect((await request(app).post('/api/desk/visits').set(auth(desk)).send({ patientId: p2.body.id, verifiedBy: 'CARD', cardNumber: card, service: 'OUTPATIENT', drugs: [{ name: 'Paracetamol', qty: 10 }], cost: 1500 })).status).toBe(201);
    expect((await request(app).post('/api/desk/visits').set(auth(desk)).send({ patientId: p1.body.id, verifiedBy: 'PHONE_CODE', code: '000000', service: 'ANTENATAL' })).status).toBe(400);
    const code2 = await issueOtp('+234' + phone.slice(1), 'desk_verify');
    expect((await request(app).post('/api/desk/visits').set(auth(desk)).send({ patientId: p1.body.id, verifiedBy: 'PHONE_CODE', code: code2, service: 'ANTENATAL', programme: 'FREE_MATERNAL', kschmaCovered: true, cost: 5000 })).status).toBe(201);
    // face: a photo taken now is matched with the registration photo by Didit
    expect((await request(app).post('/api/desk/visits').set(auth(desk2)).send({ patientId: p1.body.id, verifiedBy: 'FACE', service: 'LAB' })).status).toBe(400);
    faceResult.next.push({ status: 'Declined', score: 12, warning: 'LOW_FACE_MATCH_SIMILARITY' });
    const noMatch = await request(app).post('/api/desk/visits').set(auth(desk2)).send({ patientId: p1.body.id, verifiedBy: 'FACE', livePhoto: PIXEL, service: 'LAB' });
    expect(noMatch.status).toBe(400);
    expect(noMatch.body.error).toMatch(/does not match.*12%/);
    const faceOk = await request(app).post('/api/desk/visits').set(auth(desk2)).send({ patientId: p1.body.id, verifiedBy: 'FACE', livePhoto: PIXEL, service: 'LAB', drugs: [{ name: 'Paracetamol', qty: 4 }] });
    expect(faceOk.status, JSON.stringify(faceOk.body)).toBe(201);
    expect(faceOk.body).toMatchObject({ faceMatch: 'DIDIT_APPROVED', faceScore: 91 });
    const vNone = await request(app).post('/api/desk/visits').set(auth(desk2)).send({ patientId: p1.body.id, verifiedBy: 'NONE', service: 'PHARMACY', kschmaCovered: true });
    expect(vNone.status, JSON.stringify(vNone.body)).toBe(201);
    // a card-only patient cannot be marked as KSCHMA covered without a KSCHMA number
    expect((await request(app).post('/api/desk/visits').set(auth(desk)).send({ patientId: p2.body.id, verifiedBy: 'CARD', cardNumber: card, service: 'OUTPATIENT', kschmaCovered: true })).status).toBe(400);

    // resources
    expect((await request(app).put('/api/desk/resources').set(auth(desk)).send({ staffTotal: 10, staffOnDuty: 12, doctors: 2, nurses: 5, bedsTotal: 8, bedsOccupied: 3, equipmentTotal: 6, equipmentWorking: 4, drugsOutOfStock: [] })).status).toBe(400);
    expect((await request(app).put('/api/desk/resources').set(auth(desk)).send({ staffTotal: 10, staffOnDuty: 7, doctors: 2, nurses: 5, bedsTotal: 8, bedsOccupied: 3, equipmentTotal: 6, equipmentWorking: 4, drugsOutOfStock: ['Amoxicillin', 'ORS'] })).status).toBe(200);

    // the state's official sees it
    const ov = await request(app).get('/api/gov/overview').set(auth(gov));
    expect(ov.status, JSON.stringify(ov.body)).toBe(200);
    expect(ov.body.state).toBe(st);
    expect(ov.body.totals).toMatchObject({ patientsRegistered: 3, visits: 4, kschmaVisits: 2, verifiedPct: 75, facilitiesLive: 2, publicFacilities: 2, deskOfficers: 2 });
    expect(ov.body.flags).toMatchObject({ unverifiedVisits: 1, unverifiedKschmaVisits: 1, sameDayAtSeveralFacilities: 1, facilitiesWithStockOuts: 1, faceComparedByEye: 0, recordedOffline: 0 });
    expect(ov.body.drugs.dispensed[0]).toEqual({ name: 'Paracetamol', count: 14 });
    expect(ov.body.drugs.stockOuts.map((d: any) => d.name).sort()).toEqual(['Amoxicillin', 'ORS']);
    expect(ov.body.workforce).toMatchObject({ staffTotal: 10, staffOnDuty: 7, doctors: 2, nurses: 5 });
    expect(ov.body.assets).toMatchObject({ bedsTotal: 8, bedsOccupied: 3, equipmentTotal: 6, equipmentWorking: 4 });
    expect(ov.body.subsidies[0]).toMatchObject({ programme: 'FREE_MATERNAL', visits: 1, cost: 5000 });
    expect(ov.body.emergency).toHaveProperty('ambulances');

    // even with ?state=, an official only sees their own state
    expect((await request(app).get('/api/gov/overview').query({ state: st }).set(auth(otherGov))).body.totals.visits).toBe(0);
    // admins can pick the state
    expect((await request(app).get('/api/gov/overview').query({ state: st }).set(auth(sa))).body.totals.visits).toBe(4);

    // budget lines: officials manage their own state's lines only
    const line = await request(app).post('/api/gov/budget').set(auth(gov)).send({ year: new Date().getFullYear(), name: 'PHC rehabilitation', category: 'CAPITAL', allocated: 1000, released: 78, spent: 50 });
    expect(line.status).toBe(201);
    expect((await request(app).patch(`/api/gov/budget/${line.body.id}`).set(auth(otherGov)).send({ released: 999 })).status).toBe(404);
    expect((await request(app).patch(`/api/gov/budget/${line.body.id}`).set(auth(gov)).send({ released: 100 })).status).toBe(200);
    const ov2 = await request(app).get('/api/gov/overview').set(auth(gov));
    expect(ov2.body.budget.releaseRatePct).toBe(10);

    // role boundaries
    expect((await request(app).get('/api/desk/me').set(auth(gov))).status).toBe(403);
    expect((await request(app).get('/api/gov/overview').set(auth(desk))).status).toBe(403);
    expect((await request(app).get('/api/admin/stats').set(auth(gov))).status).toBe(403);
    expect((await request(app).get('/api/gov/accounts').set(auth(gov))).status).toBe(403);
    // desk officers cannot see another state's patients
    const elsewhere = await prisma.facilityListing.create({ data: { source: 'ADMIN', sourceId: uniq(), name: 'Elsewhere PHC', category: 'PRIMARY_HEALTH_CENTRE', state: state(), lga: 'X' } });
    const farEmail = `far-${uniq()}@test.io`;
    await request(app).post('/api/gov/accounts').set(auth(sa)).send({ kind: 'DESK_OFFICER', name: 'Far', email: farEmail, password: PASS, facilityId: elsewhere.id });
    const far = await login(farEmail);
    expect((await request(app).get('/api/desk/patients').query({ q: p1.body.patientNo }).set(auth(far))).body).toEqual([]);
    expect((await request(app).post('/api/desk/visits').set(auth(far)).send({ patientId: p2.body.id, verifiedBy: 'CARD', cardNumber: card, service: 'OUTPATIENT' })).status).toBe(404);

    // deactivating an account ends its sessions
    const acc = (await request(app).get('/api/gov/accounts').set(auth(sa))).body.find((a: any) => a.email === farEmail);
    expect((await request(app).patch(`/api/gov/accounts/${acc.id}`).set(auth(sa)).send({ isActive: false })).status).toBe(200);
    expect((await request(app).get('/api/desk/me').set(auth(far))).status).toBe(401);
  });

  it('ambulances are tagged to a base and counted only in their state', async () => {
    const st = state(), other = state();
    const fac = await prisma.facilityListing.create({ data: { source: 'ADMIN', sourceId: uniq(), name: 'Amb Base PHC ' + uniq(), category: 'PRIMARY_HEALTH_CENTRE', state: st, lga: 'Gwale', ward: 'Dorayi' } });
    const sa = await superAdmin();
    const govEmail = `gova-${uniq()}@test.io`, otherEmail = `govb-${uniq()}@test.io`;
    await request(app).post('/api/gov/accounts').set(auth(sa)).send({ kind: 'GOVERNMENT', name: 'Gov A', email: govEmail, password: PASS, govState: st });
    await request(app).post('/api/gov/accounts').set(auth(sa)).send({ kind: 'GOVERNMENT', name: 'Gov B', email: otherEmail, password: PASS, govState: other });
    const gov = await login(govEmail), otherGov = await login(otherEmail);

    // an operator sets the base on their own profile
    const r = await request(app).post('/api/auth/register').send({ email: `amb-${uniq()}@test.io`, password: 'Clinic-Pass-2026', name: 'Amb', role: 'AMBULANCE', profile: { vehicleNumber: 'KN-' + uniq() }, acceptTerms: true, dataConsent: true, providerTerms: true });
    expect(r.status).toBe(201);
    await prisma.user.update({ where: { id: r.body.user.id }, data: { emailVerifiedAt: new Date() } });
    expect((await request(app).patch('/api/provider-profile').set(auth(r.body.token)).send({ state: st, lga: 'Nassarawa', ward: 'Giginyu' })).status).toBe(200);
    // an untagged ambulance
    const u2 = await prisma.user.create({ data: { email: `amb2-${uniq()}@test.io`, name: 'Amb2', role: 'AMBULANCE', passwordHash: 'x' } });
    const amb2 = await prisma.ambulanceProfile.create({ data: { userId: u2.id, vehicleNumber: 'UNTAG-' + uniq(), licenseNumber: 'L' } });

    let ov = (await request(app).get('/api/gov/overview').set(auth(gov))).body;
    expect(ov.emergency.ambulances.total).toBe(1);
    expect(ov.emergency.ambulances.byLga).toEqual([{ name: 'Nassarawa', count: 1 }]);
    expect(ov.emergency.ambulances.untagged).toBeNull(); // officials never see untagged ones
    expect((await request(app).get('/api/gov/overview').set(auth(otherGov))).body.emergency.ambulances.total).toBe(0);
    expect((await request(app).get('/api/gov/overview').query({ state: st }).set(auth(sa))).body.emergency.ambulances.untagged).toBeGreaterThanOrEqual(1);

    // officials cannot see or tag the untagged ambulance; admins can
    expect((await request(app).get('/api/gov/ambulances').query({ untagged: 1 }).set(auth(gov))).body.some((a: any) => a.id === amb2.id)).toBe(false);
    expect((await request(app).patch(`/api/gov/ambulances/${amb2.id}`).set(auth(gov)).send({ facilityId: fac.id })).status).toBe(404);
    expect((await request(app).get('/api/gov/ambulances').query({ untagged: 1 }).set(auth(sa))).body.some((a: any) => a.id === amb2.id)).toBe(true);
    const tagged = await request(app).patch(`/api/gov/ambulances/${amb2.id}`).set(auth(sa)).send({ facilityId: fac.id });
    expect(tagged.status).toBe(200);
    expect(tagged.body).toMatchObject({ state: st, lga: 'Gwale', ward: 'Dorayi', baseFacility: fac.name });

    // the official re-tags it to an LGA and ward in their state, but cannot move it out of the state
    expect((await request(app).patch(`/api/gov/ambulances/${amb2.id}`).set(auth(gov)).send({ state: other, lga: 'X' })).status).toBe(400);
    expect((await request(app).patch(`/api/gov/ambulances/${amb2.id}`).set(auth(gov)).send({ state: st, lga: 'Kumbotso', ward: 'Panshekara', facilityId: null })).status).toBe(200);
    expect((await request(app).patch(`/api/gov/ambulances/${amb2.id}`).set(auth(otherGov)).send({ lga: 'Y' })).status).toBe(404);

    ov = (await request(app).get('/api/gov/overview').set(auth(gov))).body;
    expect(ov.emergency.ambulances.total).toBe(2);
    expect(ov.emergency.ambulances.byLga.map((x: any) => x.name).sort()).toEqual(['Kumbotso', 'Nassarawa']);
    expect(ov.emergency.ambulances.list.find((a: any) => a.id === amb2.id)).toMatchObject({ lga: 'Kumbotso', ward: 'Panshekara', baseFacility: null });
  });
});
