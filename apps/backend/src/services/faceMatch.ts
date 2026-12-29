// Front-desk face matching with Didit's 1:1 Face Match API (POST /v3/face-match/).
// The desk officer takes a live photo at check-in; Didit compares it with the face photo taken at registration.
// Each call uses one Didit Face Match credit. Without a Didit API key the desk falls back to comparing by eye.
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { env } from '../config/env';
import { http } from './http';
import { UPLOADS_DIR } from './privateFiles';

export const FACE_MATCH_CONFIGURED = () => !!env.raw.DIDIT_API_KEY;

/** Signed delivery link for a Cloudinary "authenticated" upload (the registry photos are stored that way). */
function cloudinarySigned(url: string) {
  const m = /^(https:\/\/res\.cloudinary\.com\/[^/]+\/image\/authenticated\/)(.+)$/.exec(url);
  if (!m || !env.raw.CLOUDINARY_API_SECRET) return url;
  const toSign = m[2];
  const sig = crypto.createHash('sha1').update(toSign + env.raw.CLOUDINARY_API_SECRET).digest('base64').replace(/\+/g, '-').replace(/\//g, '_').slice(0, 8);
  return `${m[1]}s--${sig}--/${toSign}`;
}

/** Bytes of a stored photo: from the server's disk, or fetched from Cloudinary. */
export async function loadStoredImage(url: string): Promise<{ buf: Buffer; mime: string } | null> {
  const local = /\/uploads\/([A-Za-z0-9_\-./]+)/.exec(url);
  if (local && !url.includes('cloudinary.com')) {
    const file = path.resolve(UPLOADS_DIR, local[1]);
    if (!file.startsWith(UPLOADS_DIR + path.sep) || !fs.existsSync(file)) return null;
    const ext = path.extname(file).slice(1).toLowerCase();
    return { buf: fs.readFileSync(file), mime: ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg' };
  }
  try {
    const r = await http.get(cloudinarySigned(url), { responseType: 'arraybuffer', timeout: 20000 });
    return { buf: Buffer.from(r.data), mime: String(r.headers['content-type'] || 'image/jpeg') };
  } catch { return null; }
}

export interface FaceMatchResult { status: 'Approved' | 'Declined'; score: number | null; warning?: string }

/** Compares a live photo with the reference photo. Throws when Didit cannot be reached or refuses the call. */
export async function matchFaces(live: { buf: Buffer; mime: string }, ref: { buf: Buffer; mime: string }, vendorData?: string): Promise<FaceMatchResult> {
  const form = new FormData();
  form.append('user_image', new Blob([live.buf], { type: live.mime }), 'live.jpg');
  form.append('ref_image', new Blob([ref.buf], { type: ref.mime }), 'reference.jpg');
  form.append('face_match_score_decline_threshold', String(env.raw.DIDIT_FACE_THRESHOLD ?? 55));
  form.append('rotate_image', 'true');
  form.append('save_api_request', 'false'); // patients' faces are not kept at Didit
  if (vendorData) form.append('vendor_data', vendorData);
  const r = await http.post(`${env.raw.DIDIT_BASE_URL}/v3/face-match/`, form, { headers: { 'x-api-key': env.raw.DIDIT_API_KEY! }, timeout: 30000 });
  const fm = r.data?.face_match || {};
  return { status: fm.status === 'Approved' ? 'Approved' : 'Declined', score: typeof fm.score === 'number' ? fm.score : null, warning: fm.warnings?.[0]?.risk };
}
