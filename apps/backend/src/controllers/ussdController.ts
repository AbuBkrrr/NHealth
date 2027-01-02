// USSD emergency line: dial the N-Health code on any phone, no data or smartphone needed.
//
// Works with Africa's Talking (and any gateway with the same callback): it POSTs sessionId, serviceCode,
// phoneNumber and text (every answer so far joined by '*') and shows our reply. A reply starting "CON "
// waits for another answer; "END " closes the session.
//
//   1 Ambulance  -> pick LGA -> alert the ambulances based there (first crew to accept calls back) or just get numbers
//   2 Open emergency rooms -> pick LGA -> hospitals with an open emergency room, then other hospitals, with phones
//   3 Emergency numbers -> the state's numbers set by a super admin, and the national line
//   4 Change state
import { Request, Response } from 'express';
import { prisma } from '../config/prisma';
import { env } from '../config/env';
import { sendSms } from '../services/sms';
import { notify } from '../services/notify';
import { normalisePhone } from '../services/whatsapp';
import { ApiError } from '../utils/ApiError';

const ci = (v: string) => ({ equals: v, mode: 'insensitive' as const });
const PAGE = 7; // items per screen; 8 = more, 0 = back
const ALERT_REUSE_MS = 10 * 60_000; // the same phone within 10 minutes reuses its alert (no second round of alerts)

export const STATES = ['Abia', 'Adamawa', 'Akwa Ibom', 'Anambra', 'Bauchi', 'Bayelsa', 'Benue', 'Borno', 'Cross River', 'Delta', 'Ebonyi', 'Edo', 'Ekiti', 'Enugu', 'FCT', 'Gombe', 'Imo', 'Jigawa', 'Kaduna', 'Kano', 'Katsina', 'Kebbi', 'Kogi', 'Kwara', 'Lagos', 'Nasarawa', 'Niger', 'Ogun', 'Ondo', 'Osun', 'Oyo', 'Plateau', 'Rivers', 'Sokoto', 'Taraba', 'Yobe', 'Zamfara'];
const KANO_LGAS = ['Ajingi', 'Albasu', 'Bagwai', 'Bebeji', 'Bichi', 'Bunkure', 'Dala', 'Dambatta', 'Dawakin Kudu', 'Dawakin Tofa', 'Doguwa', 'Fagge', 'Gabasawa', 'Garko', 'Garun Mallam', 'Gaya', 'Gezawa', 'Gwale', 'Gwarzo', 'Kabo', 'Kano Municipal', 'Karaye', 'Kibiya', 'Kiru', 'Kumbotso', 'Kunchi', 'Kura', 'Madobi', 'Makoda', 'Minjibir', 'Nasarawa', 'Rano', 'Rimin Gado', 'Rogo', 'Shanono', 'Sumaila', 'Takai', 'Tarauni', 'Tofa', 'Tsanyawa', 'Tudun Wada', 'Ungogo', 'Warawa', 'Wudil'];

// --- settings (super admin) -------------------------------------------------------------------------------------
export interface UssdNumber { label: string; number: string }
export interface UssdSettings { code: string; defaultState: string; numbers: Record<string, UssdNumber[]> }
const NATIONAL: UssdNumber = { label: 'National emergency', number: '112' };
const DEFAULTS: UssdSettings = { code: '', defaultState: 'Kano', numbers: {} };
let cache: { at: number; v: UssdSettings } | null = null;

export async function getUssdSettings(): Promise<UssdSettings> {
  if (cache && Date.now() - cache.at < 30_000) return cache.v;
  const row = await prisma.platformSetting.findUnique({ where: { key: 'ussd' } }).catch(() => null);
  const v = { ...DEFAULTS, ...((row?.value as Partial<UssdSettings>) || {}) };
  cache = { at: Date.now(), v };
  return v;
}
const stateNumbers = (s: UssdSettings, state: string) => {
  const key = Object.keys(s.numbers).find((k) => k.toLowerCase() === state.toLowerCase());
  return [...(key ? s.numbers[key] : []), NATIONAL];
};
const local = (p: string) => (p.startsWith('234') && p.length === 13 ? '0' + p.slice(3) : p);
const clip = (v: string, n: number) => (v.length > n ? v.slice(0, n - 1) + '.' : v);

