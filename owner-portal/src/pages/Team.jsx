import { KeyRound, ShieldCheck, Trash2, UserPlus } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { DataList } from '../components/DataList';
import { Kpi, PageHead, Pill } from '../components/ui';
import { can, initials, ME } from '../data/portal';
import * as live from '../lib/live';
import { usePortal } from '../store/context';
import { Alert, Busy } from './AccountActions';

/* Super admins: the people who can sign in to this portal. Any of them can add another, give a
   colleague a new password when theirs is lost, or remove one — but never themselves, and never the last. */

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const since = iso => new Date(iso).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });

function PasswordFields({ value, again, onValue, onAgain, label = 'Password' }) {
  return (
    <>
      <label className="fl">{label}<input className="in" type="password" value={value} onChange={e => onValue(e.target.value)} autoComplete="new-password" maxLength={100} /></label>
      <label className="fl">Type it again<input className="in" type="password" value={again} onChange={e => onAgain(e.target.value)} autoComplete="new-password" maxLength={100} /></label>
    </>
  );
}
const passwordError = (p, again) => (p.length < 8 ? 'A password needs at least 8 characters.' : p !== again ? 'The two passwords don’t match.' : '');

/** a role: one of the ready-made ones, or any set of the portal's modules — and their responsibilities in words */
const sameSet = (a, b) => a.length === b.length && a.every(k => b.includes(k));
const roleOf = sections => (sections === null ? 'Super admin' : ME.roles.find(r => r.sections && sameSet(r.sections, sections))?.name ?? 'Custom');
function RoleFields({ sections, setSections, duties, setDuties }) {
  const role = roleOf(sections);
  const pick = name => { const r = ME.roles.find(x => x.name === name); if (r) setSections(r.sections ? [...r.sections] : null); };
  const toggle = k => { const cur = sections ?? ME.allSections.map(x => x.key); setSections(cur.includes(k) ? cur.filter(x => x !== k) : [...cur, k]); };
  return (
    <>
      <div className="fl wide" style={{ marginTop: 4 }}>Role</div>
      <div className="role-pick" role="radiogroup" aria-label="Role">
        {ME.roles.map(r => (
          <button type="button" key={r.name} role="radio" aria-checked={role === r.name} className={'role-opt' + (role === r.name ? ' on' : '')} onClick={() => pick(r.name)}>
            <b>{r.name}</b><span>{r.about}</span>
          </button>
        ))}
      </div>
      <div className="fl wide" style={{ marginTop: 10 }}>Modules they can use {role === 'Custom' && <Pill tone="sky">Custom</Pill>}</div>
      <div className="mod-checks">
        {ME.allSections.map(x => {
          const on = sections === null || sections.includes(x.key);
          return <label key={x.key} className={'chip-check' + (on ? ' on' : '')}><input type="checkbox" checked={on} onChange={() => toggle(x.key)} />{x.name}</label>;
        })}
      </div>
      <div className="f-note wide" style={{ marginTop: 0 }}>Everyone can see the dashboard and every account. Changing anything — and the Team, AI usage and Sales pipeline pages — needs the module.</div>
      <label className="fl wide">Responsibilities <i>(optional)</i>
        <textarea className="in" rows={2} value={duties} onChange={e => setDuties(e.target.value)} maxLength={500} placeholder="e.g. Renewals and collections for Bengaluru societies; first escalation contact for billing tickets" />
      </label>
    </>
  );
}

function EditRole({ who, onDone }) {
  const { closeModal, toast } = usePortal();
  const [sections, setSections] = useState(who.sections);
  const [duties, setDuties] = useState(who.duties ?? '');
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const submit = async e => {
    e.preventDefault();
    const err = sections && !sections.length ? 'Give them at least one module.' : '';
    setError(err);
    if (err || busy) return;
    setBusy(true);
    try {
      const r = await live.setOperatorAccess(who.id, { ...(who.me ? {} : { sections }), duties: duties.trim() });
      await onDone();
      closeModal();
      toast(who.name + ' · ' + r.role, 'Their access changes on their next action.', 'check_mark_button');
    } catch (e2) { setError(e2?.message ?? 'Something went wrong.'); setBusy(false); }
  };
  return (
    <form onSubmit={submit} noValidate>
      <h2>Role and responsibilities · {who.name}</h2>
      <div className="msub">{who.me ? 'You can write your own responsibilities. Another super admin changes your role.' : 'Choose what they look after. The portal holds them to it.'}</div>
      <Alert>{error}</Alert>
      {who.me ? (
        <label className="fl wide">Responsibilities<textarea className="in" rows={3} value={duties} onChange={e => setDuties(e.target.value)} maxLength={500} /></label>
      ) : <div className="form-grid"><RoleFields sections={sections} setSections={setSections} duties={duties} setDuties={setDuties} /></div>}
      <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
        <button className="btn" type="submit" disabled={busy}><Busy busy={busy}>Save</Busy></button>
        <button className="btn ghost" type="button" onClick={closeModal}>Cancel</button>
      </div>
    </form>
  );
}

