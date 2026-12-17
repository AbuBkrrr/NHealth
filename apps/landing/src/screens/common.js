// Reusable flows shared by several screens: payment, reviews, emergency numbers.
import { get, getFresh, post, del } from '../lib/api.js';
import { state, setState } from '../lib/store.js';
import { esc, $, $$, modal, toast, money, coins, busy, webOrigin } from '../lib/ui.js';
import { go } from '../lib/router.js';

export async function loadBalance() {
  try { const r = await get('/credits/balance'); setState({ balance: r.balance }); return r.balance; } catch { return state.balance ?? 0; }
}

const PURPOSE = { APPOINTMENT: 'appointment', PHARMACY_ORDER: 'pharmacy', LAB_TEST: 'lab', NURSE_REQUEST: 'nurse' };

/**
 * Payment chooser. Money always goes straight to the provider: card/transfer/USSD through a licensed gateway that
 * settles to the provider's own account, PayScrow escrow (a licensed escrow partner), or cash at the service.
 * Reward coins (free, never sold) can pay the whole bill, or part of it with the rest paid by card or cash.
 * Resolves true when paid (or checkout opened).
 */
/**
 * Booking deposit: part of the bill (usually 50%) paid online right after booking so the provider knows the
 * patient is serious. The rest is paid after the service. Returns true when the patient went to checkout.
 */
export function depositModal({ payableType, payableId, deposit, title }) {
  return new Promise((resolve) => {
    const mins = Math.max(1, Math.round((new Date(deposit.dueAt) - Date.now()) / 60000));
    const pol = deposit.policy || { freeCancelHours: 12, lateCancelFeePercent: 50 };
    modal(`<div class="modal-title">🔒 Secure your booking</div>
      <p class="muted small">${esc(title || 'Your booking')}</p>
      <div class="card mt8" style="padding:12px"><div style="font-size:22px;font-weight:700">${money(deposit.amount)}</div>
        <div class="small muted">Deposit to pay now. You pay the rest after the service (card or cash).</div></div>
      <div class="small mt8" style="text-align:left"><b>Cancellation policy</b><ul style="margin:4px 0 0 18px;padding:0">
        <li>Not paid within ${mins} min: the booking is cancelled.</li>
        <li>Provider declines or cancels: the whole deposit is refunded to your card.</li>
        <li>You cancel before the provider confirms, or ${pol.freeCancelHours}+ hours before the service: the deposit is refunded except N-Health's booking fee.</li>
        <li>You cancel later, or don't show up: N-Health's booking fee and ${pol.lateCancelFeePercent}% of the provider's part are kept, the rest is refunded to your card.</li>
        <li>Refunds always go back to your card. You can dispute a no-show report.</li></ul></div>
      <label class="check mt8"><input type="checkbox" id="dagree"> <span>I agree to the cancellation policy</span></label>
      <button class="btn btn-primary btn-block mt12" id="dpay">💳 Pay deposit</button>
      <button class="btn btn-outline btn-block mt8" data-later>Later</button>`, (box, close) => {
      box.querySelector('[data-later]').onclick = () => { close(); resolve(false); };
      $('#dpay', box).onclick = (e) => busy(e.target, async () => {
        if (!$('#dagree', box).checked) throw new Error('Please accept the cancellation policy');
        const r = await post('/booking-deposit', { payableType, payableId, agree: true, returnUrl: webOrigin() + '/' });
        sessionStorage.setItem('nh_paid', r.internalRef);
        close(); resolve(true);
        if (r.checkoutUrl) location.href = r.checkoutUrl; else throw new Error('Checkout unavailable');
      });
    });
  });
}

export async function payModal(opts) {
  const { payableType, payableId } = opts;
  const dep = PURPOSE[payableType] ? await getFresh(`/booking-deposit?payableType=${payableType}&payableId=${payableId}`).catch(() => null) : null;
  if (dep?.status === 'PENDING') return depositModal({ ...opts, deposit: dep });
  return payBill({ ...opts, depositPaid: dep?.status === 'PAID' ? dep.amount : 0 });
}

