// Public browsing (no account needed): find services, medicines, donation campaigns and health tips.
// Using anything (book, order, request, donate) asks the person to sign in or sign up, then continues where they tapped.
// No prices are shown here, and no contact details.
import { get } from '../lib/api.js';
import { state } from '../lib/store.js';
import { go } from '../lib/router.js';
import { appBar, card, esc, $, $$, empty, skeleton, logo, verifiedBadge, tabs, avatar } from '../lib/ui.js';

const KINDS = [['', 'All', '🔎'], ['doctors', 'Doctors', '👨‍⚕️'], ['pharmacies', 'Pharmacies', '💊'], ['labs', 'Labs', '🔬'], ['hospitals', 'Hospitals', '🏥'], ['nurses', 'Nurses', '👩‍⚕️'], ['ambulances', 'Ambulances', '🚑']];
const TABS = [['services', '🩺 Services'], ['medicines', '💊 Medicines'], ['donations', '❤️ Donate'], ['tips', '📚 Tips']];

/** Signed in: go straight there. Otherwise: sign up first, then continue at `next`. */
export function needAccount(next) {
  if (state.user) return go(next);
  try { sessionStorage.setItem('nh_after_login', next); } catch { /* */ }
  go('/auth?mode=register');
}
const top = (title, back) => (state.user ? appBar({ title, back: back || true })
  : `<div class="pp-hero">${back ? `<button class="back" data-back="${esc(back)}" aria-label="Back" style="background:none;border:0;font-size:20px;color:var(--primary)">←</button>` : ''}${logo(32)}<b>N-Health</b><span class="grow"></span><button class="btn btn-sm pp-login" data-acct="/browse">Sign in</button></div>`);
const signUpNote = () => (state.user ? '' : `<div class="banner info"><span class="grow">👋 Browsing is free. <b>Sign in or create an account</b> to book, order, request care or donate.</span> <button class="btn btn-sm btn-primary" data-acct="/browse">Sign up</button></div>`);
const place = (x) => [x.city, x.state].filter(Boolean).join(', ');
const rating = (x) => (x.rating ? `⭐ ${Number(x.rating).toFixed(1)}${x.reviews ? ` (${x.reviews})` : ''}` : '');
const debounce = (fn, ms = 400) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

/** /browse and /browse/:tab */
export async function browseScreen(el, { tab: t } = {}, q = {}) {
  const tab = TABS.some(([k]) => k === t) ? t : 'services';
  el.innerHTML = top('🔎 Find care') + signUpNote() + tabs(TABS, tab) + '<div id="bt"></div>';
  $$('[data-tab]', el).forEach((x) => (x.onclick = () => go('/browse/' + x.dataset.tab, { replace: true })));
  el.addEventListener('click', (e) => { const a = e.target.closest('[data-acct]'); if (a) { e.preventDefault(); e.stopPropagation(); needAccount(a.dataset.acct); } });
  const box = $('#bt', el);
  if (tab === 'services') return services(box, q);
  if (tab === 'medicines') return medicines(box, q);
  if (tab === 'donations') return donations(box);
  return tips(box);
}

async function services(box, q) {
  let kind = KINDS.some(([k]) => k === q.kind) ? q.kind : '';
  box.innerHTML = card(`<input id="bq" class="input" placeholder="Search by name, specialty or test" value="${esc(q.q || '')}" style="width:100%;padding:10px;border:1px solid #DADCE0;border-radius:8px">
    <input id="bs" placeholder="State or city (optional)" value="${esc(q.state || '')}" style="width:100%;padding:10px;border:1px solid #DADCE0;border-radius:8px;margin-top:8px">
    <div class="chips mt8" style="display:flex;flex-wrap:wrap;gap:6px">${KINDS.map(([k, n, i]) => `<button class="btn btn-sm ${k === kind ? 'btn-primary' : 'btn-outline'}" data-kind="${k}">${i} ${n}</button>`).join('')}</div>`) + '<div id="bl"></div>';
  const list = $('#bl', box);
  const load = async () => {
    list.innerHTML = skeleton(3);
    const qs = new URLSearchParams({ ...(kind ? { kind } : {}), ...($('#bq', box).value.trim() ? { q: $('#bq', box).value.trim() } : {}), ...($('#bs', box).value.trim() ? { state: $('#bs', box).value.trim() } : {}) });
    try {
      const items = await get('/public/browse/providers?' + qs);
      if (!box.isConnected) return;
      list.innerHTML = items.length ? card(items.map((p) => `<div class="list-item" data-go="/browse/provider/${esc(p.id)}" tabindex="0">${avatar(p.role, p.avatarUrl)}<div class="content"><div class="title">${esc(p.name)} ${verifiedBadge(p.verified)}</div>
          <div class="subtitle">${esc(p.title)}${place(p) ? ' • 📍 ' + esc(place(p)) : ''}${(p.extras || []).length ? ' • ' + esc(p.extras.join(' • ')) : ''}</div></div><div class="trailing small">${rating(p)}</div></div>`).join(''))
        : empty('🔎', 'No verified providers found. Try another search or area.');
    } catch (e) { list.innerHTML = empty('⚠️', e.message); }
  };
  $$('[data-kind]', box).forEach((b) => (b.onclick = () => { kind = b.dataset.kind; $$('[data-kind]', box).forEach((x) => { x.classList.toggle('btn-primary', x === b); x.classList.toggle('btn-outline', x !== b); }); load(); }));
  const later = debounce(load);
  $('#bq', box).oninput = later; $('#bs', box).oninput = later;
  load();
}

