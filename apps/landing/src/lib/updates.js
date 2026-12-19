// App updates. No pop-ups: a new version installs quietly (it switches over while the app is in the background),
// and people hear about updates only through the notification bell, when an admin sends one (admin → App updates).
// Tapping that notification installs the update now, or shows the notes if this phone already has it.
// Release notes live in public/whats-new.json (newest first); add an entry for every user-facing change.
import { esc, modal, $ } from './ui.js';
import { state } from './store.js';

/* global __RELEASE__ */
export const RUNNING = typeof __RELEASE__ !== 'undefined' ? __RELEASE__ : '0';
const SEEN = 'nh_release_seen';
const num = (v) => String(v).split('.').map((x) => parseInt(x, 10) || 0);
export function newer(a, b) { const x = num(a), y = num(b); for (let i = 0; i < Math.max(x.length, y.length); i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; }
const store = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* */ } } };

async function notes() {
  try { const r = await fetch('/whats-new.json', { cache: 'no-store' }); return r.ok ? await r.json() : []; } catch { return []; }
}
/** Notes people see: not silent fixes ("announce": false), and admin-only changes ("admin": true) only for admins. */
const visible = (rels) => rels.filter((r) => r.announce !== false && (!r.admin || state.user?.role === 'ADMIN'));
const list = (rels) => rels.map((r) => `<div style="margin:10px 0"><b>${esc(r.title)}</b><div class="small muted">${esc(r.date || r.version)}</div>
  <ul style="margin:6px 0 0 18px;padding:0;font-size:13px;line-height:1.6">${(r.items || []).map((i) => `<li>${esc(i)}</li>`).join('')}</ul></div>`).join('');

let banner = null, reloading = false;
/** Reloads into the new version (the new worker has already saved it on the phone). */
export async function applyUpdate() {
  if (reloading) return; reloading = true;
  const reg = await navigator.serviceWorker?.getRegistration?.().catch(() => null);
  if (reg) {
    await reg.update().catch(() => null);
    const w = reg.installing || reg.waiting;
    if (w) { // let the new version finish saving, then switch (max 20s on a slow line)
      await new Promise((ok) => { const t = setTimeout(ok, 20000); w.addEventListener('statechange', () => { if (w.state === 'activated' || w.state === 'redundant') { clearTimeout(t); ok(); } }); w.postMessage?.({ type: 'SKIP_WAITING' }); });
    }
  }
  location.reload();
}

/** Shows the "Update ready" bar with what is new. */
export async function showUpdateReady() {
  if (banner || reloading) return;
  const rels = visible((await notes()).filter((r) => newer(r.version, RUNNING)));
  const head = rels[0];
  banner = document.createElement('div');
  banner.setAttribute('role', 'status');
  banner.style.cssText = 'position:fixed;left:12px;right:12px;bottom:calc(76px + env(safe-area-inset-bottom,0px));z-index:9999;max-width:520px;margin:0 auto;background:#1A73E8;color:#fff;border-radius:14px;padding:12px 14px;box-shadow:0 8px 24px rgba(0,0,0,.25);font-size:14px';
  banner.innerHTML = `<div style="display:flex;gap:10px;align-items:center"><div style="flex:1;min-width:0"><b>🎉 A new version of N-Health is ready</b>
    <div style="font-size:12px;opacity:.9;margin-top:2px">${esc(head ? head.title : 'Improvements and fixes')}</div></div>
    <button id="nhUpd" class="btn btn-sm" style="background:#fff;color:#1A73E8;font-weight:700;white-space:nowrap">Update now</button></div>
    <div style="display:flex;justify-content:space-between;margin-top:6px;font-size:12px">${rels.length ? '<a href="#" id="nhUpdMore" style="color:#fff;text-decoration:underline">What\'s new?</a>' : '<span></span>'}<a href="#" id="nhUpdLater" style="color:#fff;opacity:.85">Later</a></div>`;
  document.body.appendChild(banner);
  const go = (e) => { e?.preventDefault(); banner.innerHTML = '<b>⏳ Updating…</b>'; applyUpdate(); };
  $('#nhUpd', banner).onclick = go;
  $('#nhUpdLater', banner).onclick = (e) => { e.preventDefault(); banner.remove(); banner = null; };
  $('#nhUpdMore', banner)?.addEventListener('click', (e) => { e.preventDefault();
    modal(`<h3 style="margin:0 0 4px">✨ What's new</h3>${list(rels)}<button class="btn btn-primary btn-block mt8" id="nhUpd2">Update now</button>`, (box) => { $('#nhUpd2', box).onclick = go; }); });
}

/** After an update: shows the notes once. A first-time user just starts on the current version. */
export async function showWhatsNew(force = false) {
  const seen = store.get(SEEN);
  store.set(SEEN, RUNNING);
  if (!force && (!seen || !newer(RUNNING, seen))) return;
  const rels = visible((await notes()).filter((r) => !newer(r.version, RUNNING) && (force || newer(r.version, seen))));
  const shown = force ? rels.slice(0, 3) : rels;
  if (!shown.length) return;
  // Opened from an update notice: offer Update now (fetches the newest version and reloads; harmless if already current).
  const btn = force ? '<button class="btn btn-primary btn-block mt8" id="nhUpd3">⬆️ Update now</button>' : '<button class="btn btn-primary btn-block mt8" data-close>Got it</button>';
  modal(`<h3 style="margin:0 0 4px">✨ ${force ? "What's new" : "You're up to date"}</h3><p class="small muted" style="margin:0">${force ? 'Recent changes to N-Health' : 'Here is what changed in this update'}</p>${list(shown)}${btn}`,
    (box, close) => {
      box.querySelectorAll('[data-close]').forEach((b) => (b.onclick = close));
      const u = $('#nhUpd3', box);
      if (u) u.onclick = () => { u.disabled = true; u.textContent = '⏳ Updating…'; applyUpdate(); };
    });
}

/** True when a newer version than the one running is published. */
export async function updateAvailable() {
  const latest = (await notes())[0];
  return !!(latest && newer(latest.version, RUNNING));
}

/** An admin just announced an update: show the "Update now" bar right away (nothing if this phone already has it). */
export async function announceUpdate() {
  if (await updateAvailable()) return showUpdateReady();
}

/** From the "New update" notification: install it if this phone is behind, else show the notes. */
export async function openUpdate() {
  const latest = (await notes())[0];
  if (latest && newer(latest.version, RUNNING)) return showUpdateReady().then(() => { if (banner) $('#nhUpd', banner)?.click(); });
  return showWhatsNew(true);
}

/**
 * Watches for a new version (on open, when the app comes back to the front, and every 30 min) and installs it quietly:
 * when the person leaves the app, the new version takes over, and it loads the next time they come back.
 */
export function watchUpdates(reg) {
  if (!reg) return;
  let ready = false;
  const onHide = () => {
    if (document.visibilityState === 'hidden') {
      const w = reg.waiting;
      if (w && navigator.serviceWorker.controller) { w.postMessage?.({ type: 'SKIP_WAITING' }); ready = true; }
    } else if (ready && !reloading) { reloading = true; location.reload(); }
    else if (navigator.onLine) reg.update().catch(() => null);
  };
  document.addEventListener('visibilitychange', onHide);
}
