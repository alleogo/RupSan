import React, { createContext, useContext, useState, useCallback, useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { AuthContext } from './AuthContext';
import { pendingApi } from '../utils/api';
import { usePolling } from '../utils/refresh';

// What's waiting for the signed-in person (verification requests, manager approvals, enrolment
// requests per yatra, and their own statuses). Checked every 30 seconds while the site is on screen and
// whenever the browser tab is shown again. Pages watch these to refresh their lists; the sidebar shows
// the counts, and a short notice appears when something new arrives.

const POLL_MS = 30 * 1000;
const PendingContext = createContext({ counts: null, refresh: () => {} });
export const usePending = () => useContext(PendingContext);

const plural = (n, one, many) => `${n} new ${n === 1 ? one : many}`;

export const PendingProvider = ({ children }) => {
  const { user, refreshSession } = useContext(AuthContext);
  const [counts, setCounts] = useState(null);
  const [notice, setNotice] = useState(null);       // { text, to }
  const prev = useRef(null);
  const busy = useRef(false);
  const userId = user ? String(user.id || user._id) : null;

  const refresh = useCallback(async () => {
    if (!userId || busy.current) return;
    busy.current = true;
    try {
      const res = await pendingApi.counts();
      const next = res.data;
      const old = prev.current;
      prev.current = next;
      setCounts(next);
      if (!old) return;
      // Something new for me to look at
      const news = [];
      const grew = (a, b) => (b?.count || 0) > (a?.count || 0);
      if (grew(old.verifications, next.verifications)) news.push({ text: plural(next.verifications.count - (old.verifications?.count || 0), 'verification request', 'verification requests'), to: '/' });
      if (grew(old.managers, next.managers)) news.push({ text: plural(next.managers.count - (old.managers?.count || 0), 'manager waiting for approval', 'managers waiting for approval'), to: '/' });
      const newYatras = Object.entries(next.enrolments?.byYatra || {}).filter(([id, v]) => v.mine && v.count > (old.enrolments?.byYatra?.[id]?.count || 0));
      if (newYatras.length) {
        const n = newYatras.reduce((t, [id, v]) => t + v.count - (old.enrolments?.byYatra?.[id]?.count || 0), 0);
        news.push({ text: plural(n, 'enrolment request', 'enrolment requests'), to: newYatras.length === 1 ? `/yatra/${newYatras[0][0]}?tab=requests` : '/yatra-management' });
      }
      if (news.length) setNotice({ text: news.map(x => x.text).join(' · '), to: news[0].to });
      // My own role, approval or verification changed: refresh the signed-in details (and token)
      const a = old.me || {}, b = next.me || {};
      if (a.role !== b.role || a.status !== b.status || a.verificationStatus !== b.verificationStatus) refreshSession?.();
    } catch {
      // Offline or signed out: try again next time
    } finally {
      busy.current = false;
    }
  }, [userId, refreshSession]);

  useEffect(() => {
    prev.current = null;
    setCounts(null);
    setNotice(null);
    if (userId) refresh();
  }, [userId, refresh]);
  usePolling(refresh, POLL_MS, Boolean(userId));

  useEffect(() => {
    if (!notice) return undefined;
    const t = setTimeout(() => setNotice(null), 10000);
    return () => clearTimeout(t);
  }, [notice]);

  return (
    <PendingContext.Provider value={{ counts, refresh, showNotice: setNotice }}>
      {children}
      {notice && (
        <div className="pending-toast" role="status">
          <span aria-hidden="true">🔔</span>
          <Link to={notice.to} onClick={() => setNotice(null)}>{notice.text}</Link>
          <button type="button" onClick={() => setNotice(null)} aria-label="Dismiss">×</button>
        </div>
      )}
    </PendingContext.Provider>
  );
};
