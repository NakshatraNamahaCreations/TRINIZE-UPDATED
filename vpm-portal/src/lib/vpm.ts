import { api, upload } from './api';

/* The Virtual Property Manager's side of the API (the same calls as the phone app, resident-app/src/lib/vpm.ts).
   A VPM is created by the operator and assigned to societies; in each of those they do the society office's job. */

export type Society = {
  id: string; name: string; short: string; city: string; open: number; fresh: number; emergencies: number; overdue: number;
  /** estimates waiting for a yes, requests resolved in the last 7 days, and the size of the place */
  approvals: number; resolvedWeek: number; homes: number; residents: number;
  /** requests that need the manager, each counted once — the same rule as the attention list */
  needs?: number;
  /** residents' unread messages, and requests for the on-site visit waiting for an answer */
  unread?: number; visitRequests?: number;
  /** residents' new discussion posts waiting for the manager's approval (an older server leaves it out) */
  posts?: number;
};
/** a request that needs the manager first, from any of their societies */
export type Attention = { aid: string; society: string; ref: string; title: string; category: string; priority: 'Low' | 'Medium' | 'High' | 'Emergency'; status: Status; slaDueAt: string; overdue: boolean; createdAt?: string; unit?: string | null; tat?: Tat };
/**
 * Where a complaint stands on the response-TAT ladder (L1 Property Manager → L2 Manager → L3 COO) while nobody acts on it.
 * `name` is the current level's name as the operator set it; the clock stops once `actioned`. An older server leaves it out.
 */
export type Tat = {
  level: 1 | 2 | 3; name: string;
  /** reached L3 without action */
  breached: boolean;
  actioned: boolean; actionAt: string | null;
  /** when it climbs next if still not actioned; null once actioned or at L3 */
  nextAt: string | null;
  hours: { l1: number; l2: number };
  /** the three levels' names, Level 1 first (the operator can rename 2 and 3); an older server leaves it out */
  names?: [string, string, string];
};
export type Status = 'Submitted' | 'Acknowledged' | 'Assigned' | 'In Progress' | 'On Hold' | 'Resolved' | 'Closed';
export type VendorState = 'Assigned' | 'Accepted' | 'Scheduled' | 'Visited' | 'Completed';
export type Ticket = {
  ref: string; title: string; category: string; location: string; priority: 'Low' | 'Medium' | 'High' | 'Emergency'; status: Status;
  reporter: string | null; reporterPhone?: string | null; unit: string | null; vendor: string | null; scope: 'unit' | 'common'; asset: string | null;
  vendorState: VendorState | null; scheduledAt: string | null; costEstimate: number | null; costActual: number | null;
  approval: 'none' | 'pending' | 'approved' | 'rejected'; accessNote: string | null; escalated: boolean; rating: number | null;
  /** the flat's yes or no on an interior repair's estimate, and the bill or quote behind it (/files/…) */
  ownerApproval: 'none' | 'pending' | 'approved' | 'rejected'; estimateFile: string | null;
  slaDueAt: string; slaState: 'ok' | 'over' | 'met'; createdAt: string;
  /** the vendor's id, for the vendors page; an older server leaves it out and the name is matched instead */
  vendorId?: string | null;
  /** the response-TAT ladder (an older server leaves it out) */
  tat?: Tat;
  timeline: { status: Status; note: string | null; at: string }[];
  updates: { text: string; photoUrl: string | null; videoUrl?: string | null; at: string }[];
  internalNotes: { text: string; at: string; by: string | null }[];
};
export type Vendor = { id: string; name: string; category: string; phone: string; active: boolean };
export type Message = { id: string; from: 'resident' | 'staff' | 'vendor'; by: string | null; text: string; at: string };
export type Invoice = { id: string; issue: string; vendor: string; amount: number; note: string; status: 'Pending' | 'Approved' | 'Paid' | 'Rejected'; fileUrl?: string | null; createdAt?: string };

/** `week`: hours on site this week across all societies (null before the visit tables exist); `band`: the weekly target */
/** a delivery let in more than five minutes ago that hasn't come back out of the gate */
export type GateAlert = { id: string; aid: string; society: string; name: string; partner: string | null; deliveryType: string | null; phone: string | null; unit: string | null; gate: string | null; enteredAt: string };
/** reportsTo: who the manager reports to at Trinize (left out by a server from before it) */
export const vpmMe = () => api<{ user: { name: string; phone?: string | null }; reportsTo?: { name: string; title: string } | null; societies: Society[]; attention: Attention[]; week?: { hours: number; visits: number } | null; band?: { min: number; max: number }; gateAlerts?: GateAlert[] }>('GET', '/v1/vpm/me');
const A = (aid: string) => `/v1/admin/${aid}`;

