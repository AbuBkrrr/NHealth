import React, { useEffect, useState } from 'react';
import { api, getErrorMessage } from '../api/client';

type Num = { label: string; number: string };
const STATUS: Record<string, [string, string]> = { OPEN: ['badge-inactive', 'Waiting for a crew'], ACCEPTED: ['badge-active', 'Crew responding'], CLOSED: ['badge-role', 'Closed'] };

/** Super admin: the USSD emergency line (code to dial, each state's numbers) and the latest calls. */
export function UssdPage() {
  const [d, setD] = useState<any>(null);
  const [code, setCode] = useState('');
  const [defaultState, setDefaultState] = useState('Kano');
  const [numbers, setNumbers] = useState<Record<string, Num[]>>({});
  const [state, setState] = useState('Kano');
  const [msg, setMsg] = useState('');
  const load = () => api.get('/admin/ussd').then((r) => {
    setD(r.data); setCode(r.data.settings.code || ''); setDefaultState(r.data.settings.defaultState || 'Kano'); setNumbers(r.data.settings.numbers || {});
  }).catch((e) => setMsg(getErrorMessage(e)));
  useEffect(() => { load(); }, []);

  const list = numbers[state] || [];
  const setList = (l: Num[]) => setNumbers({ ...numbers, [state]: l });
  const save = async () => {
    setMsg('');
    try { await api.put('/admin/ussd', { code, defaultState, numbers }); setMsg('Saved.'); load(); } catch (e) { setMsg(getErrorMessage(e)); }
  };
  if (!d) return <div className="empty-state">{msg || 'Loading…'}</div>;

  return (
    <div>
      <h1 className="page-title">USSD emergency line</h1>
      <p className="page-subtitle">People dial a short code on any phone, with no data, to reach ambulances, open emergency rooms and emergency numbers in their LGA.</p>

      <div className="card">
        <h3>What callers see</h3>
        <pre style={{ background: 'var(--bg)', padding: 12, borderRadius: 8, fontSize: 14, whiteSpace: 'pre-wrap' }}>{`N-Health emergency (${defaultState})
1. Ambulance
2. Open emergency rooms
3. Emergency numbers
4. Change state`}</pre>
        <ul style={{ margin: '8px 0 0 18px', lineHeight: 1.6 }}>
          <li><b>Ambulance:</b> the caller picks their LGA, then either alerts the ambulances on duty there (each crew gets an app alert and an SMS; the first to accept calls back) or just gets their numbers.</li>
          <li><b>Open emergency rooms:</b> hospitals in the LGA whose emergency room is open on N-Health, then other hospitals with a phone number.</li>
          <li><b>Emergency numbers:</b> the numbers you set below for the caller's state, and 112.</li>
        </ul>
      </div>

      <div className="card">
        <h3>Set up</h3>
        <div className="field"><label>Code people dial</label><input value={code} onChange={(e) => setCode(e.target.value)} placeholder="*347*123#" /></div>
        <div className="field"><label>Start callers in this state (when we don't know theirs)</label>
          <select value={defaultState} onChange={(e) => setDefaultState(e.target.value)}>{d.states.map((s: string) => <option key={s} value={s}>{s}</option>)}</select>
        </div>
        <p style={{ marginTop: 8 }}>Callback URL to give your USSD provider (Africa's Talking: USSD → Service codes → Callback URL):</p>
        <code style={{ wordBreak: 'break-all' }}>{d.callbackUrl}</code>
        <p style={{ marginTop: 8 }}>
          {d.keySet ? <span className="badge badge-active">Callback key is set on the server</span> : <span className="badge badge-inactive">Callback key not set: add USSD_CALLBACK_KEY (16+ characters) to the server settings, then use it in place of &lt;USSD_CALLBACK_KEY&gt;</span>}
        </p>
      </div>

      <div className="card">
        <h3>Emergency numbers by state</h3>
        <div className="field"><label>State</label>
          <select value={state} onChange={(e) => setState(e.target.value)}>{d.states.map((s: string) => <option key={s} value={s}>{s}{numbers[s]?.length ? ` (${numbers[s].length})` : ''}</option>)}</select>
        </div>
        {list.map((n, i) => (
          <div className="row-actions" key={i} style={{ marginBottom: 8 }}>
            <input value={n.label} placeholder="e.g. State ambulance service" onChange={(e) => setList(list.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} />
            <input value={n.number} placeholder="Phone number" onChange={(e) => setList(list.map((x, j) => (j === i ? { ...x, number: e.target.value } : x)))} />
            <button className="outline" type="button" onClick={() => setList(list.filter((_, j) => j !== i))}>Remove</button>
          </div>
        ))}
        {list.length < 4 && <button className="outline" type="button" onClick={() => setList([...list, { label: '', number: '' }])}>Add a number</button>}
        <p style={{ marginTop: 8, color: 'var(--text-secondary)' }}>Up to 4 per state. 112 (national emergency) is always shown last.</p>
      </div>

      <div className="row-actions"><button type="button" onClick={save}>Save</button>{msg && <span>{msg}</span>}</div>

      <div className="card" style={{ marginTop: 16 }}>
        <h3>Latest calls</h3>
        {!d.alerts.length ? <p>No ambulance calls yet.</p> : (
          <table className="users-table">
            <thead><tr><th>When</th><th>Caller</th><th>Where</th><th>Crews alerted</th><th>Status</th><th>Crew</th></tr></thead>
            <tbody>
              {d.alerts.map((a: any) => (
                <tr key={a.id}>
                  <td>{new Date(a.createdAt).toLocaleString('en-NG', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</td>
                  <td>{a.phone}</td>
                  <td>{a.lga ? `${a.lga}, ` : ''}{a.state}</td>
                  <td>{a.notified}</td>
                  <td><span className={`badge ${(STATUS[a.status] || STATUS.OPEN)[0]}`}>{(STATUS[a.status] || STATUS.OPEN)[1]}</span></td>
                  <td>{a.vehicleNumber || '-'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
