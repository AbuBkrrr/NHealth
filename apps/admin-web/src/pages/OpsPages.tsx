import React, { useCallback, useEffect, useState } from 'react';
import { api, getErrorMessage } from '../api/client';
import { Link, useSearchParams } from 'react-router-dom';
import { StatTile } from '../components/StatTile';

/** Small hook: load a list from the API and expose reload + error. */
function useList<T>(path: string) {
  const [items, setItems] = useState<T[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const reload = useCallback(() => {
    setLoading(true);
    api.get(path).then((r) => { setItems(r.data); setError(''); }).catch((e) => setError(getErrorMessage(e))).finally(() => setLoading(false));
  }, [path]);
  useEffect(reload, [reload]);
  return { items, error, loading, reload };
}

const fmt = (d?: string) => (d ? new Date(d).toLocaleString() : '—');
const naira = (n: number | string) => '₦' + Number(n || 0).toLocaleString();

/** A conversation (support chat or enquiry) with a reply box. `send` posts the reply and returns a message to show. */
export function ThreadModal({ title, sub, load, send, channels, extra, onClose }: {
  title: string; sub?: React.ReactNode; load: () => Promise<any[]>; send: (body: string, channel: string, close: boolean) => Promise<string | void>;
  channels?: [string, string][]; extra?: React.ReactNode; onClose: () => void;
}) {
  const [msgs, setMsgs] = useState<any[]>([]);
  const [body, setBody] = useState('');
  const [channel, setChannel] = useState(channels?.[0]?.[0] || 'chat');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const reload = useCallback(() => { load().then(setMsgs).catch((e) => setMsg(getErrorMessage(e))); }, [load]);
  useEffect(() => { reload(); const t = setInterval(reload, 10000); return () => clearInterval(t); }, [reload]);
  const go = async (close: boolean) => {
    if (!body.trim() && !close) return;
    setBusy(true); setMsg('');
    try { const w = await send(body.trim(), channel, close); setBody(''); setMsg(w || 'Sent ✓'); reload(); } catch (e) { setMsg(getErrorMessage(e)); } finally { setBusy(false); }
  };
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 640 }}>
        <h3 style={{ margin: '0 0 4px' }}>{title}</h3>{sub && <div style={{ fontSize: 13, color: 'var(--text-secondary)', marginBottom: 8 }}>{sub}</div>}
        <div className="thread">{msgs.map((m) => (
          <div key={m.id} className={`thread-msg ${m.fromStaff ? 'staff' : 'them'}`}>
            <div>{m.body}</div>
            <div className="thread-meta">{m.fromStaff ? 'N-Health' : 'Them'}{m.channel && m.channel !== 'chat' && m.channel !== 'form' ? ' · ' + m.channel : ''} · {new Date(m.createdAt).toLocaleString()}{m.delivered === false ? ' · not delivered' : ''}</div>
          </div>))}
          {!msgs.length && <div className="empty-state">No messages yet.</div>}</div>
        <textarea rows={4} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Write your reply…" style={{ width: '100%', marginTop: 8 }} />
        <div className="toolbar" style={{ marginTop: 8 }}>
          {channels && channels.length > 1 && <select value={channel} onChange={(e) => setChannel(e.target.value)}>{channels.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>}
          <button disabled={busy} onClick={() => go(false)}>Send</button>
          {!channels && <button className="outline" disabled={busy} onClick={() => go(true)}>Send & close</button>}
          {extra}
          <button className="outline" onClick={onClose}>Close</button>
        </div>
        {msg && <div style={{ fontSize: 13, marginTop: 6 }}>{msg}</div>}
      </div>
    </div>
  );
}

function Status({ text }: { text: string }) {
  return <span className={`badge ${/VERIFIED|APPROVED|ACTIVE|Approved|answered|closed/.test(text) ? 'badge-active' : /REJECT|DECLIN|SUSPEND|Declined/.test(text) ? 'badge-inactive' : 'badge-role'}`}>{text}</span>;
}

// ---------------------------------------------------------------------------
export function OpsDashboardPage() {
  const [s, setS] = useState<any>(null);
  useEffect(() => { api.get('/admin-ops/stats').then((r) => setS(r.data)).catch(() => {}); }, []);
  if (!s) return <div className="empty-state">Loading…</div>;
  // [label, value, where the admin acts on it, link hint]
  const tiles: [string, string | number, string, string][] = [
    ['Users', s.users, '/users', 'See accounts'], ['Pending verifications', s.pendingVerifications, '/verifications', 'Review'], ['Identity (KYC) to review', s.kycToReview ?? 0, '/kyc', 'Review IDs'],
    ['Campaigns to review', s.pendingCampaigns, '/campaigns', 'Review'], ['Open tickets', s.openTickets, '/tickets', 'Reply'],
    ['Emails not verified', s.unverifiedEmails ?? 0, '/users?verified=no', 'Send reminders'],
    ['Appointments (30d)', s.last30.appointments, '/activity?kind=appointments', 'View'], ['Orders (30d)', s.last30.orders, '/activity?kind=orders', 'View'],
    ['Emergencies (30d)', s.last30.emergencies, '/activity?kind=emergencies', 'View'], ['Top-ups (30d)', naira(s.last30.topups), '/activity?kind=topups', 'View'],
    ['Outstanding coins (liability)', naira(s.outstandingCoins), '/activity?kind=coins&days=365', 'See who holds them'],
  ];
  return (
    <div>
      <h1 className="page-title">Operations</h1>
      <p className="page-subtitle">Platform health and work queues.</p>
      <div className="stat-grid">{tiles.map(([l, v, to, hint]) => <StatTile key={l} value={v} label={l} to={to} hint={hint} />)}</div>
      <div className="card"><h3>Users by role</h3><table><tbody>{Object.entries(s.byRole).map(([r, n]) => <tr key={r}><td><Link to={`/users?role=${r}`}>{r}</Link></td><td>{String(n)}</td><td style={{ textAlign: 'right' }}><Link to={`/users?role=${r}`}>See accounts →</Link></td></tr>)}</tbody></table></div>
    </div>
  );
}

