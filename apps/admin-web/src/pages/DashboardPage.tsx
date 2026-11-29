import React, { useEffect, useState } from 'react';
import { adminApi, Stats } from '../api/admin';
import { StatTile } from '../components/StatTile';

const ROLE_LABEL: Record<string, string> = {
  PATIENT: 'Patients',
  DOCTOR: 'Doctors',
  PHARMACY: 'Pharmacies',
  LAB: 'Diagnostic centers',
  AMBULANCE: 'Ambulances',
  NURSE: 'Nurses',
  ADMIN: 'Admins',
};

export function DashboardPage() {
  const [stats, setStats] = useState<Stats | null>(null);

  useEffect(() => {
    adminApi.getStats().then(setStats).catch(() => {});
  }, []);

  if (!stats) return <p>Loading...</p>;

  return (
    <div>
      <h1 className="page-title">Dashboard</h1>
      <p className="page-subtitle">A live snapshot across every role and module.</p>

      <div className="stat-grid">
        {Object.entries(stats.usersByRole).map(([role, count]) => (
          <StatTile key={role} value={count} label={ROLE_LABEL[role] ?? role} to={`/users?role=${role}`} hint="See accounts" />
        ))}
      </div>

      <div className="stat-grid">
        <StatTile value={stats.pendingAppointments} label="Pending appointments" to="/activity?kind=appointments&open=1" hint="Review" />
        <StatTile value={stats.pendingPayments} label="Payments awaiting confirmation" to="/activity?kind=payments&open=1" hint="Review" />
        <StatTile value={stats.openEmergencies} label="Open emergencies" to="/activity?kind=emergencies&open=1" hint="Follow up" />
        <StatTile value={`₦${stats.totalDonations.toLocaleString()}`} label="Total donations received" to="/campaigns" hint="Campaigns" />
      </div>
    </div>
  );
}