function payBill({ payableType, payableId, amount, title = 'Complete payment', depositPaid = 0 }) {
  return new Promise((resolve) => {
    const coinable = !!PURPOSE[payableType];
    Promise.all([loadBalance(), coinable ? getFresh('/coins/bill?payableType=' + payableType + '&payableId=' + payableId).catch(() => null) : null]).then(([bal, bill]) => {
      const cv = bill?.coinValue || state.config?.coinValue || 10;
      const total = bill?.total ?? amount;
      const applied = bill?.applied || 0;
      const owed = Math.max(0, total - applied); // left after coins already applied
      const myCoins = Math.floor((bal || 0) / cv);
      const cash = state.config?.cashEnabled && coinable;
      // card only when the provider's own account can receive it (split settlement); otherwise cash / coins
      const card = coinable && (state.config?.gateways || []).some((g) => g === 'paystack' || g === 'flutterwave') && bill?.cardReady !== false;
      const cardSoon = coinable && (state.config?.gateways || []).length && bill?.cardReady === false;
      // Coins for part of the bill: at most what they have, leaving at least ₦1 to pay by card or cash.
      const capCoins = bill?.maxCoins ?? Infinity; // pharmacy orders: delivery fee + over-the-counter items only
      const maxPart = Math.min(myCoins, capCoins, Math.ceil(owed / cv) - 1);
      const canPart = coinable && !applied && maxPart >= 1 && (card || cash);
      const canAll = myCoins * cv >= owed && owed > 0 && capCoins * cv >= total;
      const naira = (n) => money(n, { naira: true, convert: false });
      modal(`<div class="modal-title">💳 ${esc(title)}</div>
        <div class="booking-summary"><div class="total">Bill: ${naira(total)}</div>
          ${applied ? `<div class="small mt8">🪙 ${bill.appliedCoins} coins applied (−${naira(applied)}) <button class="link" id="unapply">Remove</button></div>` : ''}
          ${bill?.carried ? `<div class="small mt8">⚠️ Includes ${money(bill.carried)} N-Health fee from an earlier order cancelled after dispatch.</div>` : ''}
          ${depositPaid ? `<div class="small mt8">🔒 Deposit paid: ${money(depositPaid)}. This is the rest, due after the service.</div>` : ''}
          <div class="small" id="topay" style="font-weight:600;margin-top:4px">${applied ? 'Left to pay: ' + naira(owed) : ''}</div></div>
        ${canPart ? `<label class="check mt12"><input type="checkbox" id="usepart"> <span>Use some of my coins (you have ${myCoins}) and pay the rest</span></label>
          ${bill?.coinNote ? `<div class="small muted">${esc(bill.coinNote)}.</div>` : ''}
          <div class="row mt8 hidden" id="partbox"><input type="number" id="partn" min="1" max="${maxPart}" value="${maxPart}" inputmode="numeric" style="max-width:110px"> <span class="small muted">coins (up to ${maxPart})</span></div>` : ''}
        <div class="payment-methods mt12" id="pm"></div>
        <button class="btn btn-primary btn-block mt12" id="paynow">Continue</button>
        <button class="btn btn-outline btn-block mt8" data-later>Pay later</button>`, (box, close) => {
        let m = null;
        const part = () => ($('#usepart', box)?.checked ? Math.max(1, Math.min(maxPart, Math.floor(Number($('#partn', box).value) || 0))) : 0);
        const draw = () => {
          const k = part();
          const left = owed - k * cv;
          const opts = [
            card && ['card', '💳', 'Pay online (Paystack)', 'Card, bank transfer, USSD, QR, bank app, Apple Pay - paid straight to the provider\'s account'],
            cash && ['cash', '💵', 'Cash', 'Pay the provider at the service'],
            state.config?.escrow && coinable && !applied && !k && ['escrow', '🔒', 'Escrow', 'Held by our licensed escrow partner until the service is done'],
            canAll && !k && ['coins', '🪙', applied ? 'Pay the rest with coins' : 'Pay it all with my coins', `You have ${myCoins} coins`],
          ].filter(Boolean);
          if (!opts.some((o) => o[0] === m)) m = opts[0]?.[0];
          $('#pm', box).innerHTML = opts.map(([key, i, n, d]) => `<div class="payment-method ${key === m ? 'selected' : ''}" data-m="${key}"><div class="icon">${i}</div><div class="name">${n}</div><div class="desc">${d}</div></div>`).join('')
            || '<div class="banner warn">Payment isn\'t available for this provider yet. Please contact them.</div>';
          if (cardSoon) $('#pm', box).insertAdjacentHTML('beforeend', '<div class="small muted mt8">💳 Card payment isn\'t available for this provider yet: they haven\'t added the bank account card payments are paid into.</div>');
          $('#paynow', box).disabled = !opts.length;
          if (k) $('#topay', box).textContent = `${k} coins (−${naira(k * cv)}) • you pay ${naira(left)} by ${m === 'cash' ? 'cash' : 'card'}`;
          else if (!applied) $('#topay', box).textContent = '';
          $$('[data-m]', box).forEach((x) => (x.onclick = () => { m = x.dataset.m; draw(); }));
        };
        draw();
        $('#usepart', box)?.addEventListener('change', (e) => { $('#partbox', box).classList.toggle('hidden', !e.target.checked); draw(); });
        $('#partn', box)?.addEventListener('input', draw);
        $('#unapply', box)?.addEventListener('click', (e) => busy(e.target, async () => {
          await del('/coins/bill', { payableType, payableId }); await loadBalance(); toast('🪙 Coins returned'); close(); payBill({ payableType, payableId, amount, title, depositPaid }).then(resolve);
        }));
        box.querySelector('[data-later]').onclick = () => { close(); resolve(false); };
        $('#paynow', box).onclick = (e) => busy(e.target, async () => {
          const k = part();
          if (k && m !== 'coins') { await post('/coins/bill', { payableType, payableId, coins: k }); loadBalance(); }
          if (m === 'card') {
            const r = await post('/payments/card', { payableType, payableId, returnUrl: webOrigin() + '/' });
            sessionStorage.setItem('nh_paid', r.internalRef);
            close(); resolve(true);
            if (r.checkoutUrl) location.href = r.checkoutUrl; else throw new Error('Checkout unavailable');
            return;
          }
          if (m === 'cash') {
            await post('/payments', { payableType, payableId, method: 'CASH' });
            toast(`💵 Pay the provider ${naira(owed - k * cv)} in cash - they will confirm receipt in the app`);
            close(); resolve(true); return;
          }
          if (m === 'coins') {
            await post('/payments', { payableType, payableId, method: 'WALLET' });
            loadBalance();
            toast('✅ Paid with your reward coins');
            close(); resolve(true); return;
          }
          const r = await post('/escrow/initiate', { purpose: PURPOSE[payableType], purposeId: payableId, description: title });
          close(); resolve(true);
          if (r.paymentLink) location.href = r.paymentLink;
        });
      });
    });
  });
}

