// Treatment requests and fund use.
// 1. A patient asks for help with a treatment (surgery etc.). N-Health vets it, then verified hospitals and
//    specialists are alerted, discuss the case and make offers (cost, success rate, experience, plan).
// 2. Verified providers then vote anonymously on the offers (names hidden, nobody sees who voted for what).
//    The winning offer sets the amount to raise; donations go to the partner NGO, which pays the provider.
// 3. The general health care fund takes donations for no single case. Whenever the NGO pays something out of a
//    fund or campaign, the payout is matched to donations (oldest first) and each donor is told what it paid for.
import { Request, Response } from 'express';
import { prisma } from '../../config/prisma';
import { ApiError } from '../../utils/ApiError';
import { notify } from '../../services/notify';
import { drName } from '../../services/professions';
import { str, num, uid } from './util';

const HOUR = 3600_000;
export const BIDDING_HOURS = 48;
export const VOTING_HOURS = 48;
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const naira = (n: any) => '₦' + Math.round(Number(n)).toLocaleString('en-NG');

const isAdmin = (req: Request) => (req as any).user?.role === 'ADMIN';

/** A verified, active doctor or institution may join a case room, make an offer and vote. */
async function providerOf(userId: string) {
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, name: true, role: true, isActive: true, verificationStatus: true,
    doctorProfile: { select: { specialty: true, yearsExperience: true, rating: true, profession: true } }, institutionProfile: { select: { id: true, name: true, rating: true } } } });
  if (!u || !u.isActive || u.verificationStatus !== 'VERIFIED' || !['DOCTOR', 'INSTITUTION'].includes(u.role)) return null;
  return u;
}
const displayName = (u: any) => u?.institutionProfile?.name || (u?.doctorProfile ? drName(u.name, u.doctorProfile.profession) : u?.name || 'Provider');

/** 0-100 guide score: success rate, experience, cost against the other offers, and patient ratings. */
export function offerScore(b: { amount: any; successRate?: number | null; yearsExperience?: number | null; rating?: number | null }, cheapest: number) {
  const success = Math.min(100, Math.max(0, b.successRate ?? 50)) * 0.4;
  const years = (Math.min(20, Math.max(0, b.yearsExperience || 0)) / 20) * 25;
  const cost = cheapest > 0 ? (cheapest / Math.max(cheapest, Number(b.amount))) * 25 : 0;
  const rating = (Math.min(5, Math.max(0, b.rating || 0)) / 5) * 10;
  return Math.round(success + years + cost + rating);
}

// ---------------------------------------------------------------------------------------------- general fund
/** The one general health care fund (a campaign of type GENERAL), created on first use. */
export async function generalFund() {
  const f = await prisma.donationCampaign.findFirst({ where: { type: 'GENERAL' }, orderBy: { createdAt: 'asc' } });
  if (f) return f;
  const admin = await prisma.user.findFirst({ where: { role: 'ADMIN' }, orderBy: { createdAt: 'asc' }, select: { id: true } });
  if (!admin) throw ApiError.badRequest('The general fund is not set up yet');
  return prisma.donationCampaign.create({ data: { type: 'GENERAL', title: 'General health care fund', description: 'Pays for treatment, medicines and care for patients who cannot afford it. Every naira goes to our registered NGO partner, and you are told what your donation paid for.', organizerId: admin.id, status: 'ACTIVE' } });
}

async function balanceOf(campaignId: string) {
  const [given, spent] = await Promise.all([
    prisma.donation.aggregate({ where: { campaignId, status: 'COMPLETED' }, _sum: { amount: true } }),
    prisma.fundDisbursement.aggregate({ where: { campaignId }, _sum: { amount: true } }),
  ]);
  const raised = Number(given._sum.amount || 0), used = Number(spent._sum.amount || 0);
  return { raised, used, available: Math.max(0, raised - used) };
}

