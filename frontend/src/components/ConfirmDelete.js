import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import Button from './Button';

// Asks the person to write "Delete" before something is deleted for good.
// onConfirm() does the deleting; if it throws, the error is shown here.
export const CONFIRM_WORD = 'Delete';

const ConfirmDelete = ({ title, children, confirmLabel = 'Delete', onConfirm, onClose }) => {
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const matches = typed.trim() === CONFIRM_WORD;

  const submit = async (e) => {
    e.preventDefault();
    if (!matches) return;
    setBusy(true);
    setError('');
    try {
      await onConfirm();
    } catch (err) {
      setError(err.response?.data?.message || 'Could not delete. Please try again.');
      setBusy(false);
    }
  };

  return createPortal(
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.7)', display: 'flex', justifyContent: 'center', alignItems: 'flex-start', zIndex: 1000, backdropFilter: 'blur(4px)', overflowY: 'auto', padding: '40px 20px' }}>
      <form onSubmit={submit} className="animate-fade-in" role="alertdialog" aria-label={title} style={{ width: '100%', maxWidth: '460px', background: 'var(--bg-secondary)', padding: '24px', borderRadius: 'var(--radius-lg)', border: '1px solid var(--accent-danger)', margin: 'auto' }}>
        <h2 style={{ marginBottom: '10px' }}>{title}</h2>
        <div style={{ marginBottom: '14px' }}>{children}</div>
        <label htmlFor="confirm-delete-word" style={{ display: 'block', marginBottom: '6px', fontSize: '0.9rem' }}>
          Write <strong>{CONFIRM_WORD}</strong> to confirm
        </label>
        <input id="confirm-delete-word" className="input-field" value={typed} onChange={e => setTyped(e.target.value)}
          placeholder={CONFIRM_WORD} autoComplete="off" autoCapitalize="off" spellCheck={false} autoFocus style={{ marginBottom: '16px' }} />
        {error && <p role="alert" style={{ color: 'var(--accent-danger)', marginBottom: '12px' }}>{error}</p>}
        <div style={{ display: 'flex', gap: '12px' }}>
          <Button variant="default" onClick={onClose} disabled={busy} style={{ flex: 1, background: 'rgba(var(--tint-rgb),0.1)' }}>Cancel</Button>
          <Button type="submit" variant="danger" disabled={!matches || busy} style={{ flex: 1 }}>{busy ? 'Deleting…' : confirmLabel}</Button>
        </div>
      </form>
    </div>,
    document.body
  );
};

export default ConfirmDelete;
