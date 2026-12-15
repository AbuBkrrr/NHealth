import { Router } from 'express';
import { requireAuth, requireRole, requireVerifiedProvider, hidePatientDetails } from '../middleware/auth';
import { asyncHandler as h } from '../utils/asyncHandler';
import { sensitiveLimiter, marketingLimiter, publicLimiter } from '../middleware/rateLimit';
import * as core from '../controllers/platform/core';
import * as sched from '../controllers/platform/schedule';
import * as health from '../controllers/platform/health';
import * as don from '../controllers/platform/donations';
import * as cases from '../controllers/platform/cases';
import * as inst from '../controllers/platform/institution';
import * as er from '../controllers/platform/er';
import * as fac from '../controllers/platform/facilities';
import * as gig from '../controllers/platform/gigs';
import * as flyer from '../controllers/platform/flyer';
import * as support from '../controllers/platform/support';
import { optionalAuth } from '../middleware/auth';
import * as quest from '../controllers/platform/quests';
import * as ph from '../controllers/platform/pharmacyExt';
import * as lab from '../controllers/platform/labExt';
import * as priv from '../controllers/platform/privacy';
import * as adm from '../controllers/platform/adminExt';
import * as rel from '../controllers/platform/releasesAdmin';
import * as kyc from '../controllers/kycController';
import * as labCore from '../controllers/labController';
import * as fin from '../controllers/platform/finance';
import * as direct from '../controllers/platform/directPay';
import * as integ from '../controllers/platform/integrations';
import * as mkt from '../controllers/platform/marketing';
import * as rec from '../controllers/platform/records';
import * as itemReq from '../controllers/platform/itemRequests';
import { iceServers } from '../sockets/calls';
import * as pub from '../controllers/platform/publicBrowse';
import { requireSuperAdmin } from '../middleware/auth';

/**
 * Platform-wide features added for global launch. Mounted at /api.
 * Every route below is authenticated except /config, /public/* and /articles.
 */
const r = Router();
const auth = requireAuth;
const PROVIDERS = ['DOCTOR', 'NURSE', 'LAB', 'PHARMACY', 'AMBULANCE', 'INSTITUTION'];

// Public
r.get('/config', h(core.config));
r.get('/public/emergency-card/:token', h(health.publicEmergencyCard));
r.get('/articles', h(core.listArticles));
r.get('/articles/:slug', h(core.getArticle));

// Marketing (public): pitch-page config, link opens, lead form, unsubscribe
r.get('/mkt/config', h(mkt.publicConfig));
r.post('/mkt/open', marketingLimiter, optionalAuth, h(mkt.recordOpen));
r.post('/mkt/lead', marketingLimiter, h(mkt.createLead));
r.post('/mkt/locate', marketingLimiter, h(mkt.recordLocation));
r.get('/mkt/unsubscribe', marketingLimiter, h(mkt.unsubscribe));
// Facility directory (Nigerian facilities, including those not yet on N-Health)
r.get('/facilities/search', marketingLimiter, h(fac.search));
r.get('/facilities/mine', auth, h(fac.myListing));
r.get('/facilities/:id', marketingLimiter, h(fac.getListing));
r.post('/facilities/:id/claim', auth, sensitiveLimiter, h(fac.claim));
// Provider public pages and flyers (QR codes on printed flyers open the public page)
r.get('/public/providers/:id', marketingLimiter, h(flyer.getPublic));
r.post('/public/providers/:id/visit', marketingLimiter, h(flyer.recordVisit));
// Public browsing without an account (verified providers, medicines in stock, open campaigns). No prices or contacts.
r.get('/public/browse/providers', publicLimiter, h(pub.browseProviders));
r.get('/public/browse/providers/:id', publicLimiter, h(pub.browseProvider));
r.get('/public/browse/medicines', publicLimiter, h(pub.browseMedicines));
r.get('/public/browse/campaigns', publicLimiter, h(pub.browseCampaigns));
r.get('/public/browse/campaigns/:id', publicLimiter, h(pub.browseCampaign));
r.get('/flyer/me', auth, h(flyer.myFlyer));
// Health quests (earn reward coins) and coin donations to the partner NGO
r.get('/quests', auth, h(quest.board));
r.post('/quests/:key/claim', auth, sensitiveLimiter, h(quest.claim));
r.post('/coins/donate', auth, sensitiveLimiter, h(quest.donateCoins));
r.post('/coins/pos-code', auth, requireRole('PATIENT'), sensitiveLimiter, h(quest.posCode));
// Help someone pay for care with your coins (never a transfer to their balance)
r.get('/coins/help/find', auth, sensitiveLimiter, h(quest.helpFind));
r.get('/coins/help', auth, h(quest.helpList));
r.post('/coins/help', auth, sensitiveLimiter, h(quest.helpOffer));
r.get('/coins/help/:id/bills', auth, h(quest.helpBills));
r.post('/coins/help/:id/use', auth, sensitiveLimiter, h(quest.helpUse));
r.post('/coins/help/:id/decline', auth, h(quest.helpDecline));
r.post('/coins/help/:id/cancel', auth, h(quest.helpCancel));
r.get('/medicines/search', auth, h(fac.searchMedicines));

