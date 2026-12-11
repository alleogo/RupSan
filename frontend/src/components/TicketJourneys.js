import React, { useMemo, useState, useEffect } from 'react';
import Button from './Button';
import MoreMenu from './MoreMenu';
import { getMediaUrl } from '../utils/api';
import { inr } from './YatraExpenses';

// The Tickets tab, one entry per journey (train, from, to, date) holding all the tickets for it.
// Journeys are made from what was read off the tickets, so they appear as tickets are uploaded.
// Tickets that aren't on a journey yet (not read, a picture being read, details missing) are listed last.

const code = (st) => (st ? (st.code || st.name || '').toUpperCase() : '');
const place = (st) => (st ? (st.code && st.name && st.name !== st.code ? `${st.name} (${st.code})` : st.name || st.code) : '');
const time = (s) => (String(s || '').match(/^(\d{1,2}:\d{2})/) || [])[1] || '';
const day = (d) => (d ? new Date(d).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }) : '');

// What the ticket cost: the total fare (all inclusive), else the ticket fare; null if not known
export const fareOf = (t) => { const f = t.details?.fare; return f ? (f.total ?? f.ticket ?? null) : null; };
// Tickets read before fares were read, whose PDF hasn't been looked at for the fare yet
export const fareNotLooked = (t) => { const d = t.details; return Boolean(d && ['read', 'partial'].includes(d.status) && !d.fromPicture && !d.fareReadAt && fareOf(t) === null); };
const sumFares = (tickets) => tickets.reduce((s, t) => s + (fareOf(t) || 0), 0);
const fareTitle = (f) => [f.ticket != null && `Ticket fare ${inr(f.ticket)}`, f.fee != null && `convenience fee ${inr(f.fee)}`, f.insurance != null && `insurance ${inr(f.insurance)}`].filter(Boolean).join(', ');

const onJourney = (t) => { const d = t.details; return d && d.trainNumber && d.from && d.to && d.passengers?.length; };

export const groupByJourney = (tickets) => {
  const groups = new Map();
  const loose = [];
  for (const t of tickets) {
    if (!onJourney(t)) { loose.push(t); continue; }
    const d = t.details;
    const key = [d.trainNumber, code(d.from), code(d.to), d.journeyDate || ''].join('|');
    if (!groups.has(key)) groups.set(key, { key, d, tickets: [] });
    groups.get(key).tickets.push(t);
  }
  const journeys = [...groups.values()].map(g => {
    const all = g.tickets.map(t => t.details);
    const pick = (f) => all.map(f).find(Boolean) || '';
    return {
      ...g,
      trainNumber: g.d.trainNumber,
      trainName: pick(d => d.trainName),
      from: place(g.d.from), to: place(g.d.to),
      label: `${g.d.trainNumber}.${code(g.d.from)}->${code(g.d.to)}`,
      journeyOn: pick(d => d.journeyOn),
      journeyDate: g.d.journeyDate,
      departure: time(pick(d => d.departure)),
      arrival: pick(d => d.arrival),
      classes: [...new Set(all.map(d => d.travelClass).filter(Boolean))],
      passengers: all.reduce((n, d) => n + d.passengers.length, 0),
      tickets: g.tickets.sort((a, b) => String(a.details.pnr || '').localeCompare(String(b.details.pnr || '')))
    };
  });
  journeys.sort((a, b) => (a.journeyOn ? new Date(a.journeyOn) : Infinity) - (b.journeyOn ? new Date(b.journeyOn) : Infinity) || a.label.localeCompare(b.label));
  return { journeys, loose };
};

const statusText = (t) => {
  const d = t.details;
  if (!d) return 'Not read yet';
  if (d.status === 'picture') return `Picture${d.pages?.length ? ` (page ${d.pages.join(', ')})` : ''}: ${d.readError ? "couldn't be read, enter its details" : 'not read yet'}`;
  if (d.status === 'notPdf') return 'Not a PDF: enter its details';
  return 'Train or passengers missing: enter its details';
};

