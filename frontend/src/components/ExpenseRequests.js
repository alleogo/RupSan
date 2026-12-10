import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { useWhenShownAgain } from '../utils/refresh';
import { createPortal } from 'react-dom';
import Button from './Button';
import { expenseRequestApi, getMediaUrl } from '../utils/api';
import { ExpenseFormModal, EXPENSE_CATEGORIES, inr, shortDate, chipStyle } from './YatraExpenses';

// Expense requests for a yatra.
// Participants approved for the yatra ask for an expense they paid for to be recorded;
// the yatra's managers accept it or send it back with comments, then mark it settled,
// which adds it to the yatra's expenses.

const personName = (p) => (p && p.firstName ? `${p.firstName} ${p.lastName || ''}`.trim() : 'Someone');
const sentBack = (r) => r.status === 'Under review' && r.withRequester;

// What needs doing next, for the badge on the tab
export const requestsNeedingAction = (requests, manage) =>
  requests.filter(r => (manage ? r.status === 'Under review' && !r.withRequester : sentBack(r))).length;

const STATUS_FILTERS = [
  { key: 'Under review', label: 'Under review', test: r => r.status === 'Under review' },
  { key: 'Sent back', label: '↩ Sent back', test: sentBack },
  { key: 'Accepted', label: 'Accepted', test: r => r.status === 'Accepted' },
  { key: 'Settled', label: 'Settled', test: r => r.status === 'Settled' }
];

const BADGE = {
  'Under review': { color: 'var(--accent-warning)', border: 'var(--accent-warning)' },
  'Sent back': { color: 'var(--accent-danger)', border: 'var(--accent-danger)' },
  Accepted: { color: 'var(--accent-primary)', border: 'var(--accent-primary)' },
  Settled: { color: 'var(--accent-success)', border: 'var(--accent-success)' }
};

const StatusBadge = ({ request }) => {
  const label = sentBack(request) ? 'Sent back' : request.status;
  const s = BADGE[label];
  return (
    <span style={{ fontSize: '0.78rem', fontWeight: 600, padding: '3px 10px', borderRadius: '999px', border: `1px solid ${s.border}`, color: s.color, whiteSpace: 'nowrap' }}>
      {label === 'Sent back' ? 'Under review · sent back' : label}
    </span>
  );
};

const HISTORY_TEXT = {
  submitted: 'requested this',
  sentBack: 'sent it back',
  resubmitted: 'updated and resubmitted',
  accepted: 'accepted it',
  settled: 'marked it settled'
};

// Confirm a manager action, with a comment box (required to send back)
const ActionDialog = ({ action, request, onClose, onDone }) => {
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const text = {
    sendBack: { title: 'Send back for changes', button: 'Send back', label: `What should ${request.requestedBy?.firstName || 'they'} change?`, required: true },
    accept: { title: 'Accept this expense', button: 'Accept', label: 'Comment' },
    settle: { title: 'Mark as settled', button: 'Mark settled', label: 'Comment (e.g. how it was paid back)', note: 'It will be added to the yatra\'s expenses, recorded by the participant.' }
  }[action];

  const submit = async (e) => {
    e.preventDefault();
    if (text.required && !comment.trim()) { setError('Add a comment so they know what to change'); return; }
    setBusy(true);
    setError('');
    try {
      const res = await expenseRequestApi[action](request._id, comment);
      onDone(res.data.request);
    } catch (err) {
      setError(err.response?.data?.message || 'Something went wrong');
      setBusy(false);
    }
  };

  return createPortal(
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.7)', display: 'flex', justifyContent: 'center', alignItems: 'flex-start', zIndex: 1000, backdropFilter: 'blur(4px)', overflowY: 'auto', padding: '40px 20px' }}>
      <form onSubmit={submit} className="animate-fade-in" role="dialog" aria-label={text.title} style={{ width: '100%', maxWidth: '460px', background: 'var(--bg-secondary)', padding: '24px', borderRadius: 'var(--radius-lg)', border: '1px solid var(--glass-border)', margin: 'auto' }}>
        <h2 style={{ marginBottom: '6px' }}>{text.title}</h2>
        <p style={{ marginBottom: '14px' }}><strong>{request.name}</strong> · {inr(request.amount)} · {personName(request.requestedBy)}</p>
        {text.note && <p style={{ fontSize: '0.9rem', marginBottom: '14px' }}>{text.note}</p>}
        <label htmlFor="er-comment" style={{ display: 'block', marginBottom: '4px', fontSize: '0.9rem' }}>
          {text.label} {!text.required && <span style={{ color: 'var(--text-secondary)' }}>(optional)</span>}
        </label>
        <textarea id="er-comment" className="input-field" rows={3} value={comment} onChange={e => setComment(e.target.value)} maxLength={1000} autoFocus style={{ resize: 'vertical', marginBottom: '16px' }} />
        {error && <p role="alert" style={{ color: 'var(--accent-danger)', marginBottom: '12px' }}>{error}</p>}
        <div style={{ display: 'flex', gap: '12px' }}>
          <Button variant="default" onClick={onClose} disabled={busy} style={{ flex: 1, background: 'rgba(var(--tint-rgb),0.1)' }}>Cancel</Button>
          <Button type="submit" variant={action === 'sendBack' ? 'danger' : 'primary'} disabled={busy} style={{ flex: 1 }}>{busy ? 'Saving…' : text.button}</Button>
        </div>
      </form>
    </div>,
    document.body
  );
};

