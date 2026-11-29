import React from 'react';
import { Link } from 'react-router-dom';

/** A dashboard number. With `to` it is a link to the page where the admin acts on it; with `onClick`, a button. */
export function StatTile({ value, label, to, onClick, active, hint }: { value: React.ReactNode; label: string; to?: string; onClick?: () => void; active?: boolean; hint?: string }) {
  const body = (
    <>
      <div className="stat-number">{value}</div>
      <div className="stat-label">{label}</div>
      {(to || onClick) && <div className="stat-go">{hint || 'Open'} →</div>}
    </>
  );
  const cls = `stat-card${to || onClick ? ' stat-link' : ''}${active ? ' stat-active' : ''}`;
  if (to) return <Link to={to} className={cls} aria-label={`${label}: ${typeof value === 'string' || typeof value === 'number' ? value : ''}. ${hint || 'Open'}`}>{body}</Link>;
  if (onClick) return <button type="button" className={cls} onClick={onClick}>{body}</button>;
  return <div className={cls}>{body}</div>;
}
