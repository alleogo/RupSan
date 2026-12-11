import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import Button from './Button';

// One journey's seat allotment, laid out like a spreadsheet.
// "Allotted to" can be edited the way a spreadsheet column is:
//   click a cell, Shift-click or drag for a range, Ctrl/⌘-click (or the tick boxes) to pick several;
//   type or press Enter to edit — the value goes into every selected cell;
//   Delete clears them; paste a list (one name per line) to fill down; Ctrl/⌘+Z undoes.
// Selected seats can also be marked cancelled (and back): they stay on the sheet, struck through.
// The other columns come from the ticket PDFs and can't be changed here.

const COLUMNS = ['Name on ticket', 'Coach / Seat / Berth', 'Train No.', 'PNR'];
const norm = (s) => String(s || '').trim().toLowerCase();

const positionTone = (p) => {
  if (/^cancel/i.test(p)) return 'var(--text-secondary)';
  if (/^(RAC|WL|GNWL|RLWL|PQWL|RSWL|TQWL|CKWL)\b/i.test(p)) return 'var(--accent-warning)';
  return 'inherit';
};

const AllotmentGrid = ({ rows, canEdit, suggestions = [], onCommit, onCancel, showJourney = false, listId = 'allot-suggestions' }) => {
  const [query, setQuery] = useState('');
  const [onlyEmpty, setOnlyEmpty] = useState(false);
  const [selected, setSelected] = useState(() => new Set());   // row keys
  const [active, setActive] = useState(null);                   // row key
  const [anchor, setAnchor] = useState(null);                   // row key a Shift-range starts from
  const [editing, setEditingState] = useState(null);            // text being typed, or null
  const editRef = useRef(null);                                  // same, readable straight away (Enter then blur)
  const setEditing = (v) => { editRef.current = v; setEditingState(v); };
  const [bulkValue, setBulkValue] = useState('');
  const [undoStack, setUndoStack] = useState([]);
  const gridRef = useRef(null);
  const inputRef = useRef(null);
  const dragging = useRef(false);

  const visible = useMemo(() => {
    const q = norm(query);
    return rows.filter(r => (!onlyEmpty || (!r.allottedTo && !r.cancelled)) &&
      (!q || [r.allottedTo, r.name, r.position, r.pnr, r.trainNumber, r.journeyLabel, r.cancelled ? 'cancelled' : ''].some(v => norm(v).includes(q))));
  }, [rows, query, onlyEmpty]);
  const indexOf = useCallback((key) => visible.findIndex(r => r.key === key), [visible]);

  // Names given to more than one seat
  const repeated = useMemo(() => {
    const counts = new Map();
    rows.forEach(r => { const n = norm(r.allottedTo); if (n) counts.set(n, (counts.get(n) || 0) + 1); });
    return counts;
  }, [rows]);

  // Selection only covers rows still on screen
  const selectedRows = visible.filter(r => selected.has(r.key));
  const targets = selectedRows.length ? selectedRows : visible.filter(r => r.key === active);

  useEffect(() => {
    const up = () => { dragging.current = false; };
    window.addEventListener('mouseup', up);
    return () => window.removeEventListener('mouseup', up);
  }, []);
  const isEditing = editing !== null;
  useEffect(() => { if (isEditing) inputRef.current?.focus(); }, [isEditing]);

  const focusGrid = () => gridRef.current?.focus({ preventScroll: true });
  const range = (fromKey, toKey) => {
    const a = indexOf(fromKey), b = indexOf(toKey);
    if (a < 0 || b < 0) return new Set([toKey]);
    const [lo, hi] = a < b ? [a, b] : [b, a];
    return new Set(visible.slice(lo, hi + 1).map(r => r.key));
  };
  const selectOne = (key) => { setSelected(new Set([key])); setActive(key); setAnchor(key); };

  // Save new values: [{ row, value }]. Keeps an undo step.
  const commit = async (pairs, { undoable = true } = {}) => {
    const changes = pairs
      .map(({ row, value }) => ({ row, before: row.allottedTo || '', after: String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, 120) }))
      .filter(c => c.before !== c.after);
    if (!changes.length) return;
    if (undoable) setUndoStack(s => [...s.slice(-29), changes]);
    try {
      await onCommit(changes.map(c => ({ row: c.row, value: c.after })));
    } catch {
      if (undoable) setUndoStack(s => s.slice(0, -1));
    }
  };
  // Mark seats cancelled (true) or not (false): [{ row, value }]. Keeps an undo step.
  const commitCancel = async (pairs, { undoable = true } = {}) => {
    const changes = pairs.map(({ row, value }) => ({ row, before: Boolean(row.cancelled), after: Boolean(value) })).filter(c => c.before !== c.after);
    if (!changes.length || !onCancel) return;
    if (undoable) setUndoStack(s => [...s.slice(-29), { cancel: changes }]);
    try {
      await onCancel(changes.map(c => ({ row: c.row, value: c.after })));
    } catch {
      if (undoable) setUndoStack(s => s.slice(0, -1));
    }
  };
  const undo = () => {
    const last = undoStack[undoStack.length - 1];
    if (!last) return;
    setUndoStack(s => s.slice(0, -1));
    const byKey = new Map(rows.map(r => [r.key, r]));
    if (last.cancel) {
      commitCancel(last.cancel.filter(c => byKey.has(c.row.key)).map(c => ({ row: byKey.get(c.row.key), value: c.before })), { undoable: false });
      return;
    }
    commit(last.filter(c => byKey.has(c.row.key)).map(c => ({ row: byKey.get(c.row.key), value: c.before })), { undoable: false });
  };

  const startEditing = (initial) => {
    if (!canEdit || !targets.length) return;
    if (!active || !targets.some(r => r.key === active)) setActive(targets[0].key);
    const values = new Set(targets.map(r => r.allottedTo || ''));
    setEditing(initial !== undefined ? initial : values.size === 1 ? [...values][0] : '');
  };
  const finishEditing = async (move) => {
    if (editRef.current === null) return;
    const value = editRef.current;
    setEditing(null);
    await commit(targets.map(row => ({ row, value })));
    if (move && targets.length === 1) {
      const next = visible[indexOf(active) + 1];
      if (next) selectOne(next.key);
    }
    focusGrid();
  };

  const onCellMouseDown = (e, key) => {
    if (editing !== null && key === active) return;
    if (editing !== null) finishEditing(false);
    if (e.button !== 0) return;
    e.preventDefault();
    focusGrid();
    if (e.shiftKey && anchor) { setSelected(range(anchor, key)); setActive(key); return; }
    if (e.metaKey || e.ctrlKey) {
      setSelected(s => { const n = new Set(s); if (n.has(key)) n.delete(key); else n.add(key); return n; });
      setActive(key); setAnchor(key);
      return;
    }
    selectOne(key);
    dragging.current = true;
  };
  const onCellMouseEnter = (key) => {
    if (dragging.current && anchor) { setSelected(range(anchor, key)); setActive(key); }
  };
  const toggle = (key) => {
    setSelected(s => { const n = new Set(s); if (n.has(key)) n.delete(key); else n.add(key); return n; });
    setActive(key); setAnchor(key);
  };
  const allTicked = visible.length > 0 && visible.every(r => selected.has(r.key));
  const toggleAll = () => {
    if (allTicked) setSelected(new Set());
    else { setSelected(new Set(visible.map(r => r.key))); if (visible[0]) { setActive(visible[0].key); setAnchor(visible[0].key); } }
  };

  const onKeyDown = (e) => {
    if (editing !== null) return;
    const mod = e.metaKey || e.ctrlKey;
    const i = indexOf(active);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const next = visible[Math.max(0, Math.min(visible.length - 1, (i < 0 ? -1 : i) + (e.key === 'ArrowDown' ? 1 : -1)))];
      if (!next) return;
      if (e.shiftKey && anchor) { setSelected(range(anchor, next.key)); setActive(next.key); } else selectOne(next.key);
      return;
    }
    if (mod && e.key.toLowerCase() === 'a') { e.preventDefault(); setSelected(new Set(visible.map(r => r.key))); return; }
    if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); if (canEdit) undo(); return; }
    if (e.key === 'Escape') { setSelected(active ? new Set([active]) : new Set()); return; }
    if (!canEdit || !targets.length) return;
    if (e.key === 'Enter' || e.key === 'F2') { e.preventDefault(); startEditing(); return; }
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); commit(targets.map(row => ({ row, value: '' }))); return; }
    if (e.key.length === 1 && !mod && !e.altKey) { e.preventDefault(); startEditing(e.key); }
  };

  const onCopy = (e) => {
    if (editing !== null || !targets.length) return;
    e.preventDefault();
    e.clipboardData.setData('text/plain', targets.map(r => r.allottedTo || '').join('\n'));
  };
  const onPaste = (e) => {
    if (editing !== null || !canEdit || !targets.length) return;
    e.preventDefault();
    const lines = e.clipboardData.getData('text/plain').replace(/\r/g, '').split('\n').map(l => l.split('\t')[0]);
    while (lines.length > 1 && !lines[lines.length - 1].trim()) lines.pop();
    if (lines.length <= 1) { commit(targets.map(row => ({ row, value: lines[0] || '' }))); return; }
    // A list fills down from the first selected row
    const start = Math.min(...targets.map(r => indexOf(r.key)));
    const filled = visible.slice(start, start + lines.length);
    commit(filled.map((row, k) => ({ row, value: lines[k] })));
    setSelected(new Set(filled.map(r => r.key)));
    setAnchor(filled[0].key); setActive(filled[filled.length - 1].key);
  };

  const applyBulk = async (e) => {
    e.preventDefault();
    if (!targets.length) return;
    await commit(targets.map(row => ({ row, value: bulkValue })));
    setBulkValue('');
  };

  const cancelledCount = rows.filter(r => r.cancelled).length;
  const live = rows.length - cancelledCount;
  const allotted = rows.filter(r => r.allottedTo && !r.cancelled).length;
  // The button marks the selection cancelled, or un-marks it when every selected seat is already cancelled
  const allCancelled = targets.length > 0 && targets.every(r => r.cancelled);

  return (
    <div>
      <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center', marginBottom: '10px' }}>
        <input type="search" className="input-field" value={query} onChange={e => setQuery(e.target.value)} placeholder="Find a name, seat or PNR…" aria-label="Search this sheet" style={{ maxWidth: '300px', flex: '1 1 200px' }} />
        <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.9rem', cursor: 'pointer', color: 'var(--text-primary)' }}>
          <input type="checkbox" checked={onlyEmpty} onChange={e => setOnlyEmpty(e.target.checked)} style={{ accentColor: 'var(--accent-primary)' }} />
          Not allotted only
        </label>
        <span style={{ fontSize: '0.85rem', color: 'var(--text-secondary)' }}>{allotted} of {live} allotted{cancelledCount ? ` · ${cancelledCount} cancelled` : ''}</span>
      </div>

      {canEdit && (
        <form className="seat-toolbar" onSubmit={applyBulk} aria-label="Change the selected cells">
          <strong style={{ fontSize: '0.9rem' }}>{targets.length ? `${targets.length} selected` : 'Select cells in “Allotted to”'}</strong>
          <input className="input-field" list={listId} value={bulkValue} onChange={e => setBulkValue(e.target.value)} placeholder="Allot selected to…" aria-label="Allot the selected seats to" maxLength={120} disabled={!targets.length} style={{ flex: '1 1 180px', maxWidth: '280px', padding: '6px 10px' }} />
          <Button type="submit" variant="primary" style={{ width: 'auto', padding: '6px 12px' }} disabled={!targets.length}>Fill</Button>
          <Button variant="default" style={{ width: 'auto', padding: '6px 12px' }} disabled={!targets.length || !targets.some(r => r.allottedTo)} onClick={() => commit(targets.map(row => ({ row, value: '' })))}>Clear</Button>
          {onCancel && (
            <Button variant="default" style={{ width: 'auto', padding: '6px 12px' }} disabled={!targets.length}
              onClick={() => commitCancel(targets.map(row => ({ row, value: !allCancelled })))}>
              {allCancelled ? 'Not cancelled' : 'Mark cancelled'}
            </Button>
          )}
          <Button variant="default" style={{ width: 'auto', padding: '6px 12px' }} disabled={!undoStack.length} onClick={undo}>Undo</Button>
          {selectedRows.length > 0 && <Button variant="default" style={{ width: 'auto', padding: '6px 12px' }} onClick={() => setSelected(new Set())}>Select none</Button>}
        </form>
      )}
      {canEdit && suggestions.length > 0 && (
        <datalist id={listId}>{suggestions.map(n => <option key={n} value={n} />)}</datalist>
      )}

      <div
        ref={gridRef}
        className="seat-grid table-scroll"
        tabIndex={canEdit ? 0 : -1}
        onKeyDown={onKeyDown}
        onCopy={onCopy}
        onPaste={onPaste}
        role="grid"
        aria-label="Seat allotment"
        aria-multiselectable={canEdit || undefined}
      >
        <table>
          <thead>
            <tr>
              <th className="sticky-col" scope="col">
                {canEdit ? (
                  <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer' }}>
                    <input type="checkbox" checked={allTicked} onChange={toggleAll} aria-label="Select all rows" style={{ accentColor: 'var(--accent-primary)' }} />
                    Allotted to
                  </label>
                ) : 'Allotted to'}
              </th>
              {COLUMNS.map(c => <th key={c} scope="col">{c}</th>)}
              {showJourney && <th scope="col">Journey</th>}
            </tr>
          </thead>
          <tbody>
            {visible.map(r => {
              const isSel = selected.has(r.key);
              const isActive = active === r.key && canEdit;
              const many = r.allottedTo && repeated.get(norm(r.allottedTo)) > 1;
              return (
                <tr key={r.key} className={`${isSel ? 'selected' : ''}${r.cancelled ? ' seat-cancelled' : ''}`} aria-selected={canEdit ? isSel : undefined}>
                  <td
                    className={`sticky-col allot${canEdit ? ' editable' : ''}${isActive ? ' active' : ''}`}
                    onMouseDown={canEdit ? (e) => onCellMouseDown(e, r.key) : undefined}
                    onMouseEnter={canEdit ? () => onCellMouseEnter(r.key) : undefined}
                    onDoubleClick={canEdit ? () => startEditing() : undefined}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      {canEdit && (
                        <input type="checkbox" checked={isSel} onChange={() => toggle(r.key)} onMouseDown={e => e.stopPropagation()} aria-label={`Select ${r.name}`} style={{ accentColor: 'var(--accent-primary)', flexShrink: 0 }} />
                      )}
                      {isActive && editing !== null ? (
                        <input
                          ref={inputRef}
                          className="allot-input"
                          list={listId}
                          value={editing}
                          maxLength={120}
                          aria-label={targets.length > 1 ? `Allot ${targets.length} selected seats to` : `Allot ${r.name}'s seat to`}
                          onChange={e => setEditing(e.target.value)}
                          onKeyDown={e => {
                            if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); finishEditing(true); }
                            else if (e.key === 'Escape') { e.preventDefault(); setEditing(null); focusGrid(); }
                          }}
                          onBlur={() => finishEditing(false)}
                          onMouseDown={e => e.stopPropagation()}
                        />
                      ) : (
                        <span className="seat-struck" style={{ minHeight: '1.3em', flex: 1, color: r.allottedTo ? (many ? 'var(--accent-warning)' : 'var(--text-primary)') : 'var(--text-secondary)' }} title={many ? `${r.allottedTo} has more than one seat` : undefined}>
                          {r.allottedTo || (canEdit ? '' : '—')}
                          {many && <span aria-hidden="true"> ⚑</span>}
                        </span>
                      )}
                      {isActive && editing !== null && targets.length > 1 && (
                        <span style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}>→ {targets.length} cells</span>
                      )}
                    </div>
                  </td>
                  <td><span className="seat-struck">{r.name}</span></td>
                  <td style={{ color: r.cancelled ? 'var(--text-secondary)' : positionTone(r.position) }}>
                    <span className="seat-struck">{r.position || '—'}</span>
                    {r.cancelled && <span className="seat-cancelled-tag">Cancelled</span>}
                  </td>
                  <td>{r.trainNumber}</td>
                  <td style={{ fontVariantNumeric: 'tabular-nums' }}>{r.pnr || '—'}</td>
                  {showJourney && <td style={{ whiteSpace: 'nowrap', color: 'var(--text-secondary)' }}>{r.journeyLabel}</td>}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {!visible.length && <p style={{ marginTop: '12px' }}>{rows.length ? 'No rows match.' : 'No passengers on this journey.'}</p>}
      {canEdit && visible.length > 0 && (
        <p style={{ fontSize: '0.8rem', marginTop: '10px' }}>
          Tip: tick rows, or Shift-click / drag to pick a range and Ctrl/⌘-click to pick more. Type (or use Fill) to fill every selected cell, Delete to clear, paste a list to fill down, Ctrl/⌘+Z to undo. Mark cancelled strikes the selected seats through (press it again to undo). Changes save straight away.
        </p>
      )}
    </div>
  );
};

export default AllotmentGrid;
