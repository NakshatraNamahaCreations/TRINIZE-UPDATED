import { ArrowRight, CircleAlert, LoaderCircle, Pencil, Trash2, UserPlus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { ask } from '../components/Ask';
import { DataList } from '../components/DataList';
import { Kpi, PageHead, Pill } from '../components/ui';
import { ASSOC, initials, teamOnly } from '../data/portal';
import { usePortal } from '../store/context';
import { LIVE } from '../lib/api';
import { operators } from '../lib/live';

/** how many property managers one Trinize manager looks after, at most (the server holds to the same) */
const TEAM_MAX = 3;
/** how many societies one property manager looks after, at most (the server holds to the same) */
const SOCIETIES_MAX = 4;
const tooMany = n => n > SOCIETIES_MAX ? `One property manager looks after ${SOCIETIES_MAX} societies at most. You ticked ${n}.` : '';
/** the Trinize team, who can be named as a property manager's manager — connected mode only */
function useTeam() {
  const [team, setTeam] = useState([]);
  useEffect(() => { if (LIVE) operators().then(setTeam).catch(() => {}); }, []);
  return team;
}

const PHONE_RE = /^[6-9]\d{9}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** The societies a manager looks after, as tick boxes. A society has one manager: ticking one another manager runs moves it here. */
function SocietyPicker({ value, onChange, self = null, vpms }) {
  const toggle = id => onChange(value.includes(id) ? value.filter(x => x !== id) : [...value, id]);
  const holder = id => vpms.find(v => v.id !== self && v.societies.some(s => s.id === id));
  const moving = ASSOC.filter(a => value.includes(a.id) && holder(a.id));
  return (
    <>
      <div className="soc-pick" role="group" aria-label="Societies">
        {ASSOC.map(a => {
          const h = holder(a.id), on = value.includes(a.id);
          return (
            <label key={a.id} className={'soc-opt' + (on ? ' on' : '')}>
              <input type="checkbox" checked={on} onChange={() => toggle(a.id)} />
              <span className="logo" style={{ background: a.c, color: a.tc }}>{a.ini}</span>
              <span style={{ minWidth: 0 }}><b>{a.n}</b><i>{a.city} · {a.plots.toLocaleString('en-IN')} plots{a.state !== 'Active' ? ' · ' + a.state : ''}</i>
                {h ? <em className={'soc-holder' + (on ? ' moving' : '')}>{on ? <>Moves from {h.name}</> : <>Managed by {h.name}</>}</em> : !vpms.some(v => v.id === self && v.societies.some(s => s.id === a.id)) && <em className="soc-holder free">No manager yet</em>}
              </span>
            </label>
          );
        })}
      </div>
      {moving.length > 0 && (
        <div className="callout warn" style={{ marginTop: 10 }}><ArrowRight size={16} /><div>
          <b>A society has one property manager.</b> Saving moves {moving.map(a => `${a.n} from ${holder(a.id).name}`).join(', ')}; their access there ends at once.
        </div></div>
      )}
    </>
  );
}

function Busy({ busy, children }) {
  return busy ? <><LoaderCircle size={15} className="spin" /> Saving…</> : children;
}

function AddManager() {
  const { createManager, closeModal, vpms } = usePortal();
  const [f, setF] = useState({ name: '', phone: '', email: '' });
  const [soc, setSoc] = useState([]);
  const [boss, setBoss] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const team = useTeam();

  const submit = async e => {
    e.preventDefault();
    const name = f.name.trim(), email = f.email.trim();
    const err = name.length < 2 ? 'Enter the manager’s name.'
      : !PHONE_RE.test(f.phone) ? 'Mobile numbers have 10 digits and start with 6, 7, 8 or 9.'
      : email && !EMAIL_RE.test(email) ? 'That doesn’t look like an email address.'
      : !soc.length ? 'Assign at least one society.' : tooMany(soc.length);
    setError(err);
    if (err || busy) return;
    setBusy(true);
    const failed = await createManager({ name, phone: f.phone, email, associationIds: soc, managerId: boss || undefined });
    if (failed) { setError(failed); setBusy(false); }
  };

  return (
    <form onSubmit={submit} noValidate>
      <h2>Add a property manager</h2>
      <div className="msub">They sign in to the Trinize mobile app with this mobile number and a one-time code — there is no password to set — and see only the societies you assign here.</div>
      {error && <div className="form-alert bad" role="alert"><CircleAlert size={16} />{error}</div>}
      <div className="form-grid">
        <label className="fl">Full name<input className="in" value={f.name} onChange={e => setF({ ...f, name: e.target.value })} maxLength={80} autoFocus /></label>
        <label className="fl">Mobile number<input className="in num" inputMode="numeric" value={f.phone} onChange={e => setF({ ...f, phone: e.target.value.replace(/\D/g, '').slice(0, 10) })} placeholder="10 digits" /></label>
        <label className="fl wide">Email <i>(optional)</i><input className="in" type="email" value={f.email} onChange={e => setF({ ...f, email: e.target.value })} maxLength={120} /></label>
        {team.length > 0 && (
          <label className="fl wide">Reports to <i>(optional — gets their visit reports and Level 2 complaints)</i>
            <select className="in" value={boss} onChange={e => setBoss(e.target.value)}>
              <option value="">Nobody yet</option>
              {team.map(o => { const n = vpms.filter(v => v.manager?.id === o.id).length; return <option key={o.id} value={o.id} disabled={n >= TEAM_MAX}>{o.name}{o.title ? ' · ' + o.title : ''} · {n} of {TEAM_MAX}</option>; })}
            </select>
          </label>
        )}
      </div>
      <div className="fl" style={{ marginTop: 12 }}>Societies they manage</div>
      <SocietyPicker value={soc} onChange={setSoc} vpms={vpms} />
      <div style={{ display: 'flex', gap: 8, marginTop: 14, flexWrap: 'wrap' }}>
        <button className="btn" type="submit" disabled={busy}><Busy busy={busy}>Add manager</Busy></button>
        <button className="btn ghost" type="button" onClick={closeModal}>Cancel</button>
      </div>
    </form>
  );
}

function EditSocieties({ id }) {
  const { vpms, assignManager, closeModal } = usePortal();
  const m = vpms.find(x => x.id === id);
  const [soc, setSoc] = useState(m ? m.societies.map(s => s.id) : []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!m) return null;

  const save = async () => {
    if (!soc.length) { setError('A manager needs at least one society. To take away all access, remove them instead.'); return; }
    if (tooMany(soc.length)) { setError(tooMany(soc.length)); return; }
    setBusy(true);
    const failed = await assignManager(id, soc);
    if (failed) { setError(failed); setBusy(false); }
  };

  return (
    <>
      <h2>Societies for {m.name}</h2>
      <div className="msub">Tick the societies {m.name.split(' ')[0]} should manage. Unticking one ends their access to it straight away.</div>
      {error && <div className="form-alert bad" role="alert"><CircleAlert size={16} />{error}</div>}
      <SocietyPicker value={soc} onChange={setSoc} self={id} vpms={vpms} />
      <div style={{ display: 'flex', gap: 8, marginTop: 14, flexWrap: 'wrap' }}>
        <button className="btn" onClick={save} disabled={busy}><Busy busy={busy}>Save</Busy></button>
        <button className="btn ghost" onClick={closeModal}>Cancel</button>
      </div>
    </>
  );
}

function RemoveManager({ id }) {
  const { vpms, removeManager, closeModal } = usePortal();
  const m = vpms.find(x => x.id === id);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!m) return null;

  const remove = async () => {
    setBusy(true);
    const failed = await removeManager(id);
    if (failed) { setError(failed); setBusy(false); }
  };

  return (
    <>
      <h2>Remove {m.name}?</h2>
      <div className="msub">
        They will be signed out of the app at once and lose access to {m.societies.length === 1 ? m.societies[0].name : `all ${m.societies.length} societies`}.
        {m.openIssues > 0 && <> The {m.openIssues} open request{m.openIssues === 1 ? '' : 's'} in those societies stay where they are — assign another manager so they are not left waiting.</>}
      </div>
      {error && <div className="form-alert bad" role="alert"><CircleAlert size={16} />{error}</div>}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button className="btn danger" onClick={remove} disabled={busy}><Busy busy={busy}>Remove manager</Busy></button>
        <button className="btn ghost" onClick={closeModal}>Keep</button>
      </div>
    </>
  );
}