export const tickets = (aid: string) => api<Ticket[]>('GET', `${A(aid)}/issues`);
export const CATEGORIES = ['Electrical', 'Plumbing', 'Lifts', 'Sanitation', 'HVAC', 'Pest control', 'Appliance', 'Security', 'General maintenance'] as const;
export type Category = (typeof CATEGORIES)[number];
/** a request the manager logs: something found on site, or what a resident said in a message (then it is theirs, on their flat) */
export const logIssue = (aid: string, b: { title: string; details?: string; category: Category; location: string; priority: Ticket['priority']; scope: 'unit' | 'common'; unitId?: string; reporterId?: string; photoUrl?: string }) =>
  api<Ticket>('POST', `${A(aid)}/issues`, b);
/** how urgent it is, changed after it was raised: the response deadline is worked out again and the change goes on the timeline */
export const setPriority = (aid: string, ref: string, priority: Ticket['priority'], note?: string) =>
  api<Ticket>('PUT', `${A(aid)}/issues/${ref}/priority`, { priority, note: note || undefined });
export const ticket = (aid: string, ref: string) => api<Ticket>('GET', `${A(aid)}/issues/${ref}`);
/** the society's active vendors, with their open jobs and residents' average stars (for choosing who goes) */
export const vendors = async (aid: string) => (await api<VendorRow[]>('GET', `${A(aid)}/vendor-list`)).filter(v => v.active);
/** `reason`: why the vendor is changing — needed when the job already has another vendor (staff-only) */
export const move = (aid: string, ref: string, to: Status, o: { note?: string; vendorId?: string; reason?: string; accessNote?: string } = {}) =>
  api<Ticket>('POST', `${A(aid)}/issues/${ref}/status`, { to, ...o });
export const vendorProgress = (aid: string, ref: string, state: Exclude<VendorState, 'Assigned'>, o: { note?: string; scheduledAt?: string } = {}) =>
  api<Ticket>('POST', `${A(aid)}/issues/${ref}/vendor-progress`, { state, ...o });
/** scope: interior (inside the flat, the flat approves) or exterior (common area, the society approves); file: the bill photo's path */
export const setEstimate = (aid: string, ref: string, amount: number, scope?: 'unit' | 'common', file?: string | null) =>
  api<Ticket>('PUT', `${A(aid)}/issues/${ref}/estimate`, { amount, scope, file });
export const decideEstimate = (aid: string, ref: string, decision: 'approved' | 'rejected') => api<Ticket>('POST', `${A(aid)}/issues/${ref}/approval`, { decision });
export const addNote = (aid: string, ref: string, text: string) => api<Ticket>('POST', `${A(aid)}/issues/${ref}/notes`, { text });
export const messages = (aid: string, ref: string) => api<Message[]>('GET', `${A(aid)}/issues/${ref}/messages`);
export const sendMessage = (aid: string, ref: string, text: string) => api<Message[]>('POST', `${A(aid)}/issues/${ref}/messages`, { text });
export const invoicesFor = async (aid: string, ref: string) => (await api<Invoice[]>('GET', `${A(aid)}/invoices`)).filter(i => i.issue === ref);
export async function addInvoice(aid: string, ref: string, amount: number, note: string, photo?: File) {
  const fileUrl = photo ? await upload(photo) : undefined;
  return api('POST', `${A(aid)}/issues/${ref}/invoices`, { amount, note, fileUrl });
}
export const setInvoice = (aid: string, id: string, status: 'Approved' | 'Paid' | 'Rejected') => api('POST', `${A(aid)}/invoices/${id}/status`, { status });
export const publishNotice = (aid: string, n: { title: string; body: string; priority: 'High' | 'Normal' }) =>
  api('POST', `${A(aid)}/announcements`, { ...n, requiresAck: n.priority === 'High' });

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
/** "Thu 19 Nov, 10:00 AM" */
export function when(iso: string | null) {
  if (!iso) return '';
  const d = new Date(iso);
  return `${DOW[d.getDay()]} ${d.getDate()} ${MON[d.getMonth()]}, ${d.getHours() % 12 || 12}:${String(d.getMinutes()).padStart(2, '0')} ${d.getHours() < 12 ? 'AM' : 'PM'}`;
}
export const rupees = (n: number) => '₹' + n.toLocaleString('en-IN');

