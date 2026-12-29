// Government side of N-Health.
//  - Desk officers (role DESK_OFFICER) register patients at one public facility, check them in and keep the
//    facility's staff, beds, equipment and stock-outs up to date.
//  - Government officials (role GOVERNMENT) see a read-only console for their state: facility performance, drugs,
//    budget, claims/fraud flags, workforce, beds and equipment, public health, subsidies and emergency response.
//  - Admins see the same console for any state; super admins create government and desk officer accounts.
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import { Request, Response } from 'express';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { prisma } from '../config/prisma';
import { ApiError } from '../utils/ApiError';
import { normalizePhone } from '../services/contactImport';
import { issueOtp, checkOtp } from '../services/otp';
import { sendSms } from '../services/sms';
import { storeFile, parseDataUri } from '../services/storage';
import { invalidateUserState } from '../middleware/auth';

const ci = (v: string) => ({ equals: v, mode: 'insensitive' as const });
const num = (d: Prisma.Decimal | number | null | undefined) => Number(d || 0);
const DAY = 86400000;
const OTP_PURPOSE = 'desk_verify';

export const SERVICES = ['OUTPATIENT', 'ANTENATAL', 'IMMUNISATION', 'DELIVERY', 'ADMISSION', 'EMERGENCY', 'LAB', 'PHARMACY', 'OTHER'] as const;
export const PROGRAMMES = ['FREE_MATERNAL', 'UNDER_FIVE', 'CHRONIC_MEDICINES', 'BHCPF', 'MALARIA', 'OTHER'] as const;

/** Two-letter prefix for patient numbers (KN-1234567 in Kano). */
function stateCode(state: string) {
  const known: Record<string, string> = { kano: 'KN', lagos: 'LA', fct: 'FC', abuja: 'FC', kaduna: 'KD', katsina: 'KT', jigawa: 'JG' };
  return known[state.toLowerCase()] || state.replace(/[^a-z]/gi, '').slice(0, 2).toUpperCase() || 'NG';
}

async function logAction(actorId: string, action: string, targetType: string, targetId: string, detail?: string) {
  await prisma.adminAuditLog.create({ data: { actorId, action, targetType, targetId, detail } });
}

// ============================================================
// Desk officer
// ============================================================

async function deskContext(req: Request) {
  const u = await prisma.user.findUnique({ where: { id: req.user!.userId }, select: { id: true, name: true, deskFacilityId: true } });
  if (!u?.deskFacilityId) throw ApiError.forbidden('Your account is not linked to a facility yet. Ask your N-Health administrator.');
  const facility = await prisma.facilityListing.findUnique({ where: { id: u.deskFacilityId }, select: { id: true, name: true, category: true, state: true, lga: true, address: true } });
  if (!facility) throw ApiError.forbidden('Your facility was not found. Ask your N-Health administrator.');
  return { officer: u, facility, state: facility.state || 'Unknown' };
}

const patientView = (p: any) => ({
  id: p.id, patientNo: p.patientNo, name: p.name, sex: p.sex, dateOfBirth: p.dateOfBirth, phone: p.phone, phoneVerified: !!p.phoneVerifiedAt,
  cardNumber: p.cardNumber, facePhoto: p.facePhoto, kschmaId: p.kschmaId, lga: p.lga, createdAt: p.createdAt,
});

/** GET /api/desk/me - the officer's facility, today's numbers and the facility's resource record. */
export async function deskMe(req: Request, res: Response) {
  const { officer, facility } = await deskContext(req);
  const since = new Date(new Date().setHours(0, 0, 0, 0));
  const [visitsToday, registeredToday, resource, recent] = await Promise.all([
    prisma.facilityVisit.count({ where: { facilityId: facility.id, createdAt: { gte: since } } }),
    prisma.registryPatient.count({ where: { registeredAtId: facility.id, createdAt: { gte: since } } }),
    prisma.facilityResource.findUnique({ where: { facilityId: facility.id } }),
    prisma.facilityVisit.findMany({ where: { facilityId: facility.id }, orderBy: { createdAt: 'desc' }, take: 20, include: { patient: { select: { patientNo: true, name: true } } } }),
  ]);
  res.json({ officer: { id: officer.id, name: officer.name }, facility, visitsToday, registeredToday, resource, recent, services: SERVICES, programmes: PROGRAMMES });
}

/** GET /api/desk/patients?q= - find a patient by phone, patient number, card number or name (within the state). */
export async function deskFindPatients(req: Request, res: Response) {
  const { state } = await deskContext(req);
  const q = String(req.query.q || '').trim();
  if (q.length < 3) return res.json([]);
  const phone = normalizePhone(q);
  const or: any[] = [{ patientNo: q.toUpperCase() }, { cardNumber: q }, { name: { contains: q, mode: 'insensitive' } }];
  if (phone) or.push({ phone });
  const found = await prisma.registryPatient.findMany({ where: { state: ci(state), OR: or }, orderBy: { createdAt: 'desc' }, take: 20 });
  res.json(found.map(patientView));
}

