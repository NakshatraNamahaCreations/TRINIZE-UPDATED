import { randomBytes } from 'node:crypto';
import type { FastifyPluginAsync, FastifyReply } from 'fastify';
import type { Deps } from '../app.js';
import { byToken, confirmationOut, decide } from '../lib/confirm.js';

/*
 * The page a society contact opens from the confirmation email: what Trinize has asked to do, and two buttons.
 * Opening it changes nothing (mail scanners open links); only the Confirm or Decline button does.
 * One self-contained document, no script; everything shown is escaped.
 */

const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
type Out = ReturnType<typeof confirmationOut>;

function page(nonce: string, title: string, body: string) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow"><meta name="referrer" content="no-referrer"><title>${esc(title)} · Trinize</title>
<style nonce="${nonce}">
  :root { --acc:#5B3FD9; --ink:#1B1B2A; --ink2:#5A5F73; --line:#E4E6EF; --bg:#F5F4FA; --good:#12855A; --goodBg:#E3F6EC; --bad:#C0362C; --badBg:#FDEBE9; --warnBg:#FFF2D9; --warn:#8A5300; }
  * { box-sizing:border-box } body { margin:0; background:var(--bg); color:var(--ink); font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif }
  main { max-width:560px; margin:0 auto; padding:28px 16px 48px } .brand { display:flex; align-items:center; gap:10px; font-weight:800; margin-bottom:18px }
  .logo { width:34px; height:34px; border-radius:10px; background:var(--acc); color:#fff; display:grid; place-items:center }
  .card { background:#fff; border:1px solid var(--line); border-radius:16px; padding:20px } h1 { font-size:21px; margin:0 0 6px; line-height:1.3 }
  .sub { color:var(--ink2); font-size:14.5px } ul { margin:14px 0; padding-left:20px } li { margin:4px 0 }
  .row { display:flex; gap:10px; flex-wrap:wrap; margin-top:18px } form { margin:0 }
  button { font:inherit; font-weight:700; border-radius:12px; padding:12px 20px; cursor:pointer; border:1px solid var(--line); background:#fff; color:var(--ink) }
  button.yes { background:var(--acc); border-color:var(--acc); color:#fff } button.danger { background:var(--bad); border-color:var(--bad) }
  .note { margin-top:16px; font-size:13.5px; color:var(--ink2) } .tag { display:inline-block; font-size:13px; font-weight:700; border-radius:999px; padding:3px 10px; margin-bottom:10px }
  .good { background:var(--goodBg); color:var(--good) } .bad { background:var(--badBg); color:var(--bad) } .warn { background:var(--warnBg); color:var(--warn) }
</style></head>
<body><main><div class="brand"><span class="logo">T</span>Trinize</div><div class="card">${body}</div></main></body></html>`;
}

const IST = (d: Date) => d.toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' }) + ' IST';

function ask(r: Out, token: string) {
  const danger = r.action === 'remove';
  return `<span class="tag warn">Waiting for your answer</span><h1>${esc(r.title)}</h1>
<div class="sub">${esc(r.requestedBy)} at Trinize asked for this on ${esc(IST(r.createdAt))}${r.action === 'onboard' ? '' : ` for <b>${esc(r.society)}</b>`}.</div>
<ul>${r.summary.map(s => `<li>${esc(s)}</li>`).join('')}</ul>
${danger ? '<div class="tag bad">This deletes the society’s records for good. It cannot be undone.</div>' : ''}
<div class="row">
  <form method="post" action="/v1/confirm/${esc(token)}/yes"><button class="yes${danger ? ' danger' : ''}" type="submit">${danger ? 'Yes, remove it' : 'Confirm'}</button></form>
  <form method="post" action="/v1/confirm/${esc(token)}/no"><button type="submit">Decline</button></form>
</div>
<div class="note">This link works until ${esc(IST(r.expiresAt))}. If you weren’t expecting this, press Decline — nothing will change.</div>`;
}

function answered(r: Out) {
  const map: Record<string, [string, string, string]> = {
    Confirmed: ['good', 'Confirmed — thank you', r.action === 'remove' ? 'The society has been removed from Trinize.' : 'It has been applied. Your Trinize contact can see your answer.'],
    Declined: ['bad', 'Declined', 'Nothing has changed. Trinize can see that you declined.'],
    Cancelled: ['warn', 'This request was withdrawn', 'Trinize cancelled it before it was answered. Nothing has changed.'],
    Expired: ['warn', 'This link has lapsed', 'Requests are held for 72 hours. Nothing has changed — ask your Trinize contact to send a new link if it is still needed.'],
    Failed: ['bad', 'Confirmed, but it could not be applied', `${r.outcome} Your Trinize contact has been told.`],
  };
  const [tone, head, text] = map[r.status] ?? map.Expired!;
  return `<span class="tag ${tone}">${esc(r.status)}</span><h1>${esc(head)}</h1><div class="sub">${esc(r.title)}${r.action === 'onboard' ? '' : ' · ' + esc(r.society)}</div><p class="note">${esc(text)}</p>`;
}

const missing = (nonce: string) => page(nonce, 'Link not found', '<h1>This link isn’t valid</h1><p class="note">It may have been replaced by a newer email. Use the latest link Trinize sent you, or ask your Trinize contact.</p>');

export const confirmRoutes = ({ db }: Deps): FastifyPluginAsync => async app => {
  // the buttons post an empty form
  app.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string' }, (_req, body, done) => done(null, body));
  const send = (reply: FastifyReply, nonce: string, html: string, status = 200) => reply.status(status).type('text/html; charset=utf-8')
    .header('cache-control', 'no-store')
    .header('content-security-policy', `default-src 'none'; style-src 'nonce-${nonce}'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`)
    .send(html);
  const limit = { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } };

  app.get('/confirm/:token', limit, async (req, reply) => {
    const { token } = req.params as { token: string };
    const nonce = randomBytes(16).toString('base64');
    const r = await byToken(db, token);
    if (!r) return send(reply, nonce, missing(nonce), 404);
    const out = confirmationOut(r);
    return send(reply, nonce, page(nonce, out.title, out.status === 'Awaiting' ? ask(out, token) : answered(out)));
  });
  for (const [path, yes] of [['yes', true], ['no', false]] as const) {
    app.post(`/confirm/:token/${path}`, limit, async (req, reply) => {
      const { token } = req.params as { token: string };
      const nonce = randomBytes(16).toString('base64');
      const out = await decide(db, token, yes);
      if (!out) return send(reply, nonce, missing(nonce), 404);
      return send(reply, nonce, page(nonce, out.title, answered(out)));
    });
  }
};
