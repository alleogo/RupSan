import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import Button from './Button';
import MoreMenu from './MoreMenu';
import { serviceApi } from '../utils/api';
import { useWhenShownAgain } from '../utils/refresh';

// Services allotment for a yatra, shown as one table like a spreadsheet: a row per service, then
// Devotee 1, Devotee 2, … (as many columns as the biggest service needs), then its details.
// Clicking a service opens its own sheet listing the people allotted to it, with notes. Any number of people can be allotted.
// Managers add services and people (enrolled people from a list, anyone else by name) and write notes;
// approved participants view it, with their own services shown first.

const norm = (s) => String(s || '').trim().toLowerCase();
const csvCell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
const fileName = (s) => String(s || '').replace(/[^\w\-. ]+/g, '').trim();
const saveCsv = (lines, name) => {
  const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};
const ALL = '__all__';

const Modal = ({ label, children, onSubmit, width = '520px' }) => createPortal(
  <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.7)', display: 'flex', justifyContent: 'center', alignItems: 'flex-start', zIndex: 1000, backdropFilter: 'blur(4px)', overflowY: 'auto', padding: '40px 16px' }}>
    <form onSubmit={onSubmit} className="animate-fade-in" role="dialog" aria-label={label} style={{ width: '100%', maxWidth: width, background: 'var(--bg-secondary)', padding: '24px', borderRadius: 'var(--radius-lg)', border: '1px solid var(--glass-border)', margin: 'auto' }}>
      {children}
    </form>
  </div>,
  document.body
);

// Add or edit a service: name and description
const ServiceForm = ({ initial, onSave, onClose }) => {
  const [name, setName] = useState(initial?.name || '');
  const [description, setDescription] = useState(initial?.description || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setError('');
    try { await onSave({ name, description }); }
    catch (err) { setError(err.response?.data?.message || 'Could not save the service.'); setBusy(false); }
  };
  return (
    <Modal label={initial ? 'Edit service' : 'Add service'} onSubmit={submit}>
      <h2 style={{ marginBottom: '16px' }}>{initial ? 'Edit service' : 'Add a service'}</h2>
      <label htmlFor="svc-name" style={{ display: 'block', marginBottom: '4px', fontSize: '0.9rem' }}>Name</label>
      <input id="svc-name" className="input-field" value={name} onChange={e => setName(e.target.value)} maxLength={80} required autoFocus placeholder="e.g. Kitchen seva" style={{ marginBottom: '12px' }} />
      <label htmlFor="svc-desc" style={{ display: 'block', marginBottom: '4px', fontSize: '0.9rem' }}>Description</label>
      <textarea id="svc-desc" className="input-field" value={description} onChange={e => setDescription(e.target.value)} maxLength={2000} rows={5}
        placeholder="What the service involves, when and where, who to report to…" style={{ marginBottom: '16px', resize: 'vertical' }} />
      {error && <p role="alert" style={{ color: 'var(--accent-danger)', marginBottom: '12px' }}>{error}</p>}
      <div style={{ display: 'flex', gap: '12px' }}>
        <Button variant="default" onClick={onClose} disabled={busy} style={{ flex: 1, background: 'rgba(var(--tint-rgb),0.1)' }}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={busy} style={{ flex: 1 }}>{busy ? 'Saving…' : initial ? 'Save' : 'Add service'}</Button>
      </div>
    </Modal>
  );
};

