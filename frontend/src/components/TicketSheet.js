import React, { useState, useEffect, useCallback, useMemo } from 'react';
import Button from './Button';
import { ticketSheetApi } from '../utils/api';

// A yatra's seat allotment sheet: managers (and editors they choose) edit column names and cells;
// approved participants view it; managers can share a view-only link and choose editors.

const newKey = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
const fullName = (u) => `${u.firstName} ${u.lastName || ''}`.trim();
const MAX_COLUMNS = 30;
const MAX_ROWS = 500;

const csvCell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
export const downloadSheetCsv = (sheet, title) => {
  const lines = [sheet.columns.map(c => csvCell(c.name)).join(',')]
    .concat(sheet.rows.map(r => sheet.columns.map(c => csvCell(r.cells[c.key])).join(',')));
  const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${(title || 'seat-allotment').replace(/[^\w\- ]+/g, '').trim() || 'seat-allotment'} - seat allotment.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};

// Read-only table with a name search, shared with the public link page
export const SheetTable = ({ sheet }) => {
  const [query, setQuery] = useState('');
  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return sheet.rows;
    return sheet.rows.filter(r => Object.values(r.cells).some(v => String(v).toLowerCase().includes(q)));
  }, [sheet.rows, query]);

  if (!sheet.rows.length) return <p>Nothing has been allotted yet.</p>;
  return (
    <>
      {sheet.rows.length > 8 && (
        <input type="search" className="input-field" value={query} onChange={e => setQuery(e.target.value)} placeholder="Find a name, seat or PNR…" aria-label="Search the sheet" style={{ marginBottom: '12px', maxWidth: '360px' }} />
      )}
      <div className="table-scroll" style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
          <thead>
            <tr style={{ borderBottom: '1px solid var(--glass-border)' }}>
              <th style={{ padding: '10px 12px', color: 'var(--text-secondary)', width: '1%' }}>#</th>
              {sheet.columns.map(c => <th key={c.key} style={{ padding: '10px 12px', color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}>{c.name}</th>)}
            </tr>
          </thead>
          <tbody>
            {rows.map(r => (
              <tr key={r.key} style={{ borderBottom: '1px solid var(--border-color)' }}>
                <td style={{ padding: '10px 12px', color: 'var(--text-secondary)' }}>{sheet.rows.indexOf(r) + 1}</td>
                {sheet.columns.map(c => <td key={c.key} style={{ padding: '10px 12px', whiteSpace: 'pre-wrap' }}>{r.cells[c.key] || ''}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {query && !rows.length && <p style={{ marginTop: '12px' }}>No rows match “{query}”.</p>}
    </>
  );
};

const TicketSheet = ({ yatraId, yatraTitle }) => {
  const [sheet, setSheet] = useState(null);   // saved copy from the server
  const [draft, setDraft] = useState(null);   // what the editor is changing
  const [can, setCan] = useState({});
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [conflict, setConflict] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState(false);
  const [showSharing, setShowSharing] = useState(false);
  const [candidates, setCandidates] = useState(null);
  const [chosenEditors, setChosenEditors] = useState([]);

  const load = useCallback(() => {
    return ticketSheetApi.get(yatraId)
      .then(res => {
        setSheet(res.data.sheet);
        setDraft(res.data.sheet);
        setCan(res.data.can || {});
        setChosenEditors((res.data.sheet.editors || []).map(e => e._id));
        setError(''); setConflict(false);
      })
      .catch(err => setError(err.response?.data?.message || 'Could not load the seat allotment sheet.'));
  }, [yatraId]);
  useEffect(() => { load(); }, [load]);

  const dirty = editing && draft && sheet && JSON.stringify({ c: draft.columns, r: draft.rows }) !== JSON.stringify({ c: sheet.columns, r: sheet.rows });

  // Warn before leaving the page with unsaved changes
  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  if (error) return <p style={{ color: 'var(--text-secondary)' }}>{error}</p>;
  if (!sheet) return <p>Loading…</p>;

  // --- editing helpers ---
  const setColumns = (columns) => setDraft({ ...draft, columns });
  const setRows = (rows) => setDraft({ ...draft, rows });
  const renameColumn = (i, name) => setColumns(draft.columns.map((c, k) => (k === i ? { ...c, name } : c)));
  const moveColumn = (i, by) => {
    const cols = [...draft.columns]; const j = i + by;
    if (j < 0 || j >= cols.length) return;
    [cols[i], cols[j]] = [cols[j], cols[i]];
    setColumns(cols);
  };
  const removeColumn = (i) => {
    const col = draft.columns[i];
    const used = draft.rows.some(r => (r.cells[col.key] || '').trim());
    if (used && !window.confirm(`Remove the column “${col.name || 'untitled'}” and everything in it?`)) return;
    setColumns(draft.columns.filter((_, k) => k !== i));
  };
  const addColumn = () => setColumns([...draft.columns, { key: newKey(), name: `Column ${draft.columns.length + 1}` }]);
  const addRow = () => setRows([...draft.rows, { key: newKey(), cells: {} }]);
  const setCell = (ri, key, value) => setRows(draft.rows.map((r, k) => (k === ri ? { ...r, cells: { ...r.cells, [key]: value } } : r)));
  const removeRow = (ri) => {
    const filled = Object.values(draft.rows[ri].cells).some(v => String(v).trim());
    if (filled && !window.confirm(`Remove row ${ri + 1}?`)) return;
    setRows(draft.rows.filter((_, k) => k !== ri));
  };

  const save = async () => {
    if (draft.columns.some(c => !c.name.trim())) { alert('Every column needs a name.'); return; }
    setSaving(true); setNotice('');
    try {
      const res = await ticketSheetApi.save(yatraId, { columns: draft.columns, rows: draft.rows, version: sheet.version });
      setSheet(res.data.sheet); setDraft(res.data.sheet);
      setNotice('Saved.'); setEditing(false);
    } catch (err) {
      if (err.response?.status === 409) setConflict(true);
      else alert(err.response?.data?.message || 'Could not save the sheet.');
    } finally {
      setSaving(false);
    }
  };
  const discard = () => {
    if (dirty && !window.confirm('Discard your changes?')) return;
    setDraft(sheet); setEditing(false);
  };

  // --- sharing ---
  const shareUrl = sheet.shareToken ? `${window.location.origin}/sheet/${sheet.shareToken}` : '';
  const linkAction = async (action) => {
    if (action === 'replace' && !window.confirm('Make a new link? The current link will stop working.')) return;
    if (action === 'off' && !window.confirm('Turn the link off? It will stop working for everyone who has it.')) return;
    try {
      const res = await ticketSheetApi.shareLink(yatraId, action);
      setSheet({ ...sheet, shareToken: res.data.shareToken }); setNotice(res.data.message);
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
      setSheet({ ...sheet, editors: res.data.editors }); setNotice(res.data.message);
    } catch (err) { alert(err.response?.data?.message || 'Could not save editors.'); }
  };

  const cellInput = { width: '100%', minWidth: '120px', padding: '6px 8px', fontSize: '0.9rem' };
  const iconBtn = { background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-secondary)', padding: '2px 4px', fontSize: '0.85rem' };

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px', flexWrap: 'wrap', gap: '10px' }}>
        <h2>Seat Allotment</h2>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          {!editing && sheet.rows.length > 0 && <Button variant="default" style={{ width: 'auto' }} onClick={() => downloadSheetCsv(sheet, yatraTitle)}>⬇ CSV</Button>}
          {can.manage && !editing && <Button variant="default" style={{ width: 'auto' }} onClick={openSharing}>🔗 Share</Button>}
          {can.edit && !editing && <Button variant="primary" style={{ width: 'auto' }} onClick={() => { setDraft(sheet); setEditing(true); setNotice(''); }}>✏️ Edit sheet</Button>}
        </div>
      </div>
      {sheet.updatedAt && (
        <p style={{ fontSize: '0.8rem', marginBottom: '14px' }}>
          Last updated {new Date(sheet.updatedAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}{sheet.updatedBy ? ` by ${sheet.updatedBy}` : ''}
        </p>
      )}
      {notice && <p role="status" style={{ color: 'var(--accent-success)', fontSize: '0.9rem', marginBottom: '12px' }}>✓ {notice}</p>}

      {showSharing && can.manage && !editing && (
        <div style={{ background: 'var(--inset-bg)', borderRadius: '10px', padding: '16px', marginBottom: '18px' }}>
          <h3 style={{ fontSize: '1rem', marginBottom: '6px' }}>View-only link</h3>
          <p style={{ fontSize: '0.85rem', marginBottom: '10px' }}>Anyone with the link can view the sheet without signing in.</p>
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

          <h3 style={{ fontSize: '1rem', margin: '20px 0 6px' }}>Who else can edit</h3>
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

      {conflict && (
        <div role="alert" style={{ background: 'rgba(245,158,11,0.12)', borderRadius: '8px', padding: '12px', marginBottom: '14px', fontSize: '0.9rem' }}>
          Someone else saved the sheet while you were editing, so your changes weren't saved. Copy anything you need, then{' '}
          <button type="button" onClick={() => { setEditing(false); load(); }} style={{ ...iconBtn, color: 'var(--accent-primary)', textDecoration: 'underline' }}>load the latest version</button>.
        </div>
      )}

      {!editing ? (
        <SheetTable sheet={sheet} />
      ) : (
        <>
          <div className="table-scroll" style={{ overflowX: 'auto' }}>
            <table style={{ borderCollapse: 'collapse', textAlign: 'left', minWidth: '100%' }}>
              <thead>
                <tr>
                  <th style={{ padding: '6px', width: '1%' }}></th>
                  {draft.columns.map((c, i) => (
                    <th key={c.key} style={{ padding: '6px', verticalAlign: 'bottom' }}>
                      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '2px' }}>
                        <button type="button" style={iconBtn} onClick={() => moveColumn(i, -1)} disabled={i === 0} aria-label={`Move ${c.name} left`}>◀</button>
                        <button type="button" style={iconBtn} onClick={() => moveColumn(i, 1)} disabled={i === draft.columns.length - 1} aria-label={`Move ${c.name} right`}>▶</button>
                        <button type="button" style={{ ...iconBtn, color: 'var(--accent-danger)' }} onClick={() => removeColumn(i)} disabled={draft.columns.length === 1} aria-label={`Remove column ${c.name}`}>✕</button>
                      </div>
                      <input className="input-field" value={c.name} onChange={e => renameColumn(i, e.target.value)} maxLength={60} aria-label={`Column ${i + 1} name`} style={{ ...cellInput, fontWeight: 600 }} />
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {draft.rows.map((r, ri) => (
                  <tr key={r.key}>
                    <td style={{ padding: '4px 6px', whiteSpace: 'nowrap', color: 'var(--text-secondary)', fontSize: '0.85rem' }}>
                      {ri + 1}
                      <button type="button" style={{ ...iconBtn, color: 'var(--accent-danger)' }} onClick={() => removeRow(ri)} aria-label={`Remove row ${ri + 1}`}>✕</button>
                    </td>
                    {draft.columns.map(c => (
                      <td key={c.key} style={{ padding: '4px 6px' }}>
                        <input className="input-field" value={r.cells[c.key] || ''} onChange={e => setCell(ri, c.key, e.target.value)} maxLength={300} aria-label={`${c.name}, row ${ri + 1}`} style={cellInput} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!draft.rows.length && <p style={{ margin: '10px 0' }}>No rows yet. Add one to start allotting.</p>}
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '14px', alignItems: 'center' }}>
            <Button variant="default" style={{ width: 'auto' }} onClick={addRow} disabled={draft.rows.length >= MAX_ROWS}>+ Add row</Button>
            <Button variant="default" style={{ width: 'auto' }} onClick={addColumn} disabled={draft.columns.length >= MAX_COLUMNS}>+ Add column</Button>
            <span style={{ flex: 1 }} />
            {dirty && <span style={{ fontSize: '0.85rem', color: 'var(--accent-warning)' }}>Unsaved changes</span>}
            <Button variant="default" style={{ width: 'auto' }} onClick={discard} disabled={saving}>Cancel</Button>
            <Button variant="primary" style={{ width: 'auto' }} onClick={save} disabled={saving || !dirty}>{saving ? 'Saving…' : 'Save'}</Button>
          </div>
        </>
      )}
    </div>
  );
};

export default TicketSheet;
