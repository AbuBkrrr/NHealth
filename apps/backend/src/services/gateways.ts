import crypto from 'crypto';
import { env } from '../config/env';
import { http } from './http';

/**
 * Card / transfer / USSD payment gateways. The server NEVER trusts the browser's word that a payment
 * succeeded: every credit is granted only after verifying with the gateway API or a signed webhook.
 */
export type Gateway = 'paystack' | 'flutterwave' | 'fincra' | 'monnify';

export function enabledGateways(): Gateway[] {
  const g: Gateway[] = [];
  if (env.raw.PAYSTACK_SECRET_KEY) g.push('paystack');
  if (env.raw.FLUTTERWAVE_SECRET_KEY) g.push('flutterwave');
  if (env.raw.FINCRA_SECRET_KEY) g.push('fincra');
  if (env.raw.MONNIFY_SECRET_KEY) g.push('monnify');
  return g;
}

export interface InitResult { checkoutUrl?: string; accessCode?: string; publicKey?: string; }

/** Per-payee shares settled straight to their subaccounts (flat amounts in NGN). The main account keeps the rest. */
export interface SplitShares { paystack?: { subaccount: string; amount: number }[]; flutterwave?: { id: string; amount: number }[] }

/**
 * How the money is shared at payment time.
 * - One receiver gets everything (e.g. a donation to the partner NGO): send it to that subaccount with no N-Health
 *   charge, and the receiver bears Paystack's fee (N-Health's share is 0, so it can't bear it - Paystack rejects that).
 * - Several receivers and nothing left for N-Health: fees are shared in proportion.
 * - Otherwise N-Health keeps the remainder (commission + booking fee) and bears the fees.
 */
/** Paystack's local card fee in kobo: 1.5% + ₦100 from ₦2,500, capped at ₦2,000. */
export const paystackFee = (kobo: number) => Math.min(200000, Math.ceil(kobo * 0.015) + (kobo >= 250000 ? 10000 : 0));

export function paystackSplit(shares: { subaccount: string; amount: number }[], kobo: number): Record<string, any> {
  const subs = shares.map((x) => ({ subaccount: x.subaccount, share: Math.round(x.amount * 100) })).filter((x) => x.share > 0);
  if (!subs.length) return {};
  const total = subs.reduce((t, x) => t + x.share, 0);
  if (subs.length === 1) {
    // One receiver (the usual case): Paystack's subaccount + flat transaction_charge form. The dynamic "split"
    // object is refused for small amounts ("Invalid sharing configuration, the total must be >= 100").
    const charge = Math.max(0, kobo - subs[0].share);
    // N-Health bears Paystack's fee only when its own charge covers it; otherwise the receiver does.
    return { subaccount: subs[0].subaccount, transaction_charge: charge, bearer: charge >= paystackFee(kobo) ? 'account' : 'subaccount' };
  }
  return { split: { type: 'flat', bearer_type: total >= kobo ? 'all-proportional' : 'account', subaccounts: subs } };
}

/** Turns a gateway's refusal into a clear message (its own reason), and logs it for the server admin. */
function gatewayError(name: string, e: any) {
  const why = e?.response?.data?.message || e?.message || 'unknown error';
  console.error(`[${name}] initialize failed`, e?.response?.status, JSON.stringify(e?.response?.data || {}).slice(0, 500));
  return Object.assign(new Error(`${name} could not start the payment: ${why}`), { status: e?.response?.status && e.response.status < 500 ? 400 : 502 });
}

export async function initialize(gateway: Gateway, o: { reference: string; amount: number; currency: string; email: string; name: string; callbackUrl: string; channels?: string[]; split?: SplitShares; description?: string }): Promise<InitResult> {
  if (gateway === 'paystack') {
    const kobo = Math.round(o.amount * 100);
    const r = await http.post('https://api.paystack.co/transaction/initialize', {
      email: o.email, amount: kobo, currency: o.currency, reference: o.reference, callback_url: o.callbackUrl,
      // no channel list: Paystack offers every payment method enabled on the account (card, bank transfer, USSD, QR,
      // pay with bank, Apple Pay, mobile money, OPay...) and new ones appear automatically when Paystack enables them
      ...(o.channels?.length ? { channels: o.channels } : {}), metadata: { name: o.name },
      ...paystackSplit(o.split?.paystack || [], kobo),
    }, { headers: { Authorization: `Bearer ${env.raw.PAYSTACK_SECRET_KEY}` } }).catch((e) => { throw gatewayError('Paystack', e); });
    return { checkoutUrl: r.data.data.authorization_url, accessCode: r.data.data.access_code, publicKey: env.raw.PAYSTACK_PUBLIC_KEY };
  }
  if (gateway === 'flutterwave') {
    const r = await http.post('https://api.flutterwave.com/v3/payments', {
      tx_ref: o.reference, amount: o.amount, currency: o.currency, redirect_url: o.callbackUrl,
      customer: { email: o.email, name: o.name }, payment_options: 'card,banktransfer,ussd,account,mobilemoneyghana,mpesa',
      customizations: { title: 'N-Health', description: o.description || 'N-Health coins top-up' },
      ...(o.split?.flutterwave?.length ? { subaccounts: o.split.flutterwave.map((x) => ({ id: x.id, transaction_charge_type: 'flat_subaccount', transaction_charge: Math.round(x.amount * 100) / 100 })) } : {}),
    }, { headers: { Authorization: `Bearer ${env.raw.FLUTTERWAVE_SECRET_KEY}` } }).catch((e) => { throw gatewayError('Flutterwave', e); });
    return { checkoutUrl: r.data.data.link, publicKey: env.raw.FLUTTERWAVE_PUBLIC_KEY };
  }
  throw Object.assign(new Error(gateway + ' checkout is handled by its own inline widget'), { status: 400 });
}