// Unified provider profile
r.post('/record-requests', auth, requireRole(...PROVIDERS), requireVerifiedProvider, sensitiveLimiter, h(rec.createRecordRequest));
r.get('/record-requests/sent', auth, requireRole(...PROVIDERS), h(rec.sentRecordRequests));
r.get('/record-requests/incoming', auth, requireRole('PATIENT'), h(rec.incomingRecordRequests));
r.post('/record-requests/:id/respond', auth, requireRole('PATIENT'), h(rec.respondRecordRequest));
// Patients ask a pharmacy or lab for a medicine or test it has not listed; the provider answers.
r.post('/item-requests', auth, requireRole('PATIENT'), sensitiveLimiter, h(itemReq.createItemRequest));
r.get('/item-requests/mine', auth, requireRole('PATIENT'), h(itemReq.myItemRequests));
r.post('/item-requests/:id/cancel', auth, requireRole('PATIENT'), h(itemReq.cancelItemRequest));
r.get('/item-requests/incoming', auth, requireRole('PHARMACY', 'LAB'), h(itemReq.incomingItemRequests));
r.post('/item-requests/:id/respond', auth, requireRole('PHARMACY', 'LAB'), requireVerifiedProvider, h(itemReq.respondItemRequest));
r.get('/provider/kyc-status', auth, requireRole(...PROVIDERS), h(core.getProviderKycStatus));
r.get('/provider-profile', auth, h(core.getProviderProfile));
r.patch('/provider-profile', auth, h(core.updateProviderProfile));

// Files
r.post('/uploads', auth, sensitiveLimiter, h(core.upload));

// Identity verification (Didit) & provider documents
r.get('/kyc/status', auth, h(kyc.kycStatus));
r.post('/kyc/session', auth, sensitiveLimiter, h(kyc.startKyc));
r.post('/kyc/refresh', auth, h(kyc.refreshKyc));
r.post('/kyc/manual', auth, sensitiveLimiter, h(kyc.submitManualKyc));
r.get('/verification/documents', auth, h(priv.listMyDocuments));
r.post('/verification/documents', auth, requireRole(...PROVIDERS), sensitiveLimiter, h(priv.uploadProviderDocument));

// Notifications & web push
r.get('/notifications', auth, h(core.listNotifications));
r.post('/notifications/read-all', auth, h(core.readAllNotifications));
r.post('/notifications/:id/read', auth, h(core.readNotification));
r.post('/push/subscribe', auth, h(core.pushSubscribe));
r.post('/push/unsubscribe', auth, h(core.pushUnsubscribe));