/** GET /api/donations/general - the fund, its totals and what it has paid for. */
export async function getGeneral(_req: Request, res: Response) {
  const f = await generalFund();
  const [bal, uses] = await Promise.all([balanceOf(f.id), prisma.fundDisbursement.findMany({ where: { campaignId: f.id }, orderBy: { createdAt: 'desc' }, take: 20, select: { id: true, amount: true, payee: true, purpose: true, caseId: true, createdAt: true } })]);
  res.json({ id: f.id, title: f.title, description: f.description, donorCount: f.donorCount, currency: f.currency, status: f.status, ...bal, uses });
}

/** GET /api/donations/mine - my money donations and what each was used for. */
export async function myDonations(req: Request, res: Response) {
  const p = await prisma.patientProfile.findUnique({ where: { userId: uid(req) } });
  if (!p) return res.json([]);
  const rows = await prisma.donation.findMany({ where: { patientId: p.id, campaignId: { not: null } }, orderBy: { createdAt: 'desc' }, take: 100,
    select: { id: true, amount: true, status: true, createdAt: true, reference: true, campaignId: true, campaignRef: { select: { title: true, type: true } },
      allocations: { select: { amount: true, disbursement: { select: { payee: true, purpose: true, createdAt: true, caseId: true } } } } } });
  res.json(rows.map((d) => ({ id: d.id, amount: d.amount, status: d.status, createdAt: d.createdAt, reference: d.reference, campaignId: d.campaignId, campaign: d.campaignRef?.title, type: d.campaignRef?.type,
    used: d.allocations.reduce((s, a) => s + Number(a.amount), 0),
    uses: d.allocations.map((a) => ({ amount: a.amount, payee: a.disbursement.payee, purpose: a.disbursement.purpose, at: a.disbursement.createdAt, caseId: a.disbursement.caseId })) })));
}

// --------------------------------------------------------------------------------------------- disbursements
/**
 * POST /api/admin-ops/disbursements { campaignId, amount, payee, purpose, caseId?, reference? }
 * Records money the NGO paid out, splits it across donations oldest-first and alerts each donor.
 */
export async function recordDisbursement(req: Request, res: Response) {
  const b = req.body || {};
  const amount = Math.round(Number(b.amount) * 100) / 100;
  const payee = str(b.payee, 200), purpose = str(b.purpose, 500);
  if (!(amount > 0) || !payee || !purpose) throw ApiError.badRequest('Amount, who was paid and what for are required');
  const src = await prisma.donationCampaign.findUnique({ where: { id: String(b.campaignId || '') } });
  if (!src || !['GENERAL', 'FUND', 'PATIENT_CASE'].includes(src.type)) throw ApiError.badRequest('Choose the fund or campaign the money came from');
  const sponsored = b.caseId ? await prisma.donationCampaign.findUnique({ where: { id: String(b.caseId) } }) : null;
  if (b.caseId && (!sponsored || sponsored.id === src.id || !['FUND', 'PATIENT_CASE'].includes(sponsored.type))) throw ApiError.badRequest('Sponsored case not found');
  const bal = await balanceOf(src.id);
  if (amount > bal.available + 0.001) throw ApiError.badRequest(`Only ${naira(bal.available)} of confirmed donations is left in "${src.title}"`);

  const result = await prisma.$transaction(async (tx) => {
    const d = await tx.fundDisbursement.create({ data: { campaignId: src.id, caseId: sponsored?.id, amount, payee, purpose, reference: str(b.reference, 120), recordedById: uid(req) } });
    const donations = await tx.donation.findMany({ where: { campaignId: src.id, status: 'COMPLETED' }, orderBy: { createdAt: 'asc' }, select: { id: true, amount: true, patientId: true, allocations: { select: { amount: true } } } });
    let left = amount;
    const perDonor = new Map<string, number>();
    for (const dn of donations) {
      if (left <= 0.001) break;
      const free = Number(dn.amount) - dn.allocations.reduce((s, a) => s + Number(a.amount), 0);
      if (free <= 0.001) continue;
      const take = Math.round(Math.min(free, left) * 100) / 100;
      await tx.donationAllocation.create({ data: { donationId: dn.id, disbursementId: d.id, amount: take } });
      perDonor.set(dn.patientId, (perDonor.get(dn.patientId) || 0) + take);
      left -= take;
    }
    // The general fund sponsoring a treatment request counts towards that request's goal.
    if (sponsored) {
      const c = await tx.donationCampaign.update({ where: { id: sponsored.id }, data: { raisedAmount: { increment: amount } } });
      if (Number(c.goalAmount) > 0 && Number(c.raisedAmount) >= Number(c.goalAmount) && c.status === 'ACTIVE') await tx.donationCampaign.update({ where: { id: c.id }, data: { status: 'COMPLETED' } });
    }
    return { d, perDonor };
  });

  const donors = await prisma.patientProfile.findMany({ where: { id: { in: [...result.perDonor.keys()] } }, select: { id: true, userId: true } });
  await Promise.all(donors.map((p) => notify(p.userId, 'donation', 'Your donation was used 💚',
    `${naira(result.perDonor.get(p.id))} of what you gave to "${src.title}" paid for: ${purpose} (paid to ${payee}). Thank you!`,
    { email: true, data: { campaignId: sponsored?.id || src.id, disbursementId: result.d.id } })));
  if (sponsored) await notify(sponsored.organizerId, 'donation', 'The general fund is helping you 💚', `${naira(amount)} from the N-Health general health care fund was paid to ${payee} for "${sponsored.title}".`, { email: true, data: { campaignId: sponsored.id } });
  res.status(201).json({ ...result.d, donorsAlerted: donors.length });
}

