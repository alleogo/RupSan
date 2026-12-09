import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import Button from './Button';
import { registrationApi } from '../utils/api';

// Add someone to a yatra's Registrations Log by hand: search for their account, then record
// what they owe and have paid. They are approved straight away.
const fullName = (u) => `${u.firstName || ''} ${u.lastName || ''}`.trim();
const STATUS_NOTE = { Pending: 'Has a pending request; adding approves it', Rejected: 'Was rejected earlier; adding approves them' };

const AddRegistrationModal = ({ yatraId, fee, onClose, onAdded }) => {
  const [search, setSearch] = useState('');
  const [people, setPeople] = useState(null);
  const [picked, setPicked] = useState(null);
  const [amounts, setAmounts] = useState({ amountToBePaid: fee || 0, paidOnline: 0, paidCash: 0 });
  const [remark, setRemark] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  // Search as the manager types (short pause so every key press isn't a request)
  useEffect(() => {
    if (picked) return undefined;
    let stale = false;
    const t = setTimeout(() => {
      registrationApi.peopleToAdd(yatraId, search.trim())
        .then(res => { if (!stale) { setPeople(res.data.people || []); setError(''); } })
        .catch(err => { if (!stale) setError(err.response?.data?.message || 'Could not search for people.'); });
    }, 250);
    return () => { stale = true; clearTimeout(t); };
  }, [yatraId, search, picked]);

  const submit = async (e) => {
    e.preventDefault();
    if (!picked) return;
    setBusy(true); setError('');
    try {
      const res = await registrationApi.addManually(yatraId, { userId: picked._id, ...amounts, remark });
      onAdded(res.data.registration);
    } catch (err) {
      setError(err.response?.data?.message || 'Could not add this person.');
      setBusy(false);
    }
  };

  const amountField = (key, label) => (
    <div style={{ flex: '1 1 120px' }}>
      <label htmlFor={`add-reg-${key}`} style={{ display: 'block', marginBottom: '4px', fontSize: '0.9rem' }}>{label}</label>
      <input id={`add-reg-${key}`} type="number" min="0" step="0.01" className="input-field" value={amounts[key]}
        onChange={e => setAmounts({ ...amounts, [key]: e.target.value })} required />
    </div>
  );

  return createPortal(
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.7)', display: 'flex', justifyContent: 'center', alignItems: 'flex-start', zIndex: 1000, backdropFilter: 'blur(4px)', overflowY: 'auto', padding: '40px 16px' }}>
      <form onSubmit={submit} className="animate-fade-in" role="dialog" aria-label="Add to Registrations Log" style={{ width: '100%', maxWidth: '500px', background: 'var(--bg-secondary)', padding: '24px', borderRadius: 'var(--radius-lg)', border: '1px solid var(--glass-border)', margin: 'auto' }}>
        <h2 style={{ marginBottom: '6px' }}>Add to Registrations Log</h2>
        <p style={{ fontSize: '0.9rem', color: 'var(--text-secondary)', marginBottom: '16px' }}>
          For someone who enrolled in person. They need an account on RupSan in a centre this yatra is shared with. They are approved straight away and get an email.
        </p>

        {!picked ? (
          <>
            <label htmlFor="add-reg-search" style={{ display: 'block', marginBottom: '4px', fontSize: '0.9rem' }}>Find the person</label>
            <input id="add-reg-search" className="input-field" value={search} onChange={e => setSearch(e.target.value)}
              placeholder="Name, email or phone" autoComplete="off" autoFocus style={{ marginBottom: '10px' }} />
            <div style={{ maxHeight: '300px', overflowY: 'auto', border: '1px solid var(--glass-border)', borderRadius: '8px', marginBottom: '16px' }}>
              {people === null && <p style={{ padding: '12px', color: 'var(--text-secondary)' }}>Searching…</p>}
              {people && people.length === 0 && (
                <p style={{ padding: '12px', color: 'var(--text-secondary)' }}>
                  {search.trim() ? 'No one found who isn\'t already in the log.' : 'Everyone who can see this yatra is already in the log.'}
                </p>
              )}
              {people && people.map(p => (
                <button type="button" key={p._id} onClick={() => setPicked(p)}
                  style={{ display: 'block', width: '100%', textAlign: 'left', padding: '10px 12px', background: 'none', border: 'none', borderBottom: '1px solid rgba(var(--tint-rgb),0.06)', color: 'var(--text-primary)', cursor: 'pointer', font: 'inherit' }}>
                  <strong>{fullName(p)}</strong>
                  <span style={{ display: 'block', fontSize: '0.8rem', color: 'var(--text-secondary)' }}>
                    {[p.email, p.phoneNumber, p.centreId?.name, p.role !== 'Participant' ? p.role : null].filter(Boolean).join(' · ')}
                  </span>
                  {STATUS_NOTE[p.registrationStatus] && <span style={{ display: 'block', fontSize: '0.8rem', color: 'var(--accent-warning)' }}>{STATUS_NOTE[p.registrationStatus]}</span>}
                </button>
              ))}
            </div>
          </>
        ) : (
          <>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', padding: '10px 12px', border: '1px solid var(--glass-border)', borderRadius: '8px', marginBottom: '16px' }}>
              <div>
                <strong>{fullName(picked)}</strong>
                <span style={{ display: 'block', fontSize: '0.8rem', color: 'var(--text-secondary)' }}>{picked.email}</span>
              </div>
              <button type="button" onClick={() => setPicked(null)} style={{ background: 'none', border: 'none', color: 'var(--accent-primary)', cursor: 'pointer', font: 'inherit', padding: 0 }}>Change</button>
            </div>
            <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', marginBottom: '14px' }}>
              {amountField('amountToBePaid', 'Amount to be paid (₹)')}
              {amountField('paidOnline', 'Paid online (₹)')}
              {amountField('paidCash', 'Paid cash (₹)')}
            </div>
            <label htmlFor="add-reg-remark" style={{ display: 'block', marginBottom: '4px', fontSize: '0.9rem' }}>Remark (optional, seen only by managers)</label>
            <textarea id="add-reg-remark" className="input-field" rows={2} maxLength={500} value={remark} onChange={e => setRemark(e.target.value)}
              placeholder="e.g. Paid cash at the temple" style={{ marginBottom: '20px', resize: 'vertical' }} />
          </>
        )}

        {error && <p role="alert" style={{ color: 'var(--accent-danger)', marginBottom: '12px' }}>{error}</p>}
        <div style={{ display: 'flex', gap: '12px' }}>
          <Button variant="default" onClick={onClose} disabled={busy} style={{ flex: 1, background: 'rgba(var(--tint-rgb),0.1)' }}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={busy || !picked} style={{ flex: 1 }}>{busy ? 'Adding…' : 'Add to log'}</Button>
        </div>
      </form>
    </div>,
    document.body
  );
};

export default AddRegistrationModal;