export function reviewModal({ contextType, contextId, name }) {
  modal(`<div class="modal-title">⭐ Rate ${esc(name || 'your provider')}</div><div class="stars center">${[1, 2, 3, 4, 5].map((n) => `<span data-s="${n}">★</span>`).join('')}</div>
    <div class="form-group mt8"><textarea id="rc" rows="3" placeholder="Share your experience (optional)"></textarea></div><button class="btn btn-primary btn-block" id="rs">Submit review</button>`, (box, close) => {
    let r = 0;
    $$('[data-s]', box).forEach((s) => (s.onclick = () => { r = +s.dataset.s; $$('[data-s]', box).forEach((x) => x.classList.toggle('on', +x.dataset.s <= r)); }));
    $('#rs', box).onclick = (e) => busy(e.target, async () => {
      if (!r) throw new Error('Choose a rating');
      await post('/reviews', { contextType, contextId, rating: r, comment: $('#rc', box).value });
      toast('🙏 Thanks for your review'); close();
    });
  });
}

export function emergencyNumbers() {
  const n = state.config?.emergencyNumbers || {};
  return n[state.user?.country] || n.DEFAULT || ['112'];
}

// ---------------------------------------------------------------- invite friends (home pages)
/** Card inviting friends and family (patients) or colleagues (providers) with the person's own link. */
export function inviteCard() {
  const u = state.user; if (!u?.referralCode) return '';
  const patient = u.role === 'PATIENT';
  return `<div class="card invite-card"><div class="row"><div style="font-size:30px">🎁</div><div class="grow">
      <div style="font-weight:700">${patient ? 'Invite friends & family' : 'Invite colleagues & patients'}</div>
      <div class="small muted">${patient ? 'Help someone you love get care faster - doctors, pharmacies and emergency help in one app.' : 'Bring other providers and your patients to N-Health.'} Your code: <b>${esc(u.referralCode)}</b></div>
      ${(state.config?.inviteRewardCoins ?? 1) > 0 ? `<div class="small" style="margin-top:2px">🪙 Earn ${state.config?.inviteRewardCoins ?? 1} coin for every friend who joins. <span class="invite-stats"></span></div>` : ''}</div></div>
    <div class="row mt8"><button class="btn btn-primary btn-sm grow" data-invite="share">📤 Share invite</button><button class="btn btn-outline btn-sm" data-invite="wa" aria-label="Share on WhatsApp">WhatsApp</button><button class="btn btn-outline btn-sm" data-invite="copy" aria-label="Copy invite link">Copy</button></div></div>`;
}
/** Fills "3 joined • 3 coins earned" into any invite card on screen. */
export function loadInviteStats(root = document) {
  get('/invites/summary').then((r) => {
    root.querySelectorAll('.invite-stats').forEach((x) => { x.textContent = r.joined ? `${r.joined} joined • ${r.coinsEarned.toLocaleString()} coin${r.coinsEarned === 1 ? '' : 's'} earned` : ''; });
  }).catch(() => null);
}
export function inviteText() {
  const u = state.user || {};
  const link = `${webOrigin()}/?ref=${encodeURIComponent(u.referralCode || '')}`;
  const text = u.role === 'PATIENT'
    ? `Join me on N-Health: book doctors, order medicines, get test results and emergency help in one app. Sign up with my code ${u.referralCode}: ${link}`
    : `I use N-Health to see patients, take payments and manage my practice. Join with my code ${u.referralCode}: ${link}`;
  return { text, link };
}
document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-invite]'); if (!b) return;
  // Tag the link with where it was shared from, so Marketing → Invites shows which channel works.
  const ch = { wa: 'whatsapp', share: 'share' }[b.dataset.invite] || 'copy';
  const base = inviteText();
  const text = base.text.replace(base.link, base.link + '&utm_source=' + ch + '&utm_medium=invite');
  if (b.dataset.invite === 'wa') { window.open('https://wa.me/?text=' + encodeURIComponent(text), '_blank', 'noopener'); return; }
  if (b.dataset.invite === 'share' && navigator.share) { navigator.share({ title: 'N-Health', text }).catch(() => null); return; }
  try { await navigator.clipboard.writeText(text); toast('📋 Invite copied - paste it in any chat'); } catch { toast(text); }
});