/** GET /api/admin-ops/disbursements - funds with money left, and recent payouts. */
export async function listDisbursements(_req: Request, res: Response) {
  await generalFund().catch(() => null);
  const funds = await prisma.donationCampaign.findMany({ where: { type: { in: ['GENERAL', 'FUND', 'PATIENT_CASE'] }, status: { in: ['ACTIVE', 'COMPLETED', 'CLOSED'] } }, orderBy: [{ type: 'asc' }, { createdAt: 'desc' }], take: 300, select: { id: true, title: true, type: true, status: true, goalAmount: true, raisedAmount: true } });
  const withBal = await Promise.all(funds.map(async (f) => ({ ...f, ...(await balanceOf(f.id)) })));
  const recent = await prisma.fundDisbursement.findMany({ orderBy: { createdAt: 'desc' }, take: 100, include: { campaign: { select: { title: true } }, _count: { select: { allocations: true } } } });
  res.json({ funds: withBal.filter((f) => f.type === 'GENERAL' || f.raised > 0 || f.type === 'PATIENT_CASE'), recent });
}

// ------------------------------------------------------------------------------------------ treatment requests
/** Opens a vetted treatment request to verified providers and alerts the ones who can help. */
export async function openBidding(caseId: string) {
  const now = Date.now();
  const c = await prisma.donationCampaign.update({ where: { id: caseId }, data: { status: 'BIDDING', biddingEndsAt: new Date(now + BIDDING_HOURS * HOUR), votingEndsAt: new Date(now + (BIDDING_HOURS + VOTING_HOURS) * HOUR) } });
  const spec = c.specialty?.trim();
  const people = await prisma.user.findMany({ where: { isActive: true, deletedAt: null, verificationStatus: 'VERIFIED', OR: [
    { role: 'INSTITUTION' },
    { role: 'DOCTOR', ...(spec ? { doctorProfile: { specialty: { contains: spec.split(/\s+/)[0], mode: 'insensitive' } } } : {}) },
  ] }, select: { id: true }, take: 1000 });
  const what = c.condition || c.title;
  await Promise.all(people.filter((p) => p.id !== c.organizerId).map((p) => notify(p.id, 'case', '🩺 A patient needs treatment', `"${what}"${c.location ? ' in ' + c.location : ''}. Review the case, discuss it with colleagues and make an offer within ${BIDDING_HOURS} hours.`, { email: true, data: { caseId: c.id } })));
  await notify(c.organizerId, 'donation', 'Your request was approved ✅', `Verified hospitals and specialists are now reviewing "${c.title}" and will offer to treat. Specialists then vote anonymously for the best offer, and donations start.`, { email: true, data: { campaignId: c.id } });
  return { ...c, alerted: people.length };
}

