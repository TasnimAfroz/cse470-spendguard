import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { api } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { ROLE_LABEL, type Role } from '../api/types';

interface NavItem { to: string; label: string; feature: string; roles?: Role[] }
interface NavGroup { title: string | null; items: NavItem[] }

const FINANCE: Role[] = ['FINANCE_ADMIN', 'FINANCE_MANAGER'];
const MANAGERS: Role[] = ['FINANCE_ADMIN', 'FINANCE_MANAGER', 'DEPARTMENT_MANAGER'];

/** The menu, grouped by what people come to do. The feature numbers stay visible for the course demo. */
const NAV: NavGroup[] = [
  { title: null, items: [{ to: '/', label: 'Overview', feature: '' }] },
  {
    title: 'Spending',
    items: [
      { to: '/cards', label: 'Cards', feature: 'F5–F7' },
      { to: '/simulator', label: 'Payment simulator', feature: 'F8' },
      { to: '/transactions', label: 'Transactions', feature: 'F9' },
      { to: '/receipts', label: 'Receipts', feature: 'F14–15' },
      { to: '/subscriptions', label: 'Subscriptions', feature: 'F16' },
    ],
  },
  {
    title: 'Controls',
    items: [
      { to: '/limit-requests', label: 'Limit requests', feature: 'F12' },
      { to: '/overrides', label: 'Emergency overrides', feature: 'F13' },
      { to: '/alerts', label: 'Alerts', feature: 'F17' },
      { to: '/fx-rates', label: 'Exchange rates', feature: 'F10' },
    ],
  },
  {
    title: 'Money',
    items: [
      { to: '/wallets', label: 'Wallets', feature: 'F4', roles: MANAGERS },
      { to: '/budgets', label: 'Budgets', feature: 'F11', roles: MANAGERS },
      { to: '/analytics', label: 'Analytics', feature: 'F18', roles: MANAGERS },
      { to: '/accounting', label: 'Accounting', feature: 'F19', roles: FINANCE },
    ],
  },
  {
    title: 'Organisation',
    items: [
      { to: '/company', label: 'Company', feature: 'F1', roles: FINANCE },
      { to: '/departments', label: 'Departments', feature: 'F2' },
      { to: '/employees', label: 'Employees', feature: 'F3', roles: MANAGERS },
      { to: '/audit', label: 'Audit trail', feature: 'F20', roles: FINANCE },
    ],
  },
];

export default function Layout() {
  const { me, signOut, hasRole } = useAuth();
  const nav = useNavigate();
  const location = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);
  // F17: open-alert count on the menu, refreshed on every page change and every minute.
  const [alerts, setAlerts] = useState<{ open: number; high: number } | null>(null);
  useEffect(() => {
    setMenuOpen(false);
    if (!me) return;
    const load = () => api.alertSummary().then(setAlerts).catch(() => setAlerts(null));
    load();
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
  }, [me, location.pathname]);
  if (!me) return null;

  const groups = NAV.map((g) => ({ ...g, items: g.items.filter((n) => !n.roles || hasRole(...n.roles)) })).filter((g) => g.items.length);

  return (
    <div className="shell">
      <aside className={`sidebar ${menuOpen ? 'open' : ''}`}>
        <div className="sidebar-top">
          <div className="brand">
            <svg width="20" height="16" viewBox="0 0 20 16" aria-hidden="true"><rect x=".75" y=".75" width="18.5" height="14.5" rx="3" fill="none" stroke="currentColor" strokeWidth="1.5" /><path d="M.75 5h18.5" stroke="currentColor" strokeWidth="1.5" /></svg>
            <span className="brand-name">SpendGuard</span>
          </div>
          <button className="btn btn-sm menu-toggle" onClick={() => setMenuOpen(!menuOpen)} aria-expanded={menuOpen}>{menuOpen ? 'Close' : 'Menu'}</button>
        </div>
        <nav aria-label="Main">
          {groups.map((g) => (
            <div className="nav-group" key={g.title ?? 'top'}>
              {g.title && <div className="nav-group-title">{g.title}</div>}
              {g.items.map((n) => (
                <NavLink key={n.to} to={n.to} end={n.to === '/'} className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>
                  <span>
                    {n.label}
                    {n.to === '/alerts' && alerts && alerts.open > 0 && <span className={`nav-count ${alerts.high ? 'hot' : ''}`} title={`${alerts.open} open, ${alerts.high} high`}>{alerts.open}</span>}
                  </span>
                  {n.feature && <span className="nav-feature">{n.feature}</span>}
                </NavLink>
              ))}
            </div>
          ))}
        </nav>
        <div className="sidebar-foot">
          <div className="me-name">{me.name}</div>
          <div className="me-role">{ROLE_LABEL[me.role]}{me.departmentName ? `, ${me.departmentName}` : ''}</div>
          <div className="sidebar-links">
            <NavLink to="/account">Password</NavLink>
            <button className="link-btn" onClick={() => { signOut(); nav('/', { replace: true }); }}>Sign out</button>
          </div>
        </div>
      </aside>
      <main className="content">
        {me.mustChangePassword && (
          <div className="alert alert-warning">You are using a temporary password. <NavLink to="/account">Set your own password</NavLink>.</div>
        )}
        <Outlet />
      </main>
    </div>
  );
}