async function lgasFor(state: string): Promise<string[]> {
  const [fac, amb] = await Promise.all([
    prisma.facilityListing.findMany({ where: { state: ci(state), lga: { not: null }, hidden: false }, distinct: ['lga'], select: { lga: true }, take: 400 }),
    prisma.ambulanceProfile.findMany({ where: { state: ci(state), lga: { not: null } }, distinct: ['lga'], select: { lga: true }, take: 200 }),
  ]);
  const seen = new Map<string, string>();
  for (const x of [...(state.toLowerCase() === 'kano' ? KANO_LGAS : []), ...fac.map((f) => f.lga!), ...amb.map((a) => a.lga!)]) {
    const t = x.trim(); if (t && !seen.has(t.toLowerCase())) seen.set(t.toLowerCase(), t);
  }
  return [...seen.values()].sort((a, b) => a.localeCompare(b));
}

/** A paged pick list. Returns the chosen item, or a screen to show, or 'back'. */
function pick<T>(items: T[], label: (t: T) => string, title: string, tokens: string[]): { chosen?: T; screen?: string; back?: boolean; used: number } {
  let page = 0, used = 0;
  for (const t of tokens) {
    used++;
    if (t === '0') { if (page === 0) return { back: true, used }; page--; continue; }
    if (t === '8' && (page + 1) * PAGE < items.length) { page++; continue; }
    const n = Number(t);
    const item = Number.isInteger(n) && n >= 1 && n <= PAGE ? items[page * PAGE + n - 1] : undefined;
    if (item !== undefined) return { chosen: item, used };
    used--; break; // not a valid choice: show the same page again
  }
  const slice = items.slice(page * PAGE, page * PAGE + PAGE);
  const more = (page + 1) * PAGE < items.length;
  return { used, screen: `CON ${title}\n${slice.map((x, i) => `${i + 1}. ${clip(label(x), 22)}`).join('\n')}${more ? '\n8. More' : ''}\n0. Back` };
}

// --- the menu ---------------------------------------------------------------------------------------------------
async function callerState(phone: string, s: UssdSettings) {
  const local0 = local(phone);
  const u = await prisma.user.findFirst({ where: { phone: { in: [phone, '+' + phone, local0] }, deletedAt: null }, select: { patientProfile: { select: { state: true } } } }).catch(() => null);
  const st = u?.patientProfile?.state?.trim();
  return STATES.find((x) => x.toLowerCase() === st?.toLowerCase()) || s.defaultState || 'Kano';
}

async function ambulancesIn(state: string, lga: string) {
  const sel = { id: true, userId: true, vehicleNumber: true, phone: true, lga: true, user: { select: { phone: true } } };
  const live = { isAvailable: true, user: { isActive: true, deletedAt: null } };
  const here = await prisma.ambulanceProfile.findMany({ where: { ...live, state: ci(state), lga: ci(lga) }, select: sel, take: 20 });
  if (here.length) return { list: here, nearby: false };
  const state_ = await prisma.ambulanceProfile.findMany({ where: { ...live, state: ci(state) }, select: sel, orderBy: { lastLocationAt: { sort: 'desc', nulls: 'last' } }, take: 10 });
  return { list: state_, nearby: true };
}

async function raiseAlert(sessionId: string, phone: string, state: string, lga: string) {
  const recent = await prisma.ussdAlert.findFirst({ where: { phone, createdAt: { gte: new Date(Date.now() - ALERT_REUSE_MS) }, status: { not: 'CLOSED' } }, orderBy: { createdAt: 'desc' } });
  const { list, nearby } = await ambulancesIn(state, lga);
  if (recent) return { alert: recent, list, nearby, reused: true };
  const alert = await prisma.ussdAlert.upsert({ where: { sessionId }, update: {}, create: { sessionId, phone, state, lga, notified: list.length } });
  const who = local(phone);
  for (const a of list) {
    const to = a.phone || a.user?.phone;
    if (to) sendSms(to, `N-Health emergency: someone in ${lga} needs an ambulance. Call ${who} now and accept the call in the N-Health app.`).catch(() => null);
  }
  // in-app and push alerts are stored before the caller hears "help is coming"
  await Promise.allSettled(list.map((a) => notify(a.userId, 'USSD_EMERGENCY', `🚨 Emergency call in ${lga}`, `Someone in ${lga}, ${state} dialled the N-Health emergency line. Accept it in the app and call them on ${who}.`, { data: { ussdAlertId: alert.id, url: '/ambulance/home' } })));
  return { alert, list, nearby, reused: false };
}

