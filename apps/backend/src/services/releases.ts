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

type Release = { version: string; date?: string; title: string; items?: string[]; announce?: boolean; admin?: boolean };
type Sent = { at: string; by: string | null; sent: number; title: string; body: string; status: 'SENDING' | 'DONE' };

export function allReleases(): Release[] {
  try { const f = releasesFile(); return f ? JSON.parse(fs.readFileSync(f, 'utf8')) : []; } catch { return []; }
}

const LOG = 'release_announcements'; // { [version]: Sent }
const AUTO = 'release_auto_announce'; // { on: boolean } - off: admins choose which releases to announce

export async function announcementLog(): Promise<Record<string, Sent>> {
  const row = await prisma.platformSetting.findUnique({ where: { key: LOG } }).catch(() => null);
  return ((row?.value as any) || {}) as Record<string, Sent>;
}
export async function autoAnnounce(): Promise<boolean> {
  const row = await prisma.platformSetting.findUnique({ where: { key: AUTO } }).catch(() => null);
  return !!(row?.value as any)?.on;
}
export async function setAutoAnnounce(on: boolean) {
  await prisma.platformSetting.upsert({ where: { key: AUTO }, create: { key: AUTO, value: { on } }, update: { value: { on } } });
}

/** The default message for a release: its title and first three items. */
export function defaultMessage(rel: Release) {
  const items = (rel.items || []).slice(0, 3).map((i) => i.replace(/^\S+\s/, '')).join(' • ');
  return { title: '🎉 N-Health update ready', body: `${rel.title}. ${items}`.slice(0, 400) + ' Tap to update.' };
}

/**
 * Tells every active user about one release (an "update" notification that opens Update now / What's new).
 * Each release is announced at most once: the version is claimed in the log first, so a double click, a restart or
 * a second server never sends it twice. Returns null when it was already announced.
 */
export async function sendAnnouncement(version: string, msg: { title: string; body: string }, by: string | null, wait = false): Promise<number | null> {
  // Claim under a row lock so two callers can't both send.
  const claimed = await prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(`INSERT INTO "PlatformSetting" ("key", "value", "updatedAt") VALUES ($1, '{}'::jsonb, NOW()) ON CONFLICT ("key") DO NOTHING`, LOG);
    const rows: any[] = await tx.$queryRawUnsafe(`SELECT "value" FROM "PlatformSetting" WHERE "key" = $1 FOR UPDATE`, LOG);
    const log = (rows[0]?.value || {}) as Record<string, Sent>;
    if (log[version]) return false;
    log[version] = { at: new Date().toISOString(), by, sent: 0, title: msg.title, body: msg.body, status: 'SENDING' };
    await tx.platformSetting.update({ where: { key: LOG }, data: { value: log as any } });
    return true;
  });
  if (!claimed) return null;
  const run = async () => {
    let sent = 0, cursor: string | undefined;
    for (;;) {
      const users = await prisma.user.findMany({ where: { isActive: true, deletedAt: null }, select: { id: true }, orderBy: { id: 'asc' }, take: 200, ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}) });
      if (!users.length) break;
      for (const u of users) { await notify(u.id, 'update', msg.title, msg.body, { data: { version } }).catch(() => null); sent++; }
      cursor = users[users.length - 1].id;
    }
    const log = await announcementLog();
    if (log[version]) { log[version] = { ...log[version], sent, status: 'DONE' }; await prisma.platformSetting.update({ where: { key: LOG }, data: { value: log as any } }); }
    console.log(`[releases] announced ${version} to ${sent} users`);
    return sent;
  };
  if (wait) return run();
  run().catch((e) => console.error('[releases]', e?.message));
  return 0;
}

/**
 * After a deploy: announces the newest release automatically only when an admin turned "announce every release"
 * on. Otherwise admins pick which releases to announce in the admin console (App updates).
 */
export async function announceRelease(): Promise<number> {
  const rel = latestRelease();
  if (!rel?.version || rel.announce === false || (rel as Release).admin || !(await autoAnnounce())) return 0;
  return (await sendAnnouncement(rel.version, defaultMessage(rel), null, true)) || 0;
}
