import React, { useCallback, useEffect, useState } from 'react';
import { api, getErrorMessage } from '../api/client';
import { StatTile } from '../components/StatTile';
import { useAuth } from '../context/AuthContext';

const nice = (s: string) => s.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase());
const naira = (n: number) => '₦' + Math.round(n || 0).toLocaleString('en-NG');
const short = (n: number) => (n >= 1e9 ? `₦${(n / 1e9).toFixed(1)}bn` : n >= 1e6 ? `₦${(n / 1e6).toFixed(1)}m` : naira(n));
const when = (d: string) => new Date(d).toLocaleString('en-NG', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const STATUS_LABEL: Record<string, string> = { PENDING: 'Waiting', APPROVED: 'Approved', REJECTED: 'Rejected', QUERIED: 'Queried' };
const STATUS_BADGE: Record<string, string> = { PENDING: 'badge-role', APPROVED: 'badge-active', REJECTED: 'badge-inactive', QUERIED: 'badge-super' };

function identity(c: any) {
  if (c.verifiedBy === 'NONE') return 'Not confirmed';
  if (c.verifiedBy === 'FACE') return c.faceMatch === 'DIDIT_APPROVED' ? `Face match${c.faceScore != null ? ` ${Math.round(c.faceScore)}%` : ''}` : 'Face, checked by eye';
  return c.verifiedBy === 'PHONE_CODE' ? 'Phone code' : 'N-Health card';
}

/** One claim with the decision buttons. */
function ClaimRow({ c, onSaved }: { c: any; onSaved: (u: any) => void }) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState(c.claimNote || '');
  const [err, setErr] = useState('');
  const decide = async (status: string) => {
    setErr('');
    if ((status === 'REJECTED' || status === 'QUERIED') && note.trim().length < 3) { setErr('Write why, so the facility can respond.'); return; }
    try { const r = await api.patch(`/kschma/claims/${c.id}`, { status, note: note.trim() || undefined }); onSaved({ ...c, ...r.data }); setOpen(false); } catch (x) { setErr(getErrorMessage(x)); }
  };
  return (
    <>
      <tr>
        <td style={{ whiteSpace: 'nowrap' }}>{when(c.createdAt)}</td>
        <td><b>{c.patient?.name}</b><div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{c.patient?.kschmaId} · {c.patient?.patientNo}</div></td>
        <td>{c.facility?.name || '–'}<div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{c.facility?.lga}</div></td>
        <td>{nice(c.service)}{c.diagnosis ? <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{c.diagnosis}</div> : null}</td>
        <td style={{ textAlign: 'right' }}>{naira(c.cost)}</td>
        <td>{identity(c)}{c.risks?.length ? <div>{c.risks.map((r: string) => <span key={r} className="badge badge-inactive" style={{ marginRight: 4, marginTop: 4, display: 'inline-block' }}>{r}</span>)}</div> : null}</td>
        <td><span className={`badge ${STATUS_BADGE[c.claimStatus] || ''}`}>{STATUS_LABEL[c.claimStatus] || c.claimStatus}</span></td>
        <td><button className="outline" onClick={() => setOpen(!open)}>{open ? 'Close' : 'Review'}</button></td>
      </tr>
      {open && (
        <tr>
          <td colSpan={8}>
            <div style={{ display: 'flex', gap: 16, alignItems: 'flex-start', flexWrap: 'wrap', padding: '8px 0' }}>
              {c.patient?.facePhoto && <img src={c.patient.facePhoto} alt="" style={{ width: 96, height: 96, objectFit: 'cover', borderRadius: 8 }} />}
              <div style={{ flex: 1, minWidth: 260 }}>
                <div style={{ fontSize: 13, marginBottom: 6 }}>
                  {c.programme ? <>Programme: <b>{nice(c.programme)}</b> · </> : null}
                  Drugs: {Array.isArray(c.drugs) && c.drugs.length ? c.drugs.map((d: any) => `${d.name} x${d.qty}`).join(', ') : 'none recorded'}
                  {c.recordedOffline ? ' · recorded offline' : ''}
                </div>
                <div className="field"><label>Note to the facility</label><input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Needed when you reject or query a claim" /></div>
                {err && <div className="error-text">{err}</div>}
                <div className="row-actions">
                  <button onClick={() => decide('APPROVED')}>Approve</button>
                  <button className="outline" onClick={() => decide('QUERIED')}>Query</button>
                  <button className="outline" style={{ color: '#C5221F', borderColor: '#C5221F' }} onClick={() => decide('REJECTED')}>Reject</button>
                </div>
              </div>
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

function Enrollees({ state }: { state?: string }) {
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<any[] | null>(null);
  const [err, setErr] = useState('');
  const search = async (e: React.FormEvent) => { e.preventDefault(); setErr(''); try { setRows((await api.get('/kschma/enrollees', { params: { q, state } })).data); } catch (x) { setErr(getErrorMessage(x)); } };
  return (
    <div>
      <form onSubmit={search} className="row-actions" style={{ marginBottom: 16, maxWidth: 640 }}>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="KSCHMA number, patient number or name" />
        <button type="submit">Search</button>
      </form>
      {err && <div className="error-text">{err}</div>}
      {rows && (
        <div className="card" style={{ padding: 0 }}>
          <table>
            <thead><tr><th /><th>Enrollee</th><th>LGA</th><th>Recent covered visits</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td style={{ width: 56 }}>{r.facePhoto ? <img src={r.facePhoto} alt="" style={{ width: 44, height: 44, objectFit: 'cover', borderRadius: 6 }} /> : null}</td>
                  <td><b>{r.name}</b><div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{r.kschmaId} · {r.patientNo}</div></td>
                  <td>{r.lga || '–'}</td>
                  <td>{r.visits.length ? r.visits.map((v: any) => <div key={v.id} style={{ fontSize: 13 }}>{when(v.createdAt)} · {nice(v.service)} · {naira(v.cost)} · {STATUS_LABEL[v.claimStatus]}</div>) : <span className="page-subtitle">None</span>}</td>
                </tr>
              ))}
              {!rows.length && <tr><td colSpan={4} className="page-subtitle">No enrollee found.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/** KSCHMA console: review the claims behind covered visits recorded at public facilities, and look up enrollees. */
export function KschmaPage() {
  const { user } = useAuth();
  const isKschma = user?.role === 'KSCHMA';
  const [state, setState] = useState(isKschma ? user?.govState || '' : 'Kano');
  const [days, setDays] = useState(30);
  const [tab, setTab] = useState<'claims' | 'facilities' | 'enrollees'>('claims');
  const [status, setStatus] = useState('PENDING');
  const [risky, setRisky] = useState(false);
  const [q, setQ] = useState('');
  const [ov, setOv] = useState<any>(null);
  const [claims, setClaims] = useState<any[] | null>(null);
  const [err, setErr] = useState('');
  const params = isKschma ? { days } : { days, state };
  const loadOverview = useCallback(() => api.get('/kschma/overview', { params }).then((r) => setOv(r.data)).catch((x) => setErr(getErrorMessage(x))), [days, state]); // eslint-disable-line react-hooks/exhaustive-deps
  const loadClaims = useCallback(() => api.get('/kschma/claims', { params: { ...params, status: status === 'ALL' ? undefined : status, risky: risky ? 1 : undefined, q: q || undefined } }).then((r) => setClaims(r.data)).catch((x) => setErr(getErrorMessage(x))), [days, state, status, risky]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { loadOverview(); }, [loadOverview]);
  useEffect(() => { loadClaims(); }, [loadClaims]);
  const t = ov?.totals || {};
  return (
    <div>
      <h1 className="page-title">KSCHMA claims{ov ? `: ${ov.state} State` : ''}</h1>
      <p className="page-subtitle">Claims for KSCHMA-covered visits recorded by desk officers at public facilities, with how each patient's identity was confirmed.</p>
      <div className="row-actions" style={{ marginBottom: 16, flexWrap: 'wrap' }}>
        {!isKschma && <input value={state} onChange={(e) => setState(e.target.value)} style={{ maxWidth: 180 }} aria-label="State" />}
        <select value={days} onChange={(e) => setDays(Number(e.target.value))} style={{ maxWidth: 180 }}>
          {[7, 30, 90, 365].map((d) => <option key={d} value={d}>Last {d} days</option>)}
        </select>
        <button className="outline" onClick={() => { loadOverview(); loadClaims(); }}>Refresh</button>
      </div>
      {err && <div className="error-text">{err}</div>}
      {ov && (
        <div className="stat-grid">
          <StatTile value={t.PENDING?.count ?? 0} label={`Waiting · ${short(t.PENDING?.value || 0)}`} onClick={() => { setTab('claims'); setStatus('PENDING'); }} />
          <StatTile value={t.APPROVED?.count ?? 0} label={`Approved · ${short(t.APPROVED?.value || 0)}`} onClick={() => { setTab('claims'); setStatus('APPROVED'); }} />
          <StatTile value={t.QUERIED?.count ?? 0} label="Queried" onClick={() => { setTab('claims'); setStatus('QUERIED'); }} />
          <StatTile value={t.REJECTED?.count ?? 0} label={`Rejected · ${short(t.REJECTED?.value || 0)}`} onClick={() => { setTab('claims'); setStatus('REJECTED'); }} />
          <StatTile value={ov.unverified} label="Identity not confirmed" onClick={() => { setTab('claims'); setStatus('ALL'); setRisky(true); }} />
          <StatTile value={ov.enrollees.toLocaleString()} label="Enrollees registered" onClick={() => setTab('enrollees')} />
        </div>
      )}
      <div className="row-actions" role="tablist" style={{ margin: '16px 0' }}>
        {([['claims', 'Claims'], ['facilities', 'By facility'], ['enrollees', 'Enrollees']] as const).map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? '' : 'outline'} onClick={() => setTab(k)}>{l}</button>)}
      </div>
      {tab === 'claims' && (
        <>
          <form className="row-actions" style={{ marginBottom: 12, flexWrap: 'wrap' }} onSubmit={(e) => { e.preventDefault(); loadClaims(); }}>
            <select value={status} onChange={(e) => setStatus(e.target.value)} style={{ maxWidth: 180 }}>
              <option value="PENDING">Waiting for review</option><option value="QUERIED">Queried</option><option value="APPROVED">Approved</option><option value="REJECTED">Rejected</option><option value="ALL">All claims</option>
            </select>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, margin: 0, textTransform: 'none', fontWeight: 500 }}><input type="checkbox" checked={risky} onChange={(e) => setRisky(e.target.checked)} style={{ width: 'auto' }} />Only claims that need a closer look</label>
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="KSCHMA number, patient number or name" style={{ maxWidth: 280 }} />
            <button type="submit" className="outline">Search</button>
          </form>
          <div className="card" style={{ padding: 0, overflowX: 'auto' }}>
            <table>
              <thead><tr><th>When</th><th>Enrollee</th><th>Facility</th><th>Service</th><th style={{ textAlign: 'right' }}>Cost</th><th>Identity</th><th>Status</th><th /></tr></thead>
              <tbody>
                {(claims || []).map((c) => <ClaimRow key={c.id} c={c} onSaved={(u) => { setClaims((xs) => (xs || []).map((x) => (x.id === u.id ? u : x))); loadOverview(); }} />)}
                {claims && !claims.length && <tr><td colSpan={8} className="page-subtitle">No claims here.</td></tr>}
                {!claims && <tr><td colSpan={8}>Loading…</td></tr>}
              </tbody>
            </table>
          </div>
        </>
      )}
      {tab === 'facilities' && ov && (
        <div className="card" style={{ padding: 0 }}>
          <table>
            <thead><tr><th>Facility</th><th>LGA</th><th style={{ textAlign: 'right' }}>Claims</th><th style={{ textAlign: 'right' }}>Value</th><th style={{ textAlign: 'right' }}>Identity not confirmed</th></tr></thead>
            <tbody>
              {ov.facilities.map((f: any) => <tr key={f.id}><td>{f.name}</td><td>{f.lga || '–'}</td><td style={{ textAlign: 'right' }}>{f.claims}</td><td style={{ textAlign: 'right' }}>{naira(f.value)}</td><td style={{ textAlign: 'right' }}>{f.unverified ? <span className="badge badge-inactive">{f.unverified} ({Math.round((f.unverified / f.claims) * 100)}%)</span> : 0}</td></tr>)}
              {!ov.facilities.length && <tr><td colSpan={5} className="page-subtitle">No claims in this period.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
      {tab === 'enrollees' && <Enrollees state={isKschma ? undefined : state} />}
    </div>
  );
}