async function startVoting(c: { id: string; title: string; organizerId: string }) {
  const bids = await prisma.caseBid.findMany({ where: { campaignId: c.id, status: 'SUBMITTED' }, select: { bidderId: true } });
  if (bids.length <= 1) return award(c.id); // one offer: no vote needed
  await prisma.donationCampaign.update({ where: { id: c.id }, data: { status: 'VOTING', votingEndsAt: new Date(Date.now() + VOTING_HOURS * HOUR) } });
  // Everyone who took part (offers or discussion) is asked to vote.
  const notes = await prisma.caseNote.findMany({ where: { campaignId: c.id }, select: { authorId: true }, distinct: ['authorId'] });
  const ids = new Set([...bids.map((b) => b.bidderId), ...notes.map((n) => n.authorId)].filter((id) => id !== c.organizerId));
  await Promise.all([...ids].map((id) => notify(id, 'case', '🗳️ Vote for the best care', `Offers for "${c.title}" are in. Vote anonymously for who should treat this patient within ${VOTING_HOURS} hours.`, { data: { caseId: c.id } })));
  await notify(c.organizerId, 'donation', `${bids.length} offers to treat you`, `Specialists are now voting on who should treat you for "${c.title}".`, { data: { campaignId: c.id } });
}

/** Picks the winning offer: most votes, then the best guide score, then the lowest cost. */
export async function award(caseId: string, bidId?: string) {
  const c = await prisma.donationCampaign.findUnique({ where: { id: caseId } });
  if (!c || !['BIDDING', 'VOTING'].includes(c.status)) return null;
  const bids = await prisma.caseBid.findMany({ where: { campaignId: caseId, status: 'SUBMITTED' }, include: { _count: { select: { votes: true } } } });
  if (!bids.length) {
    // Nobody offered yet: give providers two more days and tell the admins.
    await prisma.donationCampaign.update({ where: { id: caseId }, data: { status: 'BIDDING', biddingEndsAt: new Date(Date.now() + BIDDING_HOURS * HOUR), votingEndsAt: new Date(Date.now() + (BIDDING_HOURS + VOTING_HOURS) * HOUR) } });
    const admins = await prisma.user.findMany({ where: { role: 'ADMIN', isActive: true }, select: { id: true } });
    await Promise.all(admins.map((a) => notify(a.id, 'case', 'No offers yet', `Nobody has offered to treat "${c.title}". Offers stay open 48 more hours; consider contacting hospitals directly.`, { data: { caseId } })));
    return null;
  }
  const raters = await prisma.user.findMany({ where: { id: { in: bids.map((b) => b.bidderId) } }, select: { id: true, name: true, doctorProfile: { select: { rating: true, profession: true } }, institutionProfile: { select: { id: true, name: true, rating: true } } } });
  const rating = (id: string) => { const u = raters.find((r) => r.id === id); return u?.institutionProfile?.rating ?? u?.doctorProfile?.rating ?? 0; };
  const cheapest = Math.min(...bids.map((b) => Number(b.amount)));
  const ranked = bids.map((b) => ({ b, votes: b._count.votes, score: offerScore({ ...b, rating: rating(b.bidderId) }, cheapest) }))
    .sort((x, y) => y.votes - x.votes || y.score - x.score || Number(x.b.amount) - Number(y.b.amount));
  const win = (bidId && ranked.find((r) => r.b.id === bidId)) || ranked[0];
  const winner = raters.find((r) => r.id === win.b.bidderId);
  await prisma.$transaction([
    prisma.caseBid.update({ where: { id: win.b.id }, data: { status: 'WON' } }),
    prisma.caseBid.updateMany({ where: { campaignId: caseId, status: 'SUBMITTED', id: { not: win.b.id } }, data: { status: 'LOST' } }),
    prisma.donationCampaign.update({ where: { id: caseId }, data: { status: 'ACTIVE', awardedBidId: win.b.id, goalAmount: win.b.amount, ...(winner?.institutionProfile ? { institutionId: winner.institutionProfile.id } : {}) } }),
  ]);
  const who = displayName(winner);
  await notify(win.b.bidderId, 'case', 'You were chosen to treat a patient 🎉', `Colleagues chose your offer of ${naira(win.b.amount)} for "${c.title}". Donations are now open; the partner NGO pays you as the treatment goes ahead. Contact the patient through N-Health to plan care.`, { email: true, data: { caseId } });
  await Promise.all(ranked.filter((r) => r.b.id !== win.b.id).map((r) => notify(r.b.bidderId, 'case', 'Case decided', `Another offer was chosen for "${c.title}". Thank you for offering to help.`, { data: { caseId } })));
  await notify(c.organizerId, 'donation', 'Your care team was chosen ✅', `${who} will treat you for "${c.title}" at ${naira(win.b.amount)}, chosen by an anonymous vote of verified specialists. Donations are now open.`, { email: true, data: { campaignId: caseId } });
  return win.b;
}