/** POST /api/desk/phone-code { phone } - texts a 6-digit code to confirm the patient's phone number. */
export async function deskSendPhoneCode(req: Request, res: Response) {
  await deskContext(req);
  const phone = normalizePhone(String(req.body?.phone || ''));
  if (!phone) throw ApiError.badRequest('Enter a valid phone number');
  const code = await issueOtp(phone, OTP_PURPOSE, req.user!.userId);
  const sent = await sendSms(phone, `Your N-Health code is ${code}. Give it to the desk officer to confirm your phone. It expires in 10 minutes.`, 'otp');
  res.json({ sent, phone });
}

async function savePhoto(dataUri: unknown, officerId: string) {
  if (!dataUri) return null;
  const { buf, mime } = parseDataUri(String(dataUri));
  if (!/^image\/(jpeg|png|webp)$/.test(mime)) throw ApiError.badRequest('The face photo must be a JPEG, PNG or WebP image');
  if (buf.length > 1024 * 1024) throw ApiError.badRequest('The face photo is too large (max 1 MB)');
  const f = await storeFile(buf, mime, `health/registry/${officerId}`, true);
  return f.url;
}

const registerSchema = z.object({
  name: z.string().trim().min(2).max(120),
  sex: z.enum(['M', 'F']).optional(),
  dateOfBirth: z.string().optional(),
  phone: z.string().optional(),
  code: z.string().optional(),
  cardNumber: z.string().trim().max(40).optional(),
  facePhoto: z.string().optional(),
  kschmaId: z.string().trim().max(40).optional(),
  lga: z.string().trim().max(80).optional(),
});

/** POST /api/desk/patients - registers a patient and issues their patient number. */
export async function deskRegisterPatient(req: Request, res: Response) {
  const { officer, facility, state } = await deskContext(req);
  const d = registerSchema.parse(req.body);
  const phone = d.phone ? normalizePhone(d.phone) : undefined;
  if (d.phone && !phone) throw ApiError.badRequest('Enter a valid phone number');
  if (!phone && !d.cardNumber && !d.facePhoto) throw ApiError.badRequest('Identify the patient by phone number, face photo or card');
  if (phone) {
    const dup = await prisma.registryPatient.findFirst({ where: { phone, state: ci(state) } });
    if (dup) return res.status(409).json({ error: `This phone number is already registered as ${dup.patientNo}.`, patient: patientView(dup) });
  }
  if (d.cardNumber && (await prisma.registryPatient.findUnique({ where: { cardNumber: d.cardNumber } }))) throw ApiError.conflict('This card is already given to another patient');
  let phoneVerifiedAt: Date | null = null;
  if (phone && d.code) {
    if (!(await checkOtp(phone, OTP_PURPOSE, d.code, true))) throw ApiError.badRequest('The phone code is wrong or has expired');
    phoneVerifiedAt = new Date();
  }
  const facePhoto = await savePhoto(d.facePhoto, officer.id);
  const dob = d.dateOfBirth ? new Date(d.dateOfBirth) : null;
  for (let i = 0; i < 5; i++) {
    const patientNo = `${stateCode(state)}-${crypto.randomInt(1000000, 10000000)}`;
    try {
      const p = await prisma.registryPatient.create({
        data: {
          patientNo, name: d.name, sex: d.sex, dateOfBirth: dob && !isNaN(+dob) ? dob : null, phone, phoneVerifiedAt, cardNumber: d.cardNumber || null,
          facePhoto, kschmaId: d.kschmaId || null, state, lga: d.lga || facility.lga, registeredAtId: facility.id, registeredById: officer.id,
        },
      });
      return res.status(201).json(patientView(p));
    } catch (e: any) {
      if (e?.code !== 'P2002' || !String(e?.meta?.target || '').includes('patientNo')) throw e;
    }
  }
  throw new ApiError(500, 'Could not issue a patient number, please try again');
}

const visitSchema = z.object({
  patientId: z.string().uuid(),
  verifiedBy: z.enum(['PHONE_CODE', 'FACE', 'CARD', 'NONE']),
  code: z.string().optional(),
  cardNumber: z.string().optional(),
  service: z.enum(SERVICES),
  programme: z.enum(PROGRAMMES).optional(),
  kschmaCovered: z.boolean().optional(),
  diagnosis: z.string().trim().max(200).optional(),
  drugs: z.array(z.object({ name: z.string().trim().min(1).max(80), qty: z.number().int().min(1).max(10000) })).max(30).optional(),
  cost: z.number().min(0).max(100_000_000).optional(),
});

