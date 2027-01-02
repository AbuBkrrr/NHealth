import React, { useCallback, useEffect, useState } from 'react';
import { api, getErrorMessage } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { StatTile } from '../components/StatTile';

const naira = (n: number) => '₦' + Math.round(n || 0).toLocaleString('en-NG');
const short = (n: number) => { const a = Math.abs(n || 0); return a >= 1e9 ? `₦${(n / 1e9).toFixed(1)}bn` : a >= 1e6 ? `₦${(n / 1e6).toFixed(1)}m` : naira(n); };
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const pct = (n: number | null | undefined) => (n == null ? '–' : `${n}%`);
const nice = (s: string) => s.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase());
const ago = (d?: string | null) => (d ? new Date(d).toLocaleDateString('en-NG', { day: 'numeric', month: 'short' }) : 'Never');

type Tab = 'overview' | 'facilities' | 'drugs' | 'budget' | 'workforce' | 'public' | 'subsidies' | 'emergency' | 'flags';
const TABS: [Tab, string][] = [['overview', 'Overview'], ['facilities', 'Facility performance'], ['drugs', 'Drugs and stock'], ['budget', 'Budget and spending'], ['flags', 'Claims and fraud'], ['workforce', 'Workforce, beds and equipment'], ['public', 'Public health'], ['subsidies', 'Subsidies'], ['emergency', 'Emergency and ambulance']];

/** Horizontal bars for a short ranked list (one measure across items). */
function Bars({ rows, format = (n: number) => n.toLocaleString() }: { rows: { label: string; value: number }[]; format?: (n: number) => string }) {
  if (!rows.length) return <p className="page-subtitle">Nothing recorded yet.</p>;
  const max = Math.max(...rows.map((r) => r.value), 1);
  return (
    <div style={{ display: 'grid', gap: 8 }}>
      {rows.map((r) => (
        <div key={r.label} style={{ display: 'grid', gridTemplateColumns: 'minmax(120px, 220px) 1fr 90px', gap: 12, alignItems: 'center', fontSize: 13 }}>
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={r.label}>{r.label}</span>
          <span style={{ background: 'var(--primary-light, #E8F0FE)', borderRadius: 4, height: 14 }}><span style={{ display: 'block', width: `${(r.value / max) * 100}%`, height: '100%', background: 'var(--primary, #1A73E8)', borderRadius: 4 }} /></span>
          <b style={{ textAlign: 'right' }}>{format(r.value)}</b>
        </div>
      ))}
    </div>
  );
}

function Card({ title, children, sub }: { title: string; sub?: string; children: React.ReactNode }) {
  return (
    <div className="card" style={{ marginBottom: 16 }}>
      <h3 style={{ marginTop: 0, marginBottom: sub ? 4 : 12 }}>{title}</h3>
      {sub && <p className="page-subtitle" style={{ marginTop: 0 }}>{sub}</p>}
      {children}
    </div>
  );
}

