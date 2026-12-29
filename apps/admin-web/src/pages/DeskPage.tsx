import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api, getErrorMessage } from '../api/client';
import { StatTile } from '../components/StatTile';
import { CardDesign, PrintableCard, NhCard, groupCard } from '../components/NhCard';
import { enqueue, dropQueued, isOfflineError, newRef, readCache, readQueue, refreshCache, searchOffline, syncQueue, QueuedItem } from '../offline/deskOffline';

const nice = (s: string) => s.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase());
const ME_KEY = 'nh_desk_me';
const DEFAULT_DESIGN: CardDesign = { color: '#0B6E4F', accent: '#F2C14E', tagline: null, logoUrl: null };
/** Saved front-desk details from an older version may lack newer fields. */
const withDefaults = (me: any) => (me ? { ...me, cardDesign: me.cardDesign || DEFAULT_DESIGN, services: me.services || [], programmes: me.programmes || [], recent: me.recent || [] } : me);

/** Shrinks a photo to at most 480 px and returns a JPEG data URL (small enough to send from a weak connection). */
function shrink(source: CanvasImageSource, w: number, h: number, max = 480) {
  const scale = Math.min(1, max / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.round(w * scale); c.height = Math.round(h * scale);
  c.getContext('2d')!.drawImage(source, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.8);
}
function fileToDataUrl(f: File, max: number, cb: (v: string) => void) {
  const img = new Image();
  img.onload = () => { cb(shrink(img, img.naturalWidth, img.naturalHeight, max)); URL.revokeObjectURL(img.src); };
  img.src = URL.createObjectURL(f);
}

function useOnline() {
  const [on, setOn] = useState(navigator.onLine);
  useEffect(() => {
    const up = () => setOn(true), down = () => setOn(false);
    window.addEventListener('online', up); window.addEventListener('offline', down);
    return () => { window.removeEventListener('online', up); window.removeEventListener('offline', down); };
  }, []);
  return on;
}
function useQueue(facilityId?: string) {
  const [q, setQ] = useState<QueuedItem[]>(() => (facilityId ? readQueue(facilityId) : []));
  useEffect(() => {
    if (!facilityId) return undefined;
    const f = () => setQ(readQueue(facilityId));
    f(); window.addEventListener('nh-desk-queue', f); window.addEventListener('storage', f);
    return () => { window.removeEventListener('nh-desk-queue', f); window.removeEventListener('storage', f); };
  }, [facilityId]);
  return q;
}

/** Face photo: the device camera when available, or a photo file. */
function FaceCapture({ value, onChange, label }: { value: string; onChange: (v: string) => void; label?: string }) {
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
  return (
    <div>
      {value && !stream && <img src={value} alt="Patient face" style={{ width: 120, height: 120, objectFit: 'cover', borderRadius: 8, display: 'block', marginBottom: 8 }} />}
      {stream && <video ref={video} playsInline muted style={{ width: 240, borderRadius: 8, display: 'block', marginBottom: 8 }} />}
      <div className="row-actions">
        {stream ? <button type="button" onClick={snap}>Take photo</button> : <button type="button" className="outline" onClick={start}>{value ? 'Retake with camera' : label || 'Use camera'}</button>}
        <label style={{ cursor: 'pointer', fontSize: 14, fontWeight: 600, textTransform: 'none', color: 'var(--primary)', alignSelf: 'center', margin: 0 }}>
          <input type="file" accept="image/*" capture="user" onChange={(e) => { const f = e.target.files?.[0]; if (f) fileToDataUrl(f, 480, onChange); }} style={{ display: 'none' }} />Choose a photo
        </label>
        {value && <button type="button" className="outline" onClick={() => onChange('')}>Remove</button>}
      </div>
      {err && <div className="error-text" style={{ marginTop: 6 }}>{err}</div>}
    </div>
  );
}

/** Scans the QR code on an N-Health card with the camera (browsers that can read QR codes). */
function CardScanner({ onResult, onClose }: { onResult: (text: string) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    let stream: MediaStream | null = null, timer: any, alive = true;
    const Detector = (window as any).BarcodeDetector;
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
        if (!alive || !video.current) return;
        video.current.srcObject = stream; await video.current.play();
        const det = new Detector({ formats: ['qr_code'] });
        const tick = async () => {
          if (!alive || !video.current) return;
          try { const r = await det.detect(video.current); if (r[0]?.rawValue) { onResult(r[0].rawValue); return; } } catch { /* keep trying */ }
          timer = setTimeout(tick, 300);
        };
        tick();
      } catch { setErr('The camera could not be opened. Type the card number instead.'); }
    })();
    return () => { alive = false; clearTimeout(timer); stream?.getTracks().forEach((t) => t.stop()); };
  }, [onResult]);
  return (
    <div className="card" style={{ maxWidth: 360, marginBottom: 16 }}>
      <b>Hold the card's QR code up to the camera</b>
      <video ref={video} playsInline muted style={{ width: '100%', borderRadius: 8, marginTop: 8, background: '#000' }} />
      {err && <div className="error-text">{err}</div>}
      <div className="row-actions" style={{ marginTop: 8 }}><button type="button" className="outline" onClick={onClose}>Close</button></div>
    </div>
  );
}
const canScan = () => typeof (window as any).BarcodeDetector === 'function' && !!navigator.mediaDevices;

