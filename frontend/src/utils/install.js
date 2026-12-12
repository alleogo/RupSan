import { useEffect, useState } from 'react';

// Installing RupSan as an app (a home-screen / desktop app that opens the site full-screen).
// Chrome and Edge (Android and computers) offer the install once the page has loaded, through the
// "beforeinstallprompt" event; it can fire before React starts, so this file is imported first in index.js.
// iPhones and iPads can't be offered it: people add it from Safari's Share menu, so we show them the steps.

let offer = null;       // Chrome's saved install offer
const listeners = new Set();
const notify = () => listeners.forEach(fn => fn());

export const isInstalledApp = () => {
  try {
    // The RupSan Android / iOS app
    if (window.Capacitor?.isNativePlatform?.()) return true;
    return window.matchMedia('(display-mode: standalone)').matches ||
      window.matchMedia('(display-mode: fullscreen)').matches ||
      window.navigator.standalone === true;
  } catch { return false; }
};

const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
// iPadOS says it's a Mac; it's the one with a touch screen
export const isIOS = /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && typeof navigator !== 'undefined' && navigator.maxTouchPoints > 1);
// Chrome, Firefox and Edge on iPhone can't add to the home screen; only Safari can
export const isIOSOtherBrowser = isIOS && /CriOS|FxiOS|EdgiOS|OPiOS/.test(ua);

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();   // we show our own button instead of Chrome's mini bar
    offer = e;
    notify();
  });
  window.addEventListener('appinstalled', () => {
    offer = null;
    notify();
  });
}

// Shows Chrome's install box. Returns true if the person installed it.
export const promptInstall = async () => {
  if (!offer) return false;
  const e = offer;
  offer = null;   // each offer can be used once; Chrome sends a new one if it's dismissed
  notify();
  try {
    await e.prompt();
    const { outcome } = await e.userChoice;
    return outcome === 'accepted';
  } catch { return false; }
};

// What the install button can do here: 'prompt' (Chrome/Edge), 'ios' (show the Safari steps), or null
// (already installed, or this browser can't install apps, e.g. Firefox on a computer).
export const useInstall = () => {
  const read = () => (isInstalledApp() ? null : offer ? 'prompt' : isIOS ? 'ios' : null);
  const [mode, setMode] = useState(read);
  useEffect(() => {
    const update = () => setMode(read());
    listeners.add(update);
    update();
    let mq;
    try { mq = window.matchMedia('(display-mode: standalone)'); mq.addEventListener?.('change', update); } catch {}
    return () => { listeners.delete(update); mq?.removeEventListener?.('change', update); };
  }, []);
  return mode;
};