function BudgetEditor({ data, reload, state }: { data: any; reload: () => void; state: string }) {
  const blank = { name: '', category: 'CAPITAL', allocated: '', released: '', spent: '' };
  const [f, setF] = useState<any>(blank);
  const [err, setErr] = useState('');
  const add = async (e: React.FormEvent) => {
    e.preventDefault(); setErr('');
    try {
      await api.post('/gov/budget', { year: data.year, name: f.name, category: f.category, allocated: Number(f.allocated) || 0, released: Number(f.released) || 0, spent: Number(f.spent) || 0 }, { params: { state } });
      setF(blank); reload();
    } catch (x) { setErr(getErrorMessage(x)); }
  };
  const edit = async (line: any, key: string) => {
    const v = window.prompt(`New ${key} amount for "${line.name}" (₦)`, String(line[key]));
    if (v == null) return;
    try { await api.patch(`/gov/budget/${line.id}`, { [key]: Number(v.replace(/[^\d.]/g, '')) || 0 }, { params: { state } }); reload(); } catch (x) { window.alert(getErrorMessage(x)); }
  };
  const remove = async (line: any) => {
    if (!window.confirm(`Remove the budget line "${line.name}"?`)) return;
    await api.delete(`/gov/budget/${line.id}`, { params: { state } }); reload();
  };
  const b = data.budget;
  return (
    <>
      <div className="stat-grid">
        <StatTile value={short(b.totals.allocated)} label={`Allocated in ${data.year}`} />
        <StatTile value={short(b.totals.released)} label="Released" />
        <StatTile value={short(b.totals.spent)} label="Spent" />
        <StatTile value={pct(b.releaseRatePct)} label="Release rate" />
      </div>
      <Card title="Budget lines" sub="Click an amount to update it. Release rate = released ÷ allocated.">
        <table>
          <thead><tr><th>Line</th><th>Type</th><th>Allocated</th><th>Released</th><th>Spent</th><th>Released %</th><th /></tr></thead>
          <tbody>
            {b.lines.map((l: any) => (
              <tr key={l.id}>
                <td>{l.name}</td><td>{nice(l.category)}</td>
                {['allocated', 'released', 'spent'].map((k) => <td key={k}><button className="outline" style={{ padding: '2px 8px' }} onClick={() => edit(l, k)}>{naira(l[k])}</button></td>)}
                <td>{l.allocated ? `${Math.round((l.released / l.allocated) * 1000) / 10}%` : '–'}</td>
                <td><button className="outline" onClick={() => remove(l)}>Remove</button></td>
              </tr>
            ))}
            {!b.lines.length && <tr><td colSpan={7} className="page-subtitle">No budget lines yet. Add the lines from the approved budget below.</td></tr>}
          </tbody>
        </table>
        <form onSubmit={add} style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 1fr 1fr 1fr auto', gap: 8, marginTop: 12, alignItems: 'end' }}>
          <div className="field" style={{ margin: 0 }}><label>Line</label><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="e.g. Rehabilitation of PHCs" required /></div>
          <div className="field" style={{ margin: 0 }}><label>Type</label><select value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}><option value="CAPITAL">Capital</option><option value="RECURRENT">Recurrent</option><option value="PROGRAMME">Programme</option></select></div>
          {['allocated', 'released', 'spent'].map((k) => <div key={k} className="field" style={{ margin: 0 }}><label>{nice(k)} (₦)</label><input inputMode="numeric" value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></div>)}
          <button type="submit">Add</button>
        </form>
        {err && <div className="error-text" style={{ marginTop: 8 }}>{err}</div>}
      </Card>
    </>
  );
}

/** Search box that picks a facility or an institution. */
function BasePicker({ kind, onPick }: { kind: 'facility' | 'institution'; onPick: (x: any) => void }) {
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<any[]>([]);
  useEffect(() => {
    if (q.trim().length < 2) { setRows([]); return undefined; }
    const t = setTimeout(() => api.get(kind === 'facility' ? '/gov/facility-search' : '/gov/institution-search', { params: { q } }).then((r) => setRows(r.data)).catch(() => null), 300);
    return () => clearTimeout(t);
  }, [q, kind]);
  return (
    <div>
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={kind === 'facility' ? 'Type a facility name' : 'Type a hospital name'} />
      {rows.length > 0 && (
        <div className="card" style={{ marginTop: 6, padding: 6, maxHeight: 200, overflowY: 'auto' }}>
          {rows.map((x) => <button type="button" key={x.id} className="outline" style={{ display: 'block', width: '100%', textAlign: 'left', marginBottom: 4 }} onClick={() => { onPick(x); setQ(x.name); setRows([]); }}>{x.name} <span style={{ color: 'var(--text-secondary)', fontSize: 12 }}>{[x.lga || x.city, x.state].filter(Boolean).join(', ')}</span></button>)}
        </div>
      )}
    </div>
  );
}

