// In-app voice and video calls (WebRTC). Ringing and connection set-up go through the app's socket;
// sound and video go directly between the two devices. No phone numbers are used.
import { get } from './api.js';
import { on, emit } from './realtime.js';
import { esc, toast, avatar } from './ui.js';
import { ensurePermission } from './permissions.js';

let cur = null; // { id, peer, video, outgoing, pc, local, ui, timer, started }
const sigQ = [];

function sock(evt, data) {
  return new Promise((res) => { const t = setTimeout(() => res({ error: 'No connection. Check your internet and try again.' }), 8000); emit(evt, data, (r) => { clearTimeout(t); res(r); }); });
}

let ringCtx = null, ringTimer = null;
function ring(on_) {
  clearInterval(ringTimer); ringTimer = null;
  try { navigator.vibrate?.(on_ ? [600, 400, 600] : 0); } catch { /* */ }
  if (!on_) return;
  const beep = () => {
    try {
      ringCtx = ringCtx || new (window.AudioContext || window.webkitAudioContext)();
      const o = ringCtx.createOscillator(), g = ringCtx.createGain();
      o.frequency.value = 440; g.gain.value = 0.08; o.connect(g); g.connect(ringCtx.destination); o.start(); o.stop(ringCtx.currentTime + 0.8);
    } catch { /* */ }
    try { navigator.vibrate?.([600, 400, 600]); } catch { /* */ }
  };
  beep(); ringTimer = setInterval(beep, 2500);
}

function view() {
  const c = cur; if (!c) return;
  if (!c.ui) { c.ui = document.createElement('div'); c.ui.className = 'call-screen'; document.body.appendChild(c.ui); }
  const status = c.state === 'ringing' ? (c.outgoing ? 'Ringing…' : (c.video ? 'Incoming video call' : 'Incoming call'))
    : c.state === 'connecting' ? 'Connecting…' : c.state === 'live' ? '<span id="ct">00:00</span>' : esc(c.msg || 'Call ended');
  c.ui.innerHTML = `<video id="rv" autoplay playsinline class="${c.video ? '' : 'hidden'}"></video><video id="lv" autoplay playsinline muted class="${c.video ? '' : 'hidden'}"></video>
    <div class="call-who">${avatar(c.peer.role, c.peer.avatarUrl).replace('class="avatar', 'style="width:96px;height:96px;font-size:44px;margin:0 auto 12px" class="avatar')}<div class="call-name">${esc(c.peer.name || 'N-Health user')}</div><div class="call-status">${status}</div></div>
    <div class="call-actions">${!c.outgoing && c.state === 'ringing'
      ? '<button class="call-btn end" data-c="decline" aria-label="Decline">✕</button><button class="call-btn ok" data-c="accept" aria-label="Answer">📞</button>'
      : c.state === 'done' ? '' : `<button class="call-btn" data-c="mute" aria-label="Mute">${c.muted ? '🔇' : '🎙️'}</button>${c.video ? `<button class="call-btn" data-c="cam" aria-label="Camera">${c.camOff ? '🚫' : '📷'}</button>` : ''}<button class="call-btn end" data-c="end" aria-label="End call">✕</button>`}</div>`;
  c.ui.onclick = (e) => { const b = e.target.closest('[data-c]'); if (b) act(b.dataset.c); };
  if (c.remote) { const v = c.ui.querySelector('#rv'); v.srcObject = c.remote; v.play?.().catch(() => null); }
  if (c.local && c.video) c.ui.querySelector('#lv').srcObject = c.local;
}

function tick() {
  const el = cur?.ui?.querySelector('#ct'); if (!el || !cur.started) return;
  const s = Math.floor((Date.now() - cur.started) / 1000);
  el.textContent = String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
}

function cleanup(msg) {
  const c = cur; if (!c) return;
  ring(false); clearInterval(c.timer);
  try { c.pc?.close(); } catch { /* */ }
  c.local?.getTracks().forEach((t) => t.stop());
  c.state = 'done'; c.msg = msg; view();
  setTimeout(() => { c.ui?.remove(); }, 1600);
  cur = null; sigQ.length = 0;
}

async function media(video) {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('Calls are not supported in this browser');
  // The browser shows its "Allow microphone / camera?" pop-up here, the first time.
  try { return await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true }, video: video ? { facingMode: 'user', width: { ideal: 640 } } : false }); }
  catch (e) {
    if (e?.name === 'NotFoundError' || e?.name === 'OverconstrainedError') throw new Error(video ? 'No camera or microphone found on this device' : 'No microphone found on this device');
    if (e?.name === 'NotReadableError') throw new Error('Your microphone or camera is being used by another app. Close it and try again.');
    // Blocked earlier: the browser will not ask again, so say where to turn it back on.
    const how = window.Capacitor?.isNativePlatform?.() || matchMedia('(display-mode: standalone)').matches
      ? 'Open your phone Settings → Apps → N-Health (or Chrome) → Permissions, and allow Microphone' + (video ? ' and Camera' : '') + '.'
      : 'Tap the 🔒 icon next to the web address → Permissions, and allow Microphone' + (video ? ' and Camera' : '') + '.';
    throw Object.assign(new Error((video ? 'Camera and microphone are blocked for N-Health. ' : 'Microphone is blocked for N-Health. ') + how), { long: true });
  }
}