// ---------------------------------------------------------------- after-service check-in
const LATER_KEY = 'nh_after_later';
const laterMap = () => { try { return JSON.parse(localStorage.getItem(LATER_KEY) || '{}'); } catch { return {}; } };
/**
 * Pops up once a consultation, nurse visit, lab test or delivery is finished: rate it and say how the bill was
 * paid (in the app, cash, not yet, or it didn't happen). Settles the balance after a deposit and keeps cash honest.
 */
export async function afterServiceCheck() {
  if (state.user?.role !== 'PATIENT') return hidePaywall();
  const list = await getFresh('/patient/after-service').catch(() => null);
  if (!list) return; // offline: keep whatever is shown
  // A finished service with a balance: the app stays locked until it is paid (or the provider confirms cash).
  const bill = list.find((x) => x.blocking);
  if (bill) return showPaywall(bill);
  hidePaywall();
  if (document.querySelector('#modal.active')) return;
  const later = laterMap();
  const it = list.find((x) => x.needsReview && !(later[x.id] > Date.now()));
  if (!it) return;
  const askPay = false; // payments are settled on the lock screen; this pop-up only asks for the review
  modal(`<div class="modal-title">🩺 How was your ${esc(it.label)}?</div>
    <p class="muted small">With <b>${esc(it.provider)}</b>. Your answers keep N-Health fair and safe.</p>
    ${it.needsReview ? `<div class="stars center">${[1, 2, 3, 4, 5].map((n) => `<span data-s="${n}">★</span>`).join('')}</div>
    <textarea id="asrv" rows="2" maxlength="500" placeholder="Review (optional)" style="width:100%" class="mt8"></textarea>` : ''}
    ${askPay ? `<div class="small mt8" style="font-weight:600">${money(it.amount)} ${it.payment === 'CASH_UNCONFIRMED' ? 'to pay in cash' : 'still to pay'} - how was it paid?</div>
    <button class="btn btn-outline btn-block mt8" data-as="APP">💳 I paid in the app</button>
    <button class="btn btn-outline btn-block mt8" data-as="CASH">💵 I paid cash to the provider</button>
    <button class="btn btn-primary btn-block mt8" data-as="NOT_YET">⏳ Not paid yet - pay now</button>
    <button class="btn btn-outline btn-block mt8" data-as="NO_SERVICE">❌ The service didn't happen</button>
    <div id="asnote" style="display:none" class="mt8"><textarea id="asnt" rows="2" maxlength="500" placeholder="What happened? (optional)" style="width:100%"></textarea><button class="btn btn-primary btn-block mt8" id="assend">Send</button></div>`
    : '<button class="btn btn-primary btn-block mt8" id="asrs">Submit review</button>'}
    <button class="btn btn-outline btn-block mt8" id="aslater">Later</button>`, (box, close) => {
    let stars = 0;
    $$('[data-s]', box).forEach((s) => (s.onclick = () => { stars = +s.dataset.s; $$('[data-s]', box).forEach((x) => x.classList.toggle('on', +x.dataset.s <= stars)); }));
    const review = async () => { if (stars && it.needsReview) await post('/reviews', { contextType: it.type, contextId: it.id, rating: stars, comment: $('#asrv', box)?.value || undefined }).catch(() => null); };
    const answer = (paid, btn) => busy(btn, async () => {
      if (it.needsReview && !stars && paid !== 'NO_SERVICE') throw new Error('Tap the stars to rate first');
      const r = await post('/patient/after-service', { type: it.type, id: it.id, paid, note: $('#asnt', box)?.value || '' });
      await review();
      close();
      if (r.status === 'PAY') { await payModal({ payableType: it.type, payableId: it.id, amount: r.amount, title: 'Pay the balance' }); return; }
      toast(r.status === 'PAID' ? '🙏 Thank you - recorded as paid' : r.status === 'CHECKING' ? '🔎 Thanks - N-Health is checking your payment' : '🙏 Thanks - an N-Health officer will look into it');
    });
    $$('[data-as]', box).forEach((b) => (b.onclick = () => (b.dataset.as === 'NO_SERVICE' ? ($('#asnote', box).style.display = 'block') : answer(b.dataset.as, b))));
    $('#assend', box)?.addEventListener('click', (e) => answer('NO_SERVICE', e.target));
    $('#asrs', box)?.addEventListener('click', (e) => busy(e.target, async () => { if (!stars) throw new Error('Tap the stars to rate'); await review(); close(); toast('🙏 Thanks for your review'); }));
    $('#aslater', box).onclick = () => { const m = laterMap(); m[it.id] = Date.now() + 12 * 3600_000; try { localStorage.setItem(LATER_KEY, JSON.stringify(m)); } catch { /* private mode */ } close(); };
  });
}

