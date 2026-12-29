import { get, getFresh, post, postLater, pendingWrites, patch, put, del, download, auth, API_BASE, clearReadCache } from '../lib/api.js';
import { state, setState } from '../lib/store.js';
import { esc, $, $$, appBar, card, cardHead, item, avatar, badge, empty, skeleton, toast, toastErr, formModal, modal, confirmBox, busy, dt, ago, relDay, dateOnly, timeOnly, money, coins, fileToDataUri, pickFile, takeSelfie, field, readForm, tabs, closeModal, webOrigin } from '../lib/ui.js';
import { on, emit, disconnect } from '../lib/realtime.js';
import { alertPrefs, setAlertPrefs, notifyAlert, speak } from '../lib/alert.js';
import { go, home } from '../lib/router.js';
import { enablePush } from '../lib/push.js';
import { logout, refreshMe, refreshUnread, startSession } from '../main.js';
import { LANGS } from '../lib/i18n.js';
import { COUNTRIES, BLOOD, GENOTYPES, ROLE_CLS, SPECIALTIES, NG_STATES } from './data.js';
import { legal } from './auth.js';

const roleCls = () => ROLE_CLS[state.user?.role] || '';
const isProvider = () => !['PATIENT', 'ADMIN'].includes(state.user?.role);

// ================= NOTIFICATIONS =================
const N_ICON = { appointment: '📅', payment: '💳', order: '📦', lab: '🔬', emergency: '🚨', message: '💬', system: 'ℹ️', reminder: '💊', kyc: '🪪', donation: '❤️', 'item-request': '🙋', call: '📞' };
export async function notificationsScreen(el) {
  el.innerHTML = appBar({ title: '🔔 Notifications', back: true, actions: '<button class="action" id="readall">Mark all read</button>' }) + `<div id="list">${skeleton(4)}</div>`;
  const load = async () => {
    const r = await get('/notifications?limit=100');
    const updBtn = '<button class="btn btn-sm btn-primary" style="white-space:nowrap">⬆️ Update now</button>';
    $('#list', el).innerHTML = r.items.length ? card(r.items.map((n) => item({ trailing: n.type === 'update' ? updBtn : '',
      icon: N_ICON[n.type] || '🔔', title: (n.readAt ? '' : '<b style="color:var(--primary)">● </b>') + esc(n.title), sub: esc(n.body) + ' • ' + ago(n.createdAt), attrs: `data-n="${n.id}" data-type="${n.type}" data-ref='${esc(JSON.stringify(n.data || {}))}'`,
    })).join('')) : empty('🔕', 'No notifications yet');
    setState({ unread: r.unread });
  };
  await load();
  $('#readall', el).onclick = async () => { await post('/notifications/read-all'); setState({ unread: 0 }); load(); };
  el.addEventListener('click', async (e) => {
    const n = e.target.closest('[data-n]');
    if (!n) return;
    postLater('/notifications/' + n.dataset.n + '/read').then(refreshUnread).catch(() => null);
    const d = JSON.parse(n.dataset.ref || '{}'), r = state.user.role;
    const t = n.dataset.type;
    if ((t === 'message' || t === 'call') && d.partnerId) return go('/chat/' + d.partnerId);
    if (t === 'appointment') return go(r === 'DOCTOR' ? '/doctor/requests' : r === 'NURSE' ? '/nurse/requests' : r === 'PATIENT' ? '/patient/appointments' : home());
    if (t === 'order') return go(r === 'PHARMACY' ? '/pharmacy/orders' : '/patient/orders');
    if (t === 'lab') return go(r === 'LAB' ? '/lab/tests' : r === 'DOCTOR' ? '/doctor/lab-results' : '/patient/labs?tab=results');
    if (t === 'emergency') return go(r === 'AMBULANCE' ? '/ambulance/requests' : '/patient/emergency');
    if (t === 'deposit_noshow' && r === 'PATIENT') return noShowDispute(d.payableType, d.payableId);
    if (t === 'payment' && d.deposit && d.payableType && r === 'PATIENT') { const { payModal } = await import('./common.js'); return payModal({ payableType: d.payableType, payableId: d.payableId, title: 'Home-care visit' }); }
    if (t === 'payment') return go(r === 'PATIENT' ? '/patient/wallet' : '/provider/earnings');
    if (t === 'records') return go(r === 'PATIENT' ? '/record-requests' : '/shared-records');
    if (t === 'item-request') return go('/item-requests');
    if (t === 'kyc') return go('/kyc');
    if (t === 'support' && d.ticketId) return go('/support/ticket/' + d.ticketId);
    if (t === 'update') return import('../lib/updates.js').then((m) => m.openUpdate());
    if (t === 'cash_check' && d.paymentId && r === 'PATIENT') return cashCheck(d.paymentId);
    if (t === 'case' && d.caseId) return go('/cases/' + d.caseId);
    if (t === 'donation' && d.visits) return go('/donation-visits');
    if (t === 'donation') return go(d.campaignId ? '/donations/campaign/' + d.campaignId : '/patient/donations');
    if (t === 'reminder') return go('/patient/records?tab=reminders');
    if (t === 'gig' && d.gigId) return go('/jobs/' + d.gigId); // employers see an 'Applicants' button there
  });
  return on('notification', load);
}

// ================= MESSAGES =================
export async function messagesScreen(el) {
  el.innerHTML = appBar({ title: '💬 Messages', back: true, roleCls: roleCls(), actions: '<button class="action" id="new">+ New</button>' }) + `<div id="list">${skeleton(4)}</div>`;
  const load = async () => {
    const list = await get('/messages/conversations');
    $('#list', el).innerHTML = list.length ? card(list.map((c) => item({
      avatarHtml: avatar(c.partner.role, c.partner.avatarUrl), title: esc(c.partner.name) + (c.unread ? ' <span class="badge badge-error">new</span>' : ''),
      sub: esc((c.lastMessage || '').slice(0, 60)) + ' • ' + ago(c.lastMessageAt), attrs: `data-go="/chat/${c.partnerId}"`,
    })).join('')) : empty('💬', state.user.role === 'PATIENT' ? 'No conversations yet. Message a provider from their profile.' : 'No conversations yet.');
  };
  await load();
  $('#new', el).onclick = () => go(state.user.role === 'PATIENT' ? '/patient/providers' : state.user.role === 'DOCTOR' ? '/doctor/patients' : '/patient/providers');
  return on('message:new', load);
}

export async function chatScreen(el, { id }) {
  const partner = await get('/directory/' + id).catch(() => null);
  const name = partner?.name || 'Conversation';
  el.innerHTML = appBar({ title: esc(name), back: '/messages', roleCls: roleCls(), actions: partner ? `<button class="action" data-call="${esc(id)}" data-name="${esc(name)}" data-role="${esc(partner.role || '')}" data-avatar="${esc(partner.avatarUrl || '')}" aria-label="Call">📞</button>` : null }) +
    `<div class="chat" id="chat">${skeleton(3)}</div><div class="thumbs" id="thumbs"></div>
    <form class="composer" id="composer"><button type="button" class="attach" id="attach" aria-label="Attach photo or video">📎</button><input type="text" id="msg" placeholder="Type a message…" autocomplete="off" maxlength="4000"><button type="submit" aria-label="Send">➤</button></form>`;
  const chat = $('#chat', el);
  let pending = [];
  const bubble = (m) => {
    const me = m.senderId === state.user.id;
    const atts = (m.attachments || []).map((a) => String(a.type).startsWith('video') ? `<video src="${esc(a.url)}" controls preload="metadata"></video>` : String(a.type).startsWith('image') ? `<a href="${esc(a.url)}" target="_blank" rel="noopener"><img src="${esc(a.url)}" alt="attachment" loading="lazy"></a>` : `<a href="${esc(a.url)}" target="_blank" rel="noopener">📎 ${esc(a.name || 'file')}</a>`).join('');
    return `<div class="bubble ${me ? 'me' : 'them'}">${esc(m.content)}${atts}<div class="time">${timeOnly(m.createdAt)}${me && m.isRead ? ' ✓✓' : ''}</div></div>`;
  };
  const load = async () => {
    const msgs = await get('/messages/conversations/' + id);
    const waiting = pendingWrites().filter((w) => w.path === '/messages' && w.body?.receiverId === id);
    chat.innerHTML = msgs.length || waiting.length ? msgs.map(bubble).join('') + waiting.map((w) => `<div class="bubble me">${esc(w.body.content)}<div class="time">⏳ Will send when online</div></div>`).join('') : empty('👋', 'Say hello. You can send photos and short videos (max 25MB).');
    el.scrollTop = el.scrollHeight;
  };
  await load();
  $('#attach', el).onclick = async () => {
    const f = await pickFile('image/*,video/*');
    if (!f) return;
    try { pending.push({ dataUri: await fileToDataUri(f), name: f.name }); $('#thumbs', el).innerHTML = pending.map((p) => `<span>📎 ${esc(p.name.slice(0, 18))}</span>`).join(''); } catch (e) { toastErr(e); }
  };
  let typingAt = 0;
  $('#msg', el).oninput = () => { if (Date.now() - typingAt > 2500) { typingAt = Date.now(); emit('message:typing', { to: id }); } };
  $('#composer', el).onsubmit = async (e) => {
    e.preventDefault();
    const input = $('#msg', el); const content = input.value.trim();
    if (!content && !pending.length) return;
    const btn = e.target.querySelector('[type=submit]');
    await busy(btn, async () => {
      if (pending.length) toast('Uploading…');
      // Text messages are kept and sent later when offline; photos and videos need a connection.
      const r = pending.length ? await post('/messages', { receiverId: id, content, attachments: pending }) : await postLater('/messages', { receiverId: id, content });
      if (r?.queued) toast('📤 Saved - it will send when you are back online');
      input.value = ''; pending = []; $('#thumbs', el).innerHTML = '';
      await load();
    });
  };
  const offs = [
    on('message:new', (m) => { if (m.senderId === id) { load(); post('/notifications/read-all').catch(() => null); } }),
    on('message:read', (d) => { if (d.by === id) load(); }),
    on('message:typing', (d) => { if (d.from === id) { const t = el.querySelector('.app-bar .title'); t.textContent = 'typing…'; setTimeout(() => (t.textContent = name), 2500); } }),
  ];
  return () => offs.forEach((f) => f());
}

