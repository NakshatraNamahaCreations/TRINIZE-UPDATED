import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { openDb } from './db/client.js';
import { aiFrom } from './lib/ai.js';
import { sendDue } from './lib/comms.js';
import { sweep } from './lib/maintenance.js';
import { messengerFrom } from './lib/messenger.js';
import { alertOverstays, remindParcels } from './lib/overstay.js';
import { remindRenewals } from './lib/renewals.js';
import { runEscalations } from './lib/escalation.js';
import { climbComplaints } from './lib/tat.js';
import { smsFrom } from './lib/sms.js';

const config = loadConfig();
// pglite (no Postgres installed) migrates itself on start; real servers run `npm run db:migrate` in the deploy step
const handle = await openDb(config.DATABASE_URL, { migrate: config.DATABASE_URL.startsWith('pglite') });
const ai = aiFrom(config);
const messenger = messengerFrom(config);
const app = await buildApp({ config, db: handle.db, sms: smsFrom(config), ai, messenger });
if (config.showCodeFor === 'all') app.log.warn('SHOW_CODE_PHONES=all: every sign-in code is shown in the app — anyone with a resident’s number can sign in as them. Turn it off once SMS delivery works.');
app.log.info(ai.enabled ? `AI features on (answers: ${config.AI_MODEL}, moderation and rewrite: ${config.AI_MODEL_FAST || config.AI_MODEL})` : 'AI features on built-in rules (no OPENAI_API_KEY)');

// automatic follow-ups: vendor reminders after 24 quiet hours, escalation of overdue tickets
const followUps = setInterval(() => { sweep(handle.db).catch(e => app.log.error(e, 'follow-up sweep failed')); }, 10 * 60_000);
followUps.unref();
// scheduled messages go out within a minute of their time
const scheduled = setInterval(() => { sendDue(handle.db, messenger).catch(e => app.log.error(e, 'scheduled messages failed')); }, 60_000);
scheduled.unref();
// a delivery still inside five minutes after the gate let it in: its managers and the delivery person are alerted, once.
// Until migration 0028 has run there is nowhere to note who was told, so nothing is sent — said once an hour in the log.
let quietUntil = 0;
const overstays = setInterval(() => {
  alertOverstays(handle.db, messenger).catch(e => { if (Date.now() > quietUntil) { quietUntil = Date.now() + 3600_000; app.log.error(e, 'delivery overstay check failed (has migration 0028 run?)'); } });
}, 30_000);
overstays.unref();
// parcels left at the gate: the flat is reminded after four hours, then daily (QA S-06)
const parcels = setInterval(() => { remindParcels(handle.db).catch(e => app.log.error(e, 'parcel reminders failed')); }, 10 * 60_000);
parcels.unref();
// renewals 60, 30 and 7 days out: the society's managers in the app, the account owner by email, the operator portal's feed.
// Until migration 0035 has run there is nowhere to note what was sent, so nothing is — said once a day in the log.
let renewalsQuiet = 0;
const runRenewals = () => remindRenewals(handle.db, messenger).catch(e => { if (Date.now() > renewalsQuiet) { renewalsQuiet = Date.now() + 86_400_000; app.log.error(e, 'renewal reminders failed (has migration 0035 run?)'); } });
const renewals = setInterval(runRenewals, 3600_000);
renewals.unref();
setTimeout(runRenewals, 60_000).unref();
// the escalation matrix: unresolved support tickets move up a level when their time at one runs out
let escalationsQuiet = 0;
const runEscalationJob = () => runEscalations(handle.db, messenger).catch(e => { if (Date.now() > escalationsQuiet) { escalationsQuiet = Date.now() + 86_400_000; app.log.error(e, 'escalations failed (has migration 0036 run?)'); } });
setInterval(runEscalationJob, 5 * 60_000).unref();
setTimeout(runEscalationJob, 90_000).unref();
// the complaint TAT ladder: a complaint nobody has acted on climbs L1 property manager → L2 manager (3 h) → L3 COO (8 h)
let tatQuiet = 0;
const runTatJob = () => climbComplaints(handle.db, messenger).catch(e => { if (Date.now() > tatQuiet) { tatQuiet = Date.now() + 3600_000; app.log.error(e, 'complaint TAT check failed (has migration 0039 run?)'); } });
setInterval(runTatJob, 5 * 60_000).unref();
setTimeout(runTatJob, 60_000).unref();


const stop = async () => { await app.close(); await handle.close(); process.exit(0); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);

await app.listen({ port: config.PORT, host: '0.0.0.0' });
