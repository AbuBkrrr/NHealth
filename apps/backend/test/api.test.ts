import crypto from 'crypto';
import request from 'supertest';
import { beforeAll, afterAll, describe, expect, it, vi } from 'vitest';
// No real bank calls in tests: the bank "confirms" the NGO's account, and the card split is "created".
vi.mock('../src/services/transfers', async (orig) => ({ ...(await orig<any>()), resolveAccount: vi.fn(async () => 'CARE FOUNDATION') }));
vi.mock('../src/services/gateways', async (orig) => ({ ...(await orig<any>()), initialize: vi.fn(async () => ({ authorizationUrl: 'https://checkout.test/x' })), refund: vi.fn(async () => undefined) }));
vi.mock('../src/services/splits', async (orig) => ({ ...(await orig<any>()), createSubaccounts: vi.fn(async (o: any) => (o.paystack ? { paystackSubaccount: 'ACCT_ngo_auto' } : {})) }));
import { createApp } from '../src/app';
import { prisma } from '../src/config/prisma';
import { getOrCreateLedger, purchaseCredits } from '../src/services/creditsService';
import { saveFinance } from '../src/services/settings';
import { balanceOf, markPayout } from '../src/services/earnings';
import { planFor } from '../src/services/splits';

const app = createApp();
const uniq = () => crypto.randomBytes(4).toString('hex');

async function register(role: string, profile: Record<string, unknown> = {}) {
  const email = `${role.toLowerCase()}-${uniq()}@test.io`;
  const r = await request(app).post('/api/auth/register').send({ email, password: 'Clinic-Pass-2026', name: role + ' Tester', role, profile, acceptTerms: true, dataConsent: true, providerTerms: true, pharmacySla: role === 'PHARMACY' });
  expect(r.status).toBe(201);
  // New accounts must confirm their email; most tests start from a confirmed account.
  if (!profile.__unconfirmed) await prisma.user.update({ where: { id: r.body.user.id }, data: { emailVerifiedAt: new Date() } });
  return { token: r.body.token as string, user: r.body.user, email };
}
const auth = (t: string) => ({ Authorization: 'Bearer ' + t });

beforeAll(async () => {
  await prisma.$queryRawUnsafe('SELECT 1');
});
afterAll(async () => {
  await prisma.$disconnect();
});

describe('auth & security', () => {
  it('rejects requests without a token and enforces roles', async () => {
    expect((await request(app).get('/api/patient/appointments')).status).toBe(401);
    const p = await register('PATIENT');
    expect((await request(app).get('/api/doctor/appointments').set(auth(p.token))).status).toBe(403);
  });

  it('locks the account after repeated wrong passwords', async () => {
    const p = await register('PATIENT');
    for (let i = 0; i < 5; i++) await request(app).post('/api/auth/login').send({ email: p.email, password: 'wrong-password' });
    const r = await request(app).post('/api/auth/login').send({ email: p.email, password: 'Clinic-Pass-2026' });
    expect(r.status).toBe(403);
  });

  it('revokes old tokens on logout-all', async () => {
    const p = await register('PATIENT');
    expect((await request(app).post('/api/auth/logout-all').set(auth(p.token))).status).toBe(200);
    await new Promise((r) => setTimeout(r, 10));
    expect((await request(app).get('/api/auth/me').set(auth(p.token))).status).toBe(401);
  });

  it('password reset requires a valid, hashed, single-use code', async () => {
    const p = await register('PATIENT');
    await request(app).post('/api/auth/forgot-password').send({ email: p.email });
    const bad = await request(app).post('/api/auth/reset-password').send({ email: p.email, code: '000000', password: 'newpassword1' });
    expect(bad.status).toBe(400);
    const rec = await prisma.otpCode.findFirst({ where: { target: p.email, purpose: 'password_reset' } });
    expect(rec?.codeHash).toHaveLength(64); // stored hashed, never plain
  });
});

describe('payments', () => {
  it('cannot grant itself coins without gateway confirmation', async () => {
    const p = await register('PATIENT');
    const ref = 'CR-TEST-' + uniq();
    await prisma.paymentGatewayLog.create({ data: { userId: p.user.id, gateway: 'paystack', internalRef: ref, gatewayRef: 'pending', amount: 5000, status: 'pending', purpose: 'credit_purchase' } });
    // Gateway is unreachable/unpaid in tests -> must NOT credit.
    const r = await request(app).post('/api/credits/purchase/confirm').set(auth(p.token)).send({ internalRef: ref });
    expect(r.status).toBe(402);
    const bal = await request(app).get('/api/credits/balance').set(auth(p.token));
    expect(bal.body.balance).toBe(0);
  });

  it('accepts only correctly signed Paystack webhooks and credits exactly once', async () => {
    const p = await register('PATIENT');
    const ref = 'CR-WH-' + uniq();
    await prisma.paymentGatewayLog.create({ data: { userId: p.user.id, gateway: 'paystack', internalRef: ref, gatewayRef: 'pending', amount: 2500, status: 'pending', purpose: 'credit_purchase' } });
    const body = JSON.stringify({ event: 'charge.success', data: { status: 'success', reference: ref, amount: 250000, currency: 'NGN', id: 99 } });
    const forged = await request(app).post('/api/webhooks/paystack').set('Content-Type', 'application/json').set('x-paystack-signature', 'nope').send(body);
    expect(forged.status).toBe(401);
    const sig = crypto.createHmac('sha512', 'sk_test_dummy').update(body).digest('hex');
    for (let i = 0; i < 2; i++) {
      const ok = await request(app).post('/api/webhooks/paystack').set('Content-Type', 'application/json').set('x-paystack-signature', sig).send(body);
      expect(ok.status).toBe(200);
    }
    const bal = await request(app).get('/api/credits/balance').set(auth(p.token));
    expect(bal.body.balance).toBe(2500);
  });

  it('rejects an underpaid webhook', async () => {
    const p = await register('PATIENT');
    const ref = 'CR-UP-' + uniq();
    await prisma.paymentGatewayLog.create({ data: { userId: p.user.id, gateway: 'paystack', internalRef: ref, gatewayRef: 'pending', amount: 10000, status: 'pending', purpose: 'credit_purchase' } });
    const body = JSON.stringify({ event: 'charge.success', data: { status: 'success', reference: ref, amount: 100, currency: 'NGN', id: 1 } });
    const sig = crypto.createHmac('sha512', 'sk_test_dummy').update(body).digest('hex');
    await request(app).post('/api/webhooks/paystack').set('Content-Type', 'application/json').set('x-paystack-signature', sig).send(body);
    const bal = await request(app).get('/api/credits/balance').set(auth(p.token));
    expect(bal.body.balance).toBe(0);
  });
});

describe('care flows', () => {
  it('books only open slots, prices server-side and pays with coins', async () => {
    const doc = await register('DOCTOR', { specialty: 'Cardiology', licenseNumber: 'MDCN-T', consultationFee: 10000 });
    const pat = await register('PATIENT');
    await request(app).put('/api/availability/me').set(auth(doc.token)).send({ timezone: 'Africa/Lagos', rules: [0, 1, 2, 3, 4, 5, 6].map((d) => ({ dayOfWeek: d, startTime: '09:00', endTime: '12:00', slotMinutes: 30 })) });
    const day = new Date(Date.now() + 3 * 864e5).toISOString().slice(0, 10);
    const slots = await request(app).get(`/api/availability/${doc.user.id}/slots?date=${day}`).set(auth(pat.token));
    expect(slots.body.slots.length).toBe(6);
    const dprof = await prisma.doctorProfile.findUnique({ where: { userId: doc.user.id } });
    const off = await request(app).post('/api/patient/appointments').set(auth(pat.token)).send({ doctorId: dprof!.id, scheduledAt: `${day}T03:00:00.000Z` });
    expect(off.status).toBe(409);
    const ok = await request(app).post('/api/patient/appointments').set(auth(pat.token)).send({ doctorId: dprof!.id, scheduledAt: slots.body.slots[0].start });
    expect(ok.status).toBe(201);
    expect(Number(ok.body.serviceFee)).toBe(500);
    const dup = await request(app).post('/api/patient/appointments').set(auth(pat.token)).send({ doctorId: dprof!.id, scheduledAt: slots.body.slots[0].start });
    expect(dup.status).toBe(409);
    const broke = await request(app).post('/api/payments').set(auth(pat.token)).send({ payableType: 'APPOINTMENT', payableId: ok.body.id, method: 'WALLET' });
    expect(broke.status).toBe(400);
    await getOrCreateLedger(pat.user.id);
    await purchaseCredits(pat.user.id, 20000, 'TEST-' + uniq(), 'test top-up');
    const paid = await request(app).post('/api/payments').set(auth(pat.token)).send({ payableType: 'APPOINTMENT', payableId: ok.body.id, method: 'WALLET' });
    expect(paid.status).toBe(201);
    expect((await request(app).get('/api/credits/balance').set(auth(pat.token))).body.balance).toBe(9500);
    // Doctor declines -> automatic refund
    await request(app).post(`/api/doctor/appointments/${ok.body.id}/respond`).set(auth(doc.token)).send({ action: 'CANCEL', notes: 'Unavailable' });
    expect((await request(app).get('/api/credits/balance').set(auth(pat.token))).body.balance).toBe(20000);
  });

  it('ignores client prices and blocks prescription-only drugs without a prescription', async () => {
    const ph = await register('PHARMACY', { pharmacyName: 'Test Pharm', licenseNumber: 'PCN-T' });
    const pat = await register('PATIENT');
    const otc = await request(app).post('/api/pharmacy/inventory').set(auth(ph.token)).send({ name: 'Paracetamol', stock: 10, price: 500 });
    const pom = await request(app).post('/api/pharmacy/inventory').set(auth(ph.token)).send({ name: 'Amoxicillin', stock: 10, price: 1500, requiresPrescription: true });
    const pid = (await prisma.pharmacyProfile.findUnique({ where: { userId: ph.user.id } }))!.id;
    const o = await request(app).post('/api/patient/orders').set(auth(pat.token)).send({ pharmacyId: pid, items: [{ inventoryId: otc.body.id, name: 'x', qty: 2, price: 1 }] });
    expect(o.status).toBe(201);
    expect(Number(o.body.total)).toBe(1000);
    const rx = await request(app).post('/api/patient/orders').set(auth(pat.token)).send({ pharmacyId: pid, items: [{ inventoryId: pom.body.id, name: 'x', qty: 1, price: 1 }] });
    expect(rx.status).toBe(400);
  });

  it('POS checkout deducts stock and applies tax', async () => {
    const ph = await register('PHARMACY', { pharmacyName: 'POS Pharm', licenseNumber: 'PCN-P' });
    const item = await request(app).post('/api/pharmacy/inventory').set(auth(ph.token)).send({ name: 'Vitamin C', stock: 5, price: 1000 });
    const sale = await request(app).post('/api/pharmacy-ops/pos/checkout').set(auth(ph.token)).send({ items: [{ inventoryId: item.body.id, qty: 2 }], paymentMethod: 'CASH' });
    expect(sale.status).toBe(201);
    expect(Number(sale.body.total)).toBe(2100);
    const inv = await prisma.inventory.findUnique({ where: { id: item.body.id } });
    expect(inv!.stock).toBe(3);
    const over = await request(app).post('/api/pharmacy-ops/pos/checkout').set(auth(ph.token)).send({ items: [{ inventoryId: item.body.id, qty: 9 }], paymentMethod: 'CASH' });
    expect(over.status).toBe(409);
  });
});

describe('identity, privacy & emergency card', () => {
  it('applies a signed Didit decision and rejects unsigned ones', async () => {
    const p = await register('PATIENT');
    const sessionId = 'sess-' + uniq();
    await prisma.kycVerification.create({ data: { userId: p.user.id, sessionId, status: 'In Progress' } });
    const body = JSON.stringify({ session_id: sessionId, status: 'Approved', vendor_data: p.user.id, decision: { id_verification: { document_type: 'Passport', document_number: 'A12345678', full_name: 'Test User' } } });
    const bad = await request(app).post('/api/webhooks/didit').set('Content-Type', 'application/json').set('x-signature', 'x').send(body);
    expect(bad.status).toBe(401);
    const sig = crypto.createHmac('sha256', 'didit_test_secret').update(body).digest('hex');
    const ok = await request(app).post('/api/webhooks/didit').set('Content-Type', 'application/json').set('x-signature', sig).set('x-timestamp', String(Math.floor(Date.now() / 1000))).send(body);
    expect(ok.status).toBe(200);
    const u = await prisma.user.findUnique({ where: { id: p.user.id } });
    expect(u!.kycStatus).toBe('APPROVED');
    const k = await prisma.kycVerification.findUnique({ where: { sessionId } });
    expect(k!.documentLast4).toBe('5678');
  });

  it('accepts Didit v3 X-Signature-V2 (canonical sorted JSON)', async () => {
    const p = await register('PATIENT');
    const sessionId = 'sess3-' + uniq();
    await prisma.kycVerification.create({ data: { userId: p.user.id, sessionId, status: 'In Progress' } });
    const payload = { status: 'Declined', session_id: sessionId, vendor_data: p.user.id, decision: { id_verifications: [{ document_type: 'Identity Card', document_number: 'NIN99887766', score: 1.0 }] } };
    const sortKeys = (v: any): any => (Array.isArray(v) ? v.map(sortKeys) : v && typeof v === 'object' ? Object.keys(v).sort().reduce((o: any, k) => ((o[k] = sortKeys(v[k])), o), {}) : v);
    const sig = crypto.createHmac('sha256', 'didit_test_secret').update(JSON.stringify(sortKeys(payload))).digest('hex');
    const r = await request(app).post('/api/webhooks/didit').set('Content-Type', 'application/json').set('x-signature-v2', sig).set('x-timestamp', String(Math.floor(Date.now() / 1000))).send(JSON.stringify(payload, null, 2));
    expect(r.status).toBe(200);
    expect((await prisma.user.findUnique({ where: { id: p.user.id } }))!.kycStatus).toBe('DECLINED');
    expect((await prisma.kycVerification.findUnique({ where: { sessionId } }))!.documentLast4).toBe('7766');
  });

  it('serves a minimal public emergency card and supports account deletion', async () => {
    const p = await register('PATIENT');
    await request(app).patch('/api/auth/profile').set(auth(p.token)).send({ bloodType: 'O+', allergies: 'Penicillin' });
    const card = await request(app).get('/api/health/emergency-card').set(auth(p.token));
    const pub = await request(app).get('/api/public/emergency-card/' + card.body.token);
    expect(pub.status).toBe(200);
    expect(pub.body.bloodType).toBe('O+');
    expect(pub.body.email).toBeUndefined();
    const exp = await request(app).get('/api/privacy/export').set(auth(p.token));
    expect(exp.status).toBe(200);
    expect(exp.body.user.passwordHash).toBeUndefined();
    const del = await request(app).post('/api/privacy/delete').set(auth(p.token)).send({ confirm: 'DELETE' });
    expect(del.status).toBe(200);
    expect((await request(app).post('/api/auth/login').send({ email: p.email, password: 'Clinic-Pass-2026' })).status).toBe(401);
  });
});

describe('provider earnings & payouts (Bolt-style)', () => {
  async function setup() {
    const admin = await prisma.user.create({ data: { email: `admin-${uniq()}@test.io`, name: 'Admin', passwordHash: 'x', role: 'ADMIN', isSuperAdmin: true } });
    await saveFinance({ commission: { APPOINTMENT: 20 }, holdHours: 0, minPayout: 1000, payoutGateway: 'manual', cashEnabled: true, cashDebtLimit: 4000 }, admin.id);
    const doc = await register('DOCTOR', { specialty: 'GP', licenseNumber: 'MDCN-E', consultationFee: 10000 });
    const pat = await register('PATIENT');
    await request(app).put('/api/availability/me').set(auth(doc.token)).send({ timezone: 'Africa/Lagos', rules: [0, 1, 2, 3, 4, 5, 6].map((d) => ({ dayOfWeek: d, startTime: '08:00', endTime: '18:00', slotMinutes: 30 })) });
    const dprof = await prisma.doctorProfile.findUnique({ where: { userId: doc.user.id } });
    const book = async (n: number) => {
      const day = new Date(Date.now() + (2 + n) * 864e5).toISOString().slice(0, 10);
      const slots = await request(app).get(`/api/availability/${doc.user.id}/slots?date=${day}`).set(auth(pat.token));
      return (await request(app).post('/api/patient/appointments').set(auth(pat.token)).send({ doctorId: dprof!.id, scheduledAt: slots.body.slots[0].start })).body;
    };
    return { admin, doc, pat, book };
  }

  it('in-app: provider earns fee minus commission on completion; payout debits the balance', async () => {
    const { doc, pat, book } = await setup();
    const a = await book(1);
    await getOrCreateLedger(pat.user.id);
    await purchaseCredits(pat.user.id, 50000, 'TEST-' + uniq(), 'top-up');
    await request(app).post('/api/payments').set(auth(pat.token)).send({ payableType: 'APPOINTMENT', payableId: a.id, method: 'WALLET' });
    expect((await balanceOf(doc.user.id)).balance).toBe(0); // nothing until the service is delivered
    await request(app).post(`/api/doctor/appointments/${a.id}/respond`).set(auth(doc.token)).send({ action: 'COMPLETE' });
    await request(app).post(`/api/doctor/appointments/${a.id}/respond`).set(auth(doc.token)).send({ action: 'COMPLETE' }); // idempotent
    expect((await balanceOf(doc.user.id)).balance).toBe(8000); // 10,000 - 20%
    await prisma.bankAccount.create({ data: { userId: doc.user.id, bankCode: '058', bankName: 'GTBank', accountNumber: '0123456789', accountName: 'Doc', isPrimary: true } });
    const earn = await request(app).get('/api/earnings').set(auth(doc.token));
    expect(earn.body.available).toBe(8000);
    const out = await request(app).post('/api/earnings/cash-out').set(auth(doc.token));
    expect(out.status).toBe(200);
    expect(out.body.status).toBe('PENDING'); // manual gateway → admin marks paid
    expect((await balanceOf(doc.user.id)).balance).toBe(0);
    await markPayout(out.body.reference, 'FAILED', 'test');
    expect((await balanceOf(doc.user.id)).balance).toBe(8000); // failed payout returned to balance
  });

  it('cash: provider confirms receipt, commission becomes a debt, cash blocked past the limit', async () => {
    const { doc, pat, book } = await setup();
    for (let i = 0; i < 4; i++) {
      const a = await book(10 + i);
      const p = await request(app).post('/api/payments').set(auth(pat.token)).send({ payableType: 'APPOINTMENT', payableId: a.id, method: 'CASH' });
      if (i === 2) { expect(p.status).toBe(400); break; } // owes 5,000 after two jobs > 4,000 limit, so the third cash job is refused
      expect(p.status).toBe(201);
      await request(app).post(`/api/payments/${p.body.id}/confirm`).set(auth(doc.token));
      await request(app).post(`/api/doctor/appointments/${a.id}/respond`).set(auth(doc.token)).send({ action: 'COMPLETE' });
    }
    const b = await balanceOf(doc.user.id);
    // per job: 20% of 10,000 commission + 500 patient booking fee the doctor collected in cash
    expect(b.balance).toBe(-5000);
    expect(b.owed).toBe(5000);
  });

  it('only super admins can change fees', async () => {
    const plainAdmin = await prisma.user.create({ data: { email: `ad-${uniq()}@test.io`, name: 'A', passwordHash: 'x', role: 'ADMIN' } });
    const { signToken } = await import('../src/utils/jwt');
    const t = signToken({ userId: plainAdmin.id, role: 'ADMIN' as any, isSuperAdmin: false, tv: 0 } as any, process.env.JWT_SECRET!, '1h');
    const r = await request(app).put('/api/admin-ops/finance').set(auth(t)).send({ commission: { APPOINTMENT: 50 } });
    expect(r.status).toBe(403);
  });
});

