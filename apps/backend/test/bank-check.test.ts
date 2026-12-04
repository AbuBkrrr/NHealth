import { describe, expect, it } from 'vitest';
import { nameMatches } from '../src/services/bankCheck';

describe('bank account name check', () => {
  it('accepts the person or the business, ignoring generic words and order', () => {
    expect(nameMatches('BELLO AISHA MUSA', ['Aisha Bello'])).toBe(true);
    expect(nameMatches('GOODHEALTH PHARMACY LTD', ['Aisha Bello', 'GoodHealth Pharmacy'])).toBe(true);
    expect(nameMatches('CARE FOUNDATION LTD', ['Care Foundation'])).toBe(true);
    expect(nameMatches('HOPE FOUNDATION', ['Care Foundation'])).toBe(false);
    expect(nameMatches('ST. LUKE HOSPITAL', ['St Luke Hospital Kano'])).toBe(true);
  });
  it('rejects someone else\'s account, even with the same kind of business', () => {
    expect(nameMatches('CHUKWU EMEKA JOHN', ['Aisha Bello'])).toBe(false);
    expect(nameMatches('ABC PHARMACY LIMITED', ['GoodHealth Pharmacy'])).toBe(false);
    expect(nameMatches('', ['Aisha Bello'])).toBe(false);
  });
});
