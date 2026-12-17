import { get, post, auth, ApiError } from '../lib/api.js';
import { state } from '../lib/store.js';
import { esc, $, $$, toast, toastErr, field, readForm, formModal, modal, logo } from '../lib/ui.js';
import { startSession } from '../main.js';
import { signupAttribution, adEvent } from '../lib/marketing.js';
import { SPECIALTIES, PROFESSIONS, PROVIDER_ROLES, INSTITUTION_TYPES, COUNTRIES, NG_STATES } from './data.js';

// Accounts that can find and claim their facility in the national directory at sign-up.
const FINDABLE = {
  INSTITUTION: 'TEACHING_HOSPITAL,FEDERAL_MEDICAL_CENTRE,GENERAL_HOSPITAL,SPECIALIST_HOSPITAL,HOSPITAL,CLINIC,PRIMARY_HEALTH_CENTRE,HEALTH_POST,MATERNITY,DENTAL,EYE,NURSING_HOME,BLOOD_BANK,DIAGNOSTIC,OTHER',
  LAB: 'DIAGNOSTIC,BLOOD_BANK', PHARMACY: 'PHARMACY',
};

const guessCountry = () => {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return (COUNTRIES.find((c) => c[3] === tz) || COUNTRIES[0])[0];
};

export function authScreen(el, _params = {}, query = {}) {
  // Nothing is picked at first: the person chooses Patient or Health Provider, then only that card stays, above its form.
  const s = { side: query.side === 'PROVIDER' || query.side === 'PATIENT' ? query.side : null, role: '', mode: query.mode === 'register' ? 'register' : 'login' };
  const referral = (() => { try { return query.ref || localStorage.getItem('nh_ref') || ''; } catch { return query.ref || ''; } })();
  const CARDS = {
    PATIENT: '<div class="icon">👤</div><div class="txt"><div class="name">Patient</div><div class="desc">Access healthcare services</div></div>',
    PROVIDER: '<div class="icon">⚕️</div><div class="txt"><div class="name">Health Provider</div><div class="desc">Doctors, hospitals, pharmacies, diagnostic centers & more</div></div>',
  };
  const draw = () => {
    if (!s.side) {
      el.innerHTML = `<div class="auth-screen">
        <div class="auth-header"><div class="icon">${logo(64)}</div><h2>Welcome to N-Health</h2><p>Who are you signing in as?</p></div>
        <div class="auth-choose">
          <button type="button" class="role-card role-card-big" data-side="PATIENT">${CARDS.PATIENT}<span class="go">Continue as a patient →</span></button>
          <button type="button" class="role-card role-card-big provider" data-side="PROVIDER">${CARDS.PROVIDER}<span class="go">Continue as a provider →</span></button>
        </div>
        <button type="button" class="btn btn-outline btn-block mt12" data-go="/browse">🔎 Find doctors, pharmacies and medicines without an account</button>
        <p class="muted center mt12 small">🔒 Your data is encrypted in transit and never sold.</p>
      </div>`;
      $$('[data-side]', el).forEach((c) => (c.onclick = () => { s.side = c.dataset.side; draw(); }));
      return;
    }
    const provider = s.side === 'PROVIDER';
    // allied health specialists (dentists, optometrists, physios…) sign up on the doctor profile with their own profession
    // a pharmacist (a person, not a pharmacy business) signs up the same way, with the profession fixed
    const allied = provider && (s.role === 'SPECIALIST' || s.role === 'PHARMACIST');
    const role = provider ? (allied ? 'DOCTOR' : s.role) : 'PATIENT';
    const prof = PROFESSIONS.find((x) => x[0] === (s.role === 'PHARMACIST' ? 'PHARMACIST' : s.profession)) || PROFESSIONS[0];
    const isInst = role === 'INSTITUTION';
    const login = s.mode === 'login';
    const country = guessCountry();
    el.innerHTML = `<div class="auth-screen">
      <div class="auth-header compact"><h2>${login ? 'Sign in' : 'Create your account'}</h2></div>
      <div class="role-card selected picked ${provider ? 'provider' : ''}">${CARDS[s.side]}<button type="button" class="link change" id="change">Change</button></div>
      ${provider ? `<div class="form-group"><label>Provider type</label><select id="prov-role">${!s.role ? '<option value="" selected disabled>Select provider type</option>' : ''}${PROVIDER_ROLES.map(([k, i, n]) => `<option value="${k}" ${k === s.role ? 'selected' : ''}>${i} ${n}</option>`).join('')}</select></div>` : ''}
      <div class="tab-container"><div class="tab ${login ? 'active' : ''}" data-mode="login" tabindex="0">Sign In</div><div class="tab ${!login ? 'active' : ''}" data-mode="register" tabindex="0">Create Account</div></div>
      <form id="auth-form" novalidate ${isInst && !login ? 'class="institution-register-form" style="max-height:none"' : ''}>
        ${!login && FINDABLE[role] ? `<div class="form-group fac-find"><label>Find your ${role === 'PHARMACY' ? 'pharmacy' : role === 'LAB' ? 'diagnostic center' : 'facility'} in our directory</label>
          <input id="fsearch" autocomplete="off" placeholder="Start typing its name, e.g. ${role === 'PHARMACY' ? 'HealthPlus' : role === 'LAB' ? 'Clina-Lancet' : 'Lagos University Teaching Hospital'}">
          <div id="fres" class="fac-results"></div><div id="fpick"></div>
          <div class="hint">Over 72,000 Nigerian facilities are already listed. Pick yours and we fill in the address and map location. Not listed? Just fill in the form.</div>
          <input type="hidden" name="listingId"></div>` : ''}
        ${login ? `
          ${field({ name: 'email', label: 'Email', type: 'email', autocomplete: 'email', required: true, placeholder: 'you@example.com' })}
          ${field({ name: 'password', label: 'Password', type: 'password', required: true })}
          <div class="row between"><span></span><button type="button" class="link" id="forgot">Forgot password?</button></div>
        ` : isInst ? `
          ${field({ name: 'instName', label: 'Institution Name', required: true, placeholder: 'Lagos University Teaching Hospital' })}
          ${field({ name: 'instType', label: 'Institution Type', type: 'select', options: INSTITUTION_TYPES, required: true })}
          ${field({ name: 'licenseNumber', label: 'Registration / Licence Number (optional)', hint: 'You can add it later, but you must add it before you can receive or accept patient requests' })}
          ${field({ name: 'name', label: 'Administrator full name', required: true })}
          ${field({ name: 'email', label: 'Official Email', type: 'email', required: true, autocomplete: 'email' })}
          ${field({ name: 'phone', label: 'Phone', type: 'tel', required: true, autocomplete: 'tel' })}
          ${field({ name: 'address', label: 'Address', required: true })}
          <div class="form-row">${field({ name: 'country', label: 'Country', type: 'select', options: COUNTRIES.map((c) => [c[0], c[1]]), value: country })}${field({ name: 'state', label: 'State / Region', type: country === 'NG' ? 'select' : 'text', options: NG_STATES })}</div>
          ${field({ name: 'password', label: 'Password', type: 'password', required: true, autocomplete: 'new-password', hint: 'At least 8 characters' })}
          ${field({ name: 'password2', label: 'Confirm Password', type: 'password', required: true, autocomplete: 'new-password' })}
        ` : `
          ${field({ name: 'name', label: role === 'PHARMACY' ? 'Pharmacy name' : role === 'LAB' ? 'Diagnostic center name' : role === 'AMBULANCE' ? 'Operator / Company name' : 'Full Name', required: true, autocomplete: 'name' })}
          ${field({ name: 'email', label: 'Email', type: 'email', required: true, autocomplete: 'email' })}
          ${field({ name: 'phone', label: 'Phone', type: 'tel', autocomplete: 'tel', required: provider, placeholder: '+234 801 234 5678' })}
          ${provider ? `
            ${allied && s.role !== 'PHARMACIST' ? `<div class="form-group"><label>Profession</label><select id="prof">${PROFESSIONS.filter((x) => x[0] !== 'PHARMACIST').map(([k, l, b]) => `<option value="${k}" ${k === prof[0] ? 'selected' : ''}>${l} (${b})</option>`).join('')}</select></div>` : ''}
            ${field({ name: 'specialty', label: role === 'AMBULANCE' ? 'Service level' : role === 'PHARMACY' || role === 'LAB' ? 'Category' : 'Specialty', type: 'select', options: allied ? prof[3] : SPECIALTIES[role], required: true })}
            ${role === 'NURSE' ? `<label class="check mt8"><input type="checkbox" id="grad" ${s.graduate ? 'checked' : ''}> <span>Fresh graduate? <b>I&#39;m awaiting my NMCN licence</b>. I will offer non-clinical health support only (caregiving, vitals checks, health education, first aid training).</span></label>
            ${s.graduate ? field({ name: 'school', label: 'School of nursing / university', required: true }) + field({ name: 'graduationYear', label: 'Year of graduation', type: 'number', required: true, min: 2000, max: 2100 }) + '<p class="small muted">You will upload your CV and nursing certificate (or statement of result) for verification. Until your licence is verified you cannot offer injections, wound dressing, IV or medication.</p>' : ''}` : ''}
            ${role === 'NURSE' && s.graduate ? '' : field({ name: 'licenseNumber', label: (role === 'AMBULANCE' ? 'Operating licence number' : 'Licence / Registration number') + ' (optional)', hint: allied ? `Your ${prof[2]} registration number. You can add it later, but you must add it before you can receive or accept patient requests` : 'e.g. MDCN, PCN, MLSCN or NMCN number. You can add it later, but you must add it before you can receive or accept patient requests' })}
            ${role === 'AMBULANCE' ? field({ name: 'vehicleNumber', label: 'Vehicle plate number', required: true }) : ''}
            ${role === 'PHARMACY' || role === 'LAB' ? field({ name: 'address', label: 'Address', required: true }) : ''}
          ` : ''}
          ${field({ name: 'country', label: 'Country', type: 'select', options: COUNTRIES.map((c) => [c[0], c[1]]), value: country })}
          ${field({ name: 'password', label: 'Password', type: 'password', required: true, autocomplete: 'new-password', hint: 'At least 8 characters' })}
          ${field({ name: 'password2', label: 'Confirm Password', type: 'password', required: true, autocomplete: 'new-password' })}
          ${field({ name: 'referralCode', label: 'Referral code (optional)', placeholder: 'NHXXXXXX', value: referral })}
        `}
        ${!login ? `<label class="check"><input type="checkbox" name="acceptTerms"> <span>I agree to the <a href="#" data-terms>Terms of Service</a>${provider ? `, <a href="#" data-pterms>Provider terms</a>${role === 'PHARMACY' ? ', <a href="#" data-sla>Pharmacy Service Level Agreement</a>' : ''}` : ''} and <a href="#" data-privacy>Privacy Policy</a>, and consent to processing of my health data to provide care.${role === 'PHARMACY' ? ' I am authorised to accept for the pharmacy.' : ''}</span></label>
          <label class="check"><input type="checkbox" name="marketingOptIn"> <span>Send me health tips and product updates (optional)</span></label>` : ''}
        <button class="btn ${provider ? 'btn-doctor' : 'btn-primary'} btn-block mt8" type="submit">${login ? 'Sign In' : 'Create Account'}</button>
      </form>
      ${state.config?.googleClientId && (!provider || login) ? `<div class="divider">or</div><div id="gsi" class="center"></div>` : ''}
      <p class="muted center mt12 small">🔒 Your data is encrypted in transit and never sold.</p>
    </div>`;
    wire(role, login, allied, prof);
  };

  const wire = (role, login, allied, prof) => {
    $('#change', el).onclick = () => { s.side = null; draw(); };
    $$('[data-mode]', el).forEach((c) => (c.onclick = () => { s.mode = c.dataset.mode; draw(); }));
    const pr = $('#prov-role', el);
    if (pr) pr.onchange = () => { s.role = pr.value; s.graduate = false; draw(); };
    const gr = $('#grad', el);
    if (gr) gr.onchange = () => { s.graduate = gr.checked; draw(); };
    const pf = $('#prof', el);
    if (pf) pf.onchange = () => { s.profession = pf.value; draw(); };
    $('[data-terms]', el)?.addEventListener('click', (e) => { e.preventDefault(); legal('terms'); });
    $('[data-privacy]', el)?.addEventListener('click', (e) => { e.preventDefault(); legal('privacy'); });
    $('[data-pterms]', el)?.addEventListener('click', (e) => { e.preventDefault(); legal('provider-terms'); });
    $('[data-sla]', el)?.addEventListener('click', (e) => { e.preventDefault(); legal('pharmacy-sla'); });
    $('#forgot', el)?.addEventListener('click', forgot);
    const form = $('#auth-form', el);
    const fs = $('#fsearch', el);
    if (fs) {
      let tmr = null, seq = 0;
      const nameField = role === 'INSTITUTION' ? 'instName' : 'name';
      fs.oninput = () => {
        clearTimeout(tmr);
        const q = fs.value.trim();
        if (q.length < 3) { $('#fres', el).innerHTML = ''; return; }
        tmr = setTimeout(async () => {
          const my = ++seq;
          const list = await get(`/facilities/search?claimable=1&limit=8&category=${FINDABLE[role]}&q=${encodeURIComponent(q)}`).catch(() => []);
          if (my !== seq) return;
          $('#fres', el).innerHTML = list.length ? list.map((x, i) => `<button type="button" class="fac-hit" data-i="${i}"><b>${esc(x.name)}</b><span>${esc([x.categoryLabel, x.lga, x.state].filter(Boolean).join(' • '))}</span></button>`).join('') : '<div class="small muted" style="padding:6px 2px">Not found. Fill in the form below and we will add it.</div>';
          $$('.fac-hit', el).forEach((b) => (b.onclick = () => {
            const x = list[Number(b.dataset.i)];
            form.listingId.value = x.id;
            if (form[nameField]) form[nameField].value = x.name;
            if (form.address && !form.address.value) form.address.value = [x.address, x.lga].filter(Boolean).join(', ');
            if (form.state && x.state) form.state.value = x.state;
            $('#fres', el).innerHTML = ''; fs.value = '';
            $('#fpick', el).innerHTML = `<div class="fac-picked">✓ <b>${esc(x.name)}</b> <span class="small muted">${esc([x.lga, x.state].filter(Boolean).join(', '))}</span> <button type="button" class="link" id="funpick">Change</button></div>`;
            $('#funpick', el).onclick = () => { form.listingId.value = ''; $('#fpick', el).innerHTML = ''; fs.focus(); };
          }));
        }, 300);
      };
    }
    form.onsubmit = async (e) => {
      e.preventDefault();
      const v = readForm(form);
      const btn = form.querySelector('[type=submit]');
      try {
        btn.disabled = true; btn.textContent = 'Please wait…';
        if (login) {
          if (!v.email || !v.password) throw new Error('Enter your email and password');
          let r = await post('/auth/login', { email: v.email, password: v.password, role: s.side === 'PROVIDER' ? (role || 'PROVIDER') : 'PATIENT' });
          if (r.twoFactorRequired) r = await twoFactorStep(r);
          if (s.side === 'PROVIDER' && r.user.role === 'PATIENT') toast('No ' + (role || 'provider').toLowerCase() + ' profile on this account - signed in as patient');
          return startSession(r.token, r.user);
        }
        if (!role) {
          // Show where: the Provider type list turns red with a message under it, and the page scrolls to it.
          const pr = $('#prov-role', el);
          if (pr) {
            pr.style.border = '2px solid var(--error)';
            if (!$('#prov-role-err', el)) pr.insertAdjacentHTML('afterend', '<div id="prov-role-err" class="small" style="color:var(--error);margin-top:4px">Select your provider type</div>');
            pr.scrollIntoView({ behavior: 'smooth', block: 'center' }); pr.focus();
          }
          throw new Error('Select your provider type');
        }
        if (!v.acceptTerms) throw new Error('Please accept the Terms and Privacy Policy');
        if (!v.email || !/^\S+@\S+\.\S+$/.test(v.email)) throw new Error('Enter a valid email');
        if (!v.name && !v.instName) throw new Error('Enter your name');
        if ((v.password || '').length < 8) throw new Error('Password must be at least 8 characters');
        if (v.password !== v.password2) throw new Error('Passwords do not match');
        const c = COUNTRIES.find((x) => x[0] === v.country) || COUNTRIES[0];
        const profile = role === 'INSTITUTION'
          ? { name: v.instName, type: v.instType, licenseNumber: v.licenseNumber, email: v.email, phone: v.phone, address: v.address, state: v.state, country: v.country }
          : { specialty: v.specialty, profession: allied ? prof[0] : undefined, licenseNumber: v.licenseNumber, graduate: role === 'NURSE' && !!s.graduate, school: v.school, graduationYear: v.graduationYear, vehicleNumber: v.vehicleNumber, address: v.address, pharmacyName: role === 'PHARMACY' ? v.name : undefined, labName: role === 'LAB' ? v.name : undefined, operatorName: role === 'AMBULANCE' ? v.name : undefined };
        // The terms checkbox is the consent; the full texts open only when the links are tapped.
        const consents = { dataConsent: true, providerTerms: role !== 'PATIENT', ...(role === 'PHARMACY' ? { pharmacySla: true } : {}) };
        const r = await post('/auth/register', {
          email: v.email, password: v.password, name: role === 'INSTITUTION' ? v.name : v.name, phone: v.phone || undefined, role,
          profile: role === 'PATIENT' ? {} : profile, country: c[0], currency: c[2], timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || c[3],
          locale: (navigator.language || 'en').slice(0, 2), acceptTerms: true, ...consents, marketingOptIn: !!v.marketingOptIn, referralCode: v.referralCode || undefined, mkt: signupAttribution(),
        });
        adEvent('CompleteRegistration');
        if (v.listingId) { auth.token = r.token; await post('/facilities/' + v.listingId + '/claim').catch((err) => toast('⚠️ ' + err.message)); }
        toast('🎉 Account created! Check your email for a verification code.');
        startSession(r.token, r.user, true);
      } catch (err) {
        toastErr(err instanceof ApiError && err.data?.details ? new Error(err.data.details[0]?.message || err.message) : err);
        btn.disabled = false; btn.textContent = login ? 'Sign In' : 'Create Account';
      }
    };
    if ($('#gsi', el)) googleButton($('#gsi', el), s.side === 'PROVIDER' ? role : 'PATIENT');
  };
  draw();
}

