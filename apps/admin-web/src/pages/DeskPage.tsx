import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api, getErrorMessage } from '../api/client';
import { StatTile } from '../components/StatTile';

const nice = (s: string) => s.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase());

/** Shrinks a photo to at most 480 px and returns a JPEG data URL (small enough to send from a weak connection). */
function shrink(source: CanvasImageSource, w: number, h: number) {
  const scale = Math.min(1, 480 / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.round(w * scale); c.height = Math.round(h * scale);
  c.getContext('2d')!.drawImage(source, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.8);
}

/** Face photo: the device camera when available, or a photo file. */
function FaceCapture({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => () => stream?.getTracks().forEach((t) => t.stop()), [stream]);
  const start = async () => {
    setErr('');
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' } });
      setStream(s);
      setTimeout(() => { if (video.current) { video.current.srcObject = s; video.current.play(); } }, 0);
    } catch { setErr('The camera could not be opened. Choose a photo instead.'); }
  };
  const snap = () => {
    const v = video.current; if (!v) return;
    onChange(shrink(v, v.videoWidth, v.videoHeight));
    stream?.getTracks().forEach((t) => t.stop()); setStream(null);
  };
  const file = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]; if (!f) return;
    const img = new Image();
    img.onload = () => { onChange(shrink(img, img.naturalWidth, img.naturalHeight)); URL.revokeObjectURL(img.src); };
    img.src = URL.createObjectURL(f);
  };
  return (
    <div>
      {value && !stream && <img src={value} alt="Patient face" style={{ width: 120, height: 120, objectFit: 'cover', borderRadius: 8, display: 'block', marginBottom: 8 }} />}
      {stream && <video ref={video} playsInline muted style={{ width: 240, borderRadius: 8, display: 'block', marginBottom: 8 }} />}
      <div className="row-actions">
        {stream ? <button type="button" onClick={snap}>Take photo</button> : <button type="button" className="outline" onClick={start}>{value ? 'Retake with camera' : 'Use camera'}</button>}
        <label style={{ cursor: 'pointer', fontSize: 14, fontWeight: 600, textTransform: 'none', color: 'var(--primary)', alignSelf: 'center', margin: 0 }}>
          <input type="file" accept="image/*" capture="user" onChange={file} style={{ display: 'none' }} />Choose a photo
        </label>
        {value && <button type="button" className="outline" onClick={() => onChange('')}>Remove</button>}
      </div>
      {err && <div className="error-text" style={{ marginTop: 6 }}>{err}</div>}
    </div>
  );
}

function RegisterForm({ onDone }: { onDone: (p: any) => void }) {
  const blank = { name: '', sex: '', dateOfBirth: '', phone: '', code: '', cardNumber: '', kschmaId: '', lga: '', facePhoto: '' };
  const [f, setF] = useState<any>(blank);
  const [sent, setSent] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const sendCode = async () => {
    setErr('');
    try { const r = await api.post('/desk/phone-code', { phone: f.phone }); setSent(true); if (!r.data.sent) setErr('The text could not be sent right now. You can register without the code and confirm the phone at the next visit.'); } catch (x) { setErr(getErrorMessage(x)); }
  };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setErr(''); setBusy(true);
    try {
      const body: any = {}; for (const [k, v] of Object.entries(f)) if (v) body[k] = v;
      const r = await api.post('/desk/patients', body);
      setF(blank); setSent(false); onDone(r.data);
    } catch (x: any) {
      if (x?.response?.status === 409 && x.response.data?.patient) { setErr(x.response.data.error); onDone(x.response.data.patient); } else setErr(getErrorMessage(x));
    } finally { setBusy(false); }
  };
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <form className="card" onSubmit={submit} style={{ maxWidth: 640 }}>
      <h3 style={{ marginTop: 0 }}>Register a new patient</h3>
      <p className="page-subtitle" style={{ marginTop: 0 }}>Identify the patient by at least one of: phone number, face photo, or an N-Health card.</p>
      {err && <div className="error-text">{err}</div>}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
        <div className="field"><label>Full name</label><input value={f.name} onChange={set('name')} required /></div>
        <div className="field"><label>Sex</label><select value={f.sex} onChange={set('sex')}><option value="">–</option><option value="F">Female</option><option value="M">Male</option></select></div>
        <div className="field"><label>Date of birth</label><input type="date" value={f.dateOfBirth} onChange={set('dateOfBirth')} /></div>
        <div className="field"><label>LGA of residence</label><input value={f.lga} onChange={set('lga')} /></div>
        <div className="field"><label>Phone number</label><input inputMode="tel" value={f.phone} onChange={set('phone')} placeholder="0803 000 0000" /></div>
        <div className="field"><label>Code sent to the phone</label>
          <div className="row-actions"><input inputMode="numeric" value={f.code} onChange={set('code')} placeholder={sent ? '6 digits' : ''} style={{ maxWidth: 120 }} /><button type="button" className="outline" disabled={!f.phone} onClick={sendCode}>{sent ? 'Send again' : 'Send code'}</button></div>
        </div>
        <div className="field"><label>N-Health card number</label><input value={f.cardNumber} onChange={set('cardNumber')} /></div>
        <div className="field"><label>KSCHMA number</label><input value={f.kschmaId} onChange={set('kschmaId')} /></div>
      </div>
      <div className="field"><label>Face photo</label><FaceCapture value={f.facePhoto} onChange={(v) => setF({ ...f, facePhoto: v })} /></div>
      <button type="submit" disabled={busy}>{busy ? 'Registering…' : 'Register and issue patient number'}</button>
    </form>
  );
}

