import React, { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, getErrorMessage } from '../api/client';

/** Appointments, orders, emergencies, payments and top-ups behind the dashboard tiles, with the people involved. */
const KINDS: [string, string, string[]][] = [
  ['appointments', 'Appointments', ['PENDING', 'CONFIRMED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED']],
  ['orders', 'Pharmacy orders', ['PENDING', 'PROCESSING', 'READY', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED']],
  ['emergencies', 'Emergencies', ['REQUESTED', 'ACCEPTED', 'EN_ROUTE', 'ARRIVED', 'COMPLETED', 'CANCELLED']],
  ['payments', 'Payments', ['PENDING', 'CONFIRMED', 'EXPIRED', 'CANCELLED', 'FAILED']],
  ['topups', 'Card & gateway payments', ['pending', 'success', 'failed', 'abandoned']],
  ['coins', 'Coin balances', []],
];
const naira = (n: number) => '₦' + Number(n || 0).toLocaleString();
const OPEN_LABEL: Record<string, string> = { appointments: 'Pending only', orders: 'Not yet delivered', emergencies: 'Still open', payments: 'Awaiting confirmation' };

export function ActivityPage() {
  const [params, setParams] = useSearchParams();
  const kind = params.get('kind') || 'appointments';
  const status = params.get('status') || '';
  const open = params.get('open') === '1';
  const days = params.get('days') || '30';
  const [rows, setRows] = useState<any[] | null>(null);
  const [error, setError] = useState('');
  const set = (k: string, v: string) => { const p = new URLSearchParams(params); if (v) p.set(k, v); else p.delete(k); if (k === 'kind') { p.delete('status'); p.delete('open'); } if (k === 'status') p.delete('open'); setParams(p); };
  useEffect(() => {
    setRows(null);
    api.get('/admin-ops/activity', { params: { kind, status: status || undefined, open: open ? '1' : undefined, days } })
      .then((r) => { setRows(r.data.rows); setError(''); }).catch((e) => setError(getErrorMessage(e)));
  }, [kind, status, open, days]);
  const meta = KINDS.find((k) => k[0] === kind) || KINDS[0];
  return (
    <div>
      <h1 className="page-title">Activity</h1>
      <p className="page-subtitle">What is happening across N-Health. Open a person's account to contact, verify or suspend them.</p>
      <div className="tabs" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
        {KINDS.map(([k, l]) => <button key={k} className={k === kind ? '' : 'outline'} onClick={() => set('kind', k)}>{l}</button>)}
      </div>
      <div className="card">
        <div className="toolbar">
          <select value={open ? '__open' : status} onChange={(e) => { const v = e.target.value; if (v === '__open') { const p = new URLSearchParams(params); p.delete('status'); p.set('open', '1'); setParams(p); } else set('status', v); }}>
            <option value="">All statuses</option>
            {OPEN_LABEL[kind] && <option value="__open">{OPEN_LABEL[kind]}</option>}
            {meta[2].map((s) => <option key={s} value={s}>{s.replace(/_/g, ' ')}</option>)}
          </select>
          <select value={days} onChange={(e) => set('days', e.target.value)}>
            {['1', '7', '30', '90', '365'].map((d) => <option key={d} value={d}>Last {d === '1' ? '24 hours' : d + ' days'}</option>)}
          </select>
        </div>
        {error && <div className="error-text">{error}</div>}
        {!rows ? <div className="empty-state">Loading…</div> : rows.length === 0 ? <div className="empty-state">Nothing here for these filters.</div> : (
          <table className="users-table">
            <thead><tr><th>{kind === 'coins' ? 'Last change' : 'When'}</th><th>{kind === 'coins' ? 'Role' : 'Status'}</th><th>Details</th><th>Amount</th><th>People</th></tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.id}>
                <td data-label="When">{new Date(r.at).toLocaleString()}</td>
                <td data-label="Status"><span className={`badge ${/COMPLETED|DELIVERED|CONFIRMED|success/.test(r.status) ? 'badge-active' : /CANCEL|FAIL|EXPIRED|abandoned/.test(r.status) ? 'badge-inactive' : 'badge-role'}`}>{String(r.status).replace(/_/g, ' ')}</span></td>
                <td data-label="Details">{r.detail}</td>
                <td data-label="Amount">{r.amount == null ? '—' : naira(r.amount)}{kind === 'coins' ? ' in coins' : ''}</td>
                <td data-label="People">{r.people.map((p: any) => <div key={p.label + p.userId}><span className="page-subtitle">{p.label}:</span> <Link to={`/users/${p.userId}`}>{p.name}</Link></div>)}</td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </div>
    </div>
  );
}
