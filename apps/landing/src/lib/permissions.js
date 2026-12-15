// Phone permissions (location, microphone, camera, notifications): an "Allow permissions" screen after sign-up,
// and a short explanation before a button asks the phone for one. If a permission was blocked earlier the phone
// will not ask again, so we say where to turn it back on.
import { modal, esc, toast, locate, appBar, card, skeleton } from './ui.js';
import { enablePush } from './push.js';

const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
const app = () => window.Capacitor?.isNativePlatform?.() || matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const media = async (c) => { const s = await navigator.mediaDevices.getUserMedia(c); s.getTracks().forEach((t) => t.stop()); };

export const PERMS = {
  location: { icon: '📍', title: 'Location (GPS)', why: 'Find doctors, pharmacies, labs and hospitals near you, and send your exact location to ambulances in an emergency.', query: 'geolocation',
    ok: () => !!navigator.geolocation, request: () => locate({ timeout: 15000, fresh: true }) },
  microphone: { icon: '🎙️', title: 'Microphone', why: 'Talk to doctors and other providers on in-app voice and video calls.', query: 'microphone',
    ok: () => !!navigator.mediaDevices?.getUserMedia, request: () => media({ audio: true }) },
  camera: { icon: '📷', title: 'Camera', why: 'See your doctor on video calls, and take photos of prescriptions, results and your ID.', query: 'camera',
    ok: () => !!navigator.mediaDevices?.getUserMedia, request: () => media({ video: true }) },
  notifications: { icon: '🔔', title: 'Notifications', why: 'Know at once about bookings, test results, orders, messages and missed calls.',
    ok: () => 'Notification' in window, request: () => enablePush().catch(async (e) => { if ((await Notification.requestPermission()) !== 'granted') throw e; }) },
};

/** 'granted' | 'denied' | 'prompt' | 'unsupported' */
export async function permState(k) {
  const p = PERMS[k];
  if (!p?.ok()) return 'unsupported';
  if (k === 'notifications') return Notification.permission === 'default' ? 'prompt' : Notification.permission;
  try { return (await navigator.permissions.query({ name: p.query })).state; } catch { return 'prompt'; } // some browsers can't tell: ask
}

// Remember on this device what worked and which explanations were shown, so nothing is asked twice.
const mem = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k) => { try { localStorage.setItem(k, '1'); } catch { /* */ } } };
const allowed = (k) => mem.get('nh_perm_ok_' + k);

/** Asks the phone for one permission; true when it is allowed. */
export async function requestPerm(k) {
  let ok = true;
  try { await PERMS[k].request(); } catch { ok = false; }
  if (k === 'notifications') ok = Notification.permission === 'granted';
  else if (!ok && k === 'location') ok = (await permState(k)) === 'granted'; // GPS allowed but no fix yet (indoors)
  if (ok) mem.set('nh_perm_ok_' + k);
  return ok;
}

function howTo(kinds) {
  const names = kinds.map((k) => PERMS[k].title.replace(' (GPS)', '')).join(' and ');
  if (ios) return `<li>Open your iPhone <b>Settings</b> → <b>${app() ? 'N-Health' : 'Safari'}</b>.</li><li>Allow <b>${esc(names)}</b>, then come back and try again.</li>`;
  return app()
    ? `<li>Open your phone <b>Settings → Apps → N-Health</b> (or <b>Chrome</b>) <b>→ Permissions</b>.</li><li>Allow <b>${esc(names)}</b>, then come back and try again.</li>`
    : `<li>Tap the <b>🔒</b> icon beside the web address → <b>Permissions</b>.</li><li>Allow <b>${esc(names)}</b> (or tap <b>Reset</b>), then try again.</li>`;
}

/** Shows how to turn on permissions the phone has blocked. */
export function blockedHelp(kinds) {
  return new Promise((res) => modal(`<div class="modal-title">${PERMS[kinds[0]].icon} Turn on ${esc(kinds.map((k) => PERMS[k].title).join(' & '))}</div>
    <p class="muted small">It is blocked for N-Health, so your phone will not ask again.</p><ol class="small" style="padding-left:18px;line-height:1.6">${howTo(kinds)}</ol>
    <button class="btn btn-primary btn-block mt8" data-ok>OK</button>`, (box, close) => { box.querySelector('[data-ok]').onclick = close; }, () => res(false)));
}