/* ---------- the weekly on-site visit ---------- */
export type SiteKind = 'Inspection' | 'Meeting' | 'Follow-up' | 'Request';
export type SiteItem = {
  id: string; date: string | null; time: string | null; title: string; location: string; kind: SiteKind; status: 'Requested' | 'Scheduled' | 'Done' | 'Follow-up' | 'Declined';
  extra: boolean; note: string; reply: string; ref: string | null; issueStatus: Status | null; resident: { name: string; unit: string | null } | null; createdAt: string;
};
export type SiteDay = {
  id: string | null; date: string; start: string; end: string; status: 'Planned' | 'Done' | 'Cancelled'; note: string; startsAt: string; items: SiteItem[];
  /** the visit cycle: when the manager arrived and left, and what they reported */
  checkedInAt?: string | null; checkedOutAt?: string | null; report?: string;
  /** when the report went to the manager; null while it is a draft. Left out by a server from before drafts (then it went with check-out). */
  reportPublishedAt?: string | null;
  /** where the phone was at check-in / check-out — the distance from the society in metres */
  checkInPlace?: SitePlace | null; checkOutPlace?: SitePlace | null;
};
export type SitePlace = { lat: number; lng: number; accuracy: number | null; distance: number | null };
/** the society's location, set in the console: check-in and check-out work only within `radius` metres of it */
export type SiteSpot = { lat: number; lng: number; radius: number };
/** a reading from the phone's GPS, sent with check-in and check-out */
export type Fix = { lat: number; lng: number; accuracy?: number };
export type SitePlan = { weekday: number; start: string; end: string };
export type SiteBoard = { plan: SitePlan | null; today: string; days: SiteDay[]; requests: SiteItem[]; site?: SiteSpot | null };

const SV = (aid: string) => `${A(aid)}/site-visits`;
/** the visit days from `from` (today when left out) for `days` days, plus any visit still open from before */
export const siteBoard = (aid: string, from?: string, days = 21) => api<SiteBoard>('GET', `${SV(aid)}?days=${days}${from ? '&from=' + from : ''}`);
export const savePlan = (aid: string, p: SitePlan) => api<SitePlan>('PUT', `${SV(aid)}/plan`, p);
export const setDay = (aid: string, date: string, o: { status?: 'Planned' | 'Done' | 'Cancelled'; note?: string; start?: string; end?: string }) => api('PUT', `${SV(aid)}/days/${date}`, o);
export const addSiteItem = (aid: string, o: { date: string; time?: string; title: string; location?: string; kind: Exclude<SiteKind, 'Request'>; issueRef?: string; note?: string }) => api<SiteItem>('POST', `${SV(aid)}/items`, o);
export const updateSiteItem = (aid: string, id: string, o: { status?: 'Scheduled' | 'Done' | 'Follow-up' | 'Declined'; date?: string; time?: string | null; reply?: string }) => api<SiteItem>('PUT', `${SV(aid)}/items/${id}`, o);
export const removeSiteItem = (aid: string, id: string) => api('DELETE', `${SV(aid)}/items/${id}`);
/** arrive on site (only on the day, within 100 m of the society), and leave with a report for your manager */
export const checkIn = (aid: string, date: string, fix: Fix) => api('POST', `${SV(aid)}/days/${date}/check-in`, fix);
/** the fix is required on the visit day (within 100 m); a visit closed on a later day sends it when it has one */
export const checkOut = (aid: string, date: string, report: string, publish = true, fix?: Fix | null) =>
  api<{ returned: number; reportPublishedAt?: string | null }>('POST', `${SV(aid)}/days/${date}/check-out`, { report, publish, ...(fix ?? {}) });
/** a finished visit's report: save the draft, or send it to the manager above you */
export const saveReport = (aid: string, date: string, report: string, publish: boolean) =>
  api<{ report: string; reportPublishedAt: string | null }>('POST', `${SV(aid)}/days/${date}/report`, { report, publish });

