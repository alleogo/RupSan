import React, { useEffect, useState } from 'react';
import Card from './Card';
import Button from './Button';
import { isNativeApp } from '../utils/saveFile';
import { pushPermission, startPush, sendTestPush } from '../utils/push';

// Profile page, in the RupSan app only: are notifications on, turn them on, send a test one.
const AppNotifications = () => {
  const [status, setStatus] = useState(null);     // 'granted' | 'denied' | 'prompt' | null
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  useEffect(() => { pushPermission().then(setStatus); }, []);
  if (!isNativeApp()) return null;

  const turnOn = async () => {
    setBusy(true); setMessage('');
    try { setStatus(await startPush()); } finally { setBusy(false); }
  };
  const test = async () => {
    setBusy(true); setMessage('');
    try { setMessage((await sendTestPush()).data.message); }
    catch (err) { setMessage(err.response?.data?.message || 'Could not send the test notification.'); }
    finally { setBusy(false); }
  };

  return (
    <Card style={{ marginBottom: '24px' }}>
      <h3 style={{ marginBottom: '8px' }}>Notifications</h3>
      {status === 'granted' && <p style={{ marginBottom: '12px' }}>On. You're told when something needs you or changes for you: enrolments, payments, expense requests and approvals.</p>}
      {status === 'denied' && <p style={{ marginBottom: '12px' }}>Off. To turn them on, open your phone's <strong>Settings › Apps › RupSan › Notifications</strong>.</p>}
      {status && status !== 'granted' && status !== 'denied' && <p style={{ marginBottom: '12px' }}>Get told when something needs you or changes for you.</p>}
      <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
        {status && status !== 'granted' && status !== 'denied' && <Button style={{ width: 'auto' }} onClick={turnOn} disabled={busy}>Turn on notifications</Button>}
        {status === 'granted' && <Button variant="default" style={{ width: 'auto' }} onClick={test} disabled={busy}>{busy ? 'Sending…' : 'Send a test notification'}</Button>}
      </div>
      {message && <p role="status" style={{ marginTop: '10px', fontSize: '0.9rem' }}>{message}</p>}
    </Card>
  );
};

export default AppNotifications;
