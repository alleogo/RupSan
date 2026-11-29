import React, { useState, useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import Card from '../components/Card';
import Input from '../components/Input';
import Button from '../components/Button';
import { authApi } from '../utils/api';

// Forgot password: get a 6-digit code by email, then choose a new password with it.

const MIN_PASSWORD = 8;
const RESEND_AFTER = 60;

const ForgotPassword = () => {
  const navigate = useNavigate();
  const [step, setStep] = useState('email');            // 'email' -> 'code' -> 'done'
  const [email, setEmail] = useState('');
  const [form, setForm] = useState({ otp: '', password: '', confirm: '' });
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState(0);                   // seconds until a new code can be asked for

  useEffect(() => {
    if (!wait) return undefined;
    const t = setTimeout(() => setWait(w => w - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  const sendCode = async (e) => {
    e?.preventDefault();
    setError(''); setBusy(true);
    try {
      const res = await authApi.forgotPassword(email.trim());
      setInfo(res.data.message);
      setStep('code');
      setWait(RESEND_AFTER);
    } catch (err) {
      setError(err.response?.data?.message || 'Could not send the code. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const reset = async (e) => {
    e.preventDefault();
    setError('');
    if (form.password.length < MIN_PASSWORD) { setError(`Use at least ${MIN_PASSWORD} characters for the new password.`); return; }
    if (form.password !== form.confirm) { setError("The two passwords don't match."); return; }
    setBusy(true);
    try {
      await authApi.resetPassword({ email: email.trim(), otp: form.otp.trim(), password: form.password });
      setStep('done');
    } catch (err) {
      setError(err.response?.data?.message || 'Could not change the password. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const set = (e) => setForm({ ...form, [e.target.name]: e.target.value });

  return (
    <div className="animate-fade-in" style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: '80vh', padding: '20px' }}>
      <div style={{ maxWidth: '400px', width: '100%' }}>
        <Card>
          <div style={{ textAlign: 'center', marginBottom: '24px' }}>
            <h2 style={{ marginBottom: '8px' }}>{step === 'done' ? 'Password changed' : 'Forgot password'}</h2>
            <p>
              {step === 'email' && "Enter your account's email and we'll send you a code to set a new password."}
              {step === 'code' && <>Enter the code sent to <strong>{email.trim()}</strong> and choose a new password.</>}
              {step === 'done' && 'You can now log in with your new password. You have been signed out on your other devices.'}
            </p>
          </div>

          {error && <div role="alert" style={{ color: 'var(--accent-danger)', background: 'rgba(239, 68, 68, 0.1)', padding: '10px', borderRadius: '4px', marginBottom: '16px', textAlign: 'center' }}>{error}</div>}
          {info && step === 'code' && !error && <p role="status" style={{ fontSize: '0.9rem', marginBottom: '16px', textAlign: 'center' }}>{info} Check your spam folder too.</p>}

          {step === 'email' && (
            <form onSubmit={sendCode}>
              <Input label="Email Address" type="email" name="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="you@example.com" required />
              <Button type="submit" style={{ marginTop: '8px' }} disabled={busy}>{busy ? 'Sending…' : 'Send code'}</Button>
            </form>
          )}

          {step === 'code' && (
            <form onSubmit={reset}>
              <div style={{ marginBottom: '16px' }}>
                <label htmlFor="reset-otp" style={{ display: 'block', marginBottom: '8px', fontSize: '0.9rem', color: 'var(--text-secondary)' }}>6-digit code</label>
                <input id="reset-otp" name="otp" className="input-field" value={form.otp} onChange={e => setForm({ ...form, otp: e.target.value.replace(/\D/g, '').slice(0, 6) })} inputMode="numeric" autoComplete="one-time-code" placeholder="123456" required autoFocus style={{ letterSpacing: '4px', fontSize: '1.1rem' }} />
              </div>
              <Input label={`New password (at least ${MIN_PASSWORD} characters)`} type="password" name="password" value={form.password} onChange={set} placeholder="••••••••" required />
              <Input label="Re-enter new password" type="password" name="confirm" value={form.confirm} onChange={set} placeholder="••••••••" required />
              <Button type="submit" style={{ marginTop: '8px' }} disabled={busy || form.otp.length !== 6}>{busy ? 'Saving…' : 'Set new password'}</Button>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: '10px', marginTop: '16px', fontSize: '0.9rem', flexWrap: 'wrap' }}>
                <button type="button" onClick={() => { setStep('email'); setError(''); setForm({ otp: '', password: '', confirm: '' }); }} style={{ background: 'none', border: 'none', color: 'var(--accent-primary)', cursor: 'pointer', padding: 0, font: 'inherit' }}>Use a different email</button>
                <button type="button" onClick={() => sendCode()} disabled={busy || wait > 0} style={{ background: 'none', border: 'none', color: wait ? 'var(--text-secondary)' : 'var(--accent-primary)', cursor: wait ? 'default' : 'pointer', padding: 0, font: 'inherit' }}>
                  {wait ? `Send a new code in ${wait}s` : 'Send a new code'}
                </button>
              </div>
            </form>
          )}

          {step === 'done' && <Button onClick={() => navigate('/login')}>Go to login</Button>}

          {step !== 'done' && (
            <p style={{ textAlign: 'center', marginTop: '24px', fontSize: '0.9rem' }}>
              Remembered it? <Link to="/login" style={{ color: 'var(--accent-primary)', textDecoration: 'none' }}>Log in</Link>
            </p>
          )}
        </Card>
      </div>
    </div>
  );
};

export default ForgotPassword;