describe('direct split payments & institution routing', () => {
  async function world(sharePct: number) {
    const admin = await prisma.user.create({ data: { email: `adm-${uniq()}@test.io`, name: 'Admin', passwordHash: 'x', role: 'ADMIN', isSuperAdmin: true } });
    await saveFinance({ commission: { APPOINTMENT: 20 }, holdHours: 0, patientServiceFeePercent: 5 }, admin.id);
    const inst = await register('INSTITUTION', { name: 'City Hospital', type: 'HOSPITAL', licenseNumber: 'H-9' });
    const doc = await register('DOCTOR', { specialty: 'GP', licenseNumber: 'MDCN-S', consultationFee: 10000 });
    const pat = await register('PATIENT');
    const ip = await prisma.institutionProfile.findUnique({ where: { userId: inst.user.id } });
    await prisma.institutionProfile.update({ where: { id: ip!.id }, data: { staffSharePercent: sharePct } });
    await prisma.institutionStaff.create({ data: { institutionId: ip!.id, userId: doc.user.id, name: 'Doc', email: doc.email, staffRole: 'DOCTOR', status: 'ACTIVE', joinedAt: new Date() } });
    await request(app).put('/api/availability/me').set(auth(doc.token)).send({ timezone: 'Africa/Lagos', rules: [0, 1, 2, 3, 4, 5, 6].map((d) => ({ dayOfWeek: d, startTime: '08:00', endTime: '18:00', slotMinutes: 30 })) });
    const dprof = await prisma.doctorProfile.findUnique({ where: { userId: doc.user.id } });
    const day = new Date(Date.now() + 5 * 864e5).toISOString().slice(0, 10);
    const slots = await request(app).get(`/api/availability/${doc.user.id}/slots?date=${day}`).set(auth(pat.token));
    const appt = (await request(app).post('/api/patient/appointments').set(auth(pat.token)).send({ doctorId: dprof!.id, scheduledAt: slots.body.slots[0].start })).body;
    return { inst, doc, pat, appt };
  }

  it('splits an affiliated doctor\'s coin earnings with the institution', async () => {
    const { inst, doc, pat, appt } = await world(60);
    await getOrCreateLedger(pat.user.id);
    await purchaseCredits(pat.user.id, 20000, 'TEST-' + uniq(), 'top-up');
    await request(app).post('/api/payments').set(auth(pat.token)).send({ payableType: 'APPOINTMENT', payableId: appt.id, method: 'WALLET' });
    await request(app).post(`/api/doctor/appointments/${appt.id}/respond`).set(auth(doc.token)).send({ action: 'COMPLETE' });
    // 10,000 fee - 20% = 8,000 net → 60% (4,800) institution, 3,200 doctor
    expect((await balanceOf(inst.user.id)).balance).toBe(4800);
    expect((await balanceOf(doc.user.id)).balance).toBe(3200);
  });

  it('settles a split card payment directly, and claws back shares on refund', async () => {
    const { inst, doc, pat, appt } = await world(100);
    // Institution has a split subaccount; the doctor has none (but all of the net goes to the institution anyway).
    await prisma.bankAccount.create({ data: { userId: inst.user.id, bankCode: '058', bankName: 'GTBank', accountNumber: '0011223344', accountName: 'City Hospital', isPrimary: true, isVerified: true, paystackSubaccount: 'ACCT_test' } });
    const plan = await planFor('APPOINTMENT', appt.id, pat.user.id);
    expect(plan.total).toBe(10500);
    expect(plan.payees).toEqual([expect.objectContaining({ userId: inst.user.id, role: 'INSTITUTION', amount: 8000 })]);
    expect(plan.platformAmount).toBe(2500); // 2,000 commission + 500 booking fee
    const ref = 'PY-T-' + uniq();
    await prisma.paymentGatewayLog.create({ data: { userId: pat.user.id, gateway: 'paystack', internalRef: ref, gatewayRef: 'pending', amount: plan.total, status: 'pending', purpose: 'direct_payment', requestPayload: { payableType: 'APPOINTMENT', payableId: appt.id, plan, settled: { [inst.user.id]: true } } as any } });
    const body = JSON.stringify({ event: 'charge.success', data: { status: 'success', reference: ref, amount: plan.total * 100, currency: 'NGN', id: 777 } });
    const sig = crypto.createHmac('sha512', 'sk_test_dummy').update(body).digest('hex');
    expect((await request(app).post('/api/webhooks/paystack').set('Content-Type', 'application/json').set('x-paystack-signature', sig).send(body)).status).toBe(200);
    const pay = await prisma.payment.findFirst({ where: { payableId: appt.id, status: 'CONFIRMED' } });
    expect(pay?.method).toBe('CARD');
    expect((await prisma.appointment.findUnique({ where: { id: appt.id } }))!.paymentStatus).toBe('PAID');
    expect(await prisma.providerLedgerEntry.count({ where: { providerUserId: inst.user.id, type: 'DIRECT_SETTLED', sourceId: appt.id } })).toBe(1);
    expect((await balanceOf(inst.user.id)).balance).toBe(0); // money already in their bank
    // Doctor declines: patient refunded by the gateway, institution's settled share recovered from future earnings.
    await request(app).post(`/api/doctor/appointments/${appt.id}/respond`).set(auth(doc.token)).send({ action: 'CANCEL', notes: 'Away' });
    expect((await prisma.payment.findUnique({ where: { id: pay!.id } }))!.status).toBe('CANCELLED');
    expect((await balanceOf(inst.user.id)).balance).toBe(-8000);
  });
});

describe('marketing links', () => {
  it('tells repeat opens on one device apart from a shared link, and attributes the signup', async () => {
    const { signToken } = await import('../src/utils/jwt');
    const boss = await prisma.user.create({ data: { email: `mk-${uniq()}@test.io`, name: 'Boss', passwordHash: 'x', role: 'ADMIN', isSuperAdmin: true } });
    const plain = await prisma.user.create({ data: { email: `mk-${uniq()}@test.io`, name: 'Ops', passwordHash: 'x', role: 'ADMIN', isSuperAdmin: false } });
    const t = signToken({ userId: boss.id, role: 'ADMIN' as any, isSuperAdmin: true, tv: 0 } as any, process.env.JWT_SECRET!, '1h');
    const t2 = signToken({ userId: plain.id, role: 'ADMIN' as any, isSuperAdmin: false, tv: 0 } as any, process.env.JWT_SECRET!, '1h');
    expect((await request(app).get('/api/admin-ops/marketing/overview').set(auth(t2))).status).toBe(403);

    const created = await request(app).post('/api/admin-ops/marketing/links').set(auth(t)).send({ label: 'Flyers ' + uniq(), channel: 'qr' });
    const link = created.body;
    expect(created.status).toBe(201);
    expect(link.url).toContain('/go/' + link.slug);
    const phoneA = crypto.randomUUID(), phoneB = crypto.randomUUID();
    const open = (deviceId: string, ua: string) => request(app).post('/api/mkt/open').set('User-Agent', ua).set('cf-ipcountry', 'NG').set('cf-ipcity', 'Lagos').send({ slug: link.slug, deviceId });
    const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_1 like Mac OS X) AppleWebKit/605.1.15 Version/17.1 Mobile/15E148 Safari/604.1';
    const r1 = await open(phoneA, iphone); const r2 = await open(phoneA, iphone); const r3 = await open(phoneA, iphone);
    expect([r1.body.openNo, r2.body.openNo, r3.body.openNo]).toEqual([1, 2, 3]);
    expect(r3.body.deviceNo).toBe(1);
    let ov = (await request(app).get('/api/admin-ops/marketing/overview?linkId=' + link.id).set(auth(t))).body;
    expect(ov.perLink[0].verdict).toBe('1 device, opened 3×');

    const r4 = await open(phoneB, 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36 WhatsApp/2.24');
    expect(r4.body).toMatchObject({ deviceNo: 2, openNo: 1, newDevice: true });
    await request(app).post('/api/mkt/lead').send({ slug: link.slug, deviceId: phoneB, name: 'Bola', phone: '+2348030000000', consent: true }).expect(201);
    const email = `mk-${uniq()}@test.io`;
    await request(app).post('/api/auth/register').send({ email, password: 'Clinic-Pass-2026', name: 'Bola', role: 'PATIENT', acceptTerms: true, dataConsent: true, providerTerms: true, mkt: { deviceKey: 'd:' + phoneB } }).expect(201);

    ov = (await request(app).get('/api/admin-ops/marketing/overview?linkId=' + link.id).set(auth(t))).body;
    const l = ov.perLink[0];
    expect(l).toMatchObject({ opens: 4, devices: 2, repeatOpens: 2, verdict: 'Shared · 2 devices', signups: 1, leads: 1 });
    expect(ov.leads[0].opensBefore).toBe(1);
    const pixel = ov.recentOpens.find((o: any) => o.deviceNo === 2);
    expect(pixel).toMatchObject({ inApp: 'WhatsApp', model: 'Pixel 7', registered: true });
    const qr = await request(app).get(`/api/admin-ops/marketing/links/${link.id}/qr.svg`).set(auth(t));
    expect(qr.status).toBe(200);
    expect(qr.headers['content-type']).toContain('image/svg+xml');
    // Super admins are told about every enquiry, and the console counts the ones nobody has handled.
    const sum = (await request(app).get('/api/admin-ops/marketing/leads/summary').set(auth(t))).body;
    expect(sum.newCount).toBeGreaterThanOrEqual(1);
    expect((await request(app).get('/api/admin-ops/marketing/leads/summary').set(auth(t2))).status).toBe(403);
    await new Promise((r) => setTimeout(r, 300));
    expect(await prisma.notification.count({ where: { userId: boss.id, type: 'lead' } })).toBeGreaterThanOrEqual(1);
  });
});

describe('provider verification documents', () => {
  it('cannot approve a provider until ID, proof of address and licence are uploaded', async () => {
    const { signToken } = await import('../src/utils/jwt');
    const boss = await prisma.user.create({ data: { email: `v-${uniq()}@test.io`, name: 'Boss', passwordHash: 'x', role: 'ADMIN', isSuperAdmin: true } });
    const t = signToken({ userId: boss.id, role: 'ADMIN' as any, isSuperAdmin: true, tv: 0 } as any, process.env.JWT_SECRET!, '1h');
    const doc = await register('DOCTOR', { licenseNumber: 'MDCN-' + uniq() });
    const approve = () => request(app).post('/api/admin-ops/verifications/' + doc.user.id).set(auth(t)).send({ decision: 'VERIFIED', overrideKyc: true });
    let r = await approve();
    expect(r.status).toBe(400);
    expect(r.body.error).toContain('Government-issued ID');
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    for (const type of ['IDENTITY', 'PROOF_OF_ADDRESS']) await request(app).post('/api/verification/documents').set(auth(doc.token)).send({ type, dataUri: png }).expect(201);
    // An expired licence does not count
    await request(app).post('/api/verification/documents').set(auth(doc.token)).send({ type: 'LICENSE', dataUri: png, expiresAt: '2020-01-01' }).expect(201);
    r = await approve();
    expect(r.status).toBe(400);
    expect(r.body.error).toContain('licence');
    const q = await request(app).get('/api/admin-ops/verifications?status=PENDING').set(auth(t));
    expect(q.body.find((u: any) => u.id === doc.user.id).missingDocuments).toEqual(['Health / practising licence']);
    await request(app).post('/api/verification/documents').set(auth(doc.token)).send({ type: 'LICENSE', dataUri: png, expiresAt: '2030-01-01' }).expect(201);
    expect((await approve()).status).toBe(200);
  });
});

describe('marketing precise location', () => {
  it('stores a position only from the device that made the open', async () => {
    const dev = crypto.randomUUID(), other = crypto.randomUUID();
    const open = await request(app).post('/api/mkt/open').send({ deviceId: dev }).expect(200);
    await request(app).post('/api/mkt/locate').send({ visitId: open.body.visitId, deviceId: other, lat: 6.45, lng: 3.39, accuracy: 7 }).expect(404);
    await request(app).post('/api/mkt/locate').send({ visitId: open.body.visitId, deviceId: dev, lat: 6.4541237, lng: 3.3947112, accuracy: 7.24 }).expect(200);
    const v = await prisma.marketingVisit.findUnique({ where: { id: open.body.visitId } });
    expect(v).toMatchObject({ lat: 6.454124, lng: 3.394711, accuracyM: 7.2 });
  });
});

describe('emergency: going to a hospital yourself', () => {
  it('lists open hospitals near the patient, alerts the chosen one, and tells the patient when it is ready', async () => {
    const o = Math.round(Math.random() * 3000) / 1000 + 1; // degrees east, unique per run
    const inst = await register('INSTITUTION', { name: 'ER Hospital ' + uniq(), type: 'HOSPITAL', licenseNumber: 'H-' + uniq() });
    const closed = await register('INSTITUTION', { name: 'Closed Hospital ' + uniq(), type: 'HOSPITAL', licenseNumber: 'H-' + uniq() });
    await prisma.user.updateMany({ where: { id: { in: [inst.user.id, closed.user.id] } }, data: { verificationStatus: 'VERIFIED' } });
    // Hospital sets its emergency board
    await prisma.institutionProfile.update({ where: { userId: inst.user.id }, data: { lat: 6.5158, lng: 3.3898 + o } });
    await prisma.institutionProfile.update({ where: { userId: closed.user.id }, data: { lat: 6.5100, lng: 3.3700 + o, emergencyCare: true, erOpen: false } });
    const board = await request(app).patch('/api/institution/er').set(auth(inst.token)).send({ emergencyCare: true, erOpen: true, erDoctorsOnDuty: 2, erNursesOnDuty: 3, erServices: ['Trauma / accidents', 'Not a real service'] });
    expect(board.status).toBe(200);
    expect(board.body.erServices).toEqual(['Trauma / accidents']);

    const pat = await register('PATIENT');
    const other = await register('PATIENT');
    expect((await request(app).get('/api/er/hospitals').set(auth(pat.token))).status).toBe(400); // location needed
    const near = await request(app).get(`/api/er/hospitals?lat=6.4990&lng=${3.355 + o}&type=ACCIDENT`).set(auth(pat.token));
    expect(near.status).toBe(200);
    const mine = near.body.find((h: any) => h.userId === inst.user.id);
    expect(mine).toMatchObject({ erOpen: true, erDoctorsOnDuty: 2, handlesType: true });
    expect(near.body.findIndex((h: any) => h.userId === inst.user.id)).toBeLessThan(near.body.findIndex((h: any) => h.userId === closed.user.id)); // open first
    expect((await request(app).get('/api/er/hospitals?lat=6.5&lng=3.36').set(auth(inst.token))).status).toBe(403); // patients only

    const closedProfile = await prisma.institutionProfile.findUnique({ where: { userId: closed.user.id } });
    expect((await request(app).post('/api/er/arrivals').set(auth(pat.token)).send({ institutionId: closedProfile!.id, lat: 6.499, lng: 3.355 + o })).status).toBe(409);
    const a = await request(app).post('/api/er/arrivals').set(auth(pat.token)).send({ institutionId: mine.id, type: 'ACCIDENT', transport: 'TAXI', notes: 'deep cut', lat: 6.499, lng: 3.355 + o });
    expect(a.status).toBe(201);
    expect(a.body).toMatchObject({ status: 'REQUESTED', type: 'ACCIDENT', transport: 'TAXI' });
    expect(a.body.etaMinutes).toBeGreaterThan(0);
    expect(await prisma.notification.count({ where: { userId: inst.user.id, type: 'emergency' } })).toBeGreaterThanOrEqual(1);

    // Hospital sees it with the patient's medical summary; another patient cannot touch it
    const b = await request(app).get('/api/institution/er').set(auth(inst.token));
    const incoming = b.body.arrivals.find((x: any) => x.id === a.body.id);
    expect(incoming.patient.name).toBe('PATIENT Tester');
    expect((await request(app).post(`/api/er/arrivals/${a.body.id}/cancel`).set(auth(other.token))).status).toBe(404);
    expect((await request(app).post(`/api/institution/er/${a.body.id}/respond`).set(auth(closed.token)).send({ accept: true })).status).toBe(404);

    // Position on the way updates the arrival time; hospital accepts with a note for the patient
    const loc = await request(app).post(`/api/er/arrivals/${a.body.id}/location`).set(auth(pat.token)).send({ lat: 6.512, lng: 3.385 + o });
    expect(loc.body.etaMinutes).toBeLessThan(a.body.etaMinutes);
    const acc = await request(app).post(`/api/institution/er/${a.body.id}/respond`).set(auth(inst.token)).send({ accept: true, readyNote: 'Use the Emergency gate' });
    expect(acc.body).toMatchObject({ status: 'ACCEPTED', readyNote: 'Use the Emergency gate' });
    expect(await prisma.notification.count({ where: { userId: pat.user.id, type: 'emergency' } })).toBeGreaterThanOrEqual(1);
    const trips = await request(app).get('/api/er/arrivals').set(auth(pat.token));
    expect(trips.body[0]).toMatchObject({ id: a.body.id, status: 'ACCEPTED' });
    expect(trips.body[0].institution.name).toContain('ER Hospital');

    expect((await request(app).post(`/api/er/arrivals/${a.body.id}/arrived`).set(auth(pat.token))).status).toBe(200);
    expect((await request(app).post(`/api/institution/er/${a.body.id}/status`).set(auth(inst.token)).send({ status: 'COMPLETED' })).body.status).toBe('COMPLETED');
    expect((await request(app).post(`/api/er/arrivals/${a.body.id}/cancel`).set(auth(pat.token))).status).toBe(409);

    // A hospital that cannot take the patient says why
    const a2 = await request(app).post('/api/er/arrivals').set(auth(pat.token)).send({ institutionId: mine.id, lat: 6.499, lng: 3.355 + o });
    const dec = await request(app).post(`/api/institution/er/${a2.body.id}/respond`).set(auth(inst.token)).send({ accept: false, reason: 'The emergency unit is full right now' });
    expect(dec.body).toMatchObject({ status: 'DECLINED', declineReason: 'The emergency unit is full right now' });
  });
});

describe('facility directory (listed before they join)', () => {
  it('finds listed facilities, lets the right account claim one once, and reports coverage to admins', async () => {
    const tag = uniq();
    const o = Math.round(Math.random() * 3000) / 1000 + 1;
    const [hosp, pharm, hmo] = await Promise.all([
      prisma.facilityListing.create({ data: { source: 'GRID3', sourceId: 'T-' + tag, name: `Zeta Teaching Hospital ${tag}`, category: 'TEACHING_HOSPITAL', state: 'Lagos', lga: 'Surulere', lat: 6.5158, lng: 3.3898 } }),
      prisma.facilityListing.create({ data: { source: 'OSM', sourceId: 'P-' + tag, name: `Zeta Pharmacy ${tag}`, category: 'PHARMACY', state: 'Lagos', lat: 6.52, lng: 3.39 } }),
      prisma.facilityListing.create({ data: { source: 'NHIA', sourceId: 'HMO-' + tag, name: `Zeta Health HMO ${tag}`, category: 'HMO', state: 'FCT', phone: '08000000000' } }),
    ]);
    expect((await request(app).get('/api/facilities/search')).status).toBe(400); // needs a name or a location
    const s = await request(app).get(`/api/facilities/search?q=zeta%20teaching%20${tag}`);
    expect(s.status).toBe(200);
    expect(s.body[0]).toMatchObject({ id: hosp.id, categoryLabel: 'Teaching hospital', onNhealth: false });
    const hmos = await request(app).get('/api/facilities/search?category=HMO&limit=150');
    expect(hmos.body.some((x: any) => x.id === hmo.id)).toBe(true);

    // A pharmacy account cannot claim a hospital; a hospital account can, once
    const ph = await register('PHARMACY', { pharmacyName: 'P ' + tag, licenseNumber: 'PCN-' + tag, address: 'x' });
    expect((await request(app).post(`/api/facilities/${hosp.id}/claim`).set(auth(ph.token))).status).toBe(400);
    expect((await request(app).post(`/api/facilities/${pharm.id}/claim`).set(auth(ph.token))).status).toBe(200);
    const h1 = await register('INSTITUTION', { name: 'H1 ' + tag, type: 'HOSPITAL', licenseNumber: 'H1-' + tag });
    const h2 = await register('INSTITUTION', { name: 'H2 ' + tag, type: 'HOSPITAL', licenseNumber: 'H2-' + tag });
    const c = await request(app).post(`/api/facilities/${hosp.id}/claim`).set(auth(h1.token));
    expect(c.body).toMatchObject({ onNhealth: true, userId: h1.user.id });
    expect((await request(app).post(`/api/facilities/${hosp.id}/claim`).set(auth(h2.token))).status).toBe(409);
    const ip = await prisma.institutionProfile.findUnique({ where: { userId: h1.user.id } });
    expect(ip).toMatchObject({ lat: 6.5158, lng: 3.3898, state: 'Lagos' }); // filled in from the listing
    expect((await request(app).get(`/api/facilities/search?claimable=1&q=zeta%20teaching%20${tag}`)).body).toHaveLength(0);

    // Patients see nearby hospitals not on N-Health in an emergency (claimed ones are on N-Health already)
    const pat = await register('PATIENT');
    await prisma.facilityListing.create({ data: { source: 'GRID3', sourceId: 'G-' + tag, name: `Zeta General Hospital ${tag}`, category: 'GENERAL_HOSPITAL', state: 'Lagos', lat: 6.50, lng: 3.36 + o } });
    const un = await request(app).get(`/api/er/unlisted?lat=6.499&lng=${3.355 + o}`).set(auth(pat.token));
    expect(un.body.some((x: any) => x.name === `Zeta General Hospital ${tag}`)).toBe(true);
    expect(un.body.some((x: any) => x.id === hosp.id)).toBe(false);

    // Admin: coverage, add a missing facility, fix a listing
    const boss = await prisma.user.create({ data: { email: `f-${tag}@test.io`, name: 'Boss', passwordHash: 'x', role: 'ADMIN', isSuperAdmin: true } });
    const { signToken } = await import('../src/utils/jwt');
    const t = signToken({ userId: boss.id, role: 'ADMIN' as any, isSuperAdmin: true, tv: 0 } as any, process.env.JWT_SECRET!, '1h');
    expect((await request(app).get('/api/admin-ops/facilities/coverage').set(auth(pat.token))).status).toBe(403);
    const cov = await request(app).get('/api/admin-ops/facilities/coverage').set(auth(t));
    expect(cov.body.total).toBeGreaterThanOrEqual(4);
    expect(cov.body.categories.find((x: any) => x.key === 'HMO').count).toBeGreaterThanOrEqual(1);
    const add = await request(app).post('/api/admin-ops/facilities').set(auth(t)).send({ name: `Zeta Blood Bank ${tag}`, category: 'BLOOD_BANK', state: 'Kano' });
    expect(add.status).toBe(201);
    expect((await request(app).post('/api/admin-ops/facilities').set(auth(t)).send({ name: `Zeta Blood Bank ${tag}`, category: 'BLOOD_BANK', state: 'Kano' })).status).toBe(409);
    const fix = await request(app).patch(`/api/admin-ops/facilities/${pharm.id}`).set(auth(t)).send({ phone: '0801 234 5678', hidden: true });
    expect(fix.body).toMatchObject({ phone: '0801 234 5678', hidden: true, addedById: boss.id });
  });
});

describe('invite reward (coins)', () => {
  it('gives the inviter 1 coin once, after the invited person confirms their email or phone', async () => {
    const { rewardInviter, COIN_VALUE_NGN } = await import('../src/services/coins');
    const inviter = await register('PATIENT');
    const code = (await prisma.user.findUnique({ where: { id: inviter.user.id } }))!.referralCode!;
    const email = `inv-${uniq()}@test.io`;
    const r = await request(app).post('/api/auth/register').send({ email, password: 'Clinic-Pass-2026', name: 'Ada Friend', role: 'PATIENT', acceptTerms: true, dataConsent: true, providerTerms: true, referralCode: code });
    expect(r.status).toBe(201);
    const friendId = r.body.user.id;
    const bal = async () => Number((await prisma.creditLedger.findUnique({ where: { userId: inviter.user.id } }))?.balance || 0);
    const before = await bal();
    await rewardInviter(friendId); // not confirmed yet: nothing
    expect(await bal()).toBe(before);
    await prisma.user.update({ where: { id: friendId }, data: { emailVerifiedAt: new Date() } });
    await rewardInviter(friendId);
    await rewardInviter(friendId); // only once
    expect(await bal()).toBe(before + 1 * COIN_VALUE_NGN); // 1 coin, kept as ₦10 inside
    const s = await request(app).get('/api/invites/summary').set(auth(inviter.token));
    expect(s.body).toMatchObject({ joined: 1, confirmed: 1, coinsEarned: 1, rewardCoins: 1 });
    const cfg = await request(app).get('/api/config');
    expect(cfg.body).toMatchObject({ coinValue: 10, inviteRewardCoins: 1 });
  });
});