/** Tag an ambulance's home base: a facility, an institution, or an LGA and ward. */
function TagAmbulance({ amb, lockState, onDone, onCancel }: { amb: any; lockState?: string; onDone: () => void; onCancel: () => void }) {
  const [mode, setMode] = useState<'facility' | 'institution' | 'area'>(amb.baseInstitutionId ? 'institution' : amb.baseFacilityId ? 'facility' : 'facility');
  const [f, setF] = useState<any>({ state: amb.state || lockState || '', lga: amb.lga || '', ward: amb.ward || '', facilityId: null, institutionId: null });
  const [err, setErr] = useState('');
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setErr('');
    const body: any = { ward: f.ward || undefined };
    if (mode === 'facility') { if (!f.facilityId) return setErr('Choose a facility'); body.facilityId = f.facilityId; body.institutionId = null; }
    if (mode === 'institution') { if (!f.institutionId) return setErr('Choose a hospital'); body.institutionId = f.institutionId; body.facilityId = null; body.state = lockState || f.state || undefined; body.lga = f.lga || undefined; }
    if (mode === 'area') { if (!f.lga) return setErr('Enter the LGA'); body.state = lockState || f.state; body.lga = f.lga; body.facilityId = null; body.institutionId = null; }
    try { await api.patch(`/gov/ambulances/${amb.id}`, body); onDone(); } catch (x) { setErr(getErrorMessage(x)); }
  };
  return (
    <form onSubmit={save} className="card" style={{ background: 'var(--bg, #F8F9FA)', margin: '8px 0' }}>
      <b>Base for {amb.vehicleNumber || 'ambulance'}</b>
      <div className="row-actions" style={{ margin: '10px 0' }}>
        {([['facility', 'A facility'], ['institution', 'A hospital on N-Health'], ['area', 'An LGA and ward']] as const).map(([k, l]) => <button key={k} type="button" className={mode === k ? '' : 'outline'} onClick={() => setMode(k)}>{l}</button>)}
      </div>
      {mode === 'facility' && <div className="field"><label>Facility</label><BasePicker kind="facility" onPick={(x) => setF({ ...f, facilityId: x.id })} /></div>}
      {mode === 'institution' && <div className="field"><label>Hospital</label><BasePicker kind="institution" onPick={(x) => setF({ ...f, institutionId: x.id })} /></div>}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8 }}>
        {mode !== 'facility' && <div className="field"><label>State</label><input value={lockState || f.state} disabled={!!lockState} onChange={(e) => setF({ ...f, state: e.target.value })} required={mode === 'area'} /></div>}
        {mode !== 'facility' && <div className="field"><label>LGA</label><input value={f.lga} onChange={(e) => setF({ ...f, lga: e.target.value })} required={mode === 'area'} /></div>}
        <div className="field"><label>Ward (optional)</label><input value={f.ward} onChange={(e) => setF({ ...f, ward: e.target.value })} /></div>
      </div>
      {mode === 'facility' && <p className="page-subtitle" style={{ marginTop: 0 }}>State and LGA are taken from the facility.</p>}
      {err && <div className="error-text">{err}</div>}
      <div className="row-actions"><button type="submit">Save base</button><button type="button" className="outline" onClick={onCancel}>Cancel</button></div>
    </form>
  );
}