/** Scheduler: moves treatment requests from offers to voting to award when their time is up. */
export async function advanceCases(now = new Date()) {
  const due = await prisma.donationCampaign.findMany({ where: { tender: true, OR: [{ status: 'BIDDING', biddingEndsAt: { lt: now } }, { status: 'VOTING', votingEndsAt: { lt: now } }] }, take: 50 });
  for (const c of due) {
    try { if (c.status === 'BIDDING') await startVoting(c); else await award(c.id); } catch (e) { console.error('[cases] advance', c.id, e); }
  }
}

/** POST /api/admin-ops/campaigns/:id/advance { to: 'VOTING' | 'AWARD', bidId? } */
export async function adminAdvance(req: Request, res: Response) {
  const c = await prisma.donationCampaign.findUnique({ where: { id: req.params.id } });
  if (!c || !c.tender) throw ApiError.notFound('Treatment request not found');
  const to = String(req.body?.to || '').toUpperCase();
  if (to === 'BIDDING' && c.status === 'PENDING_REVIEW') return res.json(await openBidding(c.id));
  if (to === 'VOTING' && c.status === 'BIDDING') { await startVoting(c); return res.json(await prisma.donationCampaign.findUnique({ where: { id: c.id } })); }
  if (to === 'AWARD' && ['BIDDING', 'VOTING'].includes(c.status)) {
    const w = await award(c.id, str(req.body?.bidId, 60));
    if (!w) throw ApiError.badRequest('There are no offers yet');
    return res.json(w);
  }
  throw ApiError.badRequest('That step is not possible now');
}

/** GET /api/admin-ops/campaigns/:id/bids - admins see who made each offer and the vote counts. */
export async function adminBids(req: Request, res: Response) {
  const bids = await prisma.caseBid.findMany({ where: { campaignId: req.params.id }, orderBy: { createdAt: 'asc' }, include: { _count: { select: { votes: true } } } });
  const users = await prisma.user.findMany({ where: { id: { in: bids.map((b) => b.bidderId) } }, select: { id: true, name: true, email: true, doctorProfile: { select: { profession: true } }, institutionProfile: { select: { name: true } } } });
  res.json(bids.map((b) => { const u = users.find((x) => x.id === b.bidderId); return { ...b, votes: b._count.votes, bidder: displayName(u), email: u?.email }; }));
}

/** GET /api/cases?scope=open|mine - treatment requests a verified provider can review. */
export async function listCases(req: Request, res: Response) {
  const me = await providerOf(uid(req));
  if (!me && !isAdmin(req)) throw ApiError.forbidden('Only verified doctors and hospitals can review treatment requests');
  const mine = req.query.scope === 'mine';
  const rows = await prisma.donationCampaign.findMany({
    where: { tender: true, ...(mine ? { bids: { some: { bidderId: uid(req) } } } : { status: { in: ['BIDDING', 'VOTING'] } }) },
    orderBy: [{ urgency: 'desc' }, { createdAt: 'desc' }], take: 100,
    select: { id: true, title: true, condition: true, specialty: true, urgency: true, location: true, status: true, biddingEndsAt: true, votingEndsAt: true, createdAt: true, awardedBidId: true,
      _count: { select: { bids: true, caseNotes: true } }, bids: { where: { bidderId: uid(req) }, select: { id: true, status: true } } } });
  res.json(rows.map(({ bids, ...c }) => ({ ...c, myBid: bids[0] || null })));
}

