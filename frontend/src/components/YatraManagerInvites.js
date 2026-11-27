import React, { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import Card from './Card';
import Button from './Button';
import { yatraManagerApi } from '../utils/api';

// Requests from other managers to take over or co-manage one of their yatras; hidden when there are none
const fullName = (u) => (u ? `${u.firstName} ${u.lastName || ''}`.trim() : 'A manager');

const YatraManagerInvites = () => {
  const navigate = useNavigate();
  const [requests, setRequests] = useState([]);
  const [busy, setBusy] = useState(null);

  const load = useCallback(() => {
    yatraManagerApi.incoming().then(res => setRequests(res.data.requests || [])).catch(() => {});
  }, []);
  useEffect(() => { load(); }, [load]);

  const answer = async (r, action) => {
    setBusy(r._id);
    try {
      const res = await yatraManagerApi.respond(r._id, action);
      if (action === 'accept') {
        alert(res.data.message);
        navigate(`/yatra/${r.yatra._id}`);
        return;
      }
      load();
    } catch (err) {
      alert(err.response?.data?.message || 'Something went wrong.');
      load();
    } finally {
      setBusy(null);
    }
  };

  if (!requests.length) return null;

  return (
    <div style={{ marginBottom: '32px' }}>
      <h2 style={{ marginBottom: '12px' }}>Yatra requests for you</h2>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(340px, 100%), 1fr))', gap: '16px' }}>
        {requests.map(r => (
          <Card key={r._id} style={{ padding: '18px 20px' }}>
            <p style={{ color: 'var(--text-primary)', marginBottom: '6px' }}>
              <strong>{fullName(r.from)}</strong> asks you to {r.mode === 'handover' ? <strong>take over</strong> : <strong>co-manage</strong>}:
            </p>
            <h3 style={{ fontSize: '1.05rem', marginBottom: '4px' }}>{r.yatra.title}</h3>
            <p style={{ fontSize: '0.85rem', marginBottom: '14px' }}>
              📍 {r.yatra.destination} · 📅 {new Date(r.yatra.startDate).toLocaleDateString()} – {new Date(r.yatra.endDate).toLocaleDateString()}
            </p>
            <p style={{ fontSize: '0.8rem', marginBottom: '14px' }}>
              {r.mode === 'handover'
                ? `You'd become its manager; ${r.from?.firstName || 'they'} would stop managing it.`
                : `You'd manage it together with ${r.from?.firstName || 'them'}.`}
            </p>
            <div style={{ display: 'flex', gap: '10px' }}>
              <Button variant="primary" disabled={busy === r._id} onClick={() => answer(r, 'accept')} style={{ flex: 1 }}>Accept</Button>
              <Button variant="default" disabled={busy === r._id} onClick={() => answer(r, 'decline')} style={{ flex: 1 }}>Decline</Button>
            </div>
          </Card>
        ))}
      </div>
    </div>
  );
};

export default YatraManagerInvites;
