import { afterEach, describe, expect, it, vi } from 'vitest';
import { env } from '../src/config/env';
import { http } from '../src/services/http';
import { prisma } from '../src/config/prisma';
import { sendSms } from '../src/services/sms';
import { sendWahaText, resetWahaCache } from '../src/services/whatsapp';
import { outreachRoutes } from '../src/controllers/platform/marketing';
import { sendMarketingEmail, brevoQuota } from '../src/services/email';

const R = env.raw as any;
const saved = { ...R };
afterEach(() => { Object.assign(R, saved); for (const k of Object.keys(R)) if (!(k in saved)) delete R[k]; vi.restoreAllMocks(); });

describe('marketing outreach providers', () => {
  it('sends a promotional SMS through SMSala', async () => {
    Object.assign(R, { SMSALA_API_TOKEN: 'tok', SMSALA_SENDER_ID: 'NHealth' });
    const post = vi.spyOn(http, 'post').mockResolvedValue({ data: [{ Status: 'Success', Remarks: 'Message Submitted' }] } as any);
    expect(await sendSms('08031234567', 'Hello')).toBe(true);
    const [url, body, opts] = post.mock.calls[0] as any[];
    expect(url).toBe('https://api2.smsala.com/SendSmsV2');
    expect(body).toMatchObject({ apiToken: 'tok', messageType: '1', messageEncoding: '1', destinationAddress: '2348031234567', sourceAddress: 'NHealth', messageText: 'Hello' });
    expect(opts.headers.Authorization).toBe('Bearer tok');
    post.mockResolvedValue({ data: [{ Status: 'Failed' }] } as any);
    expect(await sendSms('08031234567', 'Hello')).toBe(false);
  });

  it('sends WhatsApp text through WAHA', async () => {
    Object.assign(R, { WAHA_URL: 'http://127.0.0.1:3000/', WAHA_API_KEY: 'k', WAHA_SESSION: 'default' });
    const post = vi.spyOn(http, 'post').mockResolvedValue({ data: {} } as any);
    expect(await sendWahaText('+234 803 123 4567', 'Hi')).toBe(true);
    expect(post.mock.calls[0][0]).toBe('http://127.0.0.1:3000/api/sendText');
    expect(post.mock.calls[0][1]).toEqual({ session: 'default', chatId: '2348031234567@c.us', text: 'Hi' });
    expect((post.mock.calls[0][2] as any).headers['X-Api-Key']).toBe('k');
  });

  it('sends marketing email through Brevo and stops at the daily limit', async () => {
    await prisma.platformSetting.deleteMany({ where: { key: 'brevo_usage' } });
    Object.assign(R, { BREVO_API_KEY: 'bk', BREVO_DAILY_LIMIT: 2, BREVO_SENDER: 'N-Health News <news@nhealth.com.ng>' });
    const post = vi.spyOn(http, 'post').mockResolvedValue({ status: 201, data: { messageId: 'x' } } as any);
    expect(await sendMarketingEmail('a@example.com', 'Hello', '<p>Hi</p>')).toBe(true);
    const [url, body, opts] = post.mock.calls[0] as any[];
    expect(url).toBe('https://api.brevo.com/v3/smtp/email');
    expect(body.sender).toEqual({ name: 'N-Health News', email: 'news@nhealth.com.ng' });
    expect(body.to).toEqual([{ email: 'a@example.com' }]);
    expect(opts.headers['api-key']).toBe('bk');
    expect(await sendMarketingEmail('b@example.com', 'Hello', '<p>Hi</p>')).toBe(true);
    expect(await brevoQuota()).toEqual({ used: 2, limit: 2, remaining: 0 });
    expect(await sendMarketingEmail('c@example.com', 'Hello', '<p>Hi</p>')).toBe(false);
    expect(post).toHaveBeenCalledTimes(2);
  });

  it('uses WAHA for campaigns only while its session is connected, else the official API', async () => {
    Object.assign(R, { WAHA_URL: 'http://waha:3000', WAHA_SESSION: 'default', WHATSAPP_TOKEN: 't', WHATSAPP_PHONE_NUMBER_ID: '1' });
    await prisma.platformSetting.deleteMany({ where: { key: 'marketing' } });
    const get = vi.spyOn(http, 'get').mockResolvedValue({ data: { status: 'WORKING', me: { id: '2348031234567@c.us' } } } as any);
    resetWahaCache();
    expect((await outreachRoutes()).whatsapp).toBe('waha');
    expect(get.mock.calls[0][0]).toBe('http://waha:3000/api/sessions/default');
    get.mockResolvedValue({ data: { status: 'FAILED' } } as any);
    resetWahaCache();
    expect((await outreachRoutes()).whatsapp).toBe('official');
    get.mockRejectedValue(new Error('down'));
    resetWahaCache();
    delete R.WHATSAPP_TOKEN;
    expect((await outreachRoutes()).whatsapp).toBe(null);
  });
});
