import React, { useState, useEffect, useContext } from 'react';
import { NavLink, Link, useNavigate } from 'react-router-dom';
import {
  FiHome, FiMap, FiClock, FiBookOpen, FiCompass, FiMapPin, FiUsers, FiUser,
  FiLogOut, FiSun, FiMoon, FiChevronsLeft, FiChevronsRight, FiX, FiHelpCircle
} from 'react-icons/fi';
import { usePending } from '../context/PendingContext';
import { AuthContext } from '../context/AuthContext';
import { getImageUrl } from '../utils/api';
import { useBranding } from '../utils/branding';
import { getTheme, setTheme } from '../utils/theme';
import InstallApp from './InstallApp';

// The site's main menu for signed-in users.
// Wide screens: fixed on the left, can shrink to icons only (remembered on this device).
// Small screens: slides in from the left when the top bar's menu button is pressed.

const readCollapsed = () => {
  try { return localStorage.getItem('sidebarCollapsed') === '1'; } catch { return false; }
};

export const SidebarLogo = ({ settings, size }) => (
  <div className="sidebar-logo" style={{ width: size, height: size }}>
    {settings?.navbarLogo
      ? <img src={getImageUrl(settings.navbarLogo, size * 2)} alt="" />
      : <span>{settings?.navbarLogoText || 'RS'}</span>}
  </div>
);

const roleLabel = (role) => (role === 'SuperAdmin' ? 'Super Admin' : role);

const Sidebar = ({ open, onClose }) => {
  const { user, logout } = useContext(AuthContext);
  const { counts } = usePending();
  const navigate = useNavigate();
  const settings = useBranding();
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const [theme, setThemeState] = useState(getTheme);

  // The page layout reads this to leave room for the sidebar
  useEffect(() => {
    document.documentElement.dataset.sidebar = collapsed ? 'collapsed' : 'open';
    try { localStorage.setItem('sidebarCollapsed', collapsed ? '1' : '0'); } catch {}
  }, [collapsed]);
  useEffect(() => () => { delete document.documentElement.dataset.sidebar; }, []);

  // On phones: Escape closes the menu, and the page behind doesn't scroll while it's open
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    document.body.classList.add('sidebar-lock');
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.classList.remove('sidebar-lock');
    };
  }, [open, onClose]);

  if (!user) return null;

  const isStaff = user.role === 'Manager' || user.role === 'Admin';
  // Requests waiting: verifications and manager approvals are on the Dashboard, enrolment requests on the yatras
  const dashboardCount = (counts?.verifications?.count || 0) + (counts?.managers?.count || 0);
  const enrolmentCount = counts?.enrolments?.count || 0;
  const links = [
    { to: '/', label: 'Dashboard', icon: FiHome, end: true, badge: dashboardCount, badgeLabel: dashboardCount === 1 ? 'request waiting' : 'requests waiting' },
    isStaff && { to: '/yatra-management', label: 'Yatra Management', icon: FiMap, badge: enrolmentCount, badgeLabel: enrolmentCount === 1 ? 'enrolment request waiting' : 'enrolment requests waiting' },
    { to: '/previous-yatras', label: 'Previous Yatras', icon: FiClock },
    user.accountLevel && { to: '/ledger', label: 'Ledger', icon: FiBookOpen },
    user.role === 'SuperAdmin' && { to: '/all-yatras', label: 'Yatras', icon: FiCompass },
    user.role === 'SuperAdmin' && { to: '/centres', label: 'Centres', icon: FiMapPin },
    (user.role === 'Admin' || user.role === 'SuperAdmin') && { to: '/users', label: 'Users', icon: FiUsers },
    { to: '/help', label: 'Help & FAQs', icon: FiHelpCircle }
  ].filter(Boolean);

  const toggleTheme = () => {
    const next = theme === 'light' ? 'dark' : 'light';
    setTheme(next);
    setThemeState(next);
  };

  const handleLogout = () => {
    onClose();
    logout();
    navigate('/login');
  };

  const tip = (label) => (collapsed ? label : undefined);

  return (
    <>
      <div className={`sidebar-backdrop${open ? ' open' : ''}`} onClick={onClose} aria-hidden="true" />
      <aside className={`sidebar${open ? ' open' : ''}${collapsed ? ' collapsed' : ''}`} aria-label="Main menu">
        <div className="sidebar-head">
          <Link to="/" className="sidebar-brand" onClick={onClose} title={tip(settings?.navbarTitle || 'RupSan')}>
            <SidebarLogo settings={settings} size={44} />
            <span className="sidebar-title">{settings?.navbarTitle || 'RupSan'}</span>
          </Link>
          <button type="button" className="sidebar-close" onClick={onClose} aria-label="Close menu"><FiX aria-hidden="true" /></button>
        </div>

        <nav className="sidebar-nav">
          {links.map(({ to, label, icon: Icon, end, badge, badgeLabel }) => (
            <NavLink key={to} to={to} end={end} onClick={onClose} title={tip(badge ? `${label} (${badge} ${badgeLabel})` : label)}
              className={({ isActive }) => `sidebar-link${isActive ? ' active' : ''}`}>
              <Icon aria-hidden="true" className="sidebar-icon" />
              <span className="sidebar-label">{label}</span>
              {badge > 0 && <span className="sidebar-badge" aria-label={`${badge} ${badgeLabel}`}>{badge > 99 ? '99+' : badge}</span>}
            </NavLink>
          ))}
        </nav>

        <div className="sidebar-foot">
          <NavLink to="/profile" onClick={onClose} title={tip(`${user.firstName} · ${roleLabel(user.role)}`)}
            className={({ isActive }) => `sidebar-link sidebar-profile${isActive ? ' active' : ''}`}>
            <span className="sidebar-avatar" aria-hidden="true">{(user.firstName || '?').charAt(0).toUpperCase()}</span>
            <span className="sidebar-label">
              <span className="sidebar-name">{user.firstName} {user.lastName}</span>
              <span className="sidebar-role">{roleLabel(user.role)}</span>
            </span>
            <FiUser aria-hidden="true" className="sidebar-icon sidebar-profile-icon" />
          </NavLink>
          <InstallApp variant="sidebar" collapsed={collapsed} onDone={onClose} />
          <button type="button" className="sidebar-link" onClick={toggleTheme} title={tip(theme === 'light' ? 'Dark mode' : 'Light mode')}>
            {theme === 'light' ? <FiMoon aria-hidden="true" className="sidebar-icon" /> : <FiSun aria-hidden="true" className="sidebar-icon" />}
            <span className="sidebar-label">{theme === 'light' ? 'Dark mode' : 'Light mode'}</span>
          </button>
          <button type="button" className="sidebar-link sidebar-logout" onClick={handleLogout} title={tip('Logout')}>
            <FiLogOut aria-hidden="true" className="sidebar-icon" />
            <span className="sidebar-label">Logout</span>
          </button>
          <button type="button" className="sidebar-link sidebar-collapse" onClick={() => setCollapsed(c => !c)}
            aria-label={collapsed ? 'Expand menu' : 'Collapse menu'} title={tip('Expand menu')}>
            {collapsed ? <FiChevronsRight aria-hidden="true" className="sidebar-icon" /> : <FiChevronsLeft aria-hidden="true" className="sidebar-icon" />}
            <span className="sidebar-label">Collapse</span>
          </button>
        </div>
      </aside>
    </>
  );
};

export default Sidebar;