/** POST /api/desk/visits - checks a patient in. How they were identified is recorded and drives the fraud flags. */
export async function deskCheckIn(req: Request, res: Response) {
  const { officer, facility, state } = await deskContext(req);
  const d = visitSchema.parse(req.body);
  const p = await prisma.registryPatient.findFirst({ where: { id: d.patientId, state: ci(state) } });
  if (!p) throw ApiError.notFound('Patient not found');
  if (d.verifiedBy === 'PHONE_CODE') {
    if (!p.phone) throw ApiError.badRequest('This patient has no phone number on record');
    if (!d.code || !(await checkOtp(p.phone, OTP_PURPOSE, d.code, true))) throw ApiError.badRequest('The phone code is wrong or has expired');
  }
  if (d.verifiedBy === 'CARD' && (!p.cardNumber || p.cardNumber !== String(d.cardNumber || '').trim())) throw ApiError.badRequest('The card number does not match this patient');
  if (d.verifiedBy === 'FACE' && !p.facePhoto) throw ApiError.badRequest('This patient has no face photo on record');
  if (d.kschmaCovered && !p.kschmaId) throw ApiError.badRequest('Add the patient\'s KSCHMA number before marking the visit as covered');
  const v = await prisma.facilityVisit.create({
    data: {
      patientId: p.id, facilityId: facility.id, state, lga: facility.lga, deskOfficerId: officer.id, verifiedBy: d.verifiedBy, service: d.service,
      programme: d.programme || null, kschmaCovered: !!d.kschmaCovered, diagnosis: d.diagnosis || null, drugs: d.drugs?.length ? d.drugs : undefined, cost: d.cost || 0,
    },
  });
  res.status(201).json(v);
}

const resourceSchema = z.object({
  staffTotal: z.number().int().min(0).max(100000), staffOnDuty: z.number().int().min(0).max(100000),
  doctors: z.number().int().min(0).max(100000), nurses: z.number().int().min(0).max(100000),
  bedsTotal: z.number().int().min(0).max(100000), bedsOccupied: z.number().int().min(0).max(100000),
  equipmentTotal: z.number().int().min(0).max(100000), equipmentWorking: z.number().int().min(0).max(100000),
  drugsOutOfStock: z.array(z.string().trim().min(1).max(80)).max(100),
}).refine((r) => r.staffOnDuty <= r.staffTotal && r.bedsOccupied <= r.bedsTotal && r.equipmentWorking <= r.equipmentTotal, { message: 'On duty, occupied and working cannot be more than the totals' });

/** PUT /api/desk/resources - staff, beds, equipment and stock-outs at the facility. */
export async function deskSaveResources(req: Request, res: Response) {
  const { officer, facility, state } = await deskContext(req);
  const d = resourceSchema.parse(req.body);
  const data = { ...d, state, lga: facility.lga, updatedById: officer.id };
  const r = await prisma.facilityResource.upsert({ where: { facilityId: facility.id }, create: { facilityId: facility.id, ...data }, update: data });
  res.json(r);
}

// ============================================================
// Government console
// ============================================================

/** Government officials always see their own state; admins pick one (default Kano). */
async function govState(req: Request) {
  if (req.user!.role === 'GOVERNMENT') {
    const u = await prisma.user.findUnique({ where: { id: req.user!.userId }, select: { govState: true } });
    if (!u?.govState) throw ApiError.forbidden('Your account has no state assigned yet. Ask your N-Health administrator.');
    return u.govState;
  }
  return String(req.query.state || 'Kano').trim() || 'Kano';
}

const median = (xs: number[]) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); const m = Math.floor(s.length / 2); return Math.round(s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2); };

