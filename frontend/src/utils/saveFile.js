// Saving files (CSV exports, the Aadhaar card) on the website and inside the RupSan Android / iOS app.
// Browsers download them; the app can't, so it saves the file and opens the phone's share sheet
// (Save to Files / Drive, WhatsApp, open in another app…).

// Inside the RupSan app (Capacitor)?
export const isNativeApp = () => Boolean(typeof window !== 'undefined' && window.Capacitor?.isNativePlatform?.());

const toBase64 = (blob) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(blob);
});

const shareFromApp = async (blob, name) => {
  const { Filesystem, Share } = window.Capacitor.Plugins;
  const path = name.replace(/[\\/:*?"<>|]+/g, '-');
  await Filesystem.writeFile({ path, data: await toBase64(blob), directory: 'CACHE' });
  const { uri } = await Filesystem.getUri({ path, directory: 'CACHE' });
  try {
    await Share.share({ title: name, files: [uri] });
  } catch (err) {
    // Closing the share sheet without choosing anything isn't an error
    if (!/cancel/i.test(String(err?.message || err))) throw err;
  }
};

// Download (browser) or share (app) a file
export const saveFile = async (blob, name) => {
  if (isNativeApp()) return shareFromApp(blob, name);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  return undefined;
};

// A CSV from rows of text, with a byte-order mark so Excel reads Hindi and ₹ correctly
export const saveCsv = (lines, name) => saveFile(new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }), name);