/** Ambulances stationed in the state, with their base; admins also see ambulances with no state yet. */
function AmbulanceTable({ rows, isGov, state, reload }: { rows: any[]; isGov: boolean; state: string; reload: () => void }) {
  const [editing, setEditing] = useState<string | null>(null);
  const [untagged, setUntagged] = useState<any[] | null>(null);
  const loadUntagged = () => api.get('/gov/ambulances', { params: { untagged: 1 } }).then((r) => setUntagged(r.data)).catch(() => null);
  const base = (a: any) => a.baseFacility || a.baseInstitution || (a.lga ? 'LGA only' : 'Not set');
  const table = (list: any[], lock?: string) => (
    <table>
      <thead><tr><th>Vehicle</th><th>Operator</th><th>Base</th><th>LGA</th><th>Ward</th><th>Status</th><th /></tr></thead>
      <tbody>
        {list.map((a) => (
          <React.Fragment key={a.id}>
            <tr>
              <td><b>{a.vehicleNumber || '–'}</b><div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>{a.vehicleType ? nice(a.vehicleType) : ''}</div></td>
              <td>{a.operatorName || '–'}</td>
              <td>{base(a)}</td><td>{a.lga || '–'}</td><td>{a.ward || '–'}</td>
              <td><span className={`badge ${a.isAvailable ? 'badge-active' : 'badge-inactive'}`}>{a.isAvailable ? 'On duty' : 'Off duty'}</span></td>
              <td><button className="outline" onClick={() => setEditing(editing === a.id ? null : a.id)}>Tag base</button></td>
            </tr>
            {editing === a.id && <tr><td colSpan={7}><TagAmbulance amb={a} lockState={lock} onCancel={() => setEditing(null)} onDone={() => { setEditing(null); reload(); if (untagged) loadUntagged(); }} /></td></tr>}
          </React.Fragment>
        ))}
        {!list.length && <tr><td colSpan={7} className="page-subtitle">No ambulances here yet.</td></tr>}
      </tbody>
    </table>
  );
  return (
    <>
      <Card title={`Ambulances based in ${state} State`} sub="Tag each ambulance to the facility, hospital, or LGA and ward where it is stationed.">{table(rows, isGov ? state : undefined)}</Card>
      {!isGov && (
        <Card title="Ambulances with no base yet" sub="These are not counted in any state until they are tagged.">
          {untagged ? table(untagged) : <button className="outline" onClick={loadUntagged}>Show them</button>}
        </Card>
      )}
    </>
  );
}

