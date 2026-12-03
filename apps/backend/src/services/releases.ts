import fs from 'fs';
import path from 'path';
import { prisma } from '../config/prisma';
import { notify } from './notify';

/** Release notes shared with the app: apps/landing/public/whats-new.json (newest first). */
export function releasesFile(): string | null {
  if (process.env.RELEASES_FILE) return process.env.RELEASES_FILE;
  let dir = __dirname;
  for (let i = 0; i < 8; i++) {
    const f = path.join(dir, 'apps/landing/public/whats-new.json');
    if (fs.existsSync(f)) return f;
    const g = path.join(dir, 'landing/public/whats-new.json');
    if (fs.existsSync(g)) return g;
    dir = path.dirname(dir);
  }
  return null;
}

export function latestRelease(): { version: string; title: string; items?: string[]; announce?: boolean } | null {
  try { const f = releasesFile(); return f ? JSON.parse(fs.readFileSync(f, 'utf8'))[0] || null : null; } catch { return null; }
}

/**
 * Once per release (after a deploy): tells every active user that an update is ready, with what changed.
 * The notification ("update") opens the app's Update now / What's new. Set "announce": false on a release to skip it.
 */
export async function announceRelease(): Promise<number> {
  const rel = latestRelease();
  if (!rel?.version || rel.announce === false) return 0;
  const key = 'announced_release';
  const row = await prisma.platformSetting.findUnique({ where: { key } }).catch(() => null);
  if ((row?.value as any)?.version === rel.version) return 0;
  // Claim it first so a restart (or a second instance) never sends it twice.
  const claimed = row
    ? await prisma.platformSetting.updateMany({ where: { key, updatedAt: row.updatedAt }, data: { value: { version: rel.version } } })
    : await prisma.platformSetting.create({ data: { key, value: { version: rel.version } } }).then(() => ({ count: 1 })).catch(() => ({ count: 0 }));
  if (!claimed.count) return 0;
  const items = (rel.items || []).slice(0, 3).map((i) => i.replace(/^\S+\s/, '')).join(' • ');
  const body = `${rel.title}. ${items}`.slice(0, 400) + ' Tap to update.';
  let sent = 0, cursor: string | undefined;
  for (;;) {
    const users = await prisma.user.findMany({ where: { isActive: true, deletedAt: null }, select: { id: true }, orderBy: { id: 'asc' }, take: 200, ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}) });
    if (!users.length) break;
    for (const u of users) { await notify(u.id, 'update', '🎉 N-Health update ready', body, { data: { version: rel.version } }); sent++; }
    cursor = users[users.length - 1].id;
  }
  console.log(`[releases] announced ${rel.version} to ${sent} users`);
  return sent;
}