function CheckIn({ patient, services, programmes, onDone }: { patient: any; services: string[]; programmes: string[]; onDone: () => void }) {
  const [f, setF] = useState<any>({ verifiedBy: patient.cardNumber ? 'CARD' : patient.phone ? 'PHONE_CODE' : patient.facePhoto ? 'FACE' : 'NONE', code: '', cardNumber: '', service: 'OUTPATIENT', programme: '', kschmaCovered: false, diagnosis: '', cost: '', drugs: '' });
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const sendCode = async () => { setErr(''); try { await api.post('/desk/phone-code', { phone: patient.phone }); setMsg('Code sent to ' + patient.phone); } catch (x) { setErr(getErrorMessage(x)); } };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setErr('');
    // "Paracetamol x10, ORS x2" -> [{ name, qty }]
    const drugs = String(f.drugs).split(',').map((s) => s.trim()).filter(Boolean).map((s) => { const m = /^(.*?)\s*[x×*]\s*(\d+)$/i.exec(s); return m ? { name: m[1].trim(), qty: Number(m[2]) } : { name: s, qty: 1 }; });
    try {
      await api.post('/desk/visits', { patientId: patient.id, verifiedBy: f.verifiedBy, code: f.code || undefined, cardNumber: f.cardNumber || undefined, service: f.service, programme: f.programme || undefined, kschmaCovered: f.kschmaCovered, diagnosis: f.diagnosis || undefined, cost: Number(f.cost) || 0, drugs: drugs.length ? drugs : undefined });
      onDone();
    } catch (x) { setErr(getErrorMessage(x)); }
  };
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <form className="card" onSubmit={submit} style={{ maxWidth: 640 }}>
      <div style={{ display: 'flex', gap: 16, alignItems: 'center', marginBottom: 12 }}>
        {patient.facePhoto && <img src={patient.facePhoto} alt="" style={{ width: 96, height: 96, objectFit: 'cover', borderRadius: 8 }} />}
        <div>
          <h3 style={{ margin: 0 }}>{patient.name}</h3>
          <div style={{ fontSize: 20, fontWeight: 800, letterSpacing: 1 }}>{patient.patientNo}</div>
          <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{[patient.sex === 'F' ? 'Female' : patient.sex === 'M' ? 'Male' : '', patient.phone, patient.kschmaId ? `KSCHMA ${patient.kschmaId}` : ''].filter(Boolean).join(' · ')}</div>
        </div>
      </div>
      {err && <div className="error-text">{err}</div>}
      {msg && <div style={{ fontSize: 13, marginBottom: 8, color: 'var(--success)' }}>{msg}</div>}
      <div className="field"><label>How did you confirm who this is?</label>
        <select value={f.verifiedBy} onChange={set('verifiedBy')}>
          {patient.phone && <option value="PHONE_CODE">Code sent to their phone</option>}
          {patient.facePhoto && <option value="FACE">Face matches the photo</option>}
          {patient.cardNumber && <option value="CARD">N-Health card</option>}
          <option value="NONE">Not confirmed</option>
        </select>
      </div>
      {f.verifiedBy === 'PHONE_CODE' && <div className="field"><label>Code</label><div className="row-actions"><input inputMode="numeric" value={f.code} onChange={set('code')} style={{ maxWidth: 120 }} required /><button type="button" className="outline" onClick={sendCode}>Send code</button></div></div>}
      {f.verifiedBy === 'CARD' && <div className="field"><label>Card number</label><input value={f.cardNumber} onChange={set('cardNumber')} required /></div>}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
        <div className="field"><label>Service</label><select value={f.service} onChange={set('service')}>{services.map((s) => <option key={s} value={s}>{nice(s)}</option>)}</select></div>
        <div className="field"><label>Subsidy programme</label><select value={f.programme} onChange={set('programme')}><option value="">None</option>{programmes.map((s) => <option key={s} value={s}>{nice(s)}</option>)}</select></div>
        <div className="field"><label>Diagnosis (optional)</label><input value={f.diagnosis} onChange={set('diagnosis')} /></div>
        <div className="field"><label>Cost of care (₦)</label><input inputMode="numeric" value={f.cost} onChange={set('cost')} /></div>
      </div>
      <div className="field"><label>Drugs given (e.g. Paracetamol x10, ORS x2)</label><input value={f.drugs} onChange={set('drugs')} /></div>
      {patient.kschmaId && <div className="field"><label><input type="checkbox" checked={f.kschmaCovered} onChange={(e) => setF({ ...f, kschmaCovered: e.target.checked })} style={{ width: 'auto', marginRight: 8 }} />Covered by KSCHMA</label></div>}
      <button type="submit">Check in</button>
    </form>
  );
}