function googleButton(host, role) {
  const init = () => {
    window.google.accounts.id.initialize({
      client_id: state.config.googleClientId,
      callback: async (resp) => {
        const body = { credential: resp.credential, role, referralCode: (() => { try { return localStorage.getItem('nh_ref') || undefined; } catch { return undefined; } })() };
        try { let r = await post('/auth/google', body); if (r.twoFactorRequired) r = await twoFactorStep(r); startSession(r.token, r.user); }
        catch (e) {
          if (e.status !== 428) return toastErr(e);
          try { await consentSteps({ data: true }); const r = await post('/auth/google', { ...body, dataConsent: true }); startSession(r.token, r.user, true); } catch (e2) { toastErr(e2); }
          return;
        }
      },
    });
    window.google.accounts.id.renderButton(host, { theme: 'outline', size: 'large', width: 300, text: 'continue_with', shape: 'pill' });
  };
  if (window.google?.accounts?.id) return init();
  const sc = document.createElement('script');
  sc.src = 'https://accounts.google.com/gsi/client'; sc.async = true; sc.onload = init;
  document.head.appendChild(sc);
}

async function forgot() {
  let email = '';
  await formModal('🔑 Reset password', [{ name: 'email', label: 'Account email', type: 'email', required: true }], {
    submit: 'Send code', intro: '<p class="muted mb8">We will email a 6-digit code (and send it on WhatsApp if your phone is on file).</p>',
    onSubmit: async (v) => { email = v.email; await post('/auth/forgot-password', { email }); },
  }) && formModal('Enter code & new password', [
    { name: 'code', label: '6-digit code', inputmode: 'numeric', required: true },
    { name: 'password', label: 'New password', type: 'password', autocomplete: 'new-password', required: true, hint: 'At least 8 characters' },
  ], {
    submit: 'Reset password',
    onSubmit: async (v) => { await post('/auth/reset-password', { email, code: v.code, password: v.password }); toast('✅ Password reset - sign in with your new password'); },
  });
}


