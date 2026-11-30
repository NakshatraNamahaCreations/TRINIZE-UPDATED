import { NotePencil, Plus, Trash } from '@phosphor-icons/react';
import { useCallback, useEffect, useState } from 'react';
import { ApiError, LIVE } from '../lib/api';
import { confirmBox } from '../lib/dialog';
import { addTemplateLive, removeTemplateLive, saveTemplateLive, templatesLive, type ModTemplate } from '../lib/live';
import { GUIDANCE, type ModAction } from '../store/data';
import { useToast } from './toast-context';
import { Drawer, Empty } from './ui';

/* Suggestion templates: ready-made messages a moderator sends the author with a decision. The society keeps
   its own set (the server starts it with a sensible few); the Moderation page offers them in a picker, and
   AI controls and the Moderation page open the manager. */

const ACTIONS: [ModAction, string][] = [['Allowed', 'Allow'], ['Warned author', 'Warn'], ['Rewrite suggested', 'Suggest rewrite'], ['Hidden', 'Hide']];
const label = (a: ModAction) => ACTIONS.find(([k]) => k === a)?.[1] ?? a;

/** the demo console (not connected) works from the built-in guidance lines */
const DEMO: ModTemplate[] = ACTIONS.map(([a], i) => ({ id: 'demo-' + i, action: a, title: label(a), body: GUIDANCE[a], position: i }));

export function useTemplates() {
  const [list, setList] = useState<ModTemplate[] | null>(LIVE ? null : DEMO);
  const reload = useCallback(() => {
    if (LIVE) templatesLive().then(setList).catch(() => setList(l => l ?? []));
  }, []);
  useEffect(() => { reload(); }, [reload]);
  return { list: list ?? [], ready: list !== null, reload, setList };
}

/** "Use a template": picking one fills the message box; the decision's own templates come first */
export function TemplatePicker({ templates, action, onPick }: { templates: ModTemplate[]; action?: ModAction; onPick: (body: string) => void }) {
  if (!templates.length) return null;
  const mine = action ? templates.filter(t => t.action === action) : [];
  const rest = templates.filter(t => !mine.includes(t));
  return (
    <select className="a-in" value="" aria-label="Use a suggestion template" style={{ maxWidth: 260 }}
      onChange={e => { const t = templates.find(x => x.id === e.target.value); if (t) onPick(t.body); }}>
      <option value="">Use a template…</option>
      {mine.length > 0 && <optgroup label={`For “${label(action!)}”`}>{mine.map(t => <option key={t.id} value={t.id}>{t.title}</option>)}</optgroup>}
      {ACTIONS.map(([a]) => {
        const group = rest.filter(t => t.action === a);
        return group.length ? <optgroup key={a} label={label(a)}>{group.map(t => <option key={t.id} value={t.id}>{t.title}</option>)}</optgroup> : null;
      })}
    </select>
  );
}

/** add, edit and remove the society's templates */
export function TemplatesDrawer({ onClose, onChange }: { onClose: () => void; onChange?: (list: ModTemplate[]) => void }) {
  const toast = useToast();
  const { list, ready, setList } = useTemplates();
  const blank = { action: 'Rewrite suggested' as ModAction, title: '', body: '' };
  const [draft, setDraft] = useState(blank);
  const [editing, setEditing] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const ok = draft.title.trim().length >= 2 && draft.body.trim().length >= 5;
  const fail = (e: unknown) => toast(e instanceof ApiError ? e.message : 'That didn’t go through. Please try again.', undefined, 'warn');
  const keep = (next: ModTemplate[]) => { setList(next); onChange?.(next); };

  const save = async () => {
    if (!LIVE) { toast('Available when connected to the server'); return; }
    setBusy(true);
    try {
      const body = { action: draft.action, title: draft.title.trim(), body: draft.body.trim() };
      if (editing) {
        const t = await saveTemplateLive(editing, body);
        keep(list.map(x => (x.id === editing ? t : x)));
        toast('Template saved');
      } else {
        keep([...list, await addTemplateLive(body)]);
        toast('Template added', 'Moderators can pick it on the Moderation page.');
      }
      setDraft(blank); setEditing(null);
    } catch (e) { fail(e); } finally { setBusy(false); }
  };
  const remove = async (t: ModTemplate) => {
    if (!LIVE) { toast('Available when connected to the server'); return; }
    if (!(await confirmBox(`Remove the template “${t.title}”?`, { confirm: 'Remove', danger: true }))) return;
    try { await removeTemplateLive(t.id); keep(list.filter(x => x.id !== t.id)); if (editing === t.id) { setEditing(null); setDraft(blank); } toast('Template removed'); } catch (e) { fail(e); }
  };

  return (
    <Drawer label="Suggestion templates" onClose={onClose}>
      <h2 style={{ fontSize: 18, marginBottom: 4 }}>Suggestion templates</h2>
      <p style={{ fontSize: 12.5, color: 'var(--ink2)', marginBottom: 14 }}>Ready-made messages a moderator can send the author with a decision. They are offered on the Moderation page — the moderator can still edit the words before sending.</p>
      {!ready ? <div className="d-none">Loading…</div> : !list.length ? <Empty icon={NotePencil} title="No templates yet" body="Add the first one below." /> : (
        ACTIONS.map(([a, l]) => {
          const group = list.filter(t => t.action === a);
          return group.length ? (
            <div key={a} style={{ marginBottom: 12 }}>
              <div className="lbl">{l}</div>
              {group.map(t => (
                <div key={t.id} className="setrow" style={{ alignItems: 'flex-start' }}>
                  <div className="st"><b>{t.title}</b><span>{t.body}</span></div>
                  <button className="a-btn ghost sm" onClick={() => { setEditing(t.id); setDraft({ action: t.action, title: t.title, body: t.body }); }} aria-label={`Edit ${t.title}`} title="Edit"><NotePencil size={14} /></button>
                  <button className="a-btn ghost sm danger" onClick={() => remove(t)} aria-label={`Remove ${t.title}`} title="Remove"><Trash size={14} /></button>
                </div>
              ))}
            </div>
          ) : null;
        })
      )}
      <div className="reg" style={{ marginTop: 8 }}>
        <div className="lbl">{editing ? 'Edit template' : 'Add a template'}</div>
        <div className="form-grid">
          <label className="fld">Used with
            <select className="a-in" value={draft.action} onChange={e => setDraft(d => ({ ...d, action: e.target.value as ModAction }))}>
              {ACTIONS.map(([a, l]) => <option key={a} value={a}>{l}</option>)}
            </select>
          </label>
          <label className="fld">Name<input className="a-in" value={draft.title} maxLength={60} onChange={e => setDraft(d => ({ ...d, title: e.target.value }))} placeholder="e.g. Personal details" /></label>
          <label className="fld full">Message to the resident
            <textarea className="a-in" style={{ minHeight: 70 }} value={draft.body} maxLength={500} onChange={e => setDraft(d => ({ ...d, body: e.target.value }))} placeholder="Write it as the resident will read it — kind, short and specific." />
          </label>
        </div>
        <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
          <button className="a-btn" disabled={!ok || busy} onClick={save}>{editing ? 'Save template' : <><Plus size={14} />Add template</>}</button>
          {editing && <button className="a-btn ghost" onClick={() => { setEditing(null); setDraft(blank); }}>Cancel</button>}
        </div>
      </div>
    </Drawer>
  );
}