/** GET /api/gov/overview?state=&days=30 - every dashboard of the console in one call. */
export async function govOverview(req: Request, res: Response) {
  const state = await govState(req);
  const days = Math.min(Math.max(Number(req.query.days) || 30, 1), 366);
  const since = new Date(Date.now() - days * DAY);
  const week = new Date(Date.now() - 7 * DAY);
  const year = Number(req.query.year) || new Date().getFullYear();

  const [visits, patientsTotal, patientsNew, resources, publicFacilities, deskOfficers, budget, emergencies, ambulances, ers] = await Promise.all([
    prisma.facilityVisit.findMany({ where: { state: ci(state), createdAt: { gte: since } }, select: { id: true, patientId: true, facilityId: true, lga: true, verifiedBy: true, service: true, programme: true, kschmaCovered: true, drugs: true, cost: true, createdAt: true }, take: 50000, orderBy: { createdAt: 'desc' } }),
    prisma.registryPatient.count({ where: { state: ci(state) } }),
    prisma.registryPatient.count({ where: { state: ci(state), createdAt: { gte: since } } }),
    prisma.facilityResource.findMany({ where: { state: ci(state) } }),
    prisma.facilityListing.count({ where: { state: ci(state), hidden: false, OR: [{ ownership: { contains: 'public', mode: 'insensitive' } }, { ownershipType: { contains: 'public', mode: 'insensitive' } }, { ownership: { contains: 'government', mode: 'insensitive' } }] } }),
    prisma.user.findMany({ where: { role: 'DESK_OFFICER', isActive: true, deskFacilityId: { not: null } }, select: { deskFacilityId: true } }),
    prisma.healthBudgetLine.findMany({ where: { state: ci(state), year }, orderBy: [{ category: 'asc' }, { name: 'asc' }] }),
    prisma.emergencyRequest.findMany({ where: { requestedAt: { gte: since }, patient: { state: ci(state) } }, select: { status: true, requestedAt: true, acceptedAt: true, arrivedAt: true, completedAt: true, type: true } }),
    prisma.ambulanceProfile.findMany({ where: { state: ci(state) }, select: { id: true, vehicleNumber: true, operatorName: true, vehicleType: true, phone: true, isAvailable: true, lastLocationAt: true, lga: true, ward: true, baseFacilityId: true, baseInstitutionId: true } }),
    prisma.institutionProfile.findMany({ where: { state: ci(state), emergencyCare: true }, select: { name: true, erOpen: true, bedsAvailable: true, bedsTotal: true, erDoctorsOnDuty: true, erNursesOnDuty: true, erUpdatedAt: true } }),
  ]);

  // Facilities with a desk officer, visits or a resource record are "live".
  const facilityIds = new Set<string>([...visits.map((v) => v.facilityId), ...resources.map((r) => r.facilityId)]);
  const facilityRows = facilityIds.size ? await prisma.facilityListing.findMany({ where: { id: { in: [...facilityIds] } }, select: { id: true, name: true, category: true, lga: true, state: true } }) : [];
  const officerSet = new Set(deskOfficers.map((d) => d.deskFacilityId!));
  const resById = new Map(resources.map((r) => [r.facilityId, r]));

  const perFacility = new Map<string, { visits: number; verified: number; lastVisit: Date | null; week: number; cost: number }>();
  for (const v of visits) {
    const f = perFacility.get(v.facilityId) || { visits: 0, verified: 0, lastVisit: null, week: 0, cost: 0 };
    f.visits++; if (v.verifiedBy !== 'NONE') f.verified++; if (!f.lastVisit || v.createdAt > f.lastVisit) f.lastVisit = v.createdAt;
    if (v.createdAt >= week) f.week++; f.cost += num(v.cost);
    perFacility.set(v.facilityId, f);
  }
  const facilities = facilityRows.map((f) => {
    const s = perFacility.get(f.id) || { visits: 0, verified: 0, lastVisit: null, week: 0, cost: 0 };
    const r = resById.get(f.id);
    const verifiedPct = s.visits ? Math.round((s.verified / s.visits) * 100) : null;
    const perStaff = r?.staffTotal ? Math.round((s.visits / r.staffTotal) * 10) / 10 : null;
    // Simple, explainable score: activity, verification, staff on duty, beds in use, working equipment, no stock-outs.
    const parts = [
      s.week > 0 ? 1 : 0,
      verifiedPct == null ? 0 : verifiedPct / 100,
      r?.staffTotal ? r.staffOnDuty / r.staffTotal : 0,
      r?.equipmentTotal ? r.equipmentWorking / r.equipmentTotal : 0,
      r ? (r.drugsOutOfStock.length === 0 ? 1 : Math.max(0, 1 - r.drugsOutOfStock.length / 10)) : 0,
    ];
    const score = Math.round((parts.reduce((a, b) => a + b, 0) / parts.length) * 100);
    return {
      id: f.id, name: f.name, category: f.category, lga: f.lga, hasDeskOfficer: officerSet.has(f.id), visits: s.visits, visitsLast7Days: s.week, verifiedPct, lastVisit: s.lastVisit,
      staffTotal: r?.staffTotal ?? null, staffOnDuty: r?.staffOnDuty ?? null, patientsPerStaff: perStaff,
      bedsTotal: r?.bedsTotal ?? null, bedsOccupied: r?.bedsOccupied ?? null, equipmentTotal: r?.equipmentTotal ?? null, equipmentWorking: r?.equipmentWorking ?? null,
      stockOuts: r?.drugsOutOfStock ?? [], cost: s.cost, score, resourcesUpdatedAt: r?.updatedAt ?? null,
    };
  }).sort((a, b) => b.score - a.score || b.visits - a.visits);

  // Drugs: what was dispensed, and what is out of stock where.
  const dispensed = new Map<string, number>();
  for (const v of visits) for (const d of (Array.isArray(v.drugs) ? (v.drugs as any[]) : [])) { const k = String(d?.name || '').trim(); if (k) dispensed.set(k, (dispensed.get(k) || 0) + (Number(d?.qty) || 0)); }
  const stockOuts = new Map<string, number>();
  for (const r of resources) for (const n of r.drugsOutOfStock) stockOuts.set(n, (stockOuts.get(n) || 0) + 1);
  const top = (m: Map<string, number>, n = 15) => [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([name, count]) => ({ name, count }));

  // Workforce, beds and equipment.
  const sum = (k: keyof typeof resources[number]) => resources.reduce((a, r) => a + (Number(r[k]) || 0), 0);
  const workforce = { staffTotal: sum('staffTotal'), staffOnDuty: sum('staffOnDuty'), doctors: sum('doctors'), nurses: sum('nurses') };
  const assets = { bedsTotal: sum('bedsTotal'), bedsOccupied: sum('bedsOccupied'), equipmentTotal: sum('equipmentTotal'), equipmentWorking: sum('equipmentWorking') };

  // Public health and subsidies.
  const count = (key: 'service' | 'lga' | 'programme') => { const m = new Map<string, number>(); for (const v of visits) { const k = (v as any)[key]; if (k) m.set(k, (m.get(k) || 0) + 1); } return top(m, 50); };
  const subsidies = new Map<string, { programme: string; visits: number; cost: number }>();
  for (const v of visits) if (v.programme) { const s = subsidies.get(v.programme) || { programme: v.programme, visits: 0, cost: 0 }; s.visits++; s.cost += num(v.cost); subsidies.set(v.programme, s); }

  // Fraud and leakage flags.
  const unverified = visits.filter((v) => v.verifiedBy === 'NONE');
  const sameDay = new Map<string, Set<string>>();
  for (const v of visits) { const k = v.patientId + '|' + v.createdAt.toISOString().slice(0, 10); const s = sameDay.get(k) || new Set(); s.add(v.facilityId); sameDay.set(k, s); }
  const multiFacilityDays = [...sameDay.values()].filter((s) => s.size > 1).length;
  const flags = {
    unverifiedVisits: unverified.length,
    unverifiedKschmaVisits: unverified.filter((v) => v.kschmaCovered).length,
    lowVerificationFacilities: facilities.filter((f) => f.visits >= 10 && (f.verifiedPct ?? 0) < 70).map((f) => ({ id: f.id, name: f.name, verifiedPct: f.verifiedPct })),
    silentFacilities: facilities.filter((f) => f.hasDeskOfficer && f.visitsLast7Days === 0).map((f) => ({ id: f.id, name: f.name, lastVisit: f.lastVisit })),
    sameDayAtSeveralFacilities: multiFacilityDays,
    facilitiesWithStockOuts: resources.filter((r) => r.drugsOutOfStock.length).length,
    staleResourceRecords: resources.filter((r) => r.updatedAt < week).length,
  };

  // Emergency and ambulance.
  const mins = (a: Date | null, b: Date | null) => (a && b ? (b.getTime() - a.getTime()) / 60000 : null);
  const emergency = {
    requests: emergencies.length,
    completed: emergencies.filter((e) => e.status === 'COMPLETED').length,
    cancelled: emergencies.filter((e) => e.status === 'CANCELLED').length,
    open: emergencies.filter((e) => ['REQUESTED', 'ACCEPTED', 'EN_ROUTE'].includes(e.status)).length,
    medianMinutesToAccept: median(emergencies.map((e) => mins(e.requestedAt, e.acceptedAt)).filter((x): x is number => x != null && x >= 0)),
    medianMinutesToArrive: median(emergencies.map((e) => mins(e.requestedAt, e.arrivedAt)).filter((x): x is number => x != null && x >= 0)),
    byType: (() => { const m = new Map<string, number>(); for (const e of emergencies) m.set(e.type, (m.get(e.type) || 0) + 1); return top(m, 10); })(),
    ambulances: {
      total: ambulances.length, available: ambulances.filter((a) => a.isAvailable).length, activeLast24h: ambulances.filter((a) => a.lastLocationAt && a.lastLocationAt > new Date(Date.now() - DAY)).length,
      byLga: (() => { const m = new Map<string, number>(); for (const a of ambulances) m.set(a.lga || 'LGA not set', (m.get(a.lga || 'LGA not set') || 0) + 1); return top(m, 50); })(),
      list: await ambulanceList(ambulances),
      // ambulances with no state yet: only admins can see and tag them
      untagged: req.user!.role === 'ADMIN' ? await prisma.ambulanceProfile.count({ where: { OR: [{ state: null }, { state: '' }] } }) : null,
    },
    emergencyRooms: { total: ers.length, open: ers.filter((e) => e.erOpen).length, bedsAvailable: ers.reduce((a, e) => a + e.bedsAvailable, 0), doctorsOnDuty: ers.reduce((a, e) => a + e.erDoctorsOnDuty, 0), nursesOnDuty: ers.reduce((a, e) => a + e.erNursesOnDuty, 0), list: ers },
  };

  const budgetTotals = { allocated: budget.reduce((a, b) => a + num(b.allocated), 0), released: budget.reduce((a, b) => a + num(b.released), 0), spent: budget.reduce((a, b) => a + num(b.spent), 0) };

  res.json({
    state, days, year,
    totals: {
      patientsRegistered: patientsTotal, patientsNew, visits: visits.length,
      verifiedPct: visits.length ? Math.round(((visits.length - unverified.length) / visits.length) * 100) : null,
      kschmaVisits: visits.filter((v) => v.kschmaCovered).length,
      facilitiesLive: facilities.length, publicFacilities, deskOfficers: facilities.filter((f) => f.hasDeskOfficer).length,
      visitCost: visits.reduce((a, v) => a + num(v.cost), 0),
    },
    facilities,
    drugs: { dispensed: top(dispensed), stockOuts: top(stockOuts) },
    workforce: { ...workforce, patientsPerStaff: workforce.staffTotal ? Math.round((visits.length / workforce.staffTotal) * 10) / 10 : null },
    assets,
    publicHealth: { byService: count('service'), byLga: count('lga') },
    subsidies: [...subsidies.values()].sort((a, b) => b.cost - a.cost),
    budget: { lines: budget.map((b) => ({ ...b, allocated: num(b.allocated), released: num(b.released), spent: num(b.spent) })), totals: budgetTotals, releaseRatePct: budgetTotals.allocated ? Math.round((budgetTotals.released / budgetTotals.allocated) * 1000) / 10 : null },
    flags, emergency,
  });
}

