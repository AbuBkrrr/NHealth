// "Confirm your email" screen. New accounts must confirm their email before using N-Health, so straight after
// sign-up (and on every open until it's done) this covers the whole app. Emergencies are never blocked: the
// red button opens the emergency screen, and the gate comes back as soon as the person leaves it.
import { post } from './api.js';
import { state } from './store.js';
import { esc, toast, busy } from './ui.js';

let el = null;
let kycEl = null;
let kycShown = false; // once per app open

const OVERLAY = 'position:fixed;inset:0;z-index:100000;background:rgba(15,23,42,.45);-webkit-backdrop-filter:blur(3px);backdrop-filter:blur(3px);overflow:auto;display:flex;align-items:center;justify-content:center;padding:24px 16px';
const CARD = 'max-width:380px;width:100%;text-align:center;background:var(--surface,#fff);border-radius:20px;padding:24px 20px;box-shadow:0 20px 50px rgba(0,0,0,.25)';
let bypass = false; // on the emergency screen

const onEmergency = () => /^#\/patient\/emergency/.test(location.hash);

export function needsEmail() {
  return !!state.user?.mustConfirmEmail;
}

export function hideEmailGate() {
  el?.remove();
  el = null;
  document.documentElement.style.overflow = '';
}

export function showEmailGate() {
  if (!needsEmail() || el || (bypass && onEmergency())) return;
  bypass = false;
  const u = state.user;
  el = document.createElement('div');
  el.id = 'emailgate';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  hideKycNudge();
  el.style.cssText = OVERLAY;
  el.innerHTML = `<div style="${CARD}">
    <div style="font-size:48px;line-height:1">📧</div>
    <h2 style="margin:12px 0 4px">Confirm your email</h2>
    <p class="muted">We sent a 6-digit code to<br><b>${esc(u.email || '')}</b></p>
    <input id="egcode" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="123456"
      style="font-size:28px;letter-spacing:8px;text-align:center;width:100%;margin-top:16px;padding:12px" aria-label="Code from the email">
    <div id="egerr" class="small" style="color:var(--error,#dc2626);min-height:18px;margin-top:6px"></div>
    <button class="btn btn-primary btn-block mt8" id="egok">Confirm</button>
    <button class="btn btn-outline btn-block mt8" id="egsend">Send a new code</button>
    <p class="small muted mt12">Check your spam folder too. The code expires in 10 minutes.</p>
    ${u.role === 'PATIENT' ? '<button class="btn btn-danger btn-block mt12" id="egsos">🚨 Emergency - get help now</button>' : ''}
    <button class="link mt12" id="egout" style="display:block;margin:12px auto 0">Wrong email? Sign out</button>
  </div>`;
  document.body.appendChild(el);
  document.documentElement.style.overflow = 'hidden';
  const code = el.querySelector('#egcode');
  const err = el.querySelector('#egerr');
  setTimeout(() => code.focus(), 50);
  // Accounts that never got a code (signed up before confirmation was required) get one now; a live code isn't replaced.
  post('/auth/verify-email/send', { ifNone: true }).catch(() => null);
  const confirm = (btn) => busy(btn, async () => {
    err.textContent = '';
    const v = code.value.replace(/\s/g, '');
    if (!/^\d{6}$/.test(v)) { err.textContent = 'Enter the 6-digit code from the email'; return; }
    try { await post('/auth/verify-email/confirm', { code: v }); } catch (e) { err.textContent = e.message || 'Invalid or expired code'; return; }
    const { refreshMe } = await import('../main.js');
    await refreshMe().catch(() => null);
    hideEmailGate();
    toast('✅ Email confirmed - welcome to N-Health!');
    setTimeout(showKycNudge, 1500);
    const { softRefresh } = await import('./router.js');
    softRefresh();
  });
  el.querySelector('#egok').onclick = (e) => confirm(e.target);
  code.addEventListener('input', () => { if (/^\d{6}$/.test(code.value.trim())) confirm(el.querySelector('#egok')); });
  let wait = 0;
  el.querySelector('#egsend').onclick = (e) => busy(e.target, async () => {
    if (wait > Date.now()) { err.textContent = 'Please wait a minute before asking for another code'; return; }
    try { await post('/auth/verify-email/send'); toast('📧 New code sent'); wait = Date.now() + 60_000; } catch (x) { err.textContent = x.message; }
  });
  el.querySelector('#egsos')?.addEventListener('click', () => { bypass = true; hideEmailGate(); location.hash = '#/patient/emergency'; });
  el.querySelector('#egout').onclick = () => { hideEmailGate(); window.nhLogout?.('Signed out'); };
}

// Leaving the emergency screen brings the gate back.
window.addEventListener('hashchange', () => { if (needsEmail() && !onEmergency()) { bypass = false; showEmailGate(); } });

// "Verify your identity" pop-up: shown each time the app is opened until KYC is submitted. It can be put off.
const KYC_SKIP = /^#\/(auth|permissions|kyc|patient\/emergency|legal|privacy|terms)/;
export function needsKyc() {
  const u = state.user;
  return !!u && u.role !== 'ADMIN' && ['NOT_STARTED', 'DECLINED', 'EXPIRED'].includes(u.kycStatus || 'NOT_STARTED');
}
export function hideKycNudge() {
  kycEl?.remove();
  kycEl = null;
  if (!el) document.documentElement.style.overflow = '';
}
export function showKycNudge() {
  if (kycShown || kycEl || el || !needsKyc() || needsEmail() || KYC_SKIP.test(location.hash)) return;
  kycShown = true;
  const rejected = state.user.kycStatus === 'DECLINED' || state.user.kycStatus === 'EXPIRED';
  kycEl = document.createElement('div');
  kycEl.id = 'kycnudge';
  kycEl.setAttribute('role', 'dialog');
  kycEl.setAttribute('aria-modal', 'true');
  kycEl.style.cssText = OVERLAY;
  kycEl.innerHTML = `<div style="${CARD}">
    <div style="font-size:48px;line-height:1">🪪</div>
    <h2 style="margin:12px 0 4px">${rejected ? 'Please verify your identity again' : 'Verify your identity'}</h2>
    <p class="muted">${rejected ? 'Your last documents could not be accepted. Send them again to unlock all of N-Health.' : 'It takes a few minutes and unlocks emergency dispatch, insurance, donations and payouts.'}</p>
    <button class="btn btn-primary btn-block mt12" id="kygo">Verify now</button>
    <button class="btn btn-outline btn-block mt8" id="kylater">Later</button>
  </div>`;
  document.body.appendChild(kycEl);
  document.documentElement.style.overflow = 'hidden';
  kycEl.querySelector('#kygo').onclick = () => { hideKycNudge(); location.hash = '#/kyc'; };
  kycEl.querySelector('#kylater').onclick = hideKycNudge;
  kycEl.onclick = (e) => { if (e.target === kycEl) hideKycNudge(); };
}