function Resources({ initial, onSaved }: { initial: any; onSaved: () => void }) {
  const keys: [string, string][] = [['staffTotal', 'Staff in total'], ['staffOnDuty', 'Staff on duty today'], ['doctors', 'Doctors'], ['nurses', 'Nurses and midwives'], ['bedsTotal', 'Beds in total'], ['bedsOccupied', 'Beds in use'], ['equipmentTotal', 'Equipment items'], ['equipmentWorking', 'Equipment working']];
  const [f, setF] = useState<any>(() => ({ ...Object.fromEntries(keys.map(([k]) => [k, String(initial?.[k] ?? 0)])), drugsOutOfStock: (initial?.drugsOutOfStock || []).join(', ') }));
  const [err, setErr] = useState('');
  const [ok, setOk] = useState('');
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setErr(''); setOk('');
    try {
      await api.put('/desk/resources', { ...Object.fromEntries(keys.map(([k]) => [k, Number(f[k]) || 0])), drugsOutOfStock: String(f.drugsOutOfStock).split(',').map((s) => s.trim()).filter(Boolean) });
      setOk('Saved.'); onSaved();
    } catch (x) { setErr(getErrorMessage(x)); }
  };
  return (
    <form className="card" onSubmit={save} style={{ maxWidth: 640 }}>
      <h3 style={{ marginTop: 0 }}>Facility record</h3>
      <p className="page-subtitle" style={{ marginTop: 0 }}>Update at the start of each day. The state sees these figures.</p>
      {err && <div className="error-text">{err}</div>}
      {ok && <div style={{ fontSize: 13, marginBottom: 8, color: 'var(--success)' }}>{ok}</div>}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
        {keys.map(([k, label]) => <div key={k} className="field"><label>{label}</label><input inputMode="numeric" value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></div>)}
      </div>
      <div className="field"><label>Drugs out of stock (separate with commas)</label><input value={f.drugsOutOfStock} onChange={(e) => setF({ ...f, drugsOutOfStock: e.target.value })} /></div>
      <button type="submit">Save</button>
    </form>
  );
}

