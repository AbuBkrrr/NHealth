// Treatment requests: verified doctors and hospitals discuss a vetted case, offer to treat (cost, success rate,
// experience, plan), then vote anonymously for the best offer. The patient who asked can follow and answer questions.
import { get, post, del } from '../lib/api.js';
import { state } from '../lib/store.js';
import { esc, $, $$, appBar, card, cardHead, item, badge, empty, skeleton, toast, toastErr, formModal, busy, ago, money, tabs, confirmBox } from '../lib/ui.js';

const PHASE = { PENDING_REVIEW: '⏳ Being checked', BIDDING: '📝 Taking offers', VOTING: '🗳️ Voting', ACTIVE: '✅ Care team chosen', COMPLETED: '✅ Funded', CLOSED: 'Closed', REJECTED: 'Not approved' };
const left = (d) => { if (!d) return ''; const h = Math.round((new Date(d) - Date.now()) / 3600_000); return h <= 0 ? 'closing now' : h < 48 ? h + 'h left' : Math.round(h / 24) + ' days left'; };

export async function casesScreen(el, _p, q) {
  let tab = q.tab || 'open';
  el.innerHTML = appBar({ title: '🩺 Treatment requests', back: true }) +
    '<div class="banner info small">Patients who can\'t afford treatment ask for help. N-Health checks each case. Review it, ask questions, and offer to treat; then colleagues vote anonymously for the best offer. Donations pay the chosen team through our partner NGO.</div>' +
    tabs([['open', 'Open cases'], ['mine', 'My offers']], tab) + '<div id="cl"></div>';
  const draw = async () => {
    const box = $('#cl', el); box.innerHTML = skeleton(3);
    const rows = await get('/cases' + (tab === 'mine' ? '?scope=mine' : '')).catch((e) => { box.innerHTML = `<div class="banner warn">${esc(e.message)}</div>`; return null; });
    if (!rows) return;
    box.innerHTML = rows.length ? rows.map((c) => item({ icon: c.urgency === 'CRITICAL' ? '🚨' : c.urgency === 'URGENT' ? '⚠️' : '🩺', title: esc(c.condition || c.title),
      sub: [esc(c.specialty || ''), esc(c.location || ''), `${c._count.bids} offer${c._count.bids === 1 ? '' : 's'} • ${c._count.caseNotes} comments`, c.status === 'BIDDING' ? left(c.biddingEndsAt) : c.status === 'VOTING' ? left(c.votingEndsAt) : ''].filter(Boolean).join(' • '),
      trailing: c.myBid ? badge(c.myBid.status === 'WON' ? 'COMPLETED' : c.myBid.status === 'LOST' ? 'CANCELLED' : 'PENDING', c.myBid.status === 'SUBMITTED' ? 'offer sent' : c.myBid.status.toLowerCase()) : `<span class="small">${PHASE[c.status] || c.status}</span>`,
      attrs: `data-go="/cases/${c.id}"` })).join('') : empty('🩺', tab === 'mine' ? 'You have not made any offers yet' : 'No cases need offers right now. We will notify you when one does.');
  };
  $$('[data-tab]', el).forEach((t) => (t.onclick = () => { tab = t.dataset.tab; $$('[data-tab]', el).forEach((x) => x.classList.toggle('active', x === t)); draw(); }));
  draw();
}

