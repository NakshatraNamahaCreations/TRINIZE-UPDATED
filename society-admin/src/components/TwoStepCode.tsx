import { ArrowRight, ChatText, CircleNotch, ShieldCheck, WarningCircle } from '@phosphor-icons/react';
import { useState, type FormEvent } from 'react';
import { useAuth, type TwoStepSetup } from '../auth/auth-context';

/**
 * The second step of sign-in: the 6-digit code from the authenticator app. Someone who lost that phone can
 * have a one-time code texted to the mobile number on their account instead; entering it turns two-step off,
 * and they set it up again on the new phone (`onSetup`).
 */
export function TwoStepCode({ mfaToken, onDone, onSetup, onCancel }: { mfaToken: string; onDone: () => void; onSetup: (s: TwoStepSetup) => void; onCancel: () => void }) {
  const { finishCode, recoverStart, recoverFinish } = useAuth();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  /** the masked number a recovery code was texted to, once asked for */
  const [textedTo, setTextedTo] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!/^\d{6}$/.test(code.trim())) { setError('Enter the 6-digit code.'); return; }
    setBusy(true); setError('');
    const r = textedTo ? await recoverFinish(mfaToken, code) : await finishCode(mfaToken, code);
    setBusy(false);
    if (r.ok) { onDone(); return; }
    if (r.setup) { onSetup(r.setup); return; }
    setError(r.error);
  };
  const lost = async () => {
    setBusy(true); setError('');
    const r = await recoverStart(mfaToken);
    setBusy(false);
    if (!r.ok) { setError(r.error); return; }
    setCode(''); setTextedTo(r.to);
  };

  return (
    <form className="login-card" onSubmit={submit} noValidate>
      <h2 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        {textedTo ? <ChatText size={24} color="var(--acc)" /> : <ShieldCheck size={24} color="var(--acc)" />}
        {textedTo ? 'Enter the code we texted you' : 'Two-step sign-in'}
      </h2>
      <p className="lede">
        {textedTo
          ? `We sent a 6-digit code to your mobile ${textedTo}. Enter it to reset two-step sign-in; you’ll then set it up again on your new phone.`
          : 'Enter the 6-digit code from your authenticator app.'}
      </p>
      {error && <div className="alert" role="alert"><WarningCircle size={16} />{error}</div>}

      <label className="field">
        <span>6-digit code</span>
        <div className="ctl">
          <ShieldCheck size={16} />
          <input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={e => setCode(e.target.value.replace(/\D/g, ''))}
            placeholder="123456" autoFocus aria-label={textedTo ? '6-digit code from the text message' : '6-digit code from your authenticator app'} />
        </div>
      </label>

      <button className="a-btn lg" type="submit" disabled={busy}>
        {busy ? <><CircleNotch size={16} className="spin" />Checking…</> : <>{textedTo ? 'Reset two-step sign-in' : 'Verify and sign in'}<ArrowRight size={16} /></>}
      </button>
      <button type="button" className="a-btn ghost lg" onClick={onCancel} style={{ marginTop: 8 }}>Back to sign-in</button>

      <p style={{ fontSize: 12.5, color: 'var(--ink3)', margin: '12px 0 0' }}>
        {textedTo
          ? <>Didn’t get it? <button type="button" className="link" disabled={busy} onClick={lost}>Send a new code</button> (after 30 seconds).</>
          : <>Lost your phone or deleted the app? <button type="button" className="link" disabled={busy} onClick={lost}>Text a code to my mobile</button></>}
      </p>
    </form>
  );
}
