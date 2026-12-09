import { Plus, X } from 'lucide-react';
import { useState } from 'react';
import { num } from '../data/portal';
import { addPlots } from '../lib/live';

/* Setting up a society's homes in one go, with a mix of types:
   - a tower floor by floor, where each position on the floor has its own type and size (01 = 3BHK, 02 = 2BHK…),
     and floors with a different layout are added as another floor range;
   - numbered plots, as ranges of numbers, each range with its own type and size.
   Codes and labels match the society console's "Add flats" (T1-1104 · "Tower 1, Flat 1104"; P-001 · "Phase 1, Plot 1"),
   so a home added from either console is the same home, and one that already exists is skipped. */

const TYPES = ['', '1BHK', '2BHK', '3BHK', '4BHK', '5BHK', 'Studio', 'Penthouse', 'Villa', 'Plot', 'Shop'];
const MAX = 2000; // the most the server takes in one request
const MAX_PER_FLOOR = 24;
const int = v => Number(String(v).replace(/\D/g, '')) || 0;
const digits = v => String(v).replace(/\D/g, '');

const layoutOf = (n, from = []) => Array.from({ length: n }, (_, i) => from[i] ?? from[from.length - 1] ?? { type: '', area: '' });
const newFloors = (floorFrom, floorTo, per, layout) => ({ floorFrom: String(floorFrom), floorTo: String(floorTo), perFloor: String(per), layout: layoutOf(per, layout) });

function TypeSelect({ value, onChange, label, action }) {
  // as an action ("apply to all"), the empty first choice is a prompt; otherwise it means the type isn't known yet
  return (
    <select className="in" value={value} onChange={e => onChange(e.target.value)} aria-label={label}>
      {action && <option value="" disabled>Apply to all…</option>}
      {(action ? TYPES.filter(Boolean) : TYPES).map(t => <option key={t} value={t}>{t || 'Not set'}</option>)}
    </select>
  );
}

