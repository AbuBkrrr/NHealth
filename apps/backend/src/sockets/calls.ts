// In-app voice and video calls (WebRTC). The server only rings, relays the connection set-up between the two
// people on the call and records missed calls; the audio and video go directly between the two devices
// (or through the TURN relay). Phone numbers are never used.
import crypto from 'crypto';
import type { Server, Socket } from 'socket.io';
import { prisma } from '../config/prisma';
import { notify } from '../services/notify';

const PROVIDER_ROLES = ['DOCTOR', 'PHARMACY', 'LAB', 'AMBULANCE', 'NURSE', 'INSTITUTION', 'ADMIN'];
const RING_MS = 45_000;
type Call = { id: string; from: string; to: string; video: boolean; accepted: boolean; timer?: NodeJS.Timeout };
const calls = new Map<string, Call>();
const busy = new Map<string, string>(); // userId -> callId

/** Who may call whom: the same rule as chat. A patient can call a provider (and the reverse); two patients only after they have messaged each other. */
export async function mayCall(fromId: string, fromRole: string, toId: string) {
  if (!toId || toId === fromId) return null;
  const to = await prisma.user.findUnique({ where: { id: toId }, select: { id: true, role: true, isActive: true, deletedAt: true } });
  if (!to || !to.isActive || to.deletedAt) return null;
  if (PROVIDER_ROLES.includes(to.role) || PROVIDER_ROLES.includes(fromRole)) return to;
  const prior = await prisma.message.count({ where: { OR: [{ senderId: toId, receiverId: fromId }, { senderId: fromId, receiverId: toId }] } });
  return prior ? to : null;
}

/** ICE servers for the browser: STUN always; TURN when configured (TURN_URLS with TURN_SECRET for coturn's shared secret, or TURN_USERNAME/TURN_PASSWORD). */
export function iceServers(userId: string) {
  const list: any[] = [{ urls: (process.env.STUN_URLS || 'stun:stun.l.google.com:19302').split(',').map((s) => s.trim()).filter(Boolean) }];
  const urls = (process.env.TURN_URLS || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (urls.length && process.env.TURN_SECRET) {
    const username = `${Math.floor(Date.now() / 1000) + 6 * 3600}:${userId}`;
    list.push({ urls, username, credential: crypto.createHmac('sha1', process.env.TURN_SECRET).update(username).digest('base64') });
  } else if (urls.length && process.env.TURN_USERNAME) {
    list.push({ urls, username: process.env.TURN_USERNAME, credential: process.env.TURN_PASSWORD || '' });
  }
  return list;
}

function finish(io: Server, c: Call, by: string | null, reason: string) {
  if (!calls.delete(c.id)) return;
  clearTimeout(c.timer);
  if (busy.get(c.from) === c.id) busy.delete(c.from);
  if (busy.get(c.to) === c.id) busy.delete(c.to);
  [c.from, c.to].filter((u) => u !== by).forEach((u) => io.to(`user:${u}`).emit('call:ended', { callId: c.id, reason }));
  if (!c.accepted && reason !== 'declined') {
    prisma.user.findUnique({ where: { id: c.from }, select: { name: true } }).then((u) =>
      notify(c.to, 'call', `📞 Missed ${c.video ? 'video ' : ''}call`, `${u?.name || 'Someone'} tried to call you on N-Health. Open the chat to call back.`, { data: { partnerId: c.from } })).catch(() => null);
  }
}

export function registerCallHandlers(io: Server, socket: Socket) {
  const me: string = socket.data.userId;
  const mine = (id: unknown) => { const c = calls.get(String(id || '')); return c && (c.from === me || c.to === me) ? c : null; };

  socket.on('call:invite', async (d: { to?: string; video?: boolean }, ack?: (r: any) => void) => {
    const reply = typeof ack === 'function' ? ack : () => null;
    try {
      const to = await mayCall(me, socket.data.role, String(d?.to || ''));
      if (!to) return reply({ error: 'You cannot call this person' });
      if (busy.has(me)) return reply({ error: 'You are already on a call' });
      const c: Call = { id: crypto.randomUUID(), from: me, to: to.id, video: !!d?.video, accepted: false };
      if (busy.has(to.id)) { reply({ error: 'They are on another call. Try again shortly.' }); return; }
      const online = (await io.in(`user:${to.id}`).fetchSockets()).length > 0;
      calls.set(c.id, c); busy.set(me, c.id);
      if (!online) { reply({ callId: c.id, offline: true }); finish(io, c, me, 'offline'); return; }
      busy.set(to.id, c.id);
      const u = await prisma.user.findUnique({ where: { id: me }, select: { id: true, name: true, avatarUrl: true, role: true } });
      io.to(`user:${to.id}`).emit('call:incoming', { callId: c.id, from: u, video: c.video });
      c.timer = setTimeout(() => finish(io, c, null, 'no-answer'), RING_MS);
      reply({ callId: c.id });
    } catch { reply({ error: 'Could not start the call' }); }
  });

  socket.on('call:accept', (d: { callId?: string }) => {
    const c = mine(d?.callId); if (!c || c.to !== me || c.accepted) return;
    c.accepted = true; clearTimeout(c.timer);
    io.to(`user:${c.from}`).emit('call:accepted', { callId: c.id });
    socket.to(`user:${me}`).emit('call:ended', { callId: c.id, reason: 'answered-elsewhere' }); // stop ringing on my other devices
  });
  socket.on('call:decline', (d: { callId?: string }) => { const c = mine(d?.callId); if (c && c.to === me && !c.accepted) finish(io, c, null, 'declined'); });
  socket.on('call:end', (d: { callId?: string }) => { const c = mine(d?.callId); if (c) finish(io, c, null, c.accepted ? 'ended' : c.from === me ? 'cancelled' : 'declined'); });
  // Offer/answer/ICE candidates are passed only to the other person on this call.
  socket.on('call:signal', (d: { callId?: string; data?: unknown }) => {
    const c = mine(d?.callId); if (!c || !c.accepted || !d?.data) return;
    io.to(`user:${c.from === me ? c.to : c.from}`).emit('call:signal', { callId: c.id, data: d.data });
  });
  socket.on('disconnect', async () => {
    const id = busy.get(me); const c = id && calls.get(id);
    if (!c) return;
    if ((await io.in(`user:${me}`).fetchSockets()).length === 0) finish(io, c, null, 'ended');
  });
}
