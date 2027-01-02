import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { prisma } from '../src/config/prisma';

const app = createApp();
const uniq = () => crypto.randomBytes(4).toString('hex');
const auth = (t: string) => ({ Authorization: 'Bearer ' + t });
const PASS = 'Ussd-Test-Pass-2026';
const KEY = 'ussd-test-key-0123456789';
const phone = () => '+234803' + String(crypto.randomInt(1000000, 9999999));

async function account(role: string, extra: any = {}) {
  const email = `${role.toLowerCase()}-${uniq()}@test.io`;
  const u = await prisma.user.create({ data: { email, name: role, role: role as any, passwordHash: await bcrypt.hash(PASS, 4), emailVerifiedAt: new Date(), ...extra } });
  const r = await request(app).post('/api/auth/login').send({ email, password: PASS });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return { user: u, token: r.body.token as string };
}

/** Dials: posts the answers so far, as the gateway does. */
const dial = (sessionId: string, from: string, text: string, key = KEY) =>
  request(app).post(`/api/ussd/callback?key=${key}`).type('form').send({ sessionId, serviceCode: '*347*1#', phoneNumber: from, text });

/** Walks a paged list on screen to the item named, returning the key presses. */
async function choose(sessionId: string, from: string, prefix: string[], name: string): Promise<string[]> {
  const keys = [...prefix];
  for (let i = 0; i < 10; i++) {
    const screen = (await dial(sessionId, from, keys.join('*'))).text;
    const line = screen.split('\n').find((l) => l.replace(/^\d+\. /, '') === name);
    if (line) return [...keys, line.split('.')[0]];
    expect(screen, `"${name}" not found`).toContain('8. More');
    keys.push('8');
  }
  throw new Error('not found');
}