// ---------------------------------------------------------------------------
export function VerificationsPage() {
  const [status, setStatus] = useState('PENDING');
  const [q, setQ] = useState('');
  const [qd, setQd] = useState('');
  useEffect(() => { const t = setTimeout(() => setQd(q.trim()), 300); return () => clearTimeout(t); }, [q]);
  const { items, error, reload } = useList<any>('/admin-ops/verifications?status=' + status + (qd ? '&q=' + encodeURIComponent(qd) : ''));
  const [contact, setContact] = useState<any | null>(null);
  const decide = async (id: string, decision: string, kycOk: boolean) => {
    const note = decision === 'VERIFIED' ? '' : window.prompt('Reason (sent to the provider):') || '';
    let overrideKyc = false;
    if (decision === 'VERIFIED' && !kycOk) {
      if (!window.confirm('Identity (Didit KYC) is not approved. Override after manual ID checks?')) return;
      overrideKyc = true;
    }
    try { await api.post('/admin-ops/verifications/' + id, { decision, note, overrideKyc }); reload(); } catch (e) { alert(getErrorMessage(e)); }
  };
  return (
    <div>
      <h1 className="page-title">Provider verification</h1>
      <p className="page-subtitle">Every provider must upload a government ID, proof of address and a health licence before approval. Check the licence with the issuing council (MDCN, PCN, MLSCN, NMCN…); identity is also checked by Didit.</p>
      <div className="toolbar">{['PENDING', 'VERIFIED', 'REJECTED', 'SUSPENDED', 'UNVERIFIED'].map((s) => <button key={s} className={s === status ? '' : 'outline'} onClick={() => setStatus(s)}>{s}</button>)}<input placeholder="Search name or email" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      <p className="page-subtitle">{items.length} {status.toLowerCase()} • oldest first</p>
      {error && <div className="error-text">{error}</div>}
      {items.length === 0 ? <div className="card empty-state">Queue is empty.</div> : items.map((u) => {
        const prof = u.doctorProfile || u.nurseProfile || u.pharmacyProfile || u.labProfile || u.ambulanceProfile || u.institutionProfile || {};
        const kyc = u.kycVerifications?.[0];
        return (
          <div className="card" key={u.id}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
              <div>
                <h3 style={{ margin: 0 }}>{u.name} <span className="badge badge-role">{u.role}</span></h3>
                <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>{u.email} · {u.phone || 'no phone'} · {u.country} · joined {fmt(u.createdAt)}</div>
                {u.nurseProfile?.tier === 'GRADUATE' && <div style={{ marginTop: 6, fontSize: 13 }}><span className="badge badge-role">🎓 Graduate · licence pending</span> {u.nurseProfile.school || ''}{u.nurseProfile.graduationYear ? ` (${u.nurseProfile.graduationYear})` : ''} • check the CV and certificate • non-clinical support only</div>}
                {u.licensingBoard && <div style={{ marginTop: 6, fontSize: 13 }}><span className="badge badge-role">{u.professionLabel}</span> Check licence with <b>{u.licensingBoard}</b></div>}
                <div style={{ marginTop: 6, fontSize: 13 }}>Licence: <b>{prof.licenseNumber || '—'}</b> {prof.specialty || prof.pharmacyName || prof.labName || prof.vehicleNumber || prof.name || ''} {prof.address || prof.hospital || ''}</div>
                <div style={{ marginTop: 6, fontSize: 13 }}>KYC: <Status text={u.kycStatus} /> {kyc && <span>{kyc.fullName} · {kyc.documentType} · {kyc.documentCountry} · DOB {kyc.dateOfBirth}</span>}</div>
                {u.verificationNote && <div style={{ fontSize: 12, marginTop: 4 }}>Note: {u.verificationNote}</div>}
                <div style={{ marginTop: 8, display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {['Government-issued ID', 'Proof of address', 'Health / practising licence'].map((label) => {
                    const missing = (u.missingDocuments || []).includes(label);
                    return <span key={label} className={`badge ${missing ? 'badge-inactive' : 'badge-active'}`}>{missing ? '✗' : '📎'} {label}{missing ? ' missing' : ' uploaded'}</span>;
                  })}
                </div>
                {u.missingDocuments?.length > 0 && <div style={{ fontSize: 12, marginTop: 4, color: 'var(--error)' }}>Approve unlocks when all three documents are uploaded.</div>}
                {u.lastContactedAt && <div style={{ fontSize: 12, marginTop: 4 }}>✉️ Last contacted {fmt(u.lastContactedAt)}</div>}
                {u.claimedListing && <div style={{ fontSize: 12, marginTop: 4 }}>📍 Claims directory listing: <b>{u.claimedListing.name}</b> ({[u.claimedListing.lga, u.claimedListing.state].filter(Boolean).join(', ')}{u.claimedListing.nhfrCode ? ' • NHFR ' + u.claimedListing.nhfrCode : ''}). Check it matches their documents.</div>}
              </div>
              <div className="row-actions">
                <button disabled={!!u.missingDocuments?.length} title={u.missingDocuments?.length ? 'Missing: ' + u.missingDocuments.join(', ') : 'Approve'} onClick={() => decide(u.id, 'VERIFIED', u.kycStatus === 'APPROVED')}>Approve</button>
                <button className="outline" onClick={() => decide(u.id, 'REJECTED', true)}>Reject</button>
                <button className="outline" onClick={() => decide(u.id, 'SUSPENDED', true)}>Suspend</button>
                {u.nurseProfile?.tier === 'GRADUATE' && <button className="outline" onClick={async () => { const lic = window.prompt('They now hold an NMCN licence? Enter the licence number (after checking the uploaded licence):'); if (!lic) return; try { await api.post(`/admin-ops/nurses/${u.id}/upgrade`, { licenseNumber: lic }); alert('Upgraded to licensed nurse'); window.location.reload(); } catch (e) { alert(getErrorMessage(e)); } }}>🎓 → Licensed nurse</button>}
                <button className="outline" onClick={() => setContact(u)}>Contact</button>
              </div>
            </div>
            <table style={{ marginTop: 10 }}>
              <thead><tr><th>Document</th><th>Type</th><th>Expires</th><th>Status</th><th /></tr></thead>
              <tbody>{(u.providerDocuments || []).map((d: any) => <tr key={d.id}><td>{d.title}</td><td>{d.type}</td><td>{d.expiresAt ? new Date(d.expiresAt).toLocaleDateString() : '—'}</td><td><Status text={d.status} /></td><td><a href={d.fileUrl} target="_blank" rel="noreferrer">Open</a></td></tr>)}
                {!u.providerDocuments?.length && <tr><td colSpan={5}>No documents uploaded yet.</td></tr>}</tbody>
            </table>
          </div>
        );
      })}
      {contact && <ContactProvider u={contact} onClose={() => { setContact(null); reload(); }} />}
    </div>
  );
}

/** Message a provider about what they still need to do to be approved (in-app, email, WhatsApp). */
function ContactProvider({ u, onClose }: { u: any; onClose: () => void }) {
  const todo = [
    ...(u.missingDocuments || []).map((d: string) => `• Upload your ${d.toLowerCase()}`),
    ...(u.kycStatus !== 'APPROVED' ? ['• Complete identity verification (Profile → Verify identity)'] : []),
  ];
  const first = String(u.name || '').split(' ')[0];
  const [text, setText] = useState(`Hello ${first}, thank you for joining N-Health. To approve your account we still need:\n${todo.join('\n') || '• (write what is missing)'}\n\nOpen N-Health → Profile → Verification to upload them. Reply to this message if you need help.`);
  const [email, setEmail] = useState(true);
  const [wa, setWa] = useState(!!u.phone);
  const [msg, setMsg] = useState('');
  const send = async () => {
    try { const r = await api.post(`/admin-ops/verifications/${u.id}/contact`, { message: text, email, whatsapp: wa }); setMsg('Sent: ' + r.data.sent.join(', ')); setTimeout(onClose, 900); } catch (e) { setMsg(getErrorMessage(e)); }
  };
  const phone = String(u.phone || '').replace(/\D/g, '').replace(/^0/, '234');
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 600 }}>
        <h3 style={{ marginTop: 0 }}>Contact {u.name}</h3>
        <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>{u.email} · {u.phone || 'no phone'}</div>
        <textarea rows={9} value={text} onChange={(e) => setText(e.target.value)} style={{ width: '100%', marginTop: 10 }} />
        <div className="toolbar" style={{ marginTop: 6 }}>
          <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}><input type="checkbox" checked readOnly style={{ width: 'auto' }} /> In the app</label>
          <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}><input type="checkbox" checked={email} onChange={(e) => setEmail(e.target.checked)} style={{ width: 'auto' }} /> Email</label>
          <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}><input type="checkbox" checked={wa} disabled={!u.phone} onChange={(e) => setWa(e.target.checked)} style={{ width: 'auto' }} /> WhatsApp</label>
        </div>
        <div className="toolbar" style={{ marginTop: 8 }}>
          <button onClick={send}>Send</button>
          {u.phone && <a className="mk-btn" target="_blank" rel="noreferrer" href={`https://wa.me/${phone}?text=${encodeURIComponent(text)}`}>Open in WhatsApp</a>}
          <button className="outline" onClick={onClose}>Cancel</button>
        </div>
        {msg && <div style={{ fontSize: 13, marginTop: 6 }}>{msg}</div>}
      </div>
    </div>
  );
}