async function emergencyRooms(state: string, lga: string) {
  const ers = await prisma.institutionProfile.findMany({
    where: { state: ci(state), emergencyCare: true, erOpen: true, user: { isActive: true, deletedAt: null }, OR: [{ city: { contains: lga, mode: 'insensitive' } }, { address: { contains: lga, mode: 'insensitive' } }] },
    select: { name: true, phone: true, erDoctorsOnDuty: true }, orderBy: { erDoctorsOnDuty: 'desc' }, take: 3,
  });
  const hospitals = await prisma.facilityListing.findMany({
    where: { state: ci(state), lga: ci(lga), hidden: false, phone: { not: null }, category: { in: ['TEACHING_HOSPITAL', 'FEDERAL_MEDICAL_CENTRE', 'GENERAL_HOSPITAL', 'SPECIALIST_HOSPITAL', 'HOSPITAL'] } },
    select: { name: true, phone: true }, take: 4,
  });
  return { ers, hospitals: hospitals.filter((h) => !ers.some((e) => e.name.toLowerCase() === h.name.toLowerCase())) };
}

export async function ussdMenu(sessionId: string, rawPhone: string, text: string): Promise<string> {
  const s = await getUssdSettings();
  const phone = normalisePhone(rawPhone);
  let state = await callerState(phone, s);
  const all = String(text || '').split('*').map((t) => t.trim()).filter((t, i, a) => !(t === '' && a.length === 1));
  let i = 0;
  const main = () => `CON N-Health emergency (${state})\n1. Ambulance\n2. Open emergency rooms\n3. Emergency numbers\n4. Change state`;

  while (true) {
    if (i >= all.length) return main();
    const choice = all[i++];
    if (choice === '4') {
      const r = pick(STATES, (x) => x, 'Choose your state', all.slice(i));
      i += r.used;
      if (r.screen) return r.screen;
      if (r.chosen) state = r.chosen;
      continue; // back to the main menu
    }
    if (choice === '3') {
      return `END ${state} emergency numbers:\n${stateNumbers(s, state).slice(0, 5).map((n) => `${clip(n.label, 24)}: ${n.number}`).join('\n')}`;
    }
    if (choice === '1' || choice === '2') {
      const lgas = await lgasFor(state);
      if (!lgas.length) return `END No LGAs listed for ${state} yet. Call ${NATIONAL.number}.`;
      const r = pick(lgas, (x) => x, 'Choose your LGA', all.slice(i));
      i += r.used;
      if (r.back) continue;
      if (r.screen) return r.screen;
      const lga = r.chosen!;
      if (choice === '2') {
        const { ers, hospitals } = await emergencyRooms(state, lga);
        if (!ers.length && !hospitals.length) return `END No hospitals with a phone listed in ${lga} yet.\nAmbulance: dial again, choose 1.\nEmergency: ${NATIONAL.number}`;
        const lines = [...ers.map((e) => `${clip(e.name, 26)} (ER open): ${e.phone || '-'}`), ...hospitals.map((h) => `${clip(h.name, 26)}: ${h.phone}`)].slice(0, 4);
        return `END Emergency care in ${lga}:\n${lines.join('\n')}`;
      }
      // ambulance
      const next = all[i++];
      if (next === undefined) return `CON Ambulance in ${lga}\n1. Send an ambulance (a crew calls you back)\n2. Just show ambulance numbers\n0. Back`;
      if (next === '0') continue;
      const { list, nearby } = next === '1' ? await raiseAlert(sessionId, phone, state, lga) : await ambulancesIn(state, lga);
      const nums = list.filter((a) => a.phone || a.user?.phone).slice(0, 3).map((a) => `${a.vehicleNumber}: ${local(normalisePhone(a.phone || a.user!.phone!))}`);
      const where = nearby ? `near ${lga}` : `in ${lga}`;
      if (next === '1') {
        if (nums.length) sendSms(phone, `N-Health: ambulances ${where}: ${nums.join(', ')}. Emergency: ${NATIONAL.number}.`).catch(() => null);
        if (!list.length) return `END No ambulance is on duty in ${state} right now.\nCall ${stateNumbers(s, state)[0].number} now.`;
        return `END Help is coming. ${list.length} ambulance crew${list.length === 1 ? '' : 's'} ${where} alerted; one will call you on this number.\n${nums.slice(0, 2).join('\n')}`;
      }
      if (!nums.length) return `END No ambulance number listed ${where}.\nCall ${stateNumbers(s, state)[0].number}.`;
      return `END Ambulances ${where}:\n${nums.join('\n')}\nEmergency: ${NATIONAL.number}`;
    }
    return main(); // anything else: show the menu again
  }
}