// Directory, reviews, referrals
r.get('/directory', auth, h(core.directory));
r.get('/directory/:userId', auth, h(core.directoryDetail));
r.get('/calls/ice', auth, (req, res) => { res.json({ iceServers: iceServers(req.user!.userId) }); });
r.get('/reviews/:userId', auth, h(core.listReviews));
r.post('/reviews', auth, h(core.createReview));
r.get('/invites/summary', auth, h(core.inviteSummary));
// Health jobs (gigs): verified providers post, health workers apply
r.get('/gigs/options', auth, h(gig.options));
r.get('/gigs/mine/posted', auth, h(gig.myPosted));
r.get('/gigs/applications/mine', auth, h(gig.myApplications));
r.patch('/gigs/applications/:id', auth, h(gig.decideApplication));
r.post('/gigs/applications/:id/withdraw', auth, h(gig.withdraw));
r.get('/gigs', auth, h(gig.listGigs));
r.post('/gigs', auth, requireRole(...PROVIDERS), requireVerifiedProvider, sensitiveLimiter, h(gig.createGig));
r.get('/gigs/:id', auth, h(gig.getGig));
r.patch('/gigs/:id', auth, h(gig.updateGig));
r.get('/gigs/:id/applicants', auth, h(gig.applicants));
r.post('/gigs/:id/apply', auth, sensitiveLimiter, h(gig.apply));
r.post('/gigs/:id/report', auth, sensitiveLimiter, h(gig.report));
r.get('/work-profile', auth, h(gig.getWorkProfile));
r.put('/work-profile', auth, h(gig.saveWorkProfile));
r.get('/admin-ops/gigs', auth, requireRole('ADMIN'), h(gig.adminGigs));
r.patch('/admin-ops/gigs/:id', auth, requireRole('ADMIN'), h(gig.adminUpdateGig));
r.get('/referrals', auth, h(core.listReferrals));
r.post('/referrals', auth, requireRole(...PROVIDERS), requireVerifiedProvider, h(core.createReferral));
r.post('/referrals/:id/respond', auth, requireRole(...PROVIDERS), h(core.respondReferral));

// Support
r.get('/support/tickets', auth, h(core.myTickets));
r.get('/support/tickets/:id', auth, h(support.myTicket));
r.post('/support/tickets/:id/messages', auth, sensitiveLimiter, h(support.replyMyTicket));
// Help bubble live chat (signed-in users and visitors)
r.get('/support/chat', optionalAuth, h(support.getChat));
r.post('/support/chat', optionalAuth, marketingLimiter, h(support.postChat));
r.post('/support/tickets', auth, sensitiveLimiter, h(core.createTicket));

// Availability (doctor / nurse / lab calendars)
r.get('/availability/me', auth, requireRole(...PROVIDERS), h(sched.myAvailability));
r.put('/availability/me', auth, requireRole(...PROVIDERS), h(sched.setAvailability));
r.post('/availability/me/blocks', auth, requireRole(...PROVIDERS), h(sched.addBlock));
r.delete('/availability/me/blocks/:id', auth, requireRole(...PROVIDERS), h(sched.removeBlock));
r.get('/availability/:userId/slots', auth, h(sched.providerSlots));
r.get('/availability/:userId/days', auth, h(sched.providerDays));

// Personal health record
r.get('/health/timeline', auth, requireRole('PATIENT'), h(health.timeline));
r.get('/health/reminders', auth, h(health.listReminders));
r.post('/health/reminders', auth, h(health.createReminder));
r.put('/health/reminders/:id', auth, h(health.updateReminder));
r.post('/health/reminders/:id/log', auth, h(health.logDose));
r.delete('/health/reminders/:id', auth, h(health.deleteReminder));
r.get('/health/family', auth, h(health.listFamily));
r.post('/health/family', auth, h(health.addFamily));
r.put('/health/family/:id', auth, h(health.updateFamily));
r.delete('/health/family/:id', auth, h(health.deleteFamily));
r.get('/health/vaccinations', auth, h(health.listVaccinations));
r.post('/health/vaccinations', auth, h(health.addVaccination));
r.delete('/health/vaccinations/:id', auth, h(health.deleteVaccination));
r.get('/health/documents', auth, h(health.listDocuments));
r.post('/health/documents', auth, h(health.addDocument));
r.delete('/health/documents/:id', auth, h(health.deleteDocument));
r.get('/health/emergency-card', auth, requireRole('PATIENT'), h(health.myEmergencyCard));
r.post('/health/emergency-card/rotate', auth, requireRole('PATIENT'), h(health.rotateEmergencyCard));