describe('health jobs (gigs)', () => {
  it('lets a verified pharmacy recruit a pharmacist, alerts matching workers, and runs applications to hire', async () => {
    const tag = uniq();
    const ph = await register('PHARMACY', { pharmacyName: 'Gig Pharmacy ' + tag, licenseNumber: 'PCN-G' + tag, address: 'Yaba' });
    await prisma.user.update({ where: { id: ph.user.id }, data: { verificationStatus: 'VERIFIED' } });
    await prisma.pharmacyProfile.update({ where: { userId: ph.user.id }, data: { state: 'Lagos', city: 'Yaba' } });
    const worker = await register('PATIENT');
    const other = await register('PATIENT');
    // The worker sets up a work profile and wants alerts in Lagos
    expect((await request(app).post('/api/gigs/x/apply').set(auth(worker.token))).status).toBe(404);
    const wp = await request(app).put('/api/work-profile').set(auth(worker.token)).send({ profession: 'PHARMACIST', licenseNumber: 'PCN-123', yearsExperience: 4, states: ['Lagos'], cvUrl: 'https://files.example/cv.pdf' });
    expect(wp.body).toMatchObject({ profession: 'PHARMACIST', licenseBody: 'PCN', openToWork: true });

    // A pharmacy cannot recruit doctors; a patient cannot post
    const base = { profession: 'PHARMACIST', positions: 2, experience: 'MID', employmentType: 'PART_TIME', shifts: ['NIGHT', 'WEEKEND'], payMin: 150000, payMax: 250000, payPeriod: 'MONTH', benefits: ['Meals', 'Not real'], description: 'Night and weekend pharmacist for a busy community pharmacy in Yaba.' };
    expect((await request(app).post('/api/gigs').set(auth(ph.token)).send({ ...base, profession: 'DOCTOR' })).status).toBe(400);
    expect((await request(app).post('/api/gigs').set(auth(worker.token)).send(base)).status).toBe(403);
    expect((await request(app).post('/api/gigs').set(auth(ph.token)).send({ ...base, payMin: 300000 })).status).toBe(400); // max < min
    const g = await request(app).post('/api/gigs').set(auth(ph.token)).send(base);
    expect(g.status).toBe(201);
    expect(g.body).toMatchObject({ orgName: 'Gig Pharmacy ' + tag, orgType: 'PHARMACY', state: 'Lagos', positions: 2, benefits: ['Meals'] });
    expect(g.body.alerted).toBeGreaterThanOrEqual(1); // other test runs may have left matching workers
    expect(await prisma.notification.count({ where: { userId: worker.user.id, type: 'gig' } })).toBe(1);

    // Workers find and apply; one application per person; no profile, no application
    const list = await request(app).get('/api/gigs?profession=PHARMACIST&state=Lagos').set(auth(worker.token));
    expect(list.body.some((x: any) => x.id === g.body.id && x.typeLabel === 'Part-time')).toBe(true);
    expect((await request(app).post(`/api/gigs/${g.body.id}/apply`).set(auth(other.token)).send({})).status).toBe(400);
    expect((await request(app).post(`/api/gigs/${g.body.id}/apply`).set(auth(ph.token)).send({})).status).toBe(400); // own job
    const a = await request(app).post(`/api/gigs/${g.body.id}/apply`).set(auth(worker.token)).send({ coverNote: 'I am available nights', expectedPay: 200000 });
    expect(a.status).toBe(201);
    expect((await request(app).post(`/api/gigs/${g.body.id}/apply`).set(auth(worker.token)).send({})).status).toBe(409);

    // Employer sees the applicant; contact details only after shortlisting; others cannot see
    expect((await request(app).get(`/api/gigs/${g.body.id}/applicants`).set(auth(worker.token))).status).toBe(404);
    let ap = (await request(app).get(`/api/gigs/${g.body.id}/applicants`).set(auth(ph.token))).body[0];
    expect(ap.profile).toMatchObject({ professionLabel: 'Pharmacist', yearsExperience: 4, cvUrl: 'https://files.example/cv.pdf' });
    expect(ap.applicant.email).toBeUndefined();
    await request(app).patch(`/api/gigs/applications/${a.body.id}`).set(auth(ph.token)).send({ status: 'SHORTLISTED', employerNote: 'Interview Monday 10am' }).expect(200);
    ap = (await request(app).get(`/api/gigs/${g.body.id}/applicants`).set(auth(ph.token))).body[0];
    expect(ap.applicant.email).toBeDefined();
    const mine = await request(app).get('/api/gigs/applications/mine').set(auth(worker.token));
    expect(mine.body[0]).toMatchObject({ status: 'SHORTLISTED', employerNote: 'Interview Monday 10am' });
    await request(app).patch(`/api/gigs/applications/${a.body.id}`).set(auth(ph.token)).send({ status: 'HIRED' }).expect(200);
    const posted = await request(app).get('/api/gigs/mine/posted').set(auth(ph.token));
    expect(posted.body[0]).toMatchObject({ applicants: 1, hired: 1, status: 'OPEN' }); // 2 positions, 1 hired

    // Reports pause a job after 5; closing tells waiting applicants
    for (let i = 0; i < 5; i++) await request(app).post(`/api/gigs/${g.body.id}/report`).set(auth(other.token)).send({ reason: 'asks for money' });
    expect((await prisma.gig.findUnique({ where: { id: g.body.id } }))!.status).toBe('PAUSED');
    expect((await request(app).patch(`/api/gigs/${g.body.id}`).set(auth(ph.token)).send({ status: 'OPEN' })).status).toBe(403);
  });
});

describe('identity form, role changes, blood banks and medicines', () => {
  it('reviews an in-app identity submission, lets only super admins change roles, and finds blood and medicines', async () => {
    const tag = uniq();
    const { signToken } = await import('../src/utils/jwt');
    const boss = await prisma.user.create({ data: { email: `sa-${tag}@test.io`, name: 'Boss', passwordHash: 'x', role: 'ADMIN', isSuperAdmin: true } });
    const plainAdmin = await prisma.user.create({ data: { email: `ad-${tag}@test.io`, name: 'Admin', passwordHash: 'x', role: 'ADMIN', isSuperAdmin: false } });
    const t = signToken({ userId: boss.id, role: 'ADMIN' as any, isSuperAdmin: true, tv: 0 } as any, process.env.JWT_SECRET!, '1h');
    const t2 = signToken({ userId: plainAdmin.id, role: 'ADMIN' as any, isSuperAdmin: false, tv: 0 } as any, process.env.JWT_SECRET!, '1h');
    const pat = await register('PATIENT');

    // KYC form: all details and documents required; NIN has 11 digits; then an admin approves
    expect((await request(app).post('/api/kyc/manual').set(auth(pat.token)).send({ fullName: 'Ada Obi' })).status).toBe(400);
    const PNG1 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
    const ref = async () => (await request(app).post('/api/uploads').set(auth(pat.token)).send({ dataUri: PNG1, folder: 'kyc' })).body.ref;
    // a raw link, or someone else's reference, is refused
    const other = await register('PATIENT');
    const foreign = (await request(app).post('/api/uploads').set(auth(other.token)).send({ dataUri: PNG1, folder: 'kyc' })).body.ref;
    const base = { fullName: 'Ada Obi', dateOfBirth: '1990-04-02', address: '12 Marina', state: 'Lagos', idType: 'NIN', idNumber: '12345678901' };
    expect((await request(app).post('/api/kyc/manual').set(auth(pat.token)).send({ ...base, idFront: 'https://f.test/a.jpg', selfie: await ref(), proofOfAddress: await ref() })).status).toBe(400);
    expect((await request(app).post('/api/kyc/manual').set(auth(pat.token)).send({ ...base, idFront: foreign, selfie: await ref(), proofOfAddress: await ref() })).status).toBe(400);
    const form = { ...base, idNumber: '1234', idFront: await ref(), selfie: await ref(), proofOfAddress: await ref() };
    expect((await request(app).post('/api/kyc/manual').set(auth(pat.token)).send(form)).status).toBe(400);
    const future = await request(app).post('/api/kyc/manual').set(auth(pat.token)).send({ ...form, idNumber: '12345678901', dateOfBirth: '2999-11-30' });
    expect(future.status).toBe(400); expect(future.body.error || future.body.message).toMatch(/future/);
    const expired = await request(app).post('/api/kyc/manual').set(auth(pat.token)).send({ ...form, idType: 'PASSPORT', idNumber: 'A12345678', idExpiry: '1990-03-30' });
    expect(expired.status).toBe(400); expect(expired.body.error || expired.body.message).toMatch(/expired/);
    const sub = await request(app).post('/api/kyc/manual').set(auth(pat.token)).send({ ...form, idNumber: '12345678901' });
    expect(sub.body.status).toBe('IN_REVIEW');
    expect((await prisma.user.findUnique({ where: { id: pat.user.id } }))!.kycStatus).toBe('IN_REVIEW');
    const d = await request(app).get('/api/admin-ops/kyc/' + sub.body.id).set(auth(t2));
    expect(d.body.form).toMatchObject({ fullName: 'Ada Obi', idNumber: '12345678901', files: { idFront: expect.stringMatching(/\/api\/files\/kyc\/.+\?e=/) } }); // the admin gets a working signed link
    expect((await request(app).post(`/api/admin-ops/kyc/${sub.body.id}/decide`).set(auth(t2)).send({ decision: 'APPROVED' })).status).toBe(200);
    expect((await prisma.user.findUnique({ where: { id: pat.user.id } }))!.kycStatus).toBe('APPROVED');
    // Details given for the identity check fill the profile (no typing them twice)
    const prof = await prisma.patientProfile.findUnique({ where: { userId: pat.user.id } });
    expect(prof).toMatchObject({ address: '12 Marina', state: 'Lagos', nationalIdType: 'NIN', nationalIdLast4: '8901' });
    expect(prof!.dateOfBirth!.toISOString().slice(0, 10)).toBe('1990-04-02');
    expect((await request(app).post(`/api/admin-ops/kyc/${sub.body.id}/decide`).set(auth(t2)).send({ decision: 'DECLINED' })).status).toBe(409);

    // Role change: super admin only; creates the profile; new provider goes to verification
    expect((await request(app).patch(`/api/admin/users/${pat.user.id}/role`).set(auth(t2)).send({ role: 'NURSE' })).status).toBe(403);
    const ch = await request(app).patch(`/api/admin/users/${pat.user.id}/role`).set(auth(t)).send({ role: 'NURSE' });
    expect(ch.body).toMatchObject({ role: 'NURSE', verificationStatus: 'PENDING' });
    expect(await prisma.nurseProfile.findUnique({ where: { userId: pat.user.id } })).not.toBeNull();
    expect((await request(app).get('/api/auth/me').set(auth(pat.token))).status).toBe(401); // signed out to apply it
    expect((await request(app).patch(`/api/admin/users/${boss.id}/role`).set(auth(t)).send({ role: 'PATIENT' })).status).toBe(400);

    // Blood: blood banks and hospitals that run one (e.g. Kano); medicines in stock at pharmacies
    const viewer = await register('PATIENT');
    await prisma.facilityListing.createMany({ data: [
      { source: 'GRID3', sourceId: 'K1-' + tag, name: `Kano Teaching Hospital ${tag}`, category: 'TEACHING_HOSPITAL', state: 'Kano', lat: 12.0, lng: 8.52 },
      { source: 'NBSA', sourceId: 'K2-' + tag, name: `Kano Blood Centre ${tag}`, category: 'BLOOD_BANK', state: 'Kano', lat: 12.01, lng: 8.53 },
      { source: 'GRID3', sourceId: 'K3-' + tag, name: `Kano Clinic ${tag}`, category: 'CLINIC', state: 'Kano', lat: 12.0, lng: 8.5 },
    ] });
    const blood = await request(app).get(`/api/facilities/search?category=BLOOD&state=Kano&q=${tag}`);
    const names = blood.body.map((x: any) => x.name);
    expect(names).toContain(`Kano Teaching Hospital ${tag}`);
    expect(names).toContain(`Kano Blood Centre ${tag}`);
    expect(names).not.toContain(`Kano Clinic ${tag}`);
    expect(blood.body.find((x: any) => x.name.startsWith('Kano Teaching')).bloodService).toBe('HOSPITAL');
    const ph = await register('PHARMACY', { pharmacyName: 'Med ' + tag, licenseNumber: 'M-' + tag, address: 'x' });
    const pp = await prisma.pharmacyProfile.findUnique({ where: { userId: ph.user.id } });
    await prisma.inventory.createMany({ data: [
      { pharmacyId: pp!.id, name: `Amoxitag${tag} 500mg`, stock: 10, price: 1500, requiresPrescription: true },
      { pharmacyId: pp!.id, name: `Amoxitag${tag} syrup`, stock: 0, price: 900 },
    ] });
    const meds = await request(app).get(`/api/medicines/search?q=amoxitag${tag}`).set(auth(viewer.token));
    expect(meds.body).toHaveLength(1); // out-of-stock hidden
    expect(meds.body[0]).toMatchObject({ price: 1500, requiresPrescription: true, pharmacy: { name: 'Med ' + tag } });
  });
});

describe('provider flyers and public pages', () => {
  it('shows a public page without sign-in, counts flyer scans once per device, and reports them to the provider', async () => {
    const tag = uniq();
    const ph = await register('PHARMACY', { pharmacyName: 'Flyer Pharmacy ' + tag, licenseNumber: 'PCN-F' + tag, address: '1 Ring Road' });
    const pub = await request(app).get(`/api/public/providers/${ph.user.id}`);
    expect(pub.status).toBe(200);
    expect(pub.body).toMatchObject({ id: ph.user.id, role: 'PHARMACY', name: 'Flyer Pharmacy ' + tag, action: 'Order medicines' });
    expect(pub.body.referralCode).toBeUndefined();
    expect(pub.body.email).toBeUndefined();
    expect(pub.body.phone).toBeUndefined();
    // Patients have no public page
    const pat = await register('PATIENT');
    expect((await request(app).get(`/api/public/providers/${pat.user.id}`)).status).toBe(404);
    const visit = (deviceId: string, source = 'flyer') => request(app).post(`/api/public/providers/${ph.user.id}/visit`).send({ deviceId, source });
    await visit('dev-a-' + tag); await visit('dev-a-' + tag); await visit('dev-b-' + tag); await visit('dev-c-' + tag, 'link');
    const me = await request(app).get('/api/flyer/me').set(auth(ph.token));
    expect(me.status).toBe(200);
    expect(me.body.stats).toMatchObject({ scans: 2, last30: 2, people: 3, joined: 0 });
    expect(me.body.referralCode).toBeTruthy();
    expect((await request(app).get('/api/flyer/me').set(auth(pat.token))).status).toBe(403);
  });
});

describe('no licence needed: rewards-only coins, direct payments, NGO donations, HMO enrolment, no SMS', () => {
  it('never sells coins, needs no balance for an emergency, and takes card payments only when the money goes straight to the provider', async () => {
    const pat = await register('PATIENT');
    const buy = await request(app).post('/api/credits/purchase/initiate').set(auth(pat.token)).send({ amount: 5000, gateway: 'paystack' });
    expect(buy.status).toBe(403);
    const cfg = await request(app).get('/api/config');
    expect(cfg.body.coinSales).toBe(false);
    expect(cfg.body.company).toMatchObject({ dpoEmail: expect.any(String) });
    const em = await request(app).post('/api/patient/emergency').set(auth(pat.token)).send({ lat: 6.5 + Math.random() / 100, lng: 3.3, notes: 'chest pain' });
    expect(em.status).toBe(201);
    await request(app).post(`/api/patient/emergency/${em.body.id}/cancel`).set(auth(pat.token)).send({});
    // A doctor with no bank subaccount: card is refused (N-Health would otherwise hold their money), cash still works.
    const doc = await register('DOCTOR', { specialty: 'GP', licenseNumber: 'MDCN-D' + uniq(), consultationFee: 8000 });
    await prisma.user.update({ where: { id: doc.user.id }, data: { verificationStatus: 'VERIFIED' } });
    await request(app).put('/api/availability/me').set(auth(doc.token)).send({ timezone: 'Africa/Lagos', rules: [0, 1, 2, 3, 4, 5, 6].map((d) => ({ dayOfWeek: d, startTime: '08:00', endTime: '18:00', slotMinutes: 30 })) });
    const dprof = await prisma.doctorProfile.findUnique({ where: { userId: doc.user.id } });
    const day = new Date(Date.now() + 6 * 864e5).toISOString().slice(0, 10);
    const slots = await request(app).get(`/api/availability/${doc.user.id}/slots?date=${day}`).set(auth(pat.token));
    const appt = (await request(app).post('/api/patient/appointments').set(auth(pat.token)).send({ doctorId: dprof!.id, scheduledAt: slots.body.slots[0].start })).body;
    const card = await request(app).post('/api/payments/card').set(auth(pat.token)).send({ payableType: 'APPOINTMENT', payableId: appt.id });
    expect(card.status).toBe(409);
    expect(card.body.error).toMatch(/cash/i);
    const cash = await request(app).post('/api/payments').set(auth(pat.token)).send({ payableType: 'APPOINTMENT', payableId: appt.id, method: 'CASH' });
    expect(cash.status).toBe(201);
  });

  it('pays donations straight to the hospital or the partner NGO, never through N-Health', async () => {
    const admin = await prisma.user.create({ data: { email: `adm-${uniq()}@test.io`, name: 'Admin', passwordHash: 'x', role: 'ADMIN', isSuperAdmin: true } });
    const adminTok = (await import('../src/utils/jwt')).signToken({ userId: admin.id, role: 'ADMIN' as any, isSuperAdmin: true, tv: 0 } as any, process.env.JWT_SECRET!, '1h');
    const hosp = await register('INSTITUTION', { name: 'Hope Hospital ' + uniq(), type: 'HOSPITAL', licenseNumber: 'H-' + uniq() });
    await prisma.user.update({ where: { id: hosp.user.id }, data: { verificationStatus: 'VERIFIED' } });
    const ip = await prisma.institutionProfile.findUnique({ where: { userId: hosp.user.id } });
    await prisma.bankAccount.create({ data: { userId: hosp.user.id, bankCode: '058', bankName: 'GTBank', accountNumber: '0123456789', accountName: 'Hope Hospital', isPrimary: true, isVerified: true, paystackSubaccount: 'ACCT_hope' } });
    const org = await register('PATIENT');
    const donor = await register('PATIENT');
    // A patient's fundraiser must name the treating hospital (no NGO partner yet).
    expect((await request(app).post('/api/donations/campaigns').set(auth(org.token)).send({ type: 'PATIENT_CASE', title: 'Surgery for Ada', description: 'Heart surgery', goalAmount: 500000 })).status).toBe(400);
    const c = (await request(app).post('/api/donations/campaigns').set(auth(org.token)).send({ type: 'PATIENT_CASE', title: 'Surgery for Ada', description: 'Heart surgery', goalAmount: 500000, hospitalId: ip!.id })).body;
    expect(c.status).toBe('PENDING_REVIEW');
    await prisma.donationCampaign.update({ where: { id: c.id }, data: { status: 'ACTIVE' } });
    const d1 = await request(app).post(`/api/donations/campaigns/${c.id}/donate`).set(auth(donor.token)).send({ amount: 5000 });
    expect(d1.status).toBe(201);
    expect(d1.body).toMatchObject({ receiver: { kind: 'HOSPITAL' }, card: true, bank: { accountNumber: '0123456789' } });
    const plan = await planFor('DONATION', d1.body.donationId, donor.user.id);
    expect(plan).toMatchObject({ total: 5000, commission: 0, platformAmount: 0 });
    expect(plan.payees).toEqual([expect.objectContaining({ userId: hosp.user.id, amount: 5000 })]);
    // Coins can't be given away as donations.
    expect((await request(app).post('/api/payments').set(auth(donor.token)).send({ payableType: 'DONATION', payableId: d1.body.donationId, method: 'WALLET' })).status).toBe(400);
    // Bank transfer: the hospital confirms it reached its account.
    expect((await request(app).post(`/api/donations/${d1.body.donationId}/received`).set(auth(hosp.token))).status).toBe(200);
    expect(Number((await prisma.donationCampaign.findUnique({ where: { id: c.id } }))!.raisedAmount)).toBe(5000);

    // With the partner NGO switched on, donations go into the NGO's account and N-Health staff confirm transfers.
    const { saveDonationPartner } = await import('../src/services/settings');
    await saveDonationPartner({ enabled: true, name: 'Care Foundation', regNumber: 'IT-12345', bankName: 'Access Bank', bankCode: '044', accountNumber: '0099887766', accountName: 'Care Foundation', paystackSubaccount: 'ACCT_ngo' }, admin.id);
    try {
      const d2 = await request(app).post(`/api/donations/campaigns/${c.id}/donate`).set(auth(donor.token)).send({ amount: 2000 });
      expect(d2.body).toMatchObject({ receiver: { kind: 'NGO', name: 'Care Foundation', regNumber: 'IT-12345' }, card: true, bank: { accountNumber: '0099887766' } });
      const plan2 = await planFor('DONATION', d2.body.donationId, donor.user.id);
      expect(plan2.payees[0]).toMatchObject({ userId: '', amount: 2000, bank: expect.objectContaining({ paystackSubaccount: 'ACCT_ngo' }) });
      expect((await request(app).post(`/api/donations/${d2.body.donationId}/received`).set(auth(hosp.token))).status).toBe(403);
      expect((await request(app).post(`/api/donations/${d2.body.donationId}/received`).set(auth(adminTok))).status).toBe(200);
      // Fundraisers no longer need a hospital: the NGO receives the money.
      expect((await request(app).post('/api/donations/campaigns').set(auth(org.token)).send({ type: 'FUND', title: 'Dialysis fund', description: 'For patients', goalAmount: 100000 })).status).toBe(201);
    } finally {
      await saveDonationPartner({ enabled: false }, admin.id);
    }
  });

  it('passes insurance enrolment to the HMO, and sends phone codes only to the phone (never by email)', async () => {
    const pat = await register('PATIENT');
    const plan = await prisma.insurancePlan.create({ data: { name: 'Family Basic ' + uniq(), provider: 'Test HMO', type: 'HMO', monthlyPremium: 3500, coverage: ['Outpatient'] } });
    const r = await request(app).post(`/api/insurance/plans/${plan.id}/enrol`).set(auth(pat.token)).send({ memberCount: 3 });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ status: 'REQUESTED', provider: 'Test HMO', memberCount: 3 });
    expect((await request(app).post(`/api/insurance/policies/${r.body.id}/pay`).set(auth(pat.token))).status).toBe(400);
    await prisma.user.update({ where: { id: pat.user.id }, data: { phone: '+23480' + String(Math.floor(Math.random() * 1e8)).padStart(8, '0') } });
    const v = await request(app).post('/api/auth/verify-phone/send').set(auth(pat.token));
    expect(v.status).toBe(200);
    expect(v.body.channel).toBe('dev'); // SMS and WhatsApp aren't configured in tests: the code is only logged
  });
});