/** POST /api/ussd/callback?key=... (form or JSON: sessionId, serviceCode, phoneNumber, text). Replies in plain text. */
export async function ussdCallback(req: Request, res: Response) {
  const key = env.raw.USSD_CALLBACK_KEY;
  if (!key && env.nodeEnv === 'production') return res.status(503).type('text/plain').send('END The emergency line is not set up yet. Call 112.');
  if (key && req.query.key !== key) return res.status(403).type('text/plain').send('END Not allowed');
  const b = req.body || {};
  const sessionId = String(b.sessionId || '').slice(0, 120), phone = String(b.phoneNumber || '');
  if (!sessionId || !normalisePhone(phone)) return res.status(400).type('text/plain').send('END Missing session or phone number');
  try {
    res.type('text/plain').send(await ussdMenu(sessionId, phone, String(b.text || '').slice(0, 200)));
  } catch (e) {
    console.error('[ussd]', e);
    res.type('text/plain').send(`END Sorry, something went wrong. Call ${NATIONAL.number}.`);
  }
}

/** GET /api/ussd/info?state= : the code to dial and the state's numbers (for the app's emergency screen). */
export async function ussdInfo(req: Request, res: Response) {
  const s = await getUssdSettings();
  const state = STATES.find((x) => x.toLowerCase() === String(req.query.state || '').toLowerCase()) || s.defaultState || 'Kano';
  res.set('Cache-Control', 'public, max-age=300').json({ code: s.code || null, state, numbers: stateNumbers(s, state) });
}

// --- admin ------------------------------------------------------------------------------------------------------
export async function adminGetUssd(_req: Request, res: Response) {
  const [s, alerts] = await Promise.all([
    getUssdSettings(),
    prisma.ussdAlert.findMany({ orderBy: { createdAt: 'desc' }, take: 50 }),
  ]);
  const amb = await prisma.ambulanceProfile.findMany({ where: { id: { in: alerts.map((a) => a.ambulanceId).filter(Boolean) as string[] } }, select: { id: true, vehicleNumber: true } });
  res.json({
    settings: s, states: STATES, keySet: !!env.raw.USSD_CALLBACK_KEY,
    callbackUrl: `${String(env.raw.PUBLIC_URL || '').replace(/\/$/, '')}/api/ussd/callback?key=<USSD_CALLBACK_KEY>`,
    alerts: alerts.map((a) => ({ ...a, phone: local(a.phone), vehicleNumber: amb.find((x) => x.id === a.ambulanceId)?.vehicleNumber || null })),
  });
}

