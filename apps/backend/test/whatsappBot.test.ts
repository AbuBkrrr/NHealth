import { describe, it, expect, vi } from 'vitest';
import request from 'supertest';
import crypto from 'crypto';

const sent: { to: string; text: string }[] = [];
vi.mock('../src/services/whatsapp', async (orig) => ({ ...(await orig<any>()), sendWhatsAppText: vi.fn(async (to: string, text: string) => { sent.push({ to, text }); return true; }), sendWhatsAppCode: vi.fn(async () => true) }));
import { env } from '../src/config/env';
import { createApp } from '../src/app';
import { prisma } from '../src/config/prisma';
import { handleInbound } from '../src/services/waBot';
const app = createApp();
const rnd = () => Math.random().toString(16).slice(2, 10);
const num = () => '23480' + String(Math.floor(Math.random() * 1e8)).padStart(8, '0');
const msg = (from: string, text: string) => ({ from, name: 'Test Person', text, id: 'wamid.' + rnd() });

describe('WhatsApp webhook and bot', () => {
  it('answers Meta\'s callback check only with the right verify token', async () => {
    (env.raw as any).WHATSAPP_VERIFY_TOKEN = 'secret-phrase';
    expect((await request(app).get('/api/webhooks/whatsapp').query({ 'hub.mode': 'subscribe', 'hub.verify_token': 'nope', 'hub.challenge': '42' })).status).toBe(403);
    const ok = await request(app).get('/api/webhooks/whatsapp').query({ 'hub.mode': 'subscribe', 'hub.verify_token': 'secret-phrase', 'hub.challenge': '42' });
    expect(ok.status).toBe(200); expect(ok.text).toBe('42');
  });

  it('rejects messages with a bad signature and accepts signed ones', async () => {
    (env.raw as any).WHATSAPP_APP_SECRET = 'app-secret';
    const body = JSON.stringify({ entry: [{ changes: [{ value: { contacts: [{ wa_id: num(), profile: { name: 'X' } }], messages: [] } }] }] });
    expect((await request(app).post('/api/webhooks/whatsapp').set('content-type', 'application/json').set('x-hub-signature-256', 'sha256=00').send(body)).status).toBe(401);
    const sig = 'sha256=' + crypto.createHmac('sha256', 'app-secret').update(body).digest('hex');
    expect((await request(app).post('/api/webhooks/whatsapp').set('content-type', 'application/json').set('x-hub-signature-256', sig).send(body)).status).toBe(200);
    (env.raw as any).WHATSAPP_APP_SECRET = undefined;
  });

  it('lets a verified admin run commands and turns customer messages into support chats', async () => {
    const adminPhone = num();
    const admin = await prisma.user.create({ data: { email: `wa-ad-${rnd()}@t.io`, passwordHash: 'x', name: 'Wa Admin', role: 'ADMIN', isSuperAdmin: true, phone: '+' + adminPhone, phoneVerifiedAt: new Date() } as any });
    expect(await handleInbound(msg(adminPhone, 'help'))).toMatch(/stats/);
    expect(await handleInbound(msg(adminPhone, 'stats'))).toMatch(/Users: \d+/);
    const posted = await handleInbound(msg(adminPhone, 'post Drink water | Drink at least 8 cups of clean water a day.'));
    expect(posted).toMatch(/Published "Drink water"/);
    expect(await prisma.healthArticle.findFirst({ where: { title: 'Drink water' } })).toBeTruthy();
    expect(await handleInbound(msg(adminPhone, 'notice Clinic hours change on Monday'))).toMatch(/Reply \*YES\*/);
    expect(await handleInbound(msg(adminPhone, 'no'))).toBe('Cancelled.');

    // an unverified admin phone is treated as a customer
    const fake = num();
    await prisma.user.create({ data: { email: `wa-ad2-${rnd()}@t.io`, passwordHash: 'x', name: 'Unverified', role: 'ADMIN', phone: fake } as any });
    expect(await handleInbound(msg(fake, 'stats'))).toMatch(/Welcome to N-Health/);

    const cust = num();
    expect(await handleInbound(msg(cust, 'How do I book a doctor?'))).toMatch(/Welcome to N-Health/);
    expect(await handleInbound(msg(cust, 'Hello?'))).toBe(''); // same chat, no second welcome
    const t = await prisma.supportTicket.findFirst({ where: { userEmail: `whatsapp:+${cust}` }, include: { messages: true } });
    expect(t?.channel).toBe('whatsapp'); expect(t?.messages.length).toBe(2);

    sent.length = 0;
    const r = await handleInbound(msg(adminPhone, `reply ${t!.id.slice(0, 6)} Tap Book on the home screen.`));
    expect(r).toMatch(/Replied/);
    expect(sent.some((s) => s.to.replace('+', '') === cust && /Tap Book/.test(s.text))).toBe(true);
    await prisma.user.delete({ where: { id: admin.id } }).catch(() => null);
  });
});
