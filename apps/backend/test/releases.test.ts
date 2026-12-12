import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterAll, describe, expect, it } from 'vitest';
import { prisma } from '../src/config/prisma';
import { latestRelease, releasesFile, sendAnnouncement } from '../src/services/releases';

describe('release announcements', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'rel-')), 'whats-new.json');
  afterAll(async () => { delete process.env.RELEASES_FILE; await prisma.platformSetting.deleteMany({ where: { key: { in: ['release_announcements', 'release_auto_announce'] } } }); });

  it('finds the app release notes in the repo', () => {
    expect(releasesFile()).toMatch(/landing\/public\/whats-new\.json$/);
    expect(latestRelease()?.version).toMatch(/^\d{4}\.\d{2}\.\d{2}/);
  });

  it('is only announced by an admin, and each release once', async () => {
    process.env.RELEASES_FILE = file;
    const v = 'test.' + Date.now();
    fs.writeFileSync(file, JSON.stringify([{ version: v, title: 'Test release', items: ['✨ New thing', '🛠️ Fixed thing'] }]));
    await prisma.platformSetting.deleteMany({ where: { key: 'release_announcements' } });
    const users = await prisma.user.count({ where: { isActive: true, deletedAt: null } });
    expect(await sendAnnouncement(v, { title: 't', body: 'New thing' }, null, true)).toBe(users);
    expect(await sendAnnouncement(v, { title: 't', body: 'b' }, null, true)).toBeNull(); // already announced
    const n = await prisma.notification.findFirst({ where: { type: 'update', data: { path: ['version'], equals: v } } });
    if (users) expect(n?.body).toContain('New thing');
    await prisma.notification.deleteMany({ where: { type: 'update' } });
  });
});