describe('health quests and coin donations (Muslim Pro-style rewards)', () => {
  it('earns coins for real health actions once per period, within a daily cap, and donates coins to the NGO', async () => {
    const pat = await register('PATIENT');
    const claim = (k: string) => request(app).post(`/api/quests/${k}/claim`).set(auth(pat.token));
    const board = await request(app).get('/api/quests').set(auth(pat.token));
    expect(board.body.quests.find((q: any) => q.key === 'checkin')).toMatchObject({ claimable: true, coins: 1 });
    expect((await claim('checkin')).body).toMatchObject({ coins: 1, streak: 1 });
    expect((await claim('checkin')).status).toBe(409); // once a day
    expect((await claim('profile')).status).toBe(400); // not done yet
    await request(app).patch('/api/auth/profile').set(auth(pat.token)).send({ bloodType: 'O+', genotype: 'AA', emergencyPhone: '08030000000' });
    expect((await claim('profile')).body.coins).toBe(5);
    expect((await claim('nonsense')).status).toBe(404);
    const after = await request(app).get('/api/quests').set(auth(pat.token));
    expect(after.body).toMatchObject({ earnedToday: 6, streak: 1 });
    expect(after.body.quests.find((q: any) => q.key === 'profile')).toMatchObject({ done: true, claimable: false });
    // Daily cap
    const admin = await prisma.user.create({ data: { email: `adq-${uniq()}@test.io`, name: 'Admin', passwordHash: 'x', role: 'ADMIN', isSuperAdmin: true } });
    const { saveQuestSettings } = await import('../src/services/quests');
    await saveQuestSettings({ dailyCap: 7 }, admin.id);
    try {
      await prisma.medicationReminder.create({ data: { userId: pat.user.id, medication: 'Vitamin C', times: ['08:00'] } });
      expect((await claim('reminder')).body.coins).toBe(1); // only 1 left under the cap of 7
      await prisma.vaccination.create({ data: { userId: pat.user.id, vaccine: 'Hepatitis B', givenAt: new Date() } });
      expect((await claim('vaccine')).status).toBe(429);
    } finally { await saveQuestSettings({ dailyCap: 20 }, admin.id); }
    // Donating coins needs the partner NGO; N-Health owes the NGO their value
    expect((await request(app).post('/api/coins/donate').set(auth(pat.token)).send({ coins: 3 })).status).toBe(400);
    const { saveDonationPartner } = await import('../src/services/settings');
    await saveDonationPartner({ enabled: true, name: 'Care Foundation', bankCode: '044', accountNumber: '0099887766' }, admin.id);
    try {
      expect((await request(app).post('/api/coins/donate').set(auth(pat.token)).send({ coins: 3 })).status).toBe(201);
      expect((await request(app).post('/api/coins/donate').set(auth(pat.token)).send({ coins: 500 })).status).toBe(400);
      const bal = await request(app).get('/api/credits/balance').set(auth(pat.token));
      expect(Number(bal.body.balance)).toBe((7 - 3) * 10);
    } finally { await saveDonationPartner({ enabled: false }, admin.id); }
  });
});

describe('reward coins on part of a bill', () => {
  async function booking(fee = 10000) {
    const doc = await register('DOCTOR', { specialty: 'GP', licenseNumber: 'MDCN-P' + uniq(), consultationFee: fee });
    const pat = await register('PATIENT');
    await request(app).put('/api/availability/me').set(auth(doc.token)).send({ timezone: 'Africa/Lagos', rules: [0, 1, 2, 3, 4, 5, 6].map((d) => ({ dayOfWeek: d, startTime: '08:00', endTime: '18:00', slotMinutes: 30 })) });
    const dprof = await prisma.doctorProfile.findUnique({ where: { userId: doc.user.id } });
    const day = new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10);
    const slots = await request(app).get(`/api/availability/${doc.user.id}/slots?date=${day}`).set(auth(pat.token));
    const appt = (await request(app).post('/api/patient/appointments').set(auth(pat.token)).send({ doctorId: dprof!.id, scheduledAt: slots.body.slots[0].start })).body;
    const { grantRewardCoins } = await import('../src/services/coins');
    await grantRewardCoins(pat.user.id, 300, 'TEST-PART-' + uniq(), 'test coins');
    const coins = async () => Number((await request(app).get('/api/credits/balance').set(auth(pat.token))).body.balance) / 10;
    return { doc, pat, appt, coins };
  }
  const getFinance = async () => (await import('../src/services/settings')).getFinance();

  it('cash: coins cover part, the provider collects the rest and N-Health pays the coin part', async () => {
    const { doc, pat, appt, coins } = await booking();
    const total = Number(appt.fee) + Number(appt.serviceFee);
    const body = { payableType: 'APPOINTMENT', payableId: appt.id };
    expect((await request(app).post('/api/coins/bill').set(auth(pat.token)).send({ ...body, coins: total / 10 })).status).toBe(400); // whole bill: use "pay with coins"
    expect((await request(app).post('/api/coins/bill').set(auth(pat.token)).send({ ...body, coins: 900 })).status).toBe(400); // more than they have
    const ap = await request(app).post('/api/coins/bill').set(auth(pat.token)).send({ ...body, coins: 300 });
    expect(ap.body).toMatchObject({ coins: 300, amount: 3000, remaining: total - 3000 });
    expect(await coins()).toBe(0);
    expect((await request(app).post('/api/coins/bill').set(auth(pat.token)).send({ ...body, coins: 1 })).status).toBe(409);
    const st = await request(app).get(`/api/coins/bill?payableType=APPOINTMENT&payableId=${appt.id}`).set(auth(pat.token));
    expect(st.body).toMatchObject({ total, applied: 3000, appliedCoins: 300, remaining: total - 3000 });
    // Taking the coins back, then applying again
    expect((await request(app).delete('/api/coins/bill').set(auth(pat.token)).send(body)).status).toBe(200);
    expect(await coins()).toBe(300);
    await request(app).post('/api/coins/bill').set(auth(pat.token)).send({ ...body, coins: 300 });
    const cash = await request(app).post('/api/payments').set(auth(pat.token)).send({ ...body, method: 'CASH' });
    expect(cash.status).toBe(201);
    expect(Number(cash.body.amount)).toBe(total - 3000);
    expect((await request(app).delete('/api/coins/bill').set(auth(pat.token)).send(body)).status).toBe(409); // already being paid
    await request(app).post(`/api/payments/${cash.body.id}/confirm`).set(auth(doc.token));
    await request(app).post(`/api/doctor/appointments/${appt.id}/respond`).set(auth(doc.token)).send({ action: 'CONFIRM' });
    await request(app).post(`/api/doctor/appointments/${appt.id}/respond`).set(auth(doc.token)).send({ action: 'COMPLETE' });
    const rate = (await getFinance()).commission.APPOINTMENT;
    const commission = (Number(appt.fee) * rate) / 100;
    // Provider holds the cash; their balance gets +coin part - commission - booking fee. Total = fee - commission.
    const b = (await balanceOf(doc.user.id)).balance;
    expect(b).toBeCloseTo(3000 - commission - (total - Number(appt.fee)), 2);
    expect(total - 3000 + b).toBeCloseTo(Number(appt.fee) - commission, 2);
  });

  it('card: the gateway charges only the rest, the provider share shrinks by the coin part and N-Health credits it; a cancellation returns the coins', async () => {
    const { doc, pat, appt, coins } = await booking();
    await prisma.bankAccount.create({ data: { userId: doc.user.id, bankCode: '058', bankName: 'GTBank', accountNumber: '01' + String(Date.now()).slice(-8), accountName: 'Dr P', isPrimary: true, isVerified: true, paystackSubaccount: 'ACCT_p' + uniq() } });
    const full = await planFor('APPOINTMENT', appt.id, pat.user.id);
    await request(app).post('/api/coins/bill').set(auth(pat.token)).send({ payableType: 'APPOINTMENT', payableId: appt.id, coins: 200 });
    const plan = await planFor('APPOINTMENT', appt.id, pat.user.id);
    expect(plan.total).toBe(full.total - 2000);
    expect(plan.payees[0].amount).toBe(full.payees[0].amount - 2000);
    expect(plan.platformAmount).toBe(full.platformAmount); // N-Health still collects its commission and booking fee
    const ref = 'PY-CP-' + uniq();
    await prisma.paymentGatewayLog.create({ data: { userId: pat.user.id, gateway: 'paystack', internalRef: ref, gatewayRef: 'pending', amount: plan.total, status: 'pending', purpose: 'direct_payment', requestPayload: { payableType: 'APPOINTMENT', payableId: appt.id, plan, settled: { [doc.user.id]: true } } as any } });
    const wb = JSON.stringify({ event: 'charge.success', data: { status: 'success', reference: ref, amount: plan.total * 100, currency: 'NGN', id: 778 } });
    const sig = crypto.createHmac('sha512', 'sk_test_dummy').update(wb).digest('hex');
    expect((await request(app).post('/api/webhooks/paystack').set('Content-Type', 'application/json').set('x-paystack-signature', sig).send(wb)).status).toBe(200);
    expect((await balanceOf(doc.user.id)).balance).toBe(2000); // the coin part, paid by N-Health
    expect(await coins()).toBe(100);
    // Doctor declines: card part refunded by the gateway, coins back to the patient, coin credit reversed.
    await request(app).post(`/api/doctor/appointments/${appt.id}/respond`).set(auth(doc.token)).send({ action: 'CANCEL', notes: 'Away' });
    expect(await coins()).toBe(300);
    expect((await balanceOf(doc.user.id)).balance).toBe(-(full.payees[0].amount - 2000)); // only the settled card share is recovered
  });

  it('coins for the rest of a bill: paying the remainder with coins earns the provider the full fee', async () => {
    const { doc, pat, appt } = await booking(2000);
    const total = Number(appt.fee) + Number(appt.serviceFee);
    await request(app).post('/api/coins/bill').set(auth(pat.token)).send({ payableType: 'APPOINTMENT', payableId: appt.id, coins: 100 });
    const pay = await request(app).post('/api/payments').set(auth(pat.token)).send({ payableType: 'APPOINTMENT', payableId: appt.id, method: 'WALLET' });
    expect(pay.status).toBe(201);
    expect(Number(pay.body.amount)).toBe(total - 1000);
    await request(app).post(`/api/doctor/appointments/${appt.id}/respond`).set(auth(doc.token)).send({ action: 'CONFIRM' });
    await request(app).post(`/api/doctor/appointments/${appt.id}/respond`).set(auth(doc.token)).send({ action: 'COMPLETE' });
    const rate = (await getFinance()).commission.APPOINTMENT;
    expect((await balanceOf(doc.user.id)).balance).toBeCloseTo(Number(appt.fee) * (1 - rate / 100), 2);
  });
});

describe('pharmacy delivery fee and coins (no regulatory issue)', () => {
  it('adds the delivery fee, lets coins pay delivery and over-the-counter items but not prescription-only medicines, and needs the patient\'s code at the counter', async () => {
    const ph = await register('PHARMACY', { pharmacyName: 'Del Pharm ' + uniq(), licenseNumber: 'PCN-D' + uniq() });
    await request(app).patch('/api/provider-profile').set(auth(ph.token)).send({ homeDelivery: true, deliveryFee: 1500 });
    const pat = await register('PATIENT');
    const { grantRewardCoins } = await import('../src/services/coins');
    await grantRewardCoins(pat.user.id, 1000, 'TEST-DEL-' + uniq(), 'test coins');
    const otc = await request(app).post('/api/pharmacy/inventory').set(auth(ph.token)).send({ name: 'Paracetamol', stock: 20, price: 500 });
    const pom = await request(app).post('/api/pharmacy/inventory').set(auth(ph.token)).send({ name: 'Amoxicillin', stock: 20, price: 3000, requiresPrescription: true });
    const pid = (await prisma.pharmacyProfile.findUnique({ where: { userId: ph.user.id } }))!.id;
    // Delivery order: fee added to the total; pickup: no fee
    const del = await request(app).post('/api/patient/orders').set(auth(pat.token)).send({ pharmacyId: pid, deliveryMethod: 'DELIVERY', deliveryAddress: '5 Allen Ave', items: [{ inventoryId: otc.body.id, name: 'x', qty: 2, price: 1 }] });
    expect(Number(del.body.total)).toBe(2500);
    expect(Number(del.body.deliveryFee)).toBe(1500);
    const pick = await request(app).post('/api/patient/orders').set(auth(pat.token)).send({ pharmacyId: pid, items: [{ inventoryId: otc.body.id, name: 'x', qty: 1, price: 1 }] });
    expect(Number(pick.body.total)).toBe(500);
    // Over-the-counter order with delivery: coins may pay all of it
    expect((await request(app).post('/api/payments').set(auth(pat.token)).send({ payableType: 'PHARMACY_ORDER', payableId: del.body.id, method: 'WALLET' })).status).toBe(201);
    // Order with a prescription-only medicine (prescription checked) + delivery: coins only for delivery + OTC
    const pp = await prisma.patientProfile.findUnique({ where: { userId: pat.user.id } });
    const mixed = await prisma.pharmacyOrder.create({ data: { patientId: pp!.id, pharmacyId: pid, items: [{ inventoryId: otc.body.id, name: 'Paracetamol', qty: 1, price: 500 }, { inventoryId: pom.body.id, name: 'Amoxicillin', qty: 1, price: 3000 }], total: 5000, deliveryFee: 1500, deliveryMethod: 'DELIVERY' } });
    const bill = await request(app).get(`/api/coins/bill?payableType=PHARMACY_ORDER&payableId=${mixed.id}`).set(auth(pat.token));
    expect(bill.body).toMatchObject({ total: 5000, maxCoins: 200, coinNote: expect.stringMatching(/prescription/) });
    expect((await request(app).post('/api/payments').set(auth(pat.token)).send({ payableType: 'PHARMACY_ORDER', payableId: mixed.id, method: 'WALLET' })).status).toBe(400);
    expect((await request(app).post('/api/coins/bill').set(auth(pat.token)).send({ payableType: 'PHARMACY_ORDER', payableId: mixed.id, coins: 201 })).status).toBe(400);
    const part = await request(app).post('/api/coins/bill').set(auth(pat.token)).send({ payableType: 'PHARMACY_ORDER', payableId: mixed.id, coins: 150 }); // the delivery fee
    expect(part.body).toMatchObject({ amount: 1500, remaining: 3500 });
    // Pharmacy counter: coins need the patient's one-time code, and never pay prescription-only medicines
    const sell = (inventoryId: string, extra: any) => request(app).post('/api/pharmacy-ops/pos/checkout').set(auth(ph.token)).send({ items: [{ inventoryId, qty: 1 }], paymentMethod: 'CREDITS', patientEmail: pat.email, ...extra });
    expect((await sell(otc.body.id, {})).status).toBe(400);
    expect((await sell(otc.body.id, { patientCode: '123456' })).status).toBe(400);
    const code = (await request(app).post('/api/coins/pos-code').set(auth(pat.token))).body.code;
    expect((await sell(pom.body.id, { patientCode: code, prescriptionChecked: true })).status).toBe(400);
    expect((await sell(otc.body.id, { patientCode: code })).status).toBe(201); // the code wasn't used up by the refused sale
  });
});

describe('help someone pay for care with your coins (no transfer between balances)', () => {
  it('finds and confirms the recipient, applies the offer to their own bill, never credits their balance, and returns unused coins', async () => {
    const { grantRewardCoins } = await import('../src/services/coins');
    const sender = await register('PATIENT');
    const friend = await register('PATIENT', { __unconfirmed: true });
    await grantRewardCoins(sender.user.id, 400, 'TEST-HELP-' + uniq(), 'test coins');
    const bal = async (t: string) => Number((await request(app).get('/api/credits/balance').set(auth(t))).body.balance) / 10;
    const friendPhone = '080' + String(Math.floor(Math.random() * 1e8)).padStart(8, '0');
    await prisma.user.update({ where: { id: friend.user.id }, data: { phone: friendPhone } });
    // Find by phone (any format), email or N-Health ID; the profile is masked for confirmation
    const byPhone = await request(app).get('/api/coins/help/find?q=' + encodeURIComponent('+234' + friendPhone.slice(1))).set(auth(sender.token));
    expect(byPhone.status).toBe(200);
    expect(byPhone.body).toMatchObject({ id: friend.user.id, name: 'PATIENT Tester' });
    expect(byPhone.body.phone).toContain('•••');
    expect(byPhone.body.email).not.toContain(friend.email.split('@')[0]);
    expect((await request(app).get('/api/coins/help/find?q=' + friend.email).set(auth(sender.token))).body.id).toBe(friend.user.id);
    expect((await request(app).get('/api/coins/help/find?q=' + sender.email).set(auth(sender.token))).status).toBe(400); // yourself
    // The recipient must have confirmed their email or phone
    expect((await request(app).post('/api/coins/help').set(auth(sender.token)).send({ toUserId: friend.user.id, coins: 100 })).status).toBe(400);
    await prisma.user.update({ where: { id: friend.user.id }, data: { emailVerifiedAt: new Date() } });
    expect((await request(app).post('/api/coins/help').set(auth(sender.token)).send({ toUserId: friend.user.id, coins: 999 })).status).toBe(400); // more than they have
    const offer = await request(app).post('/api/coins/help').set(auth(sender.token)).send({ toUserId: friend.user.id, coins: 300, note: 'Get well' });
    expect(offer.status).toBe(201);
    expect(await bal(sender.token)).toBe(100);
    expect(await bal(friend.token)).toBe(0); // nothing lands in the friend's balance
    // The friend applies it to their own pharmacy order (delivery + OTC = 2,500, so 250 coins used, 50 returned)
    const ph = await register('PHARMACY', { pharmacyName: 'Help Pharm ' + uniq(), licenseNumber: 'PCN-H' + uniq() });
    await request(app).patch('/api/provider-profile').set(auth(ph.token)).send({ homeDelivery: true, deliveryFee: 1500 });
    const otc = await request(app).post('/api/pharmacy/inventory').set(auth(ph.token)).send({ name: 'ORS', stock: 10, price: 500 });
    const pid = (await prisma.pharmacyProfile.findUnique({ where: { userId: ph.user.id } }))!.id;
    const order = await request(app).post('/api/patient/orders').set(auth(friend.token)).send({ pharmacyId: pid, deliveryMethod: 'DELIVERY', deliveryAddress: 'Kano', items: [{ inventoryId: otc.body.id, name: 'x', qty: 2, price: 1 }] });
    const bills = await request(app).get(`/api/coins/help/${offer.body.id}/bills`).set(auth(friend.token));
    expect(bills.body.some((b: any) => b.payableId === order.body.id)).toBe(true);
    expect((await request(app).get(`/api/coins/help/${offer.body.id}/bills`).set(auth(sender.token))).status).toBe(404); // only the recipient
    const used = await request(app).post(`/api/coins/help/${offer.body.id}/use`).set(auth(friend.token)).send({ payableType: 'PHARMACY_ORDER', payableId: order.body.id });
    expect(used.body).toMatchObject({ usedCoins: 250, paidInFull: true, remaining: 0 });
    expect(await bal(sender.token)).toBe(150); // 50 unused coins came back
    expect(await bal(friend.token)).toBe(0);
    expect((await prisma.pharmacyOrder.findUnique({ where: { id: order.body.id } }))!.paymentStatus).toBe('PAID');
    expect((await request(app).post(`/api/coins/help/${offer.body.id}/use`).set(auth(friend.token)).send({ payableType: 'PHARMACY_ORDER', payableId: order.body.id })).status).toBe(409);
    // Pharmacy declines the order: coins go back to the SENDER, never to the friend
    await request(app).post(`/api/pharmacy/orders/${order.body.id}/status`).set(auth(ph.token)).send({ status: 'CANCELLED', reason: 'Out of stock' });
    expect(await bal(sender.token)).toBe(400);
    expect(await bal(friend.token)).toBe(0);
    // Decline and cancel return coins to the sender too
    const o2 = await request(app).post('/api/coins/help').set(auth(sender.token)).send({ toUserId: friend.user.id, coins: 100 });
    expect((await request(app).post(`/api/coins/help/${o2.body.id}/decline`).set(auth(friend.token))).status).toBe(200);
    const o3 = await request(app).post('/api/coins/help').set(auth(sender.token)).send({ toUserId: friend.user.id, coins: 50 });
    expect((await request(app).post(`/api/coins/help/${o3.body.id}/cancel`).set(auth(sender.token))).status).toBe(200);
    expect(await bal(sender.token)).toBe(400);
    const list = await request(app).get('/api/coins/help').set(auth(friend.token));
    expect(list.body.map((x: any) => x.status).sort()).toEqual(['CANCELLED', 'DECLINED', 'USED']);
    // Daily limit
    await grantRewardCoins(sender.user.id, 1000, 'TEST-HELP2-' + uniq(), 'more');
    expect((await request(app).post('/api/coins/help').set(auth(sender.token)).send({ toUserId: friend.user.id, coins: 400 })).status).toBe(400);
  });
});

