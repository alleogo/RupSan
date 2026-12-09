import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { subscribe } from '../utils/processing';

// A pop-up telling the person what the app is busy with ("Uploading the ticket… 45%",
// "Reading the tickets in the PDF…"). It appears only when something takes more than a moment
// (uploads straight away), and covers the page so nothing is pressed twice meanwhile.

const SHOW_AFTER = 500;     // ms; quick saves finish before this and show nothing
const SLOW_AFTER = 8000;    // ms; then say it's still working

const ProcessingPopup = () => {
  const [tasks, setTasks] = useState([]);
  const [now, setNow] = useState(Date.now());

  useEffect(() => subscribe(setTasks), []);
  // Tick while something is running, to show it after a moment and to notice slow work
  useEffect(() => {
    if (!tasks.length) return undefined;
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, [tasks.length]);

  const task = tasks.find(t => t.upload || now - t.startedAt >= SHOW_AFTER);
  if (!task) return null;

  const uploading = task.upload && task.progress !== null && task.progress < 1;
  const label = uploading || !task.after ? task.label : task.after;
  const pct = uploading ? Math.round(task.progress * 100) : null;
  const slow = now - task.startedAt > SLOW_AFTER;
  const more = tasks.length - 1;

  return createPortal(
    <div className="processing-backdrop">
      <div className="processing-box animate-fade-in" role="status" aria-live="polite" aria-busy="true">
        <div className="processing-spinner" aria-hidden="true" />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 600 }}>{label}…{pct !== null && ` ${pct}%`}</div>
          {pct !== null && (
            <div className="processing-bar" aria-hidden="true"><div style={{ width: `${pct}%` }} /></div>
          )}
          <div style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', marginTop: '4px' }}>
            {slow ? 'Still working, this can take a little while. Please keep this page open.' : 'Please wait.'}
            {more > 0 && ` (${more} more in progress)`}
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};

export default ProcessingPopup;