// Pick people to allot: enrolled people (tick boxes) and anyone else by name
const AddPeople = ({ service, enrolled, onAdd, onClose }) => {
  const [search, setSearch] = useState('');
  const [picked, setPicked] = useState(() => new Set());
  const [others, setOthers] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const already = useMemo(() => new Set(service.people.filter(p => p.user).map(p => String(p.user))), [service]);
  const shown = enrolled.filter(p => !norm(search) || norm(p.name).includes(norm(search)) || norm(p.centre).includes(norm(search)));
  const addable = shown.filter(p => !already.has(String(p._id)));
  const allPicked = addable.length > 0 && addable.every(p => picked.has(p._id));
  const toggle = (id) => setPicked(s => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const names = others.split('\n').map(s => s.trim()).filter(Boolean);

  const submit = async (e) => {
    e.preventDefault();
    if (!picked.size && !names.length) return;
    setBusy(true); setError('');
    try { await onAdd({ users: [...picked], names }); }
    catch (err) { setError(err.response?.data?.message || 'Could not add them.'); setBusy(false); }
  };
  return (
    <Modal label={`Add people to ${service.name}`} onSubmit={submit} width="560px">
      <h2 style={{ marginBottom: '4px' }}>Add people</h2>
      <p style={{ fontSize: '0.9rem', marginBottom: '14px' }}>to <strong>{service.name}</strong></p>
      <div style={{ display: 'flex', gap: '8px', alignItems: 'center', marginBottom: '8px', flexWrap: 'wrap' }}>
        <input className="input-field" value={search} onChange={e => setSearch(e.target.value)} placeholder="Search enrolled people" aria-label="Search enrolled people" style={{ flex: '1 1 200px', width: 'auto' }} autoFocus />
        <label style={{ display: 'flex', gap: '6px', alignItems: 'center', fontSize: '0.9rem', cursor: 'pointer', color: 'var(--text-primary)' }}>
          <input type="checkbox" checked={allPicked} disabled={!addable.length} style={{ accentColor: 'var(--accent-primary)' }}
            onChange={() => setPicked(s => { const n = new Set(s); addable.forEach(p => (allPicked ? n.delete(p._id) : n.add(p._id))); return n; })} />
          Select all{search ? ' shown' : ''}
        </label>
      </div>
      <div style={{ maxHeight: '260px', overflowY: 'auto', border: '1px solid var(--glass-border)', borderRadius: '8px', marginBottom: '14px' }}>
        {!enrolled.length && <p style={{ padding: '12px' }}>No one is in the Registrations Log yet. Add people by name below.</p>}
        {enrolled.length > 0 && !shown.length && <p style={{ padding: '12px' }}>No one matches.</p>}
        {shown.map(p => {
          const isIn = already.has(String(p._id));
          return (
            <label key={p._id} style={{ display: 'flex', gap: '10px', alignItems: 'center', padding: '8px 12px', borderBottom: '1px solid rgba(var(--tint-rgb),0.06)', cursor: isIn ? 'default' : 'pointer', color: isIn ? 'var(--text-secondary)' : 'var(--text-primary)' }}>
              <input type="checkbox" checked={isIn || picked.has(p._id)} disabled={isIn} onChange={() => toggle(p._id)} style={{ accentColor: 'var(--accent-primary)' }} />
              <span style={{ flex: 1, minWidth: 0 }}>{p.name}{p.centre && <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)' }}> · {p.centre}</span>}</span>
              {isIn && <span style={{ fontSize: '0.8rem' }}>already added</span>}
            </label>
          );
        })}
      </div>
      <label htmlFor="svc-others" style={{ display: 'block', marginBottom: '4px', fontSize: '0.9rem' }}>Others, not in the Registrations Log (one name per line)</label>
      <textarea id="svc-others" className="input-field" rows={3} value={others} onChange={e => setOthers(e.target.value)} placeholder={'e.g. Driver – Ramesh\nCook – Sita'} style={{ marginBottom: '14px', resize: 'vertical' }} />
      {error && <p role="alert" style={{ color: 'var(--accent-danger)', marginBottom: '12px' }}>{error}</p>}
      <div style={{ display: 'flex', gap: '12px' }}>
        <Button variant="default" onClick={onClose} disabled={busy} style={{ flex: 1, background: 'rgba(var(--tint-rgb),0.1)' }}>Cancel</Button>
        <Button type="submit" variant="primary" disabled={busy || (!picked.size && !names.length)} style={{ flex: 1 }}>
          {busy ? 'Adding…' : `Add ${picked.size + names.length || ''}`.trim()}
        </Button>
      </div>
    </Modal>
  );
};

// One service's sheet: the people allotted, with tick-box / Shift-click selection and editable notes
const PeopleGrid = ({ service, canEdit, me, onNotes, onRemove, onAddClick }) => {
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(() => new Set());
  const [anchor, setAnchor] = useState(null);
  const [editing, setEditing] = useState(null);     // { ids: [...], value }
  const [bulkNote, setBulkNote] = useState('');
  const inputRef = useRef(null);

  useEffect(() => { setSelected(new Set()); setEditing(null); setQuery(''); }, [service._id]);
  useEffect(() => { if (editing) inputRef.current?.focus(); }, [editing]);

  const rows = useMemo(() => {
    const q = norm(query);
    return service.people.filter(p => !q || [p.name, p.centre, p.note].some(v => norm(v).includes(q)));
  }, [service.people, query]);
  const selectedRows = rows.filter(r => selected.has(r._id));

  const click = (e, row) => {
    const idx = rows.findIndex(r => r._id === row._id);
    if (e.shiftKey && anchor) {
      const a = rows.findIndex(r => r._id === anchor);
      if (a >= 0) {
        const [lo, hi] = a < idx ? [a, idx] : [idx, a];
        setSelected(s => { const n = new Set(s); rows.slice(lo, hi + 1).forEach(r => n.add(r._id)); return n; });
        return;
      }
    }
    setSelected(s => { const n = new Set(s); if (n.has(row._id)) n.delete(row._id); else n.add(row._id); return n; });
    setAnchor(row._id);
  };
  const allChecked = rows.length > 0 && rows.every(r => selected.has(r._id));

  const saveNote = async (ids, value) => {
    setEditing(null);
    const changed = ids.filter(id => (service.people.find(p => p._id === id)?.note || '') !== value.trim());
    if (changed.length) await onNotes(changed.map(id => ({ id, note: value })));
  };

  return (
    <div>
      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center', marginBottom: '10px' }}>
        <input className="input-field" value={query} onChange={e => setQuery(e.target.value)} placeholder="Search this sheet" aria-label="Search this sheet" style={{ flex: '1 1 180px', width: 'auto', maxWidth: '320px' }} />
        <span style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>{service.people.length} allotted</span>
        <span style={{ flex: 1 }} />
        {canEdit && <Button variant="primary" style={{ width: 'auto' }} onClick={onAddClick}>+ Add people</Button>}
      </div>

      {canEdit && selectedRows.length > 0 && (
        <div className="seat-toolbar" style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center', padding: '8px 10px', borderRadius: '8px', background: 'var(--inset-bg)', marginBottom: '10px' }}>
          <strong style={{ fontSize: '0.9rem' }}>{selectedRows.length} selected</strong>
          <input className="input-field" value={bulkNote} onChange={e => setBulkNote(e.target.value)} placeholder="Note for all selected" aria-label="Note for all selected" maxLength={300}
            style={{ flex: '1 1 160px', width: 'auto', padding: '6px 10px' }}
            onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); saveNote(selectedRows.map(r => r._id), bulkNote); setBulkNote(''); } }} />
          <Button variant="default" style={{ width: 'auto', padding: '6px 10px' }} onClick={() => { saveNote(selectedRows.map(r => r._id), bulkNote); setBulkNote(''); }}>Set note</Button>
          <Button variant="danger" style={{ width: 'auto', padding: '6px 10px' }} onClick={() => onRemove(selectedRows).then(ok => ok && setSelected(new Set()))}>Remove</Button>
          <Button variant="default" style={{ width: 'auto', padding: '6px 10px' }} onClick={() => setSelected(new Set())}>Clear selection</Button>
        </div>
      )}

      {service.people.length === 0 ? (
        <p style={{ padding: '10px 0' }}>No one is allotted to this service yet.{canEdit ? ' Use + Add people.' : ''}</p>
      ) : (
        <div className="table-scroll" style={{ overflowX: 'auto' }}>
          <table className="seat-grid" style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
            <thead>
              <tr style={{ borderBottom: '1px solid var(--glass-border)' }}>
                {canEdit && (
                  <th scope="col" style={{ width: '36px', padding: '8px' }}>
                    <input type="checkbox" aria-label="Select all" checked={allChecked} onChange={() => setSelected(allChecked ? new Set() : new Set(rows.map(r => r._id)))} style={{ accentColor: 'var(--accent-primary)' }} />
                  </th>
                )}
                <th scope="col" style={{ width: '44px', padding: '8px', color: 'var(--text-secondary)' }}>#</th>
                <th scope="col" style={{ padding: '8px', color: 'var(--text-secondary)' }}>Name</th>
                <th scope="col" style={{ padding: '8px', color: 'var(--text-secondary)' }}>Centre</th>
                <th scope="col" style={{ padding: '8px', color: 'var(--text-secondary)', minWidth: '200px' }}>Note</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((p, i) => {
                const mine = me && String(p.user) === String(me);
                const isSel = selected.has(p._id);
                const editingThis = editing && editing.ids.length === 1 && editing.ids[0] === p._id;
                return (
                  <tr key={p._id} aria-selected={canEdit ? isSel : undefined} className={[isSel && 'selected', mine && 'mine'].filter(Boolean).join(' ') || undefined}
                    style={{ borderBottom: '1px solid var(--border-color)' }}>
                    {canEdit && (
                      <td style={{ padding: '8px' }}>
                        <input type="checkbox" aria-label={`Select ${p.name}`} checked={isSel} onChange={() => {}} onClick={e => click(e, p)} style={{ accentColor: 'var(--accent-primary)' }} />
                      </td>
                    )}
                    <td style={{ padding: '8px', color: 'var(--text-secondary)', fontVariantNumeric: 'tabular-nums' }}>{i + 1}</td>
                    <td style={{ padding: '8px' }}>
                      {p.name}
                      {mine && <span style={{ marginLeft: '6px', fontSize: '0.75rem', color: 'var(--accent-primary)' }}>(you)</span>}
                      {!p.user && <span title="Not in the Registrations Log" style={{ marginLeft: '6px', fontSize: '0.75rem', color: 'var(--text-secondary)' }}>· added by name</span>}
                    </td>
                    <td style={{ padding: '8px', color: 'var(--text-secondary)' }}>{p.centre}</td>
                    <td style={{ padding: canEdit ? '4px 8px' : '8px' }}
                      onClick={() => { if (canEdit && !editingThis) setEditing({ ids: [p._id], value: p.note || '' }); }}>
                      {editingThis ? (
                        <input ref={inputRef} className="input-field" value={editing.value} maxLength={300} aria-label={`Note for ${p.name}`}
                          onChange={e => setEditing({ ...editing, value: e.target.value })}
                          onKeyDown={e => {
                            if (e.key === 'Enter') { e.preventDefault(); saveNote(editing.ids, editing.value); }
                            if (e.key === 'Escape') setEditing(null);
                          }}
                          onBlur={() => saveNote(editing.ids, editing.value)}
                          style={{ padding: '6px 8px' }} />
                      ) : (
                        <span style={{ display: 'block', minHeight: '1.4em', cursor: canEdit ? 'text' : 'default', color: p.note ? 'inherit' : 'var(--text-secondary)' }}>
                          {p.note || (canEdit ? 'Add a note' : '')}
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!rows.length && <p style={{ marginTop: '10px' }}>No one matches.</p>}
        </div>
      )}
      {canEdit && service.people.length > 0 && (
        <p style={{ fontSize: '0.8rem', marginTop: '10px', color: 'var(--text-secondary)' }}>
          Click a note to edit it (Enter saves). Tick people, or Shift-click a range, to set one note for all of them or remove them.
        </p>
      )}
    </div>
  );
};

const devoteeColumns = (services) => Math.max(2, ...services.map(s => s.people.length));

// All services in one table: Service | Devotee 1 | Devotee 2 | … | Details
const ServicesTable = ({ services, canEdit, me, onOpen, onAdd, onEdit, onDelete }) => {
  const cols = devoteeColumns(services);
  return (
    <div className="table-scroll" style={{ overflowX: 'auto' }}>
      <table className="svc-table">
        <thead>
          <tr>
            <th scope="col">Service</th>
            {Array.from({ length: cols }, (_, i) => <th key={i} scope="col">Devotee {i + 1}</th>)}
            <th scope="col" className="svc-details">Details</th>
          </tr>
        </thead>
        <tbody>
          {services.map(s => (
            <tr key={s._id}>
              <th scope="row" className="svc-name">
                <div className="svc-name-in">
                  <button type="button" onClick={() => onOpen(s._id)} title="Open this service's sheet">{s.name}</button>
                  {canEdit && (
                    <MoreMenu label={`More actions for ${s.name}`} items={[
                      { label: 'Add people…', onClick: () => onAdd(s._id) },
                      { label: 'Open sheet (notes, remove people)', onClick: () => onOpen(s._id) },
                      { label: 'Edit name and details…', onClick: () => onEdit(s) },
                      { label: 'Delete service', danger: true, onClick: () => onDelete(s) }
                    ]} />
                  )}
                </div>
              </th>
              {Array.from({ length: cols }, (_, i) => {
                const p = s.people[i];
                if (!p) {
                  return (
                    <td key={i} className="svc-empty">
                      {canEdit && i === s.people.length
                        ? <button type="button" className="svc-add" onClick={() => onAdd(s._id)} aria-label={`Add people to ${s.name}`}>+ Add</button>
                        : '-'}
                    </td>
                  );
                }
                const mine = me && String(p.user) === String(me);
                return (
                  <td key={p._id} className={mine ? 'mine' : undefined} title={p.note || undefined}>
                    {p.name}{mine && <span className="svc-you"> (you)</span>}
                    {p.note && <div className="svc-note">{p.note}</div>}
                  </td>
                );
              })}
              <td className="svc-details">{s.description}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};

const ServiceSheets = ({ yatraId, yatraTitle, me, active = true }) => {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [chosen, setChosen] = useState(ALL);        // ALL = the table of all services, else one service's sheet
  const [form, setForm] = useState(null);           // 'new' | service being edited | null
  const [adding, setAdding] = useState(null);      // id of the service people are being added to

  const load = useCallback(() => serviceApi.list(yatraId)
    .then(res => { setData(res.data); setError(''); })
    // A failed refresh keeps what's shown; only a failed first load shows the error
    .catch(err => setData(d => { if (!d) setError(err.response?.data?.message || 'Could not load the services.'); return d; })), [yatraId]);
  useEffect(() => { load(); }, [load]);
  useWhenShownAgain(active, load);
  useEffect(() => {
    const onVisible = () => { if (document.visibilityState === 'visible') load(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [load]);

  if (error) return <p style={{ color: 'var(--text-secondary)' }}>{error}</p>;
  if (!data) return <p>Loading…</p>;
  const can = data.can || {};
  const services = data.services;
  const choose = setChosen;
  const service = chosen === ALL ? null : services.find(s => s._id === chosen) || null;
  const showAll = !service && services.length > 0;
  const addingTo = adding && services.find(s => s._id === adding);
  const myServices = me ? services.filter(s => s.people.some(p => String(p.user) === String(me))) : [];

  const replace = (svc) => setData(d => ({ ...d, services: d.services.map(s => (s._id === svc._id ? svc : s)) }));
  const run = async (action, after) => {
    setStatus('Saving…');
    try {
      const res = await action();
      if (res.data.service) replace(res.data.service);
      setStatus(res.data.message || 'Saved');
      after?.(res);
      return true;
    } catch (err) {
      setStatus('');
      alert(err.response?.data?.message || 'Could not save. Please try again.');
      return false;
    }
  };

  const saveService = async (fields) => {
    if (form === 'new') {
      const res = await serviceApi.add(yatraId, fields);
      setData(d => ({ ...d, services: [...d.services, res.data.service] }));
    } else {
      const res = await serviceApi.update(yatraId, form._id, fields);
      replace(res.data.service);
    }
    setStatus('Saved');
    setForm(null);
  };
  const deleteService = async (svc) => {
    const n = svc.people.length;
    if (!window.confirm(`Delete the service "${svc.name}"${n ? ` and its list of ${n} ${n === 1 ? 'person' : 'people'}` : ''}? This can't be undone.`)) return;
    try {
      await serviceApi.remove(yatraId, svc._id);
      setData(d => ({ ...d, services: d.services.filter(s => s._id !== svc._id) }));
      choose(ALL);
      setStatus('Service deleted');
    } catch (err) { alert(err.response?.data?.message || 'Could not delete the service.'); }
  };
  const removePeople = async (rows) => {
    if (!window.confirm(rows.length === 1 ? `Remove ${rows[0].name} from ${service.name}?` : `Remove ${rows.length} people from ${service.name}?`)) return false;
    return run(() => serviceApi.removePeople(yatraId, service._id, rows.map(r => r._id)));
  };

  const downloadCsv = () => {
    let lines;
    if (showAll) {
      const cols = devoteeColumns(services);
      lines = [['Service', ...Array.from({ length: cols }, (_, i) => `Devotee ${i + 1}`), 'Details'].map(csvCell).join(',')];
      services.forEach(s => lines.push([s.name, ...Array.from({ length: cols }, (_, i) => s.people[i]?.name || '-'), s.description].map(csvCell).join(',')));
    } else {
      lines = [['Service', 'Description', 'Name', 'Centre', 'Note'].map(csvCell).join(',')];
      (service.people.length ? service.people : [{}]).forEach(p => lines.push([service.name, service.description, p.name, p.centre, p.note].map(csvCell).join(',')));
    }
    saveCsv(lines, `${fileName(yatraTitle) || 'Yatra'} - ${showAll ? 'services' : fileName(service.name) || 'service'}.csv`);
  };

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px', flexWrap: 'wrap', gap: '10px' }}>
        <h2>Services</h2>
        <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
          {status && <span role="status" style={{ fontSize: '0.85rem', color: status === 'Saving…' ? 'var(--text-secondary)' : 'var(--accent-success)' }}>{status === 'Saving…' ? status : `✓ ${status}`}</span>}
          {can.edit && <Button variant="primary" style={{ width: 'auto' }} onClick={() => setForm('new')}>+ Add service</Button>}
        </div>
      </div>

      {myServices.length > 0 && (
        <p style={{ marginBottom: '14px', padding: '10px 14px', borderRadius: '10px', background: 'var(--inset-bg)' }}>
          You're allotted to: {myServices.map((s, i) => (
            <React.Fragment key={s._id}>{i > 0 && ', '}<button type="button" onClick={() => choose(s._id)} style={{ background: 'none', border: 'none', padding: 0, font: 'inherit', color: 'var(--accent-primary)', cursor: 'pointer', fontWeight: 600 }}>{s.name}</button></React.Fragment>
          ))}
        </p>
      )}

      {!services.length ? (
        <p style={{ padding: '12px 0' }}>{can.edit ? 'No services yet. Add one (for example Kitchen seva or Luggage), describe it, then allot people to it.' : 'No services have been set up for this yatra yet.'}</p>
      ) : (
        <>
          <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap', marginBottom: '14px' }}>
            {showAll ? (
              <span style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>{services.length} service{services.length === 1 ? '' : 's'}{can.edit ? ' · click a service to open its sheet, with notes' : ''}</span>
            ) : (
              <>
                <Button variant="default" style={{ width: 'auto' }} onClick={() => choose(ALL)}>← All services</Button>
                <select id="service-pick" aria-label="Service" className="input-field" value={service._id} onChange={e => choose(e.target.value)} style={{ width: 'auto', minWidth: '200px', maxWidth: '100%', flex: '0 1 auto' }}>
                  {services.map(s => <option key={s._id} value={s._id}>{s.name} ({s.people.length})</option>)}
                </select>
              </>
            )}
            <span style={{ flex: 1 }} />
            <Button variant="default" style={{ width: 'auto' }} onClick={downloadCsv}>⬇ CSV</Button>
          </div>

          {showAll ? (
            <ServicesTable services={services} canEdit={can.edit} me={me} onOpen={choose}
              onAdd={setAdding}
              onEdit={setForm} onDelete={deleteService} />
          ) : (
            <>
              <section aria-label="Service info" style={{ background: 'var(--inset-bg)', borderRadius: '10px', padding: '14px 16px', marginBottom: '16px' }}>
                <div style={{ display: 'flex', gap: '10px', alignItems: 'flex-start', flexWrap: 'wrap' }}>
                  <div style={{ flex: '1 1 240px', minWidth: 0 }}>
                    <div style={{ fontSize: '1.1rem', fontWeight: 600, marginBottom: '6px' }}>🙏 {service.name}</div>
                    <p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', margin: 0, color: service.description ? 'var(--text-primary)' : 'var(--text-secondary)' }}>
                      {service.description || 'No description.'}
                    </p>
                    <p style={{ fontSize: '0.8rem', marginTop: '8px', marginBottom: 0 }}>
                      {service.people.length} {service.people.length === 1 ? 'person' : 'people'} allotted
                      {service.updatedAt ? ` · updated ${new Date(service.updatedAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}${service.updatedBy ? ` by ${service.updatedBy}` : ''}` : ''}
                    </p>
                  </div>
                  {can.edit && (
                    <div style={{ display: 'flex', gap: '6px' }}>
                      <Button variant="default" style={{ width: 'auto', padding: '4px 10px', fontSize: '0.85rem' }} onClick={() => setForm(service)}>Edit</Button>
                      <Button variant="danger" style={{ width: 'auto', padding: '4px 10px', fontSize: '0.85rem' }} onClick={() => deleteService(service)}>Delete</Button>
                    </div>
                  )}
                </div>
              </section>
              <PeopleGrid service={service} canEdit={can.edit} me={me}
                onAddClick={() => setAdding(service._id)}
                onNotes={(notes) => run(() => serviceApi.setNotes(yatraId, service._id, notes))}
                onRemove={removePeople} />
            </>
          )}
        </>
      )}

      {form && <ServiceForm initial={form === 'new' ? null : form} onSave={saveService} onClose={() => setForm(null)} />}
      {addingTo && (
        <AddPeople service={addingTo} enrolled={data.enrolled || []} onClose={() => setAdding(null)}
          onAdd={async (people) => {
            const res = await serviceApi.addPeople(yatraId, addingTo._id, people);
            replace(res.data.service);
            setStatus(res.data.message);
            setAdding(null);
          }} />
      )}
    </div>
  );
};

export default ServiceSheets;
