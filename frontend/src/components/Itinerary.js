import React, { useState, useMemo } from 'react';
import Button from './Button';
import { ticketSheetApi } from '../utils/api';

// A yatra's itinerary, day by day. Train journeys come from the tickets, so they appear (and change)
// by themselves as tickets are added, read or corrected. Managers can add other entries by hand
// (stays, darshan, sightseeing…).

const MONTHS = { jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06', jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12' };

// "16:55 15-Jan-2027" -> { date: '2027-01-15', time: '16:55' }
const parseWhen = (s) => {
  const m = String(s || '').match(/(\d{1,2}):(\d{2})\s+(\d{1,2})-([A-Za-z]{3})-(\d{4})/);
  if (!m || !MONTHS[m[4].toLowerCase()]) return null;
  return { date: `${m[5]}-${MONTHS[m[4].toLowerCase()]}-${m[3].padStart(2, '0')}`, time: `${m[1].padStart(2, '0')}:${m[2]}` };
};
// A date as YYYY-MM-DD in India time
const isoDay = (d) => {
  if (!d) return '';
  const t = new Date(d);
  if (Number.isNaN(t.getTime())) return '';
  return t.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
};
const dayLabel = (iso) => new Date(iso + 'T00:00:00').toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
const dayNumber = (iso, start) => {
  if (!start) return null;
  const n = Math.round((new Date(iso + 'T00:00:00Z') - new Date(start + 'T00:00:00Z')) / 86400000) + 1;
  return n >= 1 ? n : null;
};
const csvCell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;

// Train journeys -> itinerary entries (departure, plus arrival when it's on another day)
const trainEntries = (journeys) => {
  const out = [];
  for (const j of journeys) {
    const dep = parseWhen(j.departure);
    const arr = parseWhen(j.arrival);
    const date = dep?.date || isoDay(j.journeyOn) || '';
    const passengers = j.rows.length;
    const boarding = (j.boarding || []).filter(b => b !== j.from);
    const facts = [
      j.classes?.length ? `Class ${j.classes.join(', ')}` : '',
      boarding.length ? `Boarding at ${boarding.join(', ')}` : '',
      `${passengers} passenger${passengers === 1 ? '' : 's'} on ${j.pnrs} PNR${j.pnrs === 1 ? '' : 's'}`
    ].filter(Boolean);
    const arriveText = arr ? `Arrives ${arr.time}${arr.date !== date ? `, ${dayLabel(arr.date)}` : ''}` : '';
    out.push({
      key: `train-${j.key}`, kind: 'train', date, time: dep?.time || '',
      title: `🚆 ${j.train.number}${j.train.name ? ` ${j.train.name}` : ''}`,
      place: `${j.from} → ${j.to}`,
      details: [arriveText, ...facts].filter(Boolean).join(' · ')
    });
    if (arr && arr.date !== date) {
      out.push({ key: `arrive-${j.key}`, kind: 'train', date: arr.date, time: arr.time, title: `🚉 Arrive at ${j.to}`, place: '', details: `Train ${j.train.number} from ${j.from}` });
    }
  }
  return out;
};

const EMPTY = { date: '', time: '', endTime: '', title: '', place: '', details: '' };

