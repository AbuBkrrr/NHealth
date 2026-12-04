import { Router } from 'express';
import { requireAuth } from '../middleware/auth';
import { asyncHandler } from '../utils/asyncHandler';
import * as payment from '../controllers/paymentController';

const router = Router();

router.use(requireAuth);

router.post('/', asyncHandler(payment.createPayment));
router.get('/mine', asyncHandler(payment.listMyPayments));
router.get('/incoming', asyncHandler(payment.listIncomingPayments));
router.get('/:id', asyncHandler(payment.getPayment));
router.get('/:id/receipt.pdf', asyncHandler(payment.getReceiptPdf));
router.post('/:id/confirm', asyncHandler(payment.confirmPayment));
router.post('/:id/cancel', asyncHandler(payment.cancelPayment));
// Cash jobs: the patient says whether they paid; the provider can report a no-show.
router.post('/:id/cash-answer', asyncHandler(async (req, res) => { const { patientAnswer } = await import('../services/cashChecks'); res.json(await patientAnswer(req.params.id, req.user!.userId, req.body?.paid === true, String(req.body?.note || '').slice(0, 500))); }));
router.post('/:id/no-show', asyncHandler(async (req, res) => { const { reportNoShow } = await import('../services/cashChecks'); res.json(await reportNoShow(req.params.id, req.user!.userId)); }));

export default router;