/** Second sign-in step when the account has two-step verification on. Resolves with { token, user }. */
export function twoFactorStep(r) {
  return new Promise((resolve, reject) => {
    let done = false;
    modal(`<div class="modal-title">🔐 Enter your code</div>
      <p class="muted">${r.method === 'email' ? `We emailed a 6-digit code to ${esc(r.sentTo || 'your email')}.` : 'Open your authenticator app and enter the 6-digit code for N-Health.'}</p>
      <div class="form-group"><input id="tfcode" inputmode="numeric" autocomplete="one-time-code" placeholder="6-digit code" style="font-size:20px;letter-spacing:4px;text-align:center"></div>
      <button class="btn btn-primary btn-block" id="tfok">Verify</button>
      ${r.method === 'email' ? '<button class="btn btn-outline btn-block mt8" id="tfre">Send a new code</button>' : ''}
      <p class="small muted center mt8">Lost access? Enter one of your backup codes instead.</p>`, (box, close) => {
      const go = async () => {
        const b = $('#tfok', box); b.disabled = true;
        try { const s = await post('/auth/2fa/verify', { challenge: r.challenge, code: $('#tfcode', box).value.trim() }); done = true; close(); resolve(s); }
        catch (e) { toastErr(e); b.disabled = false; }
      };
      $('#tfok', box).onclick = go;
      $('#tfcode', box).onkeydown = (e) => { if (e.key === 'Enter') go(); };
      $('#tfcode', box).focus();
      $('#tfre', box)?.addEventListener('click', async () => { try { await post('/auth/2fa/resend', { challenge: r.challenge }); toast('📧 New code sent'); } catch (e) { toastErr(e); } });
    }, () => { if (!done) reject(new Error('Sign-in cancelled')); });
  });
}