/** Front desk at a public facility: find or register the patient, check them in, keep the facility record current. */
export function DeskPage() {
  const [me, setMe] = useState<any>(null);
  const [err, setErr] = useState('');
  const [tab, setTab] = useState<'patients' | 'register' | 'facility' | 'today'>('patients');
  const [q, setQ] = useState('');
  const [found, setFound] = useState<any[] | null>(null);
  const [patient, setPatient] = useState<any>(null);
  const [notice, setNotice] = useState('');
  const load = useCallback(() => api.get('/desk/me').then((r) => setMe(r.data)).catch((x) => setErr(getErrorMessage(x))), []);
  useEffect(() => { load(); }, [load]);
  const search = async (e: React.FormEvent) => {
    e.preventDefault(); setPatient(null); setNotice('');
    try { setFound((await api.get('/desk/patients', { params: { q } })).data); } catch (x) { setErr(getErrorMessage(x)); }
  };
  if (err && !me) return <div><h1 className="page-title">Front desk</h1><div className="error-text">{err}</div></div>;
  if (!me) return <p>Loading…</p>;
  return (
    <div>
      <h1 className="page-title">Front desk: {me.facility.name}</h1>
      <p className="page-subtitle">{[me.facility.lga, me.facility.state].filter(Boolean).join(', ')}</p>
      <div className="stat-grid">
        <StatTile value={me.visitsToday} label="Checked in today" onClick={() => setTab('today')} />
        <StatTile value={me.registeredToday} label="Registered today" />
        <StatTile value={me.resource ? `${me.resource.staffOnDuty} / ${me.resource.staffTotal}` : '–'} label="Staff on duty" onClick={() => setTab('facility')} />
        <StatTile value={me.resource ? `${me.resource.bedsOccupied} / ${me.resource.bedsTotal}` : '–'} label="Beds in use" onClick={() => setTab('facility')} />
      </div>
      <div className="row-actions" role="tablist" style={{ margin: '16px 0', flexWrap: 'wrap' }}>
        {([['patients', 'Find a patient'], ['register', 'Register new patient'], ['facility', 'Facility record'], ['today', 'Recent check-ins']] as const).map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? '' : 'outline'} onClick={() => { setTab(k); setNotice(''); }}>{l}</button>)}
      </div>
      {notice && <div className="card" style={{ marginBottom: 16, color: 'var(--success)' }}>{notice}</div>}
      {tab === 'patients' && (
        <>
          <form onSubmit={search} className="row-actions" style={{ marginBottom: 16, maxWidth: 640 }}>
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Phone number, patient number, card number or name" />
            <button type="submit">Search</button>
          </form>
          {patient ? (
            <CheckIn key={patient.id} patient={patient} services={me.services} programmes={me.programmes} onDone={() => { setNotice(`${patient.name} (${patient.patientNo}) is checked in.`); setPatient(null); setFound(null); setQ(''); load(); }} />
          ) : found && (
            <div className="card" style={{ padding: 0, maxWidth: 640 }}>
              <table>
                <tbody>
                  {found.map((p) => (
                    <tr key={p.id}>
                      <td style={{ width: 56 }}>{p.facePhoto ? <img src={p.facePhoto} alt="" style={{ width: 44, height: 44, objectFit: 'cover', borderRadius: 6 }} /> : null}</td>
                      <td><b>{p.name}</b><div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{p.patientNo}{p.phone ? ` · ${p.phone}` : ''}</div></td>
                      <td style={{ textAlign: 'right' }}><button onClick={() => setPatient(p)}>Check in</button></td>
                    </tr>
                  ))}
                  {!found.length && <tr><td className="page-subtitle">No patient found. <button className="outline" onClick={() => setTab('register')}>Register them</button></td></tr>}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
      {tab === 'register' && <RegisterForm onDone={(p) => { setTab('patients'); setFound(null); setPatient(p); setNotice(`Patient number ${p.patientNo} for ${p.name}. Write it on their card or slip, then check them in below.`); load(); }} />}
      {tab === 'facility' && <Resources initial={me.resource} onSaved={load} />}
      {tab === 'today' && (
        <div className="card" style={{ padding: 0 }}>
          <table>
            <thead><tr><th>Time</th><th>Patient</th><th>Service</th><th>Identity</th><th>KSCHMA</th></tr></thead>
            <tbody>
              {me.recent.map((v: any) => <tr key={v.id}><td>{new Date(v.createdAt).toLocaleString('en-NG', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</td><td>{v.patient?.name} <span style={{ color: 'var(--text-secondary)', fontSize: 12 }}>{v.patient?.patientNo}</span></td><td>{nice(v.service)}</td><td>{v.verifiedBy === 'NONE' ? <span className="badge badge-inactive">Not confirmed</span> : nice(v.verifiedBy)}</td><td>{v.kschmaCovered ? 'Yes' : ''}</td></tr>)}
              {!me.recent.length && <tr><td colSpan={5} className="page-subtitle">No check-ins yet.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