const TicketRow = ({ ticket, canEdit, onEdit, onDetails, onDelete, onRead, inJourney }) => {
  const d = ticket.details || {};
  const n = d.passengers?.length || 0;
  return (
    <tr style={{ borderBottom: '1px solid rgba(var(--tint-rgb),0.05)', verticalAlign: 'top' }}>
      <td style={{ padding: '10px 12px' }}>
        {d.pnr ? <strong style={{ fontVariantNumeric: 'tabular-nums' }}>{d.pnr}</strong> : <span style={{ color: 'var(--text-secondary)' }}>—</span>}      </td>
      <td style={{ padding: '10px 12px' }}>
        {inJourney ? (
          <>
            {n} passenger{n === 1 ? '' : 's'}
            <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>{d.passengers.map(p => p.name).find(Boolean) || ''}{n > 1 ? ` +${n - 1}` : ''}</div>
            {d.fromPicture && !d.editedAt && <div style={{ fontSize: '0.8rem', color: 'var(--accent-warning)' }}>Read from a picture: check names</div>}
          </>
        ) : (
          <>
            <span style={{ color: 'var(--accent-warning)' }}>{statusText(ticket)}</span>
            {ticket.from && ticket.from !== '…' && <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>{ticket.from} ➔ {ticket.to}</div>}
          </>
        )}
      </td>
      <td style={{ padding: '10px 12px', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
        {fareOf(ticket) !== null
          ? <span title={d.fare.typed ? 'Entered by hand' : fareTitle(d.fare) || undefined}>{inr(fareOf(ticket))}</span>
          : <span style={{ color: 'var(--text-secondary)' }} title={fareNotLooked(ticket) ? 'Not read yet: use “Read fares” above' : 'Not on the ticket: enter it in Ticket details'}>—</span>}
      </td>
      <td style={{ padding: '10px 12px' }}>{ticket.name}</td>
      <td style={{ padding: '10px 12px' }}>{ticket.paymentBy}</td>
      <td style={{ padding: '10px 12px', whiteSpace: 'nowrap' }}>
        {ticket.ticketFile && <a href={getMediaUrl(ticket.ticketFile)} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--accent-primary)', marginRight: '10px' }}>Ticket 📎</a>}
        {ticket.ticketCancellationFile && <a href={getMediaUrl(ticket.ticketCancellationFile)} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--accent-warning)' }}>Cancel File 📎</a>}
      </td>
      <td style={{ padding: '10px 12px', whiteSpace: 'nowrap' }}>
        {canEdit && (
          <>
            <Button variant="default" style={{ width: 'auto', padding: '4px 8px', fontSize: '0.8rem', marginRight: '6px' }} onClick={() => onEdit(ticket)}>Edit</Button>
            <MoreMenu label="More ticket actions" items={[
              ...(!inJourney && d.status !== 'notPdf' ? [{ label: d.status === 'picture' ? 'Read the picture again' : 'Read the PDF again', onClick: () => onRead(ticket) }] : []),
              { label: 'Ticket details…', onClick: () => onDetails(ticket) },
              { label: 'Delete ticket', danger: true, onClick: () => onDelete(ticket) }
            ]} />
          </>
        )}
      </td>
    </tr>
  );
};

// "Cancelled tickets" for one journey: a whole number managers can edit, saved when they leave the box or press Enter
const CancelledField = ({ journeyKey, value, canEdit, onSave }) => {
  const [text, setText] = useState(String(value || 0));
  const [state, setState] = useState('');          // '' | 'saving' | 'saved' | error message
  useEffect(() => { setText(String(value || 0)); }, [value]);
  const id = `cancelled-${journeyKey.replace(/[^\w-]/g, '_')}`;
  const save = async () => {
    const t = text.trim() === '' ? '0' : text.trim();
    if (!/^\d{1,4}$/.test(t)) { setState('Enter a whole number from 0 to 9999'); return; }
    const n = Number(t);
    setText(String(n));
    if (n === (value || 0)) { setState(''); return; }
    setState('saving');
    try { await onSave(journeyKey, n); setState('saved'); }
    catch (err) { setState(err.response?.data?.message || 'Could not save. Try again.'); }
  };
  return (
    <div className="journey-cancelled">
      <label htmlFor={id}>Cancelled tickets</label>
      {canEdit ? (
        <input id={id} className="input-field" type="number" inputMode="numeric" min="0" max="9999" step="1" value={text}
          onChange={e => { setText(e.target.value); setState(''); }}
          onBlur={save}
          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); } if (e.key === 'Escape') { setText(String(value || 0)); setState(''); } }} />
      ) : <strong>{value || 0}</strong>}
      {state === 'saving' && <span className="journey-cancelled-note">Saving…</span>}
      {state === 'saved' && <span className="journey-cancelled-note ok">✓ Saved</span>}
      {state && state !== 'saving' && state !== 'saved' && <span role="alert" className="journey-cancelled-note bad">{state}</span>}
    </div>
  );
};