export interface VerifyResult { success: boolean; amount: number; currency: string; gatewayRef: string; raw: any; }

/** Asks the gateway itself whether `reference` was paid, and for how much. */
export async function verify(gateway: Gateway, reference: string): Promise<VerifyResult> {
  if (gateway === 'paystack') {
    const r = await http.get(`https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`,
      { headers: { Authorization: `Bearer ${env.raw.PAYSTACK_SECRET_KEY}` } });
    const d = r.data.data;
    return { success: d.status === 'success', amount: d.amount / 100, currency: d.currency, gatewayRef: String(d.id), raw: d };
  }
  if (gateway === 'flutterwave') {
    const r = await http.get(`https://api.flutterwave.com/v3/transactions/verify_by_reference?tx_ref=${encodeURIComponent(reference)}`,
      { headers: { Authorization: `Bearer ${env.raw.FLUTTERWAVE_SECRET_KEY}` } });
    const d = r.data.data;
    return { success: d.status === 'successful', amount: Number(d.amount), currency: d.currency, gatewayRef: String(d.id), raw: d };
  }
  if (gateway === 'fincra') {
    const r = await http.get(`https://api.fincra.com/checkout/payments/merchant-reference/${encodeURIComponent(reference)}`,
      { headers: { 'api-key': env.raw.FINCRA_SECRET_KEY! } });
    const d = r.data.data;
    return { success: d.status === 'success', amount: Number(d.amount), currency: d.currency, gatewayRef: String(d.reference), raw: d };
  }
  throw Object.assign(new Error('Verification for ' + gateway + ' happens through its signed webhook only'), { status: 400 });
}

const hmac = (algo: string, key: string, body: string) => crypto.createHmac(algo, key).update(body, 'utf8').digest('hex');
const safeEq = (a: string, b: string) => { try { return a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b)); } catch { return false; } };

/** Webhook authenticity check per gateway. Unconfigured secrets are rejected in production. */
export function verifyWebhookSignature(gateway: Gateway, rawBody: string, headers: Record<string, any>): boolean {
  const prod = env.nodeEnv === 'production';
  switch (gateway) {
    case 'paystack': {
      const k = env.raw.PAYSTACK_SECRET_KEY; if (!k) return !prod;
      return safeEq(String(headers['x-paystack-signature'] || ''), hmac('sha512', k, rawBody));
    }
    case 'flutterwave': {
      const k = env.raw.FLUTTERWAVE_WEBHOOK_HASH; if (!k) return !prod;
      return safeEq(String(headers['verif-hash'] || ''), k);
    }
    case 'fincra': {
      const k = env.raw.FINCRA_WEBHOOK_SECRET; if (!k) return !prod;
      return safeEq(String(headers['signature'] || ''), hmac('sha512', k, rawBody));
    }
    case 'monnify': {
      const k = env.raw.MONNIFY_SECRET_KEY; if (!k) return !prod;
      return safeEq(String(headers['monnify-signature'] || ''), hmac('sha512', k, rawBody));
    }
  }
  return false;
}

/** Refunds a verified transaction (full refund). */
export async function refund(gateway: Gateway, gatewayRef: string, amount: number) {
  if (gateway === 'paystack') {
    await http.post('https://api.paystack.co/refund', { transaction: gatewayRef, amount: Math.round(amount * 100) }, { headers: { Authorization: `Bearer ${env.raw.PAYSTACK_SECRET_KEY}` } });
  } else if (gateway === 'flutterwave') {
    await http.post(`https://api.flutterwave.com/v3/transactions/${encodeURIComponent(gatewayRef)}/refund`, { amount }, { headers: { Authorization: `Bearer ${env.raw.FLUTTERWAVE_SECRET_KEY}` } });
  } else {
    throw Object.assign(new Error('Refunds for ' + gateway + ' are processed manually'), { status: 400 });
  }
}
