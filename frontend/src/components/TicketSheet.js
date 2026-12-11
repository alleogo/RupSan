import React, { useState, useEffect, useCallback, useMemo } from 'react';
import Button from './Button';
import AllotmentGrid from './AllotmentGrid';
import TicketDetailsModal from './TicketDetailsModal';
import Itinerary from './Itinerary';
import { ticketSheetApi, ticketApi, getMediaUrl } from '../utils/api';
import { useWhenShownAgain } from '../utils/refresh';

// A yatra's seat allotment and itinerary.
// Itinerary: day by day; train journeys come from the tickets, other entries are added by managers.
// Seat allotment: one sheet per train journey, picked from a drop-down.
// The seats come from the uploaded ticket PDFs; "Allotted to" is filled in here.
// Managers (and editors they choose) edit it; approved participants view it; managers can share a view-only link.

const fullName = (u) => `${u.firstName} ${u.lastName || ''}`.trim();
const csvCell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
const fileName = (s) => s.replace(/[^\w\-. >]+/g, '').replace(/>/g, 'to').trim();

const saveCsv = (lines, name) => {
  const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};

export const downloadJourneyCsv = (journey, title) => {
  const header = ['Allotted to', 'Name on ticket', 'Coach / Seat / Berth', 'Train No.', 'PNR', 'Cancelled'];
  const lines = [header.map(csvCell).join(',')]
    .concat(journey.rows.map(r => [r.allottedTo, r.name, r.position, r.trainNumber, r.pnr, r.cancelled ? 'Yes' : ''].map(csvCell).join(',')));
  saveCsv(lines, `${fileName(title || 'Yatra') || 'Yatra'} - ${fileName(journey.label)}.csv`);
};

// The older sheets were typed in by hand
export const downloadSheetCsv = (sheet, title) => {
  const lines = [sheet.columns.map(c => csvCell(c.name)).join(',')]
    .concat(sheet.rows.map(r => sheet.columns.map(c => csvCell(r.cells[c.key])).join(',')));
  saveCsv(lines, `${fileName(title || 'seat-allotment') || 'seat-allotment'} - earlier seat sheet.csv`);
};

export const SheetTable = ({ sheet }) => (
  <div className="table-scroll" style={{ overflowX: 'auto' }}>
    <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
      <thead>
        <tr style={{ borderBottom: '1px solid var(--glass-border)' }}>
          {sheet.columns.map(c => <th key={c.key} style={{ padding: '8px 10px', color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}>{c.name}</th>)}
        </tr>
      </thead>
      <tbody>
        {sheet.rows.map(r => (
          <tr key={r.key} style={{ borderBottom: '1px solid var(--border-color)' }}>
            {sheet.columns.map(c => <td key={c.key} style={{ padding: '8px 10px', whiteSpace: 'pre-wrap' }}>{r.cells[c.key] || ''}</td>)}
          </tr>
        ))}
      </tbody>
    </table>
  </div>
);

export const LegacySheet = ({ sheet, title }) => (
  <details style={{ marginTop: '24px' }}>
    <summary style={{ cursor: 'pointer', fontWeight: 600 }}>Earlier sheet (typed in by hand)</summary>
    <div style={{ marginTop: '10px' }}>
      <p style={{ fontSize: '0.85rem', marginBottom: '10px' }}>This is the seat sheet from before seats were read from tickets. It can be viewed and downloaded, not edited.</p>
      <Button variant="default" style={{ width: 'auto', marginBottom: '10px' }} onClick={() => downloadSheetCsv(sheet, title)}>⬇ CSV</Button>
      <SheetTable sheet={sheet} />
    </div>
  </details>
);

// "16:55 15-Jan-2027" -> "16:55, 15 Jan 2027"
const when = (s) => String(s || '').replace(/^(\d{1,2}:\d{2})\s+(\d{1,2})-([A-Za-z]{3})-(\d{4})$/, '$1, $2 $3 $4');

const TrainInfo = ({ journey }) => {
  const passengers = journey.rows.length;
  const cancelled = journey.rows.filter(r => r.cancelled).length;
  const allotted = journey.rows.filter(r => r.allottedTo && !r.cancelled).length;
  const fact = (label, value) => value ? (
    <div style={{ minWidth: 0 }}>
      <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>{label}</div>
      <div style={{ fontWeight: 500, overflowWrap: 'anywhere' }}>{value}</div>
    </div>
  ) : null;
  const boarding = journey.boarding.filter(b => b !== journey.from);
  return (
    <section aria-label="Train info" style={{ background: 'var(--inset-bg)', borderRadius: '10px', padding: '14px 16px', marginBottom: '16px' }}>
      <div style={{ fontSize: '1.1rem', fontWeight: 600, marginBottom: '10px' }}>
        🚆 {journey.train.number}{journey.train.name ? ` · ${journey.train.name}` : ''}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '12px 18px' }}>
        {fact('From', journey.from)}
        {fact('To', journey.to)}
        {fact('Departs', when(journey.departure) || journey.journeyDate)}
        {fact('Arrives', when(journey.arrival))}
        {fact('Boarding at', boarding.length ? boarding.join(', ') : '')}
        {fact('Class', journey.classes.join(', '))}
        {fact('Tickets', `${journey.pnrs} PNR${journey.pnrs === 1 ? '' : 's'} · ${passengers} passenger${passengers === 1 ? '' : 's'}`)}
        {fact('Allotted', `${allotted} of ${passengers - cancelled}`)}
        {fact('Cancelled', cancelled ? `${cancelled} seat${cancelled === 1 ? '' : 's'}` : '')}
      </div>
    </section>
  );
};