/** who this property manager reports to, changed in place */
function ReportsTo({ v, team, vpms }) {
  const { setReportsTo } = usePortal();
  const [busy, setBusy] = useState(false);
  const size = id => vpms.filter(x => x.manager?.id === id).length;
  const change = async e => {
    const id = e.target.value, boss = team.find(o => o.id === id) ?? null;
    if (!(await ask(boss ? `Make ${v.name} report to ${boss.name}?\n${boss.name} gets their visit reports and the complaints in their societies that reach Level 2.${v.manager ? ` ${v.manager.name} stops getting them.` : ''}${boss.sections ? ` With a limited role, ${boss.name.split(' ')[0]} then sees only their team’s societies in this console.` : ''}`
      : `${v.name} reports to nobody?\nTheir visit reports and Level 2 complaints go back to the Complaints TAT list.`, { confirm: boss ? 'Save' : 'Remove', danger: !boss }))) return;
    setBusy(true);
    await setReportsTo(v.id, boss);
    setBusy(false);
  };
  if (!team.length || teamOnly()) return v.manager ? v.manager.name : <span style={{ color: 'var(--ink3)' }}>—</span>;
  return (
    <select className="in sm-select" value={v.manager?.id ?? ''} onChange={change} disabled={busy} aria-label={'Who ' + v.name + ' reports to'}>
      <option value="">Nobody yet</option>
      {team.map(o => { const n = size(o.id), full = n >= TEAM_MAX && v.manager?.id !== o.id; return <option key={o.id} value={o.id} disabled={full}>{o.name} · {n}/{TEAM_MAX}{full ? ' (full)' : ''}</option>; })}
      {v.manager && !team.some(o => o.id === v.manager.id) && <option value={v.manager.id}>{v.manager.name}</option>}
    </select>
  );
}