export async function adminSaveUssd(req: Request, res: Response) {
  const b = req.body || {};
  const code = String(b.code ?? '').trim();
  if (code && !/^\*[\d*]{2,20}#$/.test(code)) throw ApiError.badRequest('Enter the code as it is dialled, for example *347*123#');
  const defaultState = STATES.find((x) => x.toLowerCase() === String(b.defaultState || '').toLowerCase()) || 'Kano';
  const numbers: Record<string, UssdNumber[]> = {};
  for (const [st, list] of Object.entries(b.numbers || {})) {
    const name = STATES.find((x) => x.toLowerCase() === st.toLowerCase());
    if (!name || !Array.isArray(list)) continue;
    const clean = (list as any[]).map((n) => ({ label: String(n?.label || '').trim().slice(0, 40), number: String(n?.number || '').replace(/[^\d+]/g, '').slice(0, 16) })).filter((n) => n.label && n.number.length >= 3).slice(0, 4);
    if (clean.length) numbers[name] = clean;
  }
  const value = { code, defaultState, numbers } as any;
  await prisma.platformSetting.upsert({ where: { key: 'ussd' }, update: { value }, create: { key: 'ussd', value } });
  cache = null;
  await prisma.adminAuditLog.create({ data: { actorId: req.user!.userId, action: 'USSD_SETTINGS', targetType: 'PlatformSetting', targetId: 'ussd', detail: JSON.stringify({ code, states: Object.keys(numbers) }) } });
  res.json(value);
}

// --- ambulance crews --------------------------------------------------------------------------------------------
async function myAmbulance(userId: string) {
  const p = await prisma.ambulanceProfile.findUnique({ where: { userId }, select: { id: true, state: true, lga: true, vehicleNumber: true, phone: true, user: { select: { phone: true } } } });
  if (!p) throw ApiError.notFound('Ambulance profile not found');
  return p;
}

/** GET /api/ambulance/ussd-alerts : open calls from the crew's state (their LGA first) in the last 2 hours, and the ones they accepted. */
export async function ambulanceUssdAlerts(req: Request, res: Response) {
  const me = await myAmbulance(req.user!.userId);
  if (!me.state) return res.json([]);
  const since = new Date(Date.now() - 2 * 3600_000);
  const rows = await prisma.ussdAlert.findMany({
    where: { createdAt: { gte: since }, OR: [{ status: 'OPEN', state: ci(me.state) }, { ambulanceId: me.id, status: 'ACCEPTED' }] },
    orderBy: { createdAt: 'desc' }, take: 20,
  });
  const mineFirst = (a: typeof rows[number]) => (a.ambulanceId === me.id ? 0 : me.lga && a.lga?.toLowerCase() === me.lga.toLowerCase() ? 1 : 2);
  res.json(rows.sort((a, b) => mineFirst(a) - mineFirst(b)).map((a) => ({ id: a.id, lga: a.lga, state: a.state, status: a.status, createdAt: a.createdAt, mine: a.ambulanceId === me.id, phone: local(a.phone) })));
}

/** POST /api/ambulance/ussd-alerts/:id/accept : the first crew takes the call; the caller gets an SMS with the crew's number. */
export async function ambulanceAcceptUssd(req: Request, res: Response) {
  const me = await myAmbulance(req.user!.userId);
  const alert = await prisma.ussdAlert.findUnique({ where: { id: req.params.id } });
  if (!alert || !me.state || alert.state.toLowerCase() !== me.state.toLowerCase()) throw ApiError.notFound('Call not found');
  const r = await prisma.ussdAlert.updateMany({ where: { id: alert.id, status: 'OPEN' }, data: { status: 'ACCEPTED', ambulanceId: me.id, acceptedAt: new Date() } });
  if (!r.count) throw ApiError.conflict('Another crew has already taken this call');
  const crewPhone = me.phone || me.user?.phone;
  sendSms(alert.phone, `N-Health: ambulance ${me.vehicleNumber} is responding${crewPhone ? `. Crew phone: ${local(normalisePhone(crewPhone))}` : ''}. Stay on this number.`).catch(() => null);
  res.json({ id: alert.id, status: 'ACCEPTED', phone: local(alert.phone) });
}

/** POST /api/ambulance/ussd-alerts/:id/close : the crew that accepted closes the call when done. */
export async function ambulanceCloseUssd(req: Request, res: Response) {
  const me = await myAmbulance(req.user!.userId);
  const r = await prisma.ussdAlert.updateMany({ where: { id: req.params.id, ambulanceId: me.id, status: 'ACCEPTED' }, data: { status: 'CLOSED', closedAt: new Date() } });
  if (!r.count) throw ApiError.notFound('Call not found');
  res.json({ id: req.params.id, status: 'CLOSED' });
}