const budgetSchema = z.object({
  year: z.number().int().min(2000).max(2100),
  name: z.string().trim().min(2).max(160),
  category: z.enum(['RECURRENT', 'CAPITAL', 'PROGRAMME']).optional(),
  allocated: z.number().min(0), released: z.number().min(0), spent: z.number().min(0),
});

/** POST /api/gov/budget - add a budget line for the state. */
export async function govAddBudget(req: Request, res: Response) {
  const state = await govState(req);
  const d = budgetSchema.parse(req.body);
  const line = await prisma.healthBudgetLine.create({ data: { ...d, state, createdById: req.user!.userId } });
  await logAction(req.user!.userId, 'GOV_BUDGET_ADD', 'HealthBudgetLine', line.id, `${state} ${d.year} ${d.name}`);
  res.status(201).json(line);
}

/** PATCH /api/gov/budget/:id - update allocated/released/spent. */
export async function govUpdateBudget(req: Request, res: Response) {
  const state = await govState(req);
  const line = await prisma.healthBudgetLine.findFirst({ where: { id: req.params.id, state: ci(state) } });
  if (!line) throw ApiError.notFound('Budget line not found');
  const d = budgetSchema.partial().parse(req.body);
  const updated = await prisma.healthBudgetLine.update({ where: { id: line.id }, data: d });
  await logAction(req.user!.userId, 'GOV_BUDGET_UPDATE', 'HealthBudgetLine', line.id, JSON.stringify(d));
  res.json(updated);
}

