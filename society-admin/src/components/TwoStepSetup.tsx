import { ArrowRight, CircleNotch, Copy, DeviceMobile, ShieldCheck, WarningCircle } from '@phosphor-icons/react';
import qrcode from 'qrcode-generator';
import { useMemo, useState, type FormEvent } from 'react';
import type { TwoStepSetup as Setup } from '../auth/auth-context';

/** the setup secret as a scannable QR, drawn here so the secret never leaves the page */
function qrImage(url: string) {
  const q = qrcode(0, 'M');
  q.addData(url);
  q.make();
  return q.createDataURL(5, 8);
}
/** 'JBSW Y3DP EHPK 3PXP' — easier to type into an app by hand */
const grouped = (s: string) => s.replace(/(.{4})/g, '$1 ').trim();

/**
 * Turning on two-step sign-in, during sign-in (QA S-02): admins and the committee must have it.
 * Scan the code with an authenticator app (or type the key), then enter the 6-digit code it shows.
 */
export function TwoStepSetup({ setup, onDone, onCancel }: { setup: Setup; onDone: (code: string) => Promise<string | null>; onCancel: () => void }) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const img = useMemo(() => qrImage(setup.otpauthUrl), [setup.otpauthUrl]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!/^\d{6}$/.test(code.trim())) { setError('Enter the 6-digit code your authenticator app shows.'); return; }
    setBusy(true);
    setError('');
    const err = await onDone(code.trim());
    setBusy(false);
    if (err) setError(err);
  };
  const copy = () => { void navigator.clipboard?.writeText(setup.secret).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000); }).catch(() => {}); };

  return (
    <form className="login-card" onSubmit={submit} noValidate>
      <h2 style={{ display: 'flex', alignItems: 'center', gap: 8 }}><ShieldCheck size={24} color="var(--acc)" />Turn on two-step sign-in</h2>
      <p className="lede">Admins and committee members need it to use the console. It takes a minute, and you only do it once.</p>
      {error && <div className="alert" role="alert"><WarningCircle size={16} />{error}</div>}

      <ol style={{ margin: '4px 0 12px', paddingLeft: 20, fontSize: 13.5, lineHeight: 1.6, color: 'var(--ink2)' }}>
        <li>Install an authenticator app on your phone, such as <b>Google Authenticator</b> or <b>Microsoft Authenticator</b>.</li>
        <li>In the app, add an account and scan this code.</li>
        <li>Type the 6-digit code the app shows.</li>
      </ol>

      <div style={{ display: 'flex', gap: 14, alignItems: 'center', margin: '4px 0 14px', flexWrap: 'wrap' }}>
        <img src={img} alt="QR code to scan with your authenticator app" width={164} height={164} style={{ borderRadius: 10, border: '1px solid var(--line)', background: '#fff' }} />
        <div style={{ flex: 1, minWidth: 160, fontSize: 12.5, color: 'var(--ink3)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4 }}><DeviceMobile size={15} />Can’t scan? Type this key in the app:</div>
          <code style={{ display: 'block', fontSize: 13.5, color: 'var(--ink)', wordBreak: 'break-all', background: 'var(--bg)', padding: '6px 8px', borderRadius: 8 }}>{grouped(setup.secret)}</code>
          <button type="button" className="link" onClick={copy} style={{ marginTop: 6, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <Copy size={13} />{copied ? 'Copied' : 'Copy key'}
          </button>
        </div>
      </div>

      <label className="field">
        <span>6-digit code</span>
        <div className="ctl">
          <ShieldCheck size={16} />
          <input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={e => setCode(e.target.value.replace(/\D/g, ''))}
            placeholder="123456" autoFocus aria-label="6-digit code from your authenticator app" />
        </div>
      </label>

      <button className="a-btn lg" type="submit" disabled={busy}>
        {busy ? <><CircleNotch size={16} className="spin" />Checking…</> : <>Turn on and sign in<ArrowRight size={16} /></>}
      </button>
      <button type="button" className="a-btn ghost lg" onClick={onCancel} style={{ marginTop: 8 }}>Back to sign-in</button>
      <p style={{ fontSize: 12, color: 'var(--ink3)', margin: '10px 0 0' }}>From now on you’ll enter a code from this app each time you sign in. Lost your phone? Ask your society admin to reset your password — you then set this up again at the next sign-in.</p>
    </form>
  );
}