// Journey drop-down, train info and the sheet. Shared with the public link page.
export const JourneySheets = ({ journeys, storageKey, title, canEdit = false, suggestions, onCommit, onCancel }) => {
  const [chosen, setChosen] = useState(() => {
    try { return localStorage.getItem(storageKey) || ''; } catch { return ''; }
  });
  const journey = journeys.find(j => j.key === chosen) || journeys[0];
  const choose = (key) => {
    setChosen(key);
    try { localStorage.setItem(storageKey, key); } catch { /* not saved; fine */ }
  };
  const rows = useMemo(() => (journey ? journey.rows.map(r => ({ ...r, key: r.passenger })) : []), [journey]);
  if (!journey) return null;

  return (
    <div>
      <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap', marginBottom: '14px' }}>
        <label htmlFor="journey-pick" style={{ fontWeight: 600 }}>Journey</label>
        <select id="journey-pick" className="input-field" value={journey.key} onChange={e => choose(e.target.value)} style={{ width: 'auto', minWidth: '220px', maxWidth: '100%', flex: '0 1 auto' }}>
          {journeys.map(j => <option key={j.key} value={j.key}>{j.label}</option>)}
        </select>
        <span style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>{journeys.length} journey{journeys.length === 1 ? '' : 's'}</span>
        <span style={{ flex: 1 }} />
        <Button variant="default" style={{ width: 'auto' }} onClick={() => downloadJourneyCsv(journey, title)}>⬇ CSV</Button>
      </div>
      <TrainInfo journey={journey} />
      <AllotmentGrid key={journey.key} rows={rows} canEdit={canEdit} suggestions={suggestions} onCommit={onCommit} onCancel={onCancel} />
    </div>
  );
};

const STATUS_TEXT = {
  notRead: 'Not read yet',
  unread: "Couldn't read this ticket",
  notPdf: 'Not a PDF, so it can’t be read',
  partial: 'Read only partly',
  read: 'Read, but missing the train or passengers',
  picture: "A picture in the PDF that couldn't be read",
};