// ---------------------------------------------------------------- balance lock screen
// Emergency help, messages, calls and support always stay reachable.
const FREE_ROUTES = /^#\/(patient\/emergency|chat\/|support|notifications|call)/;
let paywallItem = null;
function hidePaywall() { paywallItem = null; document.getElementById('paywall')?.remove(); }
function showPaywall(it) {
  paywallItem = it;
  let el = document.getElementById('paywall');
  if (FREE_ROUTES.test(location.hash)) { el?.remove(); return; }
  if (!el) { el = document.createElement('div'); el.id = 'paywall'; el.className = 'paywall'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); document.body.appendChild(el); }
  const cash = it.payment === 'CASH_UNCONFIRMED';
  el.innerHTML = `<div class="paywall-card">
    <div class="modal-title">${cash ? '⏳ Waiting for cash confirmation' : '💳 Pay the balance for your ' + esc(it.label)}</div>
    <p class="muted small">${cash
      ? `You said you paid <b>${money(it.amount)}</b> in cash. <b>${esc(it.provider)}</b> must tap <b>Received</b> to close this bill. We have told them.`
      : `<b>${esc(it.provider)}</b> marked your ${esc(it.label)} as completed. <b>${money(it.amount)}</b> is left to pay.`}</p>
    ${cash ? `<button class="btn btn-primary btn-block mt8" data-pw="REMIND">🔔 Remind ${esc(it.provider)}</button>
      <button class="btn btn-outline btn-block mt8" data-pw="CARD">💳 Pay by card instead</button>`
    : `<button class="btn btn-primary btn-block mt8" data-pw="CARD">💳 Pay ${money(it.amount)} now</button>
      <button class="btn btn-outline btn-block mt8" data-pw="CASH">💵 I paid cash to the provider</button>
      <button class="btn btn-outline btn-block mt8" data-pw="APP">🧾 I already paid in the app</button>`}
    ${it.providerUserId ? `<button class="btn btn-outline btn-block mt8" data-pw="CHAT">💬 Message ${esc(it.provider)}</button>` : ''}
    <button class="btn btn-outline btn-block mt8" data-pw="NO_SERVICE">❌ The service didn't happen</button>
    <div data-pw-note style="display:none" class="mt8"><textarea id="pwnt" rows="2" maxlength="500" placeholder="What happened?" style="width:100%"></textarea><button class="btn btn-primary btn-block mt8" data-pw="SEND">Send to N-Health</button></div>
    <div class="row mt12" style="justify-content:center;gap:16px"><a href="#/patient/emergency" class="small">🚨 Emergency</a><a href="#/support" class="small">❓ Help</a></div>
  </div>`;
  el.onclick = async (e) => {
    const b = e.target.closest('[data-pw]'); if (!b) return;
    const k = b.dataset.pw;
    if (k === 'CHAT') return go('/chat/' + it.providerUserId);
    if (k === 'NO_SERVICE') { el.querySelector('[data-pw-note]').style.display = 'block'; return; }
    if (k === 'CARD') { await payModal({ payableType: it.type, payableId: it.id, amount: it.amount, title: 'Pay the balance' }); return afterServiceCheck(); }
    busy(b, async () => {
      const r = await post('/patient/after-service', { type: it.type, id: it.id, paid: k === 'SEND' ? 'NO_SERVICE' : k, note: el.querySelector('#pwnt')?.value || '' });
      toast(r.status === 'WAITING' ? (k === 'REMIND' ? (r.reminded ? '🔔 Reminder sent' : 'Reminder already sent - try again in a few minutes') : `💵 We asked ${it.provider} to confirm`)
        : r.status === 'CHECKING' ? '🔎 No payment found yet - N-Health has been asked to check it' : r.status === 'DISPUTE' ? '🙏 Sent - an N-Health officer will look into it' : '✅ Paid - thank you');
      await afterServiceCheck();
    });
  };
}
if (typeof window !== 'undefined') {
  // Follow the patient around the app and react at once when the provider completes a job or confirms cash.
  window.addEventListener('hashchange', () => { if (paywallItem) showPaywall(paywallItem); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && state.user?.role === 'PATIENT') afterServiceCheck().catch(() => null); });
}