const Table = ({ children }) => (
  <div className="table-scroll"><table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
    <thead>
      <tr style={{ borderBottom: '1px solid var(--glass-border)' }}>
        {['PNR', 'Passengers', 'Fare', 'Booked by', 'Payment by', 'Files', 'Actions'].map(h => <th key={h} scope="col" style={{ padding: '10px 12px', color: 'var(--text-secondary)', fontSize: '0.85rem' }}>{h}</th>)}
      </tr>
    </thead>
    <tbody>{children}</tbody>
  </table></div>
);

// The cost of all the tickets, and (for managers) reading the fares of tickets read before fares were
const FareTotal = ({ tickets, canEdit, onReadFares }) => {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const withFare = tickets.filter(t => fareOf(t) !== null);
  const notLooked = tickets.filter(fareNotLooked).length;
  const without = tickets.length - withFare.length - notLooked;
  const read = async () => {
    setBusy(true); setMessage('');
    try { setMessage(await onReadFares()); }
    catch (err) { setMessage(err.response?.data?.message || 'Could not read the fares. Try again.'); }
    finally { setBusy(false); }
  };
  return (
    <section aria-label="Total cost of the tickets" className="fare-total">
      <div>
        <div className="fare-total-label">Total cost of the tickets</div>
        <div className="fare-total-value">{inr(sumFares(withFare))}</div>
        <div className="fare-total-sub">
          {withFare.length} of {tickets.length} ticket{tickets.length === 1 ? '' : 's'} have a fare
          {without > 0 && <> · {without} without one (enter it in ⋯ › Ticket details)</>}
          {notLooked > 0 && <> · {notLooked} not read yet</>}
        </div>
      </div>
      {canEdit && onReadFares && notLooked > 0 && (
        <Button variant="primary" style={{ width: 'auto' }} onClick={read} disabled={busy}>{busy ? 'Reading fares…' : `Read fares from ${notLooked} ticket${notLooked === 1 ? '' : 's'}`}</Button>
      )}
      {message && <p role="status" className="fare-total-note">{message}</p>}
    </section>
  );
};

const TicketJourneys = ({ tickets, cancelled = {}, onCancelledChange, canEdit, onEdit, onDetails, onDelete, onRead, onReadFares }) => {
  const { journeys, loose } = useMemo(() => groupByJourney(tickets), [tickets]);
  const rowProps = { canEdit, onEdit, onDetails, onDelete, onRead };
  if (!tickets.length) return <p style={{ color: 'var(--text-secondary)' }}>No tickets added yet. Upload the e-ticket PDFs: each train journey gets an entry here with all its tickets.</p>;

  return (
    <div style={{ display: 'grid', gap: '16px' }}>
      <FareTotal tickets={tickets} canEdit={canEdit} onReadFares={onReadFares} />
      {journeys.map(j => (
        <details key={j.key} open className="journey-card">
          <summary>
            <span className="journey-title">🚆 {j.trainNumber}{j.trainName ? ` ${j.trainName}` : ''}</span>
            <span className="journey-route">{j.from} → {j.to}</span>
            <span className="journey-meta">
              {[day(j.journeyOn) || j.journeyDate, j.departure && `departs ${j.departure}`, time(j.arrival) && `arrives ${time(j.arrival)}`, j.classes.join(', ')].filter(Boolean).join(' · ')}
            </span>
            <span className="journey-count">
              {j.tickets.length} ticket{j.tickets.length === 1 ? '' : 's'} · {j.passengers} passenger{j.passengers === 1 ? '' : 's'}
              {cancelled[j.key] > 0 && <span className="journey-cancelled-count"> · {cancelled[j.key]} cancelled</span>}
              {sumFares(j.tickets) > 0 && <span className="journey-fare"> · {inr(sumFares(j.tickets))}</span>}
            </span>
          </summary>
          <CancelledField journeyKey={j.key} value={cancelled[j.key] || 0} canEdit={canEdit && Boolean(onCancelledChange)} onSave={onCancelledChange} />
          <Table>{j.tickets.map(t => <TicketRow key={t._id} ticket={t} inJourney {...rowProps} />)}</Table>
        </details>
      ))}
      {loose.length > 0 && (
        <details open className="journey-card journey-loose">
          <summary>
            <span className="journey-title">Not on a journey yet</span>
            <span className="journey-meta">The train or passengers of {loose.length === 1 ? 'this ticket haven’t' : 'these tickets haven’t'} been read. Read {loose.length === 1 ? 'it' : 'them'} again, or use ⋯ › Ticket details to type them in.</span>
            <span className="journey-count">{loose.length} ticket{loose.length === 1 ? '' : 's'}</span>
          </summary>
          <Table>{loose.map(t => <TicketRow key={t._id} ticket={t} {...rowProps} />)}</Table>
        </details>
      )}
    </div>
  );
};

export default TicketJourneys;
