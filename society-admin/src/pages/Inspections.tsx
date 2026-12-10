import { ArrowLeft, ClipboardText, DownloadSimple, Printer } from '@phosphor-icons/react';
import { TableCard } from '../components/TableCard';
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';
import { useToast } from '../components/toast-context';
import { Empty, PageHead, Pill, Stat } from '../components/ui';
import { accessToken, api, ApiError, API_URL, LIVE } from '../lib/api';
import { association } from '../lib/live';

/* Inspections, read-only: the property manager walks a flat or the common areas through a checklist in their app —
   ratings, notes and photos, findings written from them, the report shared with the flat and work orders raised from
   what was found. The society office follows it here: every inspection, its report to print or download, and the
   work orders. Connected mode only. */

const A = () => `/v1/admin/${association()}`;
type Counts = { total: number; rated: number; Good: number; Fair: number; Poor: number; Damaged: number; Missing: number; findings: number; critical: number; high: number; workOrders: number };
type Head = { id: string; ref: string; type: string; template: string; scope: 'unit' | 'common'; where: string; unit: string | null; status: 'In progress' | 'Submitted'; inspector: string; startedAt: string; submittedAt: string | null;
  counts: Counts; shareOwner: boolean; shareTenant: boolean; ack: { name: string; role: string; note: string; at: string } | null };
type Item = { id: string; item: string; photoRequired: boolean; condition: string | null; note: string; photos: string[]; checkedAt: string | null; finding: string; severity: string | null; recommendation: string | null; category: string | null;
  findingBy: 'ai' | 'rules' | null; workOrder: { ref: string; status: string; vendor: string | null; costEstimate: number | null; approval: string } | null };
type Full = Head & { summary: string; summaryBy: 'ai' | 'rules' | null; sections: { name: string; items: Item[] }[]; missing: string[];
  comparison: { ref: string; date: string; worse: number; better: number; changes: { section: string; item: string; before: string; after: string; worse: boolean; beforePhoto: string | null; afterPhoto: string | null }[] } | null };
const COND_TONE: Record<string, 'good' | 'warn' | 'bad' | 'acc' | 'dim'> = { Good: 'good', Fair: 'warn', Poor: 'bad', Damaged: 'bad', Missing: 'bad' };
const SEV_TONE: Record<string, 'good' | 'warn' | 'bad' | 'acc' | 'dim'> = { Low: 'dim', Medium: 'warn', High: 'bad', Critical: 'bad' };
const small = { fontSize: 12, color: 'var(--ink3)' } as const;
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—');
const thumb = { width: 64, height: 64, objectFit: 'cover', borderRadius: 8, border: '1px solid var(--line)' } as const;

