import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { FiDownload, FiShare, FiPlusSquare } from 'react-icons/fi';
import Button from './Button';
import { useInstall, promptInstall, isIOSOtherBrowser } from '../utils/install';

// "Install app" button. On Android and computers (Chrome, Edge) it opens the browser's install box; on
// iPhone and iPad it shows how to add RupSan from Safari's Share menu. Hidden once installed, inside the
// installed app, and in browsers that can't install apps.

const IOSSteps = ({ onClose }) => {
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);
  return createPortal(
    <div className="install-backdrop" onClick={onClose}>
      <div className="install-sheet animate-fade-in" role="dialog" aria-modal="true" aria-labelledby="install-title" onClick={e => e.stopPropagation()}>
        <h2 id="install-title">Install RupSan</h2>
        {isIOSOtherBrowser ? (
          <p>On iPhone and iPad, apps can only be added from <strong>Safari</strong>. Open this page in Safari, then use <strong>Install app</strong> again.</p>
        ) : (
          <ol className="install-steps">
            <li><span className="install-step-icon"><FiShare aria-hidden="true" /></span><span>Tap the <strong>Share</strong> button in Safari's toolbar (the square with an arrow).</span></li>
            <li><span className="install-step-icon"><FiPlusSquare aria-hidden="true" /></span><span>Scroll down and tap <strong>Add to Home Screen</strong>, then <strong>Add</strong>.</span></li>
          </ol>
        )}
        <p className="install-note">RupSan then opens from your home screen like any other app.</p>
        <Button variant="primary" onClick={onClose}>Got it</Button>
      </div>
    </div>,
    document.body
  );
};

// variant "sidebar": a menu row like the others; "button": a full-width button (login page)
const InstallApp = ({ variant = 'button', collapsed = false, onDone }) => {
  const mode = useInstall();
  const [showSteps, setShowSteps] = useState(false);
  if (!mode) return null;

  const click = async () => {
    if (mode === 'ios') { setShowSteps(true); return; }
    await promptInstall();
    onDone?.();
  };

  return (
    <>
      {variant === 'sidebar' ? (
        <button type="button" className="sidebar-link" onClick={click} title={collapsed ? 'Install app' : undefined}>
          <FiDownload aria-hidden="true" className="sidebar-icon" />
          <span className="sidebar-label">Install app</span>
        </button>
      ) : (
        <div className="install-button">
          <Button variant="default" onClick={click}>
            <FiDownload aria-hidden="true" /> Install the RupSan app
          </Button>
        </div>
      )}
      {showSteps && <IOSSteps onClose={() => { setShowSteps(false); onDone?.(); }} />}
    </>
  );
};

export default InstallApp;