// Donations: funds, patient cases, blood & organ
r.get('/donations/campaigns', auth, h(don.listCampaigns));
r.post('/donations/campaigns', auth, sensitiveLimiter, h(don.createCampaign));
r.get('/donations/general', auth, h(cases.getGeneral));
r.get('/donations/mine', auth, h(cases.myDonations));
r.get('/donations/campaigns/:id', auth, h(don.getCampaign));
// Treatment requests: verified providers discuss, offer to treat, then vote anonymously
r.get('/cases', auth, h(cases.listCases));
r.get('/cases/:id', auth, h(cases.getCase));
r.post('/cases/:id/notes', auth, sensitiveLimiter, h(cases.addNote));
r.post('/cases/:id/bids', auth, requireRole('DOCTOR', 'INSTITUTION'), sensitiveLimiter, h(cases.placeBid));
r.delete('/cases/:id/bids/mine', auth, requireRole('DOCTOR', 'INSTITUTION'), h(cases.withdrawBid));
r.post('/cases/:id/vote', auth, requireRole('DOCTOR', 'INSTITUTION'), sensitiveLimiter, h(cases.vote));
r.post('/donations/campaigns/:id/donate', auth, requireRole('PATIENT'), sensitiveLimiter, h(don.donate));
r.get('/donations/campaigns/:id/pledges', auth, h(don.campaignPledges));
r.get('/donations/campaigns/:id/transfers', auth, h(don.pendingTransfers));
r.post('/donations/:donationId/sent', auth, requireRole('PATIENT'), h(don.markSent));
r.post('/admin-ops/donations/:donationId/discard', auth, requireRole('ADMIN'), h(don.discardDonation));
r.post('/donations/:donationId/received', auth, requireRole('INSTITUTION', 'ADMIN'), h(don.confirmTransfer));
r.post('/donations/eligibility', auth, h(don.bloodEligibility));
r.get('/donations/pledges', auth, h(don.myPledges));
r.get('/donations/visits', auth, h(don.facilityVisits));
r.get('/admin-ops/donation-visits', auth, requireRole('ADMIN'), h(don.adminVisits));
r.post('/donations/pledges', auth, h(don.createPledge));
r.patch('/donations/pledges/:id', auth, h(don.updatePledge));
r.get('/donations/organ-registry', auth, h(don.getOrganRegistration));
r.post('/donations/organ-registry', auth, h(don.registerOrganDonor));
r.delete('/donations/organ-registry', auth, h(don.withdrawOrganDonor));
r.get('/donations/centers', auth, h(don.listCenters));

// Insurance catalogue
r.get('/insurance/plans', auth, h(don.listInsurancePlans));
r.post('/insurance/policies/:id/pay', auth, requireRole('PATIENT'), sensitiveLimiter, h(don.payPremium));
r.post('/insurance/plans/:id/enrol', auth, requireRole('PATIENT'), sensitiveLimiter, h(don.requestEnrolment));