/** each Trinize manager and the property managers who report to them, up to TEAM_MAX each */
function Teams({ team, vpms }) {
  const teams = team.map(o => ({ o, pms: vpms.filter(v => v.manager?.id === o.id) })).filter(x => x.pms.length);
  const loose = vpms.filter(v => !v.manager);
  return (
    <div className="panel" style={{ marginTop: 14 }}>
      <h3>Managers and their teams</h3>
      <div className="p-sub">One Trinize manager looks after up to {TEAM_MAX} property managers: they get their visit reports and the complaints that reach Level 2. Change it with <b>Reports to</b> in the list above.</div>
      {teams.map(({ o, pms }) => (
        <div key={o.id} className="team-row">
          <span className="mgr-av">{initials(o.name)}</span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <b>{o.name}</b>{o.title && <i> · {o.title}</i>}
            <div className="team-pms">{pms.map(v => <Pill key={v.id} tone="sky">{v.name}</Pill>)}</div>
          </div>
          <div className="team-size">
            <b className="num">{pms.length} of {TEAM_MAX}</b>
            <span className="team-bar"><span style={{ width: `${(pms.length / TEAM_MAX) * 100}%`, background: pms.length >= TEAM_MAX ? 'var(--warn)' : 'var(--acc)' }} /></span>
          </div>
        </div>
      ))}
      {!teams.length && <div className="vis-empty">Nobody has a team yet.</div>}
      {loose.length > 0 && (
        <div className="callout warn" style={{ marginTop: 10 }}><CircleAlert size={16} /><div>
          <b>{loose.length} property manager{loose.length === 1 ? '' : 's'} report{loose.length === 1 ? 's' : ''} to nobody</b> — {loose.map(v => v.name).join(', ')}. Their visit reports and Level 2 complaints go to the Complaints TAT list.
        </div></div>
      )}
    </div>
  );
}