// ================= PROFILE =================
export async function profileScreen(el) {
  const me = await refreshMe().catch(() => state.user);
  const p = me.patientProfile || {};
  const role = state.user.role;
  const kyc = me.kycStatus || 'NOT_STARTED';
  const ver = me.verificationStatus;
  el.innerHTML = appBar({ title: '👤 Profile', back: true, roleCls: roleCls(), actions: '<button class="action" data-go="/settings">⚙️</button>' }) + `
    <div class="card center">
      <div id="av" style="width:84px;height:84px;border-radius:50%;margin:0 auto 8px;background:var(--primary-light);display:flex;align-items:center;justify-content:center;font-size:36px;overflow:hidden;cursor:pointer" title="Change photo">${me.avatarUrl ? `<img src="${esc(me.avatarUrl)}" style="width:100%;height:100%;object-fit:cover" alt="">` : '👤'}</div>
      <button class="link" id="chg">📷 Change Photo</button>
      <div style="font-weight:700;font-size:16px;margin-top:6px">${esc(me.name)}</div>
      <div class="muted">${esc(me.email)}${me.emailVerified ? ' ✅' : ''}</div>
      <div class="row wrap mt8" style="justify-content:center">${badge(role)} ${kyc === 'APPROVED' ? '<span class="badge badge-verified">🪪 ID verified</span>' : badge(kyc === 'NOT_STARTED' ? 'PENDING' : kyc, 'KYC: ' + kyc.replace('_', ' ').toLowerCase())} ${isProvider() ? badge(ver, ver === 'VERIFIED' ? '✓ Verified provider' : 'Provider: ' + String(ver).toLowerCase()) : ''}</div>
    </div>
    ${!me.emailVerified ? `<div class="banner warn">📧 Verify your email to secure your account.<button class="btn btn-sm btn-primary" id="ve">Verify</button></div>` : ''}
    ${kyc !== 'APPROVED' ? `<div class="banner info">🪪 Verify your identity with a government-issued ID (NIN, passport, driver's licence, voter's card).<button class="btn btn-sm btn-primary" data-go="/kyc">Start</button></div>` : ''}
    ${isProvider() && ver !== 'VERIFIED' ? `<div class="banner warn">⚕️ Upload your licence documents so patients can book you.<button class="btn btn-sm btn-primary" data-go="/kyc">Upload</button></div>` : ''}
    ${(me.roles || []).length > 1 ? card(cardHead('🔁 Switch account') + `<div class="row wrap">${me.roles.filter((r) => r !== 'ADMIN' || me.isSuperAdmin || r === role).map((r) => `<span class="chip ${r === role ? 'active' : ''}" data-switch="${r}">${r.toLowerCase()}</span>`).join('')}</div>`) : ''}
    ${card(cardHead('📝 Personal information', '<button class="link" id="editp">Edit</button>') + `
      <div class="kv"><span class="k">Phone</span><span class="v">${esc(me.phone || '—')}${me.phone && me.phoneVerified ? ' ✅' : ` <button class="link" id="vp">${me.phone ? 'verify' : 'add & verify'}</button>`}</span></div>
      <div class="kv"><span class="k">Country</span><span class="v">${esc((COUNTRIES.find((c) => c[0] === me.country) || [])[1] || me.country)}</span></div>
      ${role === 'PATIENT' ? `
      <div class="kv"><span class="k">Date of birth</span><span class="v">${p.dateOfBirth ? dateOnly(p.dateOfBirth) : '—'}</span></div>
      <div class="kv"><span class="k">Gender</span><span class="v">${esc(p.gender || '—')}</span></div>
      <div class="kv"><span class="k">Location</span><span class="v">${esc([p.address, p.city, p.state].filter(Boolean).join(', ') || '—')}</span></div>
      <div class="kv"><span class="k">Occupation</span><span class="v">${esc(p.occupation || '—')}</span></div>
      <div class="kv"><span class="k">National ID</span><span class="v">${p.nationalIdLast4 ? esc((p.nationalIdType || 'ID') + ' •••• ' + p.nationalIdLast4) : '—'}</span></div>` : ''}
    `)}
    ${role === 'PATIENT' ? card(cardHead('🩺 Health information', '<button class="link" id="edith">Edit</button>') + `
      <div class="kv"><span class="k">Blood Group</span><span class="v">${esc(p.bloodType || '—')}</span></div>
      <div class="kv"><span class="k">Genotype</span><span class="v">${esc(p.genotype || '—')}</span></div>
      <div class="kv"><span class="k">Height / Weight</span><span class="v">${p.height ? p.height + ' cm' : '—'} / ${p.weight ? p.weight + ' kg' : '—'}</span></div>
      <div class="kv"><span class="k">Allergies</span><span class="v">${esc(p.allergies || 'None recorded')}</span></div>
      <div class="kv"><span class="k">Chronic conditions</span><span class="v">${esc(p.chronicConditions || '—')}</span></div>
      <div class="kv"><span class="k">Current medications</span><span class="v">${esc(p.currentMedications || '—')}</span></div>
      <div class="kv"><span class="k">NHIS / NHIA no.</span><span class="v">${esc(p.nhisNumber || '—')}</span></div>
      <div class="kv"><span class="k">Emergency contact</span><span class="v">${esc([p.emergencyContact, p.emergencyPhone].filter(Boolean).join(' • ') || '—')}</span></div>
      <label class="check"><input type="checkbox" id="share" ${p.insuranceShareConsent ? 'checked' : ''}> <span>Share my health profile with my insurer and the providers I book</span></label>
      <div class="row mt8"><button class="btn btn-outline btn-sm grow" data-go="/patient/records">📁 Health records</button><button class="btn btn-outline btn-sm grow" data-go="/patient/records?tab=card">🆘 Emergency ID</button></div>
    `) : ''}
    ${isProvider() ? `<div id="provcard">${skeleton(1)}</div>` : ''}
    ${card(`
      ${item({ icon: '🔔', title: 'Notifications', attrs: 'data-go="/notifications"' })}
      ${item({ icon: '💬', title: 'Messages', attrs: 'data-go="/messages"' })}
      ${role === 'PATIENT' ? item({ icon: '💰', title: 'My reward coins', attrs: 'data-go="/patient/wallet"' }) : item({ icon: '💰', title: 'Earnings & payouts', attrs: 'data-go="/provider/earnings"' })}
      ${['PATIENT', 'PHARMACY', 'LAB'].includes(role) ? item({ icon: '🙋', title: role === 'PATIENT' ? 'My medicine & test requests' : 'Customer requests', sub: role === 'PATIENT' ? 'Things you asked a pharmacy or lab for' : 'Items patients asked for that you have not listed', attrs: 'data-go="/item-requests"' }) : ''}
      ${item({ icon: '🏥', title: 'Affiliations & invitations', attrs: 'data-go="/affiliations"' })}
      ${item({ icon: '🎁', title: 'Invite friends', sub: me.referralCode ? 'Your code: ' + esc(me.referralCode) : '', attrs: 'id="ref"' })}
      ${item({ icon: '📚', title: 'Health tips', attrs: 'data-go="/articles"' })}
      ${item({ icon: '🆘', title: 'Help & support', attrs: 'data-go="/support"' })}
      ${item({ icon: '🔐', title: 'Phone permissions', sub: 'Location, microphone, camera, notifications', attrs: 'data-go="/permissions"' })}
      ${item({ icon: '⚙️', title: 'Settings & privacy', attrs: 'data-go="/settings"' })}
    `)}
    <button class="btn btn-danger btn-block mt8" id="logout">🚪 Logout</button>
    <p class="muted center small mt12">N-Health v2.0 • <a href="#" id="tos">Terms</a> • <a href="#" id="pp">Privacy</a></p>`;

  const changePhoto = async () => {
    const f = await pickFile('image/*'); if (!f) return;
    try { toast('Uploading…'); const dataUri = await fileToDataUri(f, { maxDim: 400 }); const up = await post('/uploads', { dataUri, folder: 'avatars' }); await post('/account/avatar-url', { url: up.url }); toast('✅ Photo updated'); profileScreen(el); } catch (e) { toastErr(e); }
  };
  $('#av', el).onclick = changePhoto; $('#chg', el).onclick = changePhoto;
  $('#logout', el).onclick = async () => { if (await confirmBox('Log out of N-Health?', { ok: 'Logout', danger: true })) logout('👋 Logged out'); };
  $('#tos', el).onclick = (e) => { e.preventDefault(); legal('terms'); };
  $('#pp', el).onclick = (e) => { e.preventDefault(); legal('privacy'); };
  $('#ref', el).onclick = async () => {
    const text = `Join me on N-Health - doctors, pharmacies, labs and emergency help in one app. Use my code ${me.referralCode}: ${webOrigin()}`;
    if (navigator.share) navigator.share({ title: 'N-Health', text }).catch(() => null); else { await navigator.clipboard?.writeText(text); toast('📋 Invite copied'); }
  };
  $('#ve', el)?.addEventListener('click', () => verifyEmail());
  $('#vp', el)?.addEventListener('click', verifyPhone);
  $$('[data-switch]', el).forEach((c) => (c.onclick = async () => {
    if (c.dataset.switch === role) return;
    // Switch in place (no page reload): new token, fresh reads for the new role, reconnect, open its home.
    $$('[data-switch]', el).forEach((x) => x.classList.toggle('active', x === c));
    c.textContent = '⏳ ' + c.dataset.switch.toLowerCase();
    try {
      const r = await post('/auth/switch-role', { role: c.dataset.switch });
      clearReadCache();
      try { localStorage.removeItem('nh_cache:/auth/me'); } catch { /* private mode */ }
      disconnect();
      await startSession(r.token, r.user);
      toast('🔁 Switched to your ' + r.user.role.toLowerCase() + ' account');
    } catch (e) { toastErr(e); $$('[data-switch]', el).forEach((x) => { x.classList.toggle('active', x.dataset.switch === role); x.textContent = x.dataset.switch.toLowerCase(); }); }
  }));
  $('#editp', el).onclick = () => formModal('Edit personal information', [
    { name: 'name', label: 'Full name', value: me.name, required: true },
    { name: 'phone', label: 'Phone', type: 'tel', value: me.phone || '' },
    ...(role === 'PATIENT' ? [
      { name: 'dateOfBirth', label: 'Date of birth', type: 'date', value: p.dateOfBirth ? p.dateOfBirth.slice(0, 10) : '' },
      { name: 'gender', label: 'Gender', type: 'select', options: [['', '—'], 'Female', 'Male', 'Other', 'Prefer not to say'], value: p.gender || '' },
      { name: 'maritalStatus', label: 'Marital status', type: 'select', options: [['', '—'], 'Single', 'Married', 'Divorced', 'Widowed'], value: p.maritalStatus || '' },
      { name: 'occupation', label: 'Occupation', value: p.occupation || '' },
      { name: 'address', label: 'Address', value: p.address || '' },
      { name: 'city', label: 'City', value: p.city || '' },
      { name: 'state', label: 'State / Region', value: p.state || '' },
      { name: 'nationalIdType', label: 'ID type', type: 'select', options: [['', '—'], 'NIN', 'Passport', "Driver's licence", "Voter's card", 'Other'], value: p.nationalIdType || '' },
      { name: 'nationalIdNumber', label: 'ID number (only last 4 digits stored)', placeholder: p.nationalIdLast4 ? '•••• ' + p.nationalIdLast4 : '' },
    ] : []),
  ], { onSubmit: async (v) => { await patch('/auth/profile', v); toast('✅ Saved'); profileScreen(el); } });
  $('#edith', el)?.addEventListener('click', () => formModal('Edit health information', [
    { name: 'bloodType', label: `Blood group (changes left: ${2 - (p.bloodTypeChanges || 0)})`, type: 'select', options: [['', '—'], ...BLOOD], value: p.bloodType || '' },
    { name: 'genotype', label: `Genotype (changes left: ${2 - (p.genotypeChanges || 0)})`, type: 'select', options: [['', '—'], ...GENOTYPES], value: p.genotype || '' },
    { name: 'height', label: 'Height (cm)', type: 'number', value: p.height || '' },
    { name: 'weight', label: 'Weight (kg)', type: 'number', value: p.weight || '' },
    { name: 'allergies', label: 'Allergies', type: 'textarea', value: p.allergies || '' },
    { name: 'chronicConditions', label: 'Chronic conditions', type: 'textarea', value: p.chronicConditions || '', placeholder: 'e.g. Hypertension, Asthma' },
    { name: 'currentMedications', label: 'Current medications', type: 'textarea', value: p.currentMedications || '' },
    { name: 'surgeries', label: 'Past surgeries', type: 'textarea', value: p.surgeries || '' },
    { name: 'familyHistory', label: 'Family medical history', type: 'textarea', value: p.familyHistory || '' },
    { name: 'disabilities', label: 'Disabilities / accessibility needs', value: p.disabilities || '' },
    { name: 'nhisNumber', label: 'NHIS / NHIA number', value: p.nhisNumber || '' },
    { name: 'emergencyContact', label: 'Emergency contact name', value: p.emergencyContact || '' },
    { name: 'emergencyPhone', label: 'Emergency contact phone', type: 'tel', value: p.emergencyPhone || '' },
  ], { onSubmit: async (v) => { const b = { ...v }; ['height', 'weight'].forEach((k) => { b[k] = b[k] === '' ? undefined : Number(b[k]); }); if (!b.bloodType) delete b.bloodType; if (!b.genotype) delete b.genotype; await patch('/auth/profile', b); toast('✅ Health profile saved'); profileScreen(el); } }));
  $('#share', el)?.addEventListener('change', (e) => patch('/auth/profile', { insuranceShareConsent: e.target.checked }).then(() => toast('Saved')).catch(toastErr));
  if (isProvider()) providerCard($('#provcard', el), role).catch(() => null);
}