// Institution management
const I = [auth, requireRole('INSTITUTION')];
// Emergency: going to a hospital yourself (the hospital accepts and gets ready before you arrive)
const PT = [auth, requireRole('PATIENT')];
r.get('/er/hospitals', ...PT, h(er.nearbyHospitals));
r.get('/er/unlisted', ...PT, h(er.unlistedHospitals));
r.get('/er/arrivals', ...PT, h(er.myArrivals));
r.post('/er/arrivals', ...PT, sensitiveLimiter, h(er.createArrival));
r.post('/er/arrivals/:id/location', ...PT, h(er.patientLocation));
r.post('/er/arrivals/:id/cancel', ...PT, h(er.cancelArrival));
r.post('/er/arrivals/:id/arrived', ...PT, h(er.patientArrived));
r.get('/institution/er', ...I, h(er.hospitalBoard));
r.patch('/institution/er', ...I, h(er.updateBoard));
r.post('/institution/er/:id/respond', ...I, requireVerifiedProvider, h(er.respondArrival));
r.post('/institution/er/:id/status', ...I, h(er.hospitalStatus));
r.get('/institution/affiliations', auth, h(inst.myAffiliations));
r.post('/institution/affiliations/:id', auth, h(inst.respondAffiliation));
r.get('/institution/profile', ...I, h(inst.getInstitution));
r.patch('/institution/profile', ...I, h(inst.updateInstitution));
r.get('/institution/stats', ...I, h(inst.institutionStats));
r.get('/institution/reports', ...I, h(inst.institutionReports));
r.get('/institution/departments', ...I, h(inst.listDepartments));
r.post('/institution/departments', ...I, h(inst.createDepartment));
r.patch('/institution/departments/:id', ...I, h(inst.updateDepartment));
r.delete('/institution/departments/:id', ...I, h(inst.deleteDepartment));
r.get('/institution/staff', ...I, h(inst.listStaff));
r.post('/institution/staff', ...I, h(inst.inviteStaff));
r.patch('/institution/staff/:id', ...I, h(inst.updateStaff));
r.get('/institution/patients', ...I, hidePatientDetails, h(inst.listInstPatients));
r.post('/institution/patients', ...I, requireVerifiedProvider, h(inst.enrolPatient));
r.patch('/institution/patients/:id', ...I, h(inst.updateInstPatient));

// Pharmacy operations: stock intake, audits, POS, customers
const P = [auth, requireRole('PHARMACY')];
r.get('/pharmacy-ops/alerts', ...P, h(ph.stockAlerts));
r.get('/pharmacy-ops/intake', ...P, h(ph.listIntakes));
r.post('/pharmacy-ops/intake', ...P, h(ph.stockIntake));
r.get('/pharmacy-ops/audit', ...P, h(ph.listAudits));
r.post('/pharmacy-ops/audit', ...P, h(ph.stockAudit));
r.post('/pharmacy-ops/pos/checkout', ...P, requireVerifiedProvider, h(ph.posCheckout));
r.get('/pharmacy-ops/pos/sales', ...P, h(ph.listSales));
r.get('/pharmacy-ops/customers', ...P, hidePatientDetails, h(ph.customers));
r.get('/pharmacy-ops/prescriptions', ...P, hidePatientDetails, h(ph.routedPrescriptions));

// Labs
r.get('/lab-results/:id/pdf', auth, h(labCore.getResultPdf));
r.get('/labs/catalog', auth, h(lab.searchCatalog));
r.get('/lab-ops/catalog', auth, requireRole('LAB'), h(lab.myCatalog));
r.post('/lab-ops/catalog', auth, requireRole('LAB'), h(lab.addCatalog));
r.patch('/lab-ops/catalog/:id', auth, requireRole('LAB'), h(lab.updateCatalog));
r.delete('/lab-ops/catalog/:id', auth, requireRole('LAB'), h(lab.deleteCatalog));

// Doctor extras
r.get('/doctor-ops/stats', auth, requireRole('DOCTOR'), h(lab.doctorStats));
r.get('/doctor-ops/lab-requests', auth, requireRole('DOCTOR'), h(lab.doctorLabResults));
r.post('/doctor-ops/lab-requests', auth, requireRole('DOCTOR'), requireVerifiedProvider, h(lab.doctorLabRequest));

