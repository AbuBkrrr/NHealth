import { Router } from 'express';
import { requireAuth, requireRole, requireVerifiedProvider, hidePatientContactUnlessVerified } from '../middleware/auth';
import { asyncHandler } from '../utils/asyncHandler';
import * as pharmacy from '../controllers/pharmacyController';

const router = Router();

router.use(requireAuth, requireRole('PHARMACY'));
// Only verified providers can act on patients; reading data and editing their own profile stays open.
// Stock and suppliers can be set up before verification; patients' contact details stay hidden until then.
router.use((req, res, next) => (req.method === 'GET' ? (/^\/(profile|availability|stats|inventory|suppliers)/.test(req.path) ? next() : hidePatientContactUnlessVerified(req, res, next)) : req.path.startsWith('/profile') || req.path.startsWith('/availability') || req.path.startsWith('/inventory') || req.path.startsWith('/suppliers') ? next() : requireVerifiedProvider(req, res, next)));

router.get('/profile', asyncHandler(pharmacy.getProfile));
router.patch('/profile', asyncHandler(pharmacy.updateProfile));

router.get('/stats', asyncHandler(pharmacy.getStats));

router.get('/inventory', asyncHandler(pharmacy.listInventory));
router.post('/inventory', asyncHandler(pharmacy.createInventoryItem));
router.patch('/inventory/:id', asyncHandler(pharmacy.updateInventoryItem));
router.delete('/inventory/:id', asyncHandler(pharmacy.deleteInventoryItem));

router.get('/suppliers', asyncHandler(pharmacy.listSuppliers));
router.post('/suppliers', asyncHandler(pharmacy.createSupplier));
router.patch('/suppliers/:id', asyncHandler(pharmacy.updateSupplier));
router.delete('/suppliers/:id', asyncHandler(pharmacy.deleteSupplier));

router.get('/orders', asyncHandler(pharmacy.listOrders));
router.get('/orders/:id', asyncHandler(pharmacy.getOrderDetail));
router.post('/orders/:id/status', asyncHandler(pharmacy.updateOrderStatus));

export default router;
