import { Router } from 'express';
import { requireAuth, requireRole, requireSuperAdmin } from '../middleware/auth';
import * as ussd from '../controllers/ussdController';
import { asyncHandler } from '../utils/asyncHandler';
import * as admin from '../controllers/adminController';

const router = Router();

router.use(requireAuth, requireRole('ADMIN'));

router.get('/stats', asyncHandler(admin.getStats));

router.get('/users', asyncHandler(admin.listUsers));
router.post('/users/verify-reminders', asyncHandler(admin.sendVerifyReminders));
router.get('/users/:id', asyncHandler(admin.getUserDetail));
router.patch('/users/:id/status', asyncHandler(admin.setUserStatus));
router.patch('/users/:id/role', requireSuperAdmin, asyncHandler(admin.changeUserRole));

// Everything below manages admin accounts themselves - super admin only.
router.get('/admins', requireSuperAdmin, asyncHandler(admin.listAdmins));
router.get('/ussd', requireSuperAdmin, asyncHandler(ussd.adminGetUssd));
router.put('/ussd', requireSuperAdmin, asyncHandler(ussd.adminSaveUssd));
router.post('/admins', requireSuperAdmin, asyncHandler(admin.createAdmin));
router.patch('/admins/:id', requireSuperAdmin, asyncHandler(admin.updateAdmin));
router.delete('/admins/:id', requireSuperAdmin, asyncHandler(admin.deleteAdmin));

router.get('/audit-log', requireSuperAdmin, asyncHandler(admin.listAuditLog));

export default router;