/* ---------- residents' messages to the office ---------- */
export type Convo = {
  id: string; subject: string; topic: string; status: 'Open' | 'Closed'; lastMessageAt: string; preview: string; lastFrom: 'resident' | 'staff' | null; unread: number; resident: string; unit: string | null;
  /** the resident's number and flat, for a call or a request logged on their behalf */
  phone?: string | null; unitId?: string | null; userId?: string;
};
export type ConvoMsg = { id: string; from: 'resident' | 'staff'; by: string; text: string; attachmentUrl: string | null; at: string; readAt: string | null };
export const inbox = (aid: string) => api<Convo[]>('GET', `${A(aid)}/conversations`);
export const convo = (aid: string, id: string) => api<Convo & { messages: ConvoMsg[] }>('GET', `${A(aid)}/conversations/${id}`);
export const replyConvo = (aid: string, id: string, text: string) => api<Convo & { messages: ConvoMsg[] }>('POST', `${A(aid)}/conversations/${id}/messages`, { text });
export const setConvoStatus = (aid: string, id: string, status: 'Open' | 'Closed') => api<Convo & { messages: ConvoMsg[] }>('POST', `${A(aid)}/conversations/${id}/status`, { status });

/* ---------- the society dashboard ---------- */
export type OpsStats = {
  totals: { all: number; week: number; prevWeek: number };
  timeline: { date: string; created: number; resolved: number }[];
  categories: { category: string; n: number }[];
  resolution: { hours: number | null; prevHours: number | null; resolved: number };
  satisfaction: { avg: number | null; count: number; dist: { star: number; n: number }[] };
  buckets: { open: number; inProgress: number; pendingVendor: number; resolved: number };
  vendors: { id: string; name: string; category: string; open: number; inProgress: number; completed: number }[];
};
export const opsStats = (aid: string) => api<OpsStats>('GET', `${A(aid)}/stats/operations`);

/** the staff assistant: a question answered from the society's records, with the rows it used */
export type AiCard = { key: string; title: string; headline: string; columns: string[]; rows: string[][] };
export const askAssistant = (aid: string, text: string) => api<{ text: string; cards: AiCard[]; refused?: boolean }>('POST', `${A(aid)}/assistant/ask`, { text });
/** a reply to a resident, drafted from what they wrote — for the manager to edit before sending */
export const draftReply = (aid: string, details: string) => api<{ title: string; body: string }>('POST', `${A(aid)}/assistant/draft`, { kind: 'Resident reply', details });
/** the assistant's draft of a message to residents, from a line about it; facts it wasn't given come back in [brackets] */
export const draftNotice = (aid: string, details: string, kind: 'Maintenance notice' | 'Meeting invitation' = 'Maintenance notice') =>
  api<{ title: string; body: string }>('POST', `${A(aid)}/assistant/draft`, { kind, details });

export const addVendor = (aid: string, v: { name: string; category: string; phone: string; contact?: string; gstin?: string }) => api<Vendor>('POST', `${A(aid)}/vendor-list`, v);
/** every vendor the society has on its books, with the jobs still open and residents' average stars */
export type VendorRow = Vendor & { openJobs: number; rating: number | null; contact?: string; gstin?: string };
export const vendorList = (aid: string) => api<VendorRow[]>('GET', `${A(aid)}/vendor-list`);

/** a few letters → the society's flats (with who lives there), vendors and requests that match */
export type SearchHit = { kind: 'Flat' | 'Vendor' | 'Work order' | 'Bill' | 'Page'; label: string; sub: string; link: string };
export const searchSociety = (aid: string, q: string) => api<SearchHit[]>('GET', `${A(aid)}/search?q=${encodeURIComponent(q)}`);

/* ---------- residents ---------- */
/** one person in one flat; memberStatus is "pending" until the office verifies someone who joined on their own */
export type Resident = { userId: string; name: string; unit: string; role: 'Owner' | 'Tenant' | 'Family'; memberStatus: 'active' | 'pending'; status: string;
  /** has signed in to the app at least once; left out by an older server */
  appActive?: boolean };
export const residentsOf = (aid: string) => api<Resident[]>('GET', `${A(aid)}/users`);
/** the society's flats, for adding someone to one */
export type Flat = { id: string; code: string; tower: string | null };
export const flatsOf = (aid: string) => api<Flat[]>('GET', `${A(aid)}/units`);
/** the office registers a resident in a flat: they can sign in with this number straight away */
export const registerResident = (aid: string, unitId: string, r: { name: string; phone: string; role: 'Owner' | 'Tenant' | 'Family' }) =>
  api<{ memberId: string; name: string; role: string; status: string }>('POST', `${A(aid)}/units/${unitId}/members`, r);
