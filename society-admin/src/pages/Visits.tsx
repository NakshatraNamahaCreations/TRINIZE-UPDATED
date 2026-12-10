import { ArrowSquareOut, CalendarCheck, CalendarX, MapPin, UserCircle } from '@phosphor-icons/react';
import { useCallback, useEffect, useState } from 'react';
import { useToast } from '../components/toast-context';
import { Empty, PageHead, PanelHead, Pill, Stat } from '../components/ui';
import { ApiError, LIVE } from '../lib/api';
import { clock, dayLabel, metres, siteBoard, WEEKDAYS, type SiteBoard, type SiteDay } from '../lib/visits';

const small = { fontSize: 12, color: 'var(--ink3)' } as const;
/** '9:05 AM' for an instant, in India time */
const at = (iso: string) => new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' });
/** '2h 45m' between two instants */
const span = (a: string, b: string) => { const m = Math.max(0, Math.round((Date.parse(b) - Date.parse(a)) / 60000)); return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`; };
const mapUrl = (p: { lat: number; lng: number }) => `https://www.google.com/maps/search/?api=1&query=${p.lat},${p.lng}`;
/** where the phone was at check-in / check-out, e.g. "Checked in 40 m from the society · checked out 25 m away" */
const placeLine = (d: SiteDay) => [
  d.checkInPlace?.distance != null && `Checked in ${metres(d.checkInPlace.distance)} from the society`,
  d.checkOutPlace?.distance != null && `${d.checkInPlace?.distance != null ? 'checked' : 'Checked'} out ${metres(d.checkOutPlace.distance)} away`,
].filter(Boolean).join(' · ');

/**
 * Visits & planning, read-only: the property manager plans and runs the weekly on-site visit in their app (the regular
 * slot, each day, the agenda, residents' requests, check-in and the report), and Trinize sets the society's location.
 * The society office follows it all here. Residents see the same plan in the app's On-site visits screen.
 */
export function Visits() {
  const toast = useToast();
  const [board, setBoard] = useState<SiteBoard | null>(null);
  const fail = useCallback((e: unknown) => toast(e instanceof ApiError ? e.message : 'Something went wrong', undefined, 'warn'), [toast]);
  const load = useCallback(() => siteBoard(28).then(setBoard).catch(fail), [fail]);
  useEffect(() => { if (LIVE) void load(); }, [load]);

  if (!LIVE) return <><PageHead title="Visits & planning" sub="The property manager’s weekly on-site visit" /><Empty icon={CalendarCheck} title="Available when connected" body="Visits are kept on the server, so this page works only in the connected console." /></>;

  const today = board?.today ?? '';
  const who = board?.manager ? board.manager.name : 'Your property manager';
  const upcoming = (board?.days ?? []).filter(d => d.status === 'Planned' && d.date >= today);
  const items = (board?.days ?? []).flatMap(d => d.items);
  return (
    <>
      <PageHead title="Visits & planning" sub={board?.manager ? `${board.manager.name} (${board.manager.title}) visits on site once a week and plans it in the property manager app — you can follow every visit here, and residents see the same plan in their app` : 'The property manager’s weekly on-site visit — planned in the property manager app, followed here'} />
      <div className="stats">
        <Stat label="Visits planned · 4 weeks" value={upcoming.length} icon={CalendarCheck} />
        <Stat label="Items on the agenda" value={items.filter(i => i.status === 'Scheduled').length} />
        <Stat label="Done" value={items.filter(i => i.status === 'Done').length} tone="good" />
        <Stat label="Resident requests waiting" value={board?.requests.length ?? 0} tone={board?.requests.length ? 'warn' : undefined} />
      </div>

      {board && !board.manager && (
        <div className="panel"><Empty icon={UserCircle} title="No property manager assigned" body="Trinize assigns a property manager to your society, who then plans and runs the on-site visits. Ask Trinize under Help & support." /></div>
      )}

      {board && (
        <div className="panel">
          <PanelHead icon={CalendarCheck} title="Regular visit" sub={board.plan ? `Every ${WEEKDAYS[board.plan.weekday]}, ${clock(board.plan.start)} – ${clock(board.plan.end)} (IST)` : 'Not set yet — residents see no upcoming visit until the property manager sets one'} />
          <div style={small}>{who} sets the day and time in the property manager app. To ask for a different slot, message them or Trinize.</div>
        </div>
      )}

      {board && (
        <div className="panel">
          <PanelHead icon={MapPin} tone={board.site ? 'acc' : 'warn'} title="Society location"
            sub={board.site
              ? `${board.site.lat.toFixed(5)}, ${board.site.lng.toFixed(5)} — the property manager can check in and out of a visit only within ${board.site.radius} m of this point`
              : 'Not set yet — the property manager can’t check in to visits until Trinize sets it'}
            right={board.site && <a className="a-btn ghost xs" href={mapUrl(board.site)} target="_blank" rel="noreferrer"><ArrowSquareOut size={13} />Open in Google Maps</a>} />
          <div style={small}>Set by Trinize. If the point is in the wrong place, ask Trinize under Help & support to move it.</div>
        </div>
      )}

      {!!board?.requests.length && (
        <div className="panel">
          <PanelHead icon={UserCircle} title={`Residents’ requests (${board.requests.length})`} sub={`Things residents asked the property manager to look at — ${who} schedules or declines them in the app`} tone="warn" />
          <div className="a-tbl-wrap" style={{ boxShadow: 'none' }}>
            <table className="a-tbl">
              <thead><tr><th>Resident</th><th>Request</th><th>Wants</th><th>Asked</th></tr></thead>
              <tbody>
                {board.requests.map(r => (
                  <tr key={r.id}>
                    <td><b style={{ color: 'var(--ink)', fontWeight: 600 }}>{r.resident?.name ?? 'Former resident'}</b><div style={small}>{r.resident?.unit ?? ''}</div></td>
                    <td style={{ whiteSpace: 'normal', maxWidth: 340 }}>
                      <b style={{ color: 'var(--ink)', fontWeight: 600 }}>{r.title}</b>{r.ref && <span style={small}> · {r.ref}</span>}
                      {r.note && r.note !== r.title && <div style={small}>“{r.note}”</div>}
                    </td>
                    <td>{r.extra ? <Pill tone="warn">Visit outside schedule</Pill> : r.date ? dayLabel(r.date) : '—'}</td>
                    <td style={small}>{new Date(r.createdAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {board && !board.days.length && <div className="panel"><Empty icon={CalendarCheck} title="No visit days in the next four weeks" body="They appear here once the property manager sets the regular visit." /></div>}
      {(board?.days ?? []).map(d => (
        <div key={d.date} className="panel">
          <PanelHead icon={d.status === 'Cancelled' ? CalendarX : CalendarCheck} tone={d.status === 'Cancelled' ? 'bad' : d.status === 'Done' ? 'good' : 'acc'}
            title={`${dayLabel(d.date)}${d.date === today ? ' · today' : ''}`}
            sub={`${clock(d.start)} – ${clock(d.end)}${d.note ? ' · ' + d.note : ''}`}
            right={<Pill tone={d.status === 'Cancelled' ? 'bad' : d.status === 'Done' ? 'good' : 'acc'}>{d.status}</Pill>} />
          {!!d.checkedInAt && (
            <div style={{ margin: '0 0 12px', padding: '10px 12px', borderRadius: 10, background: d.checkedOutAt ? 'var(--panel2)' : 'var(--good-bg)', border: '1px solid var(--line)' }}>
              <b style={{ fontSize: 13 }}>{d.checkedOutAt
                ? `On site ${at(d.checkedInAt)} – ${at(d.checkedOutAt)} · ${span(d.checkedInAt, d.checkedOutAt)}`
                : `The manager is on site — checked in at ${at(d.checkedInAt)}`}</b>
              {!!placeLine(d) && <div style={{ ...small, marginTop: 2 }}><MapPin size={12} style={{ verticalAlign: -1 }} /> {placeLine(d)}</div>}
              {!!d.report && <div style={{ fontSize: 13, color: 'var(--ink2)', marginTop: 4, whiteSpace: 'pre-wrap' }}>{d.report}</div>}
            </div>
          )}
          {d.items.length ? (
            <div className="a-tbl-wrap" style={{ boxShadow: 'none' }}>
              <table className="a-tbl compact">
                <thead><tr><th>Time</th><th>Task · location</th><th>Type</th><th>Status</th></tr></thead>
                <tbody>
                  {d.items.map(i => (
                    <tr key={i.id}>
                      <td className="num">{i.time ? clock(i.time) : '—'}</td>
                      <td style={{ whiteSpace: 'normal' }}>
                        <b style={{ color: 'var(--ink)', fontWeight: 600, textDecoration: i.status === 'Done' ? 'line-through' : 'none' }}>{i.title}</b>{i.ref && <span style={small}> · {i.ref}</span>}
                        <div style={small}>{[i.resident && `${i.resident.name}${i.resident.unit ? ' · ' + i.resident.unit : ''}`, i.location].filter(Boolean).join(' · ')}</div>
                      </td>
                      <td>{i.kind === 'Request' ? 'Resident request' : i.kind}</td>
                      <td><Pill tone={i.status === 'Done' ? 'good' : i.status === 'Follow-up' ? 'warn' : 'acc'}>{i.status}</Pill></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <div style={small}>Nothing on the agenda yet.</div>}
        </div>
      ))}
    </>
  );
}