// Direct card payment with split settlement (provider/institution paid straight to their bank)
r.post('/payments/card', auth, requireRole('PATIENT'), sensitiveLimiter, h(direct.startCardPayment));
// Booking deposit: GET what is due for a booking, POST to pay it by card (split at payment time).
r.get('/booking-deposit', auth, h(async (req: any, res: any) => {
  const { depositFor } = await import('../services/deposits');
  const d = await depositFor(String(req.query.payableType || ''), String(req.query.payableId || ''));
  if (!d || (d.payerId !== req.user.userId && d.providerUserId !== req.user.userId)) return res.json(null);
  const { cancelPolicy } = await import('../services/deposits');
  res.json({ id: d.id, payableType: d.payableType, payableId: d.payableId, amount: Number(d.amount), status: d.status, dueAt: d.dueAt, paidAt: d.paidAt, noShowAt: d.noShowAt, disputeStatus: d.disputeStatus, refundedAmount: d.refundedAmount == null ? null : Number(d.refundedAmount), feeKept: d.feeKept == null ? null : Number(d.feeKept), policy: await cancelPolicy() });
}));
r.post('/booking-deposit/no-show', auth, h(async (req: any, res: any) => {
  const { reportNoShow } = await import('../services/deposits');
  res.json(await reportNoShow(req.user.userId, String(req.body?.payableType || ''), String(req.body?.payableId || '')));
}));
r.post('/booking-deposit/dispute', auth, requireRole('PATIENT'), h(async (req: any, res: any) => {
  const { disputeNoShow } = await import('../services/deposits');
  res.json(await disputeNoShow(req.user.userId, String(req.body?.payableType || ''), String(req.body?.payableId || ''), String(req.body?.note || '').slice(0, 500)));
}));
r.post('/booking-deposit', auth, requireRole('PATIENT'), sensitiveLimiter, h(async (req: any, res: any) => {
  const { startDepositPayment } = await import('../services/deposits');
  res.json(await startDepositPayment(req.user.userId, req.body));
}));
r.get('/coins/bill', auth, requireRole('PATIENT'), h(direct.coinPartStatus));
r.post('/coins/bill', auth, requireRole('PATIENT'), sensitiveLimiter, h(direct.applyCoinPart));
r.delete('/coins/bill', auth, requireRole('PATIENT'), sensitiveLimiter, h(direct.removeCoinPart));

// Provider earnings & payouts (Bolt-style)
r.get('/earnings', auth, requireRole(...PROVIDERS), h(fin.myEarnings));
r.get('/earnings/banks', auth, requireRole(...PROVIDERS), h(fin.payoutBanks));
r.post('/earnings/bank', auth, requireRole(...PROVIDERS), sensitiveLimiter, h(fin.setPayoutBank));
r.post('/earnings/cash-out', auth, requireRole(...PROVIDERS), requireVerifiedProvider, sensitiveLimiter, h(fin.cashOut));
r.post('/earnings/settle', auth, requireRole(...PROVIDERS), sensitiveLimiter, h(fin.settleDebt));

// Privacy (NDPR / GDPR)
r.get('/privacy/export', auth, sensitiveLimiter, h(priv.exportData));
r.post('/privacy/delete', auth, sensitiveLimiter, h(priv.deleteAccount));
r.get('/privacy/access-log', auth, h(priv.myAccessLog));