export function Managers() {
  const { vpms, openModal, go } = usePortal();
  const team = useTeam();
  // both figures count the same societies: every one on the books, covered or not
  const assigned = new Set(vpms.flatMap(v => v.societies.map(s => s.id)));
  const covered = new Set(ASSOC.filter(a => assigned.has(a.id)).map(a => a.id));
  const uncovered = ASSOC.filter(a => !assigned.has(a.id));
  const add = () => openModal(<AddManager />);

  return (
    <>
      <PageHead crumb="Delivery" title="Property managers" icon="busts_in_silhouette">
        Virtual property managers run the day-to-day for the societies you assign them: resident requests, vendors, bills and notices. <b>You create them here; they work only in the mobile app</b>, signing in with their mobile number.
        Each society has one manager, the one its residents see and call; giving a society to another manager moves it. Each property manager <b>reports to</b> a Trinize manager, who looks after up to {TEAM_MAX} of them. One property manager looks after up to {SOCIETIES_MAX} societies.
      </PageHead>

      <div className="kpis">
        <Kpi label="Property managers" value={vpms.length} sub="with access to the app" onClick={add} icon="busts_in_silhouette" tone="sky" />
        <Kpi label="Societies covered" value={covered.size} sub={`of ${ASSOC.length} associations`} onClick={() => go('associations')} icon="cityscape" tone="good" />
        <Kpi label="Without a manager" value={uncovered.length} sub={uncovered.length ? uncovered.slice(0, 2).map(a => a.n.split(' ').slice(0, 2).join(' ')).join(', ') + (uncovered.length > 2 ? '…' : '') : 'every society is covered'} onClick={add} icon="warning" tone={uncovered.length ? 'warn' : 'good'} hot={uncovered.length > 0} />
        <Kpi label="Open requests" value={vpms.reduce((s, v) => s + v.openIssues, 0)} sub="in the societies they cover" onClick={() => go('issues')} icon="ticket" tone="violet" />
      </div>

      <DataList
        rows={vpms} rowKey={v => v.id} noun="manager" minWidth={LIVE ? 980 : 820}
        search={v => [v.name, v.phone, v.email, v.manager?.name, ...v.societies.map(s => s.name)]} searchPlaceholder="Search by name, mobile number, email or society"
        defaultSort={{ key: 'name', dir: 'asc' }} emptyAll="No property managers yet. Add one and assign the societies they will run."
        filters={[
          ...(LIVE ? [{ key: 'boss', label: 'Reports to', get: v => v.manager?.name ?? 'Nobody yet' }] : []),
          { key: 'load', label: 'Workload', get: v => (v.openIssues === 0 ? 'No open requests' : v.openIssues <= 5 ? '1–5 open' : 'More than 5 open'), options: ['No open requests', '1–5 open', 'More than 5 open'] },
          { key: 'cover', label: 'Societies', get: v => (v.societies.length === 0 ? 'None assigned' : v.societies.length === 1 ? 'One' : 'More than one'), options: ['None assigned', 'One', 'More than one'] },
        ]}
        csv={{ name: 'property-managers', head: ['Manager', 'Mobile', 'Email', 'Societies', 'Reports to', 'Open requests'], row: v => [v.name, v.phone, v.email ?? '', v.societies.map(s => s.name).join('; '), v.manager?.name ?? '', v.openIssues] }}
        actions={teamOnly() ? null : <button className="btn sm" onClick={add}><UserPlus size={14} /> Add property manager</button>}
        columns={[
          { key: 'name', label: 'Manager', sort: v => v.name.toLowerCase(), cell: v => (
            <div className="a-cell"><span className="mgr-av">{initials(v.name)}</span><span><b>{v.name}</b>{v.email && <i>{v.email}</i>}</span></div>
          ) },
          { key: 'phone', label: 'Signs in with', cell: v => <span className="num">+91 {v.phone.slice(0, 5)} {v.phone.slice(5)}<i className="a-sub">one-time code on the mobile app</i></span> },
          { key: 'soc', label: 'Societies', dir: 'desc', sort: v => v.societies.length, cell: v => (v.societies.length ? <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>{v.societies.map(s => <Pill key={s.id} tone="sky">{s.name}</Pill>)}</div> : <Pill tone="warn">None assigned</Pill>) },
          ...(LIVE ? [{ key: 'boss', label: 'Reports to', sort: v => (v.manager?.name ?? '~').toLowerCase(), cell: v => <ReportsTo v={v} team={team} vpms={vpms} /> }] : []),
          { key: 'open', label: 'Open requests', right: true, dir: 'desc', sort: v => v.openIssues, cell: v => <b className="num" style={{ color: 'var(--ink)' }}>{v.openIssues}</b> },
          ...(teamOnly() ? [] : [{ key: 'act', label: 'Actions', right: true, cell: v => (
            <div className="row-acts">
              <button className="btn sm soft" onClick={() => openModal(<EditSocieties id={v.id} />)}><Pencil size={13} /> Societies</button>
              <button className="icon-act danger" onClick={() => openModal(<RemoveManager id={v.id} />)} aria-label={'Remove ' + v.name} title="Remove"><Trash2 size={15} /></button>
            </div>
          ) }]),
        ]}
      />

      {LIVE && team.length > 0 && !teamOnly() && <Teams team={team} vpms={vpms} />}
      {teamOnly() && <div className="callout" style={{ marginTop: 14 }}><CircleAlert size={16} /><div>
        <b>These are the property managers who report to you.</b> You see the {ASSOC.length} {ASSOC.length === 1 ? 'society' : 'societies'} they run. Adding a property manager, or moving a society between them, is done by a super admin.
      </div></div>}

      {uncovered.length > 0 && (
        <div className="panel" style={{ marginTop: 14 }}>
          <h3>Societies without a manager</h3>
          <div className="p-sub">Requests raised here are handled by the society’s own admin until you assign someone</div>
          {uncovered.map(a => (
            <div key={a.id} className="person">
              <div className="av" style={{ background: a.c, color: a.tc }}>{a.ini}</div>
              <div style={{ flex: 1 }}><b>{a.n}</b><span>{a.city} · {a.plan} · {a.state}</span></div>
              <button className="btn sm ghost" onClick={() => go('a360', a.id)}>Open</button>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
