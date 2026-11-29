import { useState, useEffect } from 'react';
import { settingsApi } from './api';

// Site branding (logo and title) shared by the sidebar and the top bar.
// Starts from the last-seen settings so nothing flashes on load, and asks the server once per page load.

export const DEFAULT_BRANDING = {
  navbarTitle: 'RupSan',
  navbarLogoText: 'RS',
  navbarLogo: 'https://res.cloudinary.com/ddxkr8fim/image/upload/v1785143094/RupSa/settings/nwexflkcesdzjault426.jpg'
};

const stored = () => {
  try {
    return JSON.parse(localStorage.getItem('navbarSettings')) || DEFAULT_BRANDING;
  } catch {
    return DEFAULT_BRANDING;
  }
};

let request = null;
const fetchBranding = () => {
  if (!request) {
    request = settingsApi.get()
      .then(res => {
        if (!res.data.success) return null;
        try { localStorage.setItem('navbarSettings', JSON.stringify(res.data.settings)); } catch {}
        return res.data.settings;
      })
      .catch(error => {
        console.error('Failed to fetch settings', error);
        request = null;
        return null;
      });
  }
  return request;
};

export const useBranding = () => {
  const [settings, setSettings] = useState(stored);
  useEffect(() => {
    let live = true;
    fetchBranding().then(s => { if (live && s) setSettings(s); });
    return () => { live = false; };
  }, []);
  return settings;
};