const PROV_FIELDS = {
  DOCTOR: [['specialty', 'Specialty', 'select'], ['hospital', 'Hospital / clinic'], ['consultationFee', 'Consultation fee (₦)', 'number'], ['yearsExperience', 'Years of experience', 'number'], ['qualifications', 'Qualifications', 'text', 'e.g. MBBS, FWACS'], ['languages', 'Languages', 'text', 'English, Yoruba'], ['city', 'City'], ['state', 'State'], ['bio', 'About you', 'textarea'], ['homeVisit', 'I offer home visits', 'checkbox'], ['licenseNumber', 'Licence number (MDCN)']],
  NURSE: [['specialty', 'Specialty', 'select'], ['hourlyRate', 'Hourly rate (₦)', 'number'], ['yearsExperience', 'Years of experience', 'number'], ['city', 'City'], ['state', 'State'], ['bio', 'About you', 'textarea'], ['licenseNumber', 'Licence number (NMCN)']],
  PHARMACY: [['pharmacyName', 'Pharmacy name'], ['address', 'Address'], ['city', 'City'], ['state', 'State'], ['phone', 'Phone', 'tel'], ['operatingHours', 'Opening hours', 'text', 'Mon-Sat 8am-9pm'], ['homeDelivery', 'We deliver', 'checkbox'], ['deliveryFee', 'Delivery fee (₦) - patients can pay it with coins', 'number', '1000'], ['licenseNumber', 'PCN licence number']],
  LAB: [['labName', 'Diagnostic center name'], ['address', 'Address'], ['city', 'City'], ['state', 'State'], ['phone', 'Phone', 'tel'], ['operatingHours', 'Opening hours'], ['homeCollection', 'We do home sample collection', 'checkbox'], ['licenseNumber', 'MLSCN licence number']],
  AMBULANCE: [['operatorName', 'Operator / company'], ['vehicleNumber', 'Vehicle plate'], ['vehicleType', 'Service level', 'select'], ['phone', 'Dispatch phone', 'tel'], ['baseFee', 'Base fee (₦)', 'number'], ['state', 'Base: state'], ['lga', 'Base: local government area (LGA)'], ['ward', 'Base: ward'], ['licenseNumber', 'Operating licence']],
};
async function providerCard(host, role) {
  if (role === 'INSTITUTION') { host.innerHTML = card(item({ icon: '🏥', title: 'Institution details', sub: 'Name, beds, address, emergency care', attrs: 'data-go="/institution/profile"' })); return; }
  const prof = await get('/provider-profile');
  const fields = PROV_FIELDS[role] || [];
  host.innerHTML = card(cardHead('⚕️ Practice details', '<button class="link" id="editprov">Edit</button>') + fields.map(([k, l, t]) => `<div class="kv"><span class="k">${l}</span><span class="v">${t === 'checkbox' ? (prof?.[k] ? 'Yes' : 'No') : t === 'number' && /fee|rate/i.test(k) ? money(prof?.[k] || 0) : esc(prof?.[k] ?? '—')}</span></div>`).join('') +
    `<div class="row mt8"><button class="btn btn-outline btn-sm grow" data-go="/kyc">📄 Verification</button>${['DOCTOR', 'NURSE', 'LAB'].includes(role) ? '<button class="btn btn-outline btn-sm grow" data-go="/provider/schedule">🗓️ Availability</button>' : ''}</div>`);
  $('#editprov', host).onclick = () => formModal('Practice details', fields.map(([k, l, t, ph]) => ({ name: k, label: l, type: t || 'text', placeholder: ph, value: prof?.[k] ?? '', options: t === 'select' ? SPECIALTIES[role] : undefined })),
    { onSubmit: async (v) => { await patch('/provider-profile', v); toast('✅ Saved'); providerCard(host, role); } });
}

export async function verifyEmail(after) {
  try { await post('/auth/verify-email/send'); } catch (e) { return toastErr(e); }
  formModal('📧 Verify email', [{ name: 'code', label: `Enter the 6-digit code we emailed to ${esc(state.user?.email || 'you')}`, inputmode: 'numeric', autocomplete: 'one-time-code', placeholder: '123456', required: true }], { intro: '<p class="small muted">Check your inbox and spam folder. The code expires in 10 minutes.</p>', submit: 'Verify', onSubmit: async (v) => { v.code = String(v.code || '').replace(/\s/g, ''); if (!/^\d{6}$/.test(v.code)) throw new Error('Enter the 6-digit code from the email, not your email address'); await post('/auth/verify-email/confirm', v); toast('✅ Email verified'); if (after) { await refreshMe().catch(() => null); return after(); } go('/profile', { replace: true }); } });
}
/** Phone verification: the person enters their number, we send a 6-digit code by SMS, they type it back. */
async function verifyPhone() {
  const me = state.user || {};
  formModal('📱 Verify your phone', [{ name: 'phone', label: 'Your phone number', type: 'tel', inputmode: 'tel', autocomplete: 'tel', value: me.phone || '', placeholder: '0803 123 4567', required: true },
    { name: 'channel', label: 'Send the code by', type: 'select', value: 'whatsapp', options: [['whatsapp', '💬 WhatsApp'], ['sms', '✉️ SMS']] }], {
    intro: '<p class="small muted">We will send a 6-digit code to this number.</p>', submit: 'Send code',
    onSubmit: async (v) => {
      const r = await post('/auth/verify-phone/send', { phone: v.phone, channel: v.channel });
      setTimeout(() => enterPhoneCode(r.phone || v.phone, r.channel), 50);
    },
  });
}
function enterPhoneCode(phone, channel) {
  formModal('📱 Enter the code', [{ name: 'code', label: `Code sent ${channel === 'whatsapp' ? 'on WhatsApp' : 'by SMS'} to ${esc(phone)}`, inputmode: 'numeric', autocomplete: 'one-time-code', placeholder: '123456', required: true }], {
    intro: `<p class="small muted">The code expires in 10 minutes. <button class="link" type="button" id="resend">Send again</button> · <button class="link" type="button" id="other">${channel === 'whatsapp' ? 'Send by SMS' : 'Send on WhatsApp'}</button> · <button class="link" type="button" id="chg">Change number</button></p>`,
    submit: 'Verify',
    onMount: (box, close) => {
      box.querySelector('#resend').onclick = async () => { try { await post('/auth/verify-phone/send', { phone, channel }); toast('Code sent again'); } catch (e) { toastErr(e); } };
      box.querySelector('#other').onclick = async () => { try { const r = await post('/auth/verify-phone/send', { phone, channel: channel === 'whatsapp' ? 'sms' : 'whatsapp' }); close?.(); setTimeout(() => enterPhoneCode(r.phone || phone, r.channel), 50); } catch (e) { toastErr(e); } };
      box.querySelector('#chg').onclick = () => { close?.(); setTimeout(verifyPhone, 50); };
    },
    onSubmit: async (v) => {
      v.code = String(v.code || '').replace(/\s/g, '');
      if (!/^\d{6}$/.test(v.code)) throw new Error('Enter the 6-digit code from the message');
      await post('/auth/verify-phone/confirm', v); await refreshMe().catch(() => null); toast('✅ Phone verified'); go('/profile', { replace: true });
    },
  });
}

// ================= KYC (Didit) & provider documents =================
// Every provider must upload these three before an admin can approve them (enforced by the API too).
const REQUIRED_DOCS = [
  ['IDENTITY', 'Government-issued ID', 'NIN slip, international passport, driver\'s licence, voter\'s card or national ID'],
  ['PROOF_OF_ADDRESS', 'Proof of address', 'Utility bill, bank statement or tenancy agreement from the last 3 months'],
  ['LICENSE', 'Health / practising licence', 'Your current licence from MDCN, PCN, MLSCN, NMCN or the State Ministry of Health'],
];
const GRADUATE_DOCS = [REQUIRED_DOCS[0], REQUIRED_DOCS[1],
  ['CV', 'CV', 'Your current CV with education, internships and clinical placements'],
  ['CERTIFICATE', 'Nursing certificate / statement of result', 'From your school of nursing or university (or the NMCN exam result)']];
