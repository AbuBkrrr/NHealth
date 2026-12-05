import zlib from 'zlib';

/**
 * Reads contacts (name, phone, email) out of a file an admin uploads on the Marketing page:
 * vCard (.vcf), plain text / CSV (.txt, .csv) and Word (.docx, and the text inside old .doc files).
 */
export type Contact = { name: string; phone?: string; email?: string };

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const PHONE = /\+?\d[\d\s().-]{7,}\d/;

/** Phone numbers in international form; Nigerian local numbers (0803…) become +234803…. */
export function normalizePhone(raw: string, defaultCc = '234'): string | undefined {
  let d = raw.replace(/[^\d+]/g, '');
  if (d.startsWith('00')) d = '+' + d.slice(2);
  if (!d.startsWith('+')) {
    if (d.startsWith('0') && d.length === 11) d = '+' + defaultCc + d.slice(1);
    else if (d.startsWith(defaultCc) && d.length >= 12) d = '+' + d;
    else if (d.length === 10) d = '+' + defaultCc + d;
    else return undefined;
  }
  const n = d.slice(1).replace(/\D/g, '');
  return n.length >= 10 && n.length <= 15 ? '+' + n : undefined;
}

const clean = (s: string) => s.replace(/\s+/g, ' ').trim().slice(0, 120);

export function parseVcf(text: string): Contact[] {
  const out: Contact[] = [];
  const lines = text.replace(/\r\n[ \t]/g, '').replace(/=\r?\n/g, '').split(/\r?\n/); // unfold continued lines
  let cur: { fn?: string; n?: string; phones: string[]; emails: string[] } | null = null;
  for (const line of lines) {
    const i = line.indexOf(':');
    if (/^BEGIN:VCARD/i.test(line)) { cur = { phones: [], emails: [] }; continue; }
    if (/^END:VCARD/i.test(line)) {
      if (cur) {
        const name = clean(cur.fn || (cur.n || '').split(';').filter(Boolean).reverse().join(' '));
        const phone = cur.phones.map((p) => normalizePhone(p)).find(Boolean);
        const email = cur.emails.find((e) => EMAIL.test(e));
        if (phone || email) out.push({ name: name || 'Friend', phone, email: email?.toLowerCase() });
      }
      cur = null; continue;
    }
    if (!cur || i < 0) continue;
    const key = line.slice(0, i).replace(/^item\d+\./i, '').split(';')[0].toUpperCase();
    const val = line.slice(i + 1).trim();
    if (key === 'FN') cur.fn = val;
    else if (key === 'N') cur.n = val;
    else if (key === 'TEL') cur.phones.push(val);
    else if (key === 'EMAIL') cur.emails.push(val);
  }
  return out;
}

/** One contact per line: whatever is left after the phone number and email is the name. */
export function parseText(text: string): Contact[] {
  const out: Contact[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/\t/g, ',');
    const email = line.match(EMAIL)?.[0];
    const pm = line.replace(EMAIL, ' ').match(PHONE)?.[0];
    const phone = pm ? normalizePhone(pm) : undefined;
    if (!phone && !email) continue;
    let name = line.replace(EMAIL, ' ').replace(pm || '\u0000', ' ').replace(/[",;|]+/g, ' ');
    name = clean(name.replace(/\b(name|phone|mobile|tel|email|e-mail)\b\s*:?/gi, ' ').replace(/[:\-–]+/g, ' '));
    if (/^(name|full name)?$/i.test(name) && !phone && !email) continue;
    out.push({ name: name || 'Friend', phone, email: email?.toLowerCase() });
  }
  return out;
}

/** The text of a .docx (a zip holding word/document.xml), one paragraph per line. */
function docxText(buf: Buffer): string {
  // Find the entry in the zip's central directory.
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (eocd < 0) throw new Error('not a zip');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  for (let k = 0; k < count && p + 46 <= buf.length; k++) {
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20);
    const nlen = buf.readUInt16LE(p + 28), elen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nlen);
    if (name === 'word/document.xml') {
      const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
      const data = buf.subarray(start, start + csize);
      const xml = (method === 8 ? zlib.inflateRawSync(data, { maxOutputLength: 20 * 1024 * 1024 }) : data).toString('utf8');
      return xml.replace(/<\/w:p>|<w:br\/>|<w:tab\/>/g, (m) => (m === '<w:tab/>' ? '\t' : '\n')).replace(/<[^>]+>/g, '')
        .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
    }
    p += 46 + nlen + elen + clen;
  }
  throw new Error('no document text');
}

/** Old binary .doc: pull out the readable text runs (UTF-16 and 8-bit). */
function docText(buf: Buffer): string {
  const utf16 = buf.toString('utf16le').match(/[\x20-\x7E -ɏ\r\n\t]{3,}/g) || [];
  const latin = buf.toString('latin1').match(/[\x20-\x7E\r\n\t]{6,}/g) || [];
  return [...utf16, ...latin].join('\n').replace(/\r/g, '\n');
}

export function parseContactsFile(filename: string, buf: Buffer): Contact[] {
  const ext = (filename.split('.').pop() || '').toLowerCase();
  let list: Contact[];
  if (ext === 'vcf' || ext === 'vcard') list = parseVcf(buf.toString('utf8'));
  else if (ext === 'docx') list = parseText(docxText(buf));
  else if (ext === 'doc') list = buf.subarray(0, 4).toString('hex') === '504b0304' ? parseText(docxText(buf)) : parseText(docText(buf));
  else if (ext === 'txt' || ext === 'csv') list = /BEGIN:VCARD/i.test(buf.toString('utf8', 0, 2000)) ? parseVcf(buf.toString('utf8')) : parseText(buf.toString('utf8'));
  else throw new Error('Use a .vcf, .txt, .csv, .doc or .docx file');
  // One entry per phone/email.
  const seen = new Set<string>();
  return list.filter((c) => {
    const keys = [c.phone, c.email].filter(Boolean) as string[];
    if (keys.some((k) => seen.has(k))) return false;
    keys.forEach((k) => seen.add(k));
    return true;
  });
}
