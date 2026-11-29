import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import Button from './Button';

// Deleting a yatra removes it for good, so the person types its name to confirm
const ConfirmDeleteYatra = ({ title, onConfirm, onClose }) => {
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const matches = typed.trim().toLowerCase() === String(title).trim().toLowerCase();

  const submit = async (e) => {
    e.preventDefault();
    if (!matches) return;
    setBusy(true);
    setError('');
    try {
      await onConfirm();
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to delete yatra');
      setBusy(false);
    }
  };

  return createPortal(
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.7)', display: 'flex', justifyContent: 'center', alignItems: 'flex-start', zIndex: 1000, backdropFilter: 'blur(4px)', overflowY: 'auto', padding: '40px 20px' }}>
      <form onSubmit={submit} className="animate-fade-in" role="alertdialog" aria-label="Delete yatra" style={{ width: '100%', maxWidth: '460px', background: 'var(--bg-secondary)', padding: '24px', borderRadius: 'var(--radius-lg)', border: '1px solid var(--accent-danger)', margin: 'auto' }}>
        <h2 style={{ marginBottom: '10px' }}>Delete this yatra?</h2>
        <p style={{ marginBottom: '10px' }}>
          <strong>{title}</strong> will be removed for everyone, along with its seat allotment sheet and expense requests. This can't be undone.
        </p>
        <label htmlFor="del-yatra-name" style={{ display: 'block', marginBottom: '6px', fontSize: '0.9rem' }}>
          Type the yatra's name to confirm
        </label>
        <input id="del-yatra-name" className="input-field" value={typed} onChange={e => setTyped(e.target.value)} placeholder={title} autoComplete="off" autoFocus style={{ marginBottom: '16px' }} />
        {error && <p role="alert" style={{ color: 'var(--accent-danger)', marginBottom: '12px' }}>{error}</p>}
        <div style={{ display: 'flex', gap: '12px' }}>
          <Button variant="default" onClick={onClose} disabled={busy} style={{ flex: 1, background: 'rgba(var(--tint-rgb),0.1)' }}>Cancel</Button>
          <Button type="submit" variant="danger" disabled={!matches || busy} style={{ flex: 1 }}>{busy ? 'Deleting…' : 'Delete yatra'}</Button>
        </div>
      </form>
    </div>,
    document.body
  );
};

export default ConfirmDeleteYatra;
