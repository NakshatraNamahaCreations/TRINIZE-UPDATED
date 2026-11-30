import { Books, ChatCircleText, Smiley, ThumbsDown, ThumbsUp, Warning } from '@phosphor-icons/react';
import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { TableCard } from '../components/TableCard';
import { Empty, PageHead, Pill, Stat } from '../components/ui';
import { ApiError, LIVE } from '../lib/api';
import { answerFeedbackLive, type AnswerFeedback } from '../lib/live';

/* Feedback: residents tap 👍 or 👎 under the Community Assistant's answers. This page shows how helpful the
   answers are and, above all, the ones marked unhelpful — usually a sign the assistant is missing a document.
   Ratings are shown without the resident's name. */

const DEMO: AnswerFeedback = {
  days: 30, up: 42, down: 6,
  items: [
    { id: 'd1', question: 'Can I book the clubhouse for a birthday on Sunday?', answer: 'I couldn’t find that in the approved community information, so I won’t guess. You can rephrase, or ask the society office.', source: null, rating: 'down', createdAt: new Date(Date.now() - 3 * 3600_000).toISOString() },
    { id: 'd2', question: 'What are the pool timings?', answer: 'Pool hours are 6:00–9:00 AM and 4:00–8:00 PM. The pool is closed on Mondays for cleaning.', source: 'Pool, Gym & Clubhouse Rules 2026 · page 2', rating: 'up', createdAt: new Date(Date.now() - 26 * 3600_000).toISOString() },
  ],
};

const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

export function Feedback() {
  const nav = useNavigate();
  const [days, setDays] = useState(30);
  const [show, setShow] = useState<'down' | 'up' | 'all'>('down');
  const [data, setData] = useState<AnswerFeedback | null>(LIVE ? null : DEMO);
  const [error, setError] = useState('');
  const load = useCallback(() => {
    if (!LIVE) return;
    answerFeedbackLive(undefined, days).then(d => { setData(d); setError(''); })
      .catch(e => setError(e instanceof ApiError ? e.message : 'Couldn’t load feedback. Check your connection and try again.'));
  }, [days]);
  useEffect(() => { load(); }, [load]);

  const head = (
    <PageHead title="Assistant feedback" sub="Residents rate the Community Assistant’s answers with 👍 or 👎. Ratings are shown without the resident’s name — use the unhelpful ones to find what the assistant is missing."
      actions={<button className="a-btn ghost" onClick={() => nav('/ai')}><Books size={15} />Approved knowledge</button>} />
  );
  if (!data) return <>{head}<div className="panel">{error ? <Empty icon={Warning} title="Couldn’t load" body={error} /> : <div className="d-none">Loading feedback…</div>}</div></>;

  const total = data.up + data.down;
  const helpful = total ? Math.round((data.up / total) * 100) : null;
  const rows = data.items.filter(i => show === 'all' || i.rating === show);

  return (
    <>
      {head}
      {!LIVE && <div className="flow-note" style={{ marginBottom: 14 }}>Demo figures — connect the console to the server to see your residents’ ratings.</div>}
      <div className="stats">
        <Stat icon={Smiley} label={`Helpful · ${data.days} days`} value={helpful === null ? '—' : helpful + '%'} tone={helpful === null ? undefined : helpful >= 75 ? 'good' : helpful >= 50 ? 'warn' : 'bad'} />
        <Stat icon={ThumbsUp} label="Marked helpful" value={data.up} tone="good" />
        <Stat icon={ThumbsDown} label="Marked not helpful" value={data.down} tone={data.down ? 'bad' : undefined} />
        <Stat icon={ChatCircleText} label="Ratings" value={total} />
      </div>
      <div className="toolbar">
        <div className="filters">
          <button className={show === 'down' ? 'on' : ''} onClick={() => setShow('down')}>Not helpful · {data.items.filter(i => i.rating === 'down').length}</button>
          <button className={show === 'up' ? 'on' : ''} onClick={() => setShow('up')}>Helpful · {data.items.filter(i => i.rating === 'up').length}</button>
          <button className={show === 'all' ? 'on' : ''} onClick={() => setShow('all')}>All · {data.items.length}</button>
        </div>
        <select className="a-in" style={{ marginLeft: 'auto' }} value={days} onChange={e => setDays(Number(e.target.value))} aria-label="Period">
          {[7, 30, 90].map(d => <option key={d} value={d}>Last {d} days</option>)}
        </select>
      </div>
      <TableCard rows={rows} noun="rating" search={i => [i.question, i.answer, i.source ?? '']} placeholder="Search questions and answers"
        csv={{ name: 'assistant-feedback', head: ['When', 'Rating', 'Question', 'Answer', 'Source'], row: i => [when(i.createdAt), i.rating === 'up' ? 'Helpful' : 'Not helpful', i.question, i.answer, i.source ?? ''] }}>{(page, sl) => (
        <div className="a-tbl-wrap">
          <table className="a-tbl">
            <tbody>
              <tr><th className="sl">Sl. no.</th><th>Question</th><th>The assistant’s answer</th><th>Rating</th><th>When</th></tr>
              {page.map((i, n) => (
                <tr key={i.id}>
                  <td className="sl num">{sl(n)}</td>
                  <td data-l="Question"><div className="cell-t" style={{ fontWeight: 600 }}>{i.question}</div></td>
                  <td data-l="Answer"><div className="cell-t">{i.answer}</div>{i.source ? <div className="cell-m">Source: {i.source}</div> : <div className="cell-m" style={{ color: 'var(--warn)' }}>No source — the assistant had no document for this</div>}</td>
                  <td data-l="Rating">{i.rating === 'up' ? <Pill tone="good">👍 Helpful</Pill> : <Pill tone="bad">👎 Not helpful</Pill>}</td>
                  <td data-l="When" className="num">{when(i.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!rows.length && <Empty icon={ThumbsUp} title={show === 'down' ? 'No unhelpful answers' : 'No ratings yet'} body={show === 'down' ? 'Nothing marked unhelpful in this period.' : 'Residents rate answers in the Community Assistant chat.'} />}
        </div>
      )}</TableCard>
      <div className="flow-note">An unhelpful answer with <b>no source</b> usually means the assistant had nothing approved to answer from — add the missing rule or timing under <button onClick={() => nav('/ai')} style={{ color: 'var(--acc-ink)', fontWeight: 600, textDecoration: 'underline' }}>AI controls → Approved knowledge</button>, and it can answer next time.</div>
    </>
  );
}