describe('consents, support chat, enquiry replies, invite tracking, in-person only, broker', () => {
  it('needs data-use consent for every new account and provider terms for providers, and records them', async () => {
    const base = { password: 'Clinic-Pass-2026', name: 'Consent Test', acceptTerms: true };
    const r1 = await request(app).post('/api/auth/register').send({ ...base, email: `c1-${uniq()}@test.io`, role: 'PATIENT' });
    expect(r1.status).toBe(400);
    expect(r1.body.error).toMatch(/health data/i);
    const r2 = await request(app).post('/api/auth/register').send({ ...base, email: `c2-${uniq()}@test.io`, role: 'DOCTOR', dataConsent: true, profile: { specialty: 'GP', licenseNumber: 'MDCN-C' + uniq() } });
    expect(r2.status).toBe(400);
    expect(r2.body.error).toMatch(/provider terms/i);
    const ok = await request(app).post('/api/auth/register').send({ ...base, email: `c3-${uniq()}@test.io`, role: 'DOCTOR', dataConsent: true, providerTerms: true, profile: { specialty: 'GP', licenseNumber: 'MDCN-C' + uniq() } });
    expect(ok.status).toBe(201);
    expect(ok.body.user).toMatchObject({ dataConsent: true, providerTerms: true });
    const u = await prisma.user.findUnique({ where: { id: ok.body.user.id } });
    expect(u?.providerTermsVersion).toBe('PT-2026-11');
    // Existing accounts accept later
    const old = await register('PATIENT');
    await prisma.user.update({ where: { id: old.user.id }, data: { dataConsentAt: null } });
    expect((await request(app).post('/api/auth/consents').set(auth(old.token)).send({ providerTerms: true })).status).toBe(400);
    expect((await request(app).post('/api/auth/consents').set(auth(old.token)).send({ dataConsent: true })).body).toMatchObject({ dataConsent: true });
  });

  it('runs a live chat from the help bubble for visitors and members, with staff replies', async () => {
    const admin = await prisma.user.create({ data: { email: `sa-${uniq()}@test.io`, name: 'Support', passwordHash: 'x', role: 'ADMIN', isSuperAdmin: true } });
    const adminTok = (await import('../src/utils/jwt')).signToken({ userId: admin.id, role: 'ADMIN' as any, isSuperAdmin: true, tv: 0 } as any, process.env.JWT_SECRET!, '1h');
    // Visitor
    expect((await request(app).post('/api/support/chat').send({ message: 'Hello' })).status).toBe(400); // needs name + email
    const v1 = await request(app).post('/api/support/chat').send({ message: 'Do you deliver in Kano?', name: 'Musa', email: `musa-${uniq()}@test.io` });
    expect(v1.status).toBe(201);
    expect(v1.body.token).toBeTruthy();
    const v2 = await request(app).post('/api/support/chat').send({ message: 'Also Kaduna?', token: v1.body.token });
    expect(v2.body.messages.map((m: any) => m.body)).toEqual(['Do you deliver in Kano?', 'Also Kaduna?']);
    expect((await request(app).post(`/api/admin-ops/tickets/${v1.body.id}/reply`).set(auth(adminTok)).send({ reply: 'Yes, both!' })).status).toBe(200);
    const seen = await request(app).get('/api/support/chat?token=' + v1.body.token);
    expect(seen.body.messages.at(-1)).toMatchObject({ fromStaff: true, body: 'Yes, both!' });
    expect((await request(app).get('/api/support/chat?token=wrong')).body.messages).toEqual([]);
    // Member
    const pat = await register('PATIENT');
    const m1 = await request(app).post('/api/support/chat').set(auth(pat.token)).send({ message: 'My order is late' });
    const m2 = await request(app).post('/api/support/chat').set(auth(pat.token)).send({ message: 'Order 123' });
    expect(m2.body.id).toBe(m1.body.id);
    const th = await request(app).get(`/api/admin-ops/tickets/${m1.body.id}/messages`).set(auth(adminTok));
    expect(th.body.messages).toHaveLength(2);
    expect(th.body.guestToken).toBeUndefined();
    // A ticket from the Help page: the owner opens it from the notification, reads the reply and answers
    const tk = await request(app).post('/api/support/tickets').set(auth(pat.token)).send({ subject: 'test', message: 'Testing', category: 'general' });
    const tid = tk.body.id;
    await request(app).post(`/api/admin-ops/tickets/${tid}/reply`).set(auth(adminTok)).send({ reply: 'What are you testing?' });
    const note = await prisma.notification.findFirst({ where: { userId: pat.user.id, type: 'support' }, orderBy: { createdAt: 'desc' } });
    expect((note!.data as any).ticketId).toBe(tid);
    const mine = await request(app).get('/api/support/tickets/' + tid).set(auth(pat.token));
    expect(mine.body.messages.map((m: any) => m.body)).toEqual(['Testing', 'What are you testing?']);
    const other = await register('PATIENT');
    expect((await request(app).get('/api/support/tickets/' + tid).set(auth(other.token))).status).toBe(404);
    expect((await request(app).post(`/api/support/tickets/${tid}/messages`).set(auth(other.token)).send({ message: 'hi' })).status).toBe(404);
    const back = await request(app).post(`/api/support/tickets/${tid}/messages`).set(auth(pat.token)).send({ message: 'The new app' });
    expect(back.status).toBe(201);
    expect(back.body.status).toBe('open');
    expect(back.body.messages.at(-1).body).toBe('The new app');
  });

  it('replies to enquiries and tracks each member\'s invite link like a campaign', async () => {
    const admin = await prisma.user.create({ data: { email: `sb-${uniq()}@test.io`, name: 'Mkt', passwordHash: 'x', role: 'ADMIN', isSuperAdmin: true } });
    const adminTok = (await import('../src/utils/jwt')).signToken({ userId: admin.id, role: 'ADMIN' as any, isSuperAdmin: true, tv: 0 } as any, process.env.JWT_SECRET!, '1h');
    const lead = await prisma.marketingLead.create({ data: { name: 'Abubakar Lead', email: `lead-${uniq()}@test.io`, phone: '+2348030000000', message: 'i am testing' } });
    const r = await request(app).post(`/api/admin-ops/marketing/leads/${lead.id}/reply`).set(auth(adminTok)).send({ body: 'Thanks! How can we help?', channel: 'email' });
    expect(r.status).toBe(201);
    expect((await prisma.marketingLead.findUnique({ where: { id: lead.id } }))!.status).toBe('CONTACTED');
    const t = await request(app).get(`/api/admin-ops/marketing/leads/${lead.id}/messages`).set(auth(adminTok));
    expect(t.body.messages.map((m: any) => m.body)).toEqual(['i am testing', 'Thanks! How can we help?']);
    // Invite link: opened on two phones (shared), one signs up through it
    const inviter = await register('PATIENT');
    const code = (await prisma.user.findUnique({ where: { id: inviter.user.id } }))!.referralCode!;
    const open = (deviceId: string, utm?: string) => request(app).post('/api/mkt/open').send({ slug: 'inv-' + code.toLowerCase(), deviceId, utm: utm ? { source: utm } : {} });
    const o1 = await open('dev-inv-a-' + uniq(), 'whatsapp');
    expect(o1.body.link).toBeTruthy();
    const devB = 'dev-inv-b-' + uniq();
    await open(devB, 'whatsapp'); await open(devB);
    const friend = await request(app).post('/api/auth/register').send({ email: `invf-${uniq()}@test.io`, password: 'Clinic-Pass-2026', name: 'Invited Friend', role: 'PATIENT', acceptTerms: true, dataConsent: true, referralCode: code, mkt: { deviceKey: 'd:' + devB } });
    expect(friend.status).toBe(201);
    const rep = await request(app).get('/api/admin-ops/marketing/invites?days=7').set(auth(adminTok));
    const row = rep.body.rows.find((x: any) => x.inviter?.id === inviter.user.id);
    expect(row).toMatchObject({ opens: 3, devices: 2, repeatOpens: 1, verdict: 'Shared · 2 devices', signups: 1, slug: 'inv-' + code });
    expect(row.channels.whatsapp).toBe(2);
    // Personal invite links don't crowd the campaign link list
    const links = await request(app).get('/api/admin-ops/marketing/links').set(auth(adminTok));
    expect(links.body.some((l: any) => l.slug === 'inv-' + code)).toBe(false);
  });

  it('books in-person visits only and sends insurance requests to the broker partner', async () => {
    const doc = await register('DOCTOR', { specialty: 'GP', licenseNumber: 'MDCN-V' + uniq(), consultationFee: 5000 });
    const pat = await register('PATIENT');
    await request(app).put('/api/availability/me').set(auth(doc.token)).send({ timezone: 'Africa/Lagos', rules: [0, 1, 2, 3, 4, 5, 6].map((d) => ({ dayOfWeek: d, startTime: '08:00', endTime: '18:00', slotMinutes: 30 })) });
    const dprof = await prisma.doctorProfile.findUnique({ where: { userId: doc.user.id } });
    const day = new Date(Date.now() + 8 * 864e5).toISOString().slice(0, 10);
    const slots = await request(app).get(`/api/availability/${doc.user.id}/slots?date=${day}`).set(auth(pat.token));
    expect((await request(app).post('/api/patient/appointments').set(auth(pat.token)).send({ doctorId: dprof!.id, scheduledAt: slots.body.slots[0].start, type: 'VIDEO' })).status).toBe(400);
    const ok = await request(app).post('/api/patient/appointments').set(auth(pat.token)).send({ doctorId: dprof!.id, scheduledAt: slots.body.slots[0].start });
    expect(ok.status).toBe(201);
    const admin = await prisma.user.create({ data: { email: `ib-${uniq()}@test.io`, name: 'Admin', passwordHash: 'x', role: 'ADMIN', isSuperAdmin: true } });
    const { saveInsuranceBroker } = await import('../src/services/settings');
    await expect(saveInsuranceBroker({ enabled: true, name: 'X', email: '' }, admin.id)).rejects.toThrow();
    await saveInsuranceBroker({ enabled: true, name: 'SafeCover Brokers', email: 'leads@safecover.test', licence: 'NAICOM/BR/001' }, admin.id);
    try {
      expect((await request(app).get('/api/config')).body.insuranceBroker).toMatchObject({ name: 'SafeCover Brokers' });
      const plan = await prisma.insurancePlan.create({ data: { name: 'Basic ' + uniq(), provider: 'Some HMO', type: 'HMO', monthlyPremium: 2000, coverage: ['Outpatient'] } });
      expect((await request(app).post(`/api/insurance/plans/${plan.id}/enrol`).set(auth(pat.token)).send({})).status).toBe(201);
      const n = await prisma.notification.findFirst({ where: { userId: pat.user.id, type: 'insurance' }, orderBy: { createdAt: 'desc' } });
      expect(n?.body).toMatch(/SafeCover Brokers/);
    } finally { await saveInsuranceBroker({ enabled: false }, admin.id); }
  });
});

describe('provider verification contact', () => {
  it('lets an admin tell a pending provider what is missing (in-app + email), logged and shown in the queue', async () => {
    const admin = await prisma.user.create({ data: { email: `vc-${uniq()}@test.io`, name: 'Verifier', passwordHash: 'x', role: 'ADMIN' } });
    const adminTok = (await import('../src/utils/jwt')).signToken({ userId: admin.id, role: 'ADMIN' as any, isSuperAdmin: false, tv: 0 } as any, process.env.JWT_SECRET!, '1h');
    const doc = await register('DOCTOR', { specialty: 'GP', licenseNumber: 'MDCN-VC' + uniq() });
    const pat = await register('PATIENT');
    expect((await request(app).post(`/api/admin-ops/verifications/${pat.user.id}/contact`).set(auth(adminTok)).send({ message: 'x' })).status).toBe(404);
    const r = await request(app).post(`/api/admin-ops/verifications/${doc.user.id}/contact`).set(auth(adminTok)).send({ message: 'Please upload your MDCN licence and proof of address.' });
    expect(r.status).toBe(200);
    expect(r.body.sent).toContain('in-app');
    const n = await prisma.notification.findFirst({ where: { userId: doc.user.id, type: 'kyc' }, orderBy: { createdAt: 'desc' } });
    expect(n?.body).toMatch(/MDCN licence/);
    const q = await request(app).get('/api/admin-ops/verifications?status=PENDING&q=' + encodeURIComponent(doc.email)).set(auth(adminTok));
    expect(q.body[0].lastContactedAt).toBeTruthy();
  });
});

describe('two-step verification (2FA)', () => {
  it('sets up an authenticator app, asks for a code at sign-in, accepts backup codes once, and can be turned off', async () => {
    const { totp } = await import('../src/services/twoFactor');
    const u = await register('PATIENT');
    const setup = await request(app).post('/api/auth/2fa/setup').set(auth(u.token)).send({ method: 'totp' });
    expect(setup.body.qr).toMatch(/^data:image\/png/);
    expect(setup.body.otpauth).toContain('issuer=N-Health');
    expect((await request(app).post('/api/auth/2fa/enable').set(auth(u.token)).send({ method: 'totp', code: '000000' })).status).toBe(400);
    const en = await request(app).post('/api/auth/2fa/enable').set(auth(u.token)).send({ method: 'totp', code: totp(setup.body.secret) });
    expect(en.status).toBe(200);
    expect(en.body.backupCodes).toHaveLength(10);
    const stored = await prisma.user.findUnique({ where: { id: u.user.id } });
    expect(stored?.twoFactorSecret).not.toContain(setup.body.secret); // encrypted at rest
    // The old session ends; signing in now needs the code
    expect((await request(app).get('/api/auth/me').set(auth(u.token))).status).toBe(401);
    const login = await request(app).post('/api/auth/login').send({ email: u.email, password: 'Clinic-Pass-2026' });
    expect(login.body).toMatchObject({ twoFactorRequired: true, method: 'totp' });
    expect(login.body.token).toBeUndefined();
    expect((await request(app).post('/api/auth/2fa/verify').send({ challenge: login.body.challenge, code: '123456' })).status).toBe(401);
    expect((await request(app).post('/api/auth/2fa/verify').send({ challenge: 'forged', code: totp(setup.body.secret) })).status).toBe(401);
    const ok = await request(app).post('/api/auth/2fa/verify').send({ challenge: login.body.challenge, code: totp(setup.body.secret) });
    expect(ok.status).toBe(200);
    expect(ok.body.user.twoFactor).toBe('totp');
    expect((await request(app).get('/api/auth/me').set(auth(ok.body.token))).status).toBe(200);
    // A challenge is not an access token
    expect((await request(app).get('/api/auth/me').set(auth(login.body.challenge))).status).toBe(401);
    // Backup code works once
    const l2 = await request(app).post('/api/auth/login').send({ email: u.email, password: 'Clinic-Pass-2026' });
    expect((await request(app).post('/api/auth/2fa/verify').send({ challenge: l2.body.challenge, code: en.body.backupCodes[0] })).status).toBe(200);
    const l3 = await request(app).post('/api/auth/login').send({ email: u.email, password: 'Clinic-Pass-2026' });
    expect((await request(app).post('/api/auth/2fa/verify').send({ challenge: l3.body.challenge, code: en.body.backupCodes[0] })).status).toBe(401);
    expect((await request(app).get('/api/auth/2fa').set(auth(ok.body.token))).body).toMatchObject({ enabled: true, method: 'totp', backupCodesLeft: 9 });
    // Turning it off needs a valid code
    expect((await request(app).post('/api/auth/2fa/disable').set(auth(ok.body.token)).send({ code: '111111' })).status).toBe(400);
    expect((await request(app).post('/api/auth/2fa/disable').set(auth(ok.body.token)).send({ code: totp(setup.body.secret) })).body).toMatchObject({ enabled: false });
    expect((await request(app).post('/api/auth/login').send({ email: u.email, password: 'Clinic-Pass-2026' })).body.token).toBeTruthy();
  });

  it('supports emailed codes, and super admins can require 2FA for admins', async () => {
    const u = await register('DOCTOR', { specialty: 'GP', licenseNumber: 'MDCN-2F' + uniq() });
    const s = await request(app).post('/api/auth/2fa/setup').set(auth(u.token)).send({ method: 'email' });
    expect(s.body).toMatchObject({ method: 'email', sentTo: expect.stringContaining('•••@') });
    // Enable with a code we put in place (the real one is emailed)
    const { issueOtp } = await import('../src/services/otp');
    const code = await issueOtp(u.email, '2fa_setup', u.user.id);
    const en = await request(app).post('/api/auth/2fa/enable').set(auth(u.token)).send({ method: 'email', code });
    expect(en.body.method).toBe('email');
    const login = await request(app).post('/api/auth/login').send({ email: u.email, password: 'Clinic-Pass-2026', role: 'PROVIDER' });
    expect(login.body).toMatchObject({ twoFactorRequired: true, method: 'email', sentTo: expect.any(String) });
    const c2 = await issueOtp(u.email, '2fa_login', u.user.id);
    const ok = await request(app).post('/api/auth/2fa/verify').send({ challenge: login.body.challenge, code: c2 });
    expect(ok.body.user.role).toBe('DOCTOR');
    // Admin policy
    const sa = await prisma.user.create({ data: { email: `sec-${uniq()}@test.io`, name: 'Sec', passwordHash: await (await import('bcryptjs')).hash('Clinic-Pass-2026', 4), role: 'ADMIN', isSuperAdmin: true } });
    const saLogin = await request(app).post('/api/auth/login').send({ email: sa.email, password: 'Clinic-Pass-2026' });
    expect((await request(app).put('/api/auth/security').set(auth(saLogin.body.token)).send({ requireAdmin2fa: true })).body).toMatchObject({ requireAdmin2fa: true });
    try {
      const again = await request(app).post('/api/auth/login').send({ email: sa.email, password: 'Clinic-Pass-2026' });
      expect(again.body.user.mustSetup2fa).toBe(true);
    } finally { await request(app).put('/api/auth/security').set(auth(saLogin.body.token)).send({ requireAdmin2fa: false }); }
  });
});

describe('security hardening', () => {
  const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
  const pathOf = (u: string) => { const x = new URL(u); return x.pathname + x.search; };

  it('serves identity and health files only through short-lived signed links', async () => {
    const p = await register('PATIENT');
    // identity uploads come back as a reference only: the person cannot open their ID or selfie again
    const idUp = await request(app).post('/api/uploads').set(auth(p.token)).send({ dataUri: PNG, folder: 'kyc' });
    expect(idUp.status).toBe(201);
    expect(idUp.body.url).toBeUndefined();
    expect(JSON.stringify(idUp.body)).not.toMatch(/uploads|api\/files/);
    const up = await request(app).post('/api/uploads').set(auth(p.token)).send({ dataUri: PNG, folder: 'health' });
    expect(up.status).toBe(201);
    expect(up.body.url).toMatch(/\/api\/files\/health\/.+\?e=\d+&s=/);
    const signed = pathOf(up.body.url);
    const raw = '/uploads/' + signed.split('/api/files/')[1].split('?')[0];
    expect((await request(app).get(raw)).status).toBe(404);                       // the old public address is closed
    expect((await request(app).get(signed)).status).toBe(200);                    // the signed link works
    expect((await request(app).get(signed.replace(/s=[^&]+/, 's=forged'))).status).toBe(403);
    expect((await request(app).get(signed.replace(/e=\d+/, 'e=' + Math.floor(Date.now() / 1000 - 10)))).status).toBe(403);
    expect((await request(app).get('/api/files/kyc/../../package.json?e=9999999999&s=x')).status).toBeGreaterThanOrEqual(403);
    // public folders (profile photos) keep working at their public address
    const av = await request(app).post('/api/uploads').set(auth(p.token)).send({ dataUri: PNG, folder: 'campaigns' });
    expect(av.body.url).toContain('/uploads/campaigns/');
    expect((await request(app).get(pathOf(av.body.url))).status).toBe(200);
  });

  it('refuses common passwords', async () => {
    const r = await request(app).post('/api/auth/register').send({ email: `w-${uniq()}@test.io`, password: 'password123', name: 'Weak', role: 'PATIENT', acceptTerms: true, dataConsent: true });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/too easy/);
  });

  it('keeps emergency and home-visit requests away from unverified providers', async () => {
    process.env.REQUIRE_PROVIDER_VERIFICATION = '1';                              // as in production
    try {
      const amb = await register('AMBULANCE', { vehicleNumber: 'TEST-' + uniq(), licenseNumber: 'L-' + uniq() });
      // they may see requests (patients' contact details removed) but can't accept them
      expect((await request(app).get('/api/ambulance/requests/available').set(auth(amb.token))).status).toBe(200);
      expect((await request(app).post('/api/ambulance/requests/x/accept').set(auth(amb.token))).status).toBe(403);
      const nurse = await register('NURSE', { licenseNumber: 'N-' + uniq() });
      expect((await request(app).get('/api/nurse/requests/available').set(auth(nurse.token))).status).toBe(200);
      expect((await request(app).post('/api/nurse/requests/x/accept').set(auth(nurse.token))).status).toBe(403);
      expect((await request(app).get('/api/ambulance/profile').set(auth(amb.token))).status).toBe(200); // own profile stays open
    } finally { delete process.env.REQUIRE_PROVIDER_VERIFICATION; }
  });

  it('accepts the real web origin and gives admins short sessions', async () => {
    const ok = await request(app).options('/api/auth/login').set('Origin', 'https://www.nhealth.com.ng');
    expect(ok.status).toBe(204);
    const admin = await prisma.user.create({ data: { email: `adm-${uniq()}@test.io`, name: 'Adm', passwordHash: await (await import('bcryptjs')).default.hash('Clinic-Pass-2026', 4), role: 'ADMIN' } });
    const l = await request(app).post('/api/auth/login').send({ email: admin.email, password: 'Clinic-Pass-2026' });
    const payload = JSON.parse(Buffer.from(l.body.token.split('.')[1], 'base64url').toString());
    expect(payload.exp - payload.iat).toBe(12 * 3600);
  });
});

describe('pharmacy service level agreement', () => {
  const body = (email: string, extra: any = {}) => ({ email, password: 'Clinic-Pass-2026', name: 'SLA Pharmacy', role: 'PHARMACY', profile: { pharmacyName: 'SLA Pharmacy', licenseNumber: 'PCN-SLA' }, acceptTerms: true, dataConsent: true, providerTerms: true, ...extra });
  it('refuses a pharmacy sign-up without the agreement, and records the date and version when accepted', async () => {
    const tag = crypto.randomBytes(4).toString('hex');
    const no = await request(app).post('/api/auth/register').send(body(`sla-no-${tag}@test.ng`));
    expect(no.status).toBe(400);
    expect(no.body.error).toMatch(/Service Level Agreement/);
    expect(await prisma.user.findUnique({ where: { email: `sla-no-${tag}@test.ng` } })).toBeNull();
    const yes = await request(app).post('/api/auth/register').send(body(`sla-yes-${tag}@test.ng`, { pharmacySla: true }));
    expect(yes.status).toBe(201);
    expect(yes.body.user.pharmacySla).toBe(true);
    const u = await prisma.user.findUnique({ where: { email: `sla-yes-${tag}@test.ng` } });
    expect(u?.pharmacySlaAt).toBeTruthy();
    expect(u?.pharmacySlaVersion).toBe('SLA-PH-2026-11');
  });
  it('only pharmacy accounts can accept it later', async () => {
    const tag = crypto.randomBytes(4).toString('hex');
    const nurse = await request(app).post('/api/auth/register').send({ ...body(`sla-n-${tag}@test.ng`), role: 'NURSE', profile: { licenseNumber: 'NMCN-S' } });
    expect(nurse.status).toBe(201);
    const r = await request(app).post('/api/auth/consents').set('Authorization', 'Bearer ' + nurse.body.token).send({ pharmacySla: true });
    expect(r.status).toBe(400);
  });
});

