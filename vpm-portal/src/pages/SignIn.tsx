import { ArrowLeft, CheckCircle } from '@phosphor-icons/react';
import { useEffect, useState, type FormEvent } from 'react';
import { Navigate, useNavigate } from 'react-router';
import { useWs } from '../auth/Workspace';
import { LIVE } from '../lib/api';

export function SignIn() {
  const { user, notice, requestCode, verifyCode } = useWs();
  const go = useNavigate();
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [step, setStep] = useState<'phone' | 'code'>('phone');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [wait, setWait] = useState(0);
  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait(w => w - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);
  if (user) return <Navigate to="/" replace />;

  const digits = phone.replace(/\D/g, '').slice(-10);
  const ask = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!/^[6-9]\d{9}$/.test(digits)) { setError('Enter your 10-digit mobile number.'); return; }
    setBusy(true); setError(null);
    try { const r = await requestCode(digits); setStep('code'); setCode(''); setWait(r.resendIn); }
    catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  };
  const check = async (e: FormEvent) => {
    e.preventDefault();
    if (!/^\d{6}$/.test(code)) { setError('The code has 6 digits.'); return; }
    setBusy(true); setError(null);
    try { await verifyCode(digits, code); go('/', { replace: true }); }
    catch (err) { setError((err as Error).message); }
    finally { setBusy(false); }
  };

  return (
    <div className="signin">
      <div className="signin-art">
        <div className="brand" style={{ padding: 0 }}><span className="brand-mark">T</span><div>Trinize<small style={{ color: '#d6d0fb' }}>Property manager</small></div></div>
        <div>
          <h1>Every society you manage, on one screen.</h1>
          <p>Requests past their target, residents waiting for a reply, this week’s visits and your own tasks — ranked so the most urgent comes first.</p>
          <div className="stack" style={{ gap: 8, marginTop: 22, color: '#e7e3ff' }}>
            {['Requests and vendors across all your societies', 'Plan your on-site visits and send the report', 'Reply to residents and post notices'].map(t => <div key={t} className="row"><CheckCircle size={18} />{t}</div>)}
          </div>
        </div>
        <div className="small" style={{ color: '#a69fd8' }}>Trinize · Virtual Property Manager</div>
      </div>
      <div className="signin-form">
        <div className="box">
          {!LIVE && <div className="notice bad">This build has no server address. Set VITE_API_URL and build again.</div>}
          {notice && <div className="notice warn">{notice}</div>}
          {step === 'phone' ? (
            <form className="form" onSubmit={ask}>
              <div><h2>Sign in</h2><p className="muted">Use the mobile number Trinize registered you with. We’ll text you a code.</p></div>
              <label className="field"><span>Mobile number</span>
                <input className="input" inputMode="numeric" autoComplete="tel-national" autoFocus placeholder="98765 43210" value={phone} onChange={e => setPhone(e.target.value)} />
              </label>
              {error && <div className="notice bad">{error}</div>}
              <button className="btn primary" disabled={busy || !LIVE}>{busy ? 'Sending…' : 'Send code'}</button>
            </form>
          ) : (
            <form className="form" onSubmit={check}>
              <button type="button" className="back" onClick={() => { setStep('phone'); setError(null); }}><ArrowLeft size={16} />Change number</button>
              <div><h2>Enter the code</h2><p className="muted">We texted a 6-digit code to +91 {digits.slice(0, 5)} {digits.slice(5)}.</p></div>
              <input className="input code" inputMode="numeric" autoComplete="one-time-code" autoFocus maxLength={6} value={code} onChange={e => setCode(e.target.value.replace(/\D/g, ''))} aria-label="Code" />
              {error && <div className="notice bad">{error}</div>}
              <button className="btn primary" disabled={busy}>{busy ? 'Checking…' : 'Sign in'}</button>
              <button type="button" className="btn ghost" disabled={wait > 0 || busy} onClick={() => void ask()}>{wait > 0 ? `Send a new code in ${wait} s` : 'Send a new code'}</button>
            </form>
          )}
          <p className="small muted">Property managers only. Residents use the Trinize app; society offices use the Society Admin console.</p>
        </div>
      </div>
    </div>
  );
}
