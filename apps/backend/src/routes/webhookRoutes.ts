import { Router } from 'express';
import { asyncHandler } from '../utils/asyncHandler';
import {
  fincraWebhook,
  monnifyWebhook,
  flutterwaveWebhook,
  payscrowWebhook,
  paystackWebhook,
  diditWebhook,
} from '../controllers/webhookController';

import { env } from '../config/env';
import { validSignature, messagesFrom, handleInbound } from '../services/waBot';

const router = Router();

// WhatsApp (Meta Cloud API): GET is Meta's one-time check of the callback URL; POST delivers incoming messages.
router.get('/whatsapp', (req, res) => {
  const ok = req.query['hub.mode'] === 'subscribe' && !!env.raw.WHATSAPP_VERIFY_TOKEN && req.query['hub.verify_token'] === env.raw.WHATSAPP_VERIFY_TOKEN;
  if (!ok) return res.sendStatus(403);
  res.type('text/plain').send(String(req.query['hub.challenge'] || ''));
});
router.post('/whatsapp', (req, res) => {
  if (!validSignature((req as any).rawBody || '', req.get('x-hub-signature-256'))) return res.sendStatus(401);
  res.sendStatus(200); // answer Meta at once; replies are sent separately
  for (const m of messagesFrom(req.body)) handleInbound(m).catch((e) => console.error('[whatsapp] inbound failed', e?.message || e));
});

router.post('/paystack', asyncHandler(paystackWebhook));
router.post('/flutterwave', asyncHandler(flutterwaveWebhook));
router.post('/fincra', asyncHandler(fincraWebhook));
router.post('/monnify', asyncHandler(monnifyWebhook));
router.post('/payscrow', asyncHandler(payscrowWebhook));
router.post('/didit', asyncHandler(diditWebhook));

export default router;
