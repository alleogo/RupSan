import { useEffect, useRef } from 'react';

// Helpers for keeping what's on screen up to date without reloading the page.

// Run `fn` every `ms` while the page is on screen, and straight away when the person comes back to the
// browser tab or window (at most once every few seconds). Nothing runs while the tab is hidden.
export const usePolling = (fn, ms, enabled = true) => {
  const fnRef = useRef(fn);
  fnRef.current = fn;
  useEffect(() => {
    if (!enabled) return undefined;
    let last = Date.now();
    const run = () => {
      if (document.visibilityState !== 'visible') return;
      if (Date.now() - last < 4000) return;
      last = Date.now();
      fnRef.current();
    };
    const timer = setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      last = Date.now();
      fnRef.current();
    }, ms);
    document.addEventListener('visibilitychange', run);
    window.addEventListener('focus', run);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', run);
      window.removeEventListener('focus', run);
    };
  }, [ms, enabled]);
};

// Run `fn` each time `active` turns true again (not when first shown), and when the person comes back to
// the browser tab or app while it's showing: sections that stay loaded in the background use this to
// refresh quietly, so they show what others changed in the meantime.
export const useWhenShownAgain = (active, fn) => {
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const was = useRef(active);
  useEffect(() => {
    if (active && !was.current) fnRef.current();
    was.current = active;
  }, [active]);
  useOnReturn(fn, active);
};

// Run `fn` when the person comes back to the browser tab or app (not more than once every 10 seconds),
// and every 5 minutes while it stays on screen.
export const useOnReturn = (fn, enabled = true) => {
  const fnRef = useRef(fn);
  fnRef.current = fn;
  useEffect(() => {
    if (!enabled) return undefined;
    let hiddenAt = 0, last = Date.now();
    const run = () => { last = Date.now(); fnRef.current(); };
    const onVisible = () => {
      if (document.visibilityState === 'hidden') { hiddenAt = Date.now(); return; }
      if (Date.now() - last >= 10000 || (hiddenAt && Date.now() - hiddenAt >= 10000)) run();
    };
    const onFocus = () => { if (document.visibilityState === 'visible' && Date.now() - last >= 10000) run(); };
    const timer = setInterval(() => { if (document.visibilityState === 'visible') run(); }, 5 * 60 * 1000);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onFocus);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onFocus);
    };
  }, [enabled]);
};

// Run `fn` when `value` changes (e.g. a pending-requests stamp). null means "not known yet": the first
// known value is only remembered, so nothing is fetched twice when the page has just loaded.
export const useOnChange = (value, fn) => {
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const prev = useRef(value);
  useEffect(() => {
    if (value === null || value === undefined) return;
    const before = prev.current;
    prev.current = value;
    if (before !== null && before !== undefined && before !== value) fnRef.current();
  }, [value]);
};