const ItemForm = ({ initial, defaultDate, onSave, onCancel }) => {
  const [form, setForm] = useState(() => ({ ...EMPTY, date: defaultDate || '', ...initial }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setError('');
    try { await onSave(form); }
    catch (err) { setError(err.response?.data?.message || 'Could not save. Please try again.'); setBusy(false); }
  };
  const field = (k, label, props = {}) => (
    <div style={{ flex: props.flex || '1 1 140px', minWidth: 0 }}>
      <label htmlFor={`itin-${k}`} style={{ display: 'block', marginBottom: '4px', fontSize: '0.85rem' }}>{label}</label>
      <input id={`itin-${k}`} className="input-field" value={form[k]} onChange={set(k)} {...props.input} />
    </div>
  );
  return (
    <form onSubmit={submit} style={{ background: 'var(--inset-bg)', borderRadius: '10px', padding: '14px 16px', marginBottom: '16px' }}>
      <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', marginBottom: '10px' }}>
        {field('date', 'Date', { input: { type: 'date', required: true } })}
        {field('time', 'From (optional)', { input: { type: 'time' } })}
        {field('endTime', 'To (optional)', { input: { type: 'time', disabled: !form.time } })}
      </div>
      <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', marginBottom: '10px' }}>
        {field('title', 'What', { flex: '2 1 220px', input: { required: true, maxLength: 120, placeholder: 'e.g. Check in at the dharamshala' } })}
        {field('place', 'Place (optional)', { input: { maxLength: 120, placeholder: 'e.g. ISKCON Mayapur' } })}
      </div>
      <label htmlFor="itin-details" style={{ display: 'block', marginBottom: '4px', fontSize: '0.85rem' }}>Details (optional)</label>
      <textarea id="itin-details" className="input-field" rows={2} maxLength={1000} value={form.details} onChange={set('details')} style={{ marginBottom: '10px', resize: 'vertical' }} />
      {error && <p role="alert" style={{ color: 'var(--accent-danger)', marginBottom: '10px' }}>{error}</p>}
      <div style={{ display: 'flex', gap: '8px' }}>
        <Button type="submit" variant="primary" style={{ width: 'auto' }} disabled={busy}>{busy ? 'Saving…' : 'Save'}</Button>
        <Button variant="default" style={{ width: 'auto' }} onClick={onCancel} disabled={busy}>Cancel</Button>
      </div>
    </form>
  );
};

const Itinerary = ({ yatraId, journeys = [], items = [], yatra, canEdit = false, onItemsChange, title }) => {
  const [editing, setEditing] = useState(null);   // 'new', an item id, or null
  const start = isoDay(yatra?.startDate);

  const days = useMemo(() => {
    const all = [...trainEntries(journeys), ...items.map(i => ({ ...i, key: i._id, kind: 'item' }))];
    const groups = new Map();
    all.forEach(e => { const k = e.date || ''; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(e); });
    return [...groups.entries()]
      .sort(([a], [b]) => (a === '' ? 1 : b === '' ? -1 : a.localeCompare(b)))
      .map(([date, entries]) => ({ date, entries: entries.sort((a, b) => (a.time || '').localeCompare(b.time || '') || a.title.localeCompare(b.title)) }));
  }, [journeys, items]);

  const save = async (form, id) => {
    const res = id ? await ticketSheetApi.updateItinerary(yatraId, id, form) : await ticketSheetApi.addItinerary(yatraId, form);
    onItemsChange(res.data.itinerary);
    setEditing(null);
  };
  const remove = async (item) => {
    if (!window.confirm(`Remove "${item.title}" from the itinerary?`)) return;
    try { const res = await ticketSheetApi.deleteItinerary(yatraId, item._id); onItemsChange(res.data.itinerary); }
    catch (err) { alert(err.response?.data?.message || 'Could not remove it.'); }
  };
  const downloadCsv = () => {
    const lines = [['Day', 'Date', 'Time', 'What', 'Place', 'Details'].map(csvCell).join(',')];
    days.forEach(d => d.entries.forEach(e => {
      const n = d.date ? dayNumber(d.date, start) : null;
      lines.push([n ? `Day ${n}` : '', d.date ? dayLabel(d.date) : 'Date not known', e.endTime ? `${e.time}–${e.endTime}` : e.time, e.title.replace(/^[^\p{L}\p{N}]+/u, ''), e.place, e.details].map(csvCell).join(','));
    }));
    const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${(title || 'Yatra').replace(/[^\w\-. ]+/g, '').trim() || 'Yatra'} - itinerary.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  return (
    <div>
      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center', marginBottom: '14px' }}>
        <p style={{ fontSize: '0.85rem', flex: '1 1 260px', margin: 0 }}>
          Train journeys are added from the tickets and update by themselves.{canEdit ? ' Add anything else (stays, darshan, sightseeing) yourself.' : ''}
        </p>
        {days.length > 0 && <Button variant="default" style={{ width: 'auto' }} onClick={downloadCsv}>⬇ CSV</Button>}
        {canEdit && editing !== 'new' && <Button variant="primary" style={{ width: 'auto' }} onClick={() => setEditing('new')}>+ Add to itinerary</Button>}
      </div>

      {editing === 'new' && <ItemForm defaultDate={start} onSave={(f) => save(f)} onCancel={() => setEditing(null)} />}

      {!days.length && <p style={{ padding: '12px 0' }}>Nothing on the itinerary yet. {canEdit ? 'Upload the tickets, or add an entry.' : ''}</p>}

      <ol style={{ listStyle: 'none', padding: 0, margin: 0, display: 'grid', gap: '18px' }}>
        {days.map(d => {
          const n = d.date ? dayNumber(d.date, start) : null;
          return (
            <li key={d.date || 'none'}>
              <h3 style={{ fontSize: '1rem', marginBottom: '8px', display: 'flex', gap: '8px', alignItems: 'baseline', flexWrap: 'wrap' }}>
                {n && <span style={{ color: 'var(--accent-primary)' }}>Day {n}</span>}
                <span>{d.date ? dayLabel(d.date) : 'Date not known'}</span>
              </h3>
              <ul style={{ listStyle: 'none', padding: 0, margin: 0, borderLeft: '2px solid var(--glass-border)' }}>
                {d.entries.map(e => (
                  <li key={e.key} style={{ padding: '6px 0 10px 14px', position: 'relative' }}>
                    {editing === e.key ? (
                      <ItemForm initial={e} onSave={(f) => save(f, e._id)} onCancel={() => setEditing(null)} />
                    ) : (
                      <div style={{ display: 'flex', gap: '12px', alignItems: 'flex-start', flexWrap: 'wrap' }}>
                        <div style={{ width: '92px', flexShrink: 0, fontVariantNumeric: 'tabular-nums', color: 'var(--text-secondary)', fontSize: '0.9rem' }}>
                          {e.time ? (e.endTime ? `${e.time}–${e.endTime}` : e.time) : 'All day'}
                        </div>
                        <div style={{ flex: '1 1 200px', minWidth: 0 }}>
                          <div style={{ fontWeight: 600 }}>
                            {e.title}
                            {e.kind === 'train' && <span style={{ marginLeft: '8px', fontSize: '0.7rem', fontWeight: 500, padding: '1px 6px', borderRadius: '6px', background: 'var(--inset-bg)', color: 'var(--text-secondary)', verticalAlign: 'middle' }}>from tickets</span>}
                          </div>
                          {e.place && <div style={{ fontSize: '0.9rem' }}>📍 {e.place}</div>}
                          {e.details && <div style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{e.details}</div>}
                        </div>
                        {canEdit && e.kind === 'item' && (
                          <div style={{ display: 'flex', gap: '6px' }}>
                            <Button variant="default" style={{ width: 'auto', padding: '4px 8px', fontSize: '0.8rem' }} onClick={() => setEditing(e.key)}>Edit</Button>
                            <Button variant="danger" style={{ width: 'auto', padding: '4px 8px', fontSize: '0.8rem' }} onClick={() => remove(e)}>Remove</Button>
                          </div>
                        )}
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </li>
          );
        })}
      </ol>
    </div>
  );
};

export default Itinerary;
