import { AlertTriangle, HelpCircle, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

/* "Are you sure?" before a one-click change, in place of the browser's confirm box.
   One host is mounted at the root; anywhere in the console asks and awaits the answer:

     if (!(await ask('Suspend Prestige Lakeside?\nResidents and staff lose access until it is reactivated.', { confirm: 'Suspend', danger: true }))) return;

   The first line is the question; anything after a line break is the explanation.
   Escape, the close button or a click outside backs out. Questions asked while one is open wait their turn. */

let push = null;
const queue = [];

/** yes or no. danger: a destructive or rejecting action — the confirm button turns red. */
export function ask(message, { confirm = 'Confirm', cancel = 'Cancel', danger = false } = {}) {
  return new Promise(settle => {
    const text = String(message).trim();
    const nl = text.indexOf('\n');
    const p = { title: nl > 0 ? text.slice(0, nl).trim() : text, body: nl > 0 ? text.slice(nl + 1).trim() : '', confirm, cancel, danger, settle };
    if (push) push(p); else queue.push(p);
  });
}

export function AskHost() {
  const [waiting, setWaiting] = useState(() => queue.splice(0));
  useEffect(() => {
    push = p => setWaiting(w => [...w, p]);
    return () => { push = null; };
  }, []);
  const cur = waiting[0];
  if (!cur) return null;
  const done = yes => { cur.settle(yes); setWaiting(w => w.slice(1)); };
  return <Box key={waiting.length + cur.title} d={cur} done={done} />;
}

function Box({ d, done }) {
  const ok = useRef(null);
  const box = useRef(null);
  useEffect(() => {
    const back = document.activeElement;
    ok.current?.focus();
    const key = e => {
      if (e.key === 'Escape') { e.stopPropagation(); done(false); }
      // keep Tab inside the dialog
      if (e.key === 'Tab' && box.current) {
        const all = [...box.current.querySelectorAll('button')];
        const a = all[0], z = all[all.length - 1];
        if (e.shiftKey && document.activeElement === a) { e.preventDefault(); z?.focus(); }
        else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a?.focus(); }
      }
    };
    document.addEventListener('keydown', key, true);
    return () => { document.removeEventListener('keydown', key, true); back?.focus?.(); };
  }, [done]);
  return (
    <>
      <div className="veil show ask-veil" onClick={() => done(false)} />
      <div className="modal open ask" onMouseDown={e => { if (e.target === e.currentTarget) done(false); }}>
        <div ref={box} className="mbox" role="alertdialog" aria-modal="true" aria-labelledby="ask-t" aria-describedby={d.body ? 'ask-b' : undefined}>
          <button className="mclose" onClick={() => done(false)} aria-label="Close"><X size={18} /></button>
          <div className="ask-h">
            <span className={'ask-ic' + (d.danger ? ' bad' : '')}>{d.danger ? <AlertTriangle size={19} /> : <HelpCircle size={19} />}</span>
            <h2 id="ask-t">{d.title}</h2>
          </div>
          {d.body && <p id="ask-b" className="ask-b">{d.body}</p>}
          <div className="ask-act">
            <button className="btn ghost" onClick={() => done(false)}>{d.cancel}</button>
            <button ref={ok} className={'btn' + (d.danger ? ' danger' : ' primary')} onClick={() => done(true)}>{d.confirm}</button>
          </div>
        </div>
      </div>
    </>
  );
}