const DOC_LABEL = { IDENTITY: 'Government-issued ID', PROOF_OF_ADDRESS: 'Proof of address', LICENSE: 'Health / practising licence', CV: 'CV', CERTIFICATE: 'Certificate / degree', CAC: 'CAC / business registration', PRACTICE_PERMIT: 'Premises / practice permit', VEHICLE: 'Vehicle documents', INSURANCE: 'Indemnity insurance', OTHER: 'Other' };
const docOk = (docs, type) => docs.find((d) => d.type === type && d.status !== 'REJECTED' && (!d.expiresAt || new Date(d.expiresAt) > new Date()));
const reqDocs = () => (state.user?.nurseProfile?.tier === 'GRADUATE' ? GRADUATE_DOCS : REQUIRED_DOCS);
const missingCount = (docs) => reqDocs().filter(([t]) => !docOk(docs, t)).length;
export async function kycScreen(el) {
  const s = await getFresh('/kyc/status'); // always the latest decision, never a saved copy
  const me = await refreshMe().catch(() => state.user);
  const pp = me?.patientProfile || {}; // details already in the profile are filled in for the person
  const ID_FROM_PROFILE = { NIN: 'NIN', Passport: 'PASSPORT', "Driver's licence": 'DRIVERS_LICENCE', "Voter's card": 'VOTERS_CARD' };
  const docs = isProvider() ? await get('/verification/documents') : [];
  const st = s.kycStatus;
  const box = {
    APPROVED: '<div class="eligibility-result success"><div class="icon">✅</div><div class="title">Identity verified</div><div class="details">Your government ID and selfie were verified.</div></div>',
    PENDING: '<div class="banner info">⏳ Verification started. Finish it in the Didit window, then tap "Check status".</div>',
    IN_REVIEW: '<div class="banner warn">🔎 Your documents are being reviewed - usually within a few hours.</div>',
    DECLINED: '<div class="banner err">❌ Verification was declined. Retry with a valid, unexpired ID in good lighting.</div>',
    EXPIRED: '<div class="banner warn">⌛ Your session expired. Start again.</div>',
  };
  const last = s.sessions?.[0];
  const formOpen = !['APPROVED', 'IN_REVIEW'].includes(st);
  el.innerHTML = appBar({ title: '🪪 Verification', back: true, roleCls: roleCls() }) +
    card(cardHead('Identity (KYC)') + `
      ${box[st] && st !== 'PENDING' ? box[st] : ''}
      ${st === 'IN_REVIEW' ? `<p class="small muted">Submitted ${last ? dateOnly(last.createdAt) : ''}${last?.documentType ? ' • ' + esc(last.documentType) + (last.documentLast4 ? ' •••• ' + esc(last.documentLast4) : '') : ''}. You will get a notification when it is done.</p>` : ''}
      ${st === 'DECLINED' && s.reviewNote ? `<div class="banner warn">Reason: ${esc(s.reviewNote)}</div>` : ''}
      ${formOpen ? `<p class="muted mb8">Verify your identity once to unlock emergency dispatch, insurance and donations. Fill in your details as they appear on your ID and add clear photos. Your documents are stored privately and seen only by N-Health's verification team.</p>
      <form id="kycf" novalidate>
        ${field({ name: 'fullName', label: 'Full name (as on your ID)', required: true, value: me.name || '' })}
        <div class="form-row">${field({ name: 'dateOfBirth', label: 'Date of birth', type: 'date', required: true, value: pp.dateOfBirth ? String(pp.dateOfBirth).slice(0, 10) : '', max: new Date().toISOString().slice(0, 10), hint: 'Day, month and year you were born' })}${field({ name: 'gender', label: 'Sex', type: 'select', value: pp.gender || '', options: [['', '—'], 'Female', 'Male'] })}</div>
        ${field({ name: 'phone', label: 'Phone number', type: 'tel', value: me.phone || '' })}
        ${field({ name: 'address', label: 'Home address', required: true, value: pp.address || '' })}
        <div class="form-row">${field({ name: 'city', label: 'City / town', value: pp.city || '' })}${field({ name: 'state', label: 'State', type: 'select', required: true, value: pp.state || '', options: [['', 'Choose…'], ...NG_STATES] })}</div>
        ${field({ name: 'lga', label: 'LGA' })}
        ${field({ name: 'idType', label: 'ID type', type: 'select', required: true, value: ID_FROM_PROFILE[pp.nationalIdType] || 'NIN', options: [['NIN', 'National ID (NIN slip or card)'], ['PASSPORT', 'International passport'], ['DRIVERS_LICENCE', "Driver's licence"], ['VOTERS_CARD', "Voter's card"]] })}
        <div class="form-row">${field({ name: 'idNumber', label: 'ID number', required: true, inputmode: 'numeric', placeholder: '11-digit NIN' })}<span id="kexp">${field({ name: 'idExpiry', label: 'Expiry date', type: 'date' })}</span></div>
        <div class="kyc-uploads">
          ${[['idFront', '🪪 Front of your ID', 'image/*,application/pdf', ''], ['idBack', '🪪 Back of your ID (if it has one)', 'image/*,application/pdf', ''], ['selfie', '🤳 Selfie holding your ID close to your face', 'image/*', 'user'], ['proofOfAddress', '🏠 Proof of address (utility bill or bank statement, last 3 months)', 'image/*,application/pdf', '']].map(([k, l, acc, cap]) => `<button type="button" class="kyc-up" data-kup="${k}" data-acc="${acc}" data-cap="${cap}"><span class="ic">⬜</span><span class="grow">${l}${k === 'idBack' ? '' : ' <span style="color:var(--error)">*</span>'}</span><span class="small muted" id="kn_${k}">Add</span></button>`).join('')}
        </div>
        <label class="check"><input type="checkbox" name="consent"> <span>I confirm these details are true and agree that N-Health may check them to verify my identity.</span></label>
        <button class="btn btn-primary btn-block mt8" type="submit">Submit for verification</button>
      </form>
      ${s.configured ? `<div class="divider">or</div><button class="btn btn-outline btn-block" id="start">⚡ Instant check with Didit (ID scan + face match)</button>` : ''}` : ''}
      ${st === 'PENDING' || (st === 'IN_REVIEW' && last?.provider !== 'manual') ? '<button class="btn btn-outline btn-block mt8" id="refresh">Check status</button>' : ''}`) +
    (isProvider() ? card(cardHead('⚕️ Verification documents', badge(s.verificationStatus)) + `
      ${s.verificationNote ? `<div class="banner warn">${esc(s.verificationNote)}</div>` : ''}
      <p class="muted mb8">Before your profile goes live, upload these three documents (PDF or photo). An N-Health compliance officer checks them, and your licence with the issuing council (MDCN, PCN, MLSCN, NMCN…).</p>
      ${reqDocs().map(([type, label, hint]) => { const d = docOk(docs, type); return item({ icon: !d ? '⬜' : d.status === 'APPROVED' || d.status === 'VERIFIED' ? '✅' : d.status === 'REJECTED' ? '❌' : '📎', title: esc(label), sub: d ? esc(d.title) + ' • ' + dateOnly(d.createdAt) : esc(hint), trailing: d ? badge(d.status) : `<button class="btn btn-primary btn-sm" data-up="${type}">Upload</button>` }); }).join('')}
      ${missingCount(docs) ? `<div class="banner info mt8">📋 ${missingCount(docs)} of 3 required documents still to upload.</div>` : '<div class="banner info mt8">📎 All required documents uploaded. An N-Health officer will check them; your profile goes live only after approval.</div>'}
      ${docs.filter((d) => !reqDocs().some(([t]) => t === d.type) || d.status === 'REJECTED').map((d) => item({ icon: '📄', title: esc(d.title), sub: esc(DOC_LABEL[d.type] || d.type) + ' • ' + dateOnly(d.createdAt) + (d.reviewNote ? ' • ' + esc(d.reviewNote) : ''), trailing: badge(d.status) })).join('')}
      <button class="btn btn-outline btn-block mt8" data-up="">⬆️ Upload another document</button>`) : '');
  $('#start', el)?.addEventListener('click', (e) => busy(e.target, async () => {
    const r = await post('/kyc/session', { returnUrl: webOrigin() + '/?kyc=done' });
    if (r.url) location.href = r.url; else { toast('✅ Already verified'); kycScreen(el); }
  }));
  $('#refresh', el)?.addEventListener('click', (e) => busy(e.target, async () => { await post('/kyc/refresh'); await refreshMe(); kycScreen(el); }));
  const files = {};
  el.querySelectorAll('[data-kup]').forEach((b) => b.addEventListener('click', async () => {
    const f = b.dataset.kup === 'selfie' ? await takeSelfie() : await pickFile(b.dataset.acc); if (!f) return;
    const k = b.dataset.kup;
    $('#kn_' + k, el).textContent = 'Uploading…';
    try {
      const up = await post('/uploads', { dataUri: await fileToDataUri(f, { maxDim: 1600 }), folder: 'kyc', private: true });
      files[k] = up.ref; b.querySelector('.ic').textContent = '✅'; $('#kn_' + k, el).textContent = 'Added';
    } catch (err) { $('#kn_' + k, el).textContent = 'Try again'; toastErr(err); }
  }));
  // NIN and voter's cards have no expiry date: hide that field for them.
  const NO_EXPIRY = ['NIN', 'VOTERS_CARD'];
  const ID_HINT = { NIN: ['11-digit NIN', 'numeric'], PASSPORT: ['e.g. A12345678', 'text'], DRIVERS_LICENCE: ['Licence number', 'text'], VOTERS_CARD: ['VIN on your card', 'text'] };
  const syncId = () => {
    const t = $('#f_idType', el)?.value; if (!t) return;
    const none = NO_EXPIRY.includes(t);
    $('#kexp', el).style.display = none ? 'none' : '';
    $('#kexp', el).parentElement.style.gridTemplateColumns = none ? '1fr' : '';
    if (none) $('#f_idExpiry', el).value = '';
    const n = $('#f_idNumber', el), [ph, im] = ID_HINT[t] || ['', 'text'];
    n.placeholder = ph; n.setAttribute('inputmode', im);
  };
  $('#f_idType', el)?.addEventListener('change', syncId);
  syncId();
  $('#kycf', el)?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const v = readForm(e.target);
    if (NO_EXPIRY.includes(v.idType)) v.idExpiry = '';
    const need = [['fullName', 'your full name'], ['dateOfBirth', 'your date of birth'], ['address', 'your address'], ['state', 'your state'], ['idNumber', 'your ID number']].find(([k]) => !v[k]);
    if (need) return toast('⚠️ Please add ' + need[1]);
    const dob = new Date(v.dateOfBirth), today = new Date();
    if (isNaN(dob) || dob > today) return toast('⚠️ Your date of birth is in the future (' + v.dateOfBirth + '). Check the year.');
    if (today.getFullYear() - dob.getFullYear() > 120) return toast('⚠️ Check the year of your date of birth');
    if (v.idExpiry && new Date(v.idExpiry) < new Date(today.toISOString().slice(0, 10))) return toast('⚠️ This ID expired on ' + v.idExpiry + '. Use an ID that is still valid.');
    for (const [k, l] of [['idFront', 'a photo of the front of your ID'], ['selfie', 'a selfie holding your ID close to your face'], ['proofOfAddress', 'your proof of address']]) if (!files[k]) return toast('⚠️ Please add ' + l);
    if (!v.consent) return toast('⚠️ Please confirm your details are true');
    await busy(e.target.querySelector('[type=submit]'), async () => {
      await post('/kyc/manual', { ...v, ...files, idExpiry: v.idExpiry || undefined });
      await refreshMe().catch(() => null);
      toast('✅ Submitted - we will verify it shortly');
      kycScreen(el);
    });
  });
  el.querySelectorAll('[data-up]').forEach((btn) => btn.addEventListener('click', async () => {
    const f = await pickFile('image/*,application/pdf'); if (!f) return;
    let dataUri; try { dataUri = await fileToDataUri(f, { maxDim: 1600 }); } catch (e) { return toastErr(e); }
    formModal('Document details', [
      { name: 'type', label: 'Type', type: 'select', options: Object.entries(DOC_LABEL), value: btn.dataset.up || 'CERTIFICATE' },
      { name: 'title', label: 'Title', value: f.name.replace(/\.[^.]+$/, '') },
      { name: 'expiresAt', label: 'Expiry date (if any)', type: 'date' },
    ], { submit: 'Upload', onSubmit: async (v) => { await post('/verification/documents', { ...v, dataUri, expiresAt: v.expiresAt || undefined }); toast('✅ Uploaded - we will review it shortly'); kycScreen(el); } });
  }));
}