/** the office writes to a resident first: a new conversation in their Messages */
export const startConvo = (aid: string, c: { userId: string; subject: string; text: string }) =>
  api<Convo & { messages: ConvoMsg[] }>('POST', `${A(aid)}/conversations`, c);

/** my own to-do notes for this society: when each is due, how much it matters, and the request it is about */
export type TaskPriority = 'Low' | 'Normal' | 'High';
export type Note = { id: string; text: string; done: boolean; createdAt: string; due?: string | null; priority?: TaskPriority; issueRef?: string | null };
export const notes = (aid: string) => api<Note[]>('GET', `${A(aid)}/my-notes`);
export const addMyNote = (aid: string, text: string, o: { due?: string | null; priority?: TaskPriority; issueRef?: string | null } = {}) =>
  api<Note>('POST', `${A(aid)}/my-notes`, { text, ...o });
export const editNote = (aid: string, id: string, o: { text?: string; due?: string | null; priority?: TaskPriority; issueRef?: string | null; done?: boolean }) =>
  api<Note>('PUT', `${A(aid)}/my-notes/${id}`, o);
export const setNote = (aid: string, id: string, done: boolean) => api<Note>('PUT', `${A(aid)}/my-notes/${id}`, { done });
export const removeNote = (aid: string, id: string) => api('DELETE', `${A(aid)}/my-notes/${id}`);

/** a message to every resident, on the channels chosen (the app's notice board, its alert, email), with how it went */
export type BroadcastResult = { ref: string; stats: { recipients: number; reached: number; logged: number; skipped: number; failed: number } };
export const broadcast = (aid: string, m: { title: string; body: string; channels: ('portal' | 'push' | 'email')[]; important: boolean }) =>
  api<BroadcastResult>('POST', `${A(aid)}/comms/messages`, { type: 'Notice', title: m.title, body: m.body, channels: m.channels, priority: m.important ? 'Important' : 'Normal', audience: { kind: 'all' }, action: 'send' });

/** a message that went out: what it said, to whom, whether it is pinned on the board, and how many read it */
export type SentNotice = {
  id: string; ref: string; type: string; title: string; body: string; priority: 'Normal' | 'Important' | string; audienceLabel: string;
  pinned: boolean; expired: boolean; announcementId: string | null; sentAt: string | null; createdAt: string;
  /** 'manual' when a person wrote it; otherwise the rule that sent it ("payment_overdue") */
  source?: string;
  stats: { recipients: number; read: number; failed: number };
};
export const sentNotices = (aid: string) => api<SentNotice[]>('GET', `${A(aid)}/comms/messages?status=Sent`);
/** keep a notice at the top of residents' board, or let it drop back */
export const pinNotice = (aid: string, id: string, pinned: boolean) => api<SentNotice>('POST', `${A(aid)}/comms/messages/${id}/board`, { pinned });

/** an event on residents' Events screen (with an RSVP); residents are told */
export const createEvent = (aid: string, e: { title: string; description: string; location: string; startsAt: string; minutes: number; capacity: number }) =>
  api<{ id: string }>('POST', `${A(aid)}/events`, e);

/** the society's directory: committee, security, emergency numbers and vendors, as residents see it */
export type Contact = { id: string; group: string; name: string; role: string; phone: string; position: number };
export const directory = (aid: string) => api<Contact[]>('GET', `${A(aid)}/directory`);

/** the society's towers, in the office's order */
export const towers = async (aid: string) => (await api<{ order: string[] }>('GET', `${A(aid)}/towers`)).order;
/** a notice on residents' notice board (and as an app alert): to everyone, or to some towers; an important one must be acknowledged */
export const sendNotice = (aid: string, n: { title: string; body: string; important: boolean; towers: string[] | null }) =>
  api<BroadcastResult>('POST', `${A(aid)}/comms/messages`, {
    type: 'Announcement', title: n.title, body: n.body, priority: n.important ? 'Important' : 'Normal', channels: ['portal', 'push'],
    audience: n.towers ? { kind: 'towers', towers: n.towers } : { kind: 'all' }, requiresAck: n.important, action: 'send',
  });