/** Who may open a case room: verified providers, the patient who asked, and admins. */
async function caseFor(req: Request) {
  const c = await prisma.donationCampaign.findUnique({ where: { id: req.params.id }, include: { organizer: { select: { name: true } } } });
  if (!c || !c.tender) throw ApiError.notFound('Treatment request not found');
  const me = await providerOf(uid(req));
  const owner = c.organizerId === uid(req);
  if (!me && !owner && !isAdmin(req)) throw ApiError.notFound('Treatment request not found');
  if (c.status === 'PENDING_REVIEW' && !owner && !isAdmin(req)) throw ApiError.notFound('Treatment request not found');
  return { c, me, owner };
}

/**
 * GET /api/cases/:id - the case, the discussion, and the offers as "Offer A, B, C" with qualifications only.
 * Names stay hidden until a winner is chosen; vote counts are never shown while voting is open.
 */
export async function getCase(req: Request, res: Response) {
  const { c, me, owner } = await caseFor(req);
  const [bids, notes, myVote] = await Promise.all([
    prisma.caseBid.findMany({ where: { campaignId: c.id, status: { not: 'WITHDRAWN' } }, orderBy: { createdAt: 'asc' }, include: { _count: { select: { votes: true } } } }),
    prisma.caseNote.findMany({ where: { campaignId: c.id }, orderBy: { createdAt: 'asc' }, take: 500 }),
    prisma.caseVote.findUnique({ where: { campaignId_voterId: { campaignId: c.id, voterId: uid(req) } } }),
  ]);
  const people = await prisma.user.findMany({ where: { id: { in: [...new Set([...bids.map((b) => b.bidderId), ...notes.map((n) => n.authorId)])] } },
    select: { id: true, name: true, role: true, doctorProfile: { select: { specialty: true, profession: true, rating: true } }, institutionProfile: { select: { name: true, rating: true } } } });
  const person = (id: string) => people.find((p) => p.id === id);
  const decided = !['BIDDING', 'VOTING', 'PENDING_REVIEW'].includes(c.status);
  const cheapest = bids.length ? Math.min(...bids.map((b) => Number(b.amount))) : 0;
  const offers = bids.map((b, i) => {
    const u = person(b.bidderId);
    const rating = u?.institutionProfile?.rating ?? u?.doctorProfile?.rating ?? 0;
    const reveal = decided && b.status === 'WON';
    return { id: b.id, label: 'Offer ' + LETTERS[i % 26], kind: u?.role === 'INSTITUTION' ? 'Hospital' : 'Specialist', specialty: u?.doctorProfile?.specialty || null,
      amount: b.amount, successRate: b.successRate, casesDone: b.casesDone, yearsExperience: b.yearsExperience, rating, plan: b.plan, timeline: b.timeline, status: b.status,
      score: offerScore({ ...b, rating }, cheapest), mine: b.bidderId === uid(req), votes: decided || isAdmin(req) ? b._count.votes : undefined,
      provider: reveal || isAdmin(req) ? displayName(u) : undefined, providerUserId: reveal ? b.bidderId : undefined };
  });
  const discussion = notes.map((n) => {
    const u = person(n.authorId);
    return { id: n.id, body: n.body, createdAt: n.createdAt, mine: n.authorId === uid(req), patient: n.authorId === c.organizerId,
      author: n.authorId === c.organizerId ? 'Patient / family' : displayName(u), role: u?.role === 'INSTITUTION' ? 'Hospital' : u?.doctorProfile?.specialty || 'Doctor' };
  });
  res.json({
    id: c.id, title: c.title, description: c.description, condition: c.condition, specialty: c.specialty, urgency: c.urgency, location: c.location, beneficiaryName: c.beneficiaryName,
    status: c.status, biddingEndsAt: c.biddingEndsAt, votingEndsAt: c.votingEndsAt, goalAmount: c.goalAmount, raisedAmount: c.raisedAmount, imageUrl: c.imageUrl, createdAt: c.createdAt,
    organizerId: owner || decided ? c.organizerId : undefined, offers, discussion, myVote: myVote?.bidId || null,
    can: { offer: !!me && c.status === 'BIDDING', vote: !!me && c.status === 'VOTING', discuss: (!!me || owner || isAdmin(req)) && ['BIDDING', 'VOTING'].includes(c.status) },
    you: { provider: !!me, owner },
  });
}