// Managers: tickets that aren't on a sheet yet
const NeedsDetails = ({ yatraId, items, onChanged, onEnter }) => {
  const [busy, setBusy] = useState(null);
  const [message, setMessage] = useState('');
  const notRead = items.filter(t => t.status === 'notRead').length;

  const readAll = async () => {
    setBusy('all'); setMessage('');
    let read = 0; const failed = [];
    try {
      for (let round = 0; round < 30; round++) {
        const res = await ticketApi.readNew(yatraId);
        read += res.data.read; failed.push(...res.data.failed);
        if (!res.data.remaining || (!res.data.read && !res.data.failed.length)) break;
      }
      // Pictures in the PDFs are read one at a time
      let pictures = 0;
      const sheet = await ticketSheetApi.get(yatraId);
      for (const t of (sheet.data.needsDetails || []).filter(x => x.status === 'picture' && x.details?.pages?.length && !x.details.readError)) {
        try {
          const res = await ticketApi.readAgain(t._id, `Reading the picture on page ${t.details.pages.join(', ')}`);
          if (res.data.ticket.details?.status !== 'picture') pictures++;
        } catch { /* stays listed */ }
      }
      setMessage(`Read ${read} ticket${read === 1 ? '' : 's'}${pictures ? `, ${pictures} of them from pictures (check their names)` : ''}.${failed.length ? ` ${failed.length} couldn't be downloaded; upload ${failed.length === 1 ? 'it' : 'them'} again or enter the details.` : ''}`);
    } catch (err) {
      setMessage(err.response?.data?.message || 'Could not read the tickets.');
    } finally {
      setBusy(null);
      onChanged();
    }
  };
  const readOne = async (t) => {
    setBusy(t._id); setMessage('');
    try { const res = await ticketApi.readAgain(t._id); setMessage(res.data.message); }
    catch (err) { setMessage(err.response?.data?.message || 'Could not read the ticket.'); }
    finally { setBusy(null); onChanged(); }
  };

  return (
    <section aria-label="Tickets not on a sheet" style={{ border: '1px solid var(--border-gold)', borderRadius: '10px', padding: '14px 16px', marginBottom: '18px' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap', alignItems: 'center', marginBottom: '8px' }}>
        <h3 style={{ fontSize: '1rem' }}>{items.length} ticket{items.length === 1 ? ' isn’t' : 's aren’t'} on a sheet yet</h3>
        {notRead > 0 && <Button variant="primary" style={{ width: 'auto' }} onClick={readAll} disabled={Boolean(busy)}>{busy === 'all' ? 'Reading…' : `Read ${notRead} ticket PDF${notRead === 1 ? '' : 's'}`}</Button>}
      </div>
      {message && <p role="status" style={{ fontSize: '0.9rem', marginBottom: '8px', color: 'var(--text-primary)' }}>{message}</p>}
      <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'grid', gap: '8px' }}>
        {items.map(t => (
          <li key={t._id} style={{ display: 'flex', gap: '8px 12px', alignItems: 'center', flexWrap: 'wrap', padding: '8px 0', borderTop: '1px solid var(--border-color)' }}>
            <div style={{ flex: '1 1 220px', minWidth: 0 }}>
              <strong>{t.name}</strong> <span style={{ color: 'var(--text-secondary)' }}>· {t.from} ➔ {t.to}{t.details?.pages?.length ? ` · page ${t.details.pages.join(', ')}` : ''}</span>
              <div style={{ fontSize: '0.8rem', color: 'var(--accent-warning)' }}>{STATUS_TEXT[t.status] || STATUS_TEXT.unread}</div>
            </div>
            {t.ticketFile && <a href={getMediaUrl(t.ticketFile)} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--accent-primary)', fontSize: '0.9rem' }}>View file</a>}
            {t.status !== 'notPdf' && <Button variant="default" style={{ width: 'auto', padding: '4px 10px', fontSize: '0.85rem' }} onClick={() => readOne(t)} disabled={Boolean(busy)}>{busy === t._id ? 'Reading…' : 'Read PDF'}</Button>}
            <Button variant="default" style={{ width: 'auto', padding: '4px 10px', fontSize: '0.85rem' }} onClick={() => onEnter(t)} disabled={Boolean(busy)}>Enter details</Button>
          </li>
        ))}
      </ul>
    </section>
  );
};

// "Seat allotment" | "Itinerary" switch, remembered per yatra
export const ViewSwitch = ({ view, onChange }) => (
  <div role="tablist" aria-label="Show" style={{ display: 'inline-flex', border: '1px solid var(--glass-border)', borderRadius: '8px', overflow: 'hidden', marginBottom: '16px' }}>
    {[['seats', 'Seat allotment'], ['itinerary', 'Itinerary']].map(([key, label]) => (
      <button key={key} type="button" role="tab" aria-selected={view === key} onClick={() => onChange(key)}
        style={{ padding: '8px 16px', border: 'none', cursor: 'pointer', font: 'inherit', fontSize: '0.9rem', background: view === key ? 'var(--accent-primary)' : 'transparent', color: view === key ? '#fff' : 'var(--text-primary)' }}>
        {label}
      </button>
    ))}
  </div>
);
export const useView = (storageKey) => {
  const [view, setView] = useState(() => {
    try { return localStorage.getItem(storageKey) === 'itinerary' ? 'itinerary' : 'seats'; } catch { return 'seats'; }
  });
  const change = (v) => { setView(v); try { localStorage.setItem(storageKey, v); } catch { /* fine */ } };
  return [view, change];
};

const TicketSheet = ({ yatraId, yatraTitle, active = true }) => {
  const [view, setView] = useView(`seatView:${yatraId}`);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [saveState, setSaveState] = useState('');      // '', 'saving', 'saved', or an error message
  const [showSharing, setShowSharing] = useState(false);
  const [candidates, setCandidates] = useState(null);
  const [chosenEditors, setChosenEditors] = useState([]);
  const [detailsFor, setDetailsFor] = useState(null);

  const load = useCallback(() => {
    return ticketSheetApi.get(yatraId)
      .then(res => {
        setData(res.data);
        setChosenEditors((res.data.editors || []).map(e => e._id));
        setError('');
      })
      // A failed refresh keeps what's shown; only a failed first load shows the error
      .catch(err => setData(d => { if (!d) setError(err.response?.data?.message || 'Could not load the seat allotment sheet.'); return d; }));
  }, [yatraId]);
  useEffect(() => { load(); }, [load]);
  useWhenShownAgain(active, load);

  // Pick up other editors' changes when coming back to the tab
  useEffect(() => {
    const onVisible = () => { if (document.visibilityState === 'visible') load(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [load]);

  if (error) return <p style={{ color: 'var(--text-secondary)' }}>{error}</p>;
  if (!data) return <p>Loading…</p>;
  const can = data.can || {};

  // Change "Allotted to" (or Cancelled) right away on screen, then save; put it back if saving fails
  const setField = (field, values) => setData(d => ({
    ...d,
    journeys: d.journeys.map(j => ({ ...j, rows: j.rows.map(r => (values.has(r.passenger) ? { ...r, [field]: values.get(r.passenger) } : r)) }))
  }));
  const save = (field, fallback) => async (changes) => {
    const before = new Map(changes.map(c => [c.row.passenger, c.row[field] ?? fallback]));
    setField(field, new Map(changes.map(c => [c.row.passenger, c.value])));
    setSaveState('saving');
    try {
      const res = await ticketSheetApi.saveAllotments(yatraId, changes.map(c => ({ ticket: c.row.ticket, passenger: c.row.passenger, [field]: c.value })));
      setSaveState(res.data.missing ? res.data.message : 'saved');
      setData(d => ({ ...d, updatedAt: new Date().toISOString(), updatedBy: null }));
    } catch (err) {
      setField(field, before);
      setSaveState(err.response?.data?.message || 'Could not save. Check your connection and try again.');
      throw err;
    }
  };
  const commit = save('allottedTo', '');
  const commitCancel = save('cancelled', false);

  // --- sharing ---
  const shareUrl = data.shareToken ? `${window.location.origin}/sheet/${data.shareToken}` : '';
  const linkAction = async (action) => {
    if (action === 'replace' && !window.confirm('Make a new link? The current link will stop working.')) return;
    if (action === 'off' && !window.confirm('Turn the link off? It will stop working for everyone who has it.')) return;
    try {
      const res = await ticketSheetApi.shareLink(yatraId, action);
      setData(d => ({ ...d, shareToken: res.data.shareToken })); setNotice(res.data.message);
    } catch (err) { alert(err.response?.data?.message || 'Could not change the link.'); }
  };
  const copyLink = async () => {
    try { await navigator.clipboard.writeText(shareUrl); setNotice('Link copied.'); }
    catch { window.prompt('Copy this link:', shareUrl); }
  };
  const openSharing = async () => {
    setShowSharing(s => !s);
    if (candidates) return;
    try { const res = await ticketSheetApi.editorCandidates(yatraId); setCandidates(res.data.candidates); }
    catch { setCandidates([]); }
  };
  const saveEditors = async () => {
    try {
      const res = await ticketSheetApi.setEditors(yatraId, chosenEditors);
      setData(d => ({ ...d, editors: res.data.editors })); setNotice(res.data.message);
    } catch (err) { alert(err.response?.data?.message || 'Could not save editors.'); }
  };

  const needs = data.needsDetails || [];
  const saveText = saveState === 'saving' ? 'Saving…' : saveState === 'saved' ? '✓ Saved' : saveState;

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px', flexWrap: 'wrap', gap: '10px' }}>
        <h2>Seat Allotment &amp; Itinerary</h2>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
          {saveText && <span role="status" style={{ fontSize: '0.85rem', color: saveState === 'saved' ? 'var(--accent-success)' : saveState === 'saving' ? 'var(--text-secondary)' : 'var(--accent-danger)' }}>{saveText}</span>}
          {can.manage && <Button variant="default" style={{ width: 'auto' }} onClick={openSharing}>🔗 Share</Button>}
        </div>
      </div>
      <ViewSwitch view={view} onChange={setView} />
      {view === 'itinerary' ? (
        <Itinerary yatraId={yatraId} journeys={data.journeys} items={data.itinerary || []} yatra={data.yatra} canEdit={Boolean(can.manage)} title={yatraTitle}
          onItemsChange={(itinerary) => setData(d => ({ ...d, itinerary }))} />
      ) : (<>
      {data.updatedAt && (
        <p style={{ fontSize: '0.8rem', marginBottom: '14px' }}>
          Last allotted {new Date(data.updatedAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}{data.updatedBy ? ` by ${data.updatedBy}` : ''}
        </p>
      )}
      {notice && <p role="status" style={{ color: 'var(--accent-success)', fontSize: '0.9rem', marginBottom: '12px' }}>✓ {notice}</p>}

      {showSharing && can.manage && (
        <div style={{ background: 'var(--inset-bg)', borderRadius: '10px', padding: '16px', marginBottom: '18px' }}>
          <h3 style={{ fontSize: '1rem', marginBottom: '6px' }}>View-only link</h3>
          <p style={{ fontSize: '0.85rem', marginBottom: '10px' }}>Anyone with the link can view the sheets without signing in.</p>
          {shareUrl ? (
            <>
              <input className="input-field" readOnly value={shareUrl} onFocus={e => e.target.select()} aria-label="Share link" style={{ marginBottom: '10px' }} />
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                <Button variant="primary" style={{ width: 'auto' }} onClick={copyLink}>Copy link</Button>
                <Button variant="default" style={{ width: 'auto' }} onClick={() => linkAction('replace')}>New link</Button>
                <Button variant="danger" style={{ width: 'auto' }} onClick={() => linkAction('off')}>Turn off</Button>
              </div>
            </>
          ) : (
            <Button variant="primary" style={{ width: 'auto' }} onClick={() => linkAction('create')}>Create link</Button>
          )}

          <h3 style={{ fontSize: '1rem', margin: '20px 0 6px' }}>Who else can edit “Allotted to”</h3>
          <p style={{ fontSize: '0.85rem', marginBottom: '10px' }}>The yatra's managers and centre admins can always edit. You can also let participants of this yatra or managers of the centre edit it.</p>
          {candidates === null ? <p>Loading…</p> : candidates.length === 0 ? (
            <p style={{ fontSize: '0.85rem' }}>No approved participants or other managers yet.</p>
          ) : (
            <>
              <div style={{ maxHeight: '220px', overflowY: 'auto', display: 'grid', gap: '6px', marginBottom: '10px' }}>
                {candidates.map(p => (
                  <label key={p._id} style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', fontSize: '0.9rem', color: 'var(--text-primary)' }}>
                    <input type="checkbox" checked={chosenEditors.includes(p._id)} onChange={() => setChosenEditors(ch => ch.includes(p._id) ? ch.filter(x => x !== p._id) : [...ch, p._id])} style={{ accentColor: 'var(--accent-primary)' }} />
                    {fullName(p)} <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}>· {p.role === 'Manager' ? 'manager' : 'participant'}</span>
                  </label>
                ))}
              </div>
              <Button variant="default" style={{ width: 'auto' }} onClick={saveEditors}>Save editors</Button>
            </>
          )}
        </div>
      )}

      {can.manage && needs.length > 0 && <NeedsDetails yatraId={yatraId} items={needs} onChanged={load} onEnter={setDetailsFor} />}

      {data.journeys.length ? (
        <JourneySheets journeys={data.journeys} storageKey={`seatJourney:${yatraId}`} title={yatraTitle} canEdit={can.edit} suggestions={data.suggestions} onCommit={commit} onCancel={commitCancel} />
      ) : (
        <div style={{ padding: '18px 0' }}>
          <p style={{ marginBottom: '6px' }}>No seats to allot yet.</p>
          {can.manage && (
            <p style={{ fontSize: '0.9rem' }}>
              {data.ticketCount ? 'Read the ticket PDFs above, or enter their details, to make the sheets.' : 'Upload the ticket PDFs in the Tickets tab. Each train journey gets its own sheet, with the names and seats from the tickets.'}
            </p>
          )}
        </div>
      )}

      {data.legacy && <LegacySheet sheet={data.legacy} title={yatraTitle} />}
      </>)}

      {detailsFor && (
        <TicketDetailsModal ticket={detailsFor} onClose={() => setDetailsFor(null)} onSaved={() => { setDetailsFor(null); setNotice('Ticket details saved.'); load(); }} />
      )}
    </div>
  );
};

export default TicketSheet;