// Admin extensions
const A = [auth, requireRole('ADMIN')];
r.get('/admin-ops/coin-donations', ...A, h(quest.coinDonationReport));
r.get('/admin-ops/quests', ...A, h(quest.getSettings));
r.put('/admin-ops/quests', ...A, requireSuperAdmin, h(quest.putSettings));
// Donation partner NGO (receives donations directly) and transfers waiting for confirmation
r.get('/admin-ops/donation-partner', ...A, h(don.getPartner));
r.get('/admin-ops/banks', ...A, h(fin.payoutBanks));
r.get('/admin-ops/bank-reviews', ...A, h(fin.bankReviews));
r.get('/admin-ops/cash-checks', ...A, h(async (req: any, res: any) => { const c = await import('../services/cashChecks'); res.json(await c.listDisputes(['OPEN', 'CHARGED', 'CLOSED'].includes(String(req.query.status)) ? String(req.query.status) : 'OPEN')); }));
r.post('/admin-ops/cash-checks/:id', ...A, h(async (req: any, res: any) => {
  const c = await import('../services/cashChecks');
  const out = await c.decideDispute(req.params.id, req.body?.charge === true, String(req.body?.note || '').slice(0, 500), req.user.userId);
  await (await import('../config/prisma')).prisma.adminAuditLog.create({ data: { actorId: req.user.userId, action: req.body?.charge === true ? 'CASH_JOB_CHARGED' : 'CASH_JOB_CLOSED', targetType: 'Payment', targetId: req.params.id, detail: String(req.body?.note || '').slice(0, 500) } });
  res.json(out);
}));
r.get('/admin-ops/no-shows', ...A, h(async (req: any, res: any) => { const d = await import('../services/deposits'); res.json(await d.listNoShowDisputes(['OPEN', 'FEE', 'REFUND'].includes(String(req.query.status)) ? String(req.query.status) : 'OPEN')); }));
r.post('/admin-ops/no-shows/:id', ...A, h(async (req: any, res: any) => {
  const d = await import('../services/deposits');
  const r2 = await d.decideNoShow(req.params.id, req.body?.fee === true, String(req.body?.note || '').slice(0, 500));
  const { prisma } = await import('../config/prisma');
  await prisma.adminAuditLog.create({ data: { actorId: req.user.userId, action: req.body?.fee === true ? 'NO_SHOW_FEE' : 'NO_SHOW_REFUND', targetType: 'BookingDeposit', targetId: req.params.id, detail: String(req.body?.note || '').slice(0, 500) } });
  res.json({ ok: true, status: r2?.status });
}));
r.get('/admin-ops/cash-risk', ...A, h(async (_req: any, res: any) => { const c = await import('../services/cashChecks'); res.json(await c.cashRisk()); }));
r.post('/admin-ops/bank-reviews/:id', ...A, h(fin.decideBank));
r.get('/admin-ops/insurance-broker', ...A, h(don.getBroker));
r.put('/admin-ops/insurance-broker', ...A, requireSuperAdmin, h(don.putBroker));
r.put('/admin-ops/donation-partner', ...A, requireSuperAdmin, h(don.putPartner));
r.get('/admin-ops/donations/pending', ...A, h(don.adminPendingDonations));
r.get('/admin-ops/stats', ...A, h(adm.platformStats));
r.get('/admin-ops/activity', ...A, h(adm.activity));
r.get('/admin-ops/verifications', ...A, h(adm.verificationQueue));
r.post('/admin-ops/verifications/:userId', ...A, h(adm.decideVerification));
r.post('/admin-ops/nurses/:userId/upgrade', ...A, h(adm.upgradeGraduateNurse));
r.post('/admin-ops/verifications/:userId/contact', ...A, sensitiveLimiter, h(adm.contactProvider));
r.get('/admin-ops/campaigns', ...A, h(adm.campaignQueue));
r.post('/admin-ops/campaigns/:id', ...A, h(adm.decideCampaign));
r.get('/admin-ops/campaigns/:id/bids', ...A, h(cases.adminBids));
r.post('/admin-ops/campaigns/:id/advance', ...A, h(cases.adminAdvance));
// Money the partner NGO paid out of a fund; donors are told what their donation paid for
r.get('/admin-ops/disbursements', ...A, h(cases.listDisbursements));
r.post('/admin-ops/disbursements', ...A, h(cases.recordDisbursement));
r.get('/admin-ops/kyc', ...A, h(adm.kycList));
r.post('/admin-ops/kyc/remind', ...A, h(adm.kycRemind));
r.get('/admin-ops/kyc/:id', ...A, h(adm.kycDetail));
r.post('/admin-ops/kyc/:id/decide', ...A, h(adm.kycDecide));
r.get('/admin-ops/payouts', ...A, h(adm.payoutsOwed));
r.get('/admin-ops/catalog/:kind', ...A, h(adm.catalogList));
r.post('/admin-ops/catalog/:kind', ...A, h(adm.catalogUpsert));
r.delete('/admin-ops/catalog/:kind/:id', ...A, h(adm.catalogDelete));
r.post('/admin-ops/rates', ...A, h(adm.setRate));
r.get('/admin-ops/tickets', ...A, h(adm.listTickets));
r.post('/admin-ops/tickets/:id/reply', ...A, h(support.replyTicket));
r.get('/admin-ops/tickets/:id/messages', ...A, h(support.ticketThread));

