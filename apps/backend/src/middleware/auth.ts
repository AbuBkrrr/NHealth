import { Request, Response, NextFunction } from 'express';
import { verifyToken, extractBearerToken } from '@nhealth/shared-utils';
import { ApiError } from '../utils/ApiError';
import { env } from '../config/env';
import { prisma } from '../config/prisma';
import type { Role } from '@nhealth/shared-types';

/**
 * Extend Express's Request type with the authenticated user's identity.
 */
declare global {
  namespace Express {
    interface Request {
      user?: { userId: string; role: Role; isSuperAdmin: boolean };
      rawBody?: string;
    }
  }
}

// Short-lived cache of account state so revocation (logout-all, password reset, suspension)
// takes effect within seconds without a DB hit on every request.
const stateCache = new Map<string, { tv: number; active: boolean; needsEmail: boolean; at: number }>();
const TTL = 15_000;
export function invalidateUserState(userId: string) { stateCache.delete(userId); }

async function accountState(userId: string) {
  const c = stateCache.get(userId);
  if (c && Date.now() - c.at < TTL) return c;
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { tokenVersion: true, isActive: true, deletedAt: true, emailVerifyRequired: true, emailVerifiedAt: true } });
  const s = { tv: u?.tokenVersion ?? -1, active: !!u && u.isActive && !u.deletedAt, needsEmail: !!u?.emailVerifyRequired && !u.emailVerifiedAt, at: Date.now() };
  stateCache.set(userId, s);
  if (stateCache.size > 50_000) stateCache.clear();
  return s;
}

/**
 * Requires a valid JWT in the Authorization header. Attaches req.user.
 * Rejects tokens of deactivated/deleted accounts and tokens older than the user's tokenVersion.
 * @throws ApiError with status 401 if token is missing or invalid
 */
/**
 * New accounts must confirm their email before using N-Health. Until then only these work: signing in/out,
 * the confirmation itself, the account screen, support - and emergencies, which never wait.
 */
const UNVERIFIED_OK = [/^\/api\/auth\//, /^\/api\/patient\/emergency/, /^\/api\/emergency/, /^\/api\/support/, /^\/api\/notifications/, /^\/api\/config/];

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const token = extractBearerToken(req.headers.authorization);
  if (!token) return next(ApiError.unauthorized('Missing or malformed Authorization header'));
  let payload: any;
  try {
    payload = verifyToken(token, env.jwtSecret);
  } catch {
    return next(ApiError.unauthorized('Invalid or expired token'));
  }
  accountState(payload.userId).then((s) => {
    if (!s.active) return next(ApiError.unauthorized('Account is not active'));
    if ((payload.tv ?? 0) !== s.tv) return next(ApiError.unauthorized('Session expired - please sign in again'));
    req.user = { userId: payload.userId, role: payload.role as Role, isSuperAdmin: !!payload.isSuperAdmin };
    const url = (req.originalUrl || req.url || '').split('?')[0];
    if (s.needsEmail && !UNVERIFIED_OK.some((r) => r.test(url))) {
      res.status(403).json({ error: 'Please confirm your email address first. We sent a code to your inbox.', code: 'EMAIL_UNVERIFIED' });
      return;
    }
    next();
  }).catch(next);
}

/** Like requireAuth, but lets signed-out visitors through (req.user stays undefined). A bad token is treated as signed out. */
export function optionalAuth(req: Request, res: Response, next: NextFunction): void {
  if (!extractBearerToken(req.headers.authorization)) return next();
  requireAuth(req, res, (err?: any) => { if (err) delete (req as any).user; next(); });
  // (an unconfirmed account on an optional-auth route is answered by requireAuth with the 403 above)
}

/**
 * Restricts a route to one or more roles. Use after requireAuth.
 * @param roles - Allowed role strings
 * @throws ApiError with status 403 if user role is not allowed
 */