function AddAdmin({ onDone }) {
  const { closeModal, toast } = usePortal();
  const [f, setF] = useState({ name: '', email: '', title: '' });
  const [sections, setSections] = useState(null);
  const [duties, setDuties] = useState('');
  const [pw, setPw] = useState(''), [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const submit = async e => {
    e.preventDefault();
    const name = f.name.trim(), email = f.email.trim();
    const err = name.length < 2 ? 'Enter their name.' : !EMAIL_RE.test(email) ? 'Enter their email address — they sign in with it.' : sections && !sections.length ? 'Give them at least one module.' : passwordError(pw, again);
    setError(err);
    if (err || busy) return;
    setBusy(true);
    try {
      await live.addOperator({ name, email, password: pw, sections, duties: duties.trim(), ...(f.title.trim() ? { title: f.title.trim() } : {}) });
      await onDone();
      closeModal();
      toast(name + ' added', 'They can sign in to this portal now. Give them the password yourself — it is not emailed.', 'check_mark_button');
    } catch (e2) { setError(e2?.message ?? 'Something went wrong.'); setBusy(false); }
  };
  return (
    <form onSubmit={submit} noValidate>
      <h2>Add a team member</h2>
      <div className="msub">Choose their role: a super admin can do everything; the other roles hold only the modules they need.</div>
      <Alert>{error}</Alert>
      <div className="form-grid">
        <label className="fl">Full name<input className="in" value={f.name} onChange={e => setF({ ...f, name: e.target.value })} maxLength={80} autoFocus /></label>
        <label className="fl">Job title <i>(optional)</i><input className="in" value={f.title} onChange={e => setF({ ...f, title: e.target.value })} maxLength={60} placeholder="Platform operator" /></label>
        <label className="fl wide">Email<input className="in" type="email" value={f.email} onChange={e => setF({ ...f, email: e.target.value })} maxLength={120} autoComplete="off" /></label>
        <PasswordFields value={pw} again={again} onValue={setPw} onAgain={setAgain} label="Their first password" />
        <RoleFields sections={sections} setSections={setSections} duties={duties} setDuties={setDuties} />
      </div>
      <div className="f-note">Ask them to change this password after their first sign-in, from this page.</div>
      <div style={{ display: 'flex', gap: 8, marginTop: 14, flexWrap: 'wrap' }}>
        <button className="btn" type="submit" disabled={busy}><Busy busy={busy}>Add team member</Busy></button>
        <button className="btn ghost" type="button" onClick={closeModal}>Cancel</button>
      </div>
    </form>
  );
}

/** `who` is another super admin (a reset) or absent (changing your own, which asks for the current one). */
function SetPassword({ who }) {
  const { closeModal, toast } = usePortal();
  const [current, setCurrent] = useState('');
  const [pw, setPw] = useState(''), [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const submit = async e => {
    e.preventDefault();
    const err = !who && !current ? 'Enter your current password.' : passwordError(pw, again);
    setError(err);
    if (err || busy) return;
    setBusy(true);
    try {
      if (who) await live.resetOperatorPassword(who.id, pw); else await live.changePassword(current, pw);
      closeModal();
      toast(who ? 'New password set for ' + who.name : 'Your password is changed', who ? 'They have been signed out everywhere. Give them the new password yourself.' : 'Use the new one the next time you sign in.', 'check_mark_button');
    } catch (e2) { setError(e2?.message ?? 'Something went wrong.'); setBusy(false); }
  };
  return (
    <form onSubmit={submit} noValidate>
      <h2>{who ? 'Reset password for ' + who.name : 'Change my password'}</h2>
      <div className="msub">{who ? 'Use this when a colleague has lost their password. They are signed out on every device, and two-step sign-in is switched off until they set it up again.' : 'You stay signed in here. Other devices keep working until their session ends.'}</div>
      <Alert>{error}</Alert>
      <div className="form-grid">
        {!who && <label className="fl wide">Current password<input className="in" type="password" value={current} onChange={e => setCurrent(e.target.value)} autoComplete="current-password" autoFocus /></label>}
        <PasswordFields value={pw} again={again} onValue={setPw} onAgain={setAgain} label="New password" />
      </div>
      <div style={{ display: 'flex', gap: 8, marginTop: 14, flexWrap: 'wrap' }}>
        <button className="btn" type="submit" disabled={busy}><Busy busy={busy}>{who ? 'Set new password' : 'Change password'}</Busy></button>
        <button className="btn ghost" type="button" onClick={closeModal}>Cancel</button>
      </div>
    </form>
  );
}

function RemoveAdmin({ who, onDone }) {
  const { closeModal, toast } = usePortal();
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const remove = async () => {
    setBusy(true);
    try {
      await live.removeOperator(who.id);
      await onDone();
      closeModal();
      toast(who.name + ' removed', 'They are signed out and can no longer open this portal.', 'check_mark_button');
    } catch (e2) { setError(e2?.message ?? 'Something went wrong.'); setBusy(false); }
  };
  return (
    <>
      <h2>Remove {who.name}?</h2>
      <div className="msub">They are signed out at once and can no longer open this portal. Everything they did stays in the activity record under their name.</div>
      <Alert>{error}</Alert>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button className="btn danger" onClick={remove} disabled={busy}><Busy busy={busy}>Remove from the team</Busy></button>
        <button className="btn ghost" onClick={closeModal}>Keep</button>
      </div>
    </>
  );
}

export function Team() {
  const { openModal } = usePortal();
  const [list, setList] = useState(null);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    try { setList(await live.operators()); setError(''); } catch (e) { setError(e?.message ?? 'Couldn’t load the team.'); }
  }, []);
  // oxlint-disable-next-line react/set-state-in-effect -- reads from the server; state is set when it answers
  useEffect(() => { void load(); }, [load]);
  const rows = list ?? [], add = () => openModal(<AddAdmin onDone={load} />);

  return (
    <>
      <PageHead crumb="Administration" title="Team">
        The people who can sign in to this portal, <b>their role and the modules it holds</b>, and what each of them is responsible for. Only super admins have full control.
      </PageHead>

      <div className="kpis">
        <Kpi label="Team members" value={rows.length} sub="can sign in to this portal" />
        <Kpi label="Super admins" value={rows.filter(o => o.sections === null).length} sub="full control, including roles" />
        <Kpi label="With a limited role" value={rows.filter(o => o.sections !== null).length} sub={[...new Set(rows.filter(o => o.sections !== null).map(o => o.role))].join(', ') || 'nobody yet'} />
        <Kpi label="With two-step sign-in" value={rows.filter(o => o.twoStep).length} sub={rows.some(o => !o.twoStep) ? rows.filter(o => !o.twoStep).length + ' rely on a password alone' : 'everyone is protected'} hot={rows.some(o => !o.twoStep)} />
      </div>

      {error && <Alert>{error}</Alert>}
      <DataList
        rows={rows} rowKey={o => o.id} noun="team member" minWidth={980} local
        search={o => [o.name, o.email, o.title]} searchPlaceholder="Search by name or email"
        defaultSort={{ key: 'name', dir: 'asc' }} emptyAll={list ? 'Nobody found.' : 'Loading…'}
        filters={[{ key: 'role', label: 'Role', get: o => o.role }]}
        actions={<><button className="btn sm soft" onClick={() => openModal(<SetPassword />)}><KeyRound size={14} /> Change my password</button>{can('team') && <button className="btn sm" onClick={add}><UserPlus size={14} /> Add team member</button>}</>}
        columns={[
          { key: 'name', label: 'Name', sort: o => o.name.toLowerCase(), cell: o => <div className="a-cell"><span className="mgr-av">{initials(o.name)}</span><span><b>{o.name}{o.me && <> <Pill tone="sky">You</Pill></>}</b><i>{o.title || 'Platform operator'}</i></span></div> },
          { key: 'role', label: 'Role & modules', sort: o => o.role, cell: o => (
            <div className="role-cell">
              <Pill tone={o.sections === null ? 'good' : o.role === 'Custom' ? 'sky' : 'warn'}>{o.role}</Pill>
              <i className="a-sub">{o.sections === null ? 'Every module' : o.sections.map(k => ME.allSections.find(x => x.key === k)?.name ?? k).join(' · ')}</i>
              {o.duties && <i className="a-sub duties">{o.duties}</i>}
            </div>
          ) },
          { key: 'email', label: 'Signs in with', sort: o => o.email, cell: o => o.email },
          { key: 'two', label: 'Two-step sign-in', sort: o => (o.twoStep ? 1 : 0), cell: o => <Pill tone={o.twoStep ? 'good' : 'dim'}>{o.twoStep ? 'On' : 'Off'}</Pill> },
          { key: 'since', label: 'Added', dir: 'desc', sort: o => o.since, cell: o => since(o.since) },
          { key: 'act', label: 'Actions', right: true, cell: o => (
            <div className="row-acts">
              {can('team') && <button className="btn sm soft" onClick={() => openModal(<EditRole who={o} onDone={load} />)}><ShieldCheck size={13} /> Role</button>}
              {o.me ? <button className="btn sm soft" onClick={() => openModal(<SetPassword />)}><KeyRound size={13} /> Change password</button>
                : can('team') && <>
                  <button className="btn sm soft" onClick={() => openModal(<SetPassword who={o} />)}><KeyRound size={13} /> Reset password</button>
                  <button className="icon-act danger" onClick={() => openModal(<RemoveAdmin who={o} onDone={load} />)} aria-label={'Remove ' + o.name} title="Remove"><Trash2 size={15} /></button>
                </>}
            </div>
          ) },
        ]}
      />
    </>
  );
}
