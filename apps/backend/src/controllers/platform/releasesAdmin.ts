import { Request, Response } from 'express';
import { prisma } from '../../config/prisma';
import { ApiError } from '../../utils/ApiError';
import { str, uid } from './util';
import { allReleases, announcementLog, autoAnnounce, setAutoAnnounce, defaultMessage, sendAnnouncement } from '../../services/releases';

/** GET /api/admin-ops/releases - every release in the app's notes, whether it was announced, and the auto setting. */
export async function listReleases(_req: Request, res: Response) {
  const [log, auto] = await Promise.all([announcementLog(), autoAnnounce()]);
  res.json({ auto, releases: allReleases().slice(0, 50).map((r) => ({ ...r, suggested: defaultMessage(r), announced: log[r.version] || null })) });
}

/** POST /api/admin-ops/releases/announce { version, title, body } - send one release to every active user. */
export async function announce(req: Request, res: Response) {
  const version = str(req.body?.version, 40);
  const rel = allReleases().find((r) => r.version === version);
  if (!rel) throw ApiError.notFound('Release not found');
  const def = defaultMessage(rel);
  const title = str(req.body?.title, 80) || def.title;
  const body = str(req.body?.body, 400) || def.body;
  const r = await sendAnnouncement(rel.version, { title, body }, uid(req));
  if (r === null) throw ApiError.conflict('This update was already announced');
  await prisma.adminAuditLog.create({ data: { actorId: uid(req), action: 'RELEASE_ANNOUNCED', targetType: 'Release', targetId: rel.version, detail: title } }).catch(() => null);
  res.status(202).json({ ok: true });
}

/** PUT /api/admin-ops/releases/settings { auto } - announce every new release automatically after deploy, or not. */
export async function settings(req: Request, res: Response) {
  await setAutoAnnounce(!!req.body?.auto);
  res.json({ auto: await autoAnnounce() });
}
