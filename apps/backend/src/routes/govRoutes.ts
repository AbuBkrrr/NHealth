import { Router } from 'express';
import { requireAuth, requireRole, requireSuperAdmin } from '../middleware/auth';
import { asyncHandler } from '../utils/asyncHandler';
import { sensitiveLimiter } from '../middleware/rateLimit';
import * as gov from '../controllers/govController';
import * as kschma from '../controllers/kschmaController';

/** Government console: officials see their own state; admins any state; super admins manage the accounts. */
export const govRouter = Router();
govRouter.use(requireAuth);
govRouter.get('/overview', requireRole('GOVERNMENT', 'ADMIN'), asyncHandler(gov.govOverview));
govRouter.post('/budget', requireRole('GOVERNMENT', 'ADMIN'), asyncHandler(gov.govAddBudget));
govRouter.patch('/budget/:id', requireRole('GOVERNMENT', 'ADMIN'), asyncHandler(gov.govUpdateBudget));
govRouter.delete('/budget/:id', requireRole('GOVERNMENT', 'ADMIN'), asyncHandler(gov.govDeleteBudget));
govRouter.get('/accounts', requireRole('ADMIN'), requireSuperAdmin, asyncHandler(gov.listGovAccounts));
govRouter.post('/accounts', requireRole('ADMIN'), requireSuperAdmin, asyncHandler(gov.createGovAccount));
govRouter.patch('/accounts/:id', requireRole('ADMIN'), requireSuperAdmin, asyncHandler(gov.updateGovAccount));
govRouter.get('/facility-search', requireRole('GOVERNMENT', 'ADMIN'), asyncHandler(gov.searchFacilities));
govRouter.get('/institution-search', requireRole('GOVERNMENT', 'ADMIN'), asyncHandler(gov.searchInstitutions));
govRouter.get('/ambulances', requireRole('GOVERNMENT', 'ADMIN'), asyncHandler(gov.govAmbulances));
govRouter.patch('/ambulances/:id', requireRole('GOVERNMENT', 'ADMIN'), asyncHandler(gov.govTagAmbulance));

/** Desk officers at public facilities. */
export const deskRouter = Router();
deskRouter.use(requireAuth, requireRole('DESK_OFFICER'));
deskRouter.get('/me', asyncHandler(gov.deskMe));
deskRouter.get('/patients', asyncHandler(gov.deskFindPatients));
deskRouter.post('/patients', asyncHandler(gov.deskRegisterPatient));
deskRouter.post('/phone-code', sensitiveLimiter, asyncHandler(gov.deskSendPhoneCode));
deskRouter.post('/visits', asyncHandler(gov.deskCheckIn));
deskRouter.put('/resources', asyncHandler(gov.deskSaveResources));
deskRouter.get('/offline-cache', asyncHandler(gov.deskOfflineCache));
deskRouter.get('/patients/:id/card', asyncHandler(gov.deskPatientCard));
deskRouter.post('/patients/:id/card', asyncHandler(gov.deskReissueCard));
deskRouter.put('/card-design', asyncHandler(gov.deskSaveCardDesign));

/** KSCHMA staff review claims for covered visits in their state; admins can open any state. */
export const kschmaRouter = Router();
kschmaRouter.use(requireAuth, requireRole('KSCHMA', 'ADMIN'));
kschmaRouter.get('/overview', asyncHandler(kschma.kschmaOverview));
kschmaRouter.get('/claims', asyncHandler(kschma.kschmaClaims));
kschmaRouter.patch('/claims/:id', asyncHandler(kschma.kschmaReview));
kschmaRouter.get('/enrollees', asyncHandler(kschma.kschmaEnrollees));
