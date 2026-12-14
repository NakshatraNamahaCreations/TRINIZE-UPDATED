import { BellRing, LoaderCircle } from 'lucide-react';
import { useEffect, useState } from 'react';
import { ask } from '../components/Ask';
import { Ink, Kpi, PageHead, Pill } from '../components/ui';
import { operators, renewalNotice } from '../lib/live';
import { concentration, weekPlan } from '../data/insights';
import { ASSOC, bandColor, bandTone, fmtL, health } from '../data/portal';
import { LIVE } from '../lib/api';
import { usePortal } from '../store/context';

const shortDate = iso => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });

export function Renewals() {
  const { go, toast, reload } = usePortal();
  const [team, setTeam] = useState([]);
  const [busy, setBusy] = useState(null);
  useEffect(() => { if (LIVE) operators().then(setTeam).catch(() => {}); }, []);
  /** tell the society's managers (app) and its account owner (email) now, whatever the date */
  const notify = async a => {
    if (!(await ask(`Send a renewal reminder for ${a.n}?\nThe property manager and the account owner are told the subscription is due for renewal.`, { confirm: 'Send reminder' }))) return;
    setBusy(a.id);
    try {
      const r = await renewalNotice(a.id);
      toast('Reminder sent · ' + a.n, r.told === 'nobody' ? 'No property manager or account owner is set for this society, so nobody was told.' : 'Told ' + r.told.replace(' · ', ' and ') + '.', 'outbox_tray');
      await reload();
    } catch (e) { toast('Couldn’t send the reminder', e?.message ?? 'Something went wrong.', 'warning'); }
    setBusy(null);
  };
  const rows = ASSOC.filter(a => a.state !== 'Suspended').map(a => ({ a, h: health(a) })).sort((p, q) => p.a.days - q.a.days);
  const atRisk = rows.filter(r => r.h.score < 52);
  const next90 = rows.filter(r => r.a.days <= 90);
  const trials = ASSOC.filter(a => a.trial);
  const top = LIVE ? concentration() : null;

  return (
    <>
      <PageHead crumb="Run the business" title="Renewals & risk" icon="hourglass_not_done">
        The live portal shows renewal dates. This view answers the question behind them: <b>which renewals are actually in danger, and why</b> — combining the calendar with the health model.
      </PageHead>

      <div className="kpis">
        <Kpi label="Revenue at risk" value={fmtL(atRisk.reduce((s, r) => s + r.a.annual, 0))} sub={atRisk.length + (atRisk.length === 1 ? ' account' : ' accounts') + ' scoring below 52'} hint={'Sum of annual value for every account whose health score is below 52.'} icon="police_car_light" tone="bad" hot />
        <Kpi label="Renewing in 90 days" value={next90.length} sub={fmtL(next90.reduce((s, r) => s + r.a.annual, 0)) + ' of annual value'} hint={'Accounts with a renewal or trial end inside 90 days.'} icon="hourglass_not_done" tone="warn" />
        <Kpi label="Trials closing" value={trials.length} sub={fmtL(trials.reduce((s, a) => s + a.annual, 0)) + ' not yet converted'} onClick={() => go('associations')} icon="seedling" tone="good" />
        <Kpi label="Concentration" value={LIVE ? (top ? top.pct + '%' : '—') : '70%'} sub={top ? 'of ARR sits in ' + top.a.n.split(' ').slice(0, 2).join(' ') : 'of ARR sits in one account'} onClick={() => go('a360', LIVE ? top?.a.id : 'asn-2')} icon="bullseye" tone="violet" hot />
      </div>

      <div className="panel">
        <h3>Renewal runway</h3>
        <div className="p-sub">Ordered by days remaining · the bar shows how much of the notice period is already gone{LIVE ? ' · managers are told in their app and the account owner by email at 60, 30 and 7 days' : ''}</div>
        <div className="run">
          {rows.map(({ a, h }) => {
            const overdue = a.days < 0;
            const pctGone = Math.max(4, Math.min(100, Math.round((1 - a.days / 90) * 100)));
            const ddBg = overdue ? '#FCE8E6' : a.days <= 15 ? '#FCEFD9' : '#EFECFD';
            const ddIn = overdue ? '#B42318' : a.days <= 15 ? '#A44207' : '#4A2FC9';
            return (
              <div key={a.id} className="runitem">
                <div className="dd" style={{ background: ddBg, color: ddIn }}>
                  <b className="num">{Math.abs(a.days)}</b><span>{overdue ? 'DAYS LATE' : 'DAYS'}</span>
                </div>
                <div className="rr">
                  <b>{a.n} <Pill tone={bandTone(h.band)}>{h.band} {h.score}</Pill></b>
                  <span>{a.trial ? 'Trial ends ' : 'Renews '}{a.renew} · {fmtL(a.annual)}/yr · {a.plan} — {h.why}</span>
                  <div className="runbar"><i style={{ width: pctGone + '%', background: bandColor(h.band) }} /></div>
                  {LIVE && (
                    <span className="run-note">
                      Account owner: {team.find(o => o.id === a.ownerId)?.name ?? (a.ownerId ? 'a former team member' : 'nobody yet')}
                      {a.notices?.length ? <> · reminders sent: {a.notices.map(n => <b key={n.days}>{n.days ? n.days + '-day' : 'by hand'} ({shortDate(n.at)})</b>).reduce((p, c) => [p, ', ', c])}</> : ' · no reminder sent yet'}
                    </span>
                  )}
                </div>
                <div className="run-act">
                  {LIVE && <button className="btn sm soft" disabled={busy === a.id} onClick={() => notify(a)} title="Tell the society’s property managers in the app and the account owner by email">{busy === a.id ? <LoaderCircle size={13} className="spin" /> : <BellRing size={13} />} Notify manager</button>}
                  <button className="btn sm ghost" onClick={() => go('a360', a.id)}>Open</button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div className="panel">
        <h3>Where to spend this week</h3>
        <div className="p-sub">Ranked by revenue you can still influence</div>
        <ol style={{ margin: '6px 0 0 20px', color: 'var(--ink2)', fontSize: 13, maxWidth: '78ch' }}>
          {LIVE && weekPlan().map(r => <li key={r.head} style={{ margin: '7px 0' }}><Ink>{r.head}</Ink> — {r.text}</li>)}
          {!LIVE && <>
          <li style={{ margin: '7px 0' }}><Ink>Prestige Lakeside Habitat (15 days, ₹11.6L)</Ink> — healthy, so this is an uplift conversation, not a rescue. They asked for the community module in August; price it into the renewal.</li>
          <li style={{ margin: '7px 0' }}><Ink>Nandi Hills (4 days, ₹30.2K)</Ink> — the import bug is the whole story. Fix SUP-2038, run the import for them, and onboarding moves before the trial closes.</li>
          <li style={{ margin: '7px 0' }}><Ink>Coastal Grove (12 days, ₹74.8K)</Ink> — verification is a 20-minute internal task blocking ₹74.8K. Do it today.</li>
          <li style={{ margin: '7px 0' }}><Ink>Green Meadows (already 15 days late)</Ink> — chase the ₹2,016, but the real problem is a 68% → 61% adoption slide. Money alone will not hold this account.</li>
          </>}
        </ol>
      </div>
    </>
  );
}
