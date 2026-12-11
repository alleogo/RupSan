import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import Button from './Button';
import { ticketApi } from '../utils/api';

// Type in (or correct) what a ticket says: the train, the journey and each passenger's seat.
// Used when a ticket PDF couldn't be read, or was read wrongly.

const station = (s, fallback) => ({ name: (s && s.name) || fallback || '', code: (s && s.code) || '' });

const TicketDetailsModal = ({ ticket, onClose, onSaved }) => {
  const d = ticket.details || {};
  const [form, setForm] = useState({
    pnr: d.pnr || '',
    trainNumber: d.trainNumber || '',
    trainName: d.trainName || '',
    from: station(d.from, ticket.from),
    to: station(d.to, ticket.to),
    boarding: station(d.boarding),
    journeyDate: d.journeyDate || '',
    departure: d.departure || '',
    arrival: d.arrival || '',
    travelClass: d.travelClass || '',
    fare: d.fare && (d.fare.total ?? d.fare.ticket) != null ? String(d.fare.total ?? d.fare.ticket) : '',
    passengers: (d.passengers && d.passengers.length ? d.passengers : [{ name: '', position: '' }]).map(p => ({ _id: p._id, name: p.name || '', position: p.position || '' }))
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const set = (field, value) => setForm(f => ({ ...f, [field]: value }));
  const setStation = (field, part, value) => setForm(f => ({ ...f, [field]: { ...f[field], [part]: value } }));
  const setPassenger = (i, part, value) => setForm(f => ({ ...f, passengers: f.passengers.map((p, k) => (k === i ? { ...p, [part]: value } : p)) }));

  const submit = async (e) => {
    e.preventDefault();
    setSaving(true); setError('');
    try {
      const body = { ...form, boarding: form.boarding.name || form.boarding.code ? form.boarding : undefined };
      const res = await ticketApi.updateDetails(ticket._id, body);
      onSaved(res.data.ticket);
    } catch (err) {
      setError(err.response?.data?.message || 'Could not save the details.');
      setSaving(false);
    }
  };

  const label = { display: 'block', marginBottom: '4px', fontSize: '0.85rem' };
  const row = { display: 'flex', gap: '10px', marginBottom: '12px', flexWrap: 'wrap' };
  const StationFields = ({ field, title, required, sample = {} }) => (
    <div style={row}>
      <div style={{ flex: '3 1 180px' }}>
        <label style={label} htmlFor={`td-${field}-name`}>{title}</label>
        <input id={`td-${field}-name`} className="input-field" value={form[field].name} onChange={e => setStation(field, 'name', e.target.value)} placeholder={sample.name} required={required} maxLength={80} />
      </div>
      <div style={{ flex: '1 1 80px' }}>
        <label style={label} htmlFor={`td-${field}-code`}>Code</label>
        <input id={`td-${field}-code`} className="input-field" value={form[field].code} onChange={e => setStation(field, 'code', e.target.value.toUpperCase())} placeholder={sample.code} maxLength={8} />
      </div>
    </div>
  );

  return createPortal(
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.7)', display: 'flex', justifyContent: 'center', alignItems: 'flex-start', zIndex: 1000, backdropFilter: 'blur(4px)', overflowY: 'auto', padding: '40px 16px' }}>
      <form onSubmit={submit} className="animate-fade-in" role="dialog" aria-label="Ticket details" style={{ width: '100%', maxWidth: '560px', background: 'var(--bg-secondary)', padding: '24px', borderRadius: 'var(--radius-lg)', border: '1px solid var(--glass-border)', margin: 'auto' }}>
        <h2 style={{ marginBottom: '6px' }}>Ticket details</h2>
        <p style={{ fontSize: '0.85rem', marginBottom: '16px' }}>For <strong>{ticket.name}</strong>'s ticket. These fill the Seat Allotment sheet.</p>

        {/* Not components with their own state, so typing doesn't lose focus */}
        <div style={row}>
          <div style={{ flex: '1 1 120px' }}>
            <label style={label} htmlFor="td-train">Train No.</label>
            <input id="td-train" className="input-field" value={form.trainNumber} onChange={e => set('trainNumber', e.target.value.replace(/\D/g, ''))} inputMode="numeric" placeholder="12952" required maxLength={6} />
          </div>
          <div style={{ flex: '3 1 200px' }}>
            <label style={label} htmlFor="td-train-name">Train name</label>
            <input id="td-train-name" className="input-field" value={form.trainName} onChange={e => set('trainName', e.target.value)} placeholder="MMCT TEJAS RAJ" maxLength={80} />
          </div>
        </div>
        <div style={row}>
          <div style={{ flex: '1 1 140px' }}>
            <label style={label} htmlFor="td-pnr">PNR</label>
            <input id="td-pnr" className="input-field" value={form.pnr} onChange={e => set('pnr', e.target.value.replace(/\s/g, ''))} inputMode="numeric" placeholder="10 digits" maxLength={20} />
          </div>
          <div style={{ flex: '1 1 140px' }}>
            <label style={label} htmlFor="td-date">Journey date</label>
            <input id="td-date" className="input-field" value={form.journeyDate} onChange={e => set('journeyDate', e.target.value)} placeholder="15-Jan-2027" maxLength={20} />
          </div>
          <div style={{ flex: '1 1 140px' }}>
            <label style={label} htmlFor="td-class">Class</label>
            <input id="td-class" className="input-field" value={form.travelClass} onChange={e => set('travelClass', e.target.value)} placeholder="THIRD AC (3A)" maxLength={60} />
          </div>
        </div>
        {StationFields({ field: 'from', title: 'From', required: true, sample: { name: 'NEW DELHI', code: 'NDLS' } })}
        {StationFields({ field: 'to', title: 'To', required: true, sample: { name: 'MUMBAI CENTRAL', code: 'MMCT' } })}
        {StationFields({ field: 'boarding', title: 'Boarding at (if different)' })}
        <div style={row}>
          <div style={{ flex: '1 1 160px' }}>
            <label style={label} htmlFor="td-dep">Departure</label>
            <input id="td-dep" className="input-field" value={form.departure} onChange={e => set('departure', e.target.value)} placeholder="16:55 15-Jan-2027" maxLength={30} />
          </div>
          <div style={{ flex: '1 1 160px' }}>
            <label style={label} htmlFor="td-arr">Arrival</label>
            <input id="td-arr" className="input-field" value={form.arrival} onChange={e => set('arrival', e.target.value)} placeholder="08:35 16-Jan-2027" maxLength={30} />
          </div>
        </div>

        <div style={row}>
          <div style={{ flex: '1 1 160px' }}>
            <label style={label} htmlFor="td-fare">Total fare (₹)</label>
            <input id="td-fare" className="input-field" value={form.fare} onChange={e => set('fare', e.target.value.replace(/[^\d.]/g, ''))} inputMode="decimal" placeholder="1484.05" maxLength={10} />
          </div>
          <p style={{ flex: '2 1 200px', fontSize: '0.8rem', alignSelf: 'flex-end', marginBottom: '6px' }}>“Total Fare (all inclusive)” on the ticket. Counted in the Tickets tab total.</p>
        </div>

        <h3 style={{ fontSize: '1rem', margin: '8px 0 8px' }}>Passengers</h3>
        {form.passengers.map((p, i) => (
          <div key={p._id || i} style={{ display: 'flex', gap: '8px', marginBottom: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
            <input className="input-field" value={p.name} onChange={e => setPassenger(i, 'name', e.target.value)} placeholder="Name on ticket" aria-label={`Passenger ${i + 1} name`} required maxLength={120} style={{ flex: '2 1 160px' }} />
            <input className="input-field" value={p.position} onChange={e => setPassenger(i, 'position', e.target.value)} placeholder="B3 / 45 / LOWER" aria-label={`Passenger ${i + 1} coach, seat and berth`} maxLength={80} style={{ flex: '1 1 130px' }} />
            <button type="button" onClick={() => set('passengers', form.passengers.filter((_, k) => k !== i))} disabled={form.passengers.length === 1} aria-label={`Remove passenger ${i + 1}`} style={{ background: 'none', border: 'none', color: 'var(--accent-danger)', cursor: 'pointer', padding: '4px 6px' }}>✕</button>
          </div>
        ))}
        {form.passengers.length < 12 && (
          <Button variant="default" style={{ width: 'auto', padding: '6px 12px', marginBottom: '16px' }} onClick={() => set('passengers', [...form.passengers, { name: '', position: '' }])}>+ Passenger</Button>
        )}
        {form.passengers.some(p => p._id) && <p style={{ fontSize: '0.8rem', marginBottom: '12px' }}>Removing a passenger also removes who their seat is allotted to.</p>}

        {error && <p role="alert" style={{ color: 'var(--accent-danger)', marginBottom: '12px' }}>{error}</p>}
        <div style={{ display: 'flex', gap: '12px' }}>
          <Button variant="default" onClick={onClose} disabled={saving} style={{ flex: 1, background: 'rgba(var(--tint-rgb),0.1)' }}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={saving} style={{ flex: 1 }}>{saving ? 'Saving…' : 'Save details'}</Button>
        </div>
      </form>
    </div>,
    document.body
  );
};

export default TicketDetailsModal;
