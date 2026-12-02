import React, { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { adminApi, AdminUser } from '../api/admin';
import { api, getErrorMessage } from '../api/client';
import { useAuth } from '../context/AuthContext';

const ROLES = ['PATIENT', 'DOCTOR', 'NURSE', 'PHARMACY', 'LAB', 'AMBULANCE', 'INSTITUTION'];
const roleLabel = (r: string) => ({ LAB: 'DIAGNOSTIC CENTER', INSTITUTION: 'HOSPITAL / CLINIC' } as Record<string, string>)[r] || r;

export function UsersPage() {
  const { user: me } = useAuth();
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [params, setParams] = useSearchParams();
  const [role, setRole] = useState(params.get('role') || '');
  const openToWork = params.get('openToWork') === '1';
  const [verified, setVerified] = useState(params.get('verified') || '');
  const [msg, setMsg] = useState('');
  const [search, setSearch] = useState(params.get('q') || '');
  const [isActive, setIsActive] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const pageSize = 25;

  const load = useCallback(() => {
    adminApi
      .listUsers({ role: role || undefined, search: search || undefined, isActive: isActive || undefined, page, openToWork: openToWork ? '1' : undefined, verified: verified || undefined })
      .then((res) => {
        setUsers(res.users);
        setTotal(res.total);
      })
      .catch(() => {});
  }, [role, search, isActive, page, openToWork, verified]);

  /** Emails a "confirm your email" reminder: to one person, or (no ids) to every unverified account. */
  const remind = async (ids?: string[]) => {
    if (!ids && !window.confirm('Email a "confirm your email" reminder to every account that has not verified? People reminded in the last 12 hours are skipped.')) return;
    setMsg('');
    try { const r = await api.post('/admin/users/verify-reminders', ids ? { ids } : {}); setMsg(r.data.sent ? `Reminder sent to ${r.data.sent} ${r.data.sent === 1 ? 'person' : 'people'}${r.data.skipped ? ` (${r.data.skipped} reminded in the last 12 hours, skipped)` : ''}.` : 'Nobody to remind right now (already reminded in the last 12 hours).'); load(); }
    catch (err) { alert(getErrorMessage(err)); }
  };

  useEffect(() => { load(); }, [load]);

  // Super admins only: e.g. someone who signed up as a patient but is a nurse. They are signed out to apply it.
  const changeRole = async (u: AdminUser, role: string) => {
    if (!window.confirm(`Change ${u.name} from ${roleLabel(u.role)} to ${roleLabel(role)}?\n\nThey will be signed out, and a new provider must upload documents and be approved before serving patients.`)) return;
    setBusyId(u.id);
    try { await api.patch(`/admin/users/${u.id}/role`, { role }); load(); } catch (err) { alert(getErrorMessage(err)); } finally { setBusyId(null); }
  };

  const toggleStatus = async (u: AdminUser) => {
    setBusyId(u.id);
    try {
      await adminApi.setUserStatus(u.id, !u.isActive);
      load();
    } catch (err) {
      alert(getErrorMessage(err));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div>
      <h1 className="page-title">Users</h1>
      <p className="page-subtitle">Every account across every role, in one place.</p>

      <div className="toolbar">
        <input placeholder="Search name or email" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
        <select value={role} onChange={(e) => { setRole(e.target.value); setPage(1); }}>
          <option value="">All roles</option>
          {ROLES.map((r) => <option key={r} value={r}>{roleLabel(r)}</option>)}
        </select>
        {openToWork && <button className="outline" onClick={() => { params.delete('openToWork'); setParams(params); setPage(1); }}>Open to work only ✕</button>}
        <select value={verified} onChange={(e) => { setVerified(e.target.value); setPage(1); }} aria-label="Email verification">
          <option value="">Email: all</option>
          <option value="no">Email not verified</option>
          <option value="yes">Email verified</option>
        </select>
        {verified === 'no' && <button onClick={() => remind()}>📧 Remind all unverified</button>}
        <select value={isActive} onChange={(e) => { setIsActive(e.target.value); setPage(1); }}>
          <option value="">All statuses</option>
          <option value="true">Active</option>
          <option value="false">Suspended</option>
        </select>
      </div>

      {msg && <div className="success-text" style={{ marginBottom: 12 }}>{msg}</div>}
      <div className="card" style={{ padding: 0 }}>
        {users.length === 0 ? (
          <div className="empty-state">No users match these filters.</div>
        ) : (
          <table className="users-table">
            <thead>
              <tr><th>Name</th><th>Email</th><th>Role</th><th>Status</th><th>Joined</th><th></th></tr>
            </thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.id}>
                  <td data-label="Name"><Link to={`/users/${u.id}`}>{u.name}</Link></td>
                  <td data-label="Email" className="users-email">{u.email}
                    <div>{u.emailVerifiedAt ? <span className="badge badge-active">✓ Verified</span> : <span className="badge badge-inactive" title={u.verifyRemindedAt ? `Last reminder ${new Date(u.verifyRemindedAt).toLocaleString()}` : 'No reminder yet'}>Not verified{u.verifyRemindersSent ? ` · reminded ${u.verifyRemindersSent}×` : ''}</span>}</div></td>
                  <td data-label="Role">{me?.isSuperAdmin && u.role !== 'ADMIN' ? (
                    <select className="role-select" value={u.role} disabled={busyId === u.id} onChange={(e) => changeRole(u, e.target.value)} aria-label={`Role of ${u.name}`}>
                      {ROLES.map((r) => <option key={r} value={r}>{roleLabel(r)}</option>)}
                    </select>
                  ) : <span className="badge badge-role">{roleLabel(u.role)}</span>}</td>
                  <td data-label="Status">
                    <span className={`badge ${u.isActive ? 'badge-active' : 'badge-inactive'}`}>
                      {u.isActive ? 'Active' : 'Suspended'}
                    </span>
                  </td>
                  <td data-label="Joined">{new Date(u.createdAt).toLocaleDateString()}</td>
                  <td className="row-actions">
                    {u.role !== 'ADMIN' && <Link className="button outline" to={'/kyc?q=' + encodeURIComponent(u.email || '')} title="Identity documents this person sent (all, including approved)">🪪 ID files</Link>}
                    {!u.emailVerifiedAt && u.isActive && u.role !== 'ADMIN' && <button className="outline" onClick={() => remind([u.id])} title="Email a reminder to confirm their email">📧 Remind</button>}{' '}
                    <button
                      className={u.isActive ? 'danger' : ''}
                      onClick={() => toggleStatus(u)}
                    >
                      {u.isActive ? 'Suspend' : 'Reactivate'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="pagination">
        <span>{total} total users</span>
        <div className="row-actions">
          <button className="outline" onClick={() => setPage((p) => p - 1)}>Previous</button>
          <button className="outline" onClick={() => setPage((p) => p + 1)}>Next</button>
        </div>
      </div>
    </div>
  );
}
