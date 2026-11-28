import { describe, expect, it } from 'vitest';
import { senderAddress } from '../src/services/email';

describe('EMAIL_FROM repair', () => {
  it('keeps valid senders and repairs typos', () => {
    expect(senderAddress('N-Health <no-reply@nhealth.com.ng>')).toEqual({ from: 'N-Health <no-reply@nhealth.com.ng>', repaired: false });
    expect(senderAddress('admin@nhealth.com.ng').repaired).toBe(false);
    expect(senderAddress('N-Health Admin@nhealth.com.ng>')).toEqual({ from: 'N-Health <Admin@nhealth.com.ng>', repaired: true });
    expect(senderAddress('"N-Health Admin <admin@nhealth.com.ng"').from).toBe('N-Health Admin <admin@nhealth.com.ng>');
    expect(senderAddress('N-Health Admin admin@nhealth.com.ng').from).toBe('N-Health Admin <admin@nhealth.com.ng>');
  });
});