/** The licensed insurance broker that receives patients' enrolment requests. */
function BrokerCard() {
  const [b, setB] = useState<any>(null);
  const [msg, setMsg] = useState('');
  useEffect(() => { api.get('/admin-ops/insurance-broker').then((r) => setB(r.data)).catch((e) => setMsg(getErrorMessage(e))); }, []);
  if (!b) return msg ? <div className="error-text">{msg}</div> : null;
  const f = (k: string, label: string, ph = '') => <label className="field" key={k}>{label}<input value={b[k] || ''} placeholder={ph} onChange={(e) => setB({ ...b, [k]: e.target.value })} /></label>;
  const save = async () => { setMsg('Saving…'); try { setB((await api.put('/admin-ops/insurance-broker', b)).data); setMsg('Saved ✓'); } catch (e) { setMsg(getErrorMessage(e)); } };
  return (
    <div className="card">
      <h3 style={{ marginTop: 0 }}>Insurance broker partner</h3>
      <p className="page-subtitle">When switched on, every "Request enrolment" from a patient is emailed to this NAICOM-licensed broker, who advises the patient and arranges cover. N-Health only passes the request on (the patient consents) and never collects premiums.</p>
      <label className="field" style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}><input type="checkbox" checked={!!b.enabled} onChange={(e) => setB({ ...b, enabled: e.target.checked })} style={{ width: 'auto' }} /> Send enrolment requests to this broker</label>
      <div className="mk-form">{f('name', 'Broker name')}{f('email', 'Email for requests')}{f('phone', 'Phone')}{f('licence', 'NAICOM licence number')}</div>
      <div className="row-actions"><button onClick={save}>Save</button> <span>{msg}</span></div>
    </div>
  );
}

