// Push notifications in the RupSan Android / iOS app (nothing happens in a browser).
// After signing in, the app asks once to allow notifications, then tells the server this phone's
// address so it can send notifications to it. Tapping one opens the page it's about.
import api from './api';
import { isNativeApp } from './saveFile';

const KEY = 'pushToken';
const plugin = () => (isNativeApp() ? window.Capacitor?.Plugins?.PushNotifications : null);
const platform = () => window.Capacitor?.getPlatform?.();
const read = () => { try { return localStorage.getItem(KEY); } catch { return null; } };
const write = (v) => { try { if (v) localStorage.setItem(KEY, v); else localStorage.removeItem(KEY); } catch { /* private mode */ } };

let started = false;

// 'granted', 'denied', 'prompt' or null (not in the app)
export const pushPermission = async () => {
  const p = plugin();
  if (!p) return null;
  try { return (await p.checkPermissions()).receive; } catch { return null; }
};

// Ask (once) and sign this phone up. onOpen(url) runs when a notification is tapped; onArrive(note) when
// one arrives while the app is open.
export const startPush = async ({ onOpen, onArrive } = {}) => {
  const p = plugin();
  if (!p) return 'unsupported';
  if (!started) {
    started = true;
    await p.addListener('registration', ({ value }) => {
      if (!value) return;
      write(value);
      api.post('/devices', { token: value, platform: platform() }, { processing: false }).catch(() => {});
    });
    await p.addListener('registrationError', (err) => console.warn('[push] registration failed', err));
    await p.addListener('pushNotificationActionPerformed', (action) => {
      const url = action?.notification?.data?.url;
      if (url && onOpen) onOpen(url);
    });
    await p.addListener('pushNotificationReceived', (note) => { if (onArrive) onArrive(note); });
    // Android 8+: the "Updates" channel people can turn on or off in the phone's settings
    if (platform() === 'android') {
      await p.createChannel({ id: 'updates', name: 'Updates', description: 'Enrolments, payments and requests', importance: 4, visibility: 1 }).catch(() => {});
    }
  }
  let status = await pushPermission();
  if (status === 'prompt' || status === 'prompt-with-rationale') {
    try { status = (await p.requestPermissions()).receive; } catch { status = 'denied'; }
  }
  if (status !== 'granted') return status || 'denied';
  await p.register();
  return 'granted';
};

// Signing out: this phone stops getting the person's notifications. `authToken` is the token still valid
// at that moment (the request is sent after it's been cleared from storage).
export const forgetDevice = (authToken) => {
  const token = read();
  if (!token || !plugin()) return;
  write(null);
  api.delete('/devices', { data: { token }, headers: { Authorization: `Bearer ${authToken}` }, processing: false }).catch(() => {});
  plugin().unregister?.().catch?.(() => {});
};

export const sendTestPush = () => api.post('/devices/test');
