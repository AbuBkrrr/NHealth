// Sound and vibration for new notifications while the app is open (push notifications use the phone's own sound).
// The chime is generated with Web Audio (no download). Phones only allow sound after the person has touched the app once.
const KEY = 'nh_alert';
let ctx = null;

/** { sound, vibrate, voice } all on unless the person turned them off in Settings (saved on this device). */
export function alertPrefs() {
  try { return { sound: true, vibrate: true, voice: true, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { return { sound: true, vibrate: true, voice: true }; }
}
export function setAlertPrefs(p) { try { localStorage.setItem(KEY, JSON.stringify({ ...alertPrefs(), ...p })); } catch { /* private mode */ } }

function audio() {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  if (!ctx) ctx = new AC();
  if (ctx.state === 'suspended') ctx.resume().catch(() => null);
  return ctx;
}
// Unlock audio on a touch/click/key so later notifications can play. Kept on every tap: phones suspend
// sound again when the app goes to the background.
['pointerdown', 'keydown', 'touchstart'].forEach((ev) => window.addEventListener(ev, () => { if (!ctx || ctx.state !== 'running') audio(); }, { passive: true }));

function tone(a, freq, start, dur, vol) {
  const o = a.createOscillator(), g = a.createGain();
  o.type = 'sine'; o.frequency.value = freq;
  g.gain.setValueAtTime(0.0001, a.currentTime + start);
  g.gain.exponentialRampToValueAtTime(vol, a.currentTime + start + 0.02);
  g.gain.exponentialRampToValueAtTime(0.0001, a.currentTime + start + dur);
  o.connect(g).connect(a.destination);
  o.start(a.currentTime + start); o.stop(a.currentTime + start + dur + 0.05);
}

let last = 0;
/** Plays the chime and vibrates. kind 'emergency' is louder, repeated and longer. */
export function notifyAlert(kind = 'normal', { force = false } = {}) {
  const now = Date.now();
  if (!force && now - last < 1500) return; // several at once: one alert
  last = now;
  const p = alertPrefs();
  const urgent = kind === 'emergency';
  if (p.sound || force) {
    try {
      const a = audio();
      if (a && a.state === 'running') {
        if (urgent) [0, 0.35, 0.7, 1.05].forEach((t, i) => tone(a, i % 2 ? 660 : 880, t, 0.3, 0.35));
        else { tone(a, 880, 0, 0.18, 0.18); tone(a, 1320, 0.14, 0.28, 0.14); }
      }
    } catch { /* no audio */ }
  }
  if ((p.vibrate || force) && navigator.vibrate) navigator.vibrate(urgent ? [400, 150, 400, 150, 400] : [120, 80, 120]);
}

// ---------------------------------------------------------------- spoken announcements
/** What to say out loud for a notification (short, always ends with "on N-Health"). */
export function phraseFor(n = {}) {
  const t = String(n.title || '');
  switch (n.type) {
    case 'message': return 'You have a new message on N Health';
    case 'appointment':
      if (/reminder|upcoming/i.test(t)) return 'You have an appointment on N Health soon';
      if (/new appointment|request/i.test(t)) return 'You have a new booking on N Health';
      return 'You have an appointment update on N Health';
    case 'order': return /new order/i.test(t) ? 'You have a new order on N Health' : 'You have an order update on N Health';
    case 'gig': case 'nurse': return 'You have a new request on N Health';
    case 'lab': return 'You have a new lab update on N Health';
    case 'payment': case 'cash_check': return 'You have a payment update on N Health';
    case 'emergency': return 'Emergency alert on N Health';
    case 'reminder': return 'You have a reminder on N Health';
    case 'update': return 'A new update is ready on N Health';
    default: return 'You have a new notification on N Health';
  }
}
let lastSpoken = 0;
let current = null; // keep a reference: Chrome can drop an utterance that is garbage-collected mid-speech
let waiting = null; // { text, at }: blocked because the page had no tap yet; said on the next tap
const synth = () => window.speechSynthesis;
/** Prefer an on-device English voice (online voices often stay silent on phones and in the background). */
function pickVoice() {
  const all = synth().getVoices() || [];
  const en = all.filter((v) => /^en/i.test(v.lang));
  const local = en.filter((v) => v.localService !== false);
  const pref = (list) => list.find((v) => /en[-_]NG/i.test(v.lang)) || list.find((v) => /^en[-_](GB|US)/i.test(v.lang)) || list[0];
  return pref(local) || pref(en) || null;
}
function say(text) {
  const s = synth();
  if (s.paused) s.resume();
  if (s.speaking || s.pending) s.cancel();
  const u = new SpeechSynthesisUtterance(text);
  const v = pickVoice();
  if (v) u.voice = v;
  u.lang = v?.lang || 'en-GB'; u.rate = 1; u.pitch = 1; u.volume = 1;
  u.onerror = (e) => { if (e.error === 'not-allowed') waiting = { text, at: Date.now() }; };
  u.onend = () => { if (current === u) current = null; };
  current = u;
  s.speak(u);
  // Android Chrome sometimes leaves a fresh utterance paused; nudge it.
  setTimeout(() => { try { if (s.paused) s.resume(); } catch { /* */ } }, 250);
}
// Recorded voice clips (public/voice), played through the same audio path as the chime. Phones and browsers
// often keep the built-in speech engine silent (no voice installed, background tab, autoplay rules), so the
// device voice is only a fallback for text that has no clip.
const CLIPS = {
  'You have a new message on N Health': 'message', 'You have a new booking on N Health': 'booking',
  'You have an appointment on N Health soon': 'appt_soon', 'You have an appointment update on N Health': 'appt_update',
  'You have a new order on N Health': 'order_new', 'You have an order update on N Health': 'order_update',
  'You have a new request on N Health': 'request', 'You have a new lab update on N Health': 'lab',
  'You have a payment update on N Health': 'payment', 'Emergency alert on N Health': 'emergency',
  'You have a reminder on N Health': 'reminder', 'A new update is ready on N Health': 'update',
  'You have a new notification on N Health': 'notification',
};
const buffers = {};
function loadClip(a, key) {
  if (!buffers[key]) {
    buffers[key] = fetch('/voice/' + key + '.mp3').then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error('missing'))))
      .then((b) => new Promise((ok, no) => { const pr = a.decodeAudioData(b, ok, no); if (pr && pr.then) pr.then(ok, no); }))
      .catch((e) => { delete buffers[key]; throw e; });
  }
  return buffers[key];
}
let pendingClip = null; // { key, at }: audio was still locked (no tap yet); played on the next tap
/** Plays a recorded clip; resolves false when it could not be played. */
async function playClip(key, delay) {
  const a = audio();
  if (!a) return false;
  if (a.state !== 'running') {
    await Promise.race([a.resume().catch(() => null), new Promise((r) => setTimeout(r, 300))]);
    if (a.state !== 'running') { pendingClip = { key, at: Date.now() }; return true; }
  }
  try {
    const buf = await loadClip(a, key);
    const src = a.createBufferSource(), g = a.createGain();
    g.gain.value = 1;
    src.buffer = buf; src.connect(g).connect(a.destination);
    src.start(a.currentTime + delay);
    return true;
  } catch { return false; }
}
// On the first tap: play an announcement that arrived while sound was still locked (within a minute).
['pointerdown', 'keydown', 'touchend'].forEach((ev) => window.addEventListener(ev, () => {
  if (!pendingClip) return;
  const c = pendingClip; pendingClip = null;
  if (Date.now() - c.at < 60000) setTimeout(() => { const a = audio(); if (a && a.state === 'running') playClip(c.key, 0); }, 150);
}, { capture: true, passive: true }));

