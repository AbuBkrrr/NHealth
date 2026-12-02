// Private files (identity documents, health documents, lab results, chat attachments) stored on the server's
// own disk are never served at a public address. Every link to one that leaves the API (JSON responses and live
// socket events) is rewritten to a short-lived signed link: /api/files/<path>?e=<expiry>&s=<signature>.
// Only someone the API already showed the record to gets a working link, and it stops working after ~2 hours.
import crypto from 'crypto';
import path from 'path';
import fs from 'fs';
import { Request, Response, NextFunction } from 'express';
import { env } from '../config/env';

/** Upload folders whose files are private. 'chat' holds photos/videos people send in health conversations. */
export const PRIVATE_FOLDERS = ['kyc', 'documents', 'health', 'lab-results', 'chat'];
export const UPLOADS_DIR = path.join(process.cwd(), 'uploads');
const TTL_S = 2 * 3600;

const key = () => crypto.createHash('sha256').update(env.jwtSecret + ':private-files').digest();
const sig = (p: string, exp: number) => crypto.createHmac('sha256', key()).update(`${p}|${exp}`).digest('base64url');

const RX = new RegExp(`(?:https?://[^\\s"'<>]*?)?/uploads/((?:${PRIVATE_FOLDERS.join('|')})/[A-Za-z0-9_\\-./]+)`, 'g');

/** Signed link for one stored private file path (e.g. "kyc/<userId>/<name>.jpg"). */
export function signedUrl(rel: string, now = Date.now()) {
  // expiry rounded to the hour so the same link is reused for a while (browser caching), at least 1 h left
  const exp = Math.ceil(now / 1000 / 3600) * 3600 + TTL_S - 3600;
  const base = (env.publicUrl || '').replace(/\/$/, '');
  return `${base}/api/files/${rel}?e=${exp}&s=${sig(rel, exp)}`;
}

/** Rewrites every private /uploads/... link inside a JSON text. */
export function signInText(s: string) {
  return s.includes('/uploads/') ? s.replace(RX, (_m, rel: string) => signedUrl(rel)) : s;
}
/** Same for any value (deep), used for socket events. */
export function signDeep<T>(v: T): T {
  if (v == null || typeof v === 'number' || typeof v === 'boolean') return v;
  try {
    const s = JSON.stringify(v);
    if (!s || !s.includes('/uploads/')) return v;
    return JSON.parse(signInText(s));
  } catch { return v; }
}

/** Express: rewrite private links in every JSON response. */
export function signJsonResponses(_req: Request, res: Response, next: NextFunction) {
  const json = res.json.bind(res);
  res.json = (body?: any) => {
    if (body === undefined || body === null || typeof body !== 'object') return json(body);
    const s = JSON.stringify(body);
    if (!s.includes('/uploads/')) return json(body);
    if (!res.get('Content-Type')) res.type('application/json; charset=utf-8');
    return res.send(signInText(s));
  };
  next();
}

/** Express: block the public /uploads address for private folders (they are only served signed). */
export function blockPrivateStatic(req: Request, res: Response, next: NextFunction) {
  const first = decodeURIComponent(req.path).replace(/^\/+/, '').split('/')[0];
  if (PRIVATE_FOLDERS.includes(first)) return res.status(404).json({ error: 'Not found' });
  next();
}

/** GET /api/files/<folder>/... ?e=&s= - serves a private file when the signature is valid and not expired. */
export function servePrivateFile(req: Request, res: Response) {
  const rel = String((req.params as any)[0] || '');
  const exp = Number(req.query.e);
  const given = String(req.query.s || '');
  if (!rel || rel.includes('..') || !PRIVATE_FOLDERS.includes(rel.split('/')[0])) return res.status(404).json({ error: 'Not found' });
  const want = sig(rel, exp);
  const ok = Number.isFinite(exp) && exp * 1000 > Date.now() && given.length === want.length && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(want));
  if (!ok) return res.status(403).json({ error: 'This link has expired. Open the file again from the app.' });
  const file = path.resolve(UPLOADS_DIR, rel);
  if (!file.startsWith(UPLOADS_DIR + path.sep) || !fs.existsSync(file)) return res.status(404).json({ error: 'Not found' });
  res.setHeader('Cache-Control', 'private, max-age=600');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; sandbox");
  res.sendFile(file);
}

/**
 * Identity uploads (ID, selfie, proof of address) are handed back to the uploader as an opaque reference, never a
 * viewable link: once sent, only N-Health's verification team can open them. The reference is only accepted
 * back from the same account.
 */
export function sealUploadRef(url: string, userId: string) {
  const body = Buffer.from(JSON.stringify({ u: url, o: userId })).toString('base64url');
  return 'ref.' + body + '.' + crypto.createHmac('sha256', key()).update('ref|' + body).digest('base64url');
}
export function openUploadRef(ref: string, userId: string): string | null {
  const m = /^ref\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/.exec(String(ref || ''));
  if (!m) return null;
  const want = crypto.createHmac('sha256', key()).update('ref|' + m[1]).digest('base64url');
  if (want.length !== m[2].length || !crypto.timingSafeEqual(Buffer.from(want), Buffer.from(m[2]))) return null;
  try { const v = JSON.parse(Buffer.from(m[1], 'base64url').toString()); return v.o === userId && typeof v.u === 'string' ? v.u : null; } catch { return null; }
}