/** Government console: one state's health system on N-Health. Officials see their own state; admins choose one. */
export function GovernmentPage() {
  const { user } = useAuth();
  const isGov = user?.role === 'GOVERNMENT';
  const [state, setState] = useState(isGov ? user?.govState || '' : 'Kano');
  const [days, setDays] = useState(30);
  const [tab, setTab] = useState<Tab>('overview');
  const [data, setData] = useState<any>(null);
  const [err, setErr] = useState('');

  const load = useCallback(() => {
    setErr('');
    api.get('/gov/overview', { params: { state, days } }).then((r) => setData(r.data)).catch((x) => setErr(getErrorMessage(x)));
  }, [state, days]);
  useEffect(() => { load(); }, [load]);

  const t = data?.totals;
  return (
    <div>
      <h1 className="page-title">Government console{data ? `: ${data.state} State` : ''}</h1>
      <p className="page-subtitle">Every figure comes from patients checked in by desk officers at public facilities, and from emergency requests on N-Health.</p>
      <div className="row-actions" style={{ marginBottom: 16, flexWrap: 'wrap' }}>
        {!isGov && <input aria-label="State" value={state} onChange={(e) => setState(e.target.value)} onBlur={load} style={{ maxWidth: 180 }} />}
        <select aria-label="Period" value={days} onChange={(e) => setDays(Number(e.target.value))} style={{ maxWidth: 180 }}>
          <option value={7}>Last 7 days</option><option value={30}>Last 30 days</option><option value={90}>Last 90 days</option><option value={365}>Last 12 months</option>
        </select>
        <button className="outline" onClick={load}>Refresh</button>
      </div>
      <div className="row-actions" role="tablist" style={{ flexWrap: 'wrap', marginBottom: 16 }}>
        {TABS.map(([k, label]) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? '' : 'outline'} onClick={() => setTab(k)}>{label}</button>)}
      </div>
      {err && <div className="error-text">{err}</div>}
      {!data && !err && <p>Loading…</p>}
      {data && (
        <>
          {tab === 'overview' && (
            <>
              <div className="stat-grid">
                <StatTile value={t.patientsRegistered.toLocaleString()} label="Patients registered" />
                <StatTile value={t.visits.toLocaleString()} label="Visits in period" onClick={() => setTab('public')} />
                <StatTile value={pct(t.verifiedPct)} label="Visits with identity confirmed" onClick={() => setTab('flags')} />
                <StatTile value={t.kschmaVisits.toLocaleString()} label="KSCHMA visits" />
                <StatTile value={`${t.facilitiesLive} / ${t.publicFacilities || '–'}`} label="Public facilities live" onClick={() => setTab('facilities')} />
                <StatTile value={t.deskOfficers} label="Facilities with a desk officer" />
                <StatTile value={pct(data.budget.releaseRatePct)} label={`Budget released (${data.year})`} onClick={() => setTab('budget')} />
                <StatTile value={data.emergency.medianMinutesToArrive == null ? '–' : `${data.emergency.medianMinutesToArrive} min`} label="Median ambulance arrival" onClick={() => setTab('emergency')} />
              </div>
              <Card title="Needs attention">
                <ul style={{ margin: 0, paddingLeft: 18, lineHeight: 1.8 }}>
                  <li>{plural(data.flags.unverifiedVisits, 'visit', 'visits')} without identity confirmed ({data.flags.unverifiedKschmaVisits} of them billed to KSCHMA)</li>
                  <li>{plural(data.flags.sameDayAtSeveralFacilities, 'case', 'cases')} of one patient checked in at two or more facilities on the same day</li>
                  <li>{plural(data.flags.silentFacilities.length, 'facility', 'facilities')} with a desk officer but no visits in 7 days</li>
                  <li>{plural(data.flags.facilitiesWithStockOuts, 'facility', 'facilities')} reporting drug stock-outs</li>
                  <li>{plural(data.emergency.open, 'emergency', 'emergencies')} open now</li>
                </ul>
              </Card>
            </>
          )}

          {tab === 'facilities' && (
            <Card title="Facility performance" sub="Score (0–100): seen patients this week, identity confirmed, staff on duty, working equipment, and no stock-outs. Best first.">
              <table>
                <thead><tr><th>Facility</th><th>LGA</th><th>Score</th><th>Visits</th><th>Identity confirmed</th><th>Staff on duty</th><th>Patients per staff</th><th>Beds in use</th><th>Last visit</th></tr></thead>
                <tbody>
                  {data.facilities.map((f: any) => (
                    <tr key={f.id}>
                      <td>{f.name}<div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>{nice(f.category)}{!f.hasDeskOfficer && ' · no desk officer'}</div></td>
                      <td>{f.lga || '–'}</td>
                      <td><span className={`badge ${f.score >= 70 ? 'badge-active' : f.score >= 40 ? 'badge-super' : 'badge-inactive'}`}>{f.score}</span></td>
                      <td>{f.visits}</td><td>{pct(f.verifiedPct)}</td>
                      <td>{f.staffTotal == null ? '–' : `${f.staffOnDuty} / ${f.staffTotal}`}</td>
                      <td>{f.patientsPerStaff ?? '–'}</td>
                      <td>{f.bedsTotal == null ? '–' : `${f.bedsOccupied} / ${f.bedsTotal}`}</td>
                      <td>{ago(f.lastVisit)}</td>
                    </tr>
                  ))}
                  {!data.facilities.length && <tr><td colSpan={9} className="page-subtitle">No facility is live yet. Create desk officer accounts under Government accounts.</td></tr>}
                </tbody>
              </table>
            </Card>
          )}

          {tab === 'drugs' && (
            <>
              <Card title="Drugs dispensed to verified patients" sub="Units, in the period."><Bars rows={data.drugs.dispensed.map((d: any) => ({ label: d.name, value: d.count }))} /></Card>
              <Card title="Stock-outs" sub="Number of facilities reporting each drug out of stock."><Bars rows={data.drugs.stockOuts.map((d: any) => ({ label: d.name, value: d.count }))} /></Card>
            </>
          )}

          {tab === 'budget' && <BudgetEditor data={data} reload={load} state={state} />}

          {tab === 'flags' && (
            <>
              <div className="stat-grid">
                <StatTile value={data.flags.unverifiedVisits} label="Visits without identity confirmed" />
                <StatTile value={data.flags.unverifiedKschmaVisits} label="Of which billed to KSCHMA" />
                <StatTile value={data.flags.sameDayAtSeveralFacilities} label="Same patient, several facilities, same day" />
                <StatTile value={data.flags.staleResourceRecords} label="Facility records not updated in 7 days" />
                <StatTile value={data.flags.faceComparedByEye ?? 0} label="Faces compared by eye, not matched" />
                <StatTile value={data.flags.recordedOffline ?? 0} label="Check-ins recorded offline" />
              </div>
              <Card title="Facilities confirming identity for under 70% of visits">
                <Bars rows={data.flags.lowVerificationFacilities.map((f: any) => ({ label: f.name, value: f.verifiedPct ?? 0 }))} format={(n) => `${n}%`} />
              </Card>
              <Card title="Facilities with a desk officer but no visits in 7 days">
                {data.flags.silentFacilities.length ? <ul style={{ margin: 0, paddingLeft: 18 }}>{data.flags.silentFacilities.map((f: any) => <li key={f.id}>{f.name} (last visit: {ago(f.lastVisit)})</li>)}</ul> : <p className="page-subtitle">None.</p>}
              </Card>
            </>
          )}

          {tab === 'workforce' && (
            <>
              <div className="stat-grid">
                <StatTile value={data.workforce.staffTotal.toLocaleString()} label="Staff recorded" />
                <StatTile value={data.workforce.staffOnDuty.toLocaleString()} label="On duty (last update)" />
                <StatTile value={data.workforce.doctors.toLocaleString()} label="Doctors" />
                <StatTile value={data.workforce.nurses.toLocaleString()} label="Nurses and midwives" />
                <StatTile value={data.workforce.patientsPerStaff ?? '–'} label="Visits per staff member" />
                <StatTile value={`${data.assets.bedsOccupied} / ${data.assets.bedsTotal}`} label="Beds in use" />
                <StatTile value={`${data.assets.equipmentWorking} / ${data.assets.equipmentTotal}`} label="Equipment working" />
                <StatTile value={data.assets.equipmentTotal - data.assets.equipmentWorking} label="Equipment broken or idle" />
              </div>
              <Card title="Staff on duty by facility">
                <Bars rows={data.facilities.filter((f: any) => f.staffTotal).map((f: any) => ({ label: f.name, value: Math.round((f.staffOnDuty / f.staffTotal) * 100) }))} format={(n) => `${n}%`} />
              </Card>
            </>
          )}

          {tab === 'public' && (
            <>
              <Card title="Visits by service"><Bars rows={data.publicHealth.byService.map((d: any) => ({ label: nice(d.name), value: d.count }))} /></Card>
              <Card title="Visits by LGA"><Bars rows={data.publicHealth.byLga.map((d: any) => ({ label: d.name, value: d.count }))} /></Card>
            </>
          )}

          {tab === 'subsidies' && (
            <Card title="Subsidy programmes" sub="Care given to verified patients under each programme, and its recorded cost.">
              <table>
                <thead><tr><th>Programme</th><th>Visits</th><th>Cost</th></tr></thead>
                <tbody>
                  {data.subsidies.map((s: any) => <tr key={s.programme}><td>{nice(s.programme)}</td><td>{s.visits}</td><td>{naira(s.cost)}</td></tr>)}
                  {!data.subsidies.length && <tr><td colSpan={3} className="page-subtitle">No subsidised visits in this period.</td></tr>}
                </tbody>
              </table>
            </Card>
          )}

          {tab === 'emergency' && (
            <>
              <div className="stat-grid">
                <StatTile value={data.emergency.requests} label="Emergency requests" />
                <StatTile value={data.emergency.open} label="Open now" />
                <StatTile value={data.emergency.medianMinutesToAccept == null ? '–' : `${data.emergency.medianMinutesToAccept} min`} label="Median time to dispatch" />
                <StatTile value={data.emergency.medianMinutesToArrive == null ? '–' : `${data.emergency.medianMinutesToArrive} min`} label="Median time to arrival" />
                <StatTile value={`${data.emergency.ambulances.available} / ${data.emergency.ambulances.total}`} label="Ambulances on duty in the state" />
                <StatTile value={data.emergency.ambulances.activeLast24h} label="Ambulances active in 24 h" />
                <StatTile value={`${data.emergency.emergencyRooms.open} / ${data.emergency.emergencyRooms.total}`} label="Emergency rooms open" />
                <StatTile value={data.emergency.emergencyRooms.bedsAvailable} label="Emergency beds free" />
                {data.emergency.ussd && <StatTile value={`${data.emergency.ussd.answered} / ${data.emergency.ussd.calls}`} label="USSD emergency calls answered" />}
                {data.emergency.ussd && <StatTile value={data.emergency.ussd.medianMinutesToAnswer == null ? '–' : `${data.emergency.ussd.medianMinutesToAnswer} min`} label="Median time to answer a USSD call" />}
              </div>
              {data.emergency.ambulances.untagged ? <div className="card" style={{ marginBottom: 16, borderLeft: '4px solid #B06000' }}>{plural(data.emergency.ambulances.untagged, 'ambulance has', 'ambulances have')} no base yet, so no state counts them. Tag them below.</div> : null}
              <Card title="Ambulances by LGA"><Bars rows={data.emergency.ambulances.byLga.map((d: any) => ({ label: d.name, value: d.count }))} /></Card>
              <AmbulanceTable rows={data.emergency.ambulances.list} isGov={isGov} state={data.state} reload={load} />
              <Card title="Requests by type"><Bars rows={data.emergency.byType.map((d: any) => ({ label: nice(d.name), value: d.count }))} /></Card>
              <Card title="Emergency rooms" sub="As last updated by each hospital.">
                <table>
                  <thead><tr><th>Hospital</th><th>Status</th><th>Beds free</th><th>Doctors on duty</th><th>Nurses on duty</th><th>Updated</th></tr></thead>
                  <tbody>
                    {data.emergency.emergencyRooms.list.map((e: any) => <tr key={e.name}><td>{e.name}</td><td><span className={`badge ${e.erOpen ? 'badge-active' : 'badge-inactive'}`}>{e.erOpen ? 'Open' : 'Closed'}</span></td><td>{e.bedsAvailable} / {e.bedsTotal}</td><td>{e.erDoctorsOnDuty}</td><td>{e.erNursesOnDuty}</td><td>{ago(e.erUpdatedAt)}</td></tr>)}
                    {!data.emergency.emergencyRooms.list.length && <tr><td colSpan={6} className="page-subtitle">No hospital in this state has listed an emergency room yet.</td></tr>}
                  </tbody>
                </table>
              </Card>
            </>
          )}
        </>
      )}
    </div>
  );
}

