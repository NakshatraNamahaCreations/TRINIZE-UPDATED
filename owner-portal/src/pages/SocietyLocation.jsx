import { ExternalLink, LoaderCircle, MapPin, Search, X } from 'lucide-react';
import { useState } from 'react';
import { ask } from '../components/Ask';
import { searchPlaces } from '../lib/geo';
import { clearSiteLocation, setSiteLocation } from '../lib/live';
import { parseLatLng } from '../lib/suggest';

/* The society's location, set by Trinize only: the property manager can check in and out of an on-site visit only
   within 100 m of it, so neither the manager (who is measured against it) nor the society office moves it. */
export function SocietyLocation({ a, onDone }) {
  const [q, setQ] = useState('');
  const [places, setPlaces] = useState(null);
  const [finding, setFinding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const set = a.lat != null && a.lng != null;
  const typed = parseLatLng(q);

  const find = async () => {
    if (finding || q.trim().length < 3 || typed) return;
    setFinding(true); setMsg(null);
    try {
      const found = await searchPlaces(q, a.city ?? '');
      setPlaces(found);
      if (!found.length) setMsg({ ok: false, text: 'No place found — try the society’s name with the area, or a nearby landmark.' });
    } catch (e) { setMsg({ ok: false, text: e?.message ?? 'The map search isn’t answering right now.' }); }
    setFinding(false);
  };
  const save = async (lat, lng, label) => {
    if (!(await ask(`Set the society’s location${label ? ' to ' + label : ''}?\nThe property manager can only check in to visits within 100 m of it.`, { confirm: 'Set location' }))) return;
    setBusy(true); setMsg(null);
    try {
      await setSiteLocation(a.id, lat, lng);
      Object.assign(a, { lat, lng });
      setQ(''); setPlaces(null);
      setMsg({ ok: true, text: `Saved${label ? ' · ' + label : ''}. The property manager checks in within 100 m of it.` });
      await onDone?.();
    } catch (e) { setMsg({ ok: false, text: e?.message ?? 'That didn’t go through.' }); }
    setBusy(false);
  };
  const remove = async () => {
    if (!(await ask('Remove the society’s location?\nThe property manager can’t check in to visits until it is set again.', { confirm: 'Remove', danger: true }))) return;
    setBusy(true); setMsg(null);
    try {
      await clearSiteLocation(a.id);
      Object.assign(a, { lat: null, lng: null });
      setMsg({ ok: true, text: 'Location removed.' });
      await onDone?.();
    } catch (e) { setMsg({ ok: false, text: e?.message ?? 'That didn’t go through.' }); }
    setBusy(false);
  };

  return (
    <div className="panel" id="location">
      <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start', flexWrap: 'wrap' }}>
        <div style={{ flex: 1, minWidth: 240 }}>
          <h3>Society location</h3>
          <div className="p-sub" style={{ marginBottom: 0 }}>
            {set ? <>The property manager can check in and out of a visit only within 100 m of this point. Only Trinize sets it — the society office and the manager see it read-only.</>
              : <>Not set — the property manager can’t check in to visits until it is. Only Trinize sets it.</>}
          </div>
        </div>
        {set && (
          <div className="geo-pin" style={{ marginTop: 2 }}><MapPin size={13} /> <span className="num">{Number(a.lat).toFixed(5)}, {Number(a.lng).toFixed(5)}</span>
            <a href={`https://www.google.com/maps?q=${a.lat},${a.lng}`} target="_blank" rel="noreferrer">Check on map <ExternalLink size={11} /></a>
          </div>
        )}
      </div>
      <div className="fl geo" style={{ marginTop: 12 }}>{set ? 'Move it to' : 'Find the society'}
        <div className="geo-row">
          <div className="geo-in">
            <Search size={15} />
            <input className="in" value={q} maxLength={200} aria-label="Society location"
              onChange={e => { setQ(e.target.value); setPlaces(null); setMsg(null); }}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); if (typed) void save(typed[0], typed[1]); else void find(); } }}
              placeholder="Society name, street or landmark — or paste “12.9716, 77.5946”" />
            {q && <button type="button" className="geo-x" onClick={() => { setQ(''); setPlaces(null); setMsg(null); }} aria-label="Clear"><X size={14} /></button>}
          </div>
          {typed
            ? <button type="button" className="btn" disabled={busy} onClick={() => save(typed[0], typed[1])}>Save these coordinates</button>
            : <button type="button" className="btn ghost" onClick={find} disabled={finding || busy || q.trim().length < 3}>{finding ? <LoaderCircle size={15} className="spin" /> : <Search size={15} />} Search</button>}
          {set && <button type="button" className="btn ghost" disabled={busy} onClick={remove}>Remove</button>}
        </div>
        {places?.length > 0 && (
          <ul className="geo-list" role="listbox" aria-label="Matching places">
            {places.map((p, i) => (
              <li key={i}><button type="button" role="option" aria-selected="false" disabled={busy} onClick={() => save(p.lat, p.lng, p.label)}>
                <MapPin size={14} /><span><b>{p.label}</b><small>{p.full}</small></span>
              </button></li>
            ))}
            <li className="geo-credit">Search by © OpenStreetMap contributors</li>
          </ul>
        )}
        {msg && <em className="geo-err" style={msg.ok ? { color: 'var(--good)' } : undefined}>{msg.text}</em>}
      </div>
    </div>
  );
}
