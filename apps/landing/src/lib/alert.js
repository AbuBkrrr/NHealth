// Sound and vibration for new notifications while the app is open (push notifications use the phone's own sound).
// The chime is generated with Web Audio (no download). Phones only allow sound after the person has touched the app once.
const KEY = 'nh_alert';
let ctx = null;

/** { sound: true, vibrate: true } unless the person turned them off in Settings (saved on this device). */
export function alertPrefs() {
  try { return { sound: true, vibrate: true, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { return { sound: true, vibrate: true }; }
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
  if ((p.sound || force) && !document.hidden) {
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