/** Reads the announcement aloud (recorded voice, or the device voice for other text). Several at once: said once. */
export function speak(text, { force = false } = {}) {
  const p = alertPrefs();
  if ((!p.voice && !force) || !text) return;
  const now = Date.now();
  if (!force && now - lastSpoken < 4000) return;
  lastSpoken = now;
  const key = CLIPS[String(text).replace(/[.!]+$/, '')];
  if (key) {
    playClip(key, 0.5).then((ok) => { if (!ok) deviceVoice(text); }).catch(() => deviceVoice(text));
    return;
  }
  deviceVoice(text);
}
function deviceVoice(text) {
  if (!('speechSynthesis' in window)) return;
  try {
    // after the chime; wait briefly for voices if the browser has not loaded them yet
    const go = () => { try { say(text); } catch { /* no speech on this device */ } };
    if ((synth().getVoices() || []).length) setTimeout(go, 450);
    else {
      let done = false;
      const once = () => { if (!done) { done = true; go(); } };
      synth().addEventListener?.('voiceschanged', once, { once: true });
      setTimeout(once, 900);
    }
  } catch { /* no speech on this device */ }
}
// Browsers only allow speech after the person has tapped the page once. Use the first tap to unlock it
// (a silent word), and say an announcement that was blocked moments ago.
function unlockSpeech() {
  try {
    if (!('speechSynthesis' in window)) return;
    if (waiting && Date.now() - waiting.at < 60000) { const t = waiting.text; waiting = null; say(t); return; }
    waiting = null;
    if (unlockSpeech.done) return;
    unlockSpeech.done = true;
    const u = new SpeechSynthesisUtterance(' ');
    u.volume = 0;
    synth().speak(u);
  } catch { /* */ }
}
try {
  ['pointerdown', 'keydown', 'touchend'].forEach((e) => window.addEventListener(e, unlockSpeech, { capture: true, passive: true }));
  // Some browsers load voices late; ask early so the first announcement has one.
  window.speechSynthesis?.getVoices();
} catch { /* */ }
