// SMS through SMSala (https://smsala.com/en/developers/sms-api/): marketing broadcasts to people who opted in,
// and phone-number verification codes (sent as OTP messages). Without SMSALA_API_TOKEN nothing is sent
// (dev logs the message instead).
import { env } from '../config/env';
import { http } from './http';
import { normalisePhone } from './whatsapp';

export const smsReady = () => !!(env.raw.SMSALA_API_TOKEN && env.raw.SMSALA_SENDER_ID);

/** SMSala's reason for the last failed send (shown to admins on the test button). */
export let lastSmsError = '';

/** True when SMSala accepted the message. */
export async function sendSms(to: string, text: string, kind: 'promo' | 'otp' = 'promo'): Promise<boolean> {
  const phone = normalisePhone(to);
  if (!phone) return false;
  if (!smsReady()) {
    if (env.nodeEnv !== 'production') console.log(`[sms:dev] to=${phone}: ${text}`);
    return false;
  }
  const unicode = /[^\x00-\x7F]/.test(text);
  try {
    const r = await http.post(`${env.raw.SMSALA_BASE_URL.replace(/\/$/, '')}/SendSmsV2`, {
      apiToken: env.raw.SMSALA_API_TOKEN,
      messageType: kind === 'otp' ? '3' : '1', // 1 promotional, 2 transactional, 3 OTP
      messageEncoding: unicode ? '8' : '1',
      destinationAddress: phone,
      sourceAddress: env.raw.SMSALA_SENDER_ID,
      messageText: text,
    }, { headers: { Authorization: `Bearer ${env.raw.SMSALA_API_TOKEN}` }, timeout: 15000 });
    const first = Array.isArray(r.data) ? r.data[0] : r.data;
    const status = String(first?.Status ?? first?.status ?? '');
    if (first?.IsSuccess === false || (status && !/success|submitted|accepted|queued/i.test(status))) {
      lastSmsError = String(first?.ErrorDescription || first?.Message || first?.message || status).slice(0, 200);
      console.error('[sms] rejected', lastSmsError);
      return false;
    }
    return true;
  } catch (e: any) {
    lastSmsError = String(e?.response?.data?.ErrorDescription || e?.response?.data?.message || e?.message || 'unknown error').slice(0, 200);
    console.error('[sms] send failed', lastSmsError);
    return false;
  }
}