export function Inspections() {
  const toast = useToast();
  const [list, setList] = useState<Head[]>([]);
  const [open, setOpen] = useState<Full | null>(null);

  const fail = useCallback((e: unknown) => toast(e instanceof ApiError ? e.message : 'That didn’t go through.', undefined, 'warn'), [toast]);
  const load = useCallback(() => { if (LIVE) api<Head[]>('GET', `${A()}/inspections`).then(setList).catch(fail); }, [fail]);
  useEffect(() => { load(); }, [load]);

  if (!LIVE) {
    return (
      <>
        <PageHead title="Inspections" sub="Checklists, photos, findings and reports." />
        <Empty icon={ClipboardText} title="Connect the console to the API" body="Inspections are kept on the server. Set VITE_API_URL to use them." />
      </>
    );
  }

  const show = (id: string) => api<Full>('GET', `${A()}/inspections/${id}`).then(setOpen).catch(fail);
  const download = async () => {
    if (!open) return;
    try {
      const res = await fetch(`${API_URL}${A()}/inspections/${open.id}/report.csv`, { headers: { authorization: 'Bearer ' + accessToken() } });
      if (!res.ok) throw new Error();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(await res.blob()); a.download = `${open.ref}.csv`; a.click();
      URL.revokeObjectURL(a.href);
    } catch { toast('The download didn’t start', 'Try again.', 'warn'); }
  };
  /* ---------- one inspection ---------- */
  if (open) {
    const done = open.status === 'Submitted';
    const findings = open.sections.flatMap(s => s.items.filter(i => i.finding && i.severity).map(i => ({ ...i, section: s.name })));
    return (
      <>
        <div className="toolbar no-print" style={{ gap: 8 }}>
          <button className="a-btn ghost" onClick={() => { setOpen(null); load(); }}><ArrowLeft size={15} />All inspections</button>
          <span style={{ flex: 1 }} />
          {done && <button className="a-btn ghost" onClick={() => window.print()}><Printer size={15} />Print / save as PDF</button>}
          {done && <button className="a-btn ghost" onClick={download}><DownloadSimple size={15} />Spreadsheet</button>}
        </div>
        <div className="card" style={{ marginBottom: 12 }}>
          <div style={{ display: 'flex', gap: 10, alignItems: 'baseline', flexWrap: 'wrap' }}>
            <h2 style={{ fontSize: 19, fontWeight: 800 }}>{open.ref} · {open.type} inspection</h2><Pill tone={done ? 'good' : 'acc'}>{open.status}</Pill>
          </div>
          <div style={{ fontSize: 13.5, marginTop: 4 }}>{open.where} · {open.template} · Inspector: {open.inspector}</div>
          <div style={small}>Started {when(open.startedAt)}{done ? ` · Submitted ${when(open.submittedAt)}` : ''} · {open.counts.rated} of {open.counts.total} items rated</div>
          {done && (
            <>
              <p style={{ fontSize: 14, lineHeight: 1.55, margin: '12px 0 4px' }}>{open.summary}</p>
              <div style={small}>{open.summaryBy === 'ai' ? 'Summary and findings written by the AI model from the photos, ratings and notes.' : 'Summary and findings written by the built-in rules from the ratings and notes.'}</div>
              <div className="stats" style={{ marginTop: 12, marginBottom: 0 }}>
                <Stat label="Good" value={open.counts.Good} tone="good" /><Stat label="Fair" value={open.counts.Fair} tone={open.counts.Fair ? 'warn' : undefined} />
                <Stat label="Poor / damaged / missing" value={open.counts.Poor + open.counts.Damaged + open.counts.Missing} tone={open.counts.Poor + open.counts.Damaged + open.counts.Missing ? 'bad' : undefined} />
                <Stat label="Findings" value={open.counts.findings} /><Stat label="Work orders" value={open.counts.workOrders} />
              </div>
              {open.ack && <div style={{ fontSize: 13.5, marginTop: 10 }}><Pill tone="good">Acknowledged</Pill> {open.ack.name} ({open.ack.role}) · {when(open.ack.at)}{open.ack.note ? ` · “${open.ack.note}”` : ''}</div>}
            </>
          )}
        </div>

        {!done && open.missing.length > 0 && (
          <div className="card no-print" style={{ marginBottom: 12, borderColor: 'var(--warn)' }}>
            <b>In progress — {open.missing.length} thing{open.missing.length === 1 ? '' : 's'} still to be done by the property manager before it can be submitted</b>
            <ul style={{ margin: '6px 0 0 18px', fontSize: 13 }}>{open.missing.slice(0, 8).map(m => <li key={m}>{m}</li>)}{open.missing.length > 8 && <li>…and {open.missing.length - 8} more</li>}</ul>
          </div>
        )}

        {done && open.scope === 'unit' && (
          <div className="card no-print" style={{ marginBottom: 12, display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <b>Shared in the app</b>
            {open.shareOwner || open.shareTenant
              ? <span style={{ fontSize: 13.5 }}>{[open.shareOwner && 'with the flat’s owner', open.shareTenant && 'with the tenant and family'].filter(Boolean).join(' and ')}</span>
              : <span style={{ fontSize: 13.5 }}>Not shared yet</span>}
            <span style={small}>The property manager shares reports from their app.</span>
          </div>
        )}

        {done && open.comparison && (
          <div className="card" style={{ marginBottom: 12 }}>
            <b>Compared with the move-in inspection {open.comparison.ref}</b>
            <div style={small}>{new Date(open.comparison.date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })} · {open.comparison.worse} item{open.comparison.worse === 1 ? '' : 's'} worse, {open.comparison.better} better</div>
            {open.comparison.changes.length > 0 && (
              <div className="a-tbl-wrap" style={{ marginTop: 8 }}><table className="a-tbl"><thead><tr><th>Where</th><th>Item</th><th>At move-in</th><th>Now</th><th>Photos</th></tr></thead>
                <tbody>{open.comparison.changes.map((c, i) => (
                  <tr key={i}><td>{c.section}</td><td className="cell-t">{c.item}</td><td><Pill tone={COND_TONE[c.before] ?? 'dim'}>{c.before}</Pill></td><td><Pill tone={COND_TONE[c.after] ?? 'dim'}>{c.after}</Pill></td>
                    <td><div style={{ display: 'flex', gap: 6 }}>{c.beforePhoto && <a href={c.beforePhoto} target="_blank" rel="noreferrer"><img src={c.beforePhoto} alt="At move-in" style={{ ...thumb, width: 44, height: 44 }} /></a>}{c.afterPhoto && <a href={c.afterPhoto} target="_blank" rel="noreferrer"><img src={c.afterPhoto} alt="Now" style={{ ...thumb, width: 44, height: 44 }} /></a>}</div></td></tr>
                ))}</tbody></table></div>
            )}
          </div>
        )}

        {done && findings.length > 0 && (
          <div className="card" style={{ marginBottom: 12 }}>
            <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
              <b>Findings</b><span style={small}>{findings.some(f => !f.workOrder) ? 'The property manager raises work orders for these from the app.' : 'Every finding has a work order.'}</span>
            </div>
            <div className="a-tbl-wrap" style={{ marginTop: 8 }}><table className="a-tbl"><thead><tr><th>Where</th><th>Finding</th><th>Severity</th><th>Do</th><th>Trade</th><th>Work order</th></tr></thead>
              <tbody>{findings.map(f => (
                <tr key={f.id}>
                  <td><div className="cell-t">{f.item}</div><div className="cell-m">{f.section}</div></td>
                  <td style={{ maxWidth: 340 }}>{f.finding}<div className="cell-m">{f.findingBy === 'ai' ? 'AI, from the photos' : 'From the rating'}</div></td>
                  <td><Pill tone={SEV_TONE[f.severity ?? ''] ?? 'dim'}>{f.severity}</Pill></td><td>{f.recommendation}</td><td>{f.category}</td>
                  <td>{f.workOrder ? <><Link to={'/issues?q=' + f.workOrder.ref} className="cell-t">{f.workOrder.ref}</Link><div className="cell-m">{f.workOrder.status}{f.workOrder.vendor ? ' · ' + f.workOrder.vendor : ''}{f.workOrder.approval === 'pending' ? ' · estimate awaiting approval' : ''}</div></>
                    : '—'}</td>
                </tr>
              ))}</tbody></table></div>
          </div>
        )}

        {open.sections.map(sec => (
          <div key={sec.name} className="card" style={{ marginBottom: 12 }}>
            <b style={{ fontSize: 15 }}>{sec.name}</b>
            {sec.items.map(it => (
              <div key={it.id} style={{ borderTop: '1px solid var(--line)', padding: '10px 0', display: 'grid', gap: 6 }}>
                <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
                  <b style={{ fontSize: 13.5, minWidth: 150 }}>{it.item}</b>
                  {it.photoRequired && !done && <span style={small}>photo required</span>}
                  <Pill tone={COND_TONE[it.condition ?? ''] ?? 'dim'}>{it.condition ?? (done ? 'Not rated' : 'Not rated yet')}</Pill>
                  <span style={{ flex: 1 }} />
                  {it.checkedAt && <span style={small}>{when(it.checkedAt)}</span>}
                </div>
                {it.note && <div style={{ fontSize: 13 }}>{it.note}</div>}
                {it.photos.length > 0 && (
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                    {it.photos.map(p => (
                      <span key={p} style={{ position: 'relative' }}>
                        <a href={p} target="_blank" rel="noreferrer"><img src={p} alt={`${it.item} in ${sec.name}`} style={thumb} /></a>
                      </span>
                    ))}
                  </div>
                )}
                {!done && it.finding && <div style={{ fontSize: 13, color: 'var(--ink2)' }}><Pill tone={SEV_TONE[it.severity ?? ''] ?? 'dim'}>{it.severity}</Pill> {it.finding} · {it.recommendation}</div>}
              </div>
            ))}
          </div>
        ))}

      </>
    );
  }

  /* ---------- the list ---------- */
  return (
    <>
      <PageHead title="Inspections" sub="Your property manager walks a flat or the common areas through a checklist in their app. Ratings, notes and photos become a standard report; anything wrong becomes a work order with the evidence attached. Follow every inspection here." />
      <div className="stats">
        <Stat icon={ClipboardText} label="Inspections" value={list.length} />
        <Stat label="In progress" value={list.filter(l => l.status === 'In progress').length} tone={list.some(l => l.status === 'In progress') ? 'acc' : undefined} />
        <Stat label="Findings without a work order" value={list.reduce((n, l) => n + Math.max(0, l.counts.findings - l.counts.workOrders), 0)} tone={list.some(l => l.counts.findings > l.counts.workOrders) ? 'warn' : undefined} />
        <Stat label="Awaiting acknowledgement" value={list.filter(l => (l.shareOwner || l.shareTenant) && !l.ack).length} />
      </div>

      {!list.length ? <Empty icon={ClipboardText} title="No inspections yet" body="They appear here as soon as the property manager starts one in the app." /> : (
        <TableCard rows={list} noun="inspection" search={l => [l.ref, l.type, l.where, l.unit, l.inspector, l.template]} placeholder="Search by number, flat or place, or inspector"
          filters={[{ key: 'type', label: 'Type', get: l => l.type }, { key: 'status', label: 'Status', get: l => l.status, options: ['In progress', 'Submitted'] }, { key: 'who', label: 'Inspector', get: l => l.inspector }, { key: 'ack', label: 'Report', get: l => (l.ack ? 'Acknowledged' : l.shareOwner || l.shareTenant ? 'Shared, not acknowledged' : 'Not shared'), options: ['Acknowledged', 'Shared, not acknowledged', 'Not shared'] }]}
          sorts={[{ label: 'Most findings', by: l => l.counts.findings, dir: 'desc' }, { label: 'Newest', by: l => l.startedAt, dir: 'desc' }]}>{(page, sl) => (<div className="a-tbl-wrap">
          <table className="a-tbl">
            <thead><tr><th className="sl">Sl. no.</th><th>Inspection</th><th>Where</th><th>Inspector</th><th>Progress</th><th>Findings</th><th>Shared</th><th>Status</th></tr></thead>
            <tbody>{page.map((l, rowNo) => (
              <tr key={l.id}><td className="sl num">{sl(rowNo)}</td>
                <td><button className="cell-t" onClick={() => show(l.id)}>{l.ref} · {l.type}</button><div className="cell-m">{when(l.startedAt)}</div></td>
                <td>{l.where}</td><td>{l.inspector}</td>
                <td>{l.counts.rated} of {l.counts.total} rated</td>
                <td>{l.counts.findings ? <>{l.counts.findings}{l.counts.critical + l.counts.high ? <div className="cell-m">{l.counts.critical + l.counts.high} high or critical</div> : null}<div className="cell-m">{l.counts.workOrders} work order{l.counts.workOrders === 1 ? '' : 's'}</div></> : '—'}</td>
                <td>{l.ack ? <Pill tone="good">Acknowledged</Pill> : l.shareOwner || l.shareTenant ? <Pill tone="warn">Shared, not acknowledged</Pill> : '—'}</td>
                <td><Pill tone={l.status === 'Submitted' ? 'good' : 'acc'}>{l.status}</Pill></td>
              </tr>
            ))}</tbody>
          </table>
        </div>)}</TableCard>
      )}
    </>
  );
}