function RegisterForm({ me, online, onDone }: { me: any; online: boolean; onDone: (p: any, offline: boolean) => void }) {
  const blank = { name: '', sex: '', dateOfBirth: '', phone: '', code: '', cardNumber: '', kschmaId: '', lga: '', facePhoto: '' };
  const [f, setF] = useState<any>(blank);
  const [sent, setSent] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const sendCode = async () => {
    setErr('');
    try { const r = await api.post('/desk/phone-code', { phone: f.phone }); setSent(true); if (!r.data.sent) setErr('The text could not be sent right now. You can register without the code and confirm the phone at the next visit.'); } catch (x) { setErr(getErrorMessage(x)); }
  };
  const saveOffline = (body: any) => {
    const clientRef = newRef();
    delete body.code;
    enqueue(me.facility.id, { clientRef, kind: 'register', body, label: `Register ${body.name}` });
    setF(blank); setSent(false);
    onDone({ ...body, clientRef, pending: true }, true);
  };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setErr('');
    if (!f.phone && !f.facePhoto && !f.cardNumber) { setErr('Add a phone number or a face photo so the patient can be recognised at the next visit.'); return; }
    const body: any = {}; for (const [k, v] of Object.entries(f)) if (v) body[k] = v;
    if (!online) return saveOffline(body);
    setBusy(true);
    try {
      const r = await api.post('/desk/patients', { ...body, clientRef: newRef() });
      setF(blank); setSent(false); onDone(r.data, false);
    } catch (x: any) {
      if (isOfflineError(x)) saveOffline(body);
      else if (x?.response?.status === 409 && x.response.data?.patient) { setErr(x.response.data.error); onDone(x.response.data.patient, false); } else setErr(getErrorMessage(x));
    } finally { setBusy(false); }
  };
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <div style={{ display: 'flex', gap: 24, flexWrap: 'wrap', alignItems: 'flex-start' }}>
      <form className="card" onSubmit={submit} style={{ flex: '0 1 600px', minWidth: 320 }}>
        <h3 style={{ marginTop: 0 }}>Register a new patient</h3>
        <p className="page-subtitle" style={{ marginTop: 0 }}>The patient's N-Health card is made as you type. A card number and patient number are issued when you register.</p>
        {err && <div className="error-text">{err}</div>}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
          <div className="field"><label>Full name</label><input value={f.name} onChange={set('name')} required autoFocus /></div>
          <div className="field"><label>Sex</label><select value={f.sex} onChange={set('sex')}><option value="">–</option><option value="F">Female</option><option value="M">Male</option></select></div>
          <div className="field"><label>Date of birth</label><input type="date" value={f.dateOfBirth} onChange={set('dateOfBirth')} /></div>
          <div className="field"><label>LGA of residence</label><input value={f.lga} onChange={set('lga')} /></div>
          <div className="field"><label>Phone number</label><input inputMode="tel" value={f.phone} onChange={set('phone')} placeholder="0803 000 0000" /></div>
          <div className="field"><label>Code sent to the phone</label>
            {online
              ? <div className="row-actions"><input inputMode="numeric" value={f.code} onChange={set('code')} placeholder={sent ? '6 digits' : ''} style={{ maxWidth: 120 }} /><button type="button" className="outline" disabled={!f.phone} onClick={sendCode}>{sent ? 'Send again' : 'Send code'}</button></div>
              : <div className="page-subtitle" style={{ margin: 0 }}>Not available offline. Confirm the phone at the next visit.</div>}
          </div>
          <div className="field"><label>KSCHMA number</label><input value={f.kschmaId} onChange={set('kschmaId')} /></div>
          <div className="field"><label>Pre-printed card number (optional)</label><input inputMode="numeric" value={f.cardNumber} onChange={set('cardNumber')} placeholder="Leave empty to issue a new card" /></div>
        </div>
        <div className="field"><label>Face photo</label><FaceCapture value={f.facePhoto} onChange={(v) => setF({ ...f, facePhoto: v })} /></div>
        <button type="submit" disabled={busy}>{busy ? 'Registering…' : online ? 'Register and issue card' : 'Save on this device'}</button>
      </form>
      <div style={{ position: 'sticky', top: 16, width: '85.6mm' }}>
        <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-secondary)', textTransform: 'uppercase', marginBottom: 8 }}>Card preview</div>
        <NhCard preview patient={{ name: f.name, sex: f.sex, dateOfBirth: f.dateOfBirth, facePhoto: f.facePhoto, kschmaId: f.kschmaId, cardNumber: f.cardNumber ? f.cardNumber.replace(/\D/g, '') : null }} facility={me.facility} design={me.cardDesign} />
      </div>
    </div>
  );
}