/** DELETE /api/gov/budget/:id */
export async function govDeleteBudget(req: Request, res: Response) {
  const state = await govState(req);
  const line = await prisma.healthBudgetLine.findFirst({ where: { id: req.params.id, state: ci(state) } });
  if (!line) throw ApiError.notFound('Budget line not found');
  await prisma.healthBudgetLine.delete({ where: { id: line.id } });
  await logAction(req.user!.userId, 'GOV_BUDGET_DELETE', 'HealthBudgetLine', line.id, line.name);
  res.json({ ok: true });
}

// ============================================================
// Accounts (super admin)
// ============================================================

/** GET /api/gov/accounts - government and desk officer accounts. */
export async function listGovAccounts(_req: Request, res: Response) {
  const users = await prisma.user.findMany({ where: { role: { in: ['GOVERNMENT', 'DESK_OFFICER'] }, deletedAt: null }, select: { id: true, name: true, email: true, phone: true, role: true, govState: true, deskFacilityId: true, isActive: true, createdAt: true }, orderBy: { createdAt: 'desc' } });
  const fids = users.map((u) => u.deskFacilityId).filter(Boolean) as string[];
  const fac = fids.length ? await prisma.facilityListing.findMany({ where: { id: { in: fids } }, select: { id: true, name: true, lga: true, state: true } }) : [];
  const byId = new Map(fac.map((f) => [f.id, f]));
  res.json(users.map((u) => ({ ...u, facility: u.deskFacilityId ? byId.get(u.deskFacilityId) || null : null })));
}

