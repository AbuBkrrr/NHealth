import { Router } from 'express';
import { requireAuth, requireRole, requireVerifiedProvider, hidePatientContactUnlessVerified } from '../middleware/auth';
import { asyncHandler } from '../utils/asyncHandler';
import * as ambulance from '../controllers/ambulanceController';
import * as ussd from '../controllers/ussdController';

const router = Router();

router.use(requireAuth, requireRole('AMBULANCE'));
// Only verified providers can act on patients; editing their own profile stays open.
// Unverified providers can see requests, but without patients' phone numbers, addresses or locations, and can't accept them.
router.use((req, res, next) => (req.method === 'GET' ? (/^\/(profile|availability|stats|inventory|suppliers)/.test(req.path) ? next() : hidePatientContactUnlessVerified(req, res, next)) : req.path.startsWith('/profile') || req.path.startsWith('/availability') ? next() : requireVerifiedProvider(req, res, next)));

router.get('/profile', asyncHandler(ambulance.getProfile));
router.patch('/profile', asyncHandler(ambulance.updateProfile));
router.patch('/availability', asyncHandler(ambulance.setAvailability));
router.post('/location', asyncHandler(ambulance.updateLocation));

router.get('/stats', asyncHandler(ambulance.getStats));

router.get('/requests/available', asyncHandler(ambulance.listAvailableRequests));
// Calls from the USSD emergency line (any phone, no data)
router.get('/ussd-alerts', asyncHandler(ussd.ambulanceUssdAlerts));
router.post('/ussd-alerts/:id/accept', asyncHandler(ussd.ambulanceAcceptUssd));
router.post('/ussd-alerts/:id/close', asyncHandler(ussd.ambulanceCloseUssd));
router.get('/requests/mine', asyncHandler(ambulance.listMyRequests));
router.get('/requests/:id', asyncHandler(ambulance.getRequestDetail));
router.post('/requests/:id/accept', asyncHandler(ambulance.acceptRequest));
router.post('/requests/:id/status', asyncHandler(ambulance.updateRequestStatus));

export default router;
