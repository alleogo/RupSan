import React, { useState, useEffect, useCallback, useContext } from 'react';
import { createPortal } from 'react-dom';
import Button from './Button';
import { yatraManagerApi } from '../utils/api';
import { AuthContext } from '../context/AuthContext';

// Who manages a yatra, and changing that:
// - the yatra's managers ask another manager of the centre to take it over or to share it (they accept or decline)
// - admins of the yatra's centre assign it directly
const fullName = (u) => (u ? `${u.firstName} ${u.lastName || ''}`.trim() : '');
const MODE_LABEL = { handover: 'Hand over', share: 'Share (co-manage)' };

const YatraManagersModal = ({ yatraId, onClose, onChanged }) => {
  const { user } = useContext(AuthContext);
  const me = String(user?._id || user?.id);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [to, setTo] = useState('');
  const [mode, setMode] = useState('share');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    return yatraManagerApi.get(yatraId)
      .then(res => { setData(res.data); setError(''); })
      .catch(err => setError(err.response?.data?.message || 'Could not load the managers.'));
  }, [yatraId]);
  useEffect(() => { load(); }, [load]);

  const run = async (action, after) => {
    setBusy(true); setNotice('');
    try {
      const res = await action();
      setNotice(res.data.message || 'Done.');
      await load();
      after?.();
      onChanged?.();
    } catch (err) {
      alert(err.response?.data?.message || 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  };

  const can = data?.can || {};
  const coIds = new Set((data?.coManagers || []).map(m => String(m._id)));
  // Co-managers can be handed the yatra but not added again
  const options = (data?.candidates || []).filter(c => mode === 'handover' || !coIds.has(String(c._id)));
  const pendingTo = new Set((data?.requests || []).map(r => String(r.to?._id)));
  const canChange = can.assign || can.request;

  const submit = (e) => {
    e.preventDefault();
    if (!to) return;
    const person = options.find(c => String(c._id) === to);
    if (can.assign) {
      const what = mode === 'handover'
        ? `Hand this yatra over to ${fullName(person)}? They become its manager and the current manager stops managing it.`
        : `Make ${fullName(person)} a co-manager of this yatra?`;
      if (!window.confirm(what)) return;
      run(() => yatraManagerApi.assign(yatraId, { to, mode }), () => setTo(''));
    } else {
      run(() => yatraManagerApi.request(yatraId, { to, mode }), () => setTo(''));
    }
  };

  const removeCo = (m) => {
    const leaving = String(m._id) === me;
    if (!window.confirm(leaving ? 'Stop co-managing this yatra?' : `Remove ${fullName(m)} as a co-manager?`)) return;
    run(() => yatraManagerApi.removeCoManager(yatraId, m._id), leaving ? onClose : undefined);
  };

  const row = { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', padding: '10px 12px', borderRadius: '8px', background: 'var(--inset-bg)', marginBottom: '8px', flexWrap: 'wrap' };
  const linkBtn = (color) => ({ background: 'none', border: 'none', color, cursor: 'pointer', fontSize: '0.85rem', padding: 0 });

  // Rendered into <body> so the page's fade-in animation can't confine the backdrop to the page area
  return createPortal(
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.7)', display: 'flex', justifyContent: 'center', alignItems: 'flex-start', zIndex: 1000, backdropFilter: 'blur(4px)', overflowY: 'auto', padding: '40px 20px' }}>
      <div className="animate-fade-in" role="dialog" aria-label="Yatra managers" style={{ width: '100%', maxWidth: '520px', background: 'var(--bg-secondary)', padding: '24px', borderRadius: 'var(--radius-lg)', border: '1px solid var(--glass-border)', margin: 'auto' }}>
        <h2 style={{ marginBottom: '16px' }}>Managers</h2>

        {error && <p style={{ color: 'var(--accent-danger)' }}>{error}</p>}
        {!data && !error && <p>Loading…</p>}

        {data && (
          <>
            <div style={row}>
              <span><strong>{fullName(data.mainManager)}</strong> <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>· main manager</span></span>
            </div>
            {data.coManagers.map(m => (
              <div key={m._id} style={row}>
                <span>{fullName(m)} <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>· co-manager</span></span>
                {(can.removeCoManagers || String(m._id) === me) && (
                  <button type="button" disabled={busy} onClick={() => removeCo(m)} style={linkBtn('var(--accent-danger)')}>
                    {String(m._id) === me ? 'Leave' : 'Remove'}
                  </button>
                )}
              </div>
            ))}

            {data.requests.length > 0 && (
              <>
                <h3 style={{ fontSize: '0.95rem', margin: '16px 0 8px' }}>Waiting for an answer</h3>
                {data.requests.map(r => (
                  <div key={r._id} style={row}>
                    <span style={{ fontSize: '0.9rem' }}>
                      {fullName(r.to)} · {r.mode === 'handover' ? 'take over' : 'co-manage'}
                      <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}> (asked by {String(r.from?._id) === me ? 'you' : fullName(r.from)})</span>
                    </span>
                    {String(r.from?._id) === me && (
                      <button type="button" disabled={busy} onClick={() => run(() => yatraManagerApi.respond(r._id, 'cancel'))} style={linkBtn('var(--accent-danger)')}>Withdraw</button>
                    )}
                  </div>
                ))}
              </>
            )}

            {canChange && (
              <form onSubmit={submit} style={{ marginTop: '20px', paddingTop: '16px', borderTop: '1px solid var(--border-color)' }}>
                <h3 style={{ fontSize: '0.95rem', marginBottom: '10px' }}>{can.assign ? 'Assign to another manager' : 'Ask another manager'}</h3>
                <fieldset style={{ border: 'none', padding: 0, margin: '0 0 12px', display: 'flex', gap: '18px', flexWrap: 'wrap' }}>
                  {['share', 'handover'].filter(m => m === 'share' || can.handOver).map(m => (
                    <label key={m} style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', fontSize: '0.9rem', color: 'var(--text-primary)' }}>
                      <input type="radio" name="manager-mode" checked={mode === m} onChange={() => { setMode(m); setTo(''); }} style={{ accentColor: 'var(--accent-primary)' }} />
                      {MODE_LABEL[m]}
                    </label>
                  ))}
                </fieldset>
                <p style={{ fontSize: '0.82rem', marginBottom: '10px' }}>
                  {mode === 'handover'
                    ? 'They become the main manager; the current main manager stops managing it.'
                    : 'They manage it alongside the current managers (everything except deleting it).'}
                </p>
                {options.length === 0 ? (
                  <p style={{ fontSize: '0.9rem', color: 'var(--accent-warning)' }}>There are no other approved managers in this yatra's centre{mode === 'share' ? ' to add' : ''}.</p>
                ) : (
                  <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                    <select className="input-field" value={to} onChange={e => setTo(e.target.value)} required style={{ flex: '1 1 220px' }} aria-label="Manager">
                      <option value="">Choose a manager…</option>
                      {options.map(c => (
                        <option key={c._id} value={c._id} disabled={!can.assign && pendingTo.has(String(c._id))}>
                          {fullName(c)}{coIds.has(String(c._id)) ? ' (co-manager)' : ''}{!can.assign && pendingTo.has(String(c._id)) ? ' — request waiting' : ''}
                        </option>
                      ))}
                    </select>
                    <Button type="submit" variant="primary" disabled={busy || !to} style={{ width: 'auto', padding: '8px 18px' }}>
                      {can.assign ? (mode === 'handover' ? 'Hand over' : 'Add co-manager') : 'Send request'}
                    </Button>
                  </div>
                )}
              </form>
            )}

            {notice && <p role="status" style={{ color: 'var(--accent-success)', fontSize: '0.9rem', marginTop: '12px' }}>✓ {notice}</p>}
          </>
        )}

        <Button variant="default" onClick={onClose} style={{ width: '100%', marginTop: '20px' }}>Close</Button>
      </div>
    </div>,
    document.body
  );
};

export default YatraManagersModal;