// ================= SETTINGS & PRIVACY =================
export async function settingsScreen(el) {
  const me = state.user;
  const prefs = me.notificationPrefs || {};
  el.innerHTML = appBar({ title: '⚙️ Settings', back: true, roleCls: roleCls() }) +
    card(cardHead('🌍 Region & language') + `<form id="region">
      ${field({ name: 'country', label: 'Country', type: 'select', options: COUNTRIES.map((c) => [c[0], c[1]]), value: me.country })}
      ${field({ name: 'currency', label: 'Display currency', type: 'select', options: (state.config?.currencies || ['NGN']), value: me.currency })}
      ${field({ name: 'locale', label: 'Language', type: 'select', options: LANGS, value: me.locale })}
      ${field({ name: 'timezone', label: 'Time zone', value: me.timezone, hint: 'Appointments show in this time zone' })}
      <button class="btn btn-outline btn-block btn-sm" type="submit">Save region</button></form>
      <p class="muted small mt8">Payments settle in NGN; other currencies are shown at indicative rates.</p>`) +
    card(cardHead('🔔 Notifications') + `
      <label class="check"><input type="checkbox" data-pref="push" ${prefs.push !== false ? 'checked' : ''}> <span>Push notifications on this device</span></label>
      <label class="check"><input type="checkbox" data-pref="email" ${prefs.email !== false ? 'checked' : ''}> <span>Email (receipts, confirmations, results)</span></label>
      <label class="check"><input type="checkbox" data-pref="whatsapp" ${prefs.whatsapp !== false && prefs.sms !== false ? 'checked' : ''}> <span>WhatsApp (urgent alerts & reminders)</span></label>
      <label class="check"><input type="checkbox" id="mkt" ${me.marketingOptIn ? 'checked' : ''}> <span>Health tips & product news</span></label>
      <label class="check"><input type="checkbox" id="asnd" ${alertPrefs().sound ? 'checked' : ''}> <span>🔊 Sound for new notifications</span></label>
      <label class="check"><input type="checkbox" id="avib" ${alertPrefs().vibrate ? 'checked' : ''}> <span>📳 Vibrate for new notifications</span></label>
      <label class="check"><input type="checkbox" id="avoice" ${alertPrefs().voice ? 'checked' : ''}> <span>🗣️ Say new messages and bookings out loud ("You have a new message on N-Health")</span></label>
      <button class="btn btn-outline btn-block btn-sm mb8" id="atest" type="button">▶️ Test sound, voice & vibration</button>
      <button class="btn btn-outline btn-block btn-sm" id="push">Enable push on this device</button>`) +
    card(cardHead('🔐 Security') + `
      ${item({ icon: '🔑', title: 'Change password', attrs: 'id="pw"' })}
      ${item({ icon: '🔐', title: 'Two-step verification', sub: state.user?.twoFactor ? 'On' : 'Off - add a code at sign-in to protect your health data', attrs: 'id="tfa"' })}
      ${item({ icon: '📵', title: 'Sign out of all devices', attrs: 'id="all"' })}
      ${item({ icon: '🪪', title: 'Identity verification', sub: (me.kycStatus || '').replace('_', ' ').toLowerCase(), attrs: 'data-go="/kyc"' })}`) +
    card(cardHead('🛡️ Privacy & your data') + `
      ${item({ icon: '👁️', title: 'Who viewed my records', attrs: 'id="log"' })}
      ${item({ icon: '⬇️', title: 'Download my data', sub: 'Machine-readable JSON (NDPA / GDPR)', attrs: 'id="export"' })}
      ${item({ icon: '📜', title: 'Terms of Service', attrs: 'id="tos"' })}
      ${item({ icon: '🔒', title: 'Privacy Policy', attrs: 'id="pp"' })}
      ${item({ icon: '🗑️', title: '<span style="color:var(--error)">Delete my account</span>', sub: 'Permanently erase your personal data', attrs: 'id="delete"' })}`);
  $('#region', el).onsubmit = async (e) => { e.preventDefault(); try { await patch('/auth/profile', readForm(e.target)); await refreshMe(); toast('✅ Saved'); } catch (err) { toastErr(err); } };
  $$('[data-pref]', el).forEach((c) => (c.onchange = async () => { const np = { ...(state.user.notificationPrefs || {}), [c.dataset.pref]: c.checked }; await patch('/auth/profile', { notificationPrefs: np }).catch(toastErr); state.user.notificationPrefs = np; }));
  $('#mkt', el).onchange = (e) => patch('/auth/profile', { marketingOptIn: e.target.checked }).catch(toastErr);
  $('#asnd', el).onchange = (e) => setAlertPrefs({ sound: e.target.checked });
  $('#avib', el).onchange = (e) => setAlertPrefs({ vibrate: e.target.checked });
  $('#avoice', el).onchange = (e) => setAlertPrefs({ voice: e.target.checked });
  $('#atest', el).onclick = () => { notifyAlert('normal', { force: true }); if (alertPrefs().voice) speak('You have a new message on N Health', { force: true }); };
  $('#push', el).onclick = (e) => busy(e.target, async () => { await enablePush(); toast('✅ Push notifications enabled'); });
  $('#tfa', el).onclick = () => twoFactorSettings(() => settingsScreen(el));
  $('#pw', el).onclick = () => formModal('Change password', [
    { name: 'currentPassword', label: 'Current password', type: 'password' },
    { name: 'newPassword', label: 'New password', type: 'password', autocomplete: 'new-password', required: true, hint: 'At least 8 characters' },
  ], { onSubmit: async (v) => { const r = await post('/auth/change-password', v); if (r.token) auth.token = r.token; toast('✅ Password changed'); } });
  $('#all', el).onclick = async () => { if (await confirmBox('Sign out everywhere, including this device?', { ok: 'Sign out all', danger: true })) { await post('/auth/logout-all').catch(() => null); logout('Signed out on all devices'); } };
  $('#log', el).onclick = async () => {
    const log = await get('/privacy/access-log');
    modal(`<div class="modal-title">👁️ Record access log</div>${log.length ? log.map((l) => item({ icon: '👁️', title: esc(l.actor?.name || 'Provider') + ' (' + esc((l.actor?.role || '').toLowerCase()) + ')', sub: esc(l.resource) + ' • ' + dt(l.createdAt) })).join('') : empty('🔒', 'No one has viewed your records')}`);
  };
  $('#export', el).onclick = () => download('/privacy/export', 'nhealth-my-data.json').then(() => toast('✅ Downloaded')).catch(toastErr);
  $('#tos', el).onclick = () => legal('terms');
  $('#pp', el).onclick = () => legal('privacy');
  $('#delete', el).onclick = () => formModal('🗑️ Delete account', [{ name: 'confirm', label: 'Type DELETE to confirm', required: true }], {
    submit: 'Delete forever', intro: '<div class="banner err">This erases your profile, family members, documents and reminders. Medical and payment records are anonymised (kept without your identity) as required by law. Unused coins are forfeited.</div>',
    onSubmit: async (v) => { await post('/privacy/delete', v); logout('Your account has been deleted'); },
  });
}

// ================= SUPPORT & ARTICLES =================
const FAQ = [
  ['How do coins work?', 'Coins are a free reward from N-Health: you earn them by inviting friends and in promotions. Use them towards bookings, orders and tests when you pay. Coins can\'t be bought, sold, moved into another person\'s balance or exchanged for cash. You can offer them towards a family member\'s or friend\'s bill. You pay for care by card (straight to the provider) or in cash.'],
  ['Are providers verified?', 'Yes. Every provider passes Didit identity verification and an N-Health compliance review of their licence before patients can book them. Look for the ✓ Verified badge.'],
  ['What if my appointment is cancelled?', 'If the provider declines or you cancel 12+ hours ahead, a card payment is refunded to your card or account, and any coins you used are returned to you.'],
  ['Is my medical data safe?', 'Your records are visible only to providers treating you. Every access is logged in Settings → Privacy, and you can download or delete your data at any time.'],
  ['What does the Emergency button do?', 'It alerts the nearest available ambulances and on-call doctors with your live location and notifies your emergency contact. Always also call 112 / 767 in life-threatening situations.'],
];
export async function supportScreen(el) {
  const tickets = await get('/support/tickets').catch(() => []);
  el.innerHTML = appBar({ title: '🆘 Help & Support', back: true, roleCls: roleCls() }) +
    card(cardHead('❓ FAQs') + FAQ.map(([q, a], i) => `<details class="list-item" style="display:block"><summary style="font-weight:500;font-size:13px;cursor:pointer">${q}</summary><p class="muted mt8">${a}</p></details>`).join('')) +
    card(cardHead('📨 Contact us') + `<a class="btn btn-outline btn-block btn-sm" href="mailto:support@nhealth.com.ng">✉️ support@nhealth.com.ng</a><button class="btn btn-primary btn-block mt8" id="ticket">Open a support ticket</button>`) +
    card(cardHead('🎫 My tickets') + (tickets.length ? tickets.map((t) => item({ icon: t.channel === 'chat' ? '💬' : '🎫', title: esc(t.subject), sub: dt(t.lastMessageAt || t.createdAt) + (t.status === 'answered' ? ' • <b>New reply - tap to read</b>' : ' • Tap to open'), trailing: badge(t.status === 'open' ? 'PENDING' : t.status === 'answered' ? 'CONFIRMED' : 'COMPLETED', t.status), attrs: `data-go="/support/ticket/${t.id}"` })).join('') : empty('🎫', 'No tickets')));
  $('#ticket', el).onclick = () => formModal('New support ticket', [
    { name: 'category', label: 'Category', type: 'select', options: [['general', 'General'], ['payment', 'Payment / coins'], ['appointment', 'Appointment'], ['account', 'Account & verification'], ['technical', 'Technical problem'], ['complaint', 'Complaint about a provider'], ['privacy', 'Privacy / my personal data (goes to our Data Protection Officer)']] },
    { name: 'subject', label: 'Subject', required: true },
    { name: 'message', label: 'Message', type: 'textarea', rows: 5, required: true },
    { name: 'priority', label: 'Priority', type: 'select', options: [['normal', 'Normal'], ['high', 'Urgent']] },
  ], { submit: 'Send', onSubmit: async (v) => { await post('/support/tickets', v); toast('✅ Ticket sent - we reply within 24h'); supportScreen(el); } });
}
export async function articlesScreen(el) {
  const list = await get('/articles');
  el.innerHTML = appBar({ title: '📚 Health tips', back: true }) + (list.length ? card(list.map((a) => item({ icon: '📖', title: esc(a.title), sub: esc(a.category) + ' • ' + esc(a.summary), attrs: `data-go="/articles/${a.slug}"` })).join('')) : empty('📚', 'No articles yet'));
}
export async function articleScreen(el, { slug }) {
  const a = await get('/articles/' + slug);
  // Reading for 20 seconds completes the daily "Read a health article" quest.
  const readTimer = state.user?.role === 'PATIENT' ? setTimeout(() => { if (el.isConnected) post('/quests/read/claim').then((r) => toast(`📖 +${r.coins} 🪙 for reading today`)).catch(() => null); }, 20000) : null;
  setTimeout(() => { const stop = () => clearTimeout(readTimer); window.addEventListener('hashchange', stop, { once: true }); });
  el.innerHTML = appBar({ title: '📖 ' + esc(a.category), back: '/articles' }) + card(`<h3 style="font-size:16px;margin-bottom:6px">${esc(a.title)}</h3><p class="muted mb8">${dateOnly(a.publishedAt)}</p>${esc(a.body).split('\n').map((p) => `<p style="font-size:13px;line-height:1.6;margin-bottom:8px">${p}</p>`).join('')}<div class="banner info">ℹ️ General information only - not a substitute for professional medical advice.</div>`);
}

// ================= AFFILIATIONS =================
export async function affiliationsScreen(el) {
  const list = await get('/institution/affiliations');
  el.innerHTML = appBar({ title: '🏥 Affiliations', back: true, roleCls: roleCls() }) + (list.length ? card(list.map((s) => `${item({ icon: '🏥', title: esc(s.institution.name), sub: esc(s.staffRole.toLowerCase().replace('_', ' ')) + (s.department ? ' • ' + esc(s.department.name) : '') + ' • ' + esc(s.institution.city || ''), trailing: badge(s.status) })}${s.status === 'INVITED' ? `<div class="row mb8"><button class="btn btn-success btn-sm grow" data-acc="${s.id}">Accept</button><button class="btn btn-outline btn-sm grow" data-dec="${s.id}">Decline</button></div>` : ''}`).join('')) : empty('🏥', 'No invitations. Institutions can invite you using your email.'));
  el.onclick = async (e) => {
    const a = e.target.closest('[data-acc],[data-dec]'); if (!a) return;
    await busy(a, async () => { await post('/institution/affiliations/' + (a.dataset.acc || a.dataset.dec), { accept: !!a.dataset.acc }); toast('✅ Done'); affiliationsScreen(el); });
  };
}

