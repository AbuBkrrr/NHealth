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
// Unlock audio on the first touch/click/key so later notifications can play.
['pointerdown', 'keydown', 'touchstart'].forEach((ev) => window.addEventListener(ev, function unlock() { audio(); window.removeEventListener(ev, unlock); }, { once: true, passive: true }));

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
    default: return 'You have a new notification on N Health';
  }
}
let lastSpoken = 0;
/** Reads the announcement aloud with the device's built-in voice (no download). Several at once: said once. */
export function speak(text, { force = false } = {}) {
  const p = alertPrefs();
  if ((!p.voice && !force) || !('speechSynthesis' in window) || !text) return;
  const now = Date.now();
  if (!force && now - lastSpoken < 4000) return;
  lastSpoken = now;
  try {
    const u = new SpeechSynthesisUtterance(text);
    const voices = window.speechSynthesis.getVoices();
    u.voice = voices.find((v) => /en[-_]NG/i.test(v.lang)) || voices.find((v) => /^en[-_](GB|US)/i.test(v.lang)) || voices.find((v) => /^en/i.test(v.lang)) || null;
    u.lang = u.voice?.lang || 'en-GB'; u.rate = 1; u.volume = 1;
    window.speechSynthesis.cancel();
    // after the chime
    setTimeout(() => window.speechSynthesis.speak(u), 450);
  } catch { /* no speech on this device */ }
}
// Some browsers load voices late; ask early so the first announcement has one.
try { window.speechSynthesis?.getVoices(); } catch { /* */ }