describe('admin dashboard tiles lead somewhere', () => {
  it('lists the appointments behind the tile with the people involved, and filters users open to work', async () => {
    const { signToken } = await import('@nhealth/shared-utils');
    const admin = await prisma.user.create({ data: { email: `act-${uniq()}@test.io`, name: 'Act Admin', passwordHash: 'x', role: 'ADMIN' } });
    const t = { Authorization: 'Bearer ' + signToken({ userId: admin.id, role: 'ADMIN' as any, isSuperAdmin: false, tv: 0 } as any, process.env.JWT_SECRET!, '1h') };
    const doc = await register('DOCTOR', { specialty: 'Tile GP', licenseNumber: 'MDCN-T' });
    const pat = await register('PATIENT');
    const dprof = await prisma.doctorProfile.findUnique({ where: { userId: doc.user.id } });
    const pprof = await prisma.patientProfile.findUnique({ where: { userId: pat.user.id } });
    await prisma.appointment.create({ data: { patientId: pprof!.id, doctorId: dprof!.id, scheduledAt: new Date(Date.now() + 864e5), status: 'PENDING', reason: 'private reason' } });
    const r = await request(app).get('/api/admin-ops/activity?kind=appointments&open=1').set(t);
    expect(r.status).toBe(200);
    const row = r.body.rows.find((x: any) => x.people.some((p: any) => p.userId === doc.user.id));
    expect(row).toMatchObject({ status: 'PENDING' });
    expect(row.people.map((p: any) => p.label).sort()).toEqual(['Doctor', 'Patient']);
    expect(JSON.stringify(r.body)).not.toContain('private reason');
    for (const kind of ['orders', 'emergencies', 'payments', 'topups', 'coins']) expect((await request(app).get('/api/admin-ops/activity?kind=' + kind).set(t)).status).toBe(200);
    expect((await request(app).get('/api/admin-ops/activity?kind=nope').set(t)).status).toBe(400);
    expect((await request(app).get('/api/admin-ops/activity').set(auth(pat.token))).status).toBe(403);
    await prisma.workProfile.create({ data: { userId: doc.user.id, profession: 'DOCTOR', openToWork: true } });
    const u = await request(app).get('/api/admin/users?openToWork=1&pageSize=100').set(t);
    expect(u.body.users.map((x: any) => x.id)).toContain(doc.user.id);
    expect(u.body.users.map((x: any) => x.id)).not.toContain(pat.user.id);
  });
});

describe('email verification reminders', () => {
  it('lists unverified accounts, reminds them once per 12 hours, and sends the automatic 1/3/7-day reminders', async () => {
    const { signToken } = await import('@nhealth/shared-utils');
    const { runVerifyReminders } = await import('../src/services/verifyReminders');
    const admin = await prisma.user.create({ data: { email: `vr-${uniq()}@test.io`, name: 'VR Admin', passwordHash: 'x', role: 'ADMIN' } });
    const t = { Authorization: 'Bearer ' + signToken({ userId: admin.id, role: 'ADMIN' as any, isSuperAdmin: false, tv: 0 } as any, process.env.JWT_SECRET!, '1h') };
    const pat = await register('PATIENT', { __unconfirmed: true });
    const done = await register('PATIENT');
    await prisma.user.update({ where: { id: done.user.id }, data: { emailVerifiedAt: new Date() } });
    const list = await request(app).get('/api/admin/users?verified=no&pageSize=100').set(t);
    const ids = list.body.users.map((u: any) => u.id);
    expect(ids).toContain(pat.user.id);
    expect(ids).not.toContain(done.user.id);
    const r1 = await request(app).post('/api/admin/users/verify-reminders').set(t).send({ ids: [pat.user.id, done.user.id] });
    expect(r1.body).toMatchObject({ sent: 1, total: 1 });
    const r2 = await request(app).post('/api/admin/users/verify-reminders').set(t).send({ ids: [pat.user.id] });
    expect(r2.body).toMatchObject({ sent: 0, skipped: 1 });                 // 12-hour gap
    expect((await request(app).post('/api/admin/users/verify-reminders').set(auth(pat.token)).send({})).status).toBe(403);
    // automatic: a 2-day-old account with no reminder gets the first one; one with 3 reminders never gets more
    const old = await register('PATIENT', { __unconfirmed: true });
    await prisma.user.update({ where: { id: old.user.id }, data: { createdAt: new Date(Date.now() - 2 * 864e5) } });
    const maxed = await register('PATIENT', { __unconfirmed: true });
    await prisma.user.update({ where: { id: maxed.user.id }, data: { createdAt: new Date(Date.now() - 30 * 864e5), verifyRemindersSent: 3 } });
    await runVerifyReminders();
    expect((await prisma.user.findUnique({ where: { id: old.user.id } }))!.verifyRemindersSent).toBe(1);
    expect((await prisma.user.findUnique({ where: { id: maxed.user.id } }))!.verifyRemindersSent).toBe(3);
    await runVerifyReminders();                                               // not again until the 3-day mark
    expect((await prisma.user.findUnique({ where: { id: old.user.id } }))!.verifyRemindersSent).toBe(1);
  });
});

describe('graduate nurses awaiting their licence', () => {
  it('sign up without a licence, are verified on CV + certificate, and can only take non-clinical support', async () => {
    const tag = uniq();
    const r = await request(app).post('/api/auth/register').send({ email: `grad-${tag}@test.ng`, password: 'Clinic-Pass-2026', name: 'Grad Nurse', role: 'NURSE', acceptTerms: true, dataConsent: true, providerTerms: true,
      profile: { graduate: true, school: 'ABU School of Nursing', graduationYear: 2026 } });
    expect(r.status).toBe(201);
    await prisma.user.update({ where: { id: r.body.user.id }, data: { emailVerifiedAt: new Date() } });
    const np = await prisma.nurseProfile.findUnique({ where: { userId: r.body.user.id } });
    expect(np).toMatchObject({ tier: 'GRADUATE', licenseNumber: 'PENDING', school: 'ABU School of Nursing', graduationYear: 2026 });
    const { missingProviderDocs } = await import('../src/services/providerDocs');
    expect(missingProviderDocs([], true)).toEqual(['Government-issued ID', 'Proof of address', 'CV', 'Nursing certificate / statement of result']);
    const pat = await register('PATIENT');
    const clinical = await request(app).post('/api/patient/nurse-requests').set(auth(pat.token)).send({ nurseId: np!.id, serviceType: 'Injection / IV therapy' });
    expect(clinical.status).toBe(400);
    const support = await request(app).post('/api/patient/nurse-requests').set(auth(pat.token)).send({ nurseId: np!.id, serviceType: 'Vital signs check' });
    expect(support.status).toBe(201);
    // an open clinical request is neither listed for nor acceptable by the graduate
    const open = await request(app).post('/api/patient/nurse-requests').set(auth(pat.token)).send({ serviceType: 'Wound dressing' });
    process.env.REQUIRE_PROVIDER_VERIFICATION = '0';
    await prisma.user.update({ where: { id: r.body.user.id }, data: { verificationStatus: 'VERIFIED' } });
    const list = await request(app).get('/api/nurse/requests/available').set(auth(r.body.token));
    expect((list.body || []).map((x: any) => x.id)).not.toContain(open.body.id);
    expect((await request(app).post(`/api/nurse/requests/${open.body.id}/accept`).set(auth(r.body.token))).status).toBe(403);
    // admin upgrade after the licence arrives
    const admin = await prisma.user.create({ data: { email: `gadm-${tag}@test.io`, name: 'A', passwordHash: 'x', role: 'ADMIN' } });
    const { signToken } = await import('@nhealth/shared-utils');
    const t = { Authorization: 'Bearer ' + signToken({ userId: admin.id, role: 'ADMIN' as any, isSuperAdmin: false, tv: 0 } as any, process.env.JWT_SECRET!, '1h') };
    expect((await request(app).post(`/api/admin-ops/nurses/${r.body.user.id}/upgrade`).set(t).send({ licenseNumber: 'NMCN-123' })).status).toBe(400); // no licence uploaded yet
    await prisma.providerDocument.create({ data: { userId: r.body.user.id, type: 'LICENSE', title: 'NMCN licence', fileUrl: '/uploads/documents/x.pdf' } });
    expect((await request(app).post(`/api/admin-ops/nurses/${r.body.user.id}/upgrade`).set(t).send({ licenseNumber: 'NMCN-123' })).status).toBe(200);
    expect(await prisma.nurseProfile.findUnique({ where: { userId: r.body.user.id } })).toMatchObject({ tier: 'LICENSED', licenseNumber: 'NMCN-123' });
  });
});

describe('allied health specialists', () => {
  it('sign up as e.g. an optometrist, show without "Dr.", appear under Specialists and cannot issue medicine prescriptions unless allowed', async () => {
    const tag = uniq();
    const reg = (profession: string, specialty: string) => request(app).post('/api/auth/register').send({ email: `${profession.toLowerCase()}-${tag}@test.ng`, password: 'Clinic-Pass-2026', name: `${profession} ${tag}`, role: 'DOCTOR',
      acceptTerms: true, dataConsent: true, providerTerms: true, profile: { profession, specialty, licenseNumber: 'REG-' + tag } });
    const physio = await reg('PHYSIOTHERAPIST', 'Sports injury');
    expect(physio.status).toBe(201);
    expect(await prisma.doctorProfile.findUnique({ where: { userId: physio.body.user.id } })).toMatchObject({ profession: 'PHYSIOTHERAPIST' });
    const odd = await reg('WIZARD', 'Magic');
    expect((await prisma.doctorProfile.findUnique({ where: { userId: odd.body.user.id } }))!.profession).toBe('DOCTOR');
    await prisma.user.updateMany({ where: { id: { in: [physio.body.user.id, odd.body.user.id] } }, data: { verificationStatus: 'VERIFIED' } });
    const pat = await register('PATIENT');
    const allied = await request(app).get('/api/directory?type=DOCTOR&profession=ALLIED&q=' + tag).set(auth(pat.token));
    expect(allied.body.map((x: any) => x.userId)).toEqual([physio.body.user.id]);
    expect(allied.body[0]).toMatchObject({ profession: 'PHYSIOTHERAPIST', professionLabel: 'Physiotherapist', title: 'Physiotherapist · Sports injury' });
    const docs = await request(app).get('/api/directory?type=DOCTOR&profession=DOCTOR&q=' + tag).set(auth(pat.token));
    expect(docs.body.map((x: any) => x.userId)).toEqual([odd.body.user.id]);
    const { drName, canPrescribe } = await import('../src/services/professions');
    expect([drName('Ada', 'OPTOMETRIST'), drName('Ada', 'DENTIST'), drName('Ada', null)]).toEqual(['Ada', 'Dr. Ada', 'Dr. Ada']);
    expect([canPrescribe('PHYSIOTHERAPIST'), canPrescribe('OPTOMETRIST'), canPrescribe('DOCTOR')]).toEqual([false, true, true]);
    process.env.REQUIRE_PROVIDER_VERIFICATION = '0';
    const rx = await request(app).post('/api/doctor/prescriptions').set(auth(physio.body.token)).send({ patientId: pat.user?.patientProfile?.id || 'x', medications: [{ name: 'Ibuprofen', dosage: '400mg', frequency: 'tds', duration: '5 days' }] });
    expect(rx.status).toBe(403);
    const cfg = await request(app).get('/api/config');
    expect(cfg.body.professions.find((p: any) => p.key === 'OPTOMETRIST').board).toMatch(/ODORBN/);
  });
});

describe('admin KYC list shows every account', () => {
  it('lists submitted checks by default and users with no submission under status=none', async () => {
    const tag = uniq();
    const p = await register('PATIENT');
    const admin = await prisma.user.create({ data: { email: `kadm-${tag}@test.io`, name: 'A', passwordHash: 'x', role: 'ADMIN' } });
    const { signToken } = await import('@nhealth/shared-utils');
    const t = { Authorization: 'Bearer ' + signToken({ userId: admin.id, role: 'ADMIN' as any, isSuperAdmin: false, tv: 0 } as any, process.env.JWT_SECRET!, '1h') };
    const none = await request(app).get('/api/admin-ops/kyc?status=none&q=' + encodeURIComponent(p.user.email)).set(t);
    expect(none.status).toBe(200);
    expect(none.body.map((x: any) => x.user.id)).toContain(p.user.id);
    expect(none.body[0].status).toBe('Not submitted');
    await prisma.kycVerification.create({ data: { userId: p.user.id, provider: 'manual', status: 'In Review', sessionId: 'man-' + tag } as any });
    const all = await request(app).get('/api/admin-ops/kyc?status=&q=' + encodeURIComponent(p.user.email)).set(t);
    expect(all.body.map((x: any) => x.user.id)).toEqual([p.user.id]);
    expect((await request(app).get('/api/admin-ops/kyc?status=none&q=' + encodeURIComponent(p.user.email)).set(t)).body).toEqual([]);
    expect((await request(app).get('/api/admin-ops/stats').set(t)).body.kycToReview).toBeGreaterThan(0);
    // files stay visible after a decision, for in-app forms and Didit checks alike
    const m = await prisma.kycVerification.create({ data: { userId: p.user.id, provider: 'manual', status: 'Approved', sessionId: 'man2-' + tag, decision: { form: { files: { idFront: 'https://x.test/uploads/kyc/a.jpg' } } } } as any });
    expect((await request(app).get('/api/admin-ops/kyc/' + m.id).set(t)).body.files.idFront).toContain('kyc/a.jpg');
    const d = await prisma.kycVerification.create({ data: { userId: p.user.id, provider: 'didit', status: 'Approved', sessionId: 'did-' + tag, decision: { id_verifications: [{ front_image: 'https://didit.test/f.jpg', full_name: 'X' }], liveness: { reference_image: 'https://didit.test/s.jpg' } } } as any });
    expect(Object.values((await request(app).get('/api/admin-ops/kyc/' + d.id).set(t)).body.files).sort()).toEqual(['https://didit.test/f.jpg', 'https://didit.test/s.jpg']);
  });
});

describe('marketing: every device that visited the site', () => {
  it('logs site visits (with the signed-in account) and lists one row per device', async () => {
    const tag = uniq();
    const p = await register('PATIENT');
    const dev = 'dev-' + tag + '-abcdefgh';
    const ua = 'Mozilla/5.0 (Linux; Android 14; SM-A546E) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Mobile Safari/537.36';
    expect((await request(app).post('/api/mkt/open').set('User-Agent', ua).send({ deviceId: dev, path: '/home', language: 'en-NG', timezone: 'Africa/Lagos', screen: '412x915' })).status).toBe(200);
    expect((await request(app).post('/api/mkt/open').set('User-Agent', ua).set(auth(p.token)).send({ deviceId: dev, path: '/patient/home' })).status).toBe(200);
    const sa = await prisma.user.create({ data: { email: `sa-${tag}@test.io`, name: 'S', passwordHash: 'x', role: 'ADMIN', isSuperAdmin: true } });
    const { signToken } = await import('@nhealth/shared-utils');
    const t = { Authorization: 'Bearer ' + signToken({ userId: sa.id, role: 'ADMIN' as any, isSuperAdmin: true, tv: 0 } as any, process.env.JWT_SECRET!, '1h') };
    const r = await request(app).get('/api/admin-ops/marketing/devices?days=1&q=' + encodeURIComponent(p.user.email)).set(t);
    expect(r.status).toBe(200);
    const row = r.body.devices.find((d: any) => d.accounts.some((a: any) => a.id === p.user.id));
    expect(row).toMatchObject({ visits: 2, os: expect.stringMatching(/Android/), language: 'en-NG' });
    expect(row.pages.sort()).toEqual(['/home', '/patient/home']);
  });
});

describe('general health care fund and treatment requests (offers + anonymous peer vote)', () => {
  it('vets a request, lets verified providers discuss, offer and vote anonymously, then tells donors what their money paid for', async () => {
    const { signToken } = await import('../src/utils/jwt');
    const admin = await prisma.user.create({ data: { email: `adm-${uniq()}@test.io`, name: 'Admin', passwordHash: 'x', role: 'ADMIN', isSuperAdmin: true } });
    const adminTok = signToken({ userId: admin.id, role: 'ADMIN' as any, isSuperAdmin: true, tv: 0 } as any, process.env.JWT_SECRET!, '1h');
    const { saveDonationPartner } = await import('../src/services/settings');
    await saveDonationPartner({ enabled: true, name: 'Care Foundation', regNumber: 'IT-777', bankName: 'Access Bank', bankCode: '044', accountNumber: '0099887766', accountName: 'Care Foundation', paystackSubaccount: 'ACCT_ngo' }, admin.id);
    try {
      const org = await register('PATIENT');
      const donor = await register('PATIENT');
      const docA = await register('DOCTOR', { specialty: 'Cardiology', licenseNumber: 'MD-' + uniq(), yearsExperience: 12 });
      const hospB = await register('INSTITUTION', { name: 'Unity Hospital ' + uniq(), type: 'HOSPITAL', licenseNumber: 'H-' + uniq() });
      const docC = await register('DOCTOR', { specialty: 'Cardiology', licenseNumber: 'MD-' + uniq() });
      const docD = await register('DOCTOR', { specialty: 'Cardiology', licenseNumber: 'MD-' + uniq() }); // not verified
      await prisma.user.updateMany({ where: { id: { in: [docA.user.id, hospB.user.id, docC.user.id] } }, data: { verificationStatus: 'VERIFIED' } });

      // The patient asks for help; sharing the case with providers needs consent.
      const ask = { type: 'PATIENT_CASE', title: 'Heart valve surgery for Musa', description: 'Severe mitral stenosis, needs valve replacement', condition: 'Mitral valve replacement', specialty: 'Cardiology', tender: true };
      expect((await request(app).post('/api/donations/campaigns').set(auth(org.token)).send(ask)).status).toBe(400);
      const c = (await request(app).post('/api/donations/campaigns').set(auth(org.token)).send({ ...ask, consent: true })).body;
      expect(c).toMatchObject({ status: 'PENDING_REVIEW', tender: true });
      expect((await request(app).get('/api/cases/' + c.id).set(auth(docA.token))).status).toBe(404); // not vetted yet

      // N-Health vets it: verified providers are alerted and offers open.
      const opened = await request(app).post('/api/admin-ops/campaigns/' + c.id).set(auth(adminTok)).send({ status: 'ACTIVE' });
      expect(opened.body.status).toBe('BIDDING');
      expect(await prisma.notification.count({ where: { userId: docA.user.id, type: 'case' } })).toBe(1);
      expect((await request(app).get('/api/cases').set(auth(docD.token))).status).toBe(403);
      expect((await request(app).get('/api/cases/' + c.id).set(auth(docD.token))).status).toBe(404);
      expect((await request(app).get('/api/cases').set(auth(docA.token))).body.map((x: any) => x.id)).toContain(c.id);

      // Discussion and offers
      expect((await request(app).post(`/api/cases/${c.id}/notes`).set(auth(docA.token)).send({ body: 'Is there a recent echo report?' })).status).toBe(201);
      expect((await request(app).post(`/api/cases/${c.id}/notes`).set(auth(org.token)).send({ body: 'Yes, from last week.' })).status).toBe(201);
      expect((await request(app).post(`/api/cases/${c.id}/bids`).set(auth(docA.token)).send({ amount: 4_500_000, successRate: 92, casesDone: 80, plan: 'Valve replacement, 7 days in ward' })).status).toBe(201);
      const bB = await request(app).post(`/api/cases/${c.id}/bids`).set(auth(hospB.token)).send({ amount: 3_800_000, successRate: 95, casesDone: 200, yearsExperience: 20, plan: 'Surgery + 10 days care', timeline: 'Within 3 weeks' });
      expect(bB.status).toBe(201);
      expect((await request(app).post(`/api/cases/${c.id}/vote`).set(auth(docC.token)).send({ bidId: bB.body.id })).status).toBe(400); // voting not open

      // The room shows offers by letter only: no names, no vote counts.
      const room = (await request(app).get('/api/cases/' + c.id).set(auth(docC.token))).body;
      expect(room.offers.map((o: any) => o.label)).toEqual(['Offer A', 'Offer B']);
      expect(room.offers.every((o: any) => o.provider === undefined && o.votes === undefined && o.score > 0)).toBe(true);
      expect(room.discussion).toHaveLength(2);
      expect(room.can).toMatchObject({ offer: true, vote: false, discuss: true });

      // Voting: anonymous, never for your own offer, offers closed.
      await request(app).post(`/api/admin-ops/campaigns/${c.id}/advance`).set(auth(adminTok)).send({ to: 'VOTING' }).expect(200);
      expect((await request(app).post(`/api/cases/${c.id}/bids`).set(auth(docC.token)).send({ amount: 3_000_000, plan: 'x' })).status).toBe(400);
      expect((await request(app).post(`/api/cases/${c.id}/vote`).set(auth(hospB.token)).send({ bidId: bB.body.id })).status).toBe(400);
      expect((await request(app).post(`/api/cases/${c.id}/vote`).set(auth(docC.token)).send({ bidId: bB.body.id })).status).toBe(200);
      expect((await request(app).post(`/api/cases/${c.id}/vote`).set(auth(docA.token)).send({ bidId: bB.body.id })).status).toBe(200);
      const { advanceCases } = await import('../src/controllers/platform/cases');
      await advanceCases(new Date(Date.now() + 1000 * 3600_000));
      const won = await prisma.donationCampaign.findUnique({ where: { id: c.id } });
      expect(won).toMatchObject({ status: 'ACTIVE', awardedBidId: bB.body.id });
      expect(Number(won!.goalAmount)).toBe(3_800_000);
      const pub = (await request(app).get('/api/donations/campaigns/' + c.id).set(auth(donor.token))).body;
      expect(pub.awardedTo.name).toMatch(/Unity Hospital/);
      expect((await request(app).get('/api/cases/' + c.id).set(auth(docC.token))).body.offers.find((o: any) => o.id === bB.body.id)).toMatchObject({ votes: 2, provider: expect.stringMatching(/Unity/) });

      // The general fund: donors give to the NGO, then learn exactly what their money paid for.
      const gf = (await request(app).get('/api/donations/general').set(auth(donor.token))).body;
      const g = await request(app).post(`/api/donations/campaigns/${gf.id}/donate`).set(auth(donor.token)).send({ amount: 3000 });
      expect(g.body).toMatchObject({ receiver: { kind: 'NGO', name: 'Care Foundation' } });
      await request(app).post(`/api/donations/${g.body.donationId}/received`).set(auth(adminTok)).expect(200);
      expect((await request(app).post('/api/admin-ops/disbursements').set(auth(adminTok)).send({ campaignId: gf.id, amount: 1_000_000, payee: 'Unity Hospital', purpose: 'Surgery' })).status).toBe(400);
      // Spend everything left in the fund (it may hold earlier gifts): oldest gifts are used first, so ours is fully used.
      const left = (await request(app).get('/api/donations/general').set(auth(donor.token))).body.available;
      const out = await request(app).post('/api/admin-ops/disbursements').set(auth(adminTok)).send({ campaignId: gf.id, caseId: c.id, amount: left, payee: 'Unity Hospital', purpose: "Musa's heart valve surgery" });
      expect(out.status).toBe(201);
      expect(out.body.donorsAlerted).toBeGreaterThanOrEqual(1);
      expect(Number((await prisma.donationCampaign.findUnique({ where: { id: c.id } }))!.raisedAmount)).toBe(left);
      const alert = await prisma.notification.findFirst({ where: { userId: donor.user.id, title: { contains: 'was used' } } });
      expect(alert?.body).toMatch(/3,000.*heart valve surgery.*Unity Hospital/);
      const mine = (await request(app).get('/api/donations/mine').set(auth(donor.token))).body;
      expect(mine.find((d: any) => d.id === g.body.donationId)).toMatchObject({ used: 3000, uses: [expect.objectContaining({ payee: 'Unity Hospital' })] });
      expect((await request(app).get('/api/donations/general').set(auth(donor.token))).body.available).toBe(0);
      expect((await request(app).get('/api/donations/general').set(auth(donor.token))).body).toMatchObject({ used: expect.any(Number), uses: expect.arrayContaining([expect.objectContaining({ purpose: "Musa's heart valve surgery" })]) });
    } finally {
      await saveDonationPartner({ enabled: false }, admin.id);
    }
  });
});