// ================= PROVIDER SCHEDULE (availability) =================
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export async function scheduleScreen(el) {
  const { rules, blocks } = await get('/availability/me');
  const byDay = DAYS.map((_, d) => rules.find((r) => r.dayOfWeek === d));
  const slot = rules[0]?.slotMinutes || 30;
  el.innerHTML = appBar({ title: '🗓️ My Calendar', back: true, roleCls: roleCls() }) +
    card(cardHead('Weekly availability') + `<p class="muted mb8">Patients can only book the times you open here. Times are in ${esc(state.user.timezone || 'Africa/Lagos')}.</p>
      <form id="av">${DAYS.map((d, i) => `<div class="row mb8"><label class="check" style="width:70px;margin:0"><input type="checkbox" name="on${i}" ${byDay[i] ? 'checked' : ''}> ${d}</label><input type="time" name="s${i}" value="${byDay[i]?.startTime || '09:00'}" style="flex:1;padding:6px;border:1px solid #DADCE0;border-radius:8px"><span class="muted">to</span><input type="time" name="e${i}" value="${byDay[i]?.endTime || '17:00'}" style="flex:1;padding:6px;border:1px solid #DADCE0;border-radius:8px"></div>`).join('')}
      ${field({ name: 'slot', label: 'Appointment length', type: 'select', options: [[15, '15 min'], [20, '20 min'], [30, '30 min'], [45, '45 min'], [60, '1 hour'], [90, '1.5 hours'], [120, '2 hours']], value: slot })}
      <button class="btn ${state.user.role === 'DOCTOR' ? 'btn-doctor' : 'btn-primary'} btn-block" type="submit">Save availability</button></form>`) +
    card(cardHead('⛔ Time off', '<button class="link" id="addb">+ Add</button>') + (blocks.length ? blocks.map((b) => item({ icon: '⛔', title: dt(b.startAt) + ' → ' + dt(b.endAt), sub: esc(b.reason || ''), trailing: `<button class="link" data-rb="${b.id}">Remove</button>` })).join('') : empty('🌴', 'No time off scheduled')));
  $('#av', el).onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target; const fd = new FormData(f);
    const rulesOut = DAYS.map((_, i) => fd.get('on' + i) ? { dayOfWeek: i, startTime: fd.get('s' + i), endTime: fd.get('e' + i), slotMinutes: Number(fd.get('slot')) } : null).filter(Boolean);
    try { await put('/availability/me', { rules: rulesOut, timezone: state.user.timezone || 'Africa/Lagos' }); toast('✅ Availability saved'); } catch (err) { toastErr(err); }
  };
  $('#addb', el).onclick = () => formModal('Add time off', [
    { name: 'startAt', label: 'From', type: 'datetime-local', required: true }, { name: 'endAt', label: 'To', type: 'datetime-local', required: true }, { name: 'reason', label: 'Reason (private)' },
  ], { onSubmit: async (v) => { await post('/availability/me/blocks', { ...v, startAt: new Date(v.startAt).toISOString(), endAt: new Date(v.endAt).toISOString() }); scheduleScreen(el); } });
  el.onclick = async (e) => { const b = e.target.closest('[data-rb]'); if (b) { await del('/availability/me/blocks/' + b.dataset.rb); scheduleScreen(el); } };
}