/** POST /api/cases/:id/notes { body } - discuss the case (verified providers and the patient). */
export async function addNote(req: Request, res: Response) {
  const { c, me, owner } = await caseFor(req);
  if (!['BIDDING', 'VOTING'].includes(c.status)) throw ApiError.badRequest('Discussion is closed for this case');
  const body = str(req.body?.body, 2000);
  if (!body) throw ApiError.badRequest('Write a message');
  const n = await prisma.caseNote.create({ data: { campaignId: c.id, authorId: uid(req), body } });
  if (me && !owner) await notify(c.organizerId, 'donation', 'A specialist commented on your request', body.slice(0, 160), { data: { campaignId: c.id } });
  res.status(201).json(n);
}

/** POST /api/cases/:id/bids { amount, successRate, casesDone, yearsExperience, plan, timeline } - one offer each, editable while offers are open. */
export async function placeBid(req: Request, res: Response) {
  const { c, me } = await caseFor(req);
  if (!me) throw ApiError.forbidden('Only verified doctors and hospitals can offer to treat');
  if (c.status !== 'BIDDING') throw ApiError.badRequest('Offers are closed for this case');
  if (c.organizerId === uid(req)) throw ApiError.badRequest('You cannot offer on your own request');
  const b = req.body || {};
  const amount = Math.round(Number(b.amount));
  const plan = str(b.plan, 3000);
  if (!(amount >= 1000)) throw ApiError.badRequest('Enter the full cost of treatment (at least ₦1,000)');
  if (!plan) throw ApiError.badRequest('Describe the treatment plan');
  const rate = num(b.successRate);
  const data = { amount, plan, timeline: str(b.timeline, 300), successRate: rate === undefined ? null : Math.max(0, Math.min(100, Math.round(rate))),
    casesDone: num(b.casesDone) === undefined ? null : Math.max(0, Math.round(num(b.casesDone)!)),
    yearsExperience: Math.max(0, Math.min(70, Math.round(num(b.yearsExperience) ?? me.doctorProfile?.yearsExperience ?? 0))), status: 'SUBMITTED' };
  const bid = await prisma.caseBid.upsert({ where: { campaignId_bidderId: { campaignId: c.id, bidderId: uid(req) } }, create: { campaignId: c.id, bidderId: uid(req), ...data }, update: data });
  res.status(201).json(bid);
}

/** DELETE /api/cases/:id/bids/mine - withdraw my offer while offers are open. */
export async function withdrawBid(req: Request, res: Response) {
  const { c } = await caseFor(req);
  if (c.status !== 'BIDDING') throw ApiError.badRequest('Offers can only be withdrawn while they are open');
  await prisma.caseBid.updateMany({ where: { campaignId: c.id, bidderId: uid(req) }, data: { status: 'WITHDRAWN' } });
  res.json({ ok: true });
}

/** POST /api/cases/:id/vote { bidId } - anonymous; you may change your vote until voting closes, never for your own offer. */
export async function vote(req: Request, res: Response) {
  const { c, me } = await caseFor(req);
  if (!me) throw ApiError.forbidden('Only verified doctors and hospitals can vote');
  if (c.status !== 'VOTING') throw ApiError.badRequest('Voting is not open for this case');
  const bid = await prisma.caseBid.findFirst({ where: { id: String(req.body?.bidId || ''), campaignId: c.id, status: 'SUBMITTED' } });
  if (!bid) throw ApiError.badRequest('Choose an offer');
  if (bid.bidderId === uid(req)) throw ApiError.badRequest('You cannot vote for your own offer');
  await prisma.caseVote.upsert({ where: { campaignId_voterId: { campaignId: c.id, voterId: uid(req) } }, create: { campaignId: c.id, voterId: uid(req), bidId: bid.id }, update: { bidId: bid.id } });
  res.json({ ok: true });
}
