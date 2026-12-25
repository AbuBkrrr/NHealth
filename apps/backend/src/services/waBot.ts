// Incoming WhatsApp messages (Meta webhook → /api/webhooks/whatsapp).
// - Admins (an ADMIN account whose phone number is verified and matches the sender) can run commands:
//   stats, kyc, tickets, post, notice. Type "help" on WhatsApp for the list.
// - Everyone else gets a short welcome with the app link, and their message goes to support as a ticket;
//   a staff reply in the admin console goes back to them on WhatsApp.
import crypto from 'crypto';
import { prisma } from '../config/prisma';
import { env } from '../config/env';
import { normalisePhone, sendWhatsAppText } from './whatsapp';
import { notify } from './notify';

/** Checks Meta's X-Hub-Signature-256 header against the raw body (WHATSAPP_APP_SECRET). */
export function validSignature(raw: string, header: string | undefined): boolean {
  const secret = env.raw.WHATSAPP_APP_SECRET;
  if (!secret) return env.nodeEnv !== 'production'; // production must have the app secret set
  if (!header || !header.startsWith('sha256=')) return false;
  const want = Buffer.from('sha256=' + crypto.createHmac('sha256', secret).update(raw, 'utf8').digest('hex'));
  const got = Buffer.from(header);
  return want.length === got.length && crypto.timingSafeEqual(want, got);
}

export interface InboundMessage { from: string; name: string; text: string; id: string }

/** Text messages (and button replies) from a webhook payload. */
export function messagesFrom(body: any): InboundMessage[] {
  const out: InboundMessage[] = [];
  for (const entry of body?.entry || []) for (const ch of entry?.changes || []) {
    const v = ch?.value || {};
    const names: Record<string, string> = {};
    for (const c of v.contacts || []) if (c?.wa_id) names[c.wa_id] = c?.profile?.name || '';
    for (const m of v.messages || []) {
      const text = m?.text?.body ?? m?.button?.text ?? m?.interactive?.button_reply?.title ?? m?.interactive?.list_reply?.title;
      if (m?.from && typeof text === 'string') out.push({ from: String(m.from), name: names[m.from] || '', text: text.trim(), id: String(m.id || '') });
      else if (m?.from) out.push({ from: String(m.from), name: names[m.from] || '', text: '', id: String(m.id || '') }); // photo, voice note…
    }
  }
  return out;
}

const seen = new Map<string, number>(); // Meta retries deliveries: handle each message once
const pending = new Map<string, { text: string; at: number }>(); // "notice" waiting for YES
const HELP = [
  '*N-Health admin on WhatsApp*',
  '• *stats* - users, sign-ups today, waiting checks',
  '• *kyc* - identity checks waiting for review',
  '• *tickets* - open support conversations',
  '• *reply <ticket> <message>* - answer a support conversation',
  '• *post Title | text* - publish a health tip in the app',
  '• *notice <message>* - send an in-app notice to every user (super admins; asks you to confirm)',
].join('\n');

async function adminFor(phone: string) {
  const admins = await prisma.user.findMany({ where: { role: 'ADMIN', isActive: true, phone: { not: null }, phoneVerifiedAt: { not: null } }, select: { id: true, name: true, phone: true, isSuperAdmin: true } });
  return admins.find((a) => normalisePhone(a.phone || '') === phone) || null;
}

const short = (id: string) => id.slice(0, 6);
const dayStart = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };
const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'tip';

