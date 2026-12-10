import { Camera } from '@phosphor-icons/react';
import { useEffect, useMemo, useState } from 'react';
import { upload } from '../lib/api';
import { useWs } from '../auth/Workspace';
import { invalidate, useData } from '../lib/cache';
import { CATEGORIES, flatsOf, logIssue, type Category, type Ticket } from '../lib/vpm';
import { attempt, Modal } from './ui';

/** which society a new thing goes to: the one being looked at, or a choice when looking at all of them */
export function SocietyField({ value, onChange }: { value: string; onChange: (aid: string) => void }) {
  const { societies } = useWs();
  if (societies.length < 2) return null;
  return (
    <label className="field"><span>Society</span>
      <select className="select" value={value} onChange={e => onChange(e.target.value)}>
        {societies.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
      </select>
    </label>
  );
}
export function useDefaultAid() {
  const { scope, societies } = useWs();
  return (scope.length === 1 ? scope[0]?.id : societies[0]?.id) ?? '';
}

/** log a request: something found on site, or something a resident said on the phone */
export function NewRequest({ onClose, onDone, preset }: { onClose: () => void; onDone: (aid: string, ref: string) => void; preset?: { aid?: string; title?: string; details?: string; unitId?: string; reporterId?: string } }) {
  const first = useDefaultAid();
  const [aid, setAid] = useState(preset?.aid ?? first);
  const [title, setTitle] = useState(preset?.title ?? '');
  const [details, setDetails] = useState(preset?.details ?? '');
  const [category, setCategory] = useState<Category>('General maintenance');
  const [location, setLocation] = useState('');
  const [priority, setPriority] = useState<Ticket['priority']>('Medium');
  const [scope, setScope] = useState<'unit' | 'common'>(preset?.unitId ? 'unit' : 'common');
  const [unitId, setUnitId] = useState(preset?.unitId ?? '');
  const [photo, setPhoto] = useState<File | null>(null);
  const preview = useMemo(() => (photo ? URL.createObjectURL(photo) : ''), [photo]);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);
  const [busy, setBusy] = useState(false);
  const flats = useData(aid && scope === 'unit' ? `flats:${aid}` : null, () => flatsOf(aid));
  const ok = title.trim().length >= 3 && location.trim().length >= 2 && (scope === 'common' || unitId);
  const save = async () => {
    setBusy(true);
    let made: Ticket | null = null;
    const done = await attempt(async () => {
      const photoUrl = photo ? await upload(photo) : undefined;
      made = await logIssue(aid, {
        photoUrl,
        title: title.trim(), details: details.trim() || undefined, category, location: location.trim(), priority, scope,
        unitId: scope === 'unit' ? unitId : undefined, reporterId: preset?.reporterId,
      });
    }, 'Request logged');
    setBusy(false);
    if (done && made) { invalidate('issues', 'me'); onDone(aid, (made as Ticket).ref); }
  };
  return (
    <Modal title="Log a request" onClose={onClose} wide
      footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={!ok || busy} onClick={() => void save()}>{busy ? 'Saving…' : 'Log request'}</button></>}>
      <div className="form">
        <SocietyField value={aid} onChange={a => { setAid(a); setUnitId(''); }} />
        <label className="field"><span>What’s wrong</span><input className="input" autoFocus value={title} onChange={e => setTitle(e.target.value)} maxLength={120} placeholder="e.g. Lift not working in Tower 2" /></label>
        <label className="field"><span>Details (optional)</span><textarea className="input" value={details} onChange={e => setDetails(e.target.value)} maxLength={1000} /></label>
        <div className="two">
          <label className="field"><span>Category</span><select className="select" value={category} onChange={e => setCategory(e.target.value as Category)}>{CATEGORIES.map(c => <option key={c}>{c}</option>)}</select></label>
          <label className="field"><span>Priority</span><select className="select" value={priority} onChange={e => setPriority(e.target.value as Ticket['priority'])}>{['Low', 'Medium', 'High', 'Emergency'].map(p => <option key={p}>{p}</option>)}</select></label>
        </div>
        <div className="field"><span>Where</span>
          <div className="seg" style={{ width: 'fit-content' }}>
            <button className={scope === 'common' ? 'on' : ''} onClick={() => setScope('common')}>Common area</button>
            <button className={scope === 'unit' ? 'on' : ''} onClick={() => setScope('unit')}>Inside a flat</button>
          </div>
        </div>
        <div className="two">
          {scope === 'unit' && (
            <label className="field"><span>Flat</span>
              <select className="select" value={unitId} onChange={e => setUnitId(e.target.value)}>
                <option value="">{flats.data ? 'Choose a flat' : 'Loading…'}</option>
                {flats.data?.map(f => <option key={f.id} value={f.id}>{f.code}</option>)}
              </select>
            </label>
          )}
          <label className="field"><span>Exact spot</span><input className="input" value={location} onChange={e => setLocation(e.target.value)} maxLength={120} placeholder={scope === 'unit' ? 'e.g. Kitchen' : 'e.g. Tower 2 lobby'} /></label>
        </div>
        <div className="field"><span>Photo (optional)</span>
          <div className="row">
            {preview && <img src={preview} alt="" style={{ width: 64, height: 64, objectFit: 'cover', borderRadius: 8 }} />}
            <label className="btn sm"><Camera size={15} />{photo ? 'Change photo' : 'Attach a photo'}<input type="file" accept="image/*" hidden onChange={e => { setPhoto(e.target.files?.[0] ?? null); e.target.value = ''; }} /></label>
            {photo && <button className="btn sm ghost" onClick={() => setPhoto(null)}>Remove</button>}
          </div>
        </div>
      </div>
    </Modal>
  );
}
