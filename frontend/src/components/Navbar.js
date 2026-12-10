import React, { useState, useEffect, useContext } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { FiUser, FiMenu, FiX, FiArrowLeft, FiSun, FiMoon, FiHelpCircle } from 'react-icons/fi';
import { AuthContext } from '../context/AuthContext';
import { usePending } from '../context/PendingContext';
import { getImageUrl } from '../utils/api';
import { getTheme, setTheme } from '../utils/theme';
import { useBranding } from '../utils/branding';
import { SidebarLogo } from './Sidebar';

// Top bar. Signed in: the menu lives in the sidebar, so this bar only holds the Back button
// (and, on phones, the menu button and the site name). Signed out: the site name, theme switch and Login.
const Navbar = ({ onOpenMenu }) => {
  const settings = useBranding();
  const location = useLocation();
  const navigate = useNavigate();
  const [menuOpen, setMenuOpen] = useState(false);
  const [theme, setThemeState] = useState(getTheme);
  const toggleTheme = () => {
    const next = theme === 'light' ? 'dark' : 'light';
    setTheme(next);
    setThemeState(next);
  };

  // Close the mobile menu whenever the page changes
  useEffect(() => {
    setMenuOpen(false);
  }, [location.pathname]);
  const { user } = useContext(AuthContext);
  const { counts } = usePending();
  const waiting = (counts?.verifications?.count || 0) + (counts?.managers?.count || 0) + (counts?.enrolments?.count || 0);
  
  // The logo shows on the home, login and signup pages; everywhere else a back button takes its place
  const showLogo = ['/', '/login', '/register'].includes(location.pathname);
  const goBack = () => {
    // 'default' means this page was opened directly (no earlier page in the app to return to)
    if (location.key !== 'default') navigate(-1);
    else navigate('/');
  };

  const isActive = (path) => location.pathname === path ? 'var(--accent-primary)' : 'var(--text-secondary)';

  if (user) {
    const home = location.pathname === '/';
    return (
      <header className={`topbar${home ? ' topbar-home' : ''}`}>
        <button type="button" className="topbar-menu" onClick={onOpenMenu} aria-label={waiting ? `Open menu (${waiting} requests waiting)` : 'Open menu'}><FiMenu aria-hidden="true" />{waiting > 0 && <span className="topbar-menu-dot" aria-hidden="true" />}</button>
        {home ? (
          <Link to="/" className="topbar-brand">
            <SidebarLogo settings={settings} size={36} />
            <span className="sidebar-title">{settings?.navbarTitle || 'RupSan'}</span>
          </Link>
        ) : (
          <button type="button" className="navbar-back" onClick={goBack} aria-label="Go back">
            <FiArrowLeft aria-hidden="true" /> Back
          </button>
        )}
      </header>
    );
  }

  return (
    <nav className="navbar" style={{ 
      background: 'var(--glass-bg)', 
      backdropFilter: 'blur(12px)',
      borderBottom: '1px solid var(--glass-border)',
      padding: '16px 24px',
      display: 'flex',
      justifyContent: 'space-between',
      alignItems: 'center',
      position: 'sticky',
      top: 0,
      zIndex: 100
    }}>
      {showLogo ? (
      <div className="navbar-brand" style={{ display: 'flex', alignItems: 'center', gap: '20px' }}>
        <div className="navbar-logo" style={{ display: 'block', width: '80px', height: '80px', flexShrink: 0, filter: 'drop-shadow(0 4px 6px rgba(0,0,0,0.5))' }}>
          {settings?.navbarLogo ? (
            <img src={getImageUrl(settings.navbarLogo, 160)} alt="Logo" style={{
              width: '100%', height: '100%', borderRadius: '12px', objectFit: 'cover'
            }} />
          ) : (
            <div style={{ 
              width: '100%', 
              height: '100%', 
              borderRadius: '12px', 
              background: 'linear-gradient(135deg, #FFF8DC, #FFD700, #B8860B, #FFD700)',
              backgroundSize: '200% 200%',
              display: 'flex',
              justifyContent: 'center',
              alignItems: 'center',
              color: '#4A3500',
              fontWeight: '900',
              fontSize: '2.4rem',
              fontFamily: '"Playfair Display", "Cinzel", serif',
              boxShadow: 'inset 0 0 10px rgba(255,255,255,0.8), inset 0 -2px 5px rgba(0,0,0,0.3)',
              textShadow: '1px 1px 1px rgba(255,255,255,0.7), -1px -1px 1px rgba(0,0,0,0.2)'
            }}>
              {settings?.navbarLogoText || 'RS'}
            </div>
          )}
        </div>
        <div style={{ position: 'relative' }}>
          <h2 className="navbar-title" style={{ 
            fontSize: '2.8rem', 
            margin: 0, 
            fontFamily: '"Playfair Display", "Cinzel", serif',
            background: 'var(--title-gradient)',
            WebkitBackgroundClip: 'text',
            WebkitTextFillColor: 'transparent',
            fontWeight: '800',
            letterSpacing: '1px',
            paddingBottom: '4px',
            filter: 'var(--title-shadow)'
          }}>
            {settings?.navbarTitle || 'RupSan'}
          </h2>
        </div>
      </div>
      ) : (
        <button type="button" className="navbar-back" onClick={goBack} aria-label="Go back">
          <FiArrowLeft aria-hidden="true" /> Back
        </button>
      )}

      <button
        className="navbar-toggle"
        onClick={() => setMenuOpen(open => !open)}
        aria-label={menuOpen ? 'Close menu' : 'Open menu'}
        aria-expanded={menuOpen}
      >
        {menuOpen ? <FiX /> : <FiMenu />}
      </button>

      <div className={`navbar-links${menuOpen ? ' open' : ''}`} style={{ display: 'flex', gap: '24px', alignItems: 'center' }}>
        <button type="button" className="theme-toggle" onClick={toggleTheme} aria-label={`Switch to ${theme === 'light' ? 'dark' : 'light'} mode`}>
          {theme === 'light' ? <FiMoon aria-hidden="true" /> : <FiSun aria-hidden="true" />} {theme === 'light' ? 'Dark' : 'Light'}
        </button>
        <Link to="/help" style={{ color: isActive('/help'), textDecoration: 'none', display: 'flex', alignItems: 'center', gap: '8px', fontWeight: '500', transition: 'var(--transition-fast)' }}>
          <FiHelpCircle /> Help
        </Link>
        <Link to="/login" style={{ color: isActive('/login'), textDecoration: 'none', display: 'flex', alignItems: 'center', gap: '8px', fontWeight: '500', transition: 'var(--transition-fast)' }}>
          <FiUser /> Login
        </Link>
      </div>
    </nav>
  );
};

export default Navbar;