async function connectPeer(offerer) {
  const c = cur; if (!c) return;
  c.state = 'connecting'; view();
  const { iceServers } = await get('/calls/ice').catch(() => ({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] }));
  if (cur !== c) return;
  const pc = c.pc = new RTCPeerConnection({ iceServers });
  c.local.getTracks().forEach((t) => pc.addTrack(t, c.local));
  pc.onicecandidate = (e) => { if (e.candidate) emit('call:signal', { callId: c.id, data: { ice: e.candidate } }); };
  pc.ontrack = (e) => { c.remote = e.streams[0]; const v = c.ui?.querySelector('#rv'); if (v) { v.srcObject = c.remote; v.play?.().catch(() => null); } };
  pc.onconnectionstatechange = () => {
    if (cur !== c) return;
    if (pc.connectionState === 'connected' && c.state !== 'live') { c.state = 'live'; c.started = Date.now(); view(); c.timer = setInterval(tick, 1000); }
    if (pc.connectionState === 'failed') { emit('call:end', { callId: c.id }); cleanup('Call failed. The connection is too weak.'); }
  };
  if (offerer) { await pc.setLocalDescription(await pc.createOffer()); emit('call:signal', { callId: c.id, data: { sdp: pc.localDescription } }); }
  while (sigQ.length) await onSignal(sigQ.shift());
}

async function onSignal(d) {
  const c = cur; if (!c || d.callId !== c.id) return;
  if (!c.pc) { sigQ.push(d); return; }
  try {
    if (d.data.sdp) {
      await c.pc.setRemoteDescription(d.data.sdp);
      if (d.data.sdp.type === 'offer') { await c.pc.setLocalDescription(await c.pc.createAnswer()); emit('call:signal', { callId: c.id, data: { sdp: c.pc.localDescription } }); }
    } else if (d.data.ice) await c.pc.addIceCandidate(d.data.ice).catch(() => null);
  } catch { /* */ }
}

async function act(a) {
  const c = cur; if (!c) return;
  if (a === 'end') { emit('call:end', { callId: c.id }); cleanup(c.state === 'live' ? 'Call ended' : 'Cancelled'); }
  if (a === 'decline') { emit('call:decline', { callId: c.id }); cleanup('Declined'); }
  if (a === 'mute') { c.muted = !c.muted; c.local?.getAudioTracks().forEach((t) => (t.enabled = !c.muted)); view(); }
  if (a === 'cam') { c.camOff = !c.camOff; c.local?.getVideoTracks().forEach((t) => (t.enabled = !c.camOff)); view(); }
  if (a === 'accept') {
    ring(false);
    if (!(await ensurePermission(c.video ? ['microphone', 'camera'] : ['microphone'], 'To answer this call.'))) { if (cur === c) { emit('call:decline', { callId: c.id }); cleanup('Declined'); } return; }
    if (cur !== c) return;
    try { c.local = await media(c.video); } catch (e) { emit('call:decline', { callId: c.id }); cleanup(e.message); return; }
    if (cur !== c) { c.local.getTracks().forEach((t) => t.stop()); return; }
    emit('call:accept', { callId: c.id });
    connectPeer(false);
  }
}

/** Start a voice (or video) call with another N-Health user. */
export async function startCall(peer, video = false) {
  if (cur) return toast('You are already on a call');
  if (!peer?.id) return;
  if (!(await ensurePermission(video ? ['microphone', 'camera'] : ['microphone'], `To call ${peer.name || 'them'} in the app.`))) return;
  let local;
  try { local = await media(video); } catch (e) { return e.long ? alert(e.message) : toast(e.message); }
  cur = { peer, video, outgoing: true, local, state: 'ringing' }; view();
  const r = await sock('call:invite', { to: peer.id, video });
  if (!cur || cur.local !== local) { local.getTracks().forEach((t) => t.stop()); return; }
  if (r?.error) { cleanup(r.error); return; }
  cur.id = r.callId;
  if (r.offline) cleanup(`${peer.name || 'They'} is not online. We told them you called.`);
}

on('call:incoming', (d) => {
  if (cur) { emit('call:decline', { callId: d.callId }); return; }
  cur = { id: d.callId, peer: d.from || {}, video: !!d.video, outgoing: false, state: 'ringing' };
  view(); ring(true);
});
on('call:accepted', (d) => { if (cur?.id === d.callId && cur.outgoing) connectPeer(true); });
on('call:signal', onSignal);
on('call:ended', (d) => {
  if (cur?.id !== d.callId) return;
  const why = { declined: 'Declined', 'no-answer': 'No answer', cancelled: 'Missed call', offline: 'Not online', 'answered-elsewhere': 'Answered on another device' }[d.reason] || 'Call ended';
  cleanup(why);
});

/** A call button for screens: <button data-call="userId" data-name=".." data-role=".." data-video="1">. */
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-call]'); if (!b) return;
  e.preventDefault();
  startCall({ id: b.dataset.call, name: b.dataset.name, role: b.dataset.role, avatarUrl: b.dataset.avatar }, b.dataset.video === '1');
});