async function medicines(box, q) {
  box.innerHTML = card(`<input id="mq" placeholder="Medicine name, e.g. Paracetamol" value="${esc(q.q || '')}" style="width:100%;padding:10px;border:1px solid #DADCE0;border-radius:8px">
    <input id="ms" placeholder="State or city (optional)" value="${esc(q.state || '')}" style="width:100%;padding:10px;border:1px solid #DADCE0;border-radius:8px;margin-top:8px">
    <div class="small muted mt8">Shows verified pharmacies that have it in stock. Sign in to see prices and order.</div>`) + '<div id="ml"></div>';
  const list = $('#ml', box);
  const load = async () => {
    const term = $('#mq', box).value.trim();
    if (term.length < 2) { list.innerHTML = empty('💊', 'Type a medicine name to see which pharmacies have it.'); return; }
    list.innerHTML = skeleton(3);
    try {
      const st = $('#ms', box).value.trim();
      const items = await get('/public/browse/medicines?q=' + encodeURIComponent(term) + (st ? '&state=' + encodeURIComponent(st) : ''));
      if (!box.isConnected) return;
      list.innerHTML = items.length ? items.map((m) => card(`<b>${esc(m.name)}</b>${m.brand ? ` <span class="muted">(${esc(m.brand)})</span>` : ''}
          <div class="small mt8">${m.unit ? `<span class="badge">${esc(m.unit)}</span> ` : ''}${m.requiresPrescription ? '<span class="badge badge-warning">Prescription needed</span> ' : ''}<span class="badge badge-success">In stock at ${m.pharmacies.length} ${m.pharmacies.length === 1 ? 'pharmacy' : 'pharmacies'}</span></div>
          ${m.pharmacies.slice(0, 6).map((p) => `<div class="row mt8"><div class="grow"><b class="small">${esc(p.name)}</b><div class="small muted">${esc(place(p))}${p.homeDelivery ? ' • 🛵 Delivery' : ''}</div></div><button class="btn btn-primary btn-sm" data-acct="/patient/pharmacy/${esc(p.id)}">Order</button></div>`).join('')}`)).join('')
        : empty('💊', `No verified pharmacy has "${term}" in stock right now.`);
    } catch (e) { list.innerHTML = empty('⚠️', e.message); }
  };
  const later = debounce(load, 500);
  $('#mq', box).oninput = later; $('#ms', box).oninput = later;
  load();
}

const progress = (c) => (c.progress != null ? `<div style="height:8px;background:#E5E7EB;border-radius:4px;overflow:hidden;margin-top:8px"><i style="display:block;height:100%;width:${c.progress}%;background:var(--success,#0F9D58)"></i></div><div class="small muted">${c.progress}% of goal • ${c.donors} donors</div>` : '');
async function donations(box) {
  box.innerHTML = skeleton(3);
  const list = await get('/public/browse/campaigns').catch(() => []);
  if (!box.isConnected) return;
  box.innerHTML = list.length ? list.map((c) => card(`<div data-go="/browse/campaign/${esc(c.id)}" style="cursor:pointer"><b>${esc(c.title)}</b>
      <div class="small mt8"><span class="badge">${esc(c.typeLabel)}</span> ${c.urgency !== 'NORMAL' ? `<span class="badge badge-danger">${esc(c.urgency)}</span> ` : ''}${c.bloodType ? `<span class="badge">🩸 ${esc(c.bloodType)}</span>` : ''}</div>
      <div class="small muted mt8">${esc(c.summary)}</div>${progress(c)}</div>`)).join('') : empty('❤️', 'No open campaigns right now.');
}

async function tips(box) {
  box.innerHTML = skeleton(3);
  const list = await get('/articles').catch(() => []);
  if (!box.isConnected) return;
  box.innerHTML = list.length ? card(list.map((a) => `<div class="list-item" data-go="/browse/tip/${esc(a.slug)}" tabindex="0"><div class="avatar">📖</div><div class="content"><div class="title">${esc(a.title)}</div><div class="subtitle">${esc(a.category)} • ${esc(a.summary)}</div></div></div>`).join('')) : empty('📚', 'No articles yet');
}