describe('Paystack split shapes', () => {
  it('sends a full-amount payment (e.g. a donation to the NGO) to one subaccount that bears the fee, never a zero-share main account', async () => {
    const { paystackSplit } = await import('../src/services/gateways');
    expect(paystackSplit([{ subaccount: 'ACCT_ngo', amount: 100 }], 10000)).toEqual({ subaccount: 'ACCT_ngo', transaction_charge: 0, bearer: 'subaccount' });
    expect(paystackSplit([{ subaccount: 'ACCT_doc', amount: 90 }], 10000)).toEqual({ subaccount: 'ACCT_doc', transaction_charge: 1000, bearer: 'account' });
    // ₦105 deposit, N-Health keeps ₦1: too little to cover the fee, so the provider bears it
    expect(paystackSplit([{ subaccount: 'ACCT_doc', amount: 104 }], 10500)).toEqual({ subaccount: 'ACCT_doc', transaction_charge: 100, bearer: 'subaccount' });
    expect(paystackSplit([{ subaccount: 'A', amount: 60 }, { subaccount: 'B', amount: 40 }], 10000).split.bearer_type).toBe('all-proportional');
    expect(paystackSplit([], 10000)).toEqual({});
  });
});

describe('one donation, one record', () => {
  it('reuses the unpaid donation when the donor tries again, and lists only transfers the donor says they sent', async () => {
    const { signToken } = await import('../src/utils/jwt');
    const admin = await prisma.user.create({ data: { email: `adm-${uniq()}@test.io`, name: 'Admin', passwordHash: 'x', role: 'ADMIN', isSuperAdmin: true } });
    const adminTok = signToken({ userId: admin.id, role: 'ADMIN' as any, isSuperAdmin: true, tv: 0 } as any, process.env.JWT_SECRET!, '1h');
    const { saveDonationPartner } = await import('../src/services/settings');
    await saveDonationPartner({ enabled: true, name: 'Care Foundation', regNumber: 'IT-1', bankName: 'Access Bank', bankCode: '044', accountNumber: '0099887766', accountName: 'Care Foundation', paystackSubaccount: 'ACCT_ngo' }, admin.id);
    try {
      const donor = await register('PATIENT');
      const gf = (await request(app).get('/api/donations/general').set(auth(donor.token))).body;
      const a = await request(app).post(`/api/donations/campaigns/${gf.id}/donate`).set(auth(donor.token)).send({ amount: 100 });
      const b = await request(app).post(`/api/donations/campaigns/${gf.id}/donate`).set(auth(donor.token)).send({ amount: 100 });
      expect(b.body.reference).toBe(a.body.reference);
      let list = (await request(app).get('/api/admin-ops/donations/pending').set(auth(adminTok))).body.filter((d: any) => d.reference === a.body.reference);
      expect(list).toHaveLength(1);
      expect(list[0].transferSentAt).toBeNull();
      await request(app).post(`/api/donations/${a.body.donationId}/sent`).set(auth(donor.token)).expect(200);
      list = (await request(app).get('/api/admin-ops/donations/pending').set(auth(adminTok))).body.filter((d: any) => d.reference === a.body.reference);
      expect(list[0].transferSentAt).toBeTruthy();
      // After saying it was sent, a new gift gets a new reference.
      const c = await request(app).post(`/api/donations/campaigns/${gf.id}/donate`).set(auth(donor.token)).send({ amount: 100 });
      expect(c.body.reference).not.toBe(a.body.reference);
      await request(app).post(`/api/admin-ops/donations/${c.body.donationId}/discard`).set(auth(adminTok)).expect(200);
      expect((await prisma.donation.findUnique({ where: { id: c.body.donationId } }))!.status).toBe('FAILED');
      await request(app).post(`/api/donations/${a.body.donationId}/sent`).set(auth((await register('PATIENT')).token)).expect(404);
    } finally {
      await saveDonationPartner({ enabled: false }, admin.id);
    }
  });
});

describe('support reaches staff', () => {
  it('alerts admins about a ticket from the support form, and lists the latest activity first', async () => {
    const { signToken } = await import('../src/utils/jwt');
    const admin = await prisma.user.create({ data: { email: `adm-${uniq()}@test.io`, name: 'Admin', passwordHash: 'x', role: 'ADMIN' } });
    const adminTok = signToken({ userId: admin.id, role: 'ADMIN' as any, tv: 0 } as any, process.env.JWT_SECRET!, '1h');
    const u = await register('PATIENT');
    const old = await request(app).post('/api/support/tickets').set(auth(u.token)).send({ subject: 'Old question', message: 'Hello' });
    expect(old.status).toBe(201);
    expect(await prisma.notification.count({ where: { userId: admin.id, type: 'support', data: { path: ['ticketId'], equals: old.body.id } } })).toBe(1);
    const other = await register('PATIENT');
    await request(app).post('/api/support/tickets').set(auth(other.token)).send({ subject: 'Newer question', message: 'Hi' }).expect(201);
    // A new message on the older ticket brings it back to the top.
    await request(app).post(`/api/support/tickets/${old.body.id}/messages`).set(auth(u.token)).send({ message: 'Any update?' }).expect(201);
    const list = (await request(app).get('/api/admin-ops/tickets?status=open').set(auth(adminTok))).body;
    expect(list[0].id).toBe(old.body.id);
  });
});

describe('bank accounts are always checked with the bank', () => {
  it('holds a provider account in someone else\'s name for an admin to approve or decline', async () => {
    const doc = await register('DOCTOR');
    const r = await request(app).post('/api/earnings/bank').set(auth(doc.token)).send({ bankCode: '044', accountNumber: '0099887766', bankName: 'Access Bank' });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ nameReview: 'PENDING', directSettlement: false });
    const acct = await prisma.bankAccount.findFirstOrThrow({ where: { userId: doc.user.id } });
    expect(acct).toMatchObject({ isVerified: true, verifiedName: 'CARE FOUNDATION', nameReview: 'PENDING', paystackSubaccount: null });

    const admin = await prisma.user.create({ data: { email: `adm-${uniq()}@test.io`, name: 'Admin', passwordHash: 'x', role: 'ADMIN', isSuperAdmin: true } });
    const { signToken } = await import('../src/utils/jwt');
    const adminTok = signToken({ userId: admin.id, role: 'ADMIN' as any, isSuperAdmin: true, tv: 0 } as any, process.env.JWT_SECRET!, '1h');
    const list = (await request(app).get('/api/admin-ops/bank-reviews').set(auth(adminTok))).body;
    expect(list.find((b: any) => b.id === acct.id)).toMatchObject({ bankSaysName: 'CARE FOUNDATION', provider: { name: 'DOCTOR Tester' } });
    expect((await request(app).post(`/api/admin-ops/bank-reviews/${acct.id}`).set(auth(adminTok)).send({ approve: false })).status).toBe(400); // a reason is required
    await request(app).post(`/api/admin-ops/bank-reviews/${acct.id}`).set(auth(adminTok)).send({ approve: false, note: 'Not your account' }).expect(200);
    expect((await prisma.bankAccount.findUniqueOrThrow({ where: { id: acct.id } })).nameReview).toBe('DECLINED');
    expect(await prisma.notification.count({ where: { userId: doc.user.id, title: 'Bank account not approved' } })).toBe(1);

    // The older endpoint runs the same check and flags it again.
    expect((await request(app).post('/api/provider/bank').set(auth(doc.token)).send({ bankCode: '044', accountNumber: '0099887766', bankName: 'Access Bank', accountName: 'Me' })).body.nameReview).toBe('PENDING');
    await request(app).post(`/api/admin-ops/bank-reviews/${acct.id}`).set(auth(adminTok)).send({ approve: true, note: 'Called them: family business' }).expect(200);
    expect((await prisma.bankAccount.findUniqueOrThrow({ where: { id: acct.id } })).nameReview).toBe('APPROVED');

    // The NGO account is entered by an admin: a wrong name is refused straight away.
    const { saveDonationPartner } = await import('../src/services/settings');
    await expect(saveDonationPartner({ enabled: true, name: 'Hope Trust', bankCode: '058', accountNumber: '0123498765' }, admin.id)).rejects.toThrow(/doesn't match/);
    const ok = await saveDonationPartner({ enabled: false, name: 'Care Foundation', bankCode: '058', accountNumber: '0123498765', paystackSubaccount: '' }, admin.id);
    expect(ok).toMatchObject({ verified: true, accountName: 'CARE FOUNDATION', paystackSubaccount: 'ACCT_ngo_auto' });
    await saveDonationPartner({ enabled: false, name: 'Care Foundation', bankCode: '044', accountNumber: '0099887766', paystackSubaccount: 'ACCT_ngo' }, admin.id);
  });
});

describe('cash-job commission (Bolt-style)', () => {
  it('takes what a provider owes from their next card payment, and pauses new requests above the limit', async () => {
    const { getFinance } = await import('../src/services/settings');
    const { adjust, recoverDebtFromPlan, recordDirectSettlement, balanceOf } = await import('../src/services/earnings');
    const limit = (await getFinance()).cashDebtLimit;
    const doc = await register('DOCTOR');
    const admin = await prisma.user.create({ data: { email: `adm-${uniq()}@test.io`, name: 'Admin', passwordHash: 'x', role: 'ADMIN' } });

    // Owes a little: still bookable, and the next card payment pays it off first.
    await adjust(doc.user.id, -300, 'Commission on cash appointment', admin.id);
    const plan = await recoverDebtFromPlan({ total: 1100, gross: 1000, commissionRate: 10, commission: 100, patientFee: 100, platformAmount: 200, providerUserId: doc.user.id, payees: [{ userId: doc.user.id, role: 'PROVIDER', amount: 900 }] });
    expect(plan.payees[0]).toMatchObject({ amount: 600, recovered: 300 });
    expect(plan.platformAmount).toBe(500);
    await recordDirectSettlement('APPOINTMENT', 'appt-' + uniq(), plan, { [doc.user.id]: true }, 'paystack');
    expect((await balanceOf(doc.user.id)).owed).toBe(0);

    // Owes more than the limit: paused, hidden from search, can't be booked.
    await adjust(doc.user.id, -(limit + 500), 'Commission on cash jobs', admin.id);
    const u = await prisma.user.findUniqueOrThrow({ where: { id: doc.user.id }, include: { doctorProfile: true } });
    expect(u.requestsPausedAt).toBeTruthy();
    const pat = await register('PATIENT');
    const docs = (await request(app).get('/api/providers/doctors').set(auth(pat.token))).body;
    expect(docs.some((d: any) => d.userId === doc.user.id)).toBe(false);
    const book = await request(app).post('/api/patient/appointments').set(auth(pat.token)).send({ doctorId: u.doctorProfile!.id, scheduledAt: new Date(Date.now() + 86400_000).toISOString(), type: 'IN_PERSON', reason: 'Check-up' });
    expect(book.status).toBe(409);
    // A card payment bigger than the whole share takes all of it; nothing reaches the provider's bank.
    const all = await recoverDebtFromPlan({ total: 1100, gross: 1000, commissionRate: 10, commission: 100, patientFee: 100, platformAmount: 200, providerUserId: doc.user.id, payees: [{ userId: doc.user.id, role: 'PROVIDER', amount: 900 }] });
    expect(all.payees[0]).toMatchObject({ amount: 0, recovered: 900 });

    // Paying the balance lifts the pause.
    await adjust(doc.user.id, limit + 500, 'Balance paid', admin.id);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: doc.user.id } })).requestsPausedAt).toBeNull();
    expect(await prisma.notification.count({ where: { userId: doc.user.id, title: { contains: 'paused' } } })).toBe(1);
  });
});

describe('cash jobs the provider never records', () => {
  it('asks the patient, charges on "yes" or after 48h, sends disputes to an admin and flags the provider', async () => {
    const { runCashChecks, cashRisk } = await import('../src/services/cashChecks');
    const doc = await register('DOCTOR', { specialty: 'GP', licenseNumber: 'MDCN-C' + uniq(), consultationFee: 10000 });
    const pat = await register('PATIENT');
    await request(app).put('/api/availability/me').set(auth(doc.token)).send({ timezone: 'Africa/Lagos', rules: [0, 1, 2, 3, 4, 5, 6].map((d) => ({ dayOfWeek: d, startTime: '08:00', endTime: '18:00', slotMinutes: 30 })) });
    const dprof = await prisma.doctorProfile.findUniqueOrThrow({ where: { userId: doc.user.id } });
    const day = new Date(Date.now() + 7 * 864e5).toISOString().slice(0, 10);
    const slots = (await request(app).get(`/api/availability/${doc.user.id}/slots?date=${day}`).set(auth(pat.token))).body.slots;
    const jobs: { appt: any; pay: any }[] = [];
    for (let i = 0; i < 4; i++) {
      const appt = (await request(app).post('/api/patient/appointments').set(auth(pat.token)).send({ doctorId: dprof.id, scheduledAt: slots[i].start })).body;
      const pay = (await request(app).post('/api/payments').set(auth(pat.token)).send({ payableType: 'APPOINTMENT', payableId: appt.id, method: 'CASH' })).body;
      expect(pay.status).toBe('PENDING');
      // The visit happened 50 hours ago; the doctor never tapped "Received" nor closed it.
      await prisma.appointment.update({ where: { id: appt.id }, data: { scheduledAt: new Date(Date.now() - 50 * 3600_000) } });
      jobs.push({ appt, pay });
    }
    const [silent, yes, no, noShow] = jobs;
    const commission = (id: string) => prisma.providerLedgerEntry.count({ where: { providerUserId: doc.user.id, type: 'CASH_COMMISSION', sourceId: id } });

    // Patient says they paid: confirmed and charged at once, with coins for answering.
    const y = await request(app).post(`/api/payments/${yes.pay.id}/cash-answer`).set(auth(pat.token)).send({ paid: true });
    expect(y.body).toMatchObject({ ok: true, coins: 5 });
    expect(await commission(yes.appt.id)).toBe(1);
    expect((await request(app).post(`/api/payments/${yes.pay.id}/cash-answer`).set(auth(pat.token)).send({ paid: true })).status).toBe(409);
    // Patient says they didn't pay: held for an admin.
    await request(app).post(`/api/payments/${no.pay.id}/cash-answer`).set(auth(pat.token)).send({ paid: false, note: 'Doctor did not show up' }).expect(200);
    // Doctor reports a no-show (only the doctor can).
    expect((await request(app).post(`/api/payments/${noShow.pay.id}/no-show`).set(auth(pat.token))).status).toBe(404);
    await request(app).post(`/api/payments/${noShow.pay.id}/no-show`).set(auth(doc.token)).expect(200);

    const r = await runCashChecks();
    expect(r.charged).toBeGreaterThanOrEqual(1);
    expect(await prisma.notification.count({ where: { userId: pat.user.id, type: 'cash_check' } })).toBeGreaterThanOrEqual(1);
    expect(await prisma.payment.findUniqueOrThrow({ where: { id: silent.pay.id } })).toMatchObject({ status: 'CONFIRMED', autoConfirmedAt: expect.any(Date) });
    expect(await commission(silent.appt.id)).toBe(1);
    expect(await commission(no.appt.id)).toBe(0);
    expect(await commission(noShow.appt.id)).toBe(0);
    expect((await prisma.payment.findUniqueOrThrow({ where: { id: noShow.pay.id } })).status).toBe('PENDING');

    // The admin checks the disputed one and charges it.
    const admin = await prisma.user.create({ data: { email: `adm-${uniq()}@test.io`, name: 'Admin', passwordHash: 'x', role: 'ADMIN', isSuperAdmin: true } });
    const { signToken } = await import('../src/utils/jwt');
    const adminTok = signToken({ userId: admin.id, role: 'ADMIN' as any, isSuperAdmin: true, tv: 0 } as any, process.env.JWT_SECRET!, '1h');
    const open = (await request(app).get('/api/admin-ops/cash-checks').set(auth(adminTok))).body;
    expect(open.find((d: any) => d.id === no.pay.id)).toMatchObject({ patientAnswer: 'NOT_PAID', note: 'Doctor did not show up', provider: { id: doc.user.id } });
    await request(app).post(`/api/admin-ops/cash-checks/${no.pay.id}`).set(auth(adminTok)).send({ charge: true, note: 'Doctor confirmed by phone' }).expect(200);
    expect(await commission(no.appt.id)).toBe(1);
    expect((await request(app).post(`/api/admin-ops/cash-checks/${no.pay.id}`).set(auth(adminTok)).send({ charge: true })).status).toBe(404);

    // The doctor shows up on the watch list.
    const watch = (await cashRisk()).find((x) => x.provider.id === doc.user.id)!;
    expect(watch).toMatchObject({ jobs: 4, recordedByProvider: 0, onlyPatientConfirmed: 1, autoCharged: 1, noShows: 1, patientSaidNotPaid: 1 });
    expect(watch.flagged).toBe(true);
  });
});

