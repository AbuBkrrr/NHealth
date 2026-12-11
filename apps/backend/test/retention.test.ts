import { afterAll, describe, expect, it } from 'vitest';
import { prisma } from '../src/config/prisma';
import { runRetention } from '../src/services/retention';

describe('data retention (NDPA s.24)', () => {
  const email = `ret-${Date.now()}@test.io`;
  afterAll(async () => { await prisma.user.deleteMany({ where: { email } }); });

  it('deletes old codes and notifications, trims old marketing locations, keeps recent data', async () => {
    const u = await prisma.user.create({ data: { email, name: 'R', passwordHash: 'x', role: 'PATIENT' } });
    const old = (days: number) => new Date(Date.now() - days * 86400_000);
    const oldCode = await prisma.otpCode.create({ data: { userId: u.id, target: email, purpose: 'email_verify', codeHash: 'h', expiresAt: old(3) } });
    const newCode = await prisma.otpCode.create({ data: { userId: u.id, target: email, purpose: 'email_verify', codeHash: 'h', expiresAt: new Date(Date.now() + 600_000) } });
    const readOld = await prisma.notification.create({ data: { userId: u.id, type: 'system', title: 't', body: 'b', readAt: old(400), createdAt: old(400) } });
    const unreadOld = await prisma.notification.create({ data: { userId: u.id, type: 'system', title: 't', body: 'b', createdAt: old(400) } });
    const ancient = await prisma.notification.create({ data: { userId: u.id, type: 'system', title: 't', body: 'b', createdAt: old(800) } });
    const visit = await prisma.marketingVisit.create({ data: { deviceKey: 'ret-test', lat: 12, lng: 8.5, accuracyM: 10, createdAt: old(100) } });
    const fresh = await prisma.marketingVisit.create({ data: { deviceKey: 'ret-test', lat: 12, lng: 8.5, accuracyM: 10 } });

    await runRetention();

    expect(await prisma.otpCode.findUnique({ where: { id: oldCode.id } })).toBeNull();
    expect(await prisma.otpCode.findUnique({ where: { id: newCode.id } })).not.toBeNull();
    expect(await prisma.notification.findUnique({ where: { id: readOld.id } })).toBeNull();
    expect(await prisma.notification.findUnique({ where: { id: unreadOld.id } })).not.toBeNull();
    expect(await prisma.notification.findUnique({ where: { id: ancient.id } })).toBeNull();
    expect((await prisma.marketingVisit.findUnique({ where: { id: visit.id } }))?.lat).toBeNull();
    expect((await prisma.marketingVisit.findUnique({ where: { id: fresh.id } }))?.lat).toBe(12);
    await prisma.marketingVisit.deleteMany({ where: { id: { in: [visit.id, fresh.id] } } });
  });
});