async function adminCommand(admin: NonNullable<Awaited<ReturnType<typeof adminFor>>>, phone: string, text: string): Promise<string> {
  const [cmd0, ...rest] = text.split(/\s+/);
  const cmd = (cmd0 || '').toLowerCase();
  const arg = text.slice(cmd0.length).trim();

  const wait = pending.get(phone);
  if (wait && /^(yes|y)$/i.test(text)) {
    pending.delete(phone);
    if (Date.now() - wait.at > 10 * 60_000) return 'That notice expired. Send *notice <message>* again.';
    const users = await prisma.user.findMany({ where: { isActive: true }, select: { id: true } });
    (async () => { for (const u of users) await notify(u.id, 'announcement', '📣 N-Health', wait.text, { data: { fromAdmin: admin.id } }).catch(() => null); })();
    await prisma.adminAuditLog.create({ data: { actorId: admin.id, action: 'whatsapp_notice', targetType: 'users', targetId: 'all', detail: `${users.length} users: ${wait.text}`.slice(0, 1000) } }).catch(() => null);
    return `✅ Sending your notice to ${users.length} users.`;
  }
  if (wait && /^(no|n|cancel)$/i.test(text)) { pending.delete(phone); return 'Cancelled.'; }

  switch (cmd) {
    case 'help': case 'menu': case 'hi': case 'hello': return HELP;
    case 'stats': {
      const [users, today, kyc, tickets, appts] = await Promise.all([
        prisma.user.count(), prisma.user.count({ where: { createdAt: { gte: dayStart() } } }),
        prisma.user.count({ where: { kycStatus: 'IN_REVIEW' } }), prisma.supportTicket.count({ where: { status: 'open' } }),
        prisma.appointment.count({ where: { createdAt: { gte: dayStart() } } }),
      ]);
      return `*N-Health today*\n👥 Users: ${users} (+${today} today)\n📅 Bookings made today: ${appts}\n🪪 Identity checks waiting: ${kyc}\n💬 Open support conversations: ${tickets}`;
    }
    case 'kyc': {
      const list = await prisma.user.findMany({ where: { kycStatus: 'IN_REVIEW' }, orderBy: { updatedAt: 'asc' }, take: 10, select: { name: true, role: true, updatedAt: true } });
      if (!list.length) return '🪪 No identity checks waiting.';
      return `*Identity checks waiting* (oldest first)\n${list.map((u, i) => `${i + 1}. ${u.name} (${String(u.role).toLowerCase()})`).join('\n')}\n\nReview them in the admin console.`;
    }
    case 'tickets': {
      const list = await prisma.supportTicket.findMany({ where: { status: 'open' }, orderBy: { lastMessageAt: 'desc' }, take: 10, select: { id: true, userName: true, subject: true, message: true } });
      if (!list.length) return '💬 No open support conversations.';
      return `*Open support conversations*\n${list.map((t) => `#${short(t.id)} ${t.userName}: ${(t.subject === 'WhatsApp' ? t.message : t.subject).slice(0, 60)}`).join('\n')}\n\nAnswer with *reply <ticket> <message>*, e.g. reply ${short(list[0].id)} Thanks, we are on it.`;
    }
    case 'reply': {
      const code = (rest[0] || '').replace(/^#/, '');
      const msg = arg.slice(rest[0]?.length || 0).trim();
      if (!code || !msg) return 'Use: *reply <ticket> <message>*. Send *tickets* to see the ticket numbers.';
      const t = await prisma.supportTicket.findFirst({ where: { id: { startsWith: code.toLowerCase() } } });
      if (!t) return `No conversation #${code}. Send *tickets* to see them.`;
      const { deliverStaffReply } = await import('../controllers/platform/support');
      await prisma.supportMessage.create({ data: { ticketId: t.id, authorId: admin.id, fromStaff: true, body: msg } });
      await prisma.supportTicket.update({ where: { id: t.id }, data: { repliedById: admin.id, repliedAt: new Date(), lastMessageAt: new Date(), status: 'answered' } });
      await deliverStaffReply(t, msg);
      return `✅ Replied to ${t.userName}.`;
    }
    case 'post': {
      const [title, ...body] = arg.split('|');
      const text2 = body.join('|').trim();
      if (!title?.trim() || !text2) return 'Use: *post Title | text of the health tip*';
      const slug = `${slugify(title)}-${Date.now().toString(36)}`;
      await prisma.healthArticle.create({ data: { slug, title: title.trim().slice(0, 140), summary: text2.slice(0, 160), body: text2, category: 'General' } });
      return `✅ Published "${title.trim()}". It now shows in Health tips: ${env.appUrl}/health-tips/${slug}`;
    }
    case 'notice': {
      if (!admin.isSuperAdmin) return 'Only super admins can send a notice to every user.';
      if (!arg) return 'Use: *notice <message>*';
      pending.set(phone, { text: arg.slice(0, 500), at: Date.now() });
      return `This goes to every user in the app:\n\n"${arg.slice(0, 500)}"\n\nReply *YES* to send or *NO* to cancel.`;
    }
    default: return `I didn't understand "${cmd0}".\n\n${HELP}`;
  }
}

/** A customer (or anyone not an admin): their message goes to support; they get the app link. */
async function customerMessage(phone: string, name: string, text: string): Promise<string> {
  const users = await prisma.user.findMany({ where: { phone: { not: null } }, select: { id: true, name: true, email: true, phone: true } });
  const user = users.find((u) => normalisePhone(u.phone || '') === phone) || null;
  let t = await prisma.supportTicket.findFirst({ where: { channel: 'whatsapp', userEmail: user?.email || `whatsapp:+${phone}`, status: { not: 'closed' } }, orderBy: { createdAt: 'desc' } });
  const body = text || '(sent a photo, voice note or file on WhatsApp)';
  const first = !t;
  if (!t) {
    t = await prisma.supportTicket.create({ data: { userId: user?.id, userName: user?.name || name || `+${phone}`, userEmail: user?.email || `whatsapp:+${phone}`, subject: 'WhatsApp', category: 'whatsapp', channel: 'whatsapp', message: body, lastMessageAt: new Date() } });
  } else {
    await prisma.supportTicket.update({ where: { id: t.id }, data: { status: 'open', lastMessageAt: new Date() } });
  }
  await prisma.supportMessage.create({ data: { ticketId: t.id, authorId: user?.id, channel: 'whatsapp', body } });
  const { tellStaff } = await import('../controllers/platform/support');
  await tellStaff(t, body).catch(() => null);
  if (!first) return '';
  return `Hello${name ? ' ' + name.split(' ')[0] : ''} 👋 Welcome to N-Health.\n\n` +
    `• Sign up or sign in: ${env.appUrl}\n• Book doctors, order medicines and get emergency help in the app.\n\n` +
    'Your message has been passed to our team and we will reply here shortly.';
}

/** Handles one incoming message and sends the reply. */
export async function handleInbound(m: InboundMessage): Promise<string> {
  if (m.id) {
    if (seen.has(m.id)) return '';
    seen.set(m.id, Date.now());
    if (seen.size > 5000) for (const [k, at] of seen) if (Date.now() - at > 3600_000) seen.delete(k);
  }
  const phone = normalisePhone(m.from);
  const admin = await adminFor(phone);
  const reply = admin ? await adminCommand(admin, phone, m.text || 'help') : await customerMessage(phone, m.name, m.text);
  if (reply) await sendWhatsAppText(phone, reply);
  return reply;
}