const RequestCard = ({ request: r, manage, mine, onAction, onResubmit, onWithdraw }) => {
  const [showHistory, setShowHistory] = useState(false);
  const lastSendBack = [...(r.history || [])].reverse().find(h => h.action === 'sentBack');
  const small = { fontSize: '0.85rem', color: 'var(--text-secondary)' };

  return (
    <div style={{ border: '1px solid var(--border-color)', borderRadius: 'var(--radius-md)', padding: '16px', background: 'rgba(var(--tint-rgb),0.02)' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', alignItems: 'flex-start', flexWrap: 'wrap' }}>
        <div style={{ minWidth: 0 }}>
          <h3 style={{ fontSize: '1.05rem', marginBottom: '6px', overflowWrap: 'anywhere' }}>{r.name}</h3>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
            <StatusBadge request={r} />
            <span style={{ fontSize: '0.78rem', padding: '3px 10px', borderRadius: '999px', border: '1px solid var(--border-color)', whiteSpace: 'nowrap' }}>{r.category}</span>
            <span style={small}>{manage && !mine ? `${personName(r.requestedBy)} · ` : ''}{shortDate(r.createdAt)}</span>
          </div>
        </div>
        <strong style={{ fontSize: '1.2rem', whiteSpace: 'nowrap' }}>{inr(r.amount)}</strong>
      </div>

      {(r.description || r.remark || r.paymentProof) && (
        <div style={{ marginTop: '10px', display: 'grid', gap: '4px', fontSize: '0.92rem' }}>
          {r.description && <p>{r.description}</p>}
          {r.remark && <p style={{ ...small, whiteSpace: 'pre-wrap' }}>Remark: {r.remark}</p>}
          {r.paymentProof && <a href={getMediaUrl(r.paymentProof)} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--accent-primary)', width: 'fit-content' }}>Payment proof 📎</a>}
        </div>
      )}

      {sentBack(r) && lastSendBack && (
        <div style={{ marginTop: '12px', padding: '10px 12px', borderLeft: '3px solid var(--accent-danger)', background: 'rgba(var(--tint-rgb),0.04)', borderRadius: '4px' }}>
          <p style={{ fontSize: '0.85rem', fontWeight: 600, marginBottom: '2px' }}>
            {mine ? `${personName(lastSendBack.by)} sent this back to you` : `Sent back by ${personName(lastSendBack.by)} — waiting for ${r.requestedBy?.firstName || 'the participant'}`}
          </p>
          <p style={{ fontSize: '0.92rem', whiteSpace: 'pre-wrap' }}>{lastSendBack.comment}</p>
        </div>
      )}

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap', marginTop: '14px' }}>
        <button type="button" onClick={() => setShowHistory(v => !v)} aria-expanded={showHistory}
          style={{ background: 'none', border: 'none', padding: 0, color: 'var(--accent-primary)', cursor: 'pointer', fontSize: '0.85rem' }}>
          {showHistory ? 'Hide history' : `History (${(r.history || []).length})`}
        </button>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          {manage && r.status === 'Under review' && !r.withRequester && (
            <>
              <Button variant="default" style={{ width: 'auto', padding: '6px 12px', fontSize: '0.85rem' }} onClick={() => onAction('sendBack', r)}>↩ Send back</Button>
              <Button style={{ width: 'auto', padding: '6px 12px', fontSize: '0.85rem' }} onClick={() => onAction('accept', r)}>✓ Accept</Button>
            </>
          )}
          {manage && r.status === 'Accepted' && (
            <Button style={{ width: 'auto', padding: '6px 12px', fontSize: '0.85rem' }} onClick={() => onAction('settle', r)}>Mark settled</Button>
          )}
          {mine && sentBack(r) && (
            <Button style={{ width: 'auto', padding: '6px 12px', fontSize: '0.85rem' }} onClick={() => onResubmit(r)}>Edit &amp; resubmit</Button>
          )}
          {mine && r.status === 'Under review' && (
            <Button variant="danger" style={{ width: 'auto', padding: '6px 12px', fontSize: '0.85rem' }} onClick={() => onWithdraw(r)}>Withdraw</Button>
          )}
          {r.status === 'Settled' && <span style={{ ...small, color: 'var(--accent-success)' }}>✓ Added to expenses</span>}
        </div>
      </div>

      {showHistory && (
        <ol style={{ listStyle: 'none', marginTop: '10px', paddingLeft: '12px', borderLeft: '2px solid var(--border-color)', display: 'grid', gap: '8px' }}>
          {(r.history || []).map((h, i) => (
            <li key={i} style={{ fontSize: '0.88rem' }}>
              <strong>{personName(h.by)}</strong> {HISTORY_TEXT[h.action] || h.action}
              <span style={small}> · {new Date(h.at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}</span>
              {h.comment && <div style={{ whiteSpace: 'pre-wrap', marginTop: '2px' }}>“{h.comment}”</div>}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
};

const ExpenseRequests = ({ yatraId, userId, onCountChange, active = true }) => {
  const [requests, setRequests] = useState([]);
  const [can, setCan] = useState({ manage: false, request: false });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [statuses, setStatuses] = useState([]);
  const [category, setCategory] = useState('');
  const [person, setPerson] = useState('');
  const [search, setSearch] = useState('');
  const [form, setForm] = useState(null); // { request } — null request = new
  const [action, setAction] = useState(null); // { kind, request }

  // quiet: refreshing what's already shown, so a failure keeps the list instead of an error
  const load = useCallback((quiet = false) => {
    let live = true;
    expenseRequestApi.list(yatraId)
      .then(res => { if (!live) return; setRequests(res.data.requests || []); setCan(res.data.can || {}); setError(''); })
      .catch(err => { if (live && !quiet) setError(err.response?.data?.message || 'Could not load expense requests'); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [yatraId]);
  useEffect(() => load(), [load]);
  useWhenShownAgain(active, () => load(true));

  useEffect(() => {
    if (!loading && onCountChange) onCountChange(requestsNeedingAction(requests, can.manage));
  }, [requests, can.manage, loading, onCountChange]);

  const isMine = useCallback((r) => String(r.requestedBy?._id || r.requestedBy) === String(userId), [userId]);
  const replace = (updated) => setRequests(list => list.map(r => (r._id === updated._id ? updated : r)));

  const categories = useMemo(() => [...new Set(requests.map(r => r.category))].sort(), [requests]);
  const people = useMemo(() => {
    const map = new Map();
    requests.forEach(r => r.requestedBy?._id && map.set(r.requestedBy._id, personName(r.requestedBy)));
    return [...map.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [requests]);
  const categoryChoices = useMemo(() => [...new Set([...EXPENSE_CATEGORIES, ...categories])], [categories]);

  const counts = useMemo(() => Object.fromEntries(STATUS_FILTERS.map(f => [f.key, requests.filter(f.test).length])), [requests]);

  const shown = requests.filter(r => {
    if (statuses.length && !STATUS_FILTERS.some(f => statuses.includes(f.key) && f.test(r))) return false;
    if (category && r.category !== category) return false;
    if (person && r.requestedBy?._id !== person) return false;
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      if (![r.name, r.description, r.remark, personName(r.requestedBy)].some(t => (t || '').toLowerCase().includes(q))) return false;
    }
    return true;
  });
  const shownTotal = shown.reduce((sum, r) => sum + (Number(r.amount) || 0), 0);
  const filtered = statuses.length || category || person || search.trim();

  const toggleStatus = (key) => setStatuses(s => (s.includes(key) ? s.filter(x => x !== key) : [...s, key]));

  const withdraw = async (r) => {
    if (!window.confirm(`Withdraw your request "${r.name}"?`)) return;
    try {
      await expenseRequestApi.withdraw(r._id);
      setRequests(list => list.filter(x => x._id !== r._id));
    } catch (err) {
      alert(err.response?.data?.message || 'Could not withdraw the request');
    }
  };

  const selectStyle = { width: 'auto', minWidth: '150px', padding: '8px 10px' };

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px', flexWrap: 'wrap', gap: '12px' }}>
        <div>
          <h2>Expense Requests</h2>
          <p style={{ fontSize: '0.9rem', marginTop: '2px' }}>
            {can.manage
              ? 'Expenses participants paid for. Accept them or send them back with a comment; once settled they move to Expenses.'
              : 'Paid for something for the yatra? Ask the managers to record it. Once settled it is added to the yatra\'s expenses.'}
          </p>
        </div>
        {can.request && <Button style={{ width: 'auto' }} onClick={() => setForm({ request: null })}>+ Request an Expense</Button>}
      </div>

      {requests.length > 0 && (
        <>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '12px' }} role="group" aria-label="Filter by status">
            <button type="button" style={chipStyle(!statuses.length)} aria-pressed={!statuses.length} onClick={() => setStatuses([])}>All · {requests.length}</button>
            {STATUS_FILTERS.map(f => (
              <button key={f.key} type="button" style={chipStyle(statuses.includes(f.key))} aria-pressed={statuses.includes(f.key)} onClick={() => toggleStatus(f.key)}>
                {f.label} <span style={{ opacity: 0.75 }}>· {counts[f.key]}</span>
              </button>
            ))}
          </div>
          <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', marginBottom: '16px', alignItems: 'center' }}>
            <input type="search" className="input-field" placeholder="Search requests" aria-label="Search requests" value={search} onChange={e => setSearch(e.target.value)} style={{ flex: '1 1 200px', width: 'auto', padding: '8px 12px' }} />
            <select className="input-field" aria-label="Category" value={category} onChange={e => setCategory(e.target.value)} style={selectStyle}>
              <option value="">All categories</option>
              {categories.map(c => <option key={c} value={c}>{c}</option>)}
            </select>
            {can.manage && people.length > 1 && (
              <select className="input-field" aria-label="Requested by" value={person} onChange={e => setPerson(e.target.value)} style={selectStyle}>
                <option value="">Everyone</option>
                {people.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
              </select>
            )}
            {filtered && (
              <button type="button" onClick={() => { setStatuses([]); setCategory(''); setPerson(''); setSearch(''); }}
                style={{ background: 'none', border: 'none', color: 'var(--accent-primary)', cursor: 'pointer', fontSize: '0.9rem' }}>Clear filters</button>
            )}
          </div>
        </>
      )}

      {loading ? (
        <p>Loading…</p>
      ) : error ? (
        <p style={{ color: 'var(--accent-danger)' }}>{error}</p>
      ) : !requests.length ? (
        <p style={{ color: 'var(--text-secondary)' }}>{can.manage ? 'No expense requests yet.' : 'You haven\'t requested any expenses yet.'}</p>
      ) : !shown.length ? (
        <p style={{ color: 'var(--text-secondary)' }}>No requests match these filters.</p>
      ) : (
        <>
          <div style={{ display: 'grid', gap: '12px' }}>
            {shown.map(r => (
              <RequestCard key={r._id} request={r} manage={can.manage} mine={isMine(r)}
                onAction={(kind, req) => setAction({ kind, request: req })}
                onResubmit={(req) => setForm({ request: req })}
                onWithdraw={withdraw} />
            ))}
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', padding: '14px 4px 0', fontSize: '1rem' }}>
            <span style={{ color: 'var(--text-secondary)' }}>{filtered ? `Total of ${shown.length} shown` : 'Total'}</span>
            <strong>{inr(shownTotal)}</strong>
          </div>
        </>
      )}

      {form && (
        <ExpenseFormModal
          title={form.request ? 'Update your request' : 'Request an Expense'}
          intro={form.request ? 'Make the changes the manager asked for, then resubmit.' : 'The yatra\'s managers will review it. You\'ll get an email when they respond.'}
          expense={form.request}
          categories={categoryChoices}
          commentLabel={form.request ? 'Reply to the manager' : undefined}
          submitLabel={form.request ? 'Resubmit' : 'Send request'}
          onClose={() => setForm(null)}
          onSubmit={async (data) => {
            if (form.request) {
              const res = await expenseRequestApi.resubmit(form.request._id, data);
              replace(res.data.request);
            } else {
              const res = await expenseRequestApi.create(yatraId, data);
              setRequests(list => [res.data.request, ...list]);
            }
            setForm(null);
          }}
        />
      )}
      {action && (
        <ActionDialog action={action.kind} request={action.request} onClose={() => setAction(null)}
          onDone={(updated) => { replace(updated); setAction(null); }} />
      )}
    </div>
  );
};

export default ExpenseRequests;