/* ---------- the manager's ratings: residents' stars on resolved requests ---------- */
export type RatingSum = { avg: number | null; count: number; dist: { star: number; n: number }[] };
export type MyRatings = {
  /** requests this manager worked on (a step on the timeline is theirs) */
  mine: RatingSum;
  societies: { id: string; name: string; short: string; all: RatingSum; mine: RatingSum }[];
  recent: { aid: string; society: string; ref: string; title: string; category: string; rating: number; at: string | null }[];
};
export const myRatings = () => api<MyRatings>('GET', '/v1/vpm/ratings');

/* ---------- the manager's own alerts ---------- */
export type Alert = { id: string; kind: string; title: string; body: string; href: string | null; read: boolean; createdAt: string };
export const alerts = () => api<Alert[]>('GET', '/v1/notifications');
export type GroupedAlert = Alert & { ids: string[]; unreadIds: string[] };
/** repeated follow-up reminders for one request fold into its newest; everything else stays as it is */
export function groupAlerts(list: Alert[]): GroupedAlert[] {
  const out: GroupedAlert[] = [], seen = new Map<string, GroupedAlert>();
  for (const a of list) {
    const key = a.title.startsWith('Chase ') ? a.title + '|' + (a.href ?? '') : null;
    const had = key ? seen.get(key) : undefined;
    if (had) { had.ids.push(a.id); if (!a.read) { had.unreadIds.push(a.id); had.read = false; } continue; }
    const g: GroupedAlert = { ...a, ids: [a.id], unreadIds: a.read ? [] : [a.id] };
    if (key) seen.set(key, g);
    out.push(g);
  }
  return out;
}

export const readAlert = (id: string) => api('POST', `/v1/notifications/${id}/read`);
export const readAllAlerts = () => api('POST', '/v1/notifications/read-all');

/* ---------- residents' new discussion posts, waiting for the manager's approval ---------- */
export type PendingPost = {
  id: string; ref: string; kind: string; text: string; category: string; severity: 'Low' | 'Medium' | 'High'; reason: string;
  createdAt: string; by: string; unit: string | null;
};
/** posts residents can't see yet: an ordinary new post ('Needs approval'), or one the safety check flagged and its author posted anyway */
export const pendingPosts = async (aid: string) =>
  (await api<PendingPost[]>('GET', `${A(aid)}/moderation?state=open`)).filter(m => m.kind === 'Discussion post');
/** approve (residents see it) or turn it down (it stays off the feed); the author is told either way, with `message` if given */
export const decidePost = (aid: string, id: string, approve: boolean, message?: string) =>
  api<{ ref: string; state: 'done' }>('POST', `${A(aid)}/moderation/${id}/action`, { action: approve ? 'Allowed' : 'Hidden', ...(message ? { message } : {}) });

/* ---------- portal-only reads and writes ---------- */
/** a public update on a request, without moving its status: the resident sees it and is told */
export const postUpdate = (aid: string, ref: string, text: string) => api<Ticket>('POST', `${A(aid)}/issues/${ref}/updates`, { text });
/** the society's coming events, with RSVPs */
export type EventRow = { id: string; title: string; description: string; location: string; startsAt: string; minutes: number; capacity: number; going: number; waitlist: number };
export const eventsOf = (aid: string) => api<EventRow[]>('GET', `${A(aid)}/events`);
/** the society's activity log, newest first */
export type AuditRow = { actor: string; action: string; at: string };
export const auditOf = (aid: string) => api<AuditRow[]>('GET', `${A(aid)}/audit`);
/** a notice on the channels chosen (the app's notice board, its alert, email), to everyone or to some towers */
export type Channel = 'portal' | 'push' | 'email';
/** to everyone, to some towers, or to the residents picked (their user ids): only they see it on the board and get the alert */
export const sendNoticeVia = (aid: string, n: { title: string; body: string; important: boolean; towers: string[] | null; people?: string[] | null; channels: Channel[] }) =>
  api<BroadcastResult>('POST', `${A(aid)}/comms/messages`, {
    type: 'Announcement', title: n.title, body: n.body, priority: n.important ? 'Important' : 'Normal', channels: n.channels,
    audience: n.people?.length ? { kind: 'residents', userIds: n.people } : n.towers ? { kind: 'towers', towers: n.towers } : { kind: 'all' },
    requiresAck: n.important && n.channels.includes('portal'), action: 'send',
  });