// ---------- Consent steps (sign-up, Google sign-up, and once for existing accounts) ----------
export const PROVIDER_TERMS_VERSION = 'PT-2026-11';
const DATA_USE = `<div class="consent-body">
  <p><b>What we collect:</b> your details, the health information you add, your bookings, orders, prescriptions and test results, and your location when you search nearby or ask for emergency help.</p>
  <p><b>Why:</b> to book and deliver the care you ask for, share what is needed with the providers you choose, keep you safe in emergencies and prevent fraud.</p>
  <p><b>Who sees it:</b> only the providers you book with or who treat you. Every time a provider opens your records it is logged and you can see it in Settings → Privacy. We never sell your data.</p>
  <p><b>Your choices:</b> download or delete your data at any time in Settings. You can withdraw this consent, but we then can't provide care services to you.</p>
  <p class="small muted">Under the Nigeria Data Protection Act 2023. Full details in the <a href="#/legal/privacy" target="_blank">Privacy Policy</a>.</p></div>`;
export function providerTermsHtml() {
  return `<div class="consent-body"><p class="small muted">Version ${PROVIDER_TERMS_VERSION}</p><ol>
  <li><b>Licences.</b> I hold, and will keep current, every licence my work requires (for example MDCN, NMCN, PCN premises licence, MLSCN, RRBN, state facility registration or ambulance operator licence). I will upload them for verification and tell N-Health at once if any lapses or is suspended.</li>
  <li><b>My responsibility.</b> I am solely responsible for the care, medicines, tests and services I provide. N-Health is a booking and marketplace platform; it does not practise medicine or pharmacy.</li>
  <li><b>In-person care.</b> Consultations booked on N-Health are in person or home visits. N-Health does not offer remote consultations.</li>
  <li><b>Medicines.</b> Prescription-only medicines are dispensed only against a valid prescription, and I will not promote them or offer inducements to buy them.</li>
  <li><b>Patient data.</b> I use patients' information only to provide the service they booked, keep it confidential under the Nigeria Data Protection Act 2023 and my professional rules, and do not share it outside N-Health unless the law requires it.</li>
  <li><b>Payments.</b> Patients pay me by card (settled to my bank by the payment partner) or in cash. N-Health deducts its published commission. I will not charge patients extra outside the app for N-Health bookings.</li>
  <li><b>Suspension.</b> N-Health may suspend my account if my licences lapse, the information I gave is false, or a complaint against me is upheld.</li></ol></div>`;
}
// ---------- Pharmacy Service Level Agreement (every pharmacy accepts it to join) ----------
export const PHARMACY_SLA_VERSION = 'SLA-PH-2026-11';
export function pharmacySlaHtml(pharmacy = '') {
  const co = state.config?.company || {};
  const nh = esc(co.name || 'AI Brains Ventures Ltd');
  const rc = esc(co.rc || '1792338');
  const addr = esc(co.address || '666 Hawsawa Bawo Road, Kano');
  const ph = pharmacy ? esc(pharmacy) : 'the Partner Pharmacy';
  const sec = (n, title, items) => `<p class="mt8"><b>${n}. ${title}</b></p><ol class="sla-ol" style="list-style:none;padding-left:0">${items.map((t, i) => `<li><span class="muted small">${n}.${i + 1}</span> ${t}</li>`).join('')}</ol>`;
  return `<div class="consent-body"><p class="small muted">Version ${PHARMACY_SLA_VERSION} · <a href="/legal/n-health-pharmacy-sla.docx" download>Download (Word)</a></p>
  <p><b>Service Level Agreement between ${nh} (N-Health) and ${ph}</b></p>
  <p><b>${nh}</b>, a company incorporated under the laws of the Federal Republic of Nigeria (RC ${rc}), whose registered office is at ${addr} ("N-Health" or "the Platform"), and <b>${ph}</b>, a pharmacy registered with the Pharmacy Council of Nigeria (PCN) under the premises registration number given at sign-up ("the Partner Pharmacy" or "the EPSP").</p>
  <p><b>Whereas:</b> A. N-Health operates an Electronic Pharmacy Aggregator platform that connects patients with licensed pharmacies. B. The Partner Pharmacy is licensed by the PCN to dispense medicines. C. The Parties wish to collaborate whereby N-Health refers orders to the Partner Pharmacy for fulfilment.</p>
  ${sec(1, 'Scope of Services', ['N-Health shall list the Partner Pharmacy on its platform as a fulfilment partner for medicine orders.', 'The Partner Pharmacy shall fulfil orders transmitted through the platform in accordance with its own SOPs and all applicable regulations.', 'The Partner Pharmacy shall not dispense any medicine without a valid prescription where one is legally required.'])}
  ${sec(2, 'Obligations of the Partner Pharmacy', ['The Partner Pharmacy shall maintain a current, valid premises registration licence with the PCN and shall notify N-Health immediately if its licence is suspended or revoked.', 'The Partner Pharmacy shall ensure that all medicines dispensed are approved for use in Nigeria and are stored in appropriate conditions.', 'The Partner Pharmacy shall comply with all record-keeping requirements of the PCN.', 'The Partner Pharmacy shall cooperate with the Superintendent Pharmacist of N-Health in any audit or investigation.'])}
  ${sec(3, 'Obligations of N-Health', ['N-Health shall transmit orders accurately and promptly to the Partner Pharmacy.', 'N-Health shall route all prescriptions to its Superintendent Pharmacist for verification before transmitting orders to the Partner Pharmacy.', 'N-Health shall make payment for fulfilled orders in accordance with the agreed payment terms.'])}
  ${sec(4, 'Payment Terms', ['The Partner Pharmacy shall be paid the full retail price for each order fulfilled.', 'Payment shall be made along with order fulfilment, against a valid invoice.', 'All payments shall be made through the platform’s designated payment channel.', 'N-Health shall charge an agreed percentage for platform administrative charges and maintenance.'])}
  ${sec(5, 'Quality and Service Standards', ['The Partner Pharmacy shall fulfil orders immediately on receipt.', 'The Partner Pharmacy shall maintain a customer satisfaction rating of at least 10%.', 'N-Health may conduct periodic audits of the Partner Pharmacy’s operations.'])}
  ${sec(6, 'Compliance and Regulatory Matters', ['The Partner Pharmacy shall comply with all applicable laws, including the PCN Regulations and NAFDAC requirements.', 'The Partner Pharmacy shall report any adverse drug reactions to N-Health and NAFDAC as required.', 'The Partner Pharmacy shall cooperate with the Superintendent Pharmacist of N-Health in ensuring compliance with these SOPs.'])}
  ${sec(7, 'Data Protection', ['Both Parties shall comply with the Nigeria Data Protection Act 2023 in handling patient data.', 'Patient data shall be used solely for the purpose of fulfilling orders and shall not be disclosed to third parties without consent.'])}
  ${sec(8, 'Term and Termination', ['This Agreement commences on the date the Partner Pharmacy accepts it on N-Health and continues until revoked, renewable by mutual consent.', 'Either Party may terminate this Agreement on 30 days’ written notice.', 'N-Health may terminate this Agreement immediately if the Partner Pharmacy’s PCN licence is suspended or revoked.'])}
  ${sec(9, 'Liability and Indemnity', ['Each Party shall be liable for its own acts and omissions.', 'The Partner Pharmacy shall indemnify N-Health against any claims arising from its dispensing activities.'])}
  ${sec(10, 'Governing Law and Dispute Resolution', ['This Agreement shall be governed by the laws of the Federal Republic of Nigeria.', 'Any dispute shall first be referred to mediation, and failing that, to arbitration in Kano.'])}
  <p class="small muted mt8">Accepting below is the Partner Pharmacy’s electronic signature of this Agreement. N-Health records the date, time and version of your acceptance.</p></div>`;
}
/** Shows the data-use step (and, for providers, the provider terms) and resolves when accepted; rejects if closed. */
export function consentSteps({ data = true, provider = false, pharmacy = false, pharmacyName = '' } = {}) {
  const step = (title, body, label, id) => new Promise((resolve, reject) => {
    let ok = false;
    modal(`<div class="modal-title">${title}</div>${body}
      <label class="check mt8"><input type="checkbox" id="${id}chk"> <span>${label}</span></label>
      <button class="btn btn-primary btn-block mt12" id="${id}ok" disabled>Agree and continue</button>`, (box, close) => {
      $('#' + id + 'chk', box).onchange = (e) => { $('#' + id + 'ok', box).disabled = !e.target.checked; };
      $('#' + id + 'ok', box).onclick = () => { ok = true; close(); resolve(true); };
    }, () => { if (!ok) reject(new Error('Please agree to continue')); });
  });
  return (async () => {
    if (data) await step('🔒 How N-Health uses your data', DATA_USE, 'I agree that N-Health may process my personal and health information as described.', 'dc');
    if (provider) await step('🩺 Provider terms', providerTermsHtml(), `I accept the N-Health provider terms (version ${PROVIDER_TERMS_VERSION}).`, 'pt');
    if (pharmacy) await step('📄 Service Level Agreement', pharmacySlaHtml(pharmacyName), `I have read and agree to the Service Level Agreement between AI Brains Ventures Ltd (N-Health) and ${pharmacyName ? esc(pharmacyName) : 'my pharmacy'} (version ${PHARMACY_SLA_VERSION}), and I am authorised to accept it for the pharmacy.`, 'sla');
    return { dataConsent: !!data, providerTerms: !!provider, ...(pharmacy ? { pharmacySla: true } : {}) };
  })();
}
/** Existing accounts that haven't given these consents yet are asked once after signing in. */
export async function ensureConsents(user) {
  if (!user || user.role === 'ADMIN') return;
  const provider = user.role !== 'PATIENT';
  const needData = user.dataConsent === false, needProvider = provider && user.providerTerms === false;
  const needSla = user.role === 'PHARMACY' && user.pharmacySla === false;   // pharmacies that joined before the agreement
  if (!needData && !needProvider && !needSla) return;
  try {
    const r = await consentSteps({ data: needData, provider: needProvider, pharmacy: needSla });
    await post('/auth/consents', r);
    Object.assign(user, r);
    try { localStorage.setItem('nh_user', JSON.stringify(user)); } catch { /* */ }
  } catch { setTimeout(() => ensureConsents(user), 60_000); } // ask again shortly; the app keeps working meanwhile
}