// ================= PROVIDER EARNINGS (Bolt-style) =================
const ENTRY = { EARNING: ['💰', 'Earning'], COMMISSION: ['🏷️', 'Commission'], CASH_COMMISSION: ['💵', 'Cash job commission'], PAYOUT: ['🏦', 'Payout'], PAYOUT_REVERSAL: ['↩️', 'Payout returned'], SETTLEMENT: ['✅', 'Balance payment'], ADJUSTMENT: ['⚙️', 'Adjustment'], ESCROW_SETTLED: ['🔒', 'Escrow (paid by PayScrow)'], REFUND_CLAWBACK: ['↩️', 'Refund'] };
const DAYS_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export async function earningsScreen(el, _p, q) {
  const settleRef = sessionStorage.getItem('nh_settle');
  if (settleRef) {
    sessionStorage.removeItem('nh_settle');
    try { await post('/credits/purchase/confirm', { internalRef: settleRef }); toast('✅ Balance payment received'); } catch (e) { toast(e.status === 402 ? '⏳ Payment still confirming - your balance updates automatically' : '⚠️ ' + e.message); }
  }
  const e = await get('/earnings');
  const pol = e.policy;
  const sched = pol.payoutSchedule === 'MANUAL' ? 'Paid out by N-Health finance' : pol.payoutSchedule === 'DAILY' ? `Daily at ${pol.payoutHour}:00` : `Every ${DAYS_LONG[pol.payoutDay]} at ${pol.payoutHour}:00`;
  const rate = pol.commission[{ DOCTOR: 'APPOINTMENT', NURSE: 'NURSE_REQUEST', LAB: 'LAB_TEST', PHARMACY: 'PHARMACY_ORDER', AMBULANCE: 'EMERGENCY' }[state.user.role]] ?? null;
  el.innerHTML = appBar({ title: '💰 Earnings', back: true, roleCls: roleCls() }) +
    `<div class="balance-card"><div class="balance-label">${e.owed ? 'You owe N-Health' : 'Available to pay out'}</div><div class="balance-amount">${money(e.owed || e.available)}</div>
      <div class="small" style="opacity:.85">${e.pending ? money(e.pending) + ' pending (released ' + pol.holdHours + 'h after each service) • ' : ''}${e.inFlight ? money(e.inFlight) + ' on its way to your bank • ' : ''}${sched}</div>
      <div class="balance-actions">${e.owed ? '<button class="btn-primary" id="settle">💳 Pay balance</button>' : '<button class="btn-primary" id="cashout">🏦 Cash out now</button>'}<button class="btn-outline" id="how">ℹ️ How it works</button></div></div>
    ${e.owed > pol.cashDebtLimit ? `<div class="banner err">⏸️ New requests are paused: you owe ${money(e.owed)} in commission from cash jobs, above the ${money(pol.cashDebtLimit)} limit. Patients can't find or book you until you pay your balance. Card payments you receive are also used to pay it off.</div>` : e.owed > 0 ? `<div class="banner info small">You owe ${money(e.owed)} commission from cash jobs. It is taken from your next card payments, or pay it now. Above ${money(pol.cashDebtLimit)}, new requests pause.</div>` : ''}
    ${!e.bank ? '<div class="banner warn">🏦 Add your bank account to receive payouts.<button class="btn btn-sm btn-primary" id="addbank2">Add</button></div>' : ''}
    <div class="provider-stats">${['earned', 'commission', 'cashCollected'].map((k, i) => `<div class="provider-stat"><div class="number">${money(e.thisWeek[k]).replace(/\.00$/, '')}</div><div class="label">${['Earned (7d)', 'Commission (7d)', 'Cash collected (7d)'][i]}</div></div>`).join('')}<div class="provider-stat"><div class="number">${rate ?? '—'}%</div><div class="label">Commission</div></div></div>
    ${e.cashDue.length ? card(cardHead('💵 Cash to collect') + e.cashDue.map((p) => `${item({ icon: '💵', title: money(p.amount) + ' from ' + esc(p.payer.name), sub: esc(String(p.payableType).replace('_', ' ').toLowerCase()) + ' • ' + dt(p.createdAt), trailing: `<button class="btn btn-success btn-sm" data-got="${p.id}">Received</button>${p.noShowReportedAt ? '<span class="small muted">no-show reported</span>' : ` <button class="btn btn-outline btn-sm" data-noshow="${p.id}">No-show</button>`}` })}`).join('') + '<p class="small muted" style="margin:8px 4px">Tap <b>Received</b> when you are paid. If the patient never came, tap <b>No-show</b>. Patients are also asked whether they paid, and cash jobs nobody confirms are recorded as paid ' + '48h after the service.</p>') : ''}
    ${card(cardHead('🏦 Payout account', `<button class="link" id="addbank">${e.bank ? 'Change' : 'Add'}</button>`) + (e.bank ? `<div class="kv"><span class="k">Bank</span><span class="v">${esc(e.bank.bankName)}</span></div><div class="kv"><span class="k">Account</span><span class="v">${esc(e.bank.accountName)} • ${esc(e.bank.accountNumber)} ${e.bank.verified ? '✅' : ''}</span></div><div class="kv"><span class="k">Card payments</span><span class="v">${e.bank.directSettlement ? '⚡ Your share goes straight into this account' : e.bank.nameReview === 'PENDING' ? '🔎 Being checked by N-Health (the name differs from yours). Patients pay cash until then' : e.bank.nameReview === 'DECLINED' ? '❌ Not approved' + (e.bank.reviewNote ? ': ' + esc(e.bank.reviewNote) : '') + '. Add an account in your own name' : e.bank.verified ? '⏳ Connecting (patients pay cash until then)' : '⚠️ Not confirmed by the bank yet'}</span></div>` : empty('🏦', 'No payout account yet')))}
    ${card(cardHead('📒 Activity') + (e.entries.length ? e.entries.map((x) => { const [ic, lb] = ENTRY[x.type] || ['•', x.type]; const amt = Number(x.amount); return item({ icon: ic, title: esc(x.description || lb), sub: dt(x.createdAt) + (x.gross ? ' • job ' + money(x.gross) : ''), trailing: amt ? `<b style="color:${amt >= 0 ? 'var(--success)' : 'var(--error)'}">${amt >= 0 ? '+' : '−'}${money(Math.abs(amt))}</b>` : '' }); }).join('') : empty('📒', 'Completed jobs appear here')))}
    ${card(cardHead('🗂️ Payouts') + (e.payouts.length ? e.payouts.map((p) => item({ icon: '🏦', title: money(p.amount) + ' → ' + esc(p.bankName) + ' ••' + esc(p.accountNumber.slice(-4)), sub: dt(p.createdAt) + (p.failureReason ? ' • ' + esc(p.failureReason) : ''), trailing: badge(p.status === 'PAID' ? 'COMPLETED' : p.status === 'PROCESSING' || p.status === 'PENDING' ? 'PENDING' : 'FAILED', p.status.toLowerCase()) })).join('') : empty('🏦', 'No payouts yet')))}`;
  const addBank = async () => {
    const banks = await get('/earnings/banks').catch(() => []);
    formModal('🏦 Payout bank account', [
      banks.length ? { name: 'bankCode', label: 'Bank', type: 'select', options: banks.map((b) => [b.code, b.name]), required: true } : { name: 'bankCode', label: 'Bank code', required: true },
      { name: 'accountNumber', label: 'Account number (10 digits)', inputmode: 'numeric', required: true },
      ...(banks.length ? [] : [{ name: 'bankName', label: 'Bank name', required: true }, { name: 'accountName', label: 'Account name (as at your bank)', required: true }]),
    ], { submit: banks.length ? 'Verify & save' : 'Save', intro: '<p class="muted mb8">We confirm the account with your bank. It must be in your own name or your business\'s name. Card payments are then split automatically: your share goes straight into this account when the patient pays, and N-Health only keeps its agreed commission.</p>', onSubmit: async (v) => {
      const b = banks.find((x) => x.code === v.bankCode);
      const r = await post('/earnings/bank', { ...v, bankName: b ? b.name : v.bankName || v.bankCode });
      toast('✅ ' + r.accountName + ' saved. ' + (r.note || '')); earningsScreen(el, _p, q);
    } });
  };
  $('#addbank', el).onclick = addBank; $('#addbank2', el)?.addEventListener('click', addBank);
  $('#cashout', el)?.addEventListener('click', (ev) => busy(ev.target, async () => {
    if (!(await confirmBox(`Send ${money(e.available)} to your bank now?`, { ok: 'Cash out' }))) return;
    const p = await post('/earnings/cash-out'); toast(p.status === 'FAILED' ? '⚠️ ' + (p.failureReason || 'Payout failed') : '🏦 Payout started'); earningsScreen(el, _p, q);
  }));
  $('#settle', el)?.addEventListener('click', () => formModal('💳 Pay your balance', [{ name: 'amount', label: 'Amount (₦)', type: 'number', value: Math.ceil(e.owed), required: true }, ...(e.settleGateways.length > 1 ? [{ name: 'gateway', label: 'Pay with', type: 'select', options: e.settleGateways }] : [])], {
    submit: 'Continue to payment', intro: '<p class="muted mb8">This covers commission on cash jobs. You can also just keep working - commission on in-app jobs is deducted automatically.</p>',
    onSubmit: async (v) => { const r = await post('/earnings/settle', { amount: Number(v.amount), gateway: v.gateway, returnUrl: webOrigin() + '/' }); sessionStorage.setItem('nh_settle', r.internalRef); if (r.checkoutUrl) location.href = r.checkoutUrl; else throw new Error('Checkout unavailable'); },
  }));
  $('#how', el).onclick = () => modal(`<div class="modal-title">How earnings work</div><div class="muted" style="line-height:1.6">
    <p><b>Card, transfer and USSD</b>: the payment partner settles your share straight into your bank account (add your bank account here first: until then patients can only pay you in cash). N-Health never holds your money.</p>
    <p><b>Reward coins</b>: when a patient uses N-Health reward coins, N-Health pays you for that part. Your fee minus ${rate ?? ''}% commission is added to your balance and becomes available after ${pol.holdHours}h.</p>
    <p><b>Cash payments</b>: you collect the money. Tap <i>Received</i>, complete the job, and the commission is recorded as owed. It is taken from your next card payment (from your share, before it reaches your bank), or you can pay it any time. If you owe more than ${money(pol.cashDebtLimit)}, you stop receiving new requests until it is paid.</p>
    <p><b>Escrow</b> payments go straight to your bank through PayScrow when the patient releases them.</p>
    <p><b>Payouts</b>: ${sched}, when your available balance is at least ${money(pol.minPayout)}. You can also cash out once a day.</p></div>`);
  el.onclick = async (ev) => {
    const b = ev.target.closest('[data-got]'); if (b) await busy(b, async () => { await post('/payments/' + b.dataset.got + '/confirm'); toast('✅ Cash receipt confirmed'); earningsScreen(el, _p, q); });
    const n = ev.target.closest('[data-noshow]');
    if (n && await confirmBox('Report that the patient never came? No commission is charged for it. False reports are checked with the patient.', { ok: 'Report no-show' })) await busy(n, async () => { await post('/payments/' + n.dataset.noshow + '/no-show'); toast('Reported'); earningsScreen(el, _p, q); });
  };
}

// ================= TWO-STEP VERIFICATION =================
const saveUser = (patch, token) => {
  if (token) auth.token = token;
  auth.user = { ...auth.user, ...patch };
  setState({ user: auth.user });
};
function showBackupCodes(codes) {
  modal(`<div class="modal-title">🔑 Your backup codes</div>
    <p class="muted small">Each code works once if you lose your phone or can't get emails. Save them now: they won't be shown again.</p>
    <pre class="backup-codes">${codes.map(esc).join('\n')}</pre>
    <div class="row"><button class="btn btn-primary btn-sm grow" id="bccopy">Copy</button><button class="btn btn-outline btn-sm grow" id="bcdl">Download</button></div>`, (box) => {
    $('#bccopy', box).onclick = () => navigator.clipboard?.writeText(codes.join('\n')).then(() => toast('📋 Copied'));
    $('#bcdl', box).onclick = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([`N-Health backup codes for ${state.user.email}\nEach code works once.\n\n${codes.join('\n')}\n`], { type: 'text/plain' })); a.download = 'nhealth-backup-codes.txt'; a.click(); };
  });
}
async function twoFactorSettings(after) {
  const st = await get('/auth/2fa').catch(toastErr);
  if (!st) return;
  if (st.enabled) {
    return formModal('🔐 Two-step verification is on', [{ name: 'code', label: st.method === 'totp' ? 'Code from your authenticator app (or a backup code)' : 'Code we email you (or a backup code)', inputmode: 'numeric' }], {
      intro: `<p class="muted mb8">Method: <b>${st.method === 'totp' ? 'Authenticator app' : 'Code by email'}</b> • ${st.backupCodesLeft} backup codes left.${st.method === 'email' ? ' Leave the code empty and press a button to get one by email.' : ''}</p>
        <button type="button" class="btn btn-outline btn-block mb8" id="newbc">New backup codes</button>`,
      submit: st.required ? 'Close' : 'Turn off',
      onMount: (box) => {
        $('#newbc', box).onclick = async () => { try { const r = await post('/auth/2fa/backup-codes', { code: box.querySelector('[name=code]').value || undefined }); if (r.codeSent) return toast('📧 Code sent to ' + r.codeSent); showBackupCodes(r.backupCodes); } catch (e) { toastErr(e); } };
      },
      onSubmit: async (v) => {
        if (st.required) return;
        const r = await post('/auth/2fa/disable', { code: v.code || undefined });
        if (r.codeSent) { toast('📧 Code sent to ' + r.codeSent + ' - enter it and press Turn off'); throw new Error('Enter the code we emailed you'); }
        saveUser({ twoFactor: null }); toast('Two-step verification is off'); after?.();
      },
    });
  }
  modal(`<div class="modal-title">🔐 Two-step verification</div>
    <p class="muted">Signing in will need your password <b>and</b> a 6-digit code, so nobody can open your health records with your password alone.</p>
    <button class="btn btn-primary btn-block" id="tf-app">📱 Use an authenticator app (recommended)</button>
    <button class="btn btn-outline btn-block mt8" id="tf-mail">✉️ Get codes by email</button>`, (box) => {
    $('#tf-app', box).onclick = () => busy($('#tf-app', box), async () => {
      const s = await post('/auth/2fa/setup', { method: 'totp' });
      formModal('📱 Set up your authenticator app', [{ name: 'code', label: 'Enter the 6-digit code the app shows', inputmode: 'numeric', required: true }], {
        intro: `<p class="small muted">1. Install Google Authenticator, Microsoft Authenticator or Authy.<br>2. Scan this code (or tap the link on this phone):</p>
          <div class="center"><img src="${s.qr}" width="180" height="180" alt="QR code for your authenticator app"><div><a href="${esc(s.otpauth)}" class="small">Open in authenticator app</a></div>
          <div class="small muted mt8">Or enter this key: <code style="user-select:all;word-break:break-all">${esc(s.secret)}</code></div></div>`,
        submit: 'Turn on',
        onSubmit: async (v) => { const r = await post('/auth/2fa/enable', { method: 'totp', code: v.code }); saveUser({ twoFactor: 'totp' }, r.token); toast('🔐 Two-step verification is on'); setTimeout(() => showBackupCodes(r.backupCodes), 50); after?.(); },
      });
    });
    $('#tf-mail', box).onclick = () => busy($('#tf-mail', box), async () => {
      const s = await post('/auth/2fa/setup', { method: 'email' });
      formModal('✉️ Confirm your email code', [{ name: 'code', label: `Code we emailed to ${s.sentTo}`, inputmode: 'numeric', required: true }], {
        submit: 'Turn on',
        onSubmit: async (v) => { const r = await post('/auth/2fa/enable', { method: 'email', code: v.code }); saveUser({ twoFactor: 'email' }, r.token); toast('🔐 Two-step verification is on'); setTimeout(() => showBackupCodes(r.backupCodes), 50); after?.(); },
      });
    });
  });
}

// ================= ONE SUPPORT TICKET (conversation with the team) =================
export async function ticketScreen(el, { id }) {
  // Admins open other people's chats (from the "💬 Name: Live chat" alert) and answer them here as N-Health support.
  if (state.user?.role === 'ADMIN') return staffTicketScreen(el, id);
  const draw = async () => {
    const t = await getFresh('/support/tickets/' + id).catch((e) => { toastErr(e); return null; });
    if (!t) { el.innerHTML = appBar({ title: '🎫 Support', back: '/support', roleCls: roleCls() }) + empty('🎫', 'Ticket not found'); return; }
    el.innerHTML = appBar({ title: '🎫 ' + esc(t.subject), back: '/support', roleCls: roleCls() }) +
      `<div class="small muted center mt8">${badge(t.status === 'open' ? 'PENDING' : t.status === 'answered' ? 'CONFIRMED' : 'COMPLETED', t.status)} • opened ${dt(t.createdAt)}</div>
      <div class="chat" id="tchat">${t.messages.map((m) => `<div class="bubble ${m.fromStaff ? 'them' : 'me'}">${m.fromStaff ? '<div class="small" style="font-weight:600">N-Health support</div>' : ''}${esc(m.body).replace(/\n/g, '<br>')}<div class="time">${dt(m.createdAt)}</div></div>`).join('')}</div>
      <form class="composer" id="tcomp"><input type="text" id="tmsg" placeholder="${t.status === 'closed' ? 'Write to reopen this ticket…' : 'Reply to support…'}" autocomplete="off" maxlength="3000"><button type="submit" aria-label="Send">➤</button></form>`;
    const c = $('#tchat', el); c.scrollTop = c.scrollHeight;
    $('#tcomp', el).onsubmit = async (e) => {
      e.preventDefault();
      const v = $('#tmsg', el).value.trim(); if (!v) return;
      const b = e.target.querySelector('button'); b.disabled = true;
      try { await post('/support/tickets/' + id + '/messages', { message: v }); await draw(); } catch (err) { toastErr(err); b.disabled = false; }
    };
  };
  await draw();
  return on('support:message', (d) => { if (!d?.ticketId || d.ticketId === id) draw(); });
}

/** Support staff view of one chat/ticket: read the conversation, reply (also emailed to the person) or close it. */
async function staffTicketScreen(el, id) {
  const draw = async () => {
    const t = await getFresh('/admin-ops/tickets/' + id + '/messages').catch((e) => { toastErr(e); return null; });
    if (!t) { el.innerHTML = appBar({ title: '💬 Support', back: '/notifications', roleCls: roleCls() }) + empty('🎫', 'Ticket not found'); return; }
    el.innerHTML = appBar({ title: '💬 ' + esc(t.userName || 'Support'), back: '/notifications', roleCls: roleCls() }) +
      `<div class="small muted center mt8">${badge(t.status === 'open' ? 'PENDING' : t.status === 'answered' ? 'CONFIRMED' : 'COMPLETED', t.status)} • ${esc(t.subject)} • ${esc(t.userEmail || '')}</div>
      <div class="chat" id="tchat">${t.messages.map((m) => `<div class="bubble ${m.fromStaff ? 'me' : 'them'}">${m.fromStaff ? '' : `<div class="small" style="font-weight:600">${esc(t.userName || 'Visitor')}</div>`}${esc(m.body).replace(/\n/g, '<br>')}<div class="time">${dt(m.createdAt)}</div></div>`).join('')}</div>
      ${t.status === 'closed' ? '' : '<div class="center mt8"><button class="btn btn-outline btn-sm" id="tclose">✓ Close chat</button></div>'}
      <form class="composer" id="tcomp"><input type="text" id="tmsg" placeholder="Reply as N-Health support…" autocomplete="off" maxlength="5000"><button type="submit" aria-label="Send">➤</button></form>`;
    const c = $('#tchat', el); c.scrollTop = c.scrollHeight;
    const send = async (body, btn) => {
      btn.disabled = true;
      try { await post('/admin-ops/tickets/' + id + '/reply', body); await draw(); } catch (err) { toastErr(err); btn.disabled = false; }
    };
    $('#tcomp', el).onsubmit = (e) => {
      e.preventDefault();
      const v = $('#tmsg', el).value.trim(); if (!v) return;
      send({ reply: v }, e.target.querySelector('button'));
    };
    const cl = $('#tclose', el);
    if (cl) cl.onclick = () => send({ close: true }, cl);
  };
  await draw();
  return on('support:message', (d) => { if (!d?.ticketId || d.ticketId === id) draw(); });
}

/** Patient: the provider reported a no-show. "I did come" sends it to an admin instead of charging the fee. */
export function noShowDispute(payableType, payableId) {
  modal(`<div class="modal-title">🚫 The provider says you didn't come</div>
    <p class="muted small">If that's right, nothing to do: the no-show fee you agreed to is kept from your deposit and the rest is refunded to your card. If you did come, tell us within 48 hours and N-Health will check.</p>
    <textarea id="nsn" rows="3" maxlength="500" placeholder="What happened? (e.g. I was there at 10am, the clinic was closed)" style="width:100%"></textarea>
    <button class="btn btn-primary btn-block mt8" id="nsd">I did come - dispute</button>`, (box, close) => {
    $('#nsd', box).onclick = (e) => busy(e.target, async () => {
      await post('/booking-deposit/dispute', { payableType, payableId, note: $('#nsn', box).value || '' });
      close(); toast('Sent. N-Health will review it and get back to you.');
    });
  });
}

/** Patient: "Did you pay ₦X in cash?" (from the notification). Answers keep cash jobs honest; coins for answering. */
export async function cashCheck(paymentId) {
  const p = await get('/payments/' + paymentId).catch(toastErr);
  if (!p) return;
  if (p.patientAnswer) return toast('You already answered. Thank you!');
  modal(`<div class="modal-title">💵 Did you pay ${money(p.amount)} in cash?</div>
    <p class="muted small">For your ${esc(String(p.payableType).replace('_', ' ').toLowerCase())}. Your answer helps keep N-Health fair and safe, and earns you reward coins.</p>
    <div class="small mt8" style="font-weight:600">How was the service?</div>
    <div class="stars center">${[1, 2, 3, 4, 5].map((n) => `<span data-s="${n}">★</span>`).join('')}</div>
    <textarea id="ccrv" rows="2" maxlength="500" placeholder="Review the provider (optional)" style="width:100%" class="mt8"></textarea>
    <button class="btn btn-success btn-block mt8" id="ccy">✅ Yes, I paid</button>
    <button class="btn btn-outline btn-block mt8" id="ccn">❌ No, I didn't pay / it didn't happen</button>
    <div id="ccnote" style="display:none" class="mt8"><textarea id="ccnt" rows="3" maxlength="500" placeholder="What happened? (optional)" style="width:100%"></textarea><button class="btn btn-primary btn-block mt8" id="ccsend">Send</button></div>`, (box, close) => {
    let stars = 0;
    $$('[data-s]', box).forEach((s) => (s.onclick = () => { stars = +s.dataset.s; $$('[data-s]', box).forEach((x) => x.classList.toggle('on', +x.dataset.s <= stars)); }));
    const send = (paid, btn) => busy(btn, async () => {
      const r = await post('/payments/' + paymentId + '/cash-answer', { paid, note: $('#ccnt', box)?.value || '' });
      // The review goes with the answer (only accepted once the service is completed).
      if (stars) await post('/reviews', { contextType: p.payableType, contextId: p.payableId, rating: stars, comment: $('#ccrv', box).value || undefined }).catch(() => null);
      close(); toast(`🙏 Thanks! +${r.coins} coins`);
    });
    $('#ccy', box).onclick = (e) => send(true, e.target);
    $('#ccn', box).onclick = () => { $('#ccnote', box).style.display = 'block'; };
    $('#ccsend', box).onclick = (e) => send(false, e.target);
  });
}

// =====================================================================
// HEALTH RECORDS REQUESTS: providers ask, the patient chooses what to share
// =====================================================================
const showVal = (v) => Array.isArray(v)
  ? (v.length ? v.map((x) => esc(Object.values(x).filter((y) => y != null && y !== '').map((y) => typeof y === 'object' ? JSON.stringify(y) : y).join(' · '))).join('<br>') : '<span class="muted">None</span>')
  : (v == null || v === '' ? '<span class="muted">Not filled in</span>' : esc(String(v)));

/** Patient: requests from providers, with a checkbox for each item they may share. */
export async function recordRequestsScreen(el) {
  el.innerHTML = appBar({ title: '📋 Records requests', back: home() }) + '<div class="banner info small">Providers see only your name and the reason you gave. Share contact details or health records only if you want to.</div><div id="l">' + skeleton(2) + '</div>';
  const load = async () => {
    const { fields, requests } = await getFresh('/record-requests/incoming');
    $('#l', el).innerHTML = requests.length ? requests.map((r) => card(`${item({ avatarHtml: avatar(r.provider.role, r.provider.avatarUrl), title: esc(r.provider.name), sub: esc(r.provider.role.toLowerCase()) + ' • ' + ago(r.createdAt), trailing: badge(r.status) })}
      ${r.note ? `<p class="small">“${esc(r.note)}”</p>` : ''}
      ${r.status === 'PENDING' ? `<div class="small muted mt8">Choose what to share:</div>${fields.map(([k, l]) => `<label class="check"><input type="checkbox" data-f="${k}" data-r="${r.id}"> <span>${esc(l)}</span></label>`).join('')}
        <div class="row gap8 mt8"><button class="btn btn-primary btn-sm" data-share="${r.id}">Share selected</button><button class="btn btn-sm" data-decline="${r.id}">Decline</button></div>`
      : `<div class="small muted">${r.status === 'SHARED' ? 'You shared: ' + esc((r.fields || []).map((k) => (fields.find((f) => f[0] === k) || [k, k])[1]).join(', ')) : 'You declined'}${r.respondedAt ? ' • ' + ago(r.respondedAt) : ''}</div>`}`)).join('') : empty('📋', 'No records requests');
  };
  el.addEventListener('click', (e) => {
    const s = e.target.closest('[data-share]'), d = e.target.closest('[data-decline]');
    if (s) busy(s, async () => {
      const keys = $$(`[data-r="${s.dataset.share}"]:checked`, el).map((x) => x.dataset.f);
      if (!keys.length) throw new Error('Tick at least one item, or tap Decline');
      await post(`/record-requests/${s.dataset.share}/respond`, { fields: keys }); toast('✅ Shared'); load();
    }).catch(toastErr);
    if (d) busy(d, async () => { await post(`/record-requests/${d.dataset.decline}/respond`, { decline: true }); toast('Declined'); load(); }).catch(toastErr);
  });
  await load();
}

/** Provider: requests sent and what each patient shared. */
export async function sharedRecordsScreen(el) {
  el.innerHTML = appBar({ title: '📋 Shared records', back: home() }) + '<div id="l">' + skeleton(2) + '</div>';
  const { fields, requests } = await getFresh('/record-requests/sent');
  const label = (k) => (fields.find((f) => f[0] === k) || [k, k])[1];
  $('#l', el).innerHTML = requests.length ? requests.map((r) => card(`${item({ avatarHtml: avatar('PATIENT', r.patient.avatarUrl), title: esc(r.patient.name), sub: 'Asked ' + ago(r.createdAt), trailing: badge(r.status) })}
    ${r.status === 'SHARED' ? Object.entries(r.shared || {}).map(([k, v]) => `<div class="kv"><span class="k">${esc(label(k))}</span><span class="v">${showVal(v)}</span></div>`).join('')
      : `<div class="small muted">${r.status === 'PENDING' ? 'Waiting for the patient to choose what to share.' : 'The patient declined.'}</div>`}`)).join('') : empty('📋', 'You have not requested any records yet');
}

/** Medicines and tests a patient asked for that the pharmacy or lab has not listed. Patients see their requests; providers answer. */
export async function itemRequestsScreen(el) {
  const patient = state.user.role === 'PATIENT';
  el.innerHTML = appBar({ title: patient ? '🙋 My requests' : '🙋 Customer requests', back: home() }) + (patient ? '' : '<div class="banner info small">Patients asked for these because you have not listed them. Tell them if you can supply it, then add it to your ' + (state.user.role === 'LAB' ? 'test catalogue' : 'store') + ' so they can ' + (state.user.role === 'LAB' ? 'book' : 'order') + ' it.</div>') + '<div id="l">' + skeleton(2) + '</div>';
  const load = async () => {
    const list = await getFresh(patient ? '/item-requests/mine' : '/item-requests/incoming');
    $('#l', el).innerHTML = list.length ? list.map((r) => card(`${item({ icon: r.kind === 'TEST' ? '🔬' : '💊', title: esc(r.itemName) + (r.quantity ? ' × ' + r.quantity : ''), sub: (patient ? esc(r.provider.name) : esc(r.patient.name)) + ' • ' + ago(r.createdAt), trailing: badge(r.status) })}
      ${r.note ? `<p class="small">“${esc(r.note)}”</p>` : ''}
      ${r.reply ? `<p class="small"><b>Reply:</b> ${esc(r.reply)}</p>` : ''}
      ${r.status === 'PENDING' ? (patient ? `<div class="row mt8"><span class="small muted grow">Waiting for a reply</span><button class="btn btn-sm" data-cancel="${r.id}">Cancel</button></div>`
        : `<div class="row gap8 mt8"><button class="btn btn-primary btn-sm grow" data-yes="${r.id}">✅ We have it</button><button class="btn btn-sm grow" data-no="${r.id}">Not available</button></div>`)
      : patient && r.status === 'AVAILABLE' && r.provider.profileId ? `<button class="btn btn-outline btn-sm mt8" data-go="${r.kind === 'TEST' ? '/patient/labs?lab=' + r.provider.profileId : '/patient/pharmacy/' + r.provider.profileId}">${r.kind === 'TEST' ? '🔬 Book it' : '💊 Go to store'}</button>` : ''}`)).join('')
      : empty('🙋', patient ? 'No requests yet. When a pharmacy or lab has not listed what you need, tap "Ask" in its store or in Diagnostics.' : 'No requests yet');
  };
  el.addEventListener('click', (e) => {
    const c = e.target.closest('[data-cancel]'), y = e.target.closest('[data-yes]'), n = e.target.closest('[data-no]');
    if (c) busy(c, async () => { await post(`/item-requests/${c.dataset.cancel}/cancel`); toast('Request cancelled'); load(); }).catch(toastErr);
    if (y || n) formModal(y ? '✅ We have it' : 'Not available', [{ name: 'reply', label: 'Message to the patient (optional)', type: 'textarea', placeholder: y ? 'e.g. In stock now, ₦2,500. Order from our store.' : 'e.g. Out of stock until next week.' }], { submit: 'Send reply', onSubmit: async (v) => {
      await post(`/item-requests/${(y || n).dataset[y ? 'yes' : 'no']}/respond`, { available: !!y, reply: v.reply || undefined }); toast('✅ Reply sent'); load();
    } });
  });
  await load();
}