const accountSchema = z.object({
  kind: z.enum(['GOVERNMENT', 'DESK_OFFICER']),
  name: z.string().trim().min(2).max(120),
  email: z.string().email(),
  phone: z.string().optional(),
  password: z.string().min(10, 'Password must be at least 10 characters'),
  govState: z.string().trim().min(2).max(60).optional(),
  facilityId: z.string().uuid().optional(),
});

/** POST /api/gov/accounts - create a government official (with a state) or a desk officer (with a facility). */
export async function createGovAccount(req: Request, res: Response) {
  const d = accountSchema.parse(req.body);
  const email = d.email.toLowerCase();
  if (await prisma.user.findUnique({ where: { email } })) throw ApiError.conflict('An account with this email already exists');
  let facility: { id: string; name: string; state: string | null } | null = null;
  if (d.kind === 'GOVERNMENT' && !d.govState) throw ApiError.badRequest('Choose the state this official will see');
  if (d.kind === 'DESK_OFFICER') {
    if (!d.facilityId) throw ApiError.badRequest('Choose the facility this desk officer works at');
    facility = await prisma.facilityListing.findUnique({ where: { id: d.facilityId }, select: { id: true, name: true, state: true } });
    if (!facility) throw ApiError.notFound('Facility not found');
  }
  const u = await prisma.user.create({
    data: {
      email, name: d.name, phone: d.phone, role: d.kind, passwordHash: await bcrypt.hash(d.password, 12), emailVerifiedAt: new Date(),
      govState: d.kind === 'GOVERNMENT' ? d.govState : null, deskFacilityId: facility?.id || null,
    },
    select: { id: true, name: true, email: true, role: true, govState: true, deskFacilityId: true },
  });
  await logAction(req.user!.userId, 'CREATE_GOV_ACCOUNT', 'User', u.id, `${d.kind} ${email} ${d.govState || facility?.name || ''}`);
  res.status(201).json(u);
}

/** PATCH /api/gov/accounts/:id { isActive?, govState?, facilityId? } */
export async function updateGovAccount(req: Request, res: Response) {
  const d = z.object({ isActive: z.boolean().optional(), govState: z.string().trim().min(2).max(60).optional(), facilityId: z.string().uuid().optional() }).parse(req.body);
  const u = await prisma.user.findUnique({ where: { id: req.params.id } });
  if (!u || !['GOVERNMENT', 'DESK_OFFICER'].includes(u.role)) throw ApiError.notFound('Account not found');
  const data: any = {};
  if (d.isActive !== undefined) { data.isActive = d.isActive; if (!d.isActive) data.tokenVersion = { increment: 1 }; }
  if (d.govState && u.role === 'GOVERNMENT') data.govState = d.govState;
  if (d.facilityId && u.role === 'DESK_OFFICER') {
    if (!(await prisma.facilityListing.findUnique({ where: { id: d.facilityId } }))) throw ApiError.notFound('Facility not found');
    data.deskFacilityId = d.facilityId;
  }
  const updated = await prisma.user.update({ where: { id: u.id }, data, select: { id: true, isActive: true, govState: true, deskFacilityId: true } });
  invalidateUserState(u.id);
  await logAction(req.user!.userId, 'UPDATE_GOV_ACCOUNT', 'User', u.id, JSON.stringify(d));
  res.json(updated);
}

/** GET /api/gov/facility-search?q=&state= - pick a facility for a desk officer. */
export async function searchFacilities(req: Request, res: Response) {
  const q = String(req.query.q || '').trim();
  if (q.length < 2) return res.json([]);
  const where: any = { hidden: false, name: { contains: q, mode: 'insensitive' } };
  if (req.user!.role === 'GOVERNMENT') where.state = ci(await govState(req));
  else if (req.query.state) where.state = ci(String(req.query.state));
  res.json(await prisma.facilityListing.findMany({ where, select: { id: true, name: true, category: true, lga: true, state: true }, take: 20, orderBy: { name: 'asc' } }));
}

// ============================================================
// Ambulance home bases
// ============================================================

/** Adds the base facility / institution names to ambulance rows. */
async function ambulanceList(rows: { baseFacilityId: string | null; baseInstitutionId: string | null; [k: string]: any }[]) {
  const fids = [...new Set(rows.map((r) => r.baseFacilityId).filter(Boolean))] as string[];
  const iids = [...new Set(rows.map((r) => r.baseInstitutionId).filter(Boolean))] as string[];
  const [fac, inst] = await Promise.all([
    fids.length ? prisma.facilityListing.findMany({ where: { id: { in: fids } }, select: { id: true, name: true } }) : Promise.resolve([] as { id: string; name: string }[]),
    iids.length ? prisma.institutionProfile.findMany({ where: { id: { in: iids } }, select: { id: true, name: true } }) : Promise.resolve([] as { id: string; name: string }[]),
  ]);
  const f = new Map<string, string>(fac.map((x) => [x.id, x.name] as [string, string])), i = new Map<string, string>(inst.map((x) => [x.id, x.name] as [string, string]));
  return rows.map((r) => ({ ...r, baseFacility: r.baseFacilityId ? f.get(r.baseFacilityId) || null : null, baseInstitution: r.baseInstitutionId ? i.get(r.baseInstitutionId) || null : null }));
}

