import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import Button from './Button';
import { userApi } from '../utils/api';

// Super Admin: change any detail of a user (not their password)
const idOf = (v) => (v && v._id ? String(v._id) : v ? String(v) : '');

const EditUserModal = ({ person, centres, onClose, onSaved }) => {
  const isSuperAdminAccount = person.role === 'SuperAdmin';
  const [form, setForm] = useState({
    firstName: person.firstName || '',
    lastName: person.lastName || '',
    email: person.email || '',
    phoneNumber: person.phoneNumber || '',
    centreId: idOf(person.centreId),
    role: person.role,
    status: person.status || 'Approved',
    verificationStatus: person.verificationStatus || 'Unverified'
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const change = (field) => (e) => setForm({ ...form, [field]: e.target.value });

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    const data = { firstName: form.firstName, lastName: form.lastName, email: form.email, phoneNumber: form.phoneNumber, verificationStatus: form.verificationStatus };
    if (!isSuperAdminAccount) {
      data.role = form.role;
      data.centreId = form.centreId || null;
      if (form.role === 'Manager') data.status = form.status;
    }
    setBusy(true);
    try {
      const res = await userApi.adminUpdate(person._id, data);
      onSaved(res.data.message);
    } catch (err) {
      setError(err.response?.data?.message || 'Could not save.');
    } finally {
      setBusy(false);
    }
  };

  const label = { display: 'block', marginBottom: '4px', fontSize: '0.85rem' };
  const field = { marginBottom: '12px' };
  const roleMoved = !isSuperAdminAccount && (form.role !== person.role || form.centreId !== idOf(person.centreId));

  return createPortal(
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.7)', display: 'flex', justifyContent: 'center', alignItems: 'flex-start', zIndex: 1000, backdropFilter: 'blur(4px)', overflowY: 'auto', padding: '40px 20px' }}>
      <form onSubmit={submit} className="animate-fade-in" role="dialog" aria-label="Edit user" style={{ width: '100%', maxWidth: '520px', background: 'var(--bg-secondary)', padding: '24px', borderRadius: 'var(--radius-lg)', border: '1px solid var(--glass-border)', margin: 'auto' }}>
        <h2 style={{ marginBottom: '16px' }}>Edit {person.firstName} {person.lastName}</h2>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
          <div style={field}>
            <label style={label} htmlFor="eu-first">First name</label>
            <input id="eu-first" className="input-field" value={form.firstName} onChange={change('firstName')} required />
          </div>
          <div style={field}>
            <label style={label} htmlFor="eu-last">Last name</label>
            <input id="eu-last" className="input-field" value={form.lastName} onChange={change('lastName')} required />
          </div>
        </div>
        <div style={field}>
          <label style={label} htmlFor="eu-email">Email</label>
          <input id="eu-email" type="email" className="input-field" value={form.email} onChange={change('email')} required />
        </div>
        <div style={field}>
          <label style={label} htmlFor="eu-phone">Phone number</label>
          <input id="eu-phone" className="input-field" value={form.phoneNumber} onChange={change('phoneNumber')} placeholder="+91 …" />
        </div>

        {isSuperAdminAccount ? (
          <p style={{ fontSize: '0.85rem', marginBottom: '12px' }}>The Super Admin account's role and centre can't be changed.</p>
        ) : (
          <>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
              <div style={field}>
                <label style={label} htmlFor="eu-centre">Centre</label>
                <select id="eu-centre" className="input-field" value={form.centreId} onChange={change('centreId')}>
                  <option value="">No centre</option>
                  {centres.map(c => <option key={c._id} value={c._id}>{c.name}</option>)}
                </select>
              </div>
              <div style={field}>
                <label style={label} htmlFor="eu-role">Role</label>
                <select id="eu-role" className="input-field" value={form.role} onChange={change('role')}>
                  <option value="Participant">Participant</option>
                  <option value="Manager">Manager</option>
                  <option value="Admin">Admin</option>
                </select>
              </div>
            </div>
            {form.role === 'Manager' && (
              <div style={field}>
                <label style={label} htmlFor="eu-status">Manager approval</label>
                <select id="eu-status" className="input-field" value={form.status} onChange={change('status')}>
                  <option value="Approved">Approved</option>
                  <option value="Pending">Pending</option>
                  <option value="Rejected">Rejected</option>
                </select>
              </div>
            )}
            {form.role === 'Admin' && !form.centreId && (
              <p style={{ fontSize: '0.85rem', color: 'var(--accent-warning)', marginBottom: '12px' }}>Choose a centre: an admin looks after a centre.</p>
            )}
            {roleMoved && (
              <p style={{ fontSize: '0.82rem', marginBottom: '12px' }}>
                {form.role === 'Admin'
                  ? "They become the centre's admin, or a co-admin if it already has one."
                  : 'Temporary manager access, open manager-access requests and shared account access from before end.'}
                {person.role === 'Admin' && form.role !== 'Admin' ? ' Their old centre will need a new admin if they were its admin.' : ''}
              </p>
            )}
          </>
        )}

        <div style={field}>
          <label style={label} htmlFor="eu-verify">Verification</label>
          <select id="eu-verify" className="input-field" value={form.verificationStatus} onChange={change('verificationStatus')}>
            <option value="Verified">Verified</option>
            <option value="Pending">Pending</option>
            <option value="Unverified">Unverified</option>
          </select>
        </div>

        <p style={{ fontSize: '0.8rem', marginBottom: '12px' }}>They get an email listing what changed. Passwords can't be changed here.</p>
        {error && <p role="alert" style={{ color: 'var(--accent-danger)', fontSize: '0.9rem', marginBottom: '12px' }}>{error}</p>}

        <div style={{ display: 'flex', gap: '10px' }}>
          <Button type="button" variant="default" onClick={onClose} disabled={busy} style={{ flex: 1 }}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={busy} style={{ flex: 1 }}>{busy ? 'Saving…' : 'Save changes'}</Button>
        </div>
      </form>
    </div>,
    document.body
  );
};

export default EditUserModal;
