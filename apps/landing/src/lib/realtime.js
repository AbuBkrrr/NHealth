// Socket.io connection for live notifications, chat, emergency tracking.
import { API_BASE, auth, invalidate } from './api.js';
import { state, setState } from './store.js';
import { toast } from './ui.js';

let socket = null;
const bus = new EventTarget();
export const on = (evt, fn) => { const h = (e) => fn(e.detail); bus.addEventListener(evt, h); return () => bus.removeEventListener(evt, h); };
export const emit = (evt, data, ack) => (ack ? socket?.emit(evt, data, ack) ?? ack({ error: 'No connection. Check your internet and try again.' }) : socket?.emit(evt, data));

import { notifyAlert, speak, phraseFor } from './alert.js';
const FORWARD = ['notification', 'support:message', 'message:new', 'message:read', 'message:typing', 'appointment:new', 'appointment:updated', 'emergency:new', 'emergency:claimed', 'emergency:accepted', 'emergency:status', 'emergency:cancelled', 'emergency:alert', 'ambulance:location', 'order:new', 'order:updated', 'labresult:new', 'prescription:new', 'payment:confirmed', 'payment:new', 'nurse:new', 'nurse:claimed', 'nurse:accepted', 'er:new', 'er:updated', 'er:location', 'call:incoming', 'call:accepted', 'call:signal', 'call:ended'];

// Live updates that change what screens show: saved reads are refreshed on next use.
const QUIET = new Set(['message:typing', 'ambulance:location', 'er:location', 'call:incoming', 'call:accepted', 'call:signal', 'call:ended']);
let attempt = 0;
export async function connect() {
  disconnect();
  if (!auth.token) return;
  const my = ++attempt;
  let io;
  try { ({ io } = await import('socket.io-client')); } catch { return; } // loaded after the first screen; retried when back online
  if (my !== attempt || !auth.token) return;
  socket = io(API_BASE, { auth: { token: auth.token }, transports: ['websocket', 'polling'], reconnectionDelayMax: 10000 });
  FORWARD.forEach((evt) => socket.on(evt, (d) => { if (!QUIET.has(evt)) invalidate(); bus.dispatchEvent(new CustomEvent(evt, { detail: d })); }));
  socket.on('notification', (n) => {
    setState({ unread: (state.unread || 0) + 1 });
    if (!location.hash.includes('/notifications')) toast((n.type === 'emergency' ? '🚨 ' : '🔔 ') + n.title);
    // Already reading this chat: no need to announce it.
    const openChat = n.type === 'message' && n.data?.partnerId && location.hash.startsWith('#/chat/' + n.data.partnerId);
    if (n.type === 'update') import('./updates.js').then((m) => m.announceUpdate()).catch(() => null);
    if (n.type === 'call' || openChat) return;
    notifyAlert(n.type === 'emergency' ? 'emergency' : 'normal');
    speak(phraseFor(n));
  });
}
export function disconnect() { attempt++; if (socket) { socket.disconnect(); socket = null; } }