// ---------------------------------------------------------------------------
export function KycPage() {
  const [sp] = useSearchParams();
  const [status, setStatus] = useState(sp.get('status') || '');
  const [q, setQ] = useState(sp.get('q') || '');
  const { items, error, reload } = useList<any>('/admin-ops/kyc?status=' + encodeURIComponent(status) + (q ? '&q=' + encodeURIComponent(q) : ''));
  const [open, setOpen] = useState<any>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const show = async (id: string) => { try { setOpen((await api.get('/admin-ops/kyc/' + id)).data); setNote(''); } catch (e) { alert(getErrorMessage(e)); } };
  const remind = async (body: any, label: string) => {
    if (!confirm(`Send a "Verify your identity" reminder to ${label}? (In the app and by email. Anyone reminded in the last 24 hours is skipped.)`)) return;
    setBusy(true);
    try {
      const r = (await api.post('/admin-ops/kyc/remind', body)).data;
      alert(`Reminder sent to ${r.sent}${r.skipped ? `, ${r.skipped} skipped (reminded in the last 24 hours)` : ''}${r.notEligible ? `, ${r.notEligible} already verified or under review` : ''}.`);
      reload();
    } catch (e) { alert(getErrorMessage(e)); } finally { setBusy(false); }
  };
  const decide = async (decision: string) => {
    if (decision === 'DECLINED' && !note.trim()) return alert('Tell the person why (they see this note), e.g. "The ID photo is blurry".');
    setBusy(true);
    try { await api.post(`/admin-ops/kyc/${open.id}/decide`, { decision, note }); setOpen(null); reload(); } catch (e) { alert(getErrorMessage(e)); } finally { setBusy(false); }
  };
  const f = open?.form;
  const FILES: [string, string][] = [['idFront', 'ID - front'], ['idBack', 'ID - back'], ['selfie', 'Selfie holding ID close to the face'], ['proofOfAddress', 'Proof of address']];
  return (
    <div>
      <h1 className="page-title">Identity verifications (KYC)</h1>
      <p className="page-subtitle">In-app submissions wait here for review: check the name, date of birth and ID number against the photos, and that the selfie matches the ID. Didit checks are decided automatically.</p>
      <div className="toolbar">{[['', 'All submitted'], ['In Review', 'To review'], ['Approved', 'Approved'], ['Declined', 'Declined'], ['none', 'Not submitted yet']].map(([k, l]) => <button key={l} className={k === status ? '' : 'outline'} onClick={() => setStatus(k)}>{l}</button>)}<input placeholder="Search name or email" value={q} onChange={(e) => setQ(e.target.value)} />
        {status === 'none' && items.length > 0 && <button disabled={busy} onClick={() => remind(q ? { userIds: items.map((k) => k.user?.id) } : { all: true }, q ? `the ${items.length} people shown` : 'everyone who hasn\'t verified')}>🔔 Remind {q ? 'these' : 'all'}</button>}</div>
      <p className="page-subtitle">{items.length} shown</p>
      {error && <div className="error-text">{error}</div>}
      <div className="card" style={{ padding: 0, overflowX: 'auto' }}>
        <table><thead><tr><th>When</th><th>User</th><th>Role</th><th>Method</th><th>Document</th><th>Name on ID</th><th>Status</th><th></th></tr></thead>
          <tbody>{items.map((k) => <tr key={k.id}><td>{fmt(k.createdAt)}</td><td>{k.user?.name}<br /><small>{k.user?.email}</small></td><td>{k.user?.role}</td><td>{k.provider === 'manual' ? 'Form + documents' : k.provider ? 'Didit' : '—'}</td><td>{k.documentType} {k.documentCountry}</td><td>{k.fullName}</td><td><Status text={k.status} />{k.remindedAt && <><br /><small>Reminded {fmt(k.remindedAt)}</small></>}</td>
            <td>{k.user && (k.status === 'Not submitted' || k.status === 'Declined') && <button className="outline" disabled={busy} onClick={() => remind({ userIds: [k.user.id] }, k.user.name)}>🔔 Remind</button>}{k.provider !== 'manual' && k.user && <Link to={'/users?q=' + encodeURIComponent(k.user.email || '')}>Account</Link>}{k.provider && <button className={k.status === 'In Review' && k.provider === 'manual' ? '' : 'outline'} onClick={() => show(k.id)}>{k.status === 'In Review' && k.provider === 'manual' ? 'Review' : 'View files'}</button>}</td></tr>)}</tbody></table>
        {!items.length && <div className="empty-state" style={{ padding: 20 }}>Nothing here.</div>}
      </div>
      {open && (
        <div className="modal-backdrop" onClick={() => setOpen(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 820 }}>
            <h3>{open.user?.name} <small style={{ fontWeight: 400 }}>{open.user?.email} • {open.user?.role}</small></h3>
            {f ? (
              <>
                <table><tbody>
                  {[['Full name', f.fullName], ['Date of birth', f.dateOfBirth], ['Sex', f.gender], ['Phone', f.phone], ['Address', [f.address, f.city, f.lga, f.state].filter(Boolean).join(', ')], ['ID', `${open.documentType} • ${f.idNumber}`], ['ID expiry', f.idExpiry]].filter(([, v]) => v).map(([k, v]) => <tr key={k}><td style={{ width: 140, color: 'var(--text-secondary)' }}>{k}</td><td><b>{v}</b></td></tr>)}
                </tbody></table>
                <div className="kyc-files">{FILES.filter(([k]) => f.files?.[k]).map(([k, l]) => (
                  <a key={k} href={f.files[k]} target="_blank" rel="noreferrer" className="kyc-file">
                    {/\.pdf($|\?)/i.test(f.files[k]) ? <div className="kyc-pdf">📄 PDF</div> : <img src={f.files[k]} alt={l} />}<span>{l}</span>
                  </a>))}
                </div>
              </>
            ) : (
              <>
                <table><tbody>{[['Method', 'Didit (automatic)'], ['Status', open.status], ['Name on ID', open.fullName], ['Date of birth', open.dateOfBirth], ['Document', `${open.documentType || ''} ${open.documentCountry || ''}`], ['Number ends', open.documentLast4]].map(([l, v]) => <tr key={l}><th style={{ textAlign: 'left' }}>{l}</th><td>{v || '—'}</td></tr>)}</tbody></table>
                <div className="kyc-files">{Object.entries(open.files || {}).map(([l, u]: any) => (
                  <a key={l} href={u} target="_blank" rel="noreferrer" className="kyc-file">
                    {/\.(mp4|webm|mov)($|\?)/i.test(u) || /video/i.test(l) ? <div className="kyc-pdf">🎥 Video</div> : /\.pdf($|\?)/i.test(u) ? <div className="kyc-pdf">📄 PDF</div> : <img src={u} alt={l} />}<span>{l}</span>
                  </a>))}</div>
                {!Object.keys(open.files || {}).length && <p className="page-subtitle">No photos are stored for this check yet (Didit keeps them; they appear here once Didit sends the decision).</p>}
              </>
            )}
            {open.status === 'In Review' ? (
              <>
                <label style={{ display: 'block', marginTop: 10, fontSize: 13 }}>Note to the person (required when declining)<textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} style={{ width: '100%' }} placeholder='e.g. "The ID photo is blurry - please retake it in good light"' /></label>
                <div className="toolbar"><button disabled={busy} onClick={() => decide('APPROVED')}>✓ Approve identity</button><button className="danger" disabled={busy} onClick={() => decide('DECLINED')}>Decline</button><button className="outline" onClick={() => setOpen(null)}>Close</button></div>
              </>
            ) : <div className="toolbar"><span className="page-subtitle">Decided: {open.status}</span><button className="outline" onClick={() => setOpen(null)}>Close</button></div>}
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
export function CampaignsPage() {
  const [status, setStatus] = useState('PENDING_REVIEW');
  const { items, error, reload } = useList<any>('/admin-ops/campaigns?status=' + status);
  const decide = async (id: string, s: string) => { try { await api.post('/admin-ops/campaigns/' + id, { status: s }); reload(); } catch (e) { alert(getErrorMessage(e)); } };
  return (
    <div>
      <h1 className="page-title">Donation campaigns</h1>
      <p className="page-subtitle">Verify the story, beneficiary and hospital before a campaign goes live. Donations are paid straight to the partner NGO (or the hospital), never to N-Health.</p>
      <DonationPartnerCard />
      <CoinDonations />
      <PendingDonations />
      <FundUse />
      <QuestsCard />
      <div className="toolbar">{[['PENDING_REVIEW', 'To review'], ['BIDDING', 'Taking offers'], ['VOTING', 'Voting'], ['ACTIVE', 'Live'], ['COMPLETED', 'Funded'], ['REJECTED', 'Rejected'], ['CLOSED', 'Closed']].map(([s, l]) => <button key={s} className={s === status ? '' : 'outline'} onClick={() => setStatus(s)}>{l}</button>)}</div>
      {error && <div className="error-text">{error}</div>}
      {items.length === 0 ? <div className="card empty-state">Nothing here.</div> : items.map((c) => (
        <div className="card" key={c.id}>
          <h3 style={{ margin: 0 }}>{c.title} <span className="badge badge-role">{c.tender ? 'TREATMENT REQUEST' : c.type}</span> {c.urgency !== 'NORMAL' && <span className="badge badge-inactive">{c.urgency}</span>}</h3>
          {c.tender && <div style={{ fontSize: 13 }}>Treatment: <b>{c.condition || '—'}</b> · Specialist: {c.specialty || 'any'}{c.biddingEndsAt && status === 'BIDDING' ? ' · Offers close ' + new Date(c.biddingEndsAt).toLocaleString() : ''}{c.votingEndsAt && status === 'VOTING' ? ' · Voting closes ' + new Date(c.votingEndsAt).toLocaleString() : ''}</div>}
          <p style={{ whiteSpace: 'pre-wrap' }}>{c.description}</p>
          <div style={{ fontSize: 13 }}>Organizer: {c.organizer?.name} ({c.organizer?.email}, {c.organizer?.phone}) · KYC {c.organizer?.kycStatus}</div>
          <div style={{ fontSize: 13 }}>Beneficiary: {c.beneficiaryName || '—'} · Location: {c.location || '—'} · Goal: {naira(c.goalAmount)} · Raised: {naira(c.raisedAmount)} · Needs: {c.bloodType || c.organ || '—'} x{c.unitsNeeded || '—'}</div>
          <div className="row-actions" style={{ marginTop: 10 }}>
            {status !== 'ACTIVE' && !['BIDDING', 'VOTING'].includes(status) && <button onClick={() => decide(c.id, 'ACTIVE')}>{c.tender && status === 'PENDING_REVIEW' ? 'Approve & send to doctors and hospitals' : 'Approve & publish'}</button>}
            {status === 'PENDING_REVIEW' && <button className="outline" onClick={() => decide(c.id, 'REJECTED')}>Reject</button>}
            {['ACTIVE', 'BIDDING', 'VOTING'].includes(status) && <button className="outline" onClick={() => decide(c.id, 'CLOSED')}>Close</button>}
          </div>
          {c.tender && ['BIDDING', 'VOTING', 'ACTIVE', 'COMPLETED'].includes(status) && <CaseBids id={c.id} status={status} onChange={reload} />}
        </div>
      ))}
    </div>
  );
}

/** The registered NGO that receives all money donations directly (super admins edit it). */
function DonationPartnerCard() {
  const [p, setP] = useState<any>(null);
  const [msg, setMsg] = useState('');
  const [banks, setBanks] = useState<{ code: string; name: string }[]>([]);
  useEffect(() => { api.get('/admin-ops/donation-partner').then((r) => setP(r.data)).catch((e) => setMsg(getErrorMessage(e))); api.get('/admin-ops/banks').then((r) => setBanks(r.data || [])).catch(() => null); }, []);
  if (!p) return msg ? <div className="error-text">{msg}</div> : null;
  const f = (k: string, label: string, ph = '') => <label className="field" key={k}>{label}<input value={p[k] || ''} placeholder={ph} onChange={(e) => setP({ ...p, [k]: e.target.value })} /></label>;
  const save = async () => { setMsg('Checking the account with the bank…'); try { const r = (await api.put('/admin-ops/donation-partner', p)).data; setP(r); setMsg(r.verified ? `Saved ✓ The bank confirmed "${r.accountName}"${r.paystackSubaccount || r.flutterwaveSubaccount ? ' and card donations now go straight to it' : ''}.` : 'Saved ✓'); } catch (e) { setMsg(getErrorMessage(e)); } };
  return (
    <div className="card">
      <h3 style={{ marginTop: 0 }}>Donation partner (registered NGO)</h3>
      <p className="page-subtitle">When switched on, every money donation goes straight into this NGO's account: by card (the split to its account is set up automatically when you save) or by bank transfer, which you confirm below from the NGO's statement. The bank must confirm the account is in the NGO's name.</p>
      <label className="field" style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}><input type="checkbox" checked={!!p.enabled} onChange={(e) => setP({ ...p, enabled: e.target.checked })} style={{ width: 'auto' }} /> Send all donations to this NGO</label>
      <div className="mk-form">
        {f('name', 'NGO name')}{f('regNumber', 'CAC registration (IT) number', 'IT-123456')}{f('email', 'Contact email')}{f('website', 'Website')}
        {banks.length ? <label className="field">Bank<select value={p.bankCode || ''} onChange={(e) => setP({ ...p, bankCode: e.target.value, bankName: banks.find((b) => b.code === e.target.value)?.name || '' })}><option value="">Choose…</option>{banks.map((b) => <option key={b.code} value={b.code}>{b.name}</option>)}</select></label> : f('bankName', 'Bank')}
        {f('accountNumber', 'Account number')}
        <label className="field">Account name (from the bank){' '}<input value={p.accountName || ''} readOnly={banks.length > 0} onChange={(e) => setP({ ...p, accountName: e.target.value })} />{p.verified ? <small>✅ Confirmed by the bank</small> : null}</label>
        <label className="field">Card split{' '}<input readOnly value={p.paystackSubaccount || p.flutterwaveSubaccount ? `⚡ Connected (${[p.paystackSubaccount, p.flutterwaveSubaccount].filter(Boolean).join(', ')})` : 'Not connected yet'} /></label>
      </div>
      <div className="row-actions"><button onClick={save}>Save</button> <span>{msg}</span></div>
    </div>
  );
}

/** Coins patients donated to the NGO: N-Health pays their value to the NGO each month from its own funds. */
function CoinDonations() {
  const [r, setR] = useState<any>(null);
  useEffect(() => { api.get('/admin-ops/coin-donations').then((x) => setR(x.data)).catch(() => null); }, []);
  if (!r?.months?.length) return null;
  return (
    <div className="card" style={{ padding: 0 }}>
      <h3 style={{ margin: 12 }}>Coin donations to pay {r.ngo || 'the NGO'}</h3>
      <table><thead><tr><th>Month</th><th>Donations</th><th>Coins</th><th>N-Health pays the NGO</th></tr></thead>
        <tbody>{r.months.map((m: any) => <tr key={m.month}><td>{m.month}</td><td>{m.donations}</td><td>{Math.round(m.coins).toLocaleString()}</td><td>{naira(m.naira)}</td></tr>)}</tbody></table>
    </div>
  );
}

/** Health quests: coins per quest, the daily limit, on/off (super admins edit). */
function QuestsCard() {
  const [q, setQ] = useState<any>(null);
  const [msg, setMsg] = useState('');
  useEffect(() => { api.get('/admin-ops/quests').then((r) => setQ(r.data)).catch((e) => setMsg(getErrorMessage(e))); }, []);
  if (!q) return msg ? <div className="error-text">{msg}</div> : null;
  const save = async () => { setMsg('Saving…'); try { const r = await api.put('/admin-ops/quests', q); setQ({ ...q, ...r.data }); setMsg('Saved ✓'); } catch (e) { setMsg(getErrorMessage(e)); } };
  return (
    <div className="card">
      <h3 style={{ marginTop: 0 }}>Health quests (how patients earn reward coins)</h3>
      <p className="page-subtitle">Coins are never sold. Patients earn them for these actions (like Muslim Pro's Quests), then use them towards care or donate them to the NGO. Each coin used costs N-Health ₦{q.coinValue}. Set a quest to 0 to switch it off.</p>
      <label className="field" style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}><input type="checkbox" checked={!!q.enabled} onChange={(e) => setQ({ ...q, enabled: e.target.checked })} style={{ width: 'auto' }} /> Quests switched on</label>
      <label className="field">Most coins one person can earn from quests per day<input type="number" min={0} value={q.dailyCap} onChange={(e) => setQ({ ...q, dailyCap: e.target.value })} /></label>
      <div className="mk-form">
        {q.quests.map((d: any) => <label className="field" key={d.key}>{d.icon} {d.title} ({d.repeat === 'daily' ? 'daily' : d.repeat === 'each' ? 'each time' : 'once'})<input type="number" min={0} value={q.coins[d.key]} onChange={(e) => setQ({ ...q, coins: { ...q.coins, [d.key]: e.target.value } })} /></label>)}
      </div>
      <div className="row-actions"><button onClick={save}>Save</button> <span>{msg}</span></div>
    </div>
  );
}

/** Offers on a treatment request: admins see who offered and the votes, and can move the case on. */
function CaseBids({ id, status, onChange }: { id: string; status: string; onChange: () => void }) {
  const { items, reload } = useList<any>('/admin-ops/campaigns/' + id + '/bids');
  const advance = async (to: string, bidId?: string) => {
    if (to === 'AWARD' && !window.confirm('Choose this care team now? Normally the vote decides.')) return;
    try { await api.post('/admin-ops/campaigns/' + id + '/advance', { to, bidId }); reload(); onChange(); } catch (e) { alert(getErrorMessage(e)); }
  };
  return (
    <div style={{ marginTop: 10 }}>
      <b>Offers ({items.length})</b>
      {items.length > 0 && <table><thead><tr><th>Provider</th><th>Cost</th><th>Success</th><th>Cases</th><th>Years</th><th>Votes</th><th>Status</th><th /></tr></thead>
        <tbody>{items.map((b) => <tr key={b.id} title={b.plan}><td>{b.bidder}<div style={{ fontSize: 11, color: '#666' }}>{b.email}</div></td><td>{naira(b.amount)}</td><td>{b.successRate ?? '—'}%</td><td>{b.casesDone ?? '—'}</td><td>{b.yearsExperience}</td><td>{b.votes}</td><td>{b.status}</td>
          <td>{['BIDDING', 'VOTING'].includes(status) && b.status === 'SUBMITTED' && <button className="outline" onClick={() => advance('AWARD', b.id)}>Choose</button>}</td></tr>)}</tbody></table>}
      <div className="row-actions" style={{ marginTop: 6 }}>
        {status === 'BIDDING' && <button className="outline" onClick={() => advance('VOTING')}>Close offers & start voting now</button>}
        {status === 'VOTING' && <button className="outline" onClick={() => advance('AWARD')}>Close voting now (winner by votes)</button>}
      </div>
    </div>
  );
}

/** What the partner NGO paid for: each payout is matched to donations and every donor is told. */
function FundUse() {
  const [data, setData] = useState<any>({ funds: [], recent: [] });
  const [f, setF] = useState<any>({ campaignId: '', caseId: '', amount: '', payee: '', purpose: '', reference: '' });
  const [msg, setMsg] = useState('');
  const load = useCallback(() => { api.get('/admin-ops/disbursements').then((r) => setData(r.data)).catch((e) => setMsg(getErrorMessage(e))); }, []);
  useEffect(load, [load]);
  const src = data.funds.find((x: any) => x.id === f.campaignId);
  const save = async () => {
    setMsg('');
    try {
      const r = await api.post('/admin-ops/disbursements', { ...f, caseId: f.caseId || undefined, amount: Number(f.amount) });
      setMsg(`Recorded. ${r.data.donorsAlerted} donor(s) told what their money paid for.`);
      setF({ campaignId: f.campaignId, caseId: '', amount: '', payee: '', purpose: '', reference: '' }); load();
    } catch (e) { setMsg(getErrorMessage(e)); }
  };
  return (
    <div className="card">
      <h3 style={{ marginTop: 0 }}>Fund use (what donations paid for)</h3>
      <p style={{ fontSize: 13, marginTop: 0 }}>When the NGO pays a hospital or buys care from the general health care fund or a campaign, record it here. The payout is matched to donations (oldest first) and each donor gets an alert saying what their money paid for.</p>
      <div className="mk-form">
        <label className="field">Paid from<select value={f.campaignId} onChange={(e) => setF({ ...f, campaignId: e.target.value })}><option value="">Choose…</option>
          {data.funds.map((x: any) => <option key={x.id} value={x.id}>{x.type === 'GENERAL' ? '💚 ' : ''}{x.title} — {naira(x.available)} left</option>)}</select></label>
        {src?.type === 'GENERAL' && <label className="field">Sponsoring a treatment request (optional)<select value={f.caseId} onChange={(e) => setF({ ...f, caseId: e.target.value })}><option value="">— none —</option>
          {data.funds.filter((x: any) => x.type !== 'GENERAL' && x.status === 'ACTIVE').map((x: any) => <option key={x.id} value={x.id}>{x.title} ({naira(x.raisedAmount)} of {naira(x.goalAmount)})</option>)}</select></label>}
        <label className="field">Amount (₦)<input type="number" min={1} value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></label>
        <label className="field">Paid to<input value={f.payee} placeholder="e.g. Unity Hospital, Kano" onChange={(e) => setF({ ...f, payee: e.target.value })} /></label>
        <label className="field">What it paid for (donors see this)<input value={f.purpose} placeholder="e.g. Musa's heart valve surgery" onChange={(e) => setF({ ...f, purpose: e.target.value })} /></label>
        <label className="field">Bank/transfer reference (internal)<input value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} /></label>
      </div>
      <div className="row-actions"><button onClick={save} disabled={!f.campaignId || !f.amount || !f.payee || !f.purpose}>Record payout & alert donors</button> <span>{msg}</span></div>
      {data.recent.length > 0 && <table style={{ marginTop: 10 }}><thead><tr><th>Date</th><th>From</th><th>Amount</th><th>Paid to</th><th>For</th><th>Donors</th></tr></thead>
        <tbody>{data.recent.map((d: any) => <tr key={d.id}><td>{new Date(d.createdAt).toLocaleDateString()}</td><td>{d.campaign?.title}</td><td>{naira(d.amount)}</td><td>{d.payee}</td><td>{d.purpose}</td><td>{d._count?.allocations}</td></tr>)}</tbody></table>}
    </div>
  );
}

/** Bank-transfer donations waiting to be matched against the receiver's statement. */
function PendingDonations() {
  const { items, reload } = useList<any>('/admin-ops/donations/pending');
  const [showTries, setShowTries] = useState(false);
  const act = async (id: string, path: string, ask?: string) => {
    if (ask && !window.confirm(ask)) return;
    try { await api.post(path.replace(':id', id)); reload(); } catch (e) { alert(getErrorMessage(e)); }
  };
  const sent = items.filter((d) => d.transferSentAt), tries = items.filter((d) => !d.transferSentAt);
  if (!items.length) return null;
  const table = (rows: any[], tried: boolean) => (
    <table><thead><tr><th>Reference</th><th>Amount</th><th>Campaign</th><th>Donor</th><th>{tried ? 'Started' : 'Sent'}</th><th /></tr></thead>
      <tbody>{rows.map((d) => <tr key={d.id}><td>{d.reference}</td><td>{naira(d.amount)}</td><td>{d.campaign}</td><td>{d.patient?.user?.name}</td><td>{new Date(d.transferSentAt || d.createdAt).toLocaleString()}</td>
        <td style={{ whiteSpace: 'nowrap' }}><button onClick={() => act(d.id, '/donations/:id/received', 'Confirm this money reached the account? The donor is thanked and it counts towards the campaign.')}>Received</button>{' '}
          <button className="outline" onClick={() => act(d.id, '/admin-ops/donations/:id/discard', tried ? 'Remove this unpaid attempt?' : 'Mark as not received? The donor is told we could not find the transfer.')}>{tried ? 'Remove' : 'Not received'}</button></td></tr>)}</tbody></table>
  );
  return (
    <div className="card" style={{ padding: 0 }}>
      <h3 style={{ margin: 12 }}>Bank transfers to confirm ({sent.length})</h3>
      <p style={{ margin: '0 12px 8px', fontSize: 13 }}>The donor tapped "I've sent it". Match the reference on the account statement, then confirm. Card payments confirm themselves.</p>
      {sent.length ? table(sent, false) : <p style={{ margin: '0 12px 12px', fontSize: 13 }}>None waiting.</p>}
      {tries.length > 0 && <div style={{ margin: 12 }}>
        <button className="outline" onClick={() => setShowTries(!showTries)}>{showTries ? 'Hide' : 'Show'} {tries.length} unpaid attempt{tries.length === 1 ? '' : 's'}</button>
        <p style={{ fontSize: 12, margin: '6px 0' }}>Started a donation but never paid by card or said they sent a transfer (e.g. closed the payment window). Confirm only if the money shows on the statement; otherwise remove.</p>
        {showTries && table(tries, true)}
      </div>}
    </div>
  );
}

// ---------------------------------------------------------------------------
export function PayoutsPage() {
  const { items, error } = useList<any>('/admin-ops/payouts');
  return (
    <div>
      <h1 className="page-title">Provider payouts</h1>
      <p className="page-subtitle">What N-Health owes providers for services patients paid with reward coins. Card payments settle straight to providers' banks; escrow payments settle through PayScrow.</p>
      {error && <div className="error-text">{error}</div>}
      <div className="card" style={{ padding: 0 }}>
        <table><thead><tr><th>Provider</th><th>Role</th><th>Payments</th><th>Amount</th><th>Bank account</th></tr></thead>
          <tbody>{items.map((p, i) => <tr key={i}><td>{p.provider?.name}</td><td>{p.provider?.role}</td><td>{p.payments}</td><td>{naira(p.amount)}</td><td>{p.provider?.bankAccounts?.[0] ? `${p.provider.bankAccounts[0].bankName} · ${p.provider.bankAccounts[0].accountNumber} · ${p.provider.bankAccounts[0].accountName}` : <span className="error-text">No bank account</span>}</td></tr>)}</tbody></table>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
export function TicketsPage() {
  const [status, setStatus] = useState('open');
  const { items, error, reload } = useList<any>('/admin-ops/tickets?status=' + status);
  const [open, setOpen] = useState<any | null>(null);
  useEffect(() => { const t = setInterval(reload, 15000); return () => clearInterval(t); }, [reload]);
  const load = useCallback(async () => (await api.get('/admin-ops/tickets/' + open?.id + '/messages')).data.messages, [open]);
  return (
    <div>
      <h1 className="page-title">Support: chats & tickets</h1>
      <p className="page-subtitle">Live chats from the help bubble (members and visitors) and support tickets. Your reply appears in their chat and is emailed to them.</p>
      <div className="toolbar">{['open', 'answered', 'closed'].map((s) => <button key={s} className={s === status ? '' : 'outline'} onClick={() => setStatus(s)}>{s}</button>)}</div>
      {error && <div className="error-text">{error}</div>}
      {items.length === 0 ? <div className="card empty-state">Nothing here.</div> : items.map((t) => (
        <div className="card" key={t.id}>
          <h3 style={{ margin: 0 }}>{t.subject} <span className="badge badge-role">{t.channel === 'chat' ? '💬 chat' : t.category}</span> {!t.userId && <span className="badge">visitor</span>} {t.priority === 'high' && <span className="badge badge-inactive">URGENT</span>} {t.dueAt && <span className="badge badge-inactive">🔒 privacy · resolve by {new Date(t.dueAt).toLocaleDateString()}</span>}</h3>
          <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>{t.userName} · {t.userEmail} · last activity {fmt(t.lastMessageAt || t.repliedAt || t.createdAt)}</div>
          <p style={{ whiteSpace: 'pre-wrap' }}>{t.message}</p>
          <div className="row-actions"><button onClick={() => setOpen(t)}>{t.channel === 'chat' ? 'Open chat' : 'Open & reply'}</button></div>
        </div>
      ))}
      {open && <ThreadModal title={open.subject} sub={`${open.userName} · ${open.userEmail}`} load={load}
        send={async (reply, _c, close) => { await api.post('/admin-ops/tickets/' + open.id + '/reply', { reply, close }); if (close) { setOpen(null); reload(); } }}
        onClose={() => { setOpen(null); reload(); }} />}
    </div>
  );
}

// ---------------------------------------------------------------------------
const CATALOG_FIELDS: Record<string, string[]> = {
  'insurance-plans': ['name', 'provider', 'type', 'monthlyPremium', 'description'],
  'donation-centers': ['name', 'type', 'address', 'city', 'state', 'country', 'phone', 'hours'],
  articles: ['slug', 'title', 'category', 'summary', 'body', 'imageUrl'],
};
export function CatalogPage() {
  const [kind, setKind] = useState('insurance-plans');
  const { items, error, reload } = useList<any>('/admin-ops/catalog/' + kind);
  const [edit, setEdit] = useState<any | null>(null);
  const save = async () => {
    try {
      const body = { ...edit };
      if (kind === 'insurance-plans' && typeof body.coverage === 'string') body.coverage = body.coverage.split(',').map((s: string) => s.trim()).filter(Boolean);
      if (kind === 'insurance-plans' && !body.coverage) body.coverage = [];
      await api.post('/admin-ops/catalog/' + kind, body); setEdit(null); reload();
    } catch (e) { alert(getErrorMessage(e)); }
  };
  const remove = async (id: string) => { if (window.confirm('Delete?')) { await api.delete(`/admin-ops/catalog/${kind}/${id}`).catch((e) => alert(getErrorMessage(e))); reload(); } };
  const fields = CATALOG_FIELDS[kind].concat(kind === 'insurance-plans' ? ['coverage'] : []);
  return (
    <div>
      {kind === 'insurance-plans' && <BrokerCard />}
      <h1 className="page-title">Catalogs</h1>
      <p className="page-subtitle">Reference data shown in the app.</p>
      <div className="toolbar">{Object.keys(CATALOG_FIELDS).map((k) => <button key={k} className={k === kind ? '' : 'outline'} onClick={() => { setKind(k); setEdit(null); }}>{k}</button>)}<button onClick={() => setEdit({})}>+ New</button></div>
      {error && <div className="error-text">{error}</div>}
      {edit && (
        <div className="card">
          {fields.map((f) => (
            <div className="field" key={f}><label>{f}</label>
              {f === 'body' || f === 'description' ? <textarea rows={4} value={edit[f] ?? ''} onChange={(e) => setEdit({ ...edit, [f]: e.target.value })} />
                : <input value={Array.isArray(edit[f]) ? edit[f].join(', ') : edit[f] ?? ''} onChange={(e) => setEdit({ ...edit, [f]: e.target.value })} />}
            </div>
          ))}
          <div className="row-actions"><button onClick={save}>Save</button><button className="outline" onClick={() => setEdit(null)}>Cancel</button></div>
        </div>
      )}
      <div className="card" style={{ padding: 0 }}>
        <table><thead><tr>{CATALOG_FIELDS[kind].slice(0, 4).map((f) => <th key={f}>{f}</th>)}<th /></tr></thead>
          <tbody>{items.map((it) => <tr key={it.id}>{CATALOG_FIELDS[kind].slice(0, 4).map((f) => <td key={f}>{String(it[f] ?? '')}</td>)}<td className="row-actions"><button className="outline" onClick={() => setEdit(it)}>Edit</button><button className="outline" onClick={() => remove(it.id)}>Delete</button></td></tr>)}</tbody></table>
      </div>
      <div className="card">
        <h3>Display exchange rates</h3>
        <p className="page-subtitle">Units of a currency per ₦1 (e.g. USD 0.00065).</p>
        <RateForm />
      </div>
    </div>
  );
}
function RateForm() {
  const [code, setCode] = useState('USD');
  const [rate, setRate] = useState('');
  return (
    <div className="toolbar">
      <input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} style={{ width: 80 }} />
      <input value={rate} onChange={(e) => setRate(e.target.value)} placeholder="perNgn" />
      <button onClick={() => api.post('/admin-ops/rates', { code, perNgn: Number(rate) }).then(() => alert('Saved')).catch((e) => alert(getErrorMessage(e)))}>Save rate</button>
    </div>
  );
}

/** Payout accounts whose bank name differs from the provider's names: contact the provider, then approve or decline. */
export function BankChecksPage() {
  const [status, setStatus] = useState('PENDING');
  const { items, error, reload } = useList<any>('/admin-ops/bank-reviews?status=' + status);
  const [msg, setMsg] = useState('');
  const act = async (b: any, approve: boolean) => {
    const note = window.prompt(approve ? 'Note (optional): how you confirmed it' : 'Reason (sent to the provider)') ?? null;
    if (note === null || (!approve && !note.trim())) return;
    try { const r = (await api.post(`/admin-ops/bank-reviews/${b.id}`, { approve, note })).data; setMsg(approve ? `Approved ✓${r.direct ? ' Card payments now go straight to this account.' : ''}` : 'Declined; the provider was told.'); reload(); } catch (e) { setMsg(getErrorMessage(e)); }
  };
  const contact = async (b: any) => {
    const message = window.prompt(`Message to ${b.provider.name} (in-app, email and WhatsApp)`, `Hello ${b.provider.name}, the bank account you added (${b.bankName} ••${b.accountNumber.slice(-4)}) is in the name "${b.bankSaysName}", which is different from your name on N-Health. Please reply with how this account is linked to you (for example your business registration) so we can approve it.`);
    if (!message) return;
    try { const r = (await api.post(`/admin-ops/verifications/${b.provider.id}/contact`, { message })).data; setMsg('Sent by ' + r.sent.join(', ')); } catch (e) { setMsg(getErrorMessage(e)); }
  };
  return (
    <div>
      <h1 className="page-title">Bank account checks</h1>
      <p className="page-subtitle">The bank confirmed these accounts, but the name on them differs from the provider's name, ID or business name. No card payment goes to them until you approve. Contact the provider, then approve or decline.</p>
      <div className="row-actions">{[['PENDING', 'To check'], ['APPROVED', 'Approved'], ['DECLINED', 'Declined']].map(([k, l]) => <button key={k} className={status === k ? '' : 'secondary'} onClick={() => setStatus(k)}>{l}</button>)} <span>{msg}</span></div>
      {error && <div className="error-text">{error}</div>}
      <div className="card" style={{ padding: 0, overflowX: 'auto' }}>
        <table><thead><tr><th>Provider</th><th>Names on N-Health</th><th>Bank says</th><th>Account</th><th>Saved</th><th></th></tr></thead>
          <tbody>{items.length ? items.map((b) => <tr key={b.id}>
            <td><Link to={`/users/${b.provider.id}`}>{b.provider.name}</Link><div className="muted small">{b.provider.role}{b.provider.phone ? ' · ' + b.provider.phone : ''}</div></td>
            <td>{b.provider.knownNames.join(' · ')}</td>
            <td><b>{b.bankSaysName}</b></td>
            <td>{b.bankName} · {b.accountNumber}</td>
            <td>{new Date(b.savedAt).toLocaleDateString()}{b.note ? <div className="muted small">{b.note}</div> : null}</td>
            <td style={{ whiteSpace: 'nowrap' }}>{status === 'PENDING' ? <><button className="secondary" onClick={() => contact(b)}>Contact</button> <button onClick={() => act(b, true)}>Approve</button> <button className="danger" onClick={() => act(b, false)}>Decline</button></> : null}</td>
          </tr>) : <tr><td colSpan={6} className="muted">Nothing here</td></tr>}</tbody></table>
      </div>
    </div>
  );
}

/** Cash jobs patients disputed, and providers whose cash jobs look like they dodge commission. */
export function CashChecksPage() {
  const [tab, setTab] = useState('OPEN');
  const disputes = useList<any>('/admin-ops/cash-checks?status=' + (tab === 'RISK' || tab === 'NOSHOW' ? 'OPEN' : tab));
  const risk = useList<any>('/admin-ops/cash-risk');
  const noShows = useList<any>('/admin-ops/no-shows');
  const decideNoShow = async (d: any, fee: boolean) => {
    const note = window.prompt(fee ? 'Note: why the no-show fee applies' : 'Note: why the patient gets a full refund (the provider is charged the booking fee)') ?? null;
    if (note === null) return;
    try { await api.post(`/admin-ops/no-shows/${d.id}`, { fee, note }); setMsg(fee ? 'No-show fee applied ✓' : 'Refunded in full ✓'); noShows.reload(); } catch (e) { setMsg(getErrorMessage(e)); }
  };
  const [msg, setMsg] = useState('');
  const decide = async (d: any, charge: boolean) => {
    const note = window.prompt(charge ? 'Note: why the commission is charged' : 'Note: why it is closed without commission') ?? null;
    if (note === null) return;
    try { await api.post(`/admin-ops/cash-checks/${d.id}`, { charge, note }); setMsg(charge ? 'Commission charged ✓' : 'Closed ✓'); disputes.reload(); risk.reload(); } catch (e) { setMsg(getErrorMessage(e)); }
  };
  const contact = async (u: any, about: string) => {
    const message = window.prompt(`Message to ${u.name} (in-app, email and WhatsApp)`, about);
    if (!message) return;
    try { const r = (await api.post(`/admin-ops/verifications/${u.id}/contact`, { message })).data; setMsg('Sent by ' + r.sent.join(', ')); } catch (e) { setMsg(getErrorMessage(e)); }
  };
  return (
    <div>
      <h1 className="page-title">Cash checks</h1>
      <p className="page-subtitle">Patients are asked whether they paid for each cash job. "Yes" charges the commission even if the provider never recorded it; cash jobs nobody confirms, cancels or reports as a no-show are charged 48h after the service. Disagreements land here.</p>
      <div className="row-actions">{[['OPEN', 'To decide'], ['NOSHOW', `Disputed no-shows${noShows.items.length ? ' (' + noShows.items.length + ')' : ''}`], ['RISK', 'Providers to watch'], ['CHARGED', 'Charged'], ['CLOSED', 'Closed']].map(([k, l]) => <button key={k} className={tab === k ? '' : 'secondary'} onClick={() => setTab(k)}>{l}</button>)} <span>{msg}</span></div>
      {tab === 'NOSHOW' ? (
        <div className="card" style={{ padding: 0, overflowX: 'auto' }}>
          <p className="muted small" style={{ padding: '8px 12px' }}>The provider reported a no-show on a booking with a paid deposit and the patient says they came. "No-show fee" keeps N-Health's booking fee and the agreed share for the provider and refunds the rest. "Refund in full" gives the patient everything back and charges N-Health's booking fee to the provider.</p>
          <table><thead><tr><th>Booking</th><th>Patient</th><th>Provider</th><th>Patient says</th><th></th></tr></thead>
            <tbody>{noShows.items.length ? noShows.items.map((d) => <tr key={d.id}>
              <td>{naira(d.amount)} deposit · {String(d.payableType).replace('_', ' ').toLowerCase()}<div className="muted small">No-show reported {fmt(d.noShowAt)}</div></td>
              <td>{d.patient?.name}<div className="muted small">{d.patient?.phone || ''}</div></td>
              <td>{d.provider ? <Link to={`/users/${d.provider.id}`}>{d.provider.name}</Link> : '—'}<div className="muted small">{d.provider?.phone || ''}</div></td>
              <td>{d.note || <span className="muted">No note</span>}</td>
              <td style={{ whiteSpace: 'nowrap' }}>{d.provider ? <button className="secondary" onClick={() => contact(d.provider, `Hello ${d.provider.name}, the patient ${d.patient?.name} says they did attend the booking you marked as a no-show. Please tell us what happened.`)}>Contact</button> : null} <button onClick={() => decideNoShow(d, true)}>No-show fee</button> <button className="secondary" onClick={() => decideNoShow(d, false)}>Refund in full</button></td>
            </tr>) : <tr><td colSpan={5} className="muted">No disputed no-shows</td></tr>}</tbody></table>
        </div>
      ) : tab === 'RISK' ? (
        <div className="card" style={{ padding: 0, overflowX: 'auto' }}>
          <p className="muted small" style={{ padding: '8px 12px' }}>Last 90 days of cash jobs. "Not recorded" = jobs only the patient confirmed or that were charged by the 48h rule. "Repeat cancels" = patients who cancelled 2+ cash jobs with this provider (a sign the deal moved off N-Health). Flagged providers: contact them, and suspend them from their user page if it continues.</p>
          <table><thead><tr><th>Provider</th><th>Cash jobs</th><th>Recorded by them</th><th>Not recorded</th><th>No-shows</th><th>Patient said not paid</th><th>Repeat cancels</th><th>Score</th><th></th></tr></thead>
            <tbody>{risk.items.length ? risk.items.map((r) => <tr key={r.provider.id} style={r.flagged ? { background: 'rgba(220,38,38,.06)' } : undefined}>
              <td><Link to={`/users/${r.provider.id}`}>{r.provider.name}</Link><div className="muted small">{r.provider.role}{r.provider.requestsPausedAt ? ' · paused (owes commission)' : ''}</div></td>
              <td>{r.jobs}</td><td>{r.recordedByProvider}</td><td>{r.onlyPatientConfirmed + r.autoCharged} ({r.unrecordedPct}%)</td><td>{r.noShows}</td><td>{r.patientSaidNotPaid}</td><td>{r.repeatCancels}</td>
              <td><b>{r.score}</b>{r.flagged ? ' ⚠️' : ''}</td>
              <td><button className="secondary" onClick={() => contact(r.provider, `Hello ${r.provider.name}, several of your cash jobs on N-Health were not recorded in the app (they were confirmed by patients or recorded automatically). Please tap "Received" for every cash payment and "No-show" if a patient doesn't come. Repeated unrecorded jobs can lead to suspension.`)}>Contact</button></td>
            </tr>) : <tr><td colSpan={9} className="muted">No cash jobs to watch</td></tr>}</tbody></table>
        </div>
      ) : (
        <div className="card" style={{ padding: 0, overflowX: 'auto' }}>
          <table><thead><tr><th>Job</th><th>Patient</th><th>Provider</th><th>What happened</th><th></th></tr></thead>
            <tbody>{disputes.items.length ? disputes.items.map((d) => <tr key={d.id}>
              <td>{naira(d.amount)} cash {d.kind}<div className="muted small">{d.service ? new Date(d.service.at).toLocaleString() : fmt(d.createdAt)}</div></td>
              <td>{d.patient?.name}<div className="muted small">{d.patient?.phone || ''}</div></td>
              <td>{d.provider ? <Link to={`/users/${d.provider.id}`}>{d.provider.name}</Link> : '—'}<div className="muted small">{d.provider?.phone || ''}</div></td>
              <td>{d.patientAnswer === 'PAID' ? 'Patient: paid' : d.patientAnswer === 'NOT_PAID' ? 'Patient: did not pay' : 'Patient: no answer'}{d.noShow ? ' · Provider: no-show' : ''}{d.note ? <div className="muted small">{d.note}</div> : null}</td>
              <td style={{ whiteSpace: 'nowrap' }}>{tab === 'OPEN' ? <>{d.provider ? <button className="secondary" onClick={() => contact(d.provider, `Hello ${d.provider.name}, about a cash ${d.kind} of ${naira(d.amount)} with ${d.patient?.name}: please tell us what happened (was it done, and were you paid?).`)}>Contact</button> : null} <button onClick={() => decide(d, true)}>Charge commission</button> <button className="secondary" onClick={() => decide(d, false)}>Close</button></> : null}</td>
            </tr>) : <tr><td colSpan={5} className="muted">Nothing here</td></tr>}</tbody></table>
        </div>
      )}
    </div>
  );
}
