// In-app calls (WebRTC). Every call starts as a voice call; either person can turn their camera on during the call.
// Ringing and connection set-up go through the app's socket; sound and video go directly between the two devices.
// No phone numbers are used.
import { get } from './api.js';
import { on, emit } from './realtime.js';
import { esc, toast, avatar } from './ui.js';
import { ensurePermission } from './permissions.js';

let cur = null; // { id, peer, outgoing, pc, local (mic), cam (camera track), vt (video transceiver), myVideo, peerVideo, ui, timer, started }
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
  if (!c.ui) {
    c.ui = document.createElement('div'); c.ui.className = 'call-screen';
    // Video elements are made once so sound never restarts when the buttons change.
    c.ui.innerHTML = '<audio id="ra" autoplay></audio><video id="rv" autoplay playsinline muted></video><video id="lv" autoplay playsinline muted></video><div class="call-who"></div><div class="call-actions"></div>';
    // Any tap on the call screen also restarts the sound, in case the browser held it back.
    c.ui.onclick = (e) => { hear(); const b = e.target.closest('[data-c]'); if (b) act(b.dataset.c); };
    document.body.appendChild(c.ui);
  }
  const rv = c.ui.querySelector('#rv'), lv = c.ui.querySelector('#lv');
  // Sound plays from an audio element that is never hidden (hidden video elements are silenced on some phones);
  // the video element only shows the picture.
  if (c.remote && rv.srcObject !== c.remote) { rv.srcObject = c.remote; rv.play?.().catch(() => null); }
  hear();
  rv.classList.toggle('hidden', !c.peerVideo);
  lv.classList.toggle('hidden', !c.myVideo);
  c.ui.classList.toggle('has-video', !!(c.peerVideo || c.myVideo));
  const status = c.state === 'ringing' ? (c.outgoing ? 'Ringing…' : 'Incoming call')
    : c.state === 'connecting' ? 'Connecting…' : c.state === 'live' ? '<span id="ct">00:00</span>' : esc(c.msg || 'Call ended');
  c.ui.querySelector('.call-who').innerHTML = `${c.peerVideo ? '' : avatar(c.peer.role, c.peer.avatarUrl).replace('class="avatar', 'style="width:96px;height:96px;font-size:44px;margin:0 auto 12px" class="avatar')}<div class="call-name">${esc(c.peer.name || 'N-Health user')}</div><div class="call-status">${status}</div>`;
  c.ui.querySelector('.call-actions').innerHTML = !c.outgoing && c.state === 'ringing'
    ? '<button class="call-btn end" data-c="decline" aria-label="Decline">✕</button><button class="call-btn ok" data-c="accept" aria-label="Answer">📞</button>'
    : c.state === 'done' ? ''
      : `<button class="call-btn" data-c="mute" aria-label="${c.muted ? 'Unmute' : 'Mute'}">${c.muted ? '🔇' : '🎙️'}</button>${c.state === 'live' ? `<button class="call-btn${c.myVideo ? ' on' : ''}" data-c="cam" aria-label="${c.myVideo ? 'Turn camera off' : 'Switch to video'}">${c.myVideo ? '📷' : '📹'}</button>${c.myVideo ? '<button class="call-btn" data-c="flip" aria-label="Switch camera">🔄</button>' : ''}` : ''}<button class="call-btn end" data-c="end" aria-label="End call">✕</button>`;
  if (c.peerVideo && !c.myVideo && c.state === 'live' && !c.hinted) { c.hinted = true; toast(`${c.peer.name || 'They'} turned on video. Tap 📹 to show yours.`); }
}

/** Plays the other person's voice. Called whenever a track arrives and on any tap, so blocked autoplay recovers. */
function hear() {
  const c = cur; const ra = c?.ui?.querySelector('#ra'); if (!ra || !c.remote) return;
  if (ra.srcObject !== c.remote) ra.srcObject = c.remote;
  if (ra.paused) ra.play?.().catch(() => { if (c.state === 'live' && !c.tapHint) { c.tapHint = true; toast('Tap the screen to hear the call'); } });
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
  c.local?.getTracks().forEach((t) => t.stop()); c.cam?.stop();
  c.state = 'done'; c.msg = msg; c.myVideo = c.peerVideo = false; view();
  setTimeout(() => { c.ui?.remove(); }, 1600);
  cur = null; sigQ.length = 0;
}