export function requireRole(...roles: string[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) return next(ApiError.unauthorized());
    if (!roles.includes(req.user.role)) return next(ApiError.forbidden(`Requires role: ${roles.join(' or ')}`));
    next();
  };
}

/**
 * Restricts a route to super admins only. Use after requireAuth + requireRole('ADMIN').
 * @throws ApiError with status 403 if user is not a super admin
 */
export function requireSuperAdmin(req: Request, _res: Response, next: NextFunction): void {
  if (!req.user) return next(ApiError.unauthorized());
  if (!req.user.isSuperAdmin) return next(ApiError.forbidden('Requires super admin access'));
  next();
}

/** Patient contact details that providers only see once verified (they can view requests before that, but not act on them). */
const PATIENT_CONTACT_KEYS = new Set(['phone', 'email', 'address', 'emergencyContact', 'emergencyPhone', 'contactPhone', 'patientPhone', 'whatsapp',
  'deliveryAddress', 'pickupAddress', 'dropoffAddress', 'destinationAddress', 'lat', 'lng', 'latitude', 'longitude', 'pickupLat', 'pickupLng',
  'deliveryLat', 'deliveryLng', 'dropoffLat', 'dropoffLng', 'currentLat', 'currentLng']);
/** Health details providers only get when the patient shares them (Request health records). */
const PATIENT_RECORD_KEYS = new Set([...PATIENT_CONTACT_KEYS, 'dateOfBirth', 'bloodType', 'genotype', 'allergies', 'nhisNumber', 'height', 'weight', 'emergencyCardToken']);
function redactContact(v: any, keys: Set<string> = PATIENT_CONTACT_KEYS, label = 'Hidden until you are verified'): any {
  if (Array.isArray(v)) return v.map((x) => redactContact(x, keys, label));
  if (!v || typeof v !== 'object' || Object.getPrototypeOf(v) !== Object.prototype) return v; // dates, decimals etc. untouched
  const out: any = {};
  for (const [k, x] of Object.entries(v)) out[k] = keys.has(k) && x != null ? (typeof x === 'string' ? label : null) : redactContact(x, keys, label);
  return out;
}
/** Non-emergency provider screens: patients' contact details and health details are never sent; the patient shares them on request. */
export function hidePatientDetails(_req: Request, res: Response, next: NextFunction): void {
  const json = res.json.bind(res);
  res.json = (body: any) => json(redactContact(body, PATIENT_RECORD_KEYS, 'Ask the patient: Request health records'));
  next();
}
/** For unverified providers, removes patients' phone numbers, emails, addresses and locations from what this route returns. */
export function hidePatientContactUnlessVerified(req: Request, res: Response, next: NextFunction): void {
  if (!req.user) return next(ApiError.unauthorized());
  const enforce = process.env.REQUIRE_PROVIDER_VERIFICATION ? process.env.REQUIRE_PROVIDER_VERIFICATION === '1' : env.nodeEnv === 'production';
  if (!enforce) return next();
  prisma.user.findUnique({ where: { id: req.user.userId }, select: { verificationStatus: true } }).then((u) => {
    if (u?.verificationStatus !== 'VERIFIED') { const json = res.json.bind(res); res.json = (body: any) => json(redactContact(body)); }
    next();
  }).catch(next);
}

/** Blocks provider actions until an admin has verified the provider's licence documents. */
export function requireVerifiedProvider(req: Request, _res: Response, next: NextFunction): void {
  if (!req.user) return next(ApiError.unauthorized());
  const enforce = process.env.REQUIRE_PROVIDER_VERIFICATION ? process.env.REQUIRE_PROVIDER_VERIFICATION === '1' : env.nodeEnv === 'production';
  if (!enforce) return next();
  prisma.user.findUnique({ where: { id: req.user.userId }, select: { verificationStatus: true } }).then((u) => {
    if (u?.verificationStatus !== 'VERIFIED') return next(ApiError.forbidden('Complete your profile to receive and accept patient requests: add your licence number in Profile and verify your ID in Profile → Verification.'));
    next();
  }).catch(next);
}