describe('USSD emergency line', () => {
  afterAll(async () => { await prisma.$disconnect(); });

  it('a caller alerts the ambulances in their LGA; the first crew to accept gets the call', async () => {
    const lga = 'Zt' + uniq();
    const crew1 = await account('AMBULANCE'), crew2 = await account('AMBULANCE'), elsewhere = await account('AMBULANCE');
    const a1 = await prisma.ambulanceProfile.create({ data: { userId: crew1.user.id, vehicleNumber: 'ZM-1-' + uniq(), licenseNumber: 'L', phone: '08031110001', state: 'Zamfara', lga, isAvailable: true } });
    await prisma.ambulanceProfile.create({ data: { userId: crew2.user.id, vehicleNumber: 'ZM-2-' + uniq(), licenseNumber: 'L', state: 'Zamfara', lga: 'Other' + uniq(), isAvailable: true } });
    await prisma.ambulanceProfile.create({ data: { userId: elsewhere.user.id, vehicleNumber: 'KD-' + uniq(), licenseNumber: 'L', state: 'Kaduna', lga, isAvailable: true } });

    const from = phone(), sid = 'S' + uniq();
    // the gateway must send the key
    expect((await dial(sid, from, '', 'wrong-key-wrong-key')).status).toBe(403);
    const home = await dial(sid, from, '');
    expect(home.status).toBe(200);
    expect(home.text).toMatch(/^CON N-Health emergency \(Kano\)\n1\. Ambulance/);

    // change state, then ambulance, then the LGA
    const toState = await choose(sid, from, ['4'], 'Zamfara');
    expect((await dial(sid, from, toState.join('*'))).text).toContain('(Zamfara)');
    const toLga = await choose(sid, from, [...toState, '1'], lga);
    expect((await dial(sid, from, toLga.join('*'))).text).toContain(`CON Ambulance in ${lga}\n1. Send an ambulance`);
    // "just numbers" raises no alert
    const nums = await dial(sid, from, [...toLga, '2'].join('*'));
    expect(nums.text).toMatch(new RegExp(`^END Ambulances in ${lga}:\\n${a1.vehicleNumber}: 08031110001`));
    expect(await prisma.ussdAlert.count({ where: { lga } })).toBe(0);

    const sent = await dial(sid, from, [...toLga, '1'].join('*'));
    expect(sent.text).toMatch(new RegExp(`^END Help is coming\\. 1 ambulance crew in ${lga} alerted`));
    const alert = await prisma.ussdAlert.findFirstOrThrow({ where: { lga } });
    expect(alert).toMatchObject({ state: 'Zamfara', status: 'OPEN', notified: 1, phone: from.slice(1) });
    expect(await prisma.notification.count({ where: { userId: crew1.user.id, type: 'USSD_EMERGENCY' } })).toBe(1);
    expect(await prisma.notification.count({ where: { userId: crew2.user.id, type: 'USSD_EMERGENCY' } })).toBe(0);
    // dialling again within minutes does not alert the crews a second time
    await dial('S' + uniq(), from, [...toLga, '1'].join('*'));
    expect(await prisma.ussdAlert.count({ where: { lga } })).toBe(1);
    expect(await prisma.notification.count({ where: { userId: crew1.user.id, type: 'USSD_EMERGENCY' } })).toBe(1);

    // crews in the state see it (their own LGA first); others don't
    const seen = (await request(app).get('/api/ambulance/ussd-alerts').set(auth(crew2.token))).body;
    expect(seen.find((x: any) => x.id === alert.id)).toMatchObject({ lga, status: 'OPEN', phone: '0' + from.slice(4) });
    expect((await request(app).get('/api/ambulance/ussd-alerts').set(auth(elsewhere.token))).body.some((x: any) => x.id === alert.id)).toBe(false);
    expect((await request(app).post(`/api/ambulance/ussd-alerts/${alert.id}/accept`).set(auth(elsewhere.token))).status).toBe(404);

    expect((await request(app).post(`/api/ambulance/ussd-alerts/${alert.id}/accept`).set(auth(crew1.token))).status).toBe(200);
    expect((await request(app).post(`/api/ambulance/ussd-alerts/${alert.id}/accept`).set(auth(crew2.token))).status).toBe(409);
    expect((await request(app).get('/api/ambulance/ussd-alerts').set(auth(crew1.token))).body.find((x: any) => x.id === alert.id)).toMatchObject({ status: 'ACCEPTED', mine: true });
    expect((await request(app).post(`/api/ambulance/ussd-alerts/${alert.id}/close`).set(auth(crew2.token))).status).toBe(404);
    expect((await request(app).post(`/api/ambulance/ussd-alerts/${alert.id}/close`).set(auth(crew1.token))).status).toBe(200);
    expect((await prisma.ussdAlert.findUniqueOrThrow({ where: { id: alert.id } })).status).toBe('CLOSED');

    // the state console counts the call
    const sa = await account('ADMIN', { isSuperAdmin: true });
    const ov = (await request(app).get('/api/gov/overview').query({ state: 'Zamfara' }).set(auth(sa.token))).body;
    expect(ov.emergency.ussd.calls).toBeGreaterThanOrEqual(1);
    expect(ov.emergency.ussd.byLga.some((x: any) => x.name === lga || x.key === lga || x[0] === lga || JSON.stringify(x).includes(lga))).toBe(true);
  });

  it('shows open emergency rooms, other hospitals and the numbers a super admin sets', async () => {
    const lga = 'Zr' + uniq();
    const inst = await account('INSTITUTION');
    await prisma.institutionProfile.create({ data: { userId: inst.user.id, name: 'Zr ER Hospital', type: 'HOSPITAL', licenseNumber: 'H', state: 'Zamfara', city: lga, phone: '08032220002', emergencyCare: true, erOpen: true, erDoctorsOnDuty: 2 } });
    await prisma.facilityListing.create({ data: { source: 'ADMIN', sourceId: uniq(), name: 'Zr General Hospital', category: 'GENERAL_HOSPITAL', state: 'Zamfara', lga, phone: '08033330003' } });
    const from = phone(), sid = 'R' + uniq();
    const toState = await choose(sid, from, ['4'], 'Zamfara');
    const toLga = await choose(sid, from, [...toState, '2'], lga);
    const er = (await dial(sid, from, toLga.join('*'))).text;
    expect(er).toBe(`END Emergency care in ${lga}:\nZr ER Hospital (ER open): 08032220002\nZr General Hospital: 08033330003`);

    // numbers: national line always; the state's own once set
    expect((await dial(sid, from, [...toState, '3'].join('*'))).text).toBe('END Zamfara emergency numbers:\nNational emergency: 112');
    const sa = await account('ADMIN', { isSuperAdmin: true });
    const admin = await account('ADMIN');
    expect((await request(app).put('/api/admin/ussd').set(auth(admin.token)).send({ code: '*347*1#' })).status).toBe(403);
    expect((await request(app).put('/api/admin/ussd').set(auth(sa.token)).send({ code: '347' })).status).toBe(400);
    const saved = await request(app).put('/api/admin/ussd').set(auth(sa.token)).send({ code: '*347*1#', defaultState: 'Kano', numbers: { zamfara: [{ label: 'State ambulance', number: '0800 111 2222' }, { label: '', number: '1' }] } });
    expect(saved.status).toBe(200);
    expect(saved.body.numbers).toEqual({ Zamfara: [{ label: 'State ambulance', number: '08001112222' }] });
    // the settings cache is cleared on save
    expect((await dial(sid, from, [...toState, '3'].join('*'))).text).toBe('END Zamfara emergency numbers:\nState ambulance: 08001112222\nNational emergency: 112');
    expect((await request(app).get('/api/ussd/info').query({ state: 'zamfara' })).body).toEqual({ code: '*347*1#', state: 'Zamfara', numbers: [{ label: 'State ambulance', number: '08001112222' }, { label: 'National emergency', number: '112' }] });
    const view = (await request(app).get('/api/admin/ussd').set(auth(sa.token))).body;
    expect(view).toMatchObject({ keySet: true, settings: { code: '*347*1#' } });
    expect(view.callbackUrl).toContain('/api/ussd/callback?key=');
    await request(app).put('/api/admin/ussd').set(auth(sa.token)).send({ code: '', numbers: {} }); // leave settings as found
  });

  it('a caller with no ambulance on duty is told the number to call', async () => {
    const lga = 'Yb' + uniq();
    await prisma.facilityListing.create({ data: { source: 'ADMIN', sourceId: uniq(), name: 'Yb PHC', category: 'PRIMARY_HEALTH_CENTRE', state: 'Yobe', lga } });
    await prisma.ambulanceProfile.updateMany({ where: { state: 'Yobe' }, data: { isAvailable: false } });
    const from = phone(), sid = 'N' + uniq();
    const toState = await choose(sid, from, ['4'], 'Yobe');
    const toLga = await choose(sid, from, [...toState, '1'], lga);
    expect((await dial(sid, from, [...toLga, '1'].join('*'))).text).toBe('END No ambulance is on duty in Yobe right now.\nCall 112 now.');
    expect((await dial(sid, from, [...toLga, '2'].join('*'))).text).toBe(`END No ambulance number listed near ${lga}.\nCall 112.`);
  });
});
