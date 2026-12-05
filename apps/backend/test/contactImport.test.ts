import { describe, it, expect } from 'vitest';
import { parseContactsFile, normalizePhone } from '../src/services/contactImport';

const DOCX = 'UEsDBBQAAAAIAERNhV3HHBc8CgAAAAgAAAATAAAAW0NvbnRlbnRfVHlwZXNdLnhtbLMJqSxILda3AwBQSwMEFAAAAAgARE2FXWAiIv9hAAAAnQAAABEAAAB3b3JkL2RvY3VtZW50LnhtbLMpt0rJTy7NTc0rsbMpt0rKT6kE0QUgoghElNg55mbmJSo4pebk5CsYWBgYGxoZm5iamdvogyRBZBGYLEDX51tanKjgmJOpo5ALZDmkViTmFuSk6iXn52LRqg+zWx/JQQBQSwECFAMUAAAACABETYVdxxwXPAoAAAAIAAAAEwAAAAAAAAAAAAAAgAEAAAAAW0NvbnRlbnRfVHlwZXNdLnhtbFBLAQIUAxQAAAAIAERNhV1gIiL/YQAAAJ0AAAARAAAAAAAAAAAAAACAATsAAAB3b3JkL2RvY3VtZW50LnhtbFBLBQYAAAAAAgACAIAAAADLAAAAAAA=';

describe('contact file import', () => {
  it('normalizes Nigerian numbers', () => {
    expect(normalizePhone('0803 123 4567')).toBe('+2348031234567');
    expect(normalizePhone('+234 (803) 123-4567')).toBe('+2348031234567');
    expect(normalizePhone('2348031234567')).toBe('+2348031234567');
    expect(normalizePhone('12345')).toBeUndefined();
  });
  it('reads vCards, including folded lines and grouped fields', () => {
    const vcf = 'BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Amina Bello\r\nTEL;TYPE=CELL:0803 123 4567\r\nEND:VCARD\r\nBEGIN:VCARD\r\nN:Ali;Musa;;;\r\nitem1.EMAIL;type=INTERNET:Musa@Example.com\r\nEND:VCARD\r\nBEGIN:VCARD\r\nFN:No contact\r\nEND:VCARD\r\n';
    expect(parseContactsFile('contacts.vcf', Buffer.from(vcf))).toEqual([
      { name: 'Amina Bello', phone: '+2348031234567', email: undefined },
      { name: 'Musa Ali', phone: undefined, email: 'musa@example.com' },
    ]);
  });
  it('reads text/CSV lines and drops duplicates', () => {
    const txt = 'Name,Phone,Email\nAmina Bello, 08031234567\nMusa Ali - musa@example.com\nAmina again 0803 123 4567\n';
    const out = parseContactsFile('list.txt', Buffer.from(txt));
    expect(out).toEqual([{ name: 'Amina Bello', phone: '+2348031234567', email: undefined }, { name: 'Musa Ali', phone: undefined, email: 'musa@example.com' }]);
  });
  it('reads .docx files', () => {
    const out = parseContactsFile('list.docx', Buffer.from(DOCX, 'base64'));
    expect(out.map((c) => c.phone || c.email)).toEqual(['+2348031234567', 'musa@example.com']);
    expect(out[0].name).toBe('Amina Bello');
  });
  it('rejects other file types', () => {
    expect(() => parseContactsFile('x.pdf', Buffer.from('x'))).toThrow(/Use a/);
  });
});