/** A patient's card, ready to print; a lost card can be replaced. */
function CardView({ patient, me, online, onCheckIn, onClose }: { patient: any; me: any; online: boolean; onCheckIn?: () => void; onClose: () => void }) {
  const [data, setData] = useState<any>(null);
  const [err, setErr] = useState('');
  const load = useCallback(() => {
    if (!patient.id || !online) return;
    api.get(`/desk/patients/${patient.id}/card`).then((r) => setData(r.data)).catch((x) => setErr(getErrorMessage(x)));
  }, [patient.id, online]);
  useEffect(() => { load(); }, [load]);
  const reissue = async () => {
    if (!window.confirm(`Issue a new card for ${patient.name}? The old card ${groupCard(data?.patient?.cardNumber)} will stop working.`)) return;
    try { await api.post(`/desk/patients/${patient.id}/card`); load(); } catch (x) { setErr(getErrorMessage(x)); }
  };
  return (
    <div className="card" style={{ marginBottom: 16 }}>
      <h3 style={{ marginTop: 0 }}>N-Health card: {patient.name}</h3>
      {err && <div className="error-text">{err}</div>}
      {patient.pending ? (
        <>
          <p className="page-subtitle">Saved on this device. The patient number and card number are issued when the connection returns; print the card then from "Find a patient".</p>
          <NhCard preview patient={patient} facility={me.facility} design={me.cardDesign} />
        </>
      ) : data ? (
        <PrintableCard patient={data.patient} facility={data.facility || me.facility} design={data.design} qr={data.qr} />
      ) : online ? <p>Loading…</p> : <p className="page-subtitle">Connect to print the card.</p>}
      <div className="row-actions" style={{ marginTop: 12 }}>
        {onCheckIn && <button type="button" onClick={onCheckIn}>Check in now</button>}
        {data && <button type="button" className="outline" onClick={reissue}>Card lost? Issue a new card</button>}
        <button type="button" className="outline" onClick={onClose}>Close</button>
      </div>
    </div>
  );
}

