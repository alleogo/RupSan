import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { useWhenShownAgain } from '../utils/refresh';
import { createPortal } from 'react-dom';
import Button from './Button';
import MoreMenu from './MoreMenu';
import ConfirmDelete from './ConfirmDelete';
import { expenseApi, getMediaUrl } from '../utils/api';

// A yatra's expenses: category, payment proof, remark and who recorded each one.
// Filter by one or more categories, or group the list by category with subtotals.

export const EXPENSE_CATEGORIES = ['Travel', 'Accommodation', 'Food & Prasadam', 'Local Transport', 'Tickets', 'Darshan & Seva', 'Utilities', 'Miscellaneous'];
const UNCATEGORISED = 'Uncategorised';

export const inr = (n) => `₹${(Number(n) || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const categoryOf = (exp) => (exp.category && exp.category.trim()) || UNCATEGORISED;
const personName = (p) => (p && p.firstName ? `${p.firstName} ${p.lastName || ''}`.trim() : '—');
export const shortDate = (d) => (d ? new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '');

const cell = { padding: '12px', verticalAlign: 'top' };
const head = { padding: '12px', color: 'var(--text-secondary)', whiteSpace: 'nowrap' };

export const chipStyle = (on) => ({
  padding: '6px 12px',
  borderRadius: '999px',
  border: `1px solid ${on ? 'var(--accent-primary)' : 'var(--border-color)'}`,
  background: on ? 'rgba(var(--tint-rgb),0.08)' : 'transparent',
  color: on ? 'var(--accent-primary)' : 'var(--text-secondary)',
  fontWeight: on ? 600 : 500,
  fontSize: '0.85rem',
  cursor: 'pointer',
  whiteSpace: 'nowrap'
});

// Add/edit form for an expense (also used for expense requests). `onSubmit(formData)` saves it;
// `commentLabel` adds an optional comment box sent as "comment".
export const ExpenseFormModal = ({ title, expense, categories, onClose, onSubmit, submitLabel, commentLabel, intro }) => {
  const editing = Boolean(expense);
  const [comment, setComment] = useState('');
  const [form, setForm] = useState({
    name: expense?.name || '',
    amount: expense?.amount ?? '',
    category: expense?.category || '',
    description: expense?.description || '',
    remark: expense?.remark || ''
  });
  const [file, setFile] = useState(null);
  const [removeProof, setRemoveProof] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const change = (key) => (e) => setForm(f => ({ ...f, [key]: e.target.value }));

  const pickFile = (e) => {
    const f = e.target.files[0] || null;
    setError('');
    if (f && !(f.type.startsWith('image/') || f.type === 'application/pdf')) { setError('Payment proof must be an image or a PDF'); e.target.value = ''; return; }
    if (f && f.size > 5 * 1024 * 1024) { setError('Payment proof must be smaller than 5MB'); e.target.value = ''; return; }
    setFile(f);
    if (f) setRemoveProof(false);
  };

  const submit = async (e) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      const data = new FormData();
      Object.entries(form).forEach(([k, v]) => data.append(k, v));
      if (file) data.append('paymentProof', file);
      if (editing && removeProof && !file) data.append('removeProof', 'true');
      if (commentLabel) data.append('comment', comment);
      await onSubmit(data);
    } catch (err) {
      setError(err.response?.data?.message || 'Could not save the expense');
      setSaving(false);
    }
  };

  const label = { display: 'block', marginBottom: '4px', fontSize: '0.9rem' };
  const field = { marginBottom: '12px' };

  return createPortal(
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.7)', display: 'flex', justifyContent: 'center', alignItems: 'flex-start', zIndex: 1000, backdropFilter: 'blur(4px)', overflowY: 'auto', padding: '40px 20px' }}>
      <form onSubmit={submit} className="animate-fade-in" role="dialog" aria-label={title} style={{ width: '100%', maxWidth: '520px', background: 'var(--bg-secondary)', padding: '24px', borderRadius: 'var(--radius-lg)', border: '1px solid var(--glass-border)', margin: 'auto' }}>
        <h2 style={{ marginBottom: intro ? '8px' : '16px' }}>{title}</h2>
        {intro && <p style={{ fontSize: '0.9rem', marginBottom: '16px' }}>{intro}</p>}

        <div style={field}>
          <label style={label} htmlFor="ex-name">Expense</label>
          <input id="ex-name" className="input-field" value={form.name} onChange={change('name')} placeholder="e.g. Bus hire Puri–Konark" maxLength={120} required />
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '0 12px' }}>
          <div style={field}>
            <label style={label} htmlFor="ex-amount">Amount (₹)</label>
            <input id="ex-amount" type="number" min="0" step="0.01" inputMode="decimal" className="input-field" value={form.amount} onChange={change('amount')} required />
          </div>
          <div style={field}>
            <label style={label} htmlFor="ex-cat">Category</label>
            <input id="ex-cat" className="input-field" list="ex-cat-list" value={form.category} onChange={change('category')} placeholder="Pick or type a new one" maxLength={40} required />
            <datalist id="ex-cat-list">
              {categories.map(c => <option key={c} value={c} />)}
            </datalist>
          </div>
        </div>
        <div style={field}>
          <label style={label} htmlFor="ex-desc">Description</label>
          <input id="ex-desc" className="input-field" value={form.description} onChange={change('description')} maxLength={500} required />
        </div>
        <div style={field}>
          <label style={label} htmlFor="ex-remark">Remark <span style={{ color: 'var(--text-secondary)' }}>(optional)</span></label>
          <textarea id="ex-remark" className="input-field" rows={2} value={form.remark} onChange={change('remark')} maxLength={500} style={{ resize: 'vertical' }} />
        </div>
        <div style={{ marginBottom: '20px' }}>
          <label style={label} htmlFor="ex-proof">Payment proof <span style={{ color: 'var(--text-secondary)' }}>(optional · image or PDF, up to 5MB)</span></label>
          {editing && expense.paymentProof && !file && (
            <div style={{ display: 'flex', alignItems: 'center', gap: '14px', marginBottom: '8px', flexWrap: 'wrap', fontSize: '0.9rem' }}>
              {!removeProof
                ? <a href={getMediaUrl(expense.paymentProof)} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--accent-primary)' }}>Current proof 📎</a>
                : <span style={{ color: 'var(--accent-warning)' }}>The current proof will be removed</span>}
              <label style={{ display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer' }}>
                <input type="checkbox" checked={removeProof} onChange={e => setRemoveProof(e.target.checked)} /> Remove
              </label>
            </div>
          )}
          <input id="ex-proof" type="file" accept="image/*,application/pdf" className="input-field" onChange={pickFile} />
          {editing && expense.paymentProof && <p style={{ fontSize: '0.8rem', marginTop: '4px' }}>Choosing a file replaces the current proof.</p>}
        </div>

        {commentLabel && (
          <div style={{ marginBottom: '20px' }}>
            <label style={label} htmlFor="ex-comment">{commentLabel} <span style={{ color: 'var(--text-secondary)' }}>(optional)</span></label>
            <textarea id="ex-comment" className="input-field" rows={2} value={comment} onChange={e => setComment(e.target.value)} maxLength={1000} style={{ resize: 'vertical' }} />
          </div>
        )}
        {error && <p role="alert" style={{ color: 'var(--accent-danger)', marginBottom: '12px' }}>{error}</p>}
        <div style={{ display: 'flex', gap: '12px' }}>
          <Button variant="default" onClick={onClose} disabled={saving} style={{ flex: 1, background: 'rgba(var(--tint-rgb),0.1)' }}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={saving} style={{ flex: 1 }}>{saving ? 'Saving…' : submitLabel || (editing ? 'Save Changes' : 'Save Expense')}</Button>
        </div>
      </form>
    </div>,
    document.body
  );
};

const YatraExpenses = ({ yatraId, canEdit, active = true }) => {
  const [expenses, setExpenses] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState([]); // categories to show; empty = all
  const [grouped, setGrouped] = useState(false);
  const [modal, setModal] = useState(null); // { expense } when open; expense null = new

  // quiet: refreshing what's already shown, so a failure keeps the list instead of an error
  const load = useCallback((quiet = false) => {
    let live = true;
    expenseApi.getAll(yatraId)
      .then(res => { if (live) { setExpenses(res.data.expenses || []); setError(''); } })
      .catch(err => { if (live && !quiet) setError(err.response?.data?.message || 'Could not load expenses'); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [yatraId]);
  useEffect(() => load(), [load]);
  useWhenShownAgain(active, () => load(true));

  // Categories in use, with how many expenses and how much each holds
  const summary = useMemo(() => {
    const map = new Map();
    expenses.forEach(e => {
      const c = categoryOf(e);
      const s = map.get(c) || { name: c, count: 0, total: 0 };
      s.count += 1;
      s.total += Number(e.amount) || 0;
      map.set(c, s);
    });
    return [...map.values()].sort((a, b) => (a.name === UNCATEGORISED) - (b.name === UNCATEGORISED) || b.total - a.total);
  }, [expenses]);

  // Drop filters for categories that no longer exist (e.g. after the last one was deleted)
  useEffect(() => {
    setSelected(sel => sel.filter(c => summary.some(s => s.name === c)));
  }, [summary]);

  const categoryChoices = useMemo(() => {
    const used = summary.map(s => s.name).filter(c => c !== UNCATEGORISED);
    return [...new Set([...EXPENSE_CATEGORIES, ...used])];
  }, [summary]);

  const shown = selected.length ? expenses.filter(e => selected.includes(categoryOf(e))) : expenses;
  const shownTotal = shown.reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
  const total = expenses.reduce((sum, e) => sum + (Number(e.amount) || 0), 0);

  const groups = useMemo(() => {
    if (!grouped) return [{ name: null, items: shown }];
    return summary
      .filter(s => !selected.length || selected.includes(s.name))
      .map(s => ({ name: s.name, items: shown.filter(e => categoryOf(e) === s.name), total: s.total }));
  }, [grouped, shown, summary, selected]);

  const toggle = (c) => setSelected(sel => (sel.includes(c) ? sel.filter(x => x !== c) : [...sel, c]));

  const saved = (exp) => {
    setExpenses(list => (list.some(e => e._id === exp._id) ? list.map(e => (e._id === exp._id ? exp : e)) : [...list, exp]));
    setModal(null);
  };

  const [toDelete, setToDelete] = useState(null);
  // Called from the confirmation window (which shows any error)
  const remove = async (exp) => {
    await expenseApi.delete(exp._id);
    setExpenses(list => list.filter(e => e._id !== exp._id));
    setToDelete(null);
  };

  const columns = canEdit ? 8 : 7;

  const row = (exp) => (
    <tr key={exp._id} style={{ borderBottom: '1px solid rgba(var(--tint-rgb),0.05)' }}>
      <td className="stack-title" data-label="Expense" style={{ ...cell, fontWeight: 600 }}>{exp.name}</td>
      <td data-label="Category" style={cell}>
        <span style={{ fontSize: '0.8rem', padding: '3px 10px', borderRadius: '999px', border: '1px solid var(--border-color)', whiteSpace: 'nowrap', color: exp.category ? 'var(--text-primary)' : 'var(--text-secondary)' }}>{categoryOf(exp)}</span>
      </td>
      <td data-label="Description" style={cell}>{exp.description || '—'}</td>
      <td data-label="Amount" style={{ ...cell, fontWeight: 'bold', whiteSpace: 'nowrap' }}>{inr(exp.amount)}</td>
      <td data-label="Payment proof" style={cell}>
        {exp.paymentProof
          ? <a href={getMediaUrl(exp.paymentProof)} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--accent-primary)', whiteSpace: 'nowrap' }}>View 📎</a>
          : <span style={{ color: 'var(--text-secondary)' }}>—</span>}
      </td>
      <td data-label="Remark" style={{ ...cell, maxWidth: '240px', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{exp.remark || <span style={{ color: 'var(--text-secondary)' }}>—</span>}</td>
      <td data-label="Recorded by" style={cell}>
        <div style={{ whiteSpace: 'nowrap' }}>{personName(exp.recordedBy)}</div>
        {exp.createdAt && <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>{shortDate(exp.createdAt)}</div>}
        {exp.request && (
          <div style={{ fontSize: '0.78rem', color: 'var(--text-secondary)' }}>
            via request{exp.settledBy?.firstName ? ` · settled by ${exp.settledBy.firstName}` : ''}
          </div>
        )}
      </td>
      {canEdit && (
        <td data-label="" style={{ ...cell, whiteSpace: 'nowrap' }}>
          <Button variant="default" style={{ width: 'auto', padding: '4px 8px', fontSize: '0.8rem', marginRight: '6px' }} onClick={() => setModal({ expense: exp })}>Edit</Button>
          <MoreMenu label="More expense actions" items={[{ label: 'Delete expense', danger: true, onClick: () => setToDelete(exp) }]} />
        </td>
      )}
    </tr>
  );

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px', flexWrap: 'wrap', gap: '12px' }}>
        <div>
          <h2>Expenses</h2>
          {expenses.length > 0 && <p style={{ fontSize: '0.9rem', marginTop: '2px' }}>{expenses.length} {expenses.length === 1 ? 'expense' : 'expenses'} · {inr(total)} in all</p>}
        </div>
        {canEdit && <Button style={{ width: 'auto' }} onClick={() => setModal({ expense: null })}>+ Add Expense</Button>}
      </div>

      {expenses.length > 0 && (
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', marginBottom: '16px' }} role="group" aria-label="Filter by category">
          <button type="button" style={chipStyle(!selected.length)} aria-pressed={!selected.length} onClick={() => setSelected([])}>All</button>
          {summary.map(s => (
            <button key={s.name} type="button" style={chipStyle(selected.includes(s.name))} aria-pressed={selected.includes(s.name)} onClick={() => toggle(s.name)}>
              {s.name} <span style={{ opacity: 0.75 }}>· {s.count}</span>
            </button>
          ))}
          <label style={{ display: 'flex', alignItems: 'center', gap: '6px', marginLeft: 'auto', fontSize: '0.9rem', cursor: 'pointer', whiteSpace: 'nowrap' }}>
            <input type="checkbox" checked={grouped} onChange={e => setGrouped(e.target.checked)} /> Group by category
          </label>
        </div>
      )}

      {loading ? (
        <p>Loading…</p>
      ) : error ? (
        <p style={{ color: 'var(--accent-danger)' }}>{error}</p>
      ) : !expenses.length ? (
        <p style={{ color: 'var(--text-secondary)' }}>No expenses added yet.</p>
      ) : (
        <div className="table-scroll">
          <table className="stack-table" style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
            <thead>
              <tr style={{ borderBottom: '1px solid var(--glass-border)' }}>
                <th style={head}>Expense</th>
                <th style={head}>Category</th>
                <th style={head}>Description</th>
                <th style={head}>Amount</th>
                <th style={head}>Payment proof</th>
                <th style={head}>Remark</th>
                <th style={head}>Recorded by</th>
                {canEdit && <th style={head}>Actions</th>}
              </tr>
            </thead>
            {groups.map(g => (
              <tbody key={g.name || 'all'}>
                {g.name && (
                  <tr style={{ background: 'rgba(var(--tint-rgb),0.05)', borderBottom: '1px solid var(--glass-border)' }}>
                    <td className="stack-title" data-label="" colSpan={columns} style={{ padding: '10px 12px' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' }}>
                        <strong>{g.name}</strong>
                        <span style={{ color: 'var(--text-secondary)' }}>{g.items.length} · <strong style={{ color: 'var(--text-primary)' }}>{inr(g.total)}</strong></span>
                      </div>
                    </td>
                  </tr>
                )}
                {g.items.map(row)}
              </tbody>
            ))}
          </table>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', padding: '14px 12px 0', borderTop: '1px solid var(--glass-border)', fontSize: '1rem' }}>
            <span style={{ color: 'var(--text-secondary)' }}>{selected.length ? `Total for ${selected.join(', ')}` : 'Total'}</span>
            <strong>{inr(shownTotal)}</strong>
          </div>
        </div>
      )}

      {toDelete && (
        <ConfirmDelete title="Delete this expense?" confirmLabel="Delete expense" onConfirm={() => remove(toDelete)} onClose={() => setToDelete(null)}>
          <p><strong>{toDelete.name}</strong> · {inr(toDelete.amount)} will be removed from the yatra's expenses. This can't be undone.</p>
        </ConfirmDelete>
      )}
      {modal && (
        <ExpenseFormModal
          title={modal.expense ? 'Edit Expense' : 'Add New Expense'}
          expense={modal.expense}
          categories={categoryChoices}
          onClose={() => setModal(null)}
          onSubmit={async (data) => {
            if (!modal.expense) data.append('yatraId', yatraId);
            const res = modal.expense ? await expenseApi.update(modal.expense._id, data) : await expenseApi.add(data);
            saved(res.data.expense);
          }}
        />
      )}
    </div>
  );
};

export default YatraExpenses;