/** /browse/provider/:id */
export async function browseProviderScreen(el, { id }) {
  el.innerHTML = top('Provider', '/browse') + skeleton(3);
  let p;
  try { p = await get('/public/browse/providers/' + encodeURIComponent(id)); } catch (e) { el.innerHTML = top('Provider', '/browse') + card(empty('🔎', e.status === 404 ? 'This provider is not listed on N-Health.' : e.message)); return; }
  el.innerHTML = top(esc(p.name), '/browse') + `<div class="card pp-card">${avatar(p.role, p.avatarUrl)}<h2>${esc(p.name)}</h2><div class="muted">${esc(p.title)}${p.place ? ' • ' + esc(p.place) : ''}</div>
      <div class="mt8">${verifiedBadge(p.verified)} ${rating(p) ? `<span class="badge">${rating(p)}</span>` : ''}</div>
      ${place(p) ? `<div class="small muted mt8">📍 ${esc(place(p))}</div>` : ''}${p.hours ? `<div class="small muted">🕘 ${esc(p.hours)}</div>` : ''}
      ${(p.extras || []).length ? `<div class="small mt8">${p.extras.map((x) => `<span class="badge">${esc(x)}</span>`).join(' ')}</div>` : ''}
      <button class="btn btn-primary btn-block mt12" data-acct="${p.role === 'PHARMACY' && p.profileId ? '/patient/pharmacy/' + esc(p.profileId) : '/provider/' + esc(p.id)}">${esc(p.action)}</button></div>
    ${p.services?.length ? card(`<b>${p.role === 'LAB' ? 'Tests offered' : 'Departments'}</b><div class="small mt8">${p.services.map((s) => `<span class="badge" style="margin:2px">${esc(s)}</span>`).join('')}</div>`) : ''}
    ${state.user ? '' : card('<div class="small muted">Sign in to see fees, available times and to book or order.</div>')}`;
  el.onclick = (e) => { const a = e.target.closest('[data-acct]'); if (a) { e.stopPropagation(); needAccount(a.dataset.acct); } };
}

/** /browse/campaign/:id */
export async function browseCampaignScreen(el, { id }) {
  el.innerHTML = top('Donate', '/browse/donations') + skeleton(3);
  let c;
  try { c = await get('/public/browse/campaigns/' + encodeURIComponent(id)); } catch (e) { el.innerHTML = top('Donate', '/browse/donations') + card(empty('❤️', e.status === 404 ? 'This campaign is no longer open.' : e.message)); return; }
  el.innerHTML = top('❤️ ' + esc(c.typeLabel), '/browse/donations') + card(`${c.imageUrl ? `<img src="${esc(c.imageUrl)}" alt="" style="width:100%;border-radius:8px;max-height:240px;object-fit:cover">` : ''}
    <h3 style="margin:8px 0 4px">${esc(c.title)}</h3>
    <div class="small"><span class="badge">${esc(c.typeLabel)}</span> ${c.urgency !== 'NORMAL' ? `<span class="badge badge-danger">${esc(c.urgency)}</span> ` : ''}${c.bloodType ? `<span class="badge">🩸 ${esc(c.bloodType)}</span> ` : ''}${c.organizerVerified ? '<span class="badge badge-verified">✓ Verified organiser</span>' : ''}</div>
    ${c.institution ? `<div class="small muted mt8">🏥 ${esc(c.institution)}</div>` : ''}${c.location ? `<div class="small muted">📍 ${esc(c.location)}</div>` : ''}
    ${progress(c)}${c.unitsNeeded ? `<div class="small muted">${c.unitsPledged} of ${c.unitsNeeded} units pledged</div>` : ''}
    ${esc(c.description).split('\n').map((x) => `<p class="small" style="line-height:1.6;margin:8px 0">${x}</p>`).join('')}
    <button class="btn btn-primary btn-block mt12" data-acct="/donations/campaign/${esc(c.id)}">${c.type === 'BLOOD' || c.type === 'ORGAN' ? 'Pledge to donate' : 'Donate'}</button>`);
  el.onclick = (e) => { const a = e.target.closest('[data-acct]'); if (a) { e.stopPropagation(); needAccount(a.dataset.acct); } };
}

/** /browse/tip/:slug */
export async function browseTipScreen(el, { slug }) {
  el.innerHTML = top('📖 Health tip', '/browse/tips') + skeleton(3);
  let a;
  try { a = await get('/articles/' + encodeURIComponent(slug)); } catch (e) { el.innerHTML = top('📖 Health tip', '/browse/tips') + card(empty('📖', e.message)); return; }
  el.innerHTML = top('📖 ' + esc(a.category), '/browse/tips') + card(`<h3 style="font-size:16px;margin-bottom:6px">${esc(a.title)}</h3>${esc(a.body).split('\n').map((x) => `<p style="font-size:13px;line-height:1.6;margin-bottom:8px">${x}</p>`).join('')}<div class="banner info">ℹ️ General information only - not a substitute for professional medical advice.</div>
    <button class="btn btn-primary btn-block mt12" data-acct="/patient/find">Talk to a doctor</button>`);
  el.onclick = (e) => { const b = e.target.closest('[data-acct]'); if (b) { e.stopPropagation(); needAccount(b.dataset.acct); } };
}