// Marketing (super admin): links & QR codes, opens per device, leads, broadcasts, pixels
const SA = [auth, requireRole('ADMIN'), requireSuperAdmin];
r.get('/admin-ops/marketing/overview', ...SA, h(mkt.overview));
r.get('/admin-ops/marketing/devices', ...SA, h(mkt.devices));
r.get('/admin-ops/facilities/coverage', auth, requireRole('ADMIN'), h(fac.coverage));
r.get('/admin-ops/facilities', auth, requireRole('ADMIN'), h(fac.adminList));
r.post('/admin-ops/facilities', auth, requireRole('ADMIN'), h(fac.adminCreate));
r.patch('/admin-ops/facilities/:id', auth, requireRole('ADMIN'), h(fac.adminUpdate));
r.get('/admin-ops/marketing/links', ...SA, h(mkt.listLinks));
r.post('/admin-ops/marketing/links', ...SA, h(mkt.createLink));
r.patch('/admin-ops/marketing/links/:id', ...SA, h(mkt.updateLink));
r.get('/admin-ops/marketing/links/:id/qr.:fmt', ...SA, h(mkt.linkQr));
r.get('/admin-ops/marketing/leads/summary', ...SA, h(mkt.leadSummary));
r.patch('/admin-ops/marketing/leads/:id', ...SA, h(mkt.updateLead));
r.get('/admin-ops/marketing/leads/:id/messages', ...SA, h(support.leadThread));
r.post('/admin-ops/marketing/leads/:id/reply', ...SA, sensitiveLimiter, h(support.replyLead));
r.get('/admin-ops/marketing/leads.csv', ...SA, h(mkt.leadsCsv));
r.get('/admin-ops/marketing/invites', ...SA, h(mkt.inviteReport));
r.get('/admin-ops/marketing/settings', ...SA, h(mkt.getSettings));
r.put('/admin-ops/marketing/settings', ...SA, h(mkt.putSettings));
r.get('/admin-ops/marketing/broadcasts', ...SA, h(mkt.listBroadcasts));
r.get('/admin-ops/marketing/outreach', ...SA, h(mkt.outreachStatus));
r.post('/admin-ops/marketing/import', ...SA, sensitiveLimiter, h(mkt.importContacts));
r.get('/admin-ops/marketing/imports', ...SA, h(mkt.listImports));
r.get('/admin-ops/releases', ...SA, h(rel.listReleases));
r.post('/admin-ops/releases/announce', ...SA, sensitiveLimiter, h(rel.announce));
r.post('/admin-ops/marketing/broadcasts', ...SA, sensitiveLimiter, h(mkt.broadcast));

// Finance (fees are super-admin only)
r.get('/admin-ops/finance', ...A, h(fin.getFinanceSettings));
r.put('/admin-ops/finance', ...A, requireSuperAdmin, h(fin.updateFinanceSettings));
r.get('/admin-ops/balances', ...A, h(fin.providerBalances));
r.get('/admin-ops/ledger/:userId', ...A, h(fin.providerLedger));
r.post('/admin-ops/ledger/adjust', ...A, requireSuperAdmin, h(fin.adjustBalance));
r.get('/admin-ops/payout-runs', ...A, h(fin.listPayouts));
r.post('/admin-ops/payout-runs', ...A, requireSuperAdmin, h(fin.runPayoutsNow));
r.post('/admin-ops/payout-runs/:id/status', ...A, requireSuperAdmin, h(fin.setPayoutStatus));
r.get('/admin-ops/revenue', ...A, h(fin.revenue));

// Integration health (live checks against each provider)
r.get('/admin-ops/integrations', ...A, requireSuperAdmin, h(integ.integrationStatus));
r.post('/admin-ops/integrations/test-email', ...A, requireSuperAdmin, h(integ.testEmail));
r.post('/admin-ops/integrations/test-whatsapp', ...A, requireSuperAdmin, h(integ.testWhatsApp));
r.post('/admin-ops/integrations/test-sms', ...A, requireSuperAdmin, h(integ.testSms));

export default r;
