// WhatsApp Business messages through the official WhatsApp Cloud API (WHATSAPP_API_BASE: Meta, or a gateway such as WhatsDesk).
// Marketing broadcasts can instead go through a self-hosted WAHA on a separate number (sendWahaText).
// Business-started messages must use templates approved in WhatsApp Manager (see docs/WHATSAPP.md):
//   nhealth_code   (Authentication) "{{1}} is your verification code."  + copy-code button
//   nhealth_update (Utility)        "N-Health: {{1}}"
//   nhealth_news   (Marketing)      "{{1}}"  + "Stop promotions" quick reply
// Without WHATSAPP_TOKEN / WHATSAPP_PHONE_NUMBER_ID nothing is sent (dev logs the message instead).
import { env } from '../config/env';
import { http } from './http';

/** Nigerian local numbers (080...) to international digits (23480...). */
export function normalisePhone(phone: string): string {
  let p = String(phone || '').replace(/[^\d+]/g, '');
  if (p.startsWith('+')) p = p.slice(1);
  if (p.startsWith('0') && p.length === 11) p = '234' + p.slice(1);
  return p;
}

export const whatsappReady = () => !!(env.raw.WHATSAPP_TOKEN && env.raw.WHATSAPP_PHONE_NUMBER_ID);
const clip = (s: string, n = 1000) => String(s).replace(/\s+/g, ' ').trim().slice(0, n); // template params can't contain newlines

async function send(to: string, template: string, params: string[], button?: { sub_type: string; index: string; parameters: any[] }) {
  const phone = normalisePhone(to);
  if (!phone) return false;
  if (!whatsappReady()) {
    if (env.nodeEnv !== 'production') console.log(`[whatsapp:dev] to=${phone} ${template}: ${params.join(' | ')}`);
    return false;
  }
  const components: any[] = [{ type: 'body', parameters: params.map((text) => ({ type: 'text', text: clip(text) })) }];
  if (button) components.push({ type: 'button', ...button });
  try {
    await http.post(`${env.raw.WHATSAPP_API_BASE.replace(/\/$/, '')}/${env.raw.WHATSAPP_API_VERSION}/${env.raw.WHATSAPP_PHONE_NUMBER_ID}/messages`,
      { messaging_product: 'whatsapp', to: phone, type: 'template', template: { name: template, language: { code: env.raw.WHATSAPP_TEMPLATE_LANG }, components } },
      { headers: { Authorization: `Bearer ${env.raw.WHATSAPP_TOKEN}` } });
    return true;
  } catch (e: any) {
    console.error('[whatsapp] send failed', e?.response?.data?.error?.message || e?.message);
    return false;
  }
}

/** A free-text reply. Only allowed within 24 hours of the person's last message to the business number. */
export async function sendWhatsAppText(to: string, text: string): Promise<boolean> {
  const phone = normalisePhone(to);
  if (!phone) return false;
  if (!whatsappReady()) {
    if (env.nodeEnv !== 'production') console.log(`[whatsapp:dev] to=${phone} text: ${text}`);
    return false;
  }
  try {
    await http.post(`${env.raw.WHATSAPP_API_BASE.replace(/\/$/, '')}/${env.raw.WHATSAPP_API_VERSION}/${env.raw.WHATSAPP_PHONE_NUMBER_ID}/messages`,
      { messaging_product: 'whatsapp', to: phone, type: 'text', text: { body: String(text).slice(0, 4000), preview_url: false } },
      { headers: { Authorization: `Bearer ${env.raw.WHATSAPP_TOKEN}` } });
    return true;
  } catch (e: any) {
    console.error('[whatsapp] reply failed', e?.response?.data?.error?.message || e?.message);
    return false;
  }
}

/** A one-time code (sign-in, phone check, password reset). */
export const sendWhatsAppCode = (to: string, code: string) =>
  send(to, env.raw.WHATSAPP_TEMPLATE_OTP, [code], { sub_type: 'url', index: '0', parameters: [{ type: 'text', text: code }] });

/** An account or service update (appointment, order, emergency, job). */
export const sendWhatsApp = (to: string, text: string) => send(to, env.raw.WHATSAPP_TEMPLATE_UPDATE, [text]);

/** A marketing message, only to people who opted in. */
export const sendWhatsAppNews = (to: string, text: string) => send(to, env.raw.WHATSAPP_TEMPLATE_NEWS, [text]);

// ------------------------------------------------------------------ WAHA (marketing only)
export const wahaReady = () => !!env.raw.WAHA_URL;
export let lastWahaError = '';

/** The WAHA session's state ('WORKING', 'SCAN_QR_CODE', 'FAILED', 'STOPPED', 'unreachable'), cached for a minute. */
let wahaCache: { at: number; status: string; number: string | null } | null = null;
export async function wahaStatus(fresh = false): Promise<{ status: string; number: string | null }> {
  if (!wahaReady()) return { status: 'not set up', number: null };
  if (!fresh && wahaCache && Date.now() - wahaCache.at < 60_000) return wahaCache;
  try {
    const r = await http.get(`${env.raw.WAHA_URL!.replace(/\/$/, '')}/api/sessions/${encodeURIComponent(env.raw.WAHA_SESSION)}`,
      { headers: env.raw.WAHA_API_KEY ? { 'X-Api-Key': env.raw.WAHA_API_KEY } : {}, timeout: 5000 });
    wahaCache = { at: Date.now(), status: String(r.data?.status || 'unknown'), number: r.data?.me?.id ? '+' + String(r.data.me.id).replace(/@.*/, '') : null };
  } catch { wahaCache = { at: Date.now(), status: 'unreachable', number: null }; }
  return wahaCache;
}
/** True when WAHA is set up and its WhatsApp session is connected. */
export const wahaWorking = async (fresh = false) => (await wahaStatus(fresh)).status === 'WORKING';
/** Tests only. */
export const resetWahaCache = () => { wahaCache = null; };

/** A free-text WhatsApp message through WAHA (https://waha.devlike.pro). Marketing broadcasts only. */
export async function sendWahaText(to: string, text: string): Promise<boolean> {
  const phone = normalisePhone(to);
  if (!phone) return false;
  if (!wahaReady()) {
    if (env.nodeEnv !== 'production') console.log(`[waha:dev] to=${phone}: ${text}`);
    return false;
  }
  try {
    await http.post(`${env.raw.WAHA_URL!.replace(/\/$/, '')}/api/sendText`, { session: env.raw.WAHA_SESSION, chatId: `${phone}@c.us`, text },
      { headers: env.raw.WAHA_API_KEY ? { 'X-Api-Key': env.raw.WAHA_API_KEY } : {}, timeout: 20000 });
    return true;
  } catch (e: any) {
    lastWahaError = String(e?.response?.data?.message || e?.message || 'unknown error').slice(0, 200);
    console.error('[waha] send failed', lastWahaError);
    return false;
  }
}