export function legalHtml(kind) {
  const co = state.config?.company || {};
  const name = esc(co.name || 'N-Health');
  const id = `${name}${co.rc ? ', RC ' + esc(co.rc) : ''}${co.address ? ', ' + esc(co.address) : ''}`;
  const dpo = esc(co.dpoEmail || 'privacy@nhealth.com.ng');
  const support = esc(co.supportEmail || 'support@nhealth.com.ng');
  const ngo = state.config?.donationPartner;
  const terms = `<div class="modal-title">📜 Terms of Service</div><div class="muted" style="line-height:1.6">
    <p><b>Who we are.</b> N-Health is operated by ${id}. Contact: ${support}.</p>
    <p><b>1. Service.</b> N-Health is a technology marketplace that connects patients with independent, licensed and verified healthcare providers (doctors, nurses, pharmacies, diagnostic centres, hospitals and ambulance operators). Each provider is responsible for the care, medicines and tests they provide and holds its own licences. N-Health does not practise medicine, sell medicines, run laboratories or operate ambulances. In an emergency always call 112 (or 767 in Lagos).</p>
    <p><b>2. Accounts.</b> You must give accurate information. Providers must hold valid licences and pass identity and licence verification before serving patients.</p>
    <p><b>3. Payments.</b> You pay providers directly: by card, transfer or USSD through our licensed payment partners (Paystack, Flutterwave), which settle the money into the provider's own account, through our licensed escrow partner, or in cash at the service. N-Health does not hold your money or the provider's money. N-Health's fee is shown before you pay.</p>
    <p><b>4. Reward coins.</b> Coins are a free loyalty reward from N-Health (for example for inviting friends). They cannot be bought, sold, moved into another person's balance or exchanged for cash, and they have no cash value. You can use them towards services on N-Health for yourself, or offer them towards another member's bill (they apply it to one of their own bills; unused coins come back to you). N-Health pays the provider for the part paid with coins. N-Health may change or end the reward programme with notice.</p>
    <p><b>5. Refunds.</b> If a provider declines or you cancel 12+ hours ahead, card payments are refunded to your card or account by the payment partner, and coins used are returned to your coin balance.</p>
    <p><b>6. Donations.</b> Money donations go straight into the account of ${ngo ? esc(ngo.name) + ' (a registered NGO' + (ngo.regNumber ? ', ' + esc(ngo.regNumber) : '') + ')' : 'the hospital treating the patient'}, never to N-Health or to individuals. N-Health takes no fee on donations. Campaigns are reviewed before going live. Blood and organs are never bought or sold: the organ register records your wishes only, and transplants are arranged by licensed hospitals.</p>
    <p><b>7. Health insurance.</b> N-Health lists health plans and accredited HMOs and passes your enrolment request to the HMO. The HMO enrols you and you pay premiums to the HMO directly.</p>
    <p><b>8. Health jobs.</b> Posting and applying for jobs is free. N-Health never charges job seekers and is not a recruitment agency: employers choose and hire.</p>
    <p><b>9. Conduct.</b> No harassment, fraud, fake campaigns or misuse of medical information.</p>
    <p><b>Marketing measurement.</b> When you open an N-Health link, flyer or QR code, we record the open with a random ID your browser keeps (no name or contact details), your device type and approximate city, to see which campaigns work. If you choose to allow location, we also record your precise position at that moment; you can refuse, and the page works the same. Ad cookies load only if you accept them. Your IP address is stored only as a one-way hash.</p>
    <p><b>10. Liability.</b> Providers are responsible for the care they deliver. N-Health is liable only to the extent required by law. These terms are governed by the laws of the Federal Republic of Nigeria.</p></div>`;
  const privacy = `<div class="modal-title">🔒 Privacy Policy</div><div class="muted" style="line-height:1.6">
    <p><b>Data controller.</b> ${id}. Data Protection Officer: ${dpo}. We comply with the Nigeria Data Protection Act 2023 (NDPA) and the NDPC's General Application and Implementation Directive.</p>
    <p><b>What we collect:</b> account details (name, email, phone), health profile and records you add, bookings, prescriptions, test results, messages, your location during emergencies and when you search nearby, payment references (never your card number), and identity checks: the result from our verification partner Didit, or, if you use the in-app identity form, the details and ID, selfie and proof-of-address images you upload, kept in private storage that only authorised staff can open.</p>
    <p><b>Why and on what basis:</b> to provide the care you ask for (contract), to keep you safe in emergencies (vital interest), to prevent fraud and meet legal duties (legal obligation), and, only with your consent, for health data sharing and marketing. You can withdraw consent at any time in Settings.</p>
    <p><b>Who sees it:</b> providers see your records only when you book with or are treated by them, and every access is logged and visible to you in Settings → Privacy. Pharmacies, labs, nurses and ambulances get only your name and contact for an order or visit, not your health profile. Our processors: Paystack and Flutterwave (payments), PayScrow (escrow), Didit (identity), Resend (email), Meta WhatsApp Business (messages and codes), Cloudinary (file storage) and our hosting provider; and, only for marketing to people who opted in, Brevo (email), SMSala (SMS) and WhatsApp. If you accept ad cookies on our public pages, Meta, Google and TikTok measure our ads there; they never run on your health screens and receive no health data. Some of them process data outside Nigeria under the safeguards the NDPA requires.</p>
    <p><b>Messages:</b> we contact you in the app, by email and on WhatsApp. We do not send SMS.</p>
    <p><b>How long we keep it:</b> while your account is open. Login codes are deleted after a day, notifications after 1-2 years, the exact location of a marketing visit after 90 days, and closed support requests after 3 years. When you delete your account we erase your profile, documents and reminders; medical and payment records are kept without your identity for as long as the law requires.</p>
    <p><b>Your rights:</b> access and download your data, correct it, object, restrict, withdraw consent, or delete your account at any time from Settings, or write to ${dpo}. To make a privacy request or complaint, use Help &amp; Support → new ticket → category "Privacy / my personal data": our Data Protection Officer acknowledges it within 7 days and resolves it within 30 days. If you are not satisfied, you can complain to the Nigeria Data Protection Commission (ndpc.gov.ng).</p>
    <p><b>We never sell your data.</b> Card details are handled only by our PCI-DSS certified payment partners.</p></div>`;
  if (kind === 'provider-terms') return `<div class="modal-title">🩺 Provider terms</div>${providerTermsHtml()}`;
  if (kind === 'pharmacy-sla') return `<div class="modal-title">📄 Pharmacy Service Level Agreement</div>${pharmacySlaHtml()}`;
  return kind === 'terms' ? terms : privacy;
}
export const legal = (kind) => modal(legalHtml(kind));
/** Public pages for the app stores and links: /#/legal/privacy and /#/legal/terms (also /privacy and /terms). */
export function legalScreen(el, { kind }) {
  el.innerHTML = `<div class="pp-hero">${logo(36)}<b>N-Health</b></div><div class="card legal-page">${legalHtml(['terms', 'provider-terms', 'pharmacy-sla'].includes(kind) ? kind : 'privacy')}</div>`;
}