async function media(video = false) {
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
  // The caller adds the microphone and an empty video slot (so turning the camera on later needs no new set-up).
  // The person answering puts their microphone into the caller's audio slot once the offer arrives (onSignal),
  // which every browser pairs correctly, so both people always hear each other.
  if (offerer) {
    c.local.getAudioTracks().forEach((t) => pc.addTransceiver(t, { direction: 'sendrecv', streams: [c.local] }));
    c.vt = pc.addTransceiver('video', { direction: 'sendrecv' });
  }
  c.remote = new MediaStream();
  pc.ontrack = (e) => { if (!c.remote.getTrackById(e.track.id)) c.remote.addTrack(e.track); e.track.onunmute = () => hear(); view(); };
  pc.onicecandidate = (e) => { if (e.candidate) emit('call:signal', { callId: c.id, data: { ice: e.candidate } }); };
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
  if (typeof d.data?.video === 'boolean') { c.peerVideo = d.data.video; if (!c.peerVideo) c.hinted = false; view(); return; }
  if (!c.pc) { sigQ.push(d); return; }
  try {
    if (d.data.sdp) {
      await c.pc.setRemoteDescription(d.data.sdp);
      if (d.data.sdp.type === 'offer') {
        const tx = c.pc.getTransceivers();
        const at = tx.find((t) => t.receiver.track?.kind === 'audio');
        const mic = c.local?.getAudioTracks()[0];
        if (at && mic) { at.direction = 'sendrecv'; await at.sender.replaceTrack(mic); at.sender.setStreams?.(c.local); }
        else if (mic) c.pc.addTrack(mic, c.local);
        c.vt = tx.find((t) => t.receiver.track?.kind === 'video');
        if (c.vt) c.vt.direction = 'sendrecv';
        await c.pc.setLocalDescription(await c.pc.createAnswer()); emit('call:signal', { callId: c.id, data: { sdp: c.pc.localDescription } });
      }
    } else if (d.data.ice) await c.pc.addIceCandidate(d.data.ice).catch(() => null);
  } catch { /* */ }
}

/** Turns this person's camera on or off during a call (facing: 'user' front, 'environment' back). */
async function camera(onOff, facing = 'user') {
  const c = cur; if (!c?.vt) return;
  if (onOff) {
    if (!(await ensurePermission('camera', 'To switch this call to video.'))) return;
    let t;
    try { t = (await navigator.mediaDevices.getUserMedia({ video: { facingMode: facing, width: { ideal: 640 } } })).getVideoTracks()[0]; }
    catch { return toast(facing === 'environment' ? 'Could not open the back camera' : 'Could not open the camera'); }
    if (cur !== c) return t.stop();
    await c.vt.sender.replaceTrack(t);
    c.cam?.stop(); c.cam = t; c.facing = facing;
    c.ui.querySelector('#lv').srcObject = new MediaStream([t]);
    c.ui.querySelector('#lv').classList.toggle('mirror', facing === 'user');
  } else {
    await c.vt.sender.replaceTrack(null).catch(() => null);
    c.cam?.stop(); c.cam = null;
  }
  c.myVideo = onOff;
  emit('call:signal', { callId: c.id, data: { video: onOff } });
  view();
}

async function act(a) {
  const c = cur; if (!c) return;
  if (a === 'end') { emit('call:end', { callId: c.id }); cleanup(c.state === 'live' ? 'Call ended' : 'Cancelled'); }
  if (a === 'decline') { emit('call:decline', { callId: c.id }); cleanup('Declined'); }
  if (a === 'mute') { c.muted = !c.muted; c.local?.getAudioTracks().forEach((t) => (t.enabled = !c.muted)); view(); }
  if (a === 'cam') camera(!c.myVideo);
  if (a === 'flip') camera(true, c.facing === 'environment' ? 'user' : 'environment');
  if (a === 'accept') {
    ring(false);
    if (!(await ensurePermission(['microphone'], 'To answer this call.'))) { if (cur === c) { emit('call:decline', { callId: c.id }); cleanup('Declined'); } return; }
    if (cur !== c) return;
    try { c.local = await media(); } catch (e) { emit('call:decline', { callId: c.id }); cleanup(e.message); return; }
    if (cur !== c) { c.local.getTracks().forEach((t) => t.stop()); return; }
    emit('call:accept', { callId: c.id });
    connectPeer(false);
  }
}

/** Start a call with another N-Health user. Calls always start as voice calls; either person can switch on video. */
export async function startCall(peer) {
  if (cur) return toast('You are already on a call');
  if (!peer?.id) return;
  if (!(await ensurePermission(['microphone'], `To call ${peer.name || 'them'} in the app.`))) return;
  let local;
  try { local = await media(); } catch (e) { return e.long ? alert(e.message) : toast(e.message); }
  cur = { peer, outgoing: true, local, state: 'ringing' }; view();
  const r = await sock('call:invite', { to: peer.id, video: false });
  if (!cur || cur.local !== local) { local.getTracks().forEach((t) => t.stop()); return; }
  if (r?.error) { cleanup(r.error); return; }
  cur.id = r.callId;
  if (r.offline) cleanup(`${peer.name || 'They'} is not online. We told them you called.`);
}

on('call:incoming', (d) => {
  if (cur) { emit('call:decline', { callId: d.callId }); return; }
  cur = { id: d.callId, peer: d.from || {}, outgoing: false, state: 'ringing' };
  view(); ring(true);
});
on('call:accepted', (d) => { if (cur?.id === d.callId && cur.outgoing) connectPeer(true); });
on('call:signal', onSignal);
on('call:ended', (d) => {
  if (cur?.id !== d.callId) return;
  const why = { declined: 'Declined', 'no-answer': 'No answer', cancelled: 'Missed call', offline: 'Not online', 'answered-elsewhere': 'Answered on another device' }[d.reason] || 'Call ended';
  cleanup(why);
});

/** A call button for screens: <button data-call="userId" data-name=".." data-role="..">. */
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-call]'); if (!b) return;
  e.preventDefault();
  startCall({ id: b.dataset.call, name: b.dataset.name, role: b.dataset.role, avatarUrl: b.dataset.avatar });
});
