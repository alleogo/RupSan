import React, { useState, useEffect, useCallback, useContext } from 'react';
import { BrowserRouter as Router, Routes, Route, useLocation, useNavigate } from 'react-router-dom';
import Navbar from './components/Navbar';
import Sidebar from './components/Sidebar';
import Login from './pages/Login';
import Register from './pages/Register';
import Dashboard from './pages/Dashboard';
import YatraDetails from './pages/YatraDetails';
import Profile from './pages/Profile';
import PreviousYatras from './pages/PreviousYatras';
import YatraManagement from './pages/YatraManagement';
import Ledger from './pages/Ledger';
import Users from './pages/Users';
import Centres from './pages/Centres';
import AllYatras from './pages/AllYatras';
import PublicTicketSheet from './pages/PublicTicketSheet';
import Help from './pages/Help';
import ForgotPassword from './pages/ForgotPassword';
import { AuthProvider, AuthContext } from './context/AuthContext';
import { PendingProvider, usePending } from './context/PendingContext';
import { startPush } from './utils/push';
import BackgroundDesign from './components/BackgroundDesign';
import ProcessingPopup from './components/ProcessingPopup';
import './index.css';

const AppContent = () => {
  const location = useLocation();
  const { user } = useContext(AuthContext);
  // The sidebar on phones opens from the top bar's menu button
  const [menuOpen, setMenuOpen] = useState(false);
  const closeMenu = useCallback(() => setMenuOpen(false), []);
  useEffect(() => { setMenuOpen(false); }, [location.pathname]);

  // In the RupSan app: notifications once signed in. Tapping one opens its page; one arriving while the
  // app is open shows as a notice and refreshes what's waiting.
  const navigate = useNavigate();
  const { refresh, showNotice } = usePending();
  const signedIn = Boolean(user);
  useEffect(() => {
    if (!signedIn) return;
    startPush({
      onOpen: (url) => { if (typeof url === 'string' && url.startsWith('/')) navigate(url); },
      onArrive: (note) => {
        refresh();
        const url = note?.data?.url;
        showNotice({ text: [note?.title, note?.body].filter(Boolean).join(': '), to: typeof url === 'string' && url.startsWith('/') ? url : '/' });
      }
    }).catch(() => {});
  }, [signedIn, navigate, refresh, showNotice]);

  return (
    <div className={`app-container${user ? ' has-sidebar' : ''}`}>
      <div key={location.pathname + '-bg'} className="animate-bg-fade">
        <BackgroundDesign />
      </div>
      {user && <Sidebar open={menuOpen} onClose={closeMenu} />}
      <div className="app-content">
      <Navbar onOpenMenu={() => setMenuOpen(true)} />
      <main key={location.pathname} className="animate-page-fade">
        <Routes location={location}>
          <Route path="/" element={<Dashboard />} />
          <Route path="/login" element={<Login />} />
          <Route path="/register" element={<Register />} />
          <Route path="/yatra/:id" element={<YatraDetails />} />
          <Route path="/profile" element={<Profile />} />
          <Route path="/previous-yatras" element={<PreviousYatras />} />
          <Route path="/yatra-management" element={<YatraManagement />} />
          <Route path="/ledger" element={<Ledger />} />
          <Route path="/users" element={<Users />} />
          <Route path="/centres" element={<Centres />} />
          <Route path="/all-yatras" element={<AllYatras />} />
          <Route path="/sheet/:token" element={<PublicTicketSheet />} />
          <Route path="/help" element={<Help />} />
          <Route path="/forgot-password" element={<ForgotPassword />} />
        </Routes>
      </main>
      </div>
      <ProcessingPopup />
    </div>
  );
};

function App() {
  return (
    <AuthProvider>
      <Router>
        <PendingProvider>
          <AppContent />
        </PendingProvider>
      </Router>
    </AuthProvider>
  );
}

export default App;