const AMB_SELECT = { id: true, vehicleNumber: true, operatorName: true, vehicleType: true, phone: true, isAvailable: true, lastLocationAt: true, state: true, lga: true, ward: true, baseFacilityId: true, baseInstitutionId: true, baseTaggedAt: true } as const;

/** GET /api/gov/ambulances?state=&untagged=1 - ambulances in a state; admins can also list those with no state. */
export async function govAmbulances(req: Request, res: Response) {
  const untagged = req.query.untagged === '1' && req.user!.role === 'ADMIN';
  const where: any = untagged ? { OR: [{ state: null }, { state: '' }] } : { state: ci(await govState(req)) };
  const rows = await prisma.ambulanceProfile.findMany({ where, select: AMB_SELECT, orderBy: [{ lga: 'asc' }, { vehicleNumber: 'asc' }], take: 500 });
  res.json(await ambulanceList(rows));
}

const tagSchema = z.object({
  state: z.string().trim().min(2).max(60).optional(),
  lga: z.string().trim().max(80).optional(),
  ward: z.string().trim().max(80).optional(),
  facilityId: z.string().uuid().nullable().optional(),
  institutionId: z.string().uuid().nullable().optional(),
});

/**
 * PATCH /api/gov/ambulances/:id - tag an ambulance's home base: a facility, an institution, or an LGA and ward.
 * A facility or institution fills in state and LGA (and ward) from its own record. Officials can only tag
 * ambulances in their own state, and cannot move them to another state.
 */
export async function govTagAmbulance(req: Request, res: Response) {
  const d = tagSchema.parse(req.body);
  const amb = await prisma.ambulanceProfile.findUnique({ where: { id: req.params.id } });
  if (!amb) throw ApiError.notFound('Ambulance not found');
  const isGov = req.user!.role === 'GOVERNMENT';
  const mine = isGov ? await govState(req) : null;
  if (isGov && (amb.state || '').toLowerCase() !== mine!.toLowerCase()) throw ApiError.notFound('Ambulance not found');

  const data: any = { baseTaggedById: req.user!.userId, baseTaggedAt: new Date() };
  if (d.state !== undefined) data.state = d.state;
  if (d.lga !== undefined) data.lga = d.lga || null;
  if (d.ward !== undefined) data.ward = d.ward || null;
  if (d.facilityId !== undefined) {
    data.baseFacilityId = d.facilityId;
    if (d.facilityId) {
      const f = await prisma.facilityListing.findUnique({ where: { id: d.facilityId }, select: { state: true, lga: true, ward: true } });
      if (!f) throw ApiError.notFound('Facility not found');
      if (f.state) data.state = f.state; if (f.lga) data.lga = f.lga; if (f.ward && d.ward === undefined) data.ward = f.ward;
    }
  }
  if (d.institutionId !== undefined) {
    data.baseInstitutionId = d.institutionId;
    if (d.institutionId) {
      const i = await prisma.institutionProfile.findUnique({ where: { id: d.institutionId }, select: { state: true } });
      if (!i) throw ApiError.notFound('Institution not found');
      if (i.state) data.state = i.state;
    }
  }
  if (isGov && data.state && String(data.state).toLowerCase() !== mine!.toLowerCase()) throw ApiError.badRequest(`You can only tag ambulances to bases in ${mine} State`);
  const updated = await prisma.ambulanceProfile.update({ where: { id: amb.id }, data, select: AMB_SELECT });
  await logAction(req.user!.userId, 'TAG_AMBULANCE', 'AmbulanceProfile', amb.id, JSON.stringify(d));
  res.json((await ambulanceList([updated]))[0]);
}

/** GET /api/gov/institution-search?q= - hospitals on N-Health, to tag an ambulance base. */
export async function searchInstitutions(req: Request, res: Response) {
  const q = String(req.query.q || '').trim();
  if (q.length < 2) return res.json([]);
  const where: any = { name: { contains: q, mode: 'insensitive' } };
  if (req.user!.role === 'GOVERNMENT') where.state = ci(await govState(req));
  else if (req.query.state) where.state = ci(String(req.query.state));
  res.json(await prisma.institutionProfile.findMany({ where, select: { id: true, name: true, city: true, state: true }, take: 20, orderBy: { name: 'asc' } }));
}