function CheckIn({ patient, me, online, onDone }: { patient: any; me: any; online: boolean; onDone: (offline: boolean) => void }) {
  const hasFace = !!(patient.facePhoto || patient.hasFace);
  const [f, setF] = useState<any>({ verifiedBy: patient.cardNumber ? 'CARD' : patient.phone && online && !patient.pending ? 'PHONE_CODE' : hasFace ? 'FACE' : 'NONE', code: '', cardNumber: '', livePhoto: '', service: 'OUTPATIENT', programme: '', kschmaCovered: false, diagnosis: '', cost: '', drugs: '' });
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [scan, setScan] = useState(false);
  const autoFace = online && me.faceMatch && !patient.pending;
  const sendCode = async () => { setErr(''); try { await api.post('/desk/phone-code', { phone: patient.phone }); setMsg('Code sent to ' + patient.phone); } catch (x) { setErr(getErrorMessage(x)); } };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setErr('');
    // "Paracetamol x10, ORS x2" -> [{ name, qty }]
    const drugs = String(f.drugs).split(',').map((s) => s.trim()).filter(Boolean).map((s) => { const m = /^(.*?)\s*[x×*]\s*(\d+)$/i.exec(s); return m ? { name: m[1].trim(), qty: Number(m[2]) } : { name: s, qty: 1 }; });
    const body: any = { verifiedBy: f.verifiedBy, cardNumber: f.cardNumber || undefined, service: f.service, programme: f.programme || undefined, kschmaCovered: f.kschmaCovered, diagnosis: f.diagnosis || undefined, cost: Number(f.cost) || 0, drugs: drugs.length ? drugs : undefined };
    if (patient.pending) body.patientClientRef = patient.clientRef; else body.patientId = patient.id;
    const label = `Check in ${patient.patientNo || patient.name}`;
    const saveOffline = () => {
      if (f.verifiedBy === 'PHONE_CODE') { setErr('A phone code cannot be checked offline. Use the card or the face photo.'); return; }
      if (f.verifiedBy === 'CARD' && patient.cardNumber && patient.cardNumber !== String(f.cardNumber).replace(/\D/g, '').slice(-12)) { setErr('The card number does not match this patient'); return; }
      enqueue(me.facility.id, { clientRef: newRef(), kind: 'visit', body, label }); onDone(true);
    };
    if (!online || patient.pending) return saveOffline();
    setBusy(true);
    try {
      await api.post('/desk/visits', { ...body, clientRef: newRef(), code: f.code || undefined, livePhoto: f.verifiedBy === 'FACE' && f.livePhoto ? f.livePhoto : undefined });
      onDone(false);
    } catch (x) { if (isOfflineError(x)) saveOffline(); else setErr(getErrorMessage(x)); } finally { setBusy(false); }
  };
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <form className="card" onSubmit={submit} style={{ maxWidth: 640 }}>
      <div style={{ display: 'flex', gap: 16, alignItems: 'center', marginBottom: 12 }}>
        {patient.facePhoto && <img src={patient.facePhoto} alt="" style={{ width: 96, height: 96, objectFit: 'cover', borderRadius: 8 }} />}
        <div>
          <h3 style={{ margin: 0 }}>{patient.name}</h3>
          <div style={{ fontSize: 20, fontWeight: 800, letterSpacing: 1 }}>{patient.patientNo || 'Number issued when sent'}</div>
          <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{[patient.sex === 'F' ? 'Female' : patient.sex === 'M' ? 'Male' : '', patient.phone, patient.kschmaId ? `KSCHMA ${patient.kschmaId}` : '', patient.cardNumber ? `Card ${groupCard(patient.cardNumber)}` : ''].filter(Boolean).join(' · ')}</div>
        </div>
      </div>
      {err && <div className="error-text">{err}</div>}
      {msg && <div style={{ fontSize: 13, marginBottom: 8, color: 'var(--success)' }}>{msg}</div>}
      <div className="field"><label>How did you confirm who this is?</label>
        <select value={f.verifiedBy} onChange={set('verifiedBy')}>
          {patient.cardNumber && <option value="CARD">N-Health card</option>}
          {patient.phone && online && !patient.pending && <option value="PHONE_CODE">Code sent to their phone</option>}
          {hasFace && <option value="FACE">{autoFace ? 'Face match (photo taken now)' : 'Face matches the photo (checked by eye)'}</option>}
          <option value="NONE">Not confirmed</option>
        </select>
      </div>
      {f.verifiedBy === 'PHONE_CODE' && <div className="field"><label>Code</label><div className="row-actions"><input inputMode="numeric" value={f.code} onChange={set('code')} style={{ maxWidth: 120 }} required /><button type="button" className="outline" onClick={sendCode}>Send code</button></div></div>}
      {f.verifiedBy === 'CARD' && (
        <div className="field"><label>Card number</label>
          {scan && <CardScanner onResult={(t) => { setF((x: any) => ({ ...x, cardNumber: (/:(\d{12})$/.exec(t) || [])[1] || t })); setScan(false); }} onClose={() => setScan(false)} />}
          <div className="row-actions"><input inputMode="numeric" value={f.cardNumber} onChange={set('cardNumber')} placeholder="12 digits on the card" required />{canScan() && <button type="button" className="outline" onClick={() => setScan(true)}>Scan card</button>}</div>
        </div>
      )}
      {f.verifiedBy === 'FACE' && autoFace && <div className="field"><label>Photo of the patient now</label><FaceCapture value={f.livePhoto} onChange={(v) => setF({ ...f, livePhoto: v })} label="Take photo" /><div className="page-subtitle" style={{ margin: '6px 0 0' }}>N-Health compares it with the registration photo.</div></div>}
      {f.verifiedBy === 'FACE' && !autoFace && <p className="page-subtitle" style={{ marginTop: 0 }}>Compare the patient's face with the photo on their card. This is recorded as checked by eye.</p>}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
        <div className="field"><label>Service</label><select value={f.service} onChange={set('service')}>{me.services.map((s: string) => <option key={s} value={s}>{nice(s)}</option>)}</select></div>
        <div className="field"><label>Subsidy programme</label><select value={f.programme} onChange={set('programme')}><option value="">None</option>{me.programmes.map((s: string) => <option key={s} value={s}>{nice(s)}</option>)}</select></div>
        <div className="field"><label>Diagnosis (optional)</label><input value={f.diagnosis} onChange={set('diagnosis')} /></div>
        <div className="field"><label>Cost of care (₦)</label><input inputMode="numeric" value={f.cost} onChange={set('cost')} /></div>
      </div>
      <div className="field"><label>Drugs given (e.g. Paracetamol x10, ORS x2)</label><input value={f.drugs} onChange={set('drugs')} /></div>
      {patient.kschmaId && <div className="field"><label><input type="checkbox" checked={f.kschmaCovered} onChange={(e) => setF({ ...f, kschmaCovered: e.target.checked })} style={{ width: 'auto', marginRight: 8 }} />Covered by KSCHMA</label></div>}
      <button type="submit" disabled={busy || (f.verifiedBy === 'FACE' && autoFace && !f.livePhoto)}>{busy ? 'Checking in…' : online && !patient.pending ? 'Check in' : 'Check in (saved on this device)'}</button>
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

/** The facility's own card: colours, a short line and its logo. */
function CardDesignEditor({ me, onSaved }: { me: any; onSaved: (d: CardDesign) => void }) {
  const [f, setF] = useState<any>({ color: me.cardDesign.color, accent: me.cardDesign.accent, tagline: me.cardDesign.tagline || '', logoUrl: me.cardDesign.logoUrl || '', logo: undefined as string | null | undefined });
  const [err, setErr] = useState('');
  const [ok, setOk] = useState('');
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setErr(''); setOk('');
    try { const r = await api.put('/desk/card-design', { color: f.color, accent: f.accent, tagline: f.tagline || null, logo: f.logo }); setOk('Saved. New cards use this design.'); onSaved(r.data); } catch (x) { setErr(getErrorMessage(x)); }
  };
  const design = { color: f.color, accent: f.accent, tagline: f.tagline, logoUrl: f.logo === null ? null : f.logo || f.logoUrl || null };
  return (
    <form className="card" onSubmit={save}>
      <h3 style={{ marginTop: 0 }}>Our N-Health card</h3>
      <p className="page-subtitle" style={{ marginTop: 0 }}>Every card issued at {me.facility.name} carries this design. Cards work at every public facility.</p>
      {err && <div className="error-text">{err}</div>}
      {ok && <div style={{ fontSize: 13, marginBottom: 8, color: 'var(--success)' }}>{ok}</div>}
      <div style={{ display: 'flex', gap: 24, flexWrap: 'wrap', alignItems: 'flex-start' }}>
        <div style={{ flex: '1 1 260px', maxWidth: 360 }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <div className="field"><label>Main colour</label><input type="color" value={f.color} onChange={(e) => setF({ ...f, color: e.target.value })} style={{ height: 40, padding: 2 }} /></div>
            <div className="field"><label>Stripe colour</label><input type="color" value={f.accent} onChange={(e) => setF({ ...f, accent: e.target.value })} style={{ height: 40, padding: 2 }} /></div>
          </div>
          <div className="field"><label>Line under the title</label><input value={f.tagline} maxLength={60} onChange={(e) => setF({ ...f, tagline: e.target.value })} placeholder={me.facility.name} /></div>
          <div className="field"><label>Logo</label>
            <div className="row-actions">
              <label style={{ cursor: 'pointer', fontSize: 14, fontWeight: 600, textTransform: 'none', color: 'var(--primary)', margin: 0 }}>
                <input type="file" accept="image/png,image/jpeg,image/webp" style={{ display: 'none' }} onChange={(e) => { const file = e.target.files?.[0]; if (file) fileToDataUrl(file, 240, (v) => setF((x: any) => ({ ...x, logo: v }))); }} />Upload a logo
              </label>
              {(f.logo || f.logoUrl) && <button type="button" className="outline" onClick={() => setF({ ...f, logo: null, logoUrl: '' })}>Remove logo</button>}
            </div>
          </div>
          <button type="submit">Save card design</button>
        </div>
        <NhCard preview patient={{ name: 'Amina Sani Bello', patientNo: 'KN-1234567', cardNumber: '601234567894', sex: 'F', dateOfBirth: '1990-05-14', kschmaId: 'KSCHMA-000123' }} facility={me.facility} design={design} qr="NHEALTH:KN-1234567:601234567894" />
      </div>
    </form>
  );
}

/** Front desk at a public facility: find or register the patient, check them in, keep the facility record current. Works offline. */
export function DeskPage() {
  const online = useOnline();
  const [me, setMeRaw] = useState<any>(() => { try { return withDefaults(JSON.parse(localStorage.getItem(ME_KEY) || 'null')); } catch { return null; } });
  const setMe = (v: any) => setMeRaw(withDefaults(v));
  const [err, setErr] = useState('');
  const [tab, setTab] = useState<'patients' | 'register' | 'facility' | 'today'>('patients');
  const [q, setQ] = useState('');
  const [found, setFound] = useState<any[] | null>(null);
  const [patient, setPatient] = useState<any>(null);
  const [card, setCard] = useState<{ p: any; fromRegister: boolean } | null>(null);
  const [notice, setNotice] = useState('');
  const [scan, setScan] = useState(false);
  const fid: string | undefined = me?.facility?.id;
  const queue = useQueue(fid);

  const load = useCallback(() => api.get('/desk/me').then((r) => { setMe(r.data); localStorage.setItem(ME_KEY, JSON.stringify(r.data)); setErr(''); }).catch((x) => { if (!isOfflineError(x)) setErr(getErrorMessage(x)); }), []);
  useEffect(() => { load(); }, [load]);
  // keep the offline patient list fresh, and send what is waiting whenever the connection is back
  const sync = useCallback(async () => {
    if (!fid || !navigator.onLine) return;
    const waiting = readQueue(fid).length;
    if (waiting) { const r = await syncQueue(fid); if (r.sent) { setNotice(`${r.sent} record${r.sent === 1 ? '' : 's'} saved on this device ${r.sent === 1 ? 'was' : 'were'} sent.`); load(); } }
    refreshCache(fid).catch(() => null);
  }, [fid, load]);
  useEffect(() => { if (online) sync(); }, [online, sync]);
  useEffect(() => { const t = setInterval(() => { if (navigator.onLine) sync(); }, 60000); return () => clearInterval(t); }, [sync]);

  const runSearch = async (text: string) => {
    setPatient(null); setCard(null); setNotice('');
    if (!fid) return;
    if (!online) { setFound(searchOffline(fid, text)); return; }
    try {
      const remote = (await api.get('/desk/patients', { params: { q: text } })).data;
      const local = searchOffline(fid, text).filter((p) => p.pending);
      setFound([...local, ...remote]);
    } catch (x) { if (isOfflineError(x)) setFound(searchOffline(fid, text)); else setErr(getErrorMessage(x)); }
  };
  const onScan = useCallback((t: string) => { setScan(false); setQ(t); runSearch(t); }, [fid, online]); // eslint-disable-line react-hooks/exhaustive-deps

  if (err && !me) return <div><h1 className="page-title">Front desk</h1><div className="error-text">{err}</div></div>;
  if (!me) return online ? <p>Loading…</p> : <div><h1 className="page-title">Front desk</h1><div className="error-text">You are offline. Open the front desk once with a connection so it can be used offline.</div></div>;
  const cache = readCache(me.facility.id);
  return (
    <div>
      <h1 className="page-title">Front desk: {me.facility.name}</h1>
      <p className="page-subtitle">{[me.facility.lga, me.facility.state].filter(Boolean).join(', ')}</p>
      {(!online || queue.length > 0) && (
        <div className="card" style={{ marginBottom: 16, borderLeft: `4px solid ${online ? '#1A73E8' : '#B06000'}` }}>
          <b>{online ? 'Back online' : 'You are offline'}</b>
          <div style={{ fontSize: 13, marginTop: 4 }}>
            {online ? '' : `You can keep registering and checking in patients. ${cache.patients.length} patients of this facility are saved on this device for searching. `}
            {queue.length ? `${queue.length} record${queue.length === 1 ? '' : 's'} waiting to be sent${online ? '.' : ' when the connection returns.'}` : ''}
          </div>
          {queue.some((x) => x.error) && (
            <table style={{ marginTop: 8 }}><tbody>
              {queue.filter((x) => x.error).map((x) => <tr key={x.clientRef}><td>{x.label}</td><td className="error-text">{x.error}</td><td><button className="outline" onClick={() => window.confirm(`Remove "${x.label}" from this device? It will not be saved.`) && dropQueued(me.facility.id, x.clientRef)}>Remove</button></td></tr>)}
            </tbody></table>
          )}
          {online && queue.length > 0 && <div className="row-actions" style={{ marginTop: 8 }}><button className="outline" onClick={sync}>Send now</button></div>}
        </div>
      )}
      <div className="stat-grid">
        <StatTile value={me.visitsToday} label="Checked in today" onClick={() => setTab('today')} />
        <StatTile value={me.registeredToday} label="Registered today" />
        <StatTile value={me.resource ? `${me.resource.staffOnDuty} / ${me.resource.staffTotal}` : '–'} label="Staff on duty" onClick={() => setTab('facility')} />
        <StatTile value={me.resource ? `${me.resource.bedsOccupied} / ${me.resource.bedsTotal}` : '–'} label="Beds in use" onClick={() => setTab('facility')} />
      </div>
      <div className="row-actions" role="tablist" style={{ margin: '16px 0', flexWrap: 'wrap' }}>
        {([['patients', 'Find a patient'], ['register', 'Register new patient'], ['facility', 'Facility record and card'], ['today', 'Recent check-ins']] as const).map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? '' : 'outline'} onClick={() => { setTab(k); setNotice(''); }}>{l}</button>)}
      </div>
      {notice && <div className="card" style={{ marginBottom: 16, color: 'var(--success)' }}>{notice}</div>}
      {tab === 'patients' && (
        <>
          <form onSubmit={(e) => { e.preventDefault(); runSearch(q); }} className="row-actions" style={{ marginBottom: 16, maxWidth: 640 }}>
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Phone number, patient number, card number or name" />
            <button type="submit">Search</button>
            {canScan() && <button type="button" className="outline" onClick={() => setScan(true)}>Scan card</button>}
          </form>
          {scan && <CardScanner onResult={onScan} onClose={() => setScan(false)} />}
          {card && <CardView patient={card.p} me={me} online={online} onClose={() => setCard(null)} onCheckIn={card.fromRegister ? () => { setPatient(card.p); setCard(null); } : undefined} />}
          {patient ? (
            <CheckIn key={patient.id || patient.clientRef} patient={patient} me={me} online={online} onDone={(off) => { setNotice(off ? `${patient.name} is checked in. Saved on this device; it will be sent when the connection returns.` : `${patient.name} (${patient.patientNo}) is checked in.`); setPatient(null); setFound(null); setQ(''); if (!off) load(); }} />
          ) : found && (
            <div className="card" style={{ padding: 0, maxWidth: 720 }}>
              <table>
                <tbody>
                  {found.map((p) => (
                    <tr key={p.id || p.clientRef}>
                      <td style={{ width: 56 }}>{p.facePhoto ? <img src={p.facePhoto} alt="" style={{ width: 44, height: 44, objectFit: 'cover', borderRadius: 6 }} /> : null}</td>
                      <td><b>{p.name}</b>{p.pending && <span className="badge badge-inactive" style={{ marginLeft: 6 }}>Not sent yet</span>}<div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{[p.patientNo, p.phone, p.cardNumber ? `Card ${groupCard(p.cardNumber)}` : ''].filter(Boolean).join(' · ')}</div></td>
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                        {p.id && online && <button className="outline" style={{ marginRight: 6 }} onClick={() => { setCard({ p, fromRegister: false }); setPatient(null); }}>Card</button>}
                        <button onClick={() => { setPatient(p); setCard(null); }}>Check in</button>
                      </td>
                    </tr>
                  ))}
                  {!found.length && <tr><td className="page-subtitle">No patient found{online ? '' : ' on this device'}. <button className="outline" onClick={() => setTab('register')}>Register them</button></td></tr>}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
      {tab === 'register' && <RegisterForm me={me} online={online} onDone={(p, off) => { setTab('patients'); setFound(null); setPatient(null); setCard({ p, fromRegister: true }); setNotice(off ? `${p.name} is saved on this device. The patient number and card are issued when the connection returns.` : `Patient number ${p.patientNo} and card ${groupCard(p.cardNumber)} for ${p.name}. Print the card, then check them in.`); if (!off) load(); }} />}
      {tab === 'facility' && (
        <div style={{ display: 'grid', gap: 16 }}>
          {online ? <CardDesignEditor me={me} onSaved={(d) => { const next = { ...me, cardDesign: d }; setMe(next); localStorage.setItem(ME_KEY, JSON.stringify(next)); }} /> : <div className="card">Connect to change the card design.</div>}
          {online ? <Resources initial={me.resource} onSaved={load} /> : <div className="card">Connect to update the facility record.</div>}
        </div>
      )}
      {tab === 'today' && (
        <div className="card" style={{ padding: 0 }}>
          <table>
            <thead><tr><th>Time</th><th>Patient</th><th>Service</th><th>Identity</th><th>KSCHMA</th></tr></thead>
            <tbody>
              {queue.filter((x) => x.kind === 'visit').map((x) => <tr key={x.clientRef}><td>{new Date(x.occurredAt).toLocaleString('en-NG', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</td><td>{x.label.replace(/^Check in /, '')} <span className="badge badge-inactive">Not sent yet</span></td><td>{nice(x.body.service)}</td><td>{nice(x.body.verifiedBy)}</td><td>{x.body.kschmaCovered ? 'Yes' : ''}</td></tr>)}
              {me.recent.map((v: any) => <tr key={v.id}><td>{new Date(v.createdAt).toLocaleString('en-NG', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</td><td>{v.patient?.name} <span style={{ color: 'var(--text-secondary)', fontSize: 12 }}>{v.patient?.patientNo}</span></td><td>{nice(v.service)}</td><td>{v.verifiedBy === 'NONE' ? <span className="badge badge-inactive">Not confirmed</span> : v.faceMatch === 'DIDIT_APPROVED' ? `Face match${v.faceScore != null ? ` (${Math.round(v.faceScore)}%)` : ''}` : v.faceMatch === 'MANUAL' ? 'Face (by eye)' : nice(v.verifiedBy)}</td><td>{v.kschmaCovered ? 'Yes' : ''}</td></tr>)}
              {!me.recent.length && !queue.length && <tr><td colSpan={5} className="page-subtitle">No check-ins yet.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
