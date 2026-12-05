import { useCallback, useEffect, useState } from 'react';
import { api, getErrorMessage } from '../api/client';

/**
 * Super admin → App updates. Every release in the app's "What's new" notes, and which ones were announced to all
 * users. Admins pick which updates are worth a notification; each can be announced once.
 */
const fmt = (d?: string | null) => (d ? new Date(d).toLocaleString() : '—');

export function ReleasesPage() {
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState('');
  const [edit, setEdit] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try { setData((await api.get('/admin-ops/releases')).data); setError(''); } catch (e) { setError(getErrorMessage(e)); }
  }, []);
  useEffect(() => { load(); }, [load]);
  // Refresh while an announcement is still sending.
  useEffect(() => {
    if (!data?.releases?.some((r: any) => r.announced?.status === 'SENDING')) return;
    const t = setTimeout(load, 4000);
    return () => clearTimeout(t);
  }, [data, load]);

  const setAuto = async (auto: boolean) => {
    try { await api.put('/admin-ops/releases/settings', { auto }); load(); } catch (e) { alert(getErrorMessage(e)); }
  };
  const send = async () => {
    if (!window.confirm(`Send "${edit.title}" to every user?`)) return;
    setBusy(true);
    try { await api.post('/admin-ops/releases/announce', { version: edit.version, title: edit.title, body: edit.body }); setEdit(null); load(); } catch (e) { alert(getErrorMessage(e)); } finally { setBusy(false); }
  };

  return (
    <div>
      <h1 className="page-title">App updates</h1>
      <p className="page-subtitle">Every update shows "Update now" and its notes inside the app. Choose which updates are also sent to all users as a notification. Each update can be announced once.</p>
      {error && <div className="error-text">{error}</div>}
      {data && (
        <div className="card">
          <label><input type="checkbox" checked={data.auto} onChange={(e) => setAuto(e.target.checked)} /> Announce every new update automatically after deploy (except ones marked silent)</label>
        </div>
      )}
      <div className="card" style={{ padding: 0, overflowX: 'auto' }}>
        <table>
          <thead><tr><th>Version</th><th>Update</th><th>Announced</th><th></th></tr></thead>
          <tbody>
            {data?.releases?.map((r: any) => (
              <tr key={r.version}>
                <td>{r.version}<br /><small>{r.date}</small>{r.announce === false && <><br /><small>silent</small></>}</td>
                <td><b>{r.title}</b><ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>{(r.items || []).map((i: string, k: number) => <li key={k}><small>{i}</small></li>)}</ul></td>
                <td>{r.announced ? <>{r.announced.status === 'SENDING' ? 'Sending…' : `Sent to ${r.announced.sent}`}<br /><small>{fmt(r.announced.at)}</small></> : '—'}</td>
                <td>{!r.announced && <button onClick={() => setEdit({ version: r.version, ...r.suggested })}>📣 Announce</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {data && !data.releases.length && <div className="empty-state" style={{ padding: 20 }}>No release notes found.</div>}
      </div>
      {edit && (
        <div className="modal-backdrop" onClick={() => setEdit(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 560 }}>
            <h3>Announce {edit.version} to all users</h3>
            <label className="field">Title<input value={edit.title} maxLength={80} onChange={(e) => setEdit({ ...edit, title: e.target.value })} /></label>
            <label className="field">Message<textarea rows={4} value={edit.body} maxLength={400} onChange={(e) => setEdit({ ...edit, body: e.target.value })} /></label>
            <p className="page-subtitle">Users get it in the app and as a push notification; tapping it opens Update now.</p>
            <div className="toolbar"><button disabled={busy || !edit.title.trim() || !edit.body.trim()} onClick={send}>📣 Send to all users</button><button className="outline" onClick={() => setEdit(null)}>Cancel</button></div>
          </div>
        </div>
      )}
    </div>
  );
}