describe('booking deposit (50% when booking, the rest after the service)', () => {
  it('holds the booking until the deposit is paid, splits it, takes it off the balance and the cash commission, refunds when the doctor declines, cancels unpaid bookings', async () => {
    const { expireDeposits } = await import('../src/services/deposits');
    const { getFinance } = await import('../src/services/settings');
    const prevLimit = (await getFinance()).cashDebtLimit;
    const gw = await import('../src/services/gateways');
    const doc = await register('DOCTOR', { specialty: 'GP', licenseNumber: 'MDCN-DP' + uniq(), consultationFee: 10000 });
    const pat = await register('PATIENT');
    // Refunded deposits and cancellation fees go on the doctor's balance; keep them under the debt limit for this test.
    await saveFinance({ cashDebtLimit: 10_000_000 }, doc.user.id);
    await prisma.bankAccount.create({ data: { userId: doc.user.id, bankCode: '058', bankName: 'GTBank', accountNumber: '02' + String(Date.now()).slice(-8), accountName: 'Dr D', isPrimary: true, isVerified: true, paystackSubaccount: 'ACCT_d' + uniq() } });
    await request(app).put('/api/availability/me').set(auth(doc.token)).send({ timezone: 'Africa/Lagos', rules: [0, 1, 2, 3, 4, 5, 6].map((d) => ({ dayOfWeek: d, startTime: '08:00', endTime: '18:00', slotMinutes: 30 })) });
    const dprof = await prisma.doctorProfile.findUniqueOrThrow({ where: { userId: doc.user.id } });
    const day = new Date(Date.now() + 8 * 864e5).toISOString().slice(0, 10);
    const slots = (await request(app).get(`/api/availability/${doc.user.id}/slots?date=${day}`).set(auth(pat.token))).body.slots;
    const book = async (i: number) => (await request(app).post('/api/patient/appointments').set(auth(pat.token)).send({ doctorId: dprof.id, scheduledAt: slots[i].start })).body;
    const appt = await book(0);
    const full = await planFor('APPOINTMENT', appt.id, pat.user.id);
    expect(appt.deposit).toMatchObject({ status: 'PENDING', amount: full.total / 2 });

    // Nothing moves until it is paid.
    expect((await request(app).post(`/api/doctor/appointments/${appt.id}/respond`).set(auth(doc.token)).send({ action: 'CONFIRM' })).status).toBe(409);
    expect((await request(app).post('/api/payments').set(auth(pat.token)).send({ payableType: 'APPOINTMENT', payableId: appt.id, method: 'CASH' })).status).toBe(409);

    // Pay it: N-Health's commission + booking fee first, the rest straight to the doctor's bank.
    const start = await request(app).post('/api/booking-deposit').set(auth(pat.token)).send({ payableType: 'APPOINTMENT', payableId: appt.id });
    expect(start.status).toBe(400); // must accept the cancellation policy
    const start2 = await request(app).post('/api/booking-deposit').set(auth(pat.token)).send({ payableType: 'APPOINTMENT', payableId: appt.id, agree: true });
    expect(start2.status).toBe(200);
    const startBody = start2.body;
    expect(startBody).toMatchObject({ amount: full.total / 2, balanceAfter: full.total / 2 });
    const split = (gw.initialize as any).mock.calls.at(-1)[1].split.paystack[0];
    expect(split.amount).toBeCloseTo(full.total / 2 - full.platformAmount, 2);
    const wb = JSON.stringify({ event: 'charge.success', data: { status: 'success', reference: startBody.internalRef, amount: (full.total / 2) * 100, currency: 'NGN', id: 991 } });
    const sig = crypto.createHmac('sha512', 'sk_test_dummy').update(wb).digest('hex');
    expect((await request(app).post('/api/webhooks/paystack').set('Content-Type', 'application/json').set('x-paystack-signature', sig).send(wb)).status).toBe(200);
    expect((await request(app).get(`/api/booking-deposit?payableType=APPOINTMENT&payableId=${appt.id}`).set(auth(pat.token))).body.status).toBe('PAID');

    // Balance: only the other half is left, and the doctor's card share shrinks by what they already got.
    const bal = await planFor('APPOINTMENT', appt.id, pat.user.id);
    expect(bal.total).toBeCloseTo(full.total / 2, 2);
    expect(bal.payees[0].amount).toBeCloseTo(full.payees[0].amount - split.amount, 2);
    expect(bal.platformAmount).toBe(0); // N-Health already took its part from the deposit

    // Rest paid in cash: no commission is owed (it was taken from the deposit), the doctor's balance stays whole.
    await request(app).post(`/api/doctor/appointments/${appt.id}/respond`).set(auth(doc.token)).send({ action: 'CONFIRM' }).expect(200);
    const cash = (await request(app).post('/api/payments').set(auth(pat.token)).send({ payableType: 'APPOINTMENT', payableId: appt.id, method: 'CASH' })).body;
    expect(Number(cash.amount)).toBeCloseTo(full.total / 2, 2);
    await request(app).post(`/api/payments/${cash.id}/confirm`).set(auth(doc.token)).expect(200);
    await request(app).post(`/api/doctor/appointments/${appt.id}/respond`).set(auth(doc.token)).send({ action: 'COMPLETE' }).expect(200);
    expect((await balanceOf(doc.user.id)).balance).toBe(0);

    // Doctor declines after a paid deposit: refunded in full, the doctor's part taken back from their balance.
    const appt2 = await book(1);
    const s2 = (await request(app).post('/api/booking-deposit').set(auth(pat.token)).send({ payableType: 'APPOINTMENT', payableId: appt2.id, agree: true })).body;
    const wb2 = JSON.stringify({ event: 'charge.success', data: { status: 'success', reference: s2.internalRef, amount: s2.amount * 100, currency: 'NGN', id: 992 } });
    await request(app).post('/api/webhooks/paystack').set('Content-Type', 'application/json').set('x-paystack-signature', crypto.createHmac('sha512', 'sk_test_dummy').update(wb2).digest('hex')).send(wb2).expect(200);
    await request(app).post(`/api/doctor/appointments/${appt2.id}/respond`).set(auth(doc.token)).send({ action: 'CANCEL', notes: 'Away' }).expect(200);
    expect(gw.refund).toHaveBeenCalledWith('paystack', '992', s2.amount);
    expect((await prisma.bookingDeposit.findFirstOrThrow({ where: { payableId: appt2.id } })).status).toBe('REFUNDED');
    // Their deposit share is taken back and N-Health's booking fee is charged to them (N-Health is paid on every booking).
    expect((await balanceOf(doc.user.id)).balance).toBeCloseTo(-(split.amount + full.platformAmount), 2);

    // Paid deposits for the next cases.
    const paidBooking = async (i: number, gid: number) => {
      const a = await book(i);
      const sp = (await request(app).post('/api/booking-deposit').set(auth(pat.token)).send({ payableType: 'APPOINTMENT', payableId: a.id, agree: true })).body;
      const b = JSON.stringify({ event: 'charge.success', data: { status: 'success', reference: sp.internalRef, amount: sp.amount * 100, currency: 'NGN', id: gid } });
      await request(app).post('/api/webhooks/paystack').set('Content-Type', 'application/json').set('x-paystack-signature', crypto.createHmac('sha512', 'sk_test_dummy').update(b).digest('hex')).send(b).expect(200);
      await request(app).post(`/api/doctor/appointments/${a.id}/respond`).set(auth(doc.token)).send({ action: 'CONFIRM' }).expect(200);
      return { a, amount: sp.amount as number };
    };
    const dep = (id: string) => prisma.bookingDeposit.findFirstOrThrow({ where: { payableId: id } });

    // Patient cancels late (under 12h before the visit, after the doctor confirmed): N-Health's fee + half the doctor's part kept.
    const late = await paidBooking(3, 993);
    await prisma.appointment.update({ where: { id: late.a.id }, data: { scheduledAt: new Date(Date.now() + 2 * 3600_000) } });
    await request(app).post(`/api/patient/appointments/${late.a.id}/cancel`).set(auth(pat.token)).send({}).expect(200);
    expect(await dep(late.a.id)).toMatchObject({ status: 'PART_REFUNDED' });
    expect(Number((await dep(late.a.id)).feeKept)).toBeCloseTo(late.amount - split.amount / 2, 2);
    expect(gw.refund).toHaveBeenCalledWith('paystack', '993', split.amount / 2);

    // Patient cancels early (days before): the doctor's part comes back in full, N-Health's booking fee is kept.
    const early = await paidBooking(4, 994);
    await request(app).post(`/api/patient/appointments/${early.a.id}/cancel`).set(auth(pat.token)).send({}).expect(200);
    expect((await dep(early.a.id)).status).toBe('PART_REFUNDED');
    expect(gw.refund).toHaveBeenCalledWith('paystack', '994', split.amount);

    // No-show: only after the booked time; the patient disputes, an admin decides.
    const ns = await paidBooking(5, 995);
    expect((await request(app).post('/api/booking-deposit/no-show').set(auth(doc.token)).send({ payableType: 'APPOINTMENT', payableId: ns.a.id })).status).toBe(409);
    await prisma.appointment.update({ where: { id: ns.a.id }, data: { scheduledAt: new Date(Date.now() - 3600_000) } });
    await request(app).post('/api/booking-deposit/no-show').set(auth(doc.token)).send({ payableType: 'APPOINTMENT', payableId: ns.a.id }).expect(200);
    await request(app).post('/api/booking-deposit/dispute').set(auth(pat.token)).send({ payableType: 'APPOINTMENT', payableId: ns.a.id, note: 'I was there' }).expect(200);
    const admin = await prisma.user.create({ data: { email: `adm-${uniq()}@test.io`, name: 'Admin', passwordHash: 'x', role: 'ADMIN', isSuperAdmin: true } });
    const { signToken } = await import('../src/utils/jwt');
    const adminTok = signToken({ userId: admin.id, role: 'ADMIN' as any, isSuperAdmin: true, tv: 0 } as any, process.env.JWT_SECRET!, '1h');
    const open = (await request(app).get('/api/admin-ops/no-shows').set(auth(adminTok))).body;
    const row = open.find((x: any) => x.payableId === ns.a.id);
    expect(row).toMatchObject({ note: 'I was there', provider: { id: doc.user.id } });
    await request(app).post(`/api/admin-ops/no-shows/${row.id}`).set(auth(adminTok)).send({ fee: true }).expect(200);
    expect(await dep(ns.a.id)).toMatchObject({ status: 'PART_REFUNDED', disputeStatus: 'FEE' });

    // Undisputed no-show: charged automatically after 48h.
    const { runNoShows } = await import('../src/services/deposits');
    const ns2 = await paidBooking(6, 996);
    await prisma.appointment.update({ where: { id: ns2.a.id }, data: { scheduledAt: new Date(Date.now() - 3600_000) } });
    await request(app).post('/api/booking-deposit/no-show').set(auth(doc.token)).send({ payableType: 'APPOINTMENT', payableId: ns2.a.id }).expect(200);
    await prisma.bookingDeposit.updateMany({ where: { payableId: ns2.a.id }, data: { noShowAt: new Date(Date.now() - 49 * 3600_000) } });
    expect(await runNoShows()).toBeGreaterThanOrEqual(1);
    expect((await dep(ns2.a.id)).status).toBe('PART_REFUNDED');
    expect((await prisma.appointment.findUniqueOrThrow({ where: { id: ns2.a.id } })).status).toBe('CANCELLED');

    // Doctor cancels a paid booking: full refund plus goodwill coins (never coins instead of the refund).
    const dc = await paidBooking(7, 997);
    await request(app).post(`/api/doctor/appointments/${dc.a.id}/respond`).set(auth(doc.token)).send({ action: 'CANCEL' }).expect(200);
    expect((await dep(dc.a.id)).status).toBe('REFUNDED');
    expect(gw.refund).toHaveBeenCalledWith('paystack', '997', dc.amount);

    // Unpaid in time: the booking is cancelled and the slot freed.
    const appt3 = await book(8);
    await prisma.bookingDeposit.updateMany({ where: { payableId: appt3.id }, data: { dueAt: new Date(Date.now() - 60_000) } });
    expect(await expireDeposits()).toBeGreaterThanOrEqual(1);
    expect((await prisma.appointment.findUniqueOrThrow({ where: { id: appt3.id } })).status).toBe('CANCELLED');
    await saveFinance({ cashDebtLimit: prevLimit }, doc.user.id);
  });
});

describe('data minimisation (NDPA s.24, s.30)', () => {
  it('pharmacies see who ordered, not the patient\'s health profile or emergency card', async () => {
    const ph = await register('PHARMACY', { pharmacyName: 'Min Pharm', licenseNumber: 'PCN-M' + uniq() });
    const pat = await register('PATIENT');
    await prisma.patientProfile.update({ where: { userId: pat.user.id }, data: { bloodType: 'O+', chronicConditions: 'Diabetes', allergies: 'Penicillin', emergencyCardToken: 'tok-' + uniq() } });
    const item = (await request(app).post('/api/pharmacy/inventory').set(auth(ph.token)).send({ name: 'Paracetamol', stock: 5, price: 500 })).body;
    const pid = (await prisma.pharmacyProfile.findUniqueOrThrow({ where: { userId: ph.user.id } })).id;
    const o = (await request(app).post('/api/patient/orders').set(auth(pat.token)).send({ pharmacyId: pid, items: [{ inventoryId: item.id, name: 'x', qty: 1, price: 1 }] })).body;
    const list = (await request(app).get('/api/pharmacy/orders').set(auth(ph.token)).expect(200)).body;
    const detail = (await request(app).get(`/api/pharmacy/orders/${o.id}`).set(auth(ph.token)).expect(200)).body;
    for (const x of [list.find((y: any) => y.id === o.id), detail]) {
      expect(x.patient.user.name).toBeTruthy();
      for (const k of ['bloodType', 'chronicConditions', 'allergies', 'emergencyCardToken', 'dateOfBirth', 'nhisNumber']) expect(x.patient).not.toHaveProperty(k);
    }
  });
});

describe('pharmacy cancellations (only dispensed medicines count as a service)', () => {
  it('free before dispatch; once on its way N-Health\'s fee goes on the next booking and the pharmacy gets coins', async () => {
    const ph = await register('PHARMACY', { pharmacyName: 'Route Pharm', licenseNumber: 'PCN-R' + uniq() });
    const pat = await register('PATIENT');
    const item = (await request(app).post('/api/pharmacy/inventory').set(auth(ph.token)).send({ name: 'Ibuprofen', stock: 10, price: 2000 })).body;
    const pid = (await prisma.pharmacyProfile.findUniqueOrThrow({ where: { userId: ph.user.id } })).id;
    const order = async () => (await request(app).post('/api/patient/orders').set(auth(pat.token)).send({ pharmacyId: pid, items: [{ inventoryId: item.id, name: 'x', qty: 1, price: 1 }] })).body;
    const stock = async () => (await prisma.inventory.findUniqueOrThrow({ where: { id: item.id } })).stock;
    const step = (id: string, status: string, extra = {}) => request(app).post(`/api/pharmacy/orders/${id}/status`).set(auth(ph.token)).send({ status, ...extra });

    // Cancelled before dispatch: free, medicines back on the shelf.
    const a = await order();
    expect(await stock()).toBe(9);
    await step(a.id, 'PROCESSING').expect(200);
    await request(app).post(`/api/patient/orders/${a.id}/cancel`).set(auth(pat.token)).send({}).expect(200);
    expect(await stock()).toBe(10);
    expect(await prisma.patientCharge.count({ where: { userId: pat.user.id } })).toBe(0);

    // Pay on delivery, refused at the door: N-Health's fee is owed, the pharmacy gets coins.
    const b = await order();
    for (const s of ['PROCESSING', 'READY', 'OUT_FOR_DELIVERY']) await step(b.id, s).expect(200);
    await step(b.id, 'CANCELLED', { refused: true }).expect(200);
    const fee = Number((await prisma.patientCharge.findFirstOrThrow({ where: { userId: pat.user.id, sourceId: b.id } })).amount);
    const { getFinance } = await import('../src/services/settings');
    expect(fee).toBeCloseTo((2000 * (await getFinance()).commission.PHARMACY_ORDER) / 100, 2);
    expect(await stock()).toBe(10);
    expect(await prisma.creditTransaction.count({ where: { reference: 'dispatch_' + b.id } })).toBe(1);

    // Next booking: service + the fee; paid in cash, the pharmacy owes N-Health its commission + the carried fee.
    const c = await order();
    const pay = (await request(app).post('/api/payments').set(auth(pat.token)).send({ payableType: 'PHARMACY_ORDER', payableId: c.id, method: 'CASH' })).body;
    expect(Number(pay.amount)).toBeCloseTo(2000 + fee, 2);
    await request(app).post(`/api/payments/${pay.id}/confirm`).set(auth(ph.token)).expect(200);
    expect((await prisma.patientCharge.findFirstOrThrow({ where: { sourceId: b.id } })).status).toBe('PAID');
    const cur = (await prisma.pharmacyOrder.findUniqueOrThrow({ where: { id: c.id } })).status;
    for (const s of ['PROCESSING', 'READY', 'DELIVERED'].filter((x) => x !== cur && !(cur === 'READY' && x === 'PROCESSING'))) await step(c.id, s).expect(200);
    const cc = await prisma.providerLedgerEntry.findFirstOrThrow({ where: { providerUserId: ph.user.id, type: 'CASH_COMMISSION', sourceId: c.id } });
    expect(-Number(cc.amount)).toBeCloseTo(fee * 2, 2); // commission on this order (same size) + the carried fee
  });
});

describe('email confirmation for new sign-ups', () => {
  it('blocks the app until the email is confirmed, but never emergencies', async () => {
    const u = await register('PATIENT', { __unconfirmed: true });
    expect(u.user.mustConfirmEmail).toBe(true);
    const blocked = await request(app).get('/api/patient/appointments').set(auth(u.token));
    expect(blocked.status).toBe(403);
    expect(blocked.body.code).toBe('EMAIL_UNVERIFIED');
    expect((await request(app).get('/api/auth/me').set(auth(u.token))).body.mustConfirmEmail).toBe(true);
    expect((await request(app).get('/api/patient/emergency').set(auth(u.token))).status).toBe(200);
    // Confirm with the emailed code: unlocked at once.
    const { issueOtp } = await import('../src/services/otp');
    const code = await issueOtp(u.email, 'email_verify', u.user.id);
    await request(app).post('/api/auth/verify-email/confirm').set(auth(u.token)).send({ code }).expect(200);
    expect((await request(app).get('/api/patient/appointments').set(auth(u.token))).status).toBe(200);
    expect((await request(app).get('/api/auth/me').set(auth(u.token))).body.mustConfirmEmail).toBe(false);
  });

  it('opening the confirm screen keeps a code that is still valid', async () => {
    const u = await register('PATIENT', { __unconfirmed: true });
    const { issueOtp } = await import('../src/services/otp');
    const code = await issueOtp(u.email, 'email_verify', u.user.id);
    const r = await request(app).post('/api/auth/verify-email/send').set(auth(u.token)).send({ ifNone: true }).expect(200);
    expect(r.body.sent).toBe(false);
    await request(app).post('/api/auth/verify-email/confirm').set(auth(u.token)).send({ code }).expect(200);
  });
});

describe('admin KYC reminders', () => {
  it('reminds people who have not verified, at most once a day', async () => {
    const admin = await prisma.user.create({ data: { email: `adm-${uniq()}@test.io`, name: 'Admin', passwordHash: 'x', role: 'ADMIN', isSuperAdmin: true } });
    const tok = (await import('../src/utils/jwt')).signToken({ userId: admin.id, role: 'ADMIN' as any, isSuperAdmin: true, tv: 0 } as any, process.env.JWT_SECRET!, '1h');
    const p = await register('PATIENT');
    const r1 = await request(app).post('/api/admin-ops/kyc/remind').set(auth(tok)).send({ userIds: [p.user.id] }).expect(200);
    expect(r1.body.sent).toBe(1);
    expect(await prisma.notification.count({ where: { userId: p.user.id, type: 'kyc' } })).toBe(1);
    const r2 = await request(app).post('/api/admin-ops/kyc/remind').set(auth(tok)).send({ userIds: [p.user.id] }).expect(200);
    expect(r2.body).toMatchObject({ sent: 0, skipped: 1 });
    const list = await request(app).get('/api/admin-ops/kyc?status=none&q=' + encodeURIComponent(p.email)).set(auth(tok)).expect(200);
    expect(list.body[0].remindedAt).toBeTruthy();
    // Patients can't send reminders.
    expect((await request(app).post('/api/admin-ops/kyc/remind').set(auth(p.token)).send({ all: true })).status).toBe(403);
  });
});

describe('marketing contact import', () => {
  it('previews, needs consent, imports new contacts and targets them in a broadcast', async () => {
    const admin = await prisma.user.create({ data: { email: `adm-${uniq()}@test.io`, name: 'Admin', passwordHash: 'x', role: 'ADMIN', isSuperAdmin: true } });
    const tok = (await import('../src/utils/jwt')).signToken({ userId: admin.id, role: 'ADMIN' as any, isSuperAdmin: true, tv: 0 } as any, process.env.JWT_SECRET!, '1h');
    const n = String(Date.now()).slice(-7);
    const filename = `friends-${n}.txt`;
    const data = Buffer.from(`Amina 0803${n}\nMusa musa-${n}@example.com\n`).toString('base64');
    const pv = await request(app).post('/api/admin-ops/marketing/import').set(auth(tok)).send({ filename, data, preview: true }).expect(200);
    expect(pv.body.new).toBe(2);
    expect((await request(app).post('/api/admin-ops/marketing/import').set(auth(tok)).send({ filename, data })).status).toBe(400);
    const r = await request(app).post('/api/admin-ops/marketing/import').set(auth(tok)).send({ filename, data, consent: true, interest: 'DOCTOR' }).expect(201);
    expect(r.body.imported).toBe(2);
    // Importing again adds nobody.
    expect((await request(app).post('/api/admin-ops/marketing/import').set(auth(tok)).send({ filename, data, consent: true })).body.imported).toBe(0);
    const lists = await request(app).get('/api/admin-ops/marketing/imports').set(auth(tok)).expect(200);
    expect(lists.body.find((x: any) => x.source === 'import: ' + filename).count).toBe(2);
    const dry = await request(app).post('/api/admin-ops/marketing/broadcasts').set(auth(tok)).send({ channel: 'email', dryRun: true, audience: { leads: true, leadSources: ['import: ' + filename] } }).expect(200);
    expect(dry.body.recipients).toBe(1);
    const sms = await request(app).post('/api/admin-ops/marketing/broadcasts').set(auth(tok)).send({ channel: 'sms', dryRun: true, audience: { leads: true, leadSources: ['import: ' + filename] } }).expect(200);
    expect(sms.body.recipients).toBe(1);
    const set = await request(app).put('/api/admin-ops/marketing/settings').set(auth(tok)).send({ whatsappRoute: 'official' }).expect(200);
    expect(set.body.whatsappRoute).toBe('official');
    await request(app).put('/api/admin-ops/marketing/settings').set(auth(tok)).send({ whatsappRoute: 'waha' }).expect(200);
    const routes = await request(app).get('/api/admin-ops/marketing/outreach').set(auth(tok)).expect(200);
    expect(routes.body).toHaveProperty('whatsappRoute', 'waha');
    expect(routes.body.senders).toHaveProperty('sms');
  });
});

describe('admin app-update announcements', () => {
  it('lists releases and announces a chosen one once', async () => {
    const admin = await prisma.user.create({ data: { email: `adm-${uniq()}@test.io`, name: 'Admin', passwordHash: 'x', role: 'ADMIN', isSuperAdmin: true } });
    const tok = (await import('../src/utils/jwt')).signToken({ userId: admin.id, role: 'ADMIN' as any, isSuperAdmin: true, tv: 0 } as any, process.env.JWT_SECRET!, '1h');
    const list = await request(app).get('/api/admin-ops/releases').set(auth(tok)).expect(200);
    expect(list.body.releases.length).toBeGreaterThan(0);
    const v = list.body.releases[list.body.releases.length - 1].version;
    await prisma.platformSetting.deleteMany({ where: { key: 'release_announcements' } });
    await request(app).post('/api/admin-ops/releases/announce').set(auth(tok)).send({ version: v, title: 'Hello', body: 'New things' }).expect(202);
    expect((await request(app).post('/api/admin-ops/releases/announce').set(auth(tok)).send({ version: v })).status).toBe(409);
    expect((await request(app).post('/api/admin-ops/releases/announce').set(auth(tok)).send({ version: 'nope' })).status).toBe(404);
    const after = await request(app).get('/api/admin-ops/releases').set(auth(tok)).expect(200);
    expect(after.body.releases.find((r: any) => r.version === v).announced.title).toBe('Hello');
    await new Promise((r) => setTimeout(r, 300));
    await prisma.platformSetting.deleteMany({ where: { key: 'release_announcements' } });
    await prisma.notification.deleteMany({ where: { type: 'update' } });
  });
});