/** Super admins: create and manage government officials and desk officers. */
export function GovAccountsPage() {
  const [list, setList] = useState<any[]>([]);
  const [f, setF] = useState<any>({ kind: 'DESK_OFFICER', name: '', email: '', phone: '', password: '', govState: 'Kano', facilityId: '' });
  const [facQ, setFacQ] = useState('');
  const [facs, setFacs] = useState<any[]>([]);
  const [err, setErr] = useState('');
  const [ok, setOk] = useState('');
  const load = () => api.get('/gov/accounts').then((r) => setList(r.data)).catch((x) => setErr(getErrorMessage(x)));
  useEffect(() => { load(); }, []);
  useEffect(() => {
    if (facQ.trim().length < 2) { setFacs([]); return undefined; }
    const t = setTimeout(() => api.get('/gov/facility-search', { params: { q: facQ } }).then((r) => setFacs(r.data)).catch(() => null), 300);
    return () => clearTimeout(t);
  }, [facQ]);
  const create = async (e: React.FormEvent) => {
    e.preventDefault(); setErr(''); setOk('');
    try {
      await api.post('/gov/accounts', { ...f, phone: f.phone || undefined, govState: f.kind === 'GOVERNMENT' || f.kind === 'KSCHMA' ? f.govState : undefined, facilityId: f.kind === 'DESK_OFFICER' ? f.facilityId : undefined });
      setOk(`Account created for ${f.email}. Share the password with them privately.`);
      setF({ ...f, name: '', email: '', phone: '', password: '', facilityId: '' }); setFacQ(''); load();
    } catch (x) { setErr(getErrorMessage(x)); }
  };
  const toggle = async (a: any) => { await api.patch(`/gov/accounts/${a.id}`, { isActive: !a.isActive }); load(); };
  return (
    <div>
      <h1 className="page-title">Government accounts</h1>
      <p className="page-subtitle">Government officials see the console for their state only. KSCHMA staff review claims for covered visits in their state. Desk officers register and check in patients at one facility.</p>
      <div className="card" style={{ padding: 0 }}>
        <table>
          <thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Sees</th><th>Status</th><th /></tr></thead>
          <tbody>
            {list.map((a) => (
              <tr key={a.id}>
                <td>{a.name}</td><td>{a.email}</td>
                <td><span className="badge badge-role">{a.role === 'GOVERNMENT' ? 'Government' : a.role === 'KSCHMA' ? 'KSCHMA' : 'Desk officer'}</span></td>
                <td>{a.role === 'GOVERNMENT' || a.role === 'KSCHMA' ? `${a.govState} State` : a.facility ? `${a.facility.name}${a.facility.lga ? `, ${a.facility.lga}` : ''}` : '–'}</td>
                <td><span className={`badge ${a.isActive ? 'badge-active' : 'badge-inactive'}`}>{a.isActive ? 'Active' : 'Suspended'}</span></td>
                <td><button className="outline" onClick={() => toggle(a)}>{a.isActive ? 'Suspend' : 'Reactivate'}</button></td>
              </tr>
            ))}
            {!list.length && <tr><td colSpan={6} className="page-subtitle">No accounts yet.</td></tr>}
          </tbody>
        </table>
      </div>
      <form className="card" onSubmit={create} style={{ marginTop: 16, maxWidth: 480 }}>
        <h3 style={{ marginTop: 0 }}>New account</h3>
        {err && <div className="error-text">{err}</div>}
        {ok && <div style={{ color: 'var(--success)', fontSize: 13, marginBottom: 12 }}>{ok}</div>}
        <div className="field"><label>Role</label>
          <select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}><option value="DESK_OFFICER">Desk officer (one facility)</option><option value="GOVERNMENT">Government official (one state)</option><option value="KSCHMA">KSCHMA staff (claims for one state)</option></select>
        </div>
        <div className="field"><label>Name</label><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required /></div>
        <div className="field"><label>Email</label><input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} required /></div>
        <div className="field"><label>Phone (optional)</label><input value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></div>
        <div className="field"><label>Password</label><input type="password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} required minLength={10} autoComplete="new-password" /></div>
        {f.kind === 'GOVERNMENT' || f.kind === 'KSCHMA' ? (
          <div className="field"><label>State</label><input value={f.govState} onChange={(e) => setF({ ...f, govState: e.target.value })} required /></div>
        ) : (
          <div className="field"><label>Facility</label>
            <input value={facQ} onChange={(e) => { setFacQ(e.target.value); setF({ ...f, facilityId: '' }); }} placeholder="Type the facility name" />
            {f.facilityId ? <div style={{ fontSize: 12, marginTop: 6, color: 'var(--success)' }}>Selected</div> : facs.length > 0 && (
              <div className="card" style={{ marginTop: 6, padding: 6, maxHeight: 220, overflowY: 'auto' }}>
                {facs.map((x) => <button type="button" key={x.id} className="outline" style={{ display: 'block', width: '100%', textAlign: 'left', marginBottom: 4 }} onClick={() => { setF({ ...f, facilityId: x.id }); setFacQ(`${x.name}${x.lga ? `, ${x.lga}` : ''}${x.state ? `, ${x.state}` : ''}`); setFacs([]); }}>{x.name} <span style={{ color: 'var(--text-secondary)', fontSize: 12 }}>{[x.lga, x.state].filter(Boolean).join(', ')}</span></button>)}
              </div>
            )}
          </div>
        )}
        <button type="submit" disabled={f.kind === 'DESK_OFFICER' && !f.facilityId}>Create account</button>
      </form>
    </div>
  );
}