export async function caseScreen(el, { id }) {
  const c = await get('/cases/' + id);
  const best = c.offers.length ? Math.max(...c.offers.map((o) => o.score)) : 0;
  const mineOffer = c.offers.find((o) => o.mine);
  const offerHtml = (o) => `<div class="card" style="background:var(--surface);margin:8px 0;${o.status === 'WON' ? 'border:2px solid var(--success,#2e7d32)' : ''}">
    <div class="row between"><b>${esc(o.provider || o.label)}${o.mine ? ' (yours)' : ''}</b><span class="small">${o.kind}${o.specialty ? ' • ' + esc(o.specialty) : ''}</span></div>
    <div class="kv"><span class="k">Full cost</span><span class="v"><b>${money(o.amount, { naira: true })}</b></span></div>
    <div class="kv"><span class="k">Success in similar cases</span><span class="v">${o.successRate != null ? o.successRate + '%' : 'not given'}${o.casesDone != null ? ' • ' + o.casesDone + ' done' : ''}</span></div>
    <div class="kv"><span class="k">Experience</span><span class="v">${o.yearsExperience} yrs${o.rating ? ' • ⭐ ' + Number(o.rating).toFixed(1) : ''}</span></div>
    ${o.timeline ? `<div class="kv"><span class="k">When</span><span class="v">${esc(o.timeline)}</span></div>` : ''}
    <p class="small" style="white-space:pre-wrap;margin:6px 0">${esc(o.plan)}</p>
    <div class="row between small"><span>Guide score <b>${o.score}</b>/100${o.score === best && c.offers.length > 1 ? ' • highest' : ''}</span>${o.votes !== undefined ? `<span>🗳️ ${o.votes} vote${o.votes === 1 ? '' : 's'}</span>` : ''}${o.status === 'WON' ? badge('COMPLETED', 'chosen') : ''}</div>
    ${c.can.vote && !o.mine ? `<button class="btn ${c.myVote === o.id ? 'btn-success' : 'btn-outline'} btn-block btn-sm mt8" data-vote="${o.id}">${c.myVote === o.id ? '✅ Your vote (tap another to change)' : '🗳️ Vote for ' + esc(o.label)}</button>` : ''}
  </div>`;
  el.innerHTML = appBar({ title: '🩺 ' + esc(c.condition || 'Treatment request'), back: c.you.provider ? '/cases' : '/donations/campaign/' + c.id }) +
    card(`<div class="row between"><b style="font-size:15px">${esc(c.title)}</b>${c.urgency !== 'NORMAL' ? badge('FAILED', c.urgency.toLowerCase()) : ''}</div>
      <div class="small muted">${PHASE[c.status] || c.status}${c.status === 'BIDDING' ? ' • offers close in ' + left(c.biddingEndsAt) : c.status === 'VOTING' ? ' • voting closes in ' + left(c.votingEndsAt) : ''}</div>
      ${c.specialty ? `<div class="kv"><span class="k">Specialist</span><span class="v">${esc(c.specialty)}</span></div>` : ''}${c.location ? `<div class="kv"><span class="k">Location</span><span class="v">${esc(c.location)}</span></div>` : ''}
      <p style="font-size:13px;line-height:1.6;white-space:pre-wrap;margin:8px 0">${esc(c.description)}</p>
      <div class="banner info small">${c.status === 'VOTING' ? '🗳️ Votes are anonymous: nobody sees who voted for which offer, and names stay hidden until the vote closes. You cannot vote for your own offer.' : 'Offers show qualifications only (no names) so colleagues judge the care, not the brand. The guide score weighs success rate, experience, cost and ratings.'}</div>
      ${c.can.offer ? `<button class="btn btn-primary btn-block mt8" id="offer">${mineOffer ? '✏️ Change my offer' : '🩺 Offer to treat'}</button>${mineOffer ? '<button class="btn btn-outline btn-block btn-sm mt8" id="wd">Withdraw my offer</button>' : ''}` : ''}`) +
    card(cardHead(`📝 Offers (${c.offers.length})`) + (c.offers.length ? c.offers.map(offerHtml).join('') : empty('📝', 'No offers yet'))) +
    card(cardHead('💬 Discussion') + '<div id="notes">' + (c.discussion.length ? c.discussion.map((n) => `<div style="margin:8px 0;${n.mine ? 'text-align:right' : ''}"><div class="small muted">${esc(n.author)}${n.patient ? '' : ' • ' + esc(n.role)} • ${ago(n.createdAt)}</div><div style="display:inline-block;padding:8px 10px;border-radius:10px;background:${n.patient ? '#FFF3E0' : 'var(--surface)'};font-size:13px;white-space:pre-wrap;text-align:left">${esc(n.body)}</div></div>`).join('') : '<p class="muted small">No comments yet. Ask about tests, history or anything you need to decide.</p>') + '</div>' +
      (c.can.discuss ? `<div class="row mt8"><input type="text" style="flex:1;min-width:0" id="nb" maxlength="2000" placeholder="${c.you.owner ? 'Answer the specialists…' : 'Ask a question or share your view…'}"><button class="btn btn-primary btn-sm" id="ns">Send</button></div>` : ''));

  $('#ns', el)?.addEventListener('click', (e) => busy(e.target, async () => { const body = $('#nb', el).value.trim(); if (!body) return; await post(`/cases/${id}/notes`, { body }); caseScreen(el, { id }); }));
  $('#offer', el)?.addEventListener('click', () => formModal('🩺 Offer to treat', [
    { name: 'amount', label: 'Full cost of treatment (₦), all-inclusive', type: 'number', required: true, min: 1000, value: mineOffer?.amount ? Math.round(Number(mineOffer.amount)) : '' },
    { name: 'successRate', label: 'Success rate in similar cases (%)', type: 'number', min: 0, max: 100, value: mineOffer?.successRate ?? '' },
    { name: 'casesDone', label: 'How many similar cases you have treated', type: 'number', min: 0, value: mineOffer?.casesDone ?? '' },
    { name: 'yearsExperience', label: 'Years of experience', type: 'number', min: 0, value: mineOffer?.yearsExperience ?? (state.user?.doctorProfile?.yearsExperience || '') },
    { name: 'plan', label: 'Treatment plan (what is included, stay, follow-up)', type: 'textarea', rows: 4, required: true, value: mineOffer?.plan || '' },
    { name: 'timeline', label: 'When you can start', placeholder: 'e.g. within 2 weeks', value: mineOffer?.timeline || '' },
  ], { submit: 'Send offer', intro: '<p class="muted small mb8">Be honest: colleagues compare offers and the patient relies on them. Your name stays hidden until the vote closes.</p>', onSubmit: async (v) => { await post(`/cases/${id}/bids`, v); toast('✅ Offer sent'); caseScreen(el, { id }); } }));
  $('#wd', el)?.addEventListener('click', async () => { if (await confirmBox('Withdraw your offer?', { danger: true, ok: 'Withdraw' })) { await del(`/cases/${id}/bids/mine`).catch(toastErr); caseScreen(el, { id }); } });
  $$('[data-vote]', el).forEach((b) => (b.onclick = () => busy(b, async () => { await post(`/cases/${id}/vote`, { bidId: b.dataset.vote }); toast('🗳️ Vote saved'); caseScreen(el, { id }); })));
}