/** Before a button uses a permission: explain it, ask the phone, or say how to unblock it. Resolves true when all are allowed. */
export async function ensurePermission(kinds, reason = '') {
  kinds = [].concat(kinds);
  // Some browsers can't say if a permission is already allowed (they answer "prompt" every time): trust what worked before.
  const states = (await Promise.all(kinds.map(permState))).map((s, i) => (s === 'prompt' && allowed(kinds[i]) ? 'granted' : s));
  if (states.every((s) => s === 'granted')) return true;
  if (states.includes('unsupported')) { toast('This phone or browser does not support ' + kinds.filter((k, i) => states[i] === 'unsupported').map((k) => PERMS[k].title).join(' and ')); return false; }
  const blocked = kinds.filter((k, i) => states[i] === 'denied');
  if (blocked.length) return blockedHelp(blocked);
  const ask = kinds.filter((k, i) => states[i] !== 'granted');
  // The explanation is shown once per permission; after that only the phone's own question appears (if it is needed at all).
  if (ask.every((k) => mem.get('nh_perm_told_' + k))) {
    let ok = true;
    for (const k of ask) ok = (await requestPerm(k)) && ok;
    if (!ok) { const now = await Promise.all(ask.map(permState)); const b = ask.filter((k, i) => now[i] === 'denied'); if (b.length) await blockedHelp(b); }
    return ok;
  }
  ask.forEach((k) => mem.set('nh_perm_told_' + k));
  return new Promise((res) => {
    let done = false;
    modal(`<div class="modal-title">Allow ${esc(ask.map((k) => PERMS[k].title).join(' & '))}</div>
      ${reason ? `<p class="small">${esc(reason)}</p>` : ''}${ask.map((k) => `<div class="row" style="gap:8px;align-items:flex-start;margin:8px 0"><span style="font-size:22px">${PERMS[k].icon}</span><span class="small muted">${esc(PERMS[k].why)}</span></div>`).join('')}
      <p class="small muted">Your phone will ask next: tap <b>Allow</b>.</p>
      <div class="row gap8 mt8"><button class="btn btn-outline grow" data-no>Not now</button><button class="btn btn-primary grow" data-yes>Continue</button></div>`,
    (box, close) => {
      box.querySelector('[data-no]').onclick = close;
      box.querySelector('[data-yes]').onclick = async () => {
        done = true; close();
        let ok = true;
        for (const k of ask) ok = (await requestPerm(k)) && ok;
        if (!ok) { const now = await Promise.all(ask.map(permState)); const b = ask.filter((k, i) => now[i] === 'denied'); if (b.length) await blockedHelp(b); }
        res(ok);
      };
    }, () => { if (!done) res(false); });
  });
}

/** "Allow permissions" screen, shown once after sign-up (and from Settings). */
export async function permissionsScreen(el, _p, q) {
  const next = q.next && /^\/[\w\-/?=&.]*$/.test(q.next) ? q.next : null;
  const { go, home } = await import('./router.js');
  try { localStorage.setItem('nh_perm_seen', '1'); } catch { /* */ }
  el.innerHTML = appBar({ title: '🔐 Allow permissions', back: next ? false : true }) + `<p class="muted small">N-Health works best with these turned on. Tap <b>Allow</b> on each one; your phone will ask you to confirm. You can change them any time.</p><div id="pl">${skeleton(2)}</div>
    <button class="btn btn-primary btn-block mt12" id="done">${next ? 'Continue' : 'Done'}</button>`;
  const badge = { granted: '<span class="badge badge-success">✓ Allowed</span>', denied: '<span class="badge badge-error">Blocked</span>', unsupported: '<span class="badge">Not available</span>' };
  const draw = async () => {
    const st = (await Promise.all(Object.keys(PERMS).map(permState))).map((s, i) => (s === 'prompt' && allowed(Object.keys(PERMS)[i]) ? 'granted' : s));
    el.querySelector('#pl').innerHTML = card(Object.entries(PERMS).map(([k, p], i) => `<div class="row" style="gap:10px;align-items:center;padding:10px 0;border-bottom:1px solid var(--border,#eee)">
      <span style="font-size:26px">${p.icon}</span><div class="grow"><b>${esc(p.title)}</b><div class="small muted">${esc(p.why)}</div></div>
      ${badge[st[i]] || `<button class="btn btn-primary btn-sm" data-allow="${k}">Allow</button>`}${st[i] === 'denied' ? `<button class="btn btn-outline btn-sm" data-help="${k}">How?</button>` : ''}</div>`).join(''));
  };
  el.querySelector('#pl').onclick = async (e) => {
    const a = e.target.closest('[data-allow]'), h = e.target.closest('[data-help]');
    if (a) { a.disabled = true; a.textContent = '…'; mem.set('nh_perm_told_' + a.dataset.allow); await requestPerm(a.dataset.allow); draw(); }
    if (h) blockedHelp([h.dataset.help]);
  };
  el.querySelector('#done').onclick = () => go(next || home(), { replace: true });
  await draw();
}