export function SetUpUnits({ a, onDone }) {
  const apartment = a.type === 'Apartment' || a.type === 'Mixed';
  const left = Math.max(1, a.plots - a.homes.length);
  const [mode, setMode] = useState(apartment ? 'tower' : 'plots');
  const [name, setName] = useState('');
  const [prefix, setPrefix] = useState(apartment ? '' : 'P');
  const [floors, setFloors] = useState([newFloors(1, 10, 4, [])]);
  const [ranges, setRanges] = useState([{ from: String(a.homes.length + 1), to: String(a.homes.length + left), type: apartment ? '' : 'Plot', area: '' }]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);

  /* ---- tower: floor ranges, each with a type per position on the floor ---- */
  const setFloor = (i, patch) => setFloors(fs => fs.map((f, j) => {
    if (j !== i) return f;
    const next = { ...f, ...patch };
    if ('perFloor' in patch) next.layout = layoutOf(Math.min(MAX_PER_FLOOR, int(patch.perFloor)), f.layout);
    return next;
  }));
  const setSpot = (i, k, patch) => setFloors(fs => fs.map((f, j) => (j !== i ? f : { ...f, layout: f.layout.map((s, m) => (m === k ? { ...s, ...patch } : s)) })));
  const setAllSpots = (i, type) => setFloors(fs => fs.map((f, j) => (j !== i ? f : { ...f, layout: f.layout.map(s => ({ ...s, type })) })));
  const addFloors = () => setFloors(fs => {
    const last = fs[fs.length - 1];
    const start = int(last.floorTo) + 1;
    return [...fs, newFloors(start, start, int(last.perFloor) || 4, last.layout)];
  });

  /* ---- plots: number ranges, each with one type and size ---- */
  const setRange = (i, patch) => setRanges(rs => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const addRange = () => setRanges(rs => {
    const last = rs[rs.length - 1];
    const start = int(last.to) + 1;
    return [...rs, { from: String(start), to: String(start + Math.max(0, int(last.to) - int(last.from))), type: last.type, area: last.area }];
  });

  /* ---- the list that will be sent, worked out as you type ---- */
  const block = name.trim(), code = prefix.trim().toUpperCase();
  const list = [];
  let tooMany = false;
  if (block && code) {
    if (mode === 'tower') {
      for (const f of floors) {
        const lo = int(f.floorFrom), hi = int(f.floorTo);
        if (f.floorFrom === '' || f.floorTo === '' || hi < lo) continue;
        for (let floor = lo; floor <= hi && !tooMany; floor++) {
          f.layout.forEach((s, k) => {
            if (list.length >= MAX) { tooMany = true; return; }
            const no = `${floor}${String(k + 1).padStart(2, '0')}`;
            list.push({ code: `${code}-${no}`, tower: block, label: `${block}, Flat ${no}`, flatType: s.type, area: int(s.area), occupancy: 'Vacant' });
          });
        }
      }
    } else {
      const width = Math.max(3, ...ranges.map(r => digits(r.to).length));
      for (const r of ranges) {
        const lo = int(r.from), hi = int(r.to);
        if (!lo || hi < lo) continue;
        for (let n = lo; n <= hi; n++) {
          if (list.length >= MAX) { tooMany = true; break; }
          list.push({ code: `${code}-${String(n).padStart(width, '0')}`, tower: block, label: `${block}, Plot ${n}`, flatType: r.type, area: int(r.area), occupancy: 'Vacant' });
        }
      }
    }
  }
  const seen = new Set();
  const overlap = list.some(u => (seen.has(u.code) ? true : (seen.add(u.code), false)));
  const have = new Set(a.homes.map(h => String(h.code).toUpperCase()));
  const dupes = list.filter(u => have.has(u.code)).length;
  const fresh = list.length - dupes;
  const mix = Object.entries(list.filter(u => !have.has(u.code)).reduce((m, u) => ({ ...m, [u.flatType || 'Type not set']: (m[u.flatType || 'Type not set'] ?? 0) + 1 }), {}));
  const over = a.homes.length + fresh - a.plots;
  const noun = mode === 'tower' ? 'flat' : 'plot';
  const ready = fresh > 0 && !overlap && !tooMany;

  const submit = async e => {
    e.preventDefault();
    if (!ready || busy) return;
    setBusy(true); setMsg(null);
    try {
      const r = await addPlots(a.id, list);
      setMsg({ ok: true, text: `${num(r.added)} added${r.skipped ? ` · ${num(r.skipped)} already existed and kept their type` : ''}.` });
      await onDone();
    } catch (err) {
      setMsg({ ok: false, text: err?.message || 'That didn’t go through.' });
    } finally { setBusy(false); }
  };

  return (
    <form onSubmit={submit} className="units-form">
      <div className="filters" style={{ marginBottom: 0 }}>
        {[['tower', 'A tower, floor by floor'], ['plots', 'Numbered plots or villas']].map(([k, l]) => (
          <button key={k} type="button" className={mode === k ? 'on' : ''} onClick={() => { setMode(k); setMsg(null); if (!prefix.trim()) setPrefix(k === 'plots' ? 'P' : ''); }}>{l}</button>
        ))}
      </div>

      <div className="units-head">
        <label className="fl">{mode === 'tower' ? 'Tower or block' : 'Block or phase'}<input className="in" value={name} onChange={e => setName(e.target.value)} maxLength={40} placeholder={mode === 'tower' ? 'Tower A' : 'Phase 1'} /></label>
        <label className="fl">Short code<input className="in" value={prefix} onChange={e => setPrefix(e.target.value.replace(/[^A-Za-z0-9]/g, ''))} maxLength={8} placeholder={mode === 'tower' ? 'A' : 'P'} /></label>
      </div>

      {mode === 'tower' ? (
        <>
          {floors.map((f, i) => (
            <div key={i} className="units-group">
              <div className="units-row">
                <label className="fl">From floor<input className="in num" inputMode="numeric" value={f.floorFrom} onChange={e => setFloor(i, { floorFrom: digits(e.target.value) })} /></label>
                <label className="fl">To floor<input className="in num" inputMode="numeric" value={f.floorTo} onChange={e => setFloor(i, { floorTo: digits(e.target.value) })} /></label>
                <label className="fl">Flats on each floor<input className="in num" inputMode="numeric" value={f.perFloor} onChange={e => setFloor(i, { perFloor: digits(e.target.value).slice(0, 2) })} /></label>
                <label className="fl">Same type for all<TypeSelect value="" action label="Set every flat on these floors to one type" onChange={t => setAllSpots(i, t)} /></label>
                {floors.length > 1 && <button type="button" className="icon-act units-x" onClick={() => setFloors(fs => fs.filter((_, j) => j !== i))} aria-label="Remove these floors"><X size={14} /></button>}
              </div>
              {f.layout.length > 0 && (
                <>
                  <div className="units-cap">Each flat’s type on {f.floorFrom === f.floorTo ? `floor ${f.floorFrom || '…'}` : `floors ${f.floorFrom || '…'} to ${f.floorTo || '…'}`}{code ? ` — e.g. ${code}-${f.floorFrom || 1}01` : ''}</div>
                  <div className="units-spots">
                    {f.layout.map((s, k) => (
                      <div key={k} className={'units-spot' + (s.type ? ' set' : '')}>
                        <b className="num">Flat {String(k + 1).padStart(2, '0')}</b>
                        <TypeSelect value={s.type} label={`Type of flat ${k + 1}`} onChange={t => setSpot(i, k, { type: t })} />
                        <span className="units-area"><input className="in num" inputMode="numeric" value={s.area} onChange={e => setSpot(i, k, { area: digits(e.target.value).slice(0, 6) })} placeholder="Area" aria-label={`Area of flat ${k + 1} in square feet`} /><i>sq ft</i></span>
                      </div>
                    ))}
                  </div>
                </>
              )}
              {int(f.perFloor) > MAX_PER_FLOOR && <div className="units-warn">At most {MAX_PER_FLOOR} flats on a floor.</div>}
            </div>
          ))}
          <button type="button" className="btn ghost sm" onClick={addFloors}><Plus size={14} /> Floors with a different layout</button>
        </>
      ) : (
        <>
          <div className="units-group">
            {ranges.map((r, i) => (
              <div key={i} className="units-row">
                <label className="fl">From number<input className="in num" inputMode="numeric" value={r.from} onChange={e => setRange(i, { from: digits(e.target.value) })} /></label>
                <label className="fl">To number<input className="in num" inputMode="numeric" value={r.to} onChange={e => setRange(i, { to: digits(e.target.value) })} /></label>
                <label className="fl">Type<TypeSelect value={r.type} label="Type" onChange={t => setRange(i, { type: t })} /></label>
                <label className="fl">Area (sq ft)<input className="in num" inputMode="numeric" value={r.area} onChange={e => setRange(i, { area: digits(e.target.value).slice(0, 6) })} placeholder="Optional" /></label>
                {ranges.length > 1 && <button type="button" className="icon-act units-x" onClick={() => setRanges(rs => rs.filter((_, j) => j !== i))} aria-label="Remove this range"><X size={14} /></button>}
              </div>
            ))}
          </div>
          <button type="button" className="btn ghost sm" onClick={addRange}><Plus size={14} /> Another range with a different type</button>
        </>
      )}

      <div className="units-foot">
        <button className="btn" type="submit" disabled={!ready || busy}>{busy ? 'Adding…' : fresh > 0 ? `Add ${num(fresh)} ${noun}${fresh === 1 ? '' : 's'}` : `Add ${noun}s`}</button>
        <div className="units-sum" role="status">
          {msg ? <span style={{ color: msg.ok ? 'var(--good)' : 'var(--bad)' }}>{msg.text}</span>
            : !block || !code ? <span>Name the {mode === 'tower' ? 'tower' : 'block'} and give it a short code.</span>
            : overlap ? <span className="bad">Two of the {mode === 'tower' ? 'floor ranges' : 'number ranges'} overlap — check the numbers.</span>
            : tooMany ? <span className="bad">More than {num(MAX)} at once — add the rest in a second go.</span>
            : !list.length ? <span>Choose the {mode === 'tower' ? 'floors' : 'range of numbers'}.</span>
            : <>
                <span><b>{num(fresh)} to add</b> · {list[0].code} to {list[list.length - 1].code}</span>
                {mix.length > 0 && <span className="units-mix">{mix.map(([t, n]) => <i key={t}>{num(n)} × {t}</i>)}</span>}
                {dupes > 0 && <span>{num(dupes)} already exist and are skipped — they keep their current type.</span>}
                {over > 0 && <span className="warn">That is {num(over)} more than the {num(a.plots)} contracted.</span>}
              </>}
        </div>
      </div>
    </form>
  );
}
